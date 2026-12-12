// 브리핑(코어 기억). 확정된 기억만으로 만들어 대화 에이전트를 부를 때마다 고정으로 넣는다.
//  - 에이전트를 부르지 않는다. 코드가 파일에서 뽑아 만든다. 그래서 늘 같은 결과가 나오고, 초안이 섞이지 않는다.
//  - 재료는 넷이다. 01_me의 정의 문서(me.md), 본인이 대화에서 말해 받아 적은 글(20_mine/notes), 본인이 승인 큐에서 확정한 결정(20_mine/decisions),
//    본인이 확인한(status: reviewed) 위키 쪽. 받아 적은 글은 본인이 직접 한 말이라 확정된 기억이다. 인용(본인의 말)만 넣고 "AI 정리"는 뺀다.
//    초안(draft)인 위키 쪽은 넣지 않는다. 에이전트가 쓴 정리를 에이전트의 기억으로 굳히지 않으려는 것이다.
//  - 줄마다 그 내용이 온 파일의 경로를 적는다. 에이전트가 브리핑에서 안 것에도 출처를 붙이게 하려는 것이다.
//  - 상한은 2,000토큰이다(목표 1,000~2,000). 넘으면 오래된 것부터 뺀다. 뺀 것은 dropped로 알린다.
//  - 브레인이 바뀌면 다시 만든다(재료 파일의 크기와 고친 때를 견준다).
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { list, locate, readText, stateDir } from './stores.js';
import { split } from './frontmatter.js';
import { mask } from './secrets.js';
import { record } from './activity.js';
import { listNotes } from './mine.js';
import { changes } from './brain.js';

export const LIMIT = 2000;
export const TARGET = [1000, 2000];
const ME_CAP = 900;        // 정의 문서가 브리핑을 다 차지하지 않게 한다
const NOTE_CAP = 400;      // 받아 적은 글 한 건에서 넣는 말의 길이(글자)
const FORMAT = 2;          // 브리핑의 꼴 번호. 2: 받아 적은 말(notes)을 넣고 줄마다 경로를 적는다

// 토큰 수의 어림. 토크나이저를 쓰지 않는다. 한글·한자·가나는 한 글자를 1토큰으로, 그 밖의 글자는 네 글자를 1토큰으로 센다.
// 실제보다 조금 크게 나오는 쪽이다(상한을 넘기지 않는 쪽으로 틀린다).
export function estimateTokens(text) {
  const s = String(text ?? '');
  const wide = (s.match(/[ᄀ-ᇿ぀-ヿ㄰-㆏㐀-鿿가-힯]/g) || []).length;
  return wide + Math.ceil((s.length - wide) / 4);
}

const file = () => path.join(stateDir(), 'briefing.json');
const clean = (s) => String(s).replace(/\s*\[\d\d §[^\]]*\]/g, '').replace(/\s+/g, ' ').trim();

