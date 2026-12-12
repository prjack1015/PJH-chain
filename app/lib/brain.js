// 브레인과 PJH md를 들여다보는 코드, 그리고 올리기에서 에이전트 대신 코드가 하는 일.
//   입구에 고른 것을 놓기, 입구에서 원본 방으로 옮기기, log.md에 한 줄 붙이기, 기계 점검, 같은 글 두 번 올리기 막기.
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { APP_DIR, INBOX, Refused, ensureDir, forget, list, locate, move, nfc, readText, rewrite, storeAbs, topFolder, walk } from './stores.js';
import { build, quoted, setFields, split, titleOf } from './frontmatter.js';
import { scan } from './secrets.js';

export const TYPES = {
  web: { folder: 'web', name: '인터넷 글', single: true },
  talk: { folder: 'talks', name: '대화와 회의록', single: true },
  book: { folder: 'books', name: '책', single: false },
  lecture: { folder: 'lectures', name: '강의', single: false },
};
export const PLATFORMS = ['threads', 'instagram', 'youtube', 'blog', 'cafe', 'community', 'news'];
const PAGE_CAP = 15;

// ---------- 지금 상태를 숫자로 ----------

let cache = { at: 0, value: null };
let version = 0;
export function bust() { cache = { at: 0, value: null }; version += 1; forget(); }
// 앱이 저장소에 무엇을 쓸 때마다 하나씩 오른다. 브리핑과 먼저 챙기기가 다시 계산할 때를 안다
export const changes = () => version;

export async function wikiInfo() {
  const topics = [];
  let ents = [];
  try { ents = (await list('PJHbrain/10_knowledge/wiki')).entries; } catch { /* 위키가 없음 */ }
  for (const t of ents.filter((e) => e.dir)) {
    const pages = [];
    for (const f of (await list(t.path)).entries) {
      if (f.dir || f.ext !== 'md' || f.name === 'INDEX.md' || f.name === 'CLAUDE.md') continue;
      let fm = {};
      let chars = 0;
      try { const r = await readText(f.path); fm = split(r.text).data; chars = r.text.length; } catch { /* 못 읽은 쪽 */ }
      pages.push({ path: f.path, file: f.name, title: fm.title || f.name.replace(/\.md$/, ''), summary: fm.summary || '', status: fm.status || '', chars, mtime: f.mtime });
    }
    topics.push({ name: t.name, path: t.path, pages });
  }
  return topics;
}

export async function stats() {
  if (cache.value && Date.now() - cache.at < 8000) return cache.value;
  const mdInboxPath = await topFolder('PJHmd', INBOX);
  const fileInboxPath = await topFolder('PJHfile', INBOX);
  const mdInbox = mdInboxPath ? (await list(mdInboxPath)).entries.filter((e) => !e.dir && e.ext === 'md').length : 0;
  const fileInbox = fileInboxPath ? (await list(fileInboxPath)).entries.filter((e) => !e.dir).length : 0;
  const mdAll = (await walk('PJHmd')).filter((f) => f.ext === 'md' && f.path !== 'PJHmd/CLAUDE.md').length;
  const fileAll = (await walk('PJHfile')).filter((f) => f.path !== 'PJHfile/CLAUDE.md').length;
  const topics = await wikiInfo();
  const pages = topics.flatMap((t) => t.pages);
  let raw = 0;
  for (const [folder, single] of [['web', true], ['talks', true], ['books', false], ['lectures', false]]) {
    try {
      const ents = (await list('PJHbrain/10_knowledge/raw/' + folder)).entries;
      raw += single ? ents.filter((e) => !e.dir && e.ext === 'md').length : ents.filter((e) => e.dir).length;
    } catch { /* 없는 폴더 */ }
  }
  let brainInbox = 0;
  try { brainInbox = (await list('PJHbrain/00_inbox')).entries.filter((e) => !e.dir && e.name !== 'CLAUDE.md').length; } catch { /* 없음 */ }
  const value = {
    mdInbox, mdAll, fileInbox, fileAll,
    wikiPages: pages.length, wikiDraft: pages.filter((p) => p.status !== 'reviewed').length, wikiReviewed: pages.filter((p) => p.status === 'reviewed').length,
    topics: topics.map((t) => ({ name: t.name, pages: t.pages.length })), raw, brainInbox,
    mdInboxPath, fileInboxPath,
  };
  cache = { at: Date.now(), value };
  return value;
}

