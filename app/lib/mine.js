// 본인의 말을 받아 적는 일. 자리는 PJH 브레인의 20_mine이다(20_mine/CLAUDE.md).
//   notes/<이름>.md        따로 남길 경험이나 판단 하나. chain 도구 save_note가 이 파일의 saveNote로 쓴다(코드가 쓴다).
//   30_private/notes/<이름>.md  건강 기록과 돈처럼 개인 기록 방에 속하는 말. 같은 도구가 room을 private로 받아 쓴다(본인과의 대화에서만).
//   daily/YYYY-MM-DD.md    그날의 저녁 문답. 에이전트가 daily 절차와 양식대로 직접 쓴다. 쓴 뒤에 코드가 머리말과 인용을 본다(checkMine).
//
//  - 본인의 말은 고치지 않는다. 에이전트가 준 문장을 그 대화에서 본인이 보낸 말에서 찾아, 찾은 자리의 글자를 그대로 인용으로 적는다.
//    찾지 못한 문장은 적지 않는다(AI가 본인 대신 말을 지어 쓰지 않는다).
//  - AI가 덧붙인 요약이나 해석은 "AI 정리" 단에 따로 적는다.
//  - 같은 문장이 이미 적혀 있으면 새로 만들지 않고 그 글을 알려 준다.
//  - 비밀번호, 키, 토큰으로 보이는 값이 있으면 적지 않는다.
//  - 승격과는 다른 길이다. 원본 방과 위키를 거치지 않고, 입구에도 놓지 않는다.
import fs from 'node:fs/promises';
import path from 'node:path';
import { Refused, ensureDir, list, locate, nfc, readText, rewrite, stateDir, writeNew } from './stores.js';
import { setFields, split } from './frontmatter.js';
import { scan } from './secrets.js';
import { clock, today } from './intake.js';

// 작업 폴더(브레인)에서 본 경로
// 받아 적는 방은 둘이다. mine은 20_mine(겪은 일과 판단), private은 30_private(건강 기록과 돈처럼 회사 일에 섞이면 곤란한 개인 기록)
export const ROOMS = { mine: '20_mine', private: '30_private' };
export const NOTE_PATH = /^(20_mine|30_private)\/notes\/[a-z0-9][a-z0-9-]*\.md$/;
export const isPrivate = (rel) => /^(PJHbrain\/)?30_private(\/|$)/.test(String(rel));
export const DAILY_PATH = /^20_mine\/daily\/\d{4}-\d{2}-\d{2}\.md$/;
export const isMine = (rel) => NOTE_PATH.test(rel) || DAILY_PATH.test(rel);
// 본인이 승인만 누르고 말을 적지 않았을 때 앱이 대신 넣는 말. 본인의 말이 아니다
export const APPROVE_TEXT = '승인한다. 계획대로 해 줘.';