// 정의 문서에서 본인이 말한 요지만 남긴다: 받아 적은 인용줄과, AI가 뽑았고 본인 확인 전이라고 적힌 덩어리는 뺀다
function meText(body) {
  const out = [];
  const blocks = body.split(/\n{2,}/).map((b) => b.trim()).filter(Boolean);
  let skipList = false;
  for (const b of blocks) {
    if (/^# /.test(b)) continue;                                   // 제목
    if (/^>/.test(b)) continue;                                    // 받아 적은 말(위의 문장과 겹친다)
    if (/본인이 말한 그대로/.test(b)) continue;
    if (/본인 확인 전|확인하지 (못한|않은)/.test(b)) { skipList = true; continue; }     // AI가 뽑았거나 채웠고 본인이 확인하지 않은 것
    if (skipList && /^(\d+\.|-)\s/.test(b)) { skipList = false; continue; }
    skipList = false;
    if (/^AI가 일을 시작하기 전에 읽는/.test(b)) continue;          // 문서 자신에 대한 설명
    out.push(b.replace(/^## /gm, '### '));
  }
  // 내용이 다 빠지고 제목만 남은 절은 뺀다
  return out.filter((b, i) => !(/^### /.test(b) && !b.includes('\n') && (i === out.length - 1 || /^### /.test(out[i + 1])))).join('\n\n');
}

function section(body, name) {
  const m = new RegExp(`(^|\\n)## ${name}[^\\n]*\\n([\\s\\S]*?)(?=\\n## |$)`).exec(body);
  return m ? m[2].trim() : '';
}
const numbered = (text) => [...text.matchAll(/^\d+\.\s+(.+)$/gm)].map((m) => clean(m[1]));

async function sources() {
  const items = [];
  // 1. 정의 문서
  try {
    const { text, mtime, loc } = await readText('PJHbrain/01_me/me.md');
    const fm = split(text);
    items.push({ kind: 'me', kindName: '정의 문서', path: loc.logical, title: fm.data.title || '나', status: fm.data.status || '', mtime, text: meText(fm.body) });
  } catch { /* 정의 문서가 없다 */ }
  // 2. 본인이 대화에서 말해 받아 적은 글. 인용(본인의 말)만 넣는다. 한 건이 브리핑을 다 차지하지 않게 길면 줄인다
  try {
    for (const n of await listNotes()) {
      if (!n.quotes.length) continue;
      const said = [];
      let len = 0;
      for (const q of n.quotes.map(clean)) {
        if (said.length && len + q.length > NOTE_CAP) { said.push('(뒤의 말은 그 글에 있다)'); break; }
        said.push(q.length > NOTE_CAP ? `"${q.slice(0, NOTE_CAP)}…" (뒤는 그 글에 있다)` : `"${q}"`);
        len += q.length;
      }
      items.push({ kind: 'note', kindName: '받아 적은 말', path: n.path, title: n.title, status: n.status, mtime: n.mtime, text: `- ${n.title} [${n.path.replace(/^PJHbrain\//, '')}]${n.created ? ` (${n.created})` : ''}: ${said.join(' / ')}` });
    }
  } catch { /* 아직 받아 적은 글이 없다 */ }
  // 3. 본인이 승인 큐에서 확정한 결정
  try {
    for (const e of (await list('PJHbrain/20_mine/decisions')).entries) {
      if (e.dir || e.ext !== 'md' || e.name === 'CLAUDE.md') continue;
      const { text } = await readText(e.path);
      const fm = split(text);
      const keys = numbered(section(fm.body, '확정한 내용'));
      if (!keys.length) continue;
      items.push({ kind: 'decision', kindName: '확정한 결정', path: e.path, title: fm.data.title || e.name, status: fm.data.status || '', mtime: e.mtime, text: `- ${fm.data.title || e.name} [${e.path.replace(/^PJHbrain\//, '')}] (${fm.data.created || ''} 확정): ${keys.join(' / ')}` });
    }
  } catch { /* 아직 확정한 결정이 없다 */ }
  // 4. 본인이 확인한 위키 쪽
  let draft = 0;
  try {
    for (const t of (await list('PJHbrain/10_knowledge/wiki')).entries.filter((e) => e.dir)) {
      for (const e of (await list(t.path)).entries) {
        if (e.dir || e.ext !== 'md' || e.name === 'INDEX.md' || e.name === 'CLAUDE.md') continue;
        const { text } = await readText(e.path);
        const fm = split(text);
        if (fm.data.status !== 'reviewed') { draft += 1; continue; }
        const keys = numbered(section(fm.body, '핵심')).slice(0, 5);
        items.push({ kind: 'wiki', kindName: '확인한 위키 쪽', path: e.path, title: fm.data.title || e.name, status: 'reviewed', mtime: e.mtime, text: `- ${fm.data.title || e.name} [${e.path.replace(/^PJHbrain\//, '')}]: ${clean(fm.data.summary || '')}${keys.length ? '\n' + keys.map((k) => `  - ${k}`).join('\n') : ''}` });
      }
    }
  } catch { /* 위키가 없다 */ }
  return { items, draft };
}

function build({ items, draft }) {
  const me = items.filter((i) => i.kind === 'me');
  const said = items.filter((i) => i.kind === 'note').sort((a, b) => b.mtime - a.mtime);
  const decisions = items.filter((i) => i.kind === 'decision').sort((a, b) => b.mtime - a.mtime);
  const wiki = items.filter((i) => i.kind === 'wiki').sort((a, b) => b.mtime - a.mtime);
  const parts = [];
  const used = [];
  const dropped = [];
  let tokens = 0;
  const head = (t) => { const n = estimateTokens(t); tokens += n; parts.push(t); };
  // 새것부터 넣고, 상한을 넘기는 것은 뺀다(오래된 것이 먼저 빠진다)
  const take = (title, list2, cap = LIMIT) => {
    const kept = [];
    let sum = 0;
    for (const it of list2) {
      let text = it.text;
      let n = estimateTokens(text);
      if (it.kind === 'me' && n > cap) {            // 정의 문서는 자르되 어디까지 넣었는지 적는다
        while (n > cap && text.includes('\n\n')) { text = text.slice(0, text.lastIndexOf('\n\n')); n = estimateTokens(text); }
        text += '\n\n(정의 문서의 뒷부분은 길어서 뺐다. 전체는 01_me/me.md에 있다)';
        n = estimateTokens(text);
      }
      if (tokens + sum + n > LIMIT - 30) { dropped.push({ path: it.path, title: it.title, kind: it.kind, kindName: it.kindName, why: '상한(2,000토큰)을 넘어 뺐다' }); continue; }
      kept.push(text);
      sum += n;
      used.push({ path: it.path, title: it.title, kind: it.kind, kindName: it.kindName, status: it.status, tokens: n, mtime: it.mtime });
    }
    if (kept.length) head(`## ${title}\n\n${kept.join(it2sep(list2))}`);
  };
  const it2sep = (l) => (l[0]?.kind === 'me' ? '\n\n' : '\n');
  take('나 (01_me/me.md. 본인이 한 말에서 나온 문장이다)', me, ME_CAP);
  take('본인이 대화에서 말해 받아 적은 것 (20_mine/notes. 따옴표 안은 본인이 말한 그대로다)', said);
  take('본인이 확정한 결정 (20_mine/decisions)', decisions);
  take('본인이 확인한 위키 쪽 (10_knowledge/wiki, status: reviewed)', wiki);
  const text = mask(parts.join('\n\n')).trim();
  const total = estimateTokens(text);
  const notes = [];
  if (!wiki.length) notes.push(`본인이 확인한(reviewed) 위키 쪽이 아직 없다. 초안(draft) ${draft}쪽은 브리핑에 넣지 않았다`);
  else if (draft) notes.push(`초안(draft) ${draft}쪽은 브리핑에 넣지 않았다`);
  if (!decisions.length) notes.push('승인 큐에서 확정한 결정이 아직 없다');
  if (total < TARGET[0]) notes.push(`목표(${TARGET[0].toLocaleString('ko-KR')}~${TARGET[1].toLocaleString('ko-KR')}토큰)보다 짧다. 확정된 기억이 그만큼 적다는 뜻이다. 채우려고 초안을 넣지 않는다`);
  if (dropped.length) notes.push(`상한을 넘어 ${dropped.length}건을 뺐다. 오래된 것부터 뺐다. 정리할 때가 됐다`);
  return {
    text, tokens: total, limit: LIMIT, target: TARGET, ratio: Math.round((total / LIMIT) * 1000) / 1000, chars: text.length,
    sources: used, dropped,
    counts: { me: me.length, notes: said.length, decisions: decisions.length, wiki: wiki.length, wikiDraft: draft },
    note: notes.join('. ') + (notes.length ? '.' : ''),
    estimate: '토큰 수는 어림이다. 한글·한자 한 글자를 1토큰, 그 밖의 글자는 네 글자를 1토큰으로 셌다',
  };
}

let memo = { at: 0, version: -1, value: null };
// 지금의 브리핑. 재료가 바뀌었으면 다시 만든다. force면 무조건 다시 만든다
export async function getBriefing({ force = false } = {}) {
  // 잠깐(4초)은 기억해 둔 것을 준다. 그 사이에 앱이 브레인을 바꿨으면(쓰기, 되돌리기) 바로 다시 본다
  if (!force && memo.value && memo.version === changes() && Date.now() - memo.at < 4000) return memo.value;
  const src = await sources();
  // 지문에는 브리핑의 꼴 번호도 넣는다. 꼴이 바뀌면(재료가 늘었다, 줄에 경로를 적는다) 앞에 만들어 둔 것을 한 번 다시 만든다
  const sig = crypto.createHash('sha256').update(JSON.stringify([FORMAT, ...src.items.map((i) => [i.path, i.mtime, i.status, i.text.length])])).digest('hex').slice(0, 16);
  let saved = null;
  try { saved = JSON.parse(await fs.readFile(file(), 'utf8')); } catch { /* 처음 */ }
  if (!force && saved && saved.sig === sig) { memo = { at: Date.now(), version: changes(), value: saved }; return saved; }
  const value = { ...build(src), sig, builtAt: Date.now(), rebuilt: saved ? (force ? '본인이 다시 만들라고 했다' : '재료가 바뀌어 다시 만들었다') : '처음 만들었다' };
  try {
    await fs.mkdir(stateDir(), { recursive: true });
    await fs.writeFile(file(), JSON.stringify(value, null, 1), 'utf8');
  } catch { /* 남기지 못해도 쓴다 */ }
  if (!saved || saved.sig !== sig || force) {
    await record({ actor: 'code', type: 'briefing', text: `브리핑을 ${saved ? '다시 ' : ''}만듦: 약 ${value.tokens.toLocaleString('ko-KR')}토큰 (상한의 ${Math.round(value.ratio * 100)}%)`, result: 'ok', detail: `재료 ${value.sources.length}건${value.dropped.length ? ` · 상한을 넘어 뺀 것 ${value.dropped.length}건` : ''}` });
  }
  memo = { at: Date.now(), version: changes(), value };
  return value;
}

// 대화 에이전트의 시스템 프롬프트에 넣을 글. 넣을 것이 없으면 빈 문자열
export async function briefingText() {
  const b = await getBriefing();
  return b.text ? b.text : '';
}
// 재료가 있는지만 본다(없는 저장소에서 부르지 않게)
export async function hasBrain() { return (await locate('PJHbrain/01_me')).exists; }