// ---------- PJH md ----------

// PJHmd/CLAUDE.md의 3절(어디에 넣는가)을 그대로 떼어 온다
export async function mdPlacementTable() {
  try {
    const { text } = await readText('PJHmd/CLAUDE.md');
    const m = /(^|\n)## 3\.[^\n]*\n([\s\S]*?)(?=\n## \d+\.|$)/.exec(text);
    return m ? m[2].trim() : '';
  } catch { return ''; }
}

// PJH md에 지금 있는 폴더의 이름(세 단계까지)
export async function mdFolders(depth = 3) {
  const out = [];
  async function go(p, d) {
    let ents = [];
    try { ents = (await list(p)).entries.filter((e) => e.dir && !e.name.startsWith('_')); } catch { return; }
    for (const e of ents) {
      out.push(e.path.replace(/^PJHmd\//, ''));
      if (d < depth && out.length < 400) await go(e.path, d + 1);
    }
  }
  await go('PJHmd', 1);
  return out;
}

// 에이전트를 부르기 전에 경로로 거른다. 올리지 않는 글이면 까닭을 돌려준다
// decisions를 켜면 결정 기록은 거르지 않는다(본인이 승인 큐에서 확정한 결정을 20_mine에 옮겨 적는 길에서만 쓴다)
export function excludedByPath(mdPath, { decisions = false } = {}) {
  const segs = nfc(mdPath).split('/').slice(1);
  const base = segs[segs.length - 1] || '';
  if (segs[0] && /^02\./.test(segs[0])) return '회사 칸의 글은 브레인에 올리지 않습니다. 어디까지 올릴지 아직 정하지 않았습니다';
  if (segs.some((s) => /작업기록/.test(s)) || base === '_작업 도우미.md') return '작업 기록은 브레인에 올리지 않습니다';
  if (base === '현재상태.md') return '현재 상태 문서는 브레인에 올리지 않습니다';
  if (segs.some((s) => /^\d\d\.\s*인프라$/.test(s))) return '인프라 문서는 브레인에 올리지 않습니다. 비밀값이 들어 있을 수 있습니다';
  if (!decisions && (segs.some((s) => s === '결정') || /^ADR-/i.test(base))) return '결정 기록 올리기는 첫 판에 없습니다';
  if (base === 'CLAUDE.md') return '규칙 문서는 올리지 않습니다';
  return '';
}

// 읽지 못하는 문서. "승격에서 빠지는 문서"(excludedByPath)와는 다르다. 질의에 답하려고 읽는 것은 더 넓게 허용한다.
//  - 늘 읽지 못한다: 인프라 문서(비밀값이 들어 있을 수 있다). 비밀값으로 보이는 곳이 있는 문서는 읽는 쪽이 따로 본다.
//  - 쓰는 차례에는 읽지 못한다: 회사 칸. 회사 글이 브레인으로 넘어가지 않게 하려는 것이다. 읽기만 하는 차례(질의)에는 읽는다.
//  - 현재 상태, 결정 기록, 작업 기록은 읽는다(프로젝트 브리핑). 승격에서는 계속 빠진다.
export function readBlocked(mdPath, { writing = false } = {}) {
  const segs = nfc(mdPath).split('/').slice(1);
  if (segs.some((s) => /^\d\d\.\s*인프라$/.test(s))) return '인프라 문서는 읽지 않는다. 비밀값이 들어 있을 수 있다';
  if (writing && segs[0] && /^02\./.test(segs[0])) return '회사 칸의 문서는 쓰는 차례(자동 모드, 승인한 차례)에는 읽지 않는다. 회사 글이 브레인으로 넘어가지 않게 하려는 것이다. 확인 모드에서 물으면 읽는다';
  return '';
}

// Codex의 샌드박스(운영체제가 막는다)에 넘길 읽기 범위. claude 쪽에서 지키는 코드(guard.mjs)가 하는 일과 같은 규칙이다.
//   read: 브레인 말고 더 읽을 수 있는 뿌리(PJH md, PJH file)
//   deny: 그 안에서 읽지 못하게 막을 자리(실제 경로). 인프라 문서의 폴더, 비밀값으로 보이는 곳이 있는 글, PJH file의 회사 칸,
//         그리고 쓰는 차례에는 PJH md의 회사 칸
// 비밀값이 보이는 글은 파일마다 한 번만 훑고, 파일이 바뀌지 않았으면 앞의 결과를 쓴다
const secretSeen = new Map();
const SCAN_EXT = new Set(['md', 'markdown', 'txt', 'json', 'yaml', 'yml', 'csv', 'tsv', 'env', 'log']);
export async function readScope({ writing = false } = {}) {
  const mdAbs = storeAbs('PJHmd');
  const fileAbs = storeAbs('PJHfile');
  const deny = [];
  // 인프라 문서의 폴더(어느 깊이에 있든)
  async function dirs(abs, depth) {
    let ents = [];
    try { ents = await fs.readdir(abs, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      if (!e.isDirectory() || e.name.startsWith('.')) continue;
      const next = path.join(abs, e.name);
      if (/^\d\d\.\s*인프라$/.test(nfc(e.name))) { deny.push(next); continue; }
      if (depth < 10) await dirs(next, depth + 1);      // 지키는 코드(readBlocked)와 같게 어느 깊이에 있든 막는다
    }
  }
  await dirs(mdAbs, 0);
  // 회사 칸: PJH file은 늘, PJH md는 쓰는 차례에만
  for (const [abs, always] of [[fileAbs, true], [mdAbs, writing]]) {
    if (!always) continue;
    try { for (const n of await fs.readdir(abs)) if (/^02\./.test(nfc(n))) deny.push(path.join(abs, n)); } catch { /* 없는 저장소 */ }
  }
  // 비밀값으로 보이는 곳이 있는 글
  for (const f of await walk('PJHmd')) {
    if (!SCAN_EXT.has(f.ext) || deny.some((d) => f.abs.startsWith(d + path.sep))) continue;
    try {
      const st = await fs.stat(f.abs);
      if (st.size > 2_000_000) continue;
      const sig = `${st.size}:${Math.round(st.mtimeMs)}`;
      let hit = secretSeen.get(f.abs);
      if (!hit || hit.sig !== sig) { hit = { sig, secret: scan(await fs.readFile(f.abs, 'utf8')).count > 0 }; secretSeen.set(f.abs, hit); }
      if (hit.secret) deny.push(f.abs);
    } catch { /* 못 읽은 글 */ }
  }
  return { read: [mdAbs, fileAbs], deny };
}

// PJH md 안에서 갈 자리가 쓸 만한지 본다
export async function checkMdDest(dest) {
  const clean = nfc(String(dest ?? '')).replace(/^PJHmd\//, '').split('/').map((s) => s.trim()).filter(Boolean);
  if (!clean.length) throw new Refused(400, 'PJH md 안에서 갈 자리가 비어 있습니다');
  if (clean.some((s) => s === '.' || s === '..' || /[\\\0]/.test(s) || /[{}]/.test(s))) throw new Refused(400, '갈 자리에 쓸 수 없는 글자가 있습니다. {이름} 자리는 실제 이름으로 채웁니다');
  const tops = (await list('PJHmd')).entries.filter((e) => e.dir).map((e) => e.name);
  const top = tops.find((t) => t === clean[0]) || tops.find((t) => /^\d\d\./.test(clean[0]) && t.startsWith(clean[0].slice(0, 3)));
  if (!top) throw new Refused(400, `갈 자리의 맨 위 칸이 PJH md에 없습니다: ${clean[0]}`);
  if (/^00\./.test(top)) throw new Refused(400, '인박스는 갈 자리가 아닙니다');
  clean[0] = top;
  return 'PJHmd/' + clean.join('/');
}

// ---------- 브레인: 올리기에서 코드가 하는 일 ----------

const SLUG = /^[a-z0-9][a-z0-9-]*$/;
const FILE = /^[a-z0-9][a-z0-9_-]*\.md$/;

// 원본 방에서의 자리가 들어온 길에 맞는지, 비어 있는 자리인지 본다
export async function checkRawPath(type, rawPath) {
  if (!TYPES[type]) throw new Refused(400, '들어온 길(type)은 web, book, lecture, talk 가운데 하나여야 합니다');
  const rawRel = String(rawPath || '').replace(/^PJHbrain\//, '').trim();
  const base = `10_knowledge/raw/${TYPES[type].folder}/`;
  if (!rawRel.startsWith(base)) throw new Refused(400, `원본 방의 자리는 ${base} 아래여야 합니다`);
  const rest = rawRel.slice(base.length).split('/');
  if (TYPES[type].single) {
    if (rest.length !== 1 || !FILE.test(rest[0]) || !/^\d{4}-\d{2}-\d{2}-/.test(rest[0])) throw new Refused(400, '원본 파일 이름은 2026-12-02-영문-제목.md 꼴이어야 합니다');
  } else if (rest.length !== 2 || !SLUG.test(rest[0]) || !FILE.test(rest[1]) || rest[1] === '_source.md') {
    throw new Refused(400, '책과 강의의 원본은 이름-폴더/글.md 꼴이어야 합니다');
  }
  if ((await locate('PJHbrain/' + rawRel)).exists) throw new Refused(409, `원본 방에 같은 이름이 이미 있습니다: ${rawRel}`);
  return rawRel;
}

// PJH md 인박스의 글을 PJH md 안의 자리로 옮긴다. 인박스의 글이 아니면 옮기지 않는다
export async function placeNote(p, dest) {
  const loc = await locate(p);
  if (!loc.exists || loc.store !== 'PJHmd') throw new Refused(404, 'PJH md에 그 글이 없습니다');
  if (!/^00\./.test(loc.segs[0] || '')) return { from: loc.logical, to: loc.logical, moved: false };
  const target = await checkMdDest(dest);
  const done = await move(loc.logical, target);
  try {
    const { text } = await readText(done.to);
    if (split(text).has) await rewrite(done.to, setFields(text, { status: '자리 잡음' }));
  } catch { /* 머리말을 못 고쳐도 옮긴 것은 그대로다 */ }
  bust();
  return { ...done, moved: true };
}

// 사람이 승인한 계획이 규칙에 맞는지 코드로 본다. 맞게 다듬은 계획을 돌려준다
export async function checkPlan(plan) {
  const type = String(plan.type || '');
  if (!TYPES[type]) throw new Refused(400, '들어온 길(인터넷 글, 책, 강의, 대화) 가운데 하나를 골라야 올릴 수 있습니다');
  const topic = String(plan.topic || '').trim();
  if (!SLUG.test(topic)) throw new Refused(400, '주제 이름은 영문 소문자, 숫자, 하이픈으로 씁니다');
  const keys = (plan.keys || []).map((k) => String(k).trim()).filter(Boolean);
  if (keys.length < 1 || keys.length > 3) throw new Refused(400, '남길 핵심은 한 가지에서 세 가지입니다');

  const rawRel = await checkRawPath(type, plan.raw_path);

  const pages = [];
  for (const p of plan.pages || []) {
    const rel = String(p.path || '').replace(/^PJHbrain\//, '').trim();
    const dir = `10_knowledge/wiki/${topic}/`;
    if (!rel.startsWith(dir)) throw new Refused(400, `쪽은 ${dir} 아래여야 합니다: ${rel}`);
    const name = rel.slice(dir.length);
    if (!FILE.test(name) || name === 'INDEX.md' || name.includes('_')) throw new Refused(400, `쪽 이름은 영문 소문자, 숫자, 하이픈으로 씁니다: ${name}`);
    const exists = (await locate('PJHbrain/' + rel)).exists;
    pages.push({ action: exists ? 'edit' : 'new', path: rel, what: String(p.what || '').trim() });
  }
  if (!pages.length) throw new Refused(400, '만들거나 고칠 쪽이 하나는 있어야 합니다');

  const topicDir = await locate(`PJHbrain/10_knowledge/wiki/${topic}`);
  let have = 0;
  if (topicDir.exists) have = (await list(topicDir.logical)).entries.filter((e) => !e.dir && e.ext === 'md' && e.name !== 'INDEX.md' && e.name !== 'CLAUDE.md').length;
  const fresh = pages.filter((p) => p.action === 'new').length;
  if (fresh && have + fresh > PAGE_CAP) throw new Refused(409, `주제 ${topic}의 위키가 ${have}쪽입니다. 새 쪽을 더하면 ${PAGE_CAP}쪽을 넘습니다. 점검을 하고 주제를 나눌지 정한 뒤에 올립니다`);

  // platform은 목록에 맞는 값이 없으면 줄째로 뺀다
  const platform = type === 'web' && PLATFORMS.includes(plan.platform) ? plan.platform : '';
  const tags = [...new Set([topic, ...(plan.tags || []).map((t) => String(t).trim().toLowerCase()).filter((t) => SLUG.test(t))])].slice(0, 6);
  const topicTitle = String(plan.topic_title || '').replace(/\s+/g, ' ').trim().slice(0, 40);
  if (!topicDir.exists && !topicTitle) throw new Refused(400, '새 주제에는 한글 이름이 있어야 합니다');
  return {
    type, platform, topic, topic_title: topicTitle, topic_new: !topicDir.exists, tags, keys, pages, raw_path: rawRel,
    published: /^\d{4}-\d{2}-\d{2}$/.test(String(plan.published || '')) ? String(plan.published) : '',
    why: String(plan.why || '').replace(/\s+/g, ' ').trim().slice(0, 200), summary: String(plan.summary || '').trim(),
  };
}

const relOf = (mdPath) => nfc(mdPath).replace(/^PJHmd\//, '');

// 같은 글을 두 번 올리지 않게 한다. 원본 방의 머리말과 입구의 맨 위 줄에서 같은 PJH md 경로를 찾는다
export async function findPromoted(mdPaths) {
  const wants = [...new Set(mdPaths.filter(Boolean).map(relOf))];
  const head = (text) => { const fm = split(text); return fm.has ? fm.raw : text.slice(0, 1500); };
  for (const f of await walk('PJHbrain/10_knowledge/raw')) {
    if (f.ext !== 'md') continue;
    let text = '';
    try { text = nfc(await fs.readFile(f.abs, 'utf8')); } catch { continue; }
    if (wants.some((w) => head(text).includes(w))) return { where: 'raw', path: f.path };
  }
  for (const f of await walk('PJHbrain/00_inbox', { maxDepth: 0 })) {
    if (f.ext !== 'md' || f.name === 'CLAUDE.md') continue;
    let text = '';
    try { text = nfc(await fs.readFile(f.abs, 'utf8')); } catch { continue; }
    if (wants.some((w) => head(text).includes(w))) return { where: 'inbox', path: f.path };
  }
  return null;
}

// 고른 것의 복사본을 입구에 놓는다. 원문을 파일 복사로 가져오고, 머리말에 세 줄(inbox, from, placed)을 적는다.
// 글에 머리말이 있으면 그 안에 더하고 없으면 세 줄짜리 머리말을 만든다. 본문은 건드리지 않는다
export async function placeInInbox({ mdPath, name, today }) {
  const dir = await locate('PJHbrain/00_inbox');
  if (!dir.exists) throw new Refused(500, '브레인에 입구(00_inbox)가 없습니다');
  if ((await locate('PJHbrain/00_inbox/' + name)).exists) throw new Refused(409, `입구에 같은 이름이 이미 있습니다: ${name}`);
  const src = await locate(mdPath);
  if (!src.exists) throw new Refused(404, '올릴 글이 없습니다');
  const target = path.join(dir.abs, name);
  await fs.copyFile(src.abs, target, fs.constants.COPYFILE_EXCL);
  const text = await fs.readFile(target, 'utf8');
  const three = { inbox: 'picked', from: quoted(`PJH md ${relOf(mdPath)}`), placed: today };
  await fs.writeFile(target, split(text).has ? setFields(text, three) : build(three) + text, 'utf8');
  bust();
  return 'PJHbrain/00_inbox/' + name;
}

const q = (s) => JSON.stringify(String(s));
const plain = (s) => (/^[0-9A-Za-z가-힣(「][^:#\n"']*$/.test(s) && !/\s$/.test(s) ? s : q(s));
// 원본 방에 둘 글의 머리말(양식: 99_system/templates/raw-web.md)
export function rawFrontmatter({ plan, title, created, url, mdPath, today }) {
  const lines = ['---', `type: ${plan.type}`, `title: ${plain(title.replace(/\s+/g, ' ').trim())}`, `created: ${created}`];
  if (plan.published) lines.push(`published: ${plan.published}`);
  if (plan.type === 'web' && plan.platform) lines.push(`platform: ${plan.platform}`);
  lines.push(`tags: [${plan.tags.join(', ')}]`, 'status: captured', 'source:');
  if (url) lines.push(`  - ${q(url)}`);
  lines.push(`  - ${q(`PJH md ${relOf(mdPath)} (${today} 올림)`)}`);
  if (plan.why) lines.push(`why: ${q(plan.why)}`);
  lines.push('---', '');
  return lines.join('\n');
}

// 입구의 파일을 원본 방으로 옮기고 머리말을 브레인의 것으로 바꾼다(inbox, from, placed 줄은 없어지고 값은 source로 간다).
// 본문은 머리말을 닫는 줄의 다음 줄부터 파일 끝까지 그대로다. 옮긴 뒤 본문이 원문과 같은지 대조한다. 지우지 않는다
export async function moveToRaw({ inboxPath, plan, head, mdPath }) {
  const from = await locate(inboxPath);
  if (!from.exists) throw new Refused(404, '입구에 옮길 파일이 없습니다');
  const to = await locate('PJHbrain/' + plan.raw_path);
  if (to.exists) throw new Refused(409, `원본 방에 같은 이름이 이미 있습니다: ${plan.raw_path}`);
  await ensureDir(to.logical.split('/').slice(0, -1).join('/'));
  const target = await locate('PJHbrain/' + plan.raw_path);
  const body = split(await fs.readFile(from.abs, 'utf8')).body;
  await fs.rename(from.abs, target.abs);
  await fs.writeFile(target.abs, (TYPES[plan.type].single ? head : '') + body, 'utf8');
  bust();
  let same = null;
  try { same = split((await readText(mdPath)).text).body === split(await fs.readFile(target.abs, 'utf8')).body; } catch { same = null; }
  return { path: target.logical, same };
}

// 주제 목차에 적힌 쪽마다의 줄 수를 실제 줄 수로 맞춘다(세는 일은 코드가 한다)
export async function fixLineCounts(topic) {
  const idx = await locate(`PJHbrain/10_knowledge/wiki/${topic}/INDEX.md`);
  if (!idx.exists) return 0;
  let text = await fs.readFile(idx.abs, 'utf8');
  let fixed = 0;
  for (const e of (await list(`PJHbrain/10_knowledge/wiki/${topic}`)).entries) {
    if (e.dir || e.ext !== 'md' || e.name === 'INDEX.md') continue;
    const n = (await fs.readFile((await locate(e.path)).abs, 'utf8')).split('\n').length - 1;
    const row = new RegExp(`(\\(${e.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\) \\|.*\\| )(\\d+)( \\|)`);
    text = text.replace(row, (m, a, old, c) => { if (Number(old) !== n) fixed += 1; return a + n + c; });
  }
  if (fixed) { await fs.writeFile(idx.abs, text, 'utf8'); bust(); }
  return fixed;
}

// log.md 끝에 한 줄 붙인다. 앞의 줄은 건드리지 않는다
export async function appendLog(line) {
  const loc = await locate('PJHbrain/10_knowledge/log.md');
  if (!loc.exists) return false;
  const cur = await fs.readFile(loc.abs, 'utf8');
  await fs.appendFile(loc.abs, (cur.endsWith('\n') ? '' : '\n') + line.replace(/\n/g, ' ') + '\n', 'utf8');
  bust();
  return true;
}

// 브레인 파일의 크기와 고친 때를 적어 둔다. 앞뒤를 견주어 실제로 바뀐 파일을 안다
export async function snapshot() {
  const map = new Map();
  for (const f of await walk('PJHbrain')) {
    try { const st = await fs.stat(f.abs); map.set(f.path, `${st.size}:${Math.round(st.mtimeMs)}`); } catch { /* 사라진 파일 */ }
  }
  return map;
}
export function diff(before, after) {
  const created = [];
  const edited = [];
  for (const [p, sig] of after) {
    if (!before.has(p)) created.push(p);
    else if (before.get(p) !== sig) edited.push(p);
  }
  const gone = [...before.keys()].filter((p) => !after.has(p));
  return { created: created.sort(), edited: edited.sort(), gone: gone.sort() };
}

// 기계 점검(scripts/brain_check.py). 머리말, 링크, 목차와 쪽의 일치, 출처 표기가 가리키는 절
export function check() {
  const script = path.join(APP_DIR, 'scripts', 'brain_check.py');
  return new Promise((resolve) => {
    execFile('python3', ['-I', script, storeAbs('PJHbrain')], { timeout: 60_000, maxBuffer: 4 * 1024 * 1024, env: { PATH: '/usr/bin:/bin:/opt/homebrew/bin:/usr/local/bin:/Library/Frameworks/Python.framework/Versions/Current/bin', LANG: 'ko_KR.UTF-8', PYTHONIOENCODING: 'utf-8' } }, (err, stdout, stderr) => {
      const lines = String(stdout).split('\n').map((l) => l.trim()).filter(Boolean);
      if (err && !lines.length) {
        resolve({ ok: false, ran: false, summary: '', problems: [`점검 스크립트가 돌지 않았습니다: ${String(stderr).trim().split('\n').pop() || err.code || '알 수 없는 까닭'}`.slice(0, 300)] });
        return;
      }
      const summary = lines[0] || '';
      const rest = lines.slice(1);
      const ok = rest.length === 1 && rest[0] === '문제 없음';
      resolve({ ok, ran: true, summary, problems: ok ? [] : rest.filter((l) => l !== '문제 없음') });
    });
  });
}

// 고르기 화면에 보일 글 한 건의 겉모습
export async function noteCard(mdPath) {
  const r = await readText(mdPath);
  const fm = split(r.text);
  return {
    path: r.loc.logical, name: r.loc.segs[r.loc.segs.length - 1], title: titleOf(r.text, r.loc.segs[r.loc.segs.length - 1].replace(/\.md$/, '')),
    kind: fm.data.kind || '', source: Array.isArray(fm.data.source) ? fm.data.source[0] || '' : fm.data.source || '', date: fm.data.date || '',
    status: fm.data.status || '', promoted: fm.data.promoted || '', chars: fm.body.length, mtime: r.mtime,
    inInbox: /^00\./.test(r.loc.segs[0] || ''), folder: r.loc.segs.slice(0, -1).join('/'),
  };
}