const OK_CHAT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const strip = (p) => String(p).replace(/^PJHbrain\//, '');
const END = /[.!?。…~]+$/;
// 같은 문장인지 견줄 때 쓰는 꼴: 빈칸과 끝의 문장 부호를 뺀다
const key = (s) => nfc(s).replace(/\s+/g, '').replace(END, '');

// 그 대화에서 본인이 보낸 말(앱이 대신 넣은 말은 뺀다)
export async function saidInChat(chatId) {
  if (!OK_CHAT.test(String(chatId))) return [];
  try {
    const chat = JSON.parse(await fs.readFile(path.join(stateDir(), 'chats', chatId + '.json'), 'utf8'));
    return chat.messages.filter((m) => m.role === 'user' && typeof m.text === 'string' && m.text.trim() && m.text !== APPROVE_TEXT).map((m) => ({ at: m.at, text: m.text, attach: Array.isArray(m.attach) ? m.attach : [] }));
  } catch { return []; }
}

// 빈칸을 뺀 글과, 그 글자마다 원래 글에서의 자리
function bones(s) {
  const src = nfc(s);
  let text = '';
  const at = [];
  for (let i = 0; i < src.length; i += 1) {
    if (/\s/.test(src[i])) continue;
    text += src[i];
    at.push(i);
  }
  return { src, text, at };
}
// 본인이 보낸 말에서 그 문장을 찾아 본인이 쓴 글자 그대로 돌려준다. 빈칸의 차이와 끝의 문장 부호만 넘어간다. 가장 최근의 말부터 본다
export function findSaid(messages, sentence) {
  const want = bones(sentence).text.replace(END, '');
  if (want.length < 2) return null;
  for (const m of [...messages].reverse()) {
    const b = bones(m.text);
    const i = b.text.indexOf(want);
    if (i === -1) continue;
    let end = b.at[i + want.length - 1] + 1;
    while (end < b.src.length && /[.!?。…~]/.test(b.src[end])) end += 1;
    return { text: b.src.slice(b.at[i], end).trim(), at: m.at, attach: m.attach || [] };
  }
  return null;
}

// 받아 적은 글에서 본인의 말(인용)만 뽑는다. "AI 정리"와 "온 곳" 단의 것은 뺀다. 이어진 인용줄은 한 덩어리다
export function quotesOf(body) {
  const out = [];
  let skip = false;
  let cur = null;
  const flush = () => { if (cur) { const q = cur.join('\n').trim(); if (q) out.push(q); } cur = null; };
  for (const line of String(body ?? '').split(/\r?\n/)) {
    const h = /^#{1,6}\s+(.*)$/.exec(line);
    if (h) { flush(); skip = /AI\s*정리|온 곳/.test(h[1]); continue; }
    const q = /^>\s?(.*)$/.exec(line);
    if (q && !skip) { (cur ||= []).push(q[1]); continue; }
    flush();
  }
  flush();
  return out;
}

// 받아 적은 글 한 건을 읽는다: { path, title, created, quotes }
export async function readNote(logical) {
  const { text, mtime, loc } = await readText(logical);
  const fm = split(text);
  const h = /^#\s+(.+)$/m.exec(fm.body);
  return { path: loc.logical, title: String(fm.data.title || (h ? h[1].trim() : loc.logical.split('/').pop().replace(/\.md$/, ''))), created: String(fm.data.created || ''), status: String(fm.data.status || ''), mtime, quotes: quotesOf(fm.body) };
}
// 그 방의 notes에 있는 글 전부(새것부터). 방을 주지 않으면 20_mine이다. 브리핑은 20_mine의 것만 쓴다(개인 기록 방의 글은 넣지 않는다)
export async function listNotes(room = 'mine') {
  let ents = [];
  try { ents = (await list(`PJHbrain/${ROOMS[room] || ROOMS.mine}/notes`)).entries; } catch { return []; }
  const out = [];
  for (const e of ents) {
    if (e.dir || e.ext !== 'md' || e.name === 'CLAUDE.md') continue;
    try { out.push(await readNote(e.path)); } catch { /* 읽지 못한 글 */ }
  }
  return out.sort((a, b) => b.mtime - a.mtime);
}

const quoteBlock = (t) => t.split('\n').map((l) => `> ${l}`.trimEnd()).join('\n');
const bullets = (t) => String(t).split(/\r?\n/).map((l) => l.replace(/^[-*\s]+/, '').trim()).filter(Boolean).map((l) => `- ${l}`).join('\n');
const AI_HEAD = '## AI 정리\n\nAI(체인)가 붙인 것이다. 본인의 말이 아니다.';

// 그 단의 끝에 글을 넣는다. 단이 없으면 null
function addToSection(body, heading, add, { tight = false } = {}) {
  const m = heading.exec(body);
  if (!m) return null;
  const from = m.index + m[0].length;
  const next = /\n## /.exec(body.slice(from));
  const end = next ? from + next.index : body.length;
  const head = body.slice(0, end).replace(/\s+$/, '');
  return `${head}${tight ? '\n' : '\n\n'}${add}\n${next ? '\n' + body.slice(end).replace(/^\n+/, '') : ''}`;
}

// 본인의 말을 20_mine/notes/<name>.md에 받아 적는다.
//   said   본인이 이 대화에서 한 말. 글자 그대로(고치거나 줄이지 않는다). 여러 문장이면 여러 건
//   name   파일 이름(영문 소문자, 숫자, 하이픈). 이미 있는 이름이면 그 글의 끝에 덧붙인다
//   aiNote AI가 덧붙이는 요약이나 해석(없어도 된다). "AI 정리" 단에 따로 들어간다
//   room   mine(기본. 20_mine/notes) 또는 private(30_private/notes. 건강 기록과 돈 이야기)
// 주민등록번호, 카드 번호, 계좌 번호로 보이는 값. 비밀번호와 키는 secrets.js의 검사가 본다. 어느 방에도 적지 않는다
const ID_NUMBERS = [/(?<!\d)\d{6}\s?-\s?[1-8]\d{6}(?!\d)/, /(?<!\d)(?:\d{4}[ -]){3}\d{4}(?!\d)/, /(계좌|통장|account)[^\n]{0,16}?\d[\d -]{8,}\d/i];
export async function saveNote({ chatId, said, title, name, tags, aiNote = '', room = 'mine' }) {
  if (!ROOMS[room]) throw new Refused(400, '방(room)은 mine이나 private이다');
  const base = ROOMS[room];
  const sentences = (Array.isArray(said) ? said : [said]).map((s) => (typeof s === 'string' ? s.trim() : '')).filter(Boolean).slice(0, 12);
  if (!sentences.length) throw new Refused(400, '받아 적을 본인의 말(said)이 없다');
  const messages = await saidInChat(chatId);
  if (!messages.length) throw new Refused(400, '이 대화에서 본인이 한 말을 찾지 못해 받아 적지 않는다');
  const found = [];
  const missing = [];
  for (const s of sentences) {
    const hit = findSaid(messages, s);
    if (!hit) missing.push(s);
    else if (!found.some((f) => key(f.text) === key(hit.text))) found.push(hit);
  }
  if (missing.length) throw new Refused(400, `본인이 이 대화에서 한 말에서 찾지 못한 문장이 있다: ${missing.map((s) => `"${s.replace(/\s+/g, ' ').slice(0, 60)}"`).join(', ')}. 본인의 말은 고치거나 줄이지 않고 글자 그대로 준다. 요약이나 해석은 ai_note에 적는다`);

  const cleanTitle = String(title ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
  if (!cleanTitle) throw new Refused(400, '한글 제목(title)을 준다');
  const slug = String(name ?? '').trim().replace(/\.md$/, '');
  if (!/^[a-z0-9][a-z0-9-]{1,59}$/.test(slug)) throw new Refused(400, '글의 이름(name)은 영문 소문자, 숫자, 하이픈으로 쓴다(브레인의 파일 이름은 영문이다). 예: favorite-scent. 이름만 영문으로 바꿔 이 차례에 다시 부른다. 같은 말을 같은 방에 적는 일이라 승인을 다시 받을 일이 아니다');
  const note = String(aiNote ?? '').trim().slice(0, 1200);
  const tagList = [...new Set((Array.isArray(tags) ? tags : []).map((t) => String(t).trim().toLowerCase()).filter((t) => /^[a-z0-9][a-z0-9-]*$/.test(t)))].slice(0, 6);
  if (!tagList.length) tagList.push('note');
  const everything = [found.map((f) => f.text).join('\n'), note, cleanTitle].join('\n');
  if (scan(everything).count > 0) throw new Refused(400, '비밀번호, 키, 토큰으로 보이는 값이 있어 적지 않는다. 비밀값은 1Password에 둔다');
  if (ID_NUMBERS.some((re) => re.test(everything))) throw new Refused(400, '주민등록번호, 카드 번호, 계좌 번호로 보이는 값이 있어 적지 않는다. 그런 값은 어느 방에도 적지 않는다(1Password에 둔다). 그 값을 뺀 말만 다시 준다');

  // 같은 문장이 이미 적혀 있는지
  const noted = [];
  for (const n of await listNotes(room)) for (const q of n.quotes) noted.push({ path: n.path, key: key(q) });
  const dup = [];
  const fresh = [];
  for (const f of found) {
    const hit = noted.find((n) => n.key === key(f.text));
    if (hit) dup.push({ quote: f.text, path: strip(hit.path) });
    else fresh.push(f);
  }
  const dupNote = dup.length ? ` 이미 적혀 있던 문장 ${dup.length}건은 다시 적지 않았다(${[...new Set(dup.map((d) => d.path))].join(', ')}).` : '';
  if (!fresh.length) return { saved: false, duplicate: true, path: dup[0].path, quotes: [], dup, text: `이미 적혀 있다. 새로 만들지 않았다: ${[...new Set(dup.map((d) => d.path))].join(', ')}` };

  const stamp = `${today()} ${clock()}`;
  const src = `PJH chain 대화 ${chatId} (${today()})`;
  const quotes = fresh.map((f) => quoteBlock(f.text)).join('\n\n');
  // 그 말에 첨부가 붙어 왔으면(그림이나 파일을 보고 "이 내용을 적어 둬") 온 곳에 첨부의 자리도 적는다
  const attached = [...new Map(fresh.flatMap((f) => f.attach || []).filter((a) => a && (a.note || a.file)).map((a) => [a.note || a.file, a])).values()].slice(0, 10);
  const attachSrc = attached.filter((a) => /^PJHmd\//.test(a.note || '')).map((a) => `PJH md ${a.note.replace(/^PJHmd\//, '')} (${today()} 첨부)`);
  const attachLines = attached.map((a) => `- 이 말에 붙어 온 첨부: ${[a.note ? `문서 \`${a.note}\`` : '', a.file ? `원본 \`${a.file}\`` : ''].filter(Boolean).join(' · ')}`);
  const from = [`- PJH chain 대화 \`${chatId}\` (${stamp})`, ...attachLines].join('\n');
  const rel = `${base}/notes/${slug}.md`;
  const logical = 'PJHbrain/' + rel;

  if ((await locate(logical)).exists) {
    // 이미 있는 글이면 끝에 덧붙인다. 앞의 줄은 건드리지 않는다
    const { text } = await readText(logical);
    const fm = split(text);
    let body = addToSection(fm.body, /^## 본인의 말.*$/m, `${stamp}에 덧붙임.\n\n${quotes}`);
    if (body === null) throw new Refused(409, `그 이름의 글이 이미 있는데 받아 적는 양식이 아니다: ${rel}. 다른 이름을 준다`);
    if (note) body = addToSection(body, /^## AI 정리.*$/m, bullets(note), { tight: true }) ?? (addToSection(body, /^## 본인의 말.*$/m, `${AI_HEAD}\n\n${bullets(note)}`) || body);
    body = addToSection(body, /^## 온 곳.*$/m, from, { tight: true }) ?? `${body.replace(/\s+$/, '')}\n\n## 온 곳\n\n${from}\n`;
    const sources = [...new Set([...(Array.isArray(fm.data.source) ? fm.data.source : fm.data.source ? [fm.data.source] : []), src, ...attachSrc])];
    await rewrite(logical, setFields(`---\n${fm.raw}\n---\n${body}`, { source: sources }));
    return { saved: true, created: false, path: rel, quotes: fresh.map((f) => f.text), dup, text: `받아 적었다(있던 글에 덧붙였다): ${rel}. 본인의 말 ${fresh.length}문장을 글자 그대로 인용으로 적었다.${dupNote}` };
  }

  const head = ['---', 'type: note', `title: ${JSON.stringify(cleanTitle)}`, `created: ${today()}`, `tags: [${tagList.join(', ')}]`, 'status: captured', 'source:', ...[src, ...attachSrc].map((x) => `  - ${JSON.stringify(x)}`), '---'].join('\n');
  const content = `${head}

# ${cleanTitle}

본인이 PJH chain의 대화에서 한 말을 받아 적었다(${stamp}). 인용은 본인이 말한 그대로다.${room === 'private' ? ' 개인 기록 방의 글이다. 다른 방의 글이나 내보내는 글에 옮겨 적지 않는다.' : ''}

## 본인의 말 (말한 그대로)

${quotes}
${note ? `\n${AI_HEAD}\n\n${bullets(note)}\n` : ''}
## 온 곳

${from}
`;
  const dir = await ensureDir(`PJHbrain/${base}/notes`);
  const put = await writeNew(dir.logical, `${slug}.md`, content);
  return { saved: true, created: true, path: strip(put.logical), quotes: fresh.map((f) => f.text), dup, text: `받아 적었다: ${strip(put.logical)}. 본인의 말 ${fresh.length}문장을 글자 그대로 인용으로 적었다.${dupNote}` };
}

// 쓰는 차례가 끝난 뒤에 코드가 20_mine의 글을 본다(에이전트가 직접 쓴 저녁 문답 등).
//  - 머리말이 없거나 type, status가 다르면 맞춘다(type: note, status: captured). 기계 점검이 머리말을 본다.
//  - 인용으로 적힌 줄이 그 대화에서 본인이 한 말에 있는지 견준다. 없는 것은 unverified로 알린다(고치지는 않는다).
export async function checkMine(rels, chatId) {
  const said = await saidInChat(chatId);
  const out = [];
  const fixed = [];
  for (const rel of rels) {
    if (!isMine(rel)) continue;
    const logical = 'PJHbrain/' + rel;
    try {
      let { text } = await readText(logical);
      const fm = split(text);
      const want = {};
      if (!fm.has) {
        const daily = DAILY_PATH.test(rel);
        const date = daily ? rel.slice(-13, -3) : today();
        Object.assign(want, { type: 'note', title: daily ? `${date} 저녁 문답` : rel.split('/').pop().replace(/\.md$/, ''), created: date, tags: [daily ? 'daily' : 'note'], status: 'captured', source: [] });
      } else {
        if (fm.data.type !== 'note') want.type = 'note';
        if (fm.data.status !== 'captured') want.status = 'captured';
        if (!/^created:/m.test(fm.raw)) want.created = today();
        if (!/^tags:/m.test(fm.raw)) want.tags = [DAILY_PATH.test(rel) ? 'daily' : 'note'];
        if (!/^source:/m.test(fm.raw)) want.source = [];
      }
      if (Object.keys(want).length) { text = setFields(text, want); await rewrite(logical, text); fixed.push(rel); }
      const quotes = quotesOf(split(text).body);
      const unverified = said.length ? quotes.filter((q) => !findSaid(said, q)).map((q) => q.replace(/\s+/g, ' ').slice(0, 120)) : [];
      out.push({ path: rel, quotes: quotes.length, unverified, secret: scan(text).count });
    } catch { /* 읽지 못한 글 */ }
  }
  return { files: out, fixed };
}
