// 근거 사슬. 에이전트 없이 코드로만 푼다. 파일에 적힌 것만 따라가고, 끊긴 곳은 끊겼다고 적는다. 지어내지 않는다.
//
//   앞으로:  위키 쪽 → 그 쪽이 출처로 댄 원본(원본 방의 글이나 카드) → 원본의 source가 가리키는 PJH md의 글 → 그 글이 가리키는 PJH file의 원본 파일
//   거꾸로:  PJH file의 파일이나 PJH md의 글, 원본 → 그것을 출처로 쓰는 원본 → 그 원본을 출처로 대는 위키 쪽
//
// 위키 쪽의 출처 표기 [05 §2 · …]에서 앞의 05는 그 쪽 맨 아래 "출처" 단의 번호다(주제 목차의 "출처 표기 읽는 법" 표와 같다).
import fs from 'node:fs/promises';
import { extOf, locate, nfc, readText, walk } from './stores.js';
import { split } from './frontmatter.js';
import { kindOf, resolveRef } from './links.js';

const KINDS = { wiki: '위키 쪽', raw: '원본', card: '원본 카드', md: 'PJH md의 글', file: 'PJH file의 파일', brain: '브레인의 글', url: '밖의 주소', outside: '저장소 밖의 자리', text: '글로만 적힌 출처', chat: 'PJH chain의 대화' };
const list = (v) => (Array.isArray(v) ? v : v ? [v] : []).filter((x) => typeof x === 'string' && x.trim());

// 저장소 안의 경로가 무엇인지(위키 쪽, 원본, 카드, PJH md의 글, PJH file의 파일)
function kindOfPath(logical) {
  const p = nfc(logical);
  if (p.startsWith('PJHmd/')) return 'md';
  if (p.startsWith('PJHfile/')) return 'file';
  if (/^PJHbrain\/10_knowledge\/wiki\/[^/]+\/(?!INDEX\.md$)[^/]+\.md$/.test(p)) return 'wiki';
  if (/^PJHbrain\/10_knowledge\/raw\/.+\/_source\.md$/.test(p)) return 'card';
  if (/^PJHbrain\/10_knowledge\/raw\/(web|talks|books|lectures)\/.+\.md$/.test(p)) return 'raw';
  return 'brain';
}

async function readDoc(logical) {
  try {
    const { text, loc } = await readText(logical);
    const fm = split(text);
    const h = /^#\s+(.+)$/m.exec(fm.body);
    return { path: loc.logical, text, fm: fm.data, body: fm.body, title: String(fm.data.title || (h ? h[1].trim() : '')) };
  } catch { return null; }
}

// 한 단계: { 저장소, 경로, 제목, 종류, 있는지 }
async function stepOf(logical, extra = {}) {
  const kind = kindOfPath(logical);
  let exists = false;
  let path = nfc(logical);
  let title = '';
  try {
    const loc = await locate(logical);
    exists = loc.exists;
    path = loc.logical;
    if (exists && (await fs.stat(loc.abs)).isDirectory()) return { store: path.split('/')[0], path, title: path.split('/').pop(), kind: 'folder', kindName: '폴더', exists: true, ...extra };
  } catch { exists = false; }
  if (exists && extOf(path) === 'md') title = (await readDoc(path))?.title || '';
  const step = { store: path.split('/')[0], path, title: title || path.split('/').pop(), kind, kindName: KINDS[kind], exists, ...extra };
  if (!exists) step.broken = '이 자리에 파일이 없다. 사슬이 여기서 끊겼다';
  return step;
}
const loose = (kind, value, note) => ({ store: '', path: value, title: value, kind, kindName: KINDS[kind], exists: null, note });

// 출처로 적힌 글 한 줄이 무엇을 가리키는지
async function sourceStep(from, entry) {
  const s = String(entry).trim();
  if (/^https?:\/\//i.test(s)) return loose('url', s, '밖의 주소다. 열어 보지 않았다');
  // 본인의 말을 받아 적은 글의 출처: 그 말이 나온 대화
  const chat = /^PJH chain 대화 ([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/.exec(s);
  if (chat) return { ...loose('chat', s, '이 말이 나온 PJH chain의 대화다'), chatId: chat[1] };
  const hit = await resolveRef(from, s);
  if (hit && hit.path) return stepOf(hit.path);
  // 저장소 이름으로 시작하는데 찾지 못했으면 끊긴 것이다
  const named = /^(PJH ?md|PJH ?file|PJH ?(?:브레인|brain)|PJHmd|PJHfile|PJHbrain)[ /]+(.+?\.[A-Za-z0-9]{1,8})(?![A-Za-z0-9])/.exec(nfc(s));
  if (named) {
    const store = /md/i.test(named[1]) ? 'PJHmd' : /file/i.test(named[1]) ? 'PJHfile' : 'PJHbrain';
    return stepOf(`${store}/${named[2]}`);
  }
  if (/내 드라이브\/|^~\/|^\/Users\/|iCloud|Obsidian|PJHobsidian/.test(s)) return loose('outside', s, '저장소(pos) 밖의 자리다. 따라가지 않는다');
  return loose('text', s, '경로가 아니라 글로 적힌 출처다');
}

// 위키 쪽이 출처로 댄 원본: 맨 아래 "출처" 단의 번호와 링크, 없으면 머리말의 source
async function citedBy(page) {
  const out = [];
  const seen = new Set();
  for (const m of page.body.matchAll(/^- (\d\d) = \[[^\]]*\]\(<?([^)>\s]+)>?\)/gm)) {
    const hit = await resolveRef(page.path, m[2]);
    const path = hit?.path || '';
    if (path) seen.add(path);
    out.push({ label: m[1], ref: m[2], path });
  }
  for (const s of list(page.fm.source)) {
    const hit = await resolveRef(page.path, s);
    if (hit?.path && !seen.has(hit.path)) { seen.add(hit.path); out.push({ label: '', ref: s, path: hit.path }); } else if (!hit) out.push({ label: '', ref: s, path: '' });
  }
  // 쪽 안에서 그 번호로 짚은 절들: [05 §2 · …], [04 §1, §6], [01 §3, 02 §4]
  const cited = {};
  for (const m of page.body.matchAll(/\[(\d\d §[^\]]*)\]/g)) {
    let key = null;
    for (const part of m[1].split('·')[0].split(',')) {
      const mm = /^(?:(\d\d) )?§(\d+)$/.exec(part.trim());
      if (!mm) continue;
      key = mm[1] || key;
      if (!key) continue;
      (cited[key] ||= new Set()).add(Number(mm[2]));
    }
  }
  for (const o of out) o.cited = o.label && cited[o.label] ? [...cited[o.label]].sort((a, b) => a - b).map((n) => '§' + n) : [];
  return out;
}

// 원본에서 밖으로: (폴더로 된 원본이면 카드) → source의 PJH md 글 → 그 글의 source(PJH file의 파일이나 주소)
async function fromRaw(rawPath, steps) {
  const kind = kindOfPath(rawPath);
  let holder = rawPath;                                   // 출처가 적힌 문서
  if (kind === 'raw' && /^PJHbrain\/10_knowledge\/raw\/(books|lectures)\//.test(rawPath)) {
    const card = rawPath.split('/').slice(0, -1).join('/') + '/_source.md';
    const cs = await stepOf(card, { note: '폴더로 된 원본이다. 출처는 이 카드에 적혀 있다' });
    steps.push(cs);
    if (!cs.exists) return 'broken';
    holder = card;
  }
  const doc = await readDoc(holder);
  if (!doc) return 'broken';
  const entries = [];
  for (const s of list(doc.fm.source)) entries.push(await sourceStep(holder, s));
  if (!entries.length) return kind === 'card' ? 'card' : 'raw';
  const md = entries.find((e) => e.kind === 'md');
  const others = entries.filter((e) => e !== md);
  const last = steps[steps.length - 1];
  if (!md) {
    if (others.length) last.also = others;                 // 주소나 저장소 밖의 자리만 적혀 있다. 거기서 끝난다
    return others.some((e) => e.kind === 'outside') ? 'outside' : others.some((e) => e.kind === 'url') ? 'url' : 'text';
  }
  if (others.length) last.also = others;
  steps.push(md);
  if (!md.exists) return 'broken';
  return fromMd(md.path, steps);
}

// PJH md의 글에서 밖으로: source가 PJH file의 파일이면 거기까지, 주소면 주소에서 끝난다
async function fromMd(mdPath, steps) {
  const doc = await readDoc(mdPath);
  if (!doc) return 'broken';
  const entries = [];
  for (const s of list(doc.fm.source)) entries.push(await sourceStep(mdPath, s));
  const file = entries.find((e) => e.kind === 'file');
  const others = entries.filter((e) => e !== file);
  if (others.length) steps[steps.length - 1].also = others;
  if (file) { steps.push(file); return file.exists ? 'file' : 'broken'; }
  return others.some((e) => e.kind === 'url') ? 'url' : others.length ? 'text' : 'md';
}

const ENDS = {
  file: 'PJH file의 원본 파일까지 닿았다', url: '밖의 주소에서 끝난다', outside: '저장소 밖의 자리에서 끝난다', text: '글로만 적힌 출처에서 끝난다',
  md: 'PJH md의 글에서 끝난다. 그 글에 출처가 적혀 있지 않다', raw: '원본에서 끝난다. 출처가 적혀 있지 않다', card: '원본 카드에서 끝난다. 출처가 적혀 있지 않다', broken: '끊겼다',
};

// 앞으로 가는 사슬
export async function chainOf(p) {
  const start = await stepOf(p);
  if (!start.exists) return { start, branches: [], note: '시작한 문서가 없다' };
  const branches = [];
  const add = (label, cited, steps, end) => branches.push({ label, cited, steps, end, endName: ENDS[end] });
  if (start.kind === 'wiki') {
    const page = await readDoc(start.path);
    for (const c of await citedBy(page)) {
      if (!c.path) { add(c.label, c.cited, [{ store: 'PJHbrain', path: c.ref, title: c.ref, kind: 'raw', kindName: KINDS.raw, exists: false, broken: '쪽이 출처로 댄 원본을 찾지 못했다. 사슬이 여기서 끊겼다' }], 'broken'); continue; }
      const steps = [await stepOf(c.path, c.cited.length ? { note: `쪽이 짚은 절: ${c.cited.join(', ')}` } : {})];
      const end = steps[0].exists ? await fromRaw(c.path, steps) : 'broken';
      add(c.label, c.cited, steps, end);
    }
    if (!branches.length) return { start, branches, note: '이 쪽에는 출처가 적혀 있지 않다' };
  } else if (start.kind === 'raw' || start.kind === 'card' || start.kind === 'md') {
    // 시작한 문서의 출처를 따라간다. 주소나 글로만 적힌 출처는 시작한 문서의 also에 붙는다
    const holder = [start];
    const end = start.kind === 'md' ? await fromMd(start.path, holder) : await fromRaw(start.path, holder);
    add('', [], holder.slice(1), end);
    // 3차: 이 글이 브레인의 글로 만든 것(지식 카드)이면, 머리말의 made_from을 따라 그 재료의 사슬을 갈래로 더 잇는다
    if (start.kind === 'md') {
      for (const ref of list((await readDoc(start.path))?.fm.made_from).slice(0, 5)) {
        const hit = await resolveRef(start.path, ref);
        if (!hit?.path || hit.path === start.path) { branches.push({ label: '', cited: [], made: true, steps: [{ store: '', path: ref, title: ref, kind: 'brain', kindName: KINDS.brain, exists: false, broken: '이 글을 만든 재료를 찾지 못했다. 사슬이 여기서 끊겼다' }], end: 'broken', endName: ENDS.broken }); continue; }
        const sub = await chainOf(hit.path);
        const first = { ...sub.start, note: '이 글을 만든 재료다' };
        if (!sub.branches.length) branches.push({ label: '', cited: [], made: true, steps: [first], end: first.exists ? (first.kind === 'wiki' ? 'text' : first.kind) : 'broken', endName: first.exists ? '재료에서 끝난다. 그 글에 출처가 적혀 있지 않다' : ENDS.broken });
        for (const b of sub.branches) branches.push({ label: b.label, cited: b.cited, made: true, steps: [first, ...b.steps], end: b.end, endName: b.endName });
      }
    }
  } else if (start.kind === 'brain' && /^PJHbrain\/20_mine\//.test(start.path)) {
    // 본인의 말을 받아 적은 글과 옮겨 적은 결정: 머리말의 source를 따라간다. 대화는 시작한 문서의 also에 붙고, PJH md의 글(올린 결정, 붙어 온 첨부)은 갈래가 된다
    const entries = [];
    for (const src of list((await readDoc(start.path))?.fm.source)) entries.push(await sourceStep(start.path, src));
    const mds = entries.filter((e) => e.kind === 'md');
    const others = entries.filter((e) => e.kind !== 'md');
    if (others.length) start.also = others;
    for (const md of mds) {
      const steps = [md];
      add('', [], steps, md.exists ? await fromMd(md.path, steps) : 'broken');
    }
    if (!mds.length) return { start, branches, note: others.some((e) => e.kind === 'chat') ? '본인이 대화에서 한 말을 받아 적은 글이다. 그 대화에서 끝난다' : '이 글에는 출처가 적혀 있지 않다' };
  } else if (start.kind === 'file') {
    return { start, branches, note: 'PJH file의 파일은 사슬의 끝이다. 이 파일을 출처로 쓰는 것은 거꾸로 가는 사슬에서 본다' };
  }
  return { start, branches };
}

// ---------- 거꾸로 ----------
// 원본 방의 글과 카드, 위키 쪽의 머리말을 한 번 훑어 기억해 둔다
let memo = { at: 0, raws: [], wikis: [], mds: null };
async function scanBrain() {
  if (Date.now() - memo.at < 5000) return memo;
  const raws = [];
  const wikis = [];
  for (const f of await walk('PJHbrain/10_knowledge/raw')) {
    if (f.ext !== 'md' || f.name === 'CLAUDE.md') continue;
    const doc = await readDoc(f.path);
    if (doc) raws.push(doc);
  }
  for (const f of await walk('PJHbrain/10_knowledge/wiki')) {
    if (f.ext !== 'md' || f.name === 'CLAUDE.md' || f.name === 'INDEX.md') continue;
    const doc = await readDoc(f.path);
    if (doc) wikis.push({ ...doc, cites: await citedBy(doc) });
  }
  memo = { at: Date.now(), raws, wikis, mds: memo.mds };
  return memo;
}
export function forgetChain() { memo = { at: 0, raws: [], wikis: [], mds: null }; }

// 그 원본(글이나 카드)을 출처로 대는 위키 쪽
async function wikisUsing(rawPaths) {
  const { wikis } = await scanBrain();
  const want = new Set(rawPaths);
  const out = [];
  for (const w of wikis) {
    const hits = w.cites.filter((c) => want.has(c.path));
    if (hits.length) out.push(await stepOf(w.path, { via: hits.map((c) => (c.label ? `${c.label}${c.cited.length ? ' ' + c.cited.join(', ') : ''}` : 'source')).join(' · ') }));
  }
  return out;
}
// PJH md의 그 글을 출처로 적은 원본(글이나 카드)
async function rawsUsing(mdPath) {
  const { raws } = await scanBrain();
  const out = [];
  for (const r of raws) {
    for (const s of list(r.fm.source)) {
      const hit = /PJH ?md|PJHmd/.test(s) ? await resolveRef(r.path, s) : null;
      if (hit?.path === mdPath) { out.push(r.path); break; }
    }
  }
  return out;
}
// 카드가 있는 폴더의 글들(카드 하나가 여러 글의 출처를 적는다)
async function siblingsOf(cardPath) {
  const dir = cardPath.split('/').slice(0, -1).join('/');
  return (await walk(dir, { maxDepth: 0 })).filter((f) => f.ext === 'md' && f.name !== '_source.md').map((f) => f.path);
}

// PJH file의 그 파일을 source로 적은 PJH md의 글. PJH md 전체의 머리말을 훑는다(1분 동안 기억한다)
async function mdsPointingTo(filePath) {
  if (!memo.mds || Date.now() - memo.mds.at > 60_000) {
    const list2 = [];
    for (const f of await walk('PJHmd')) {
      if (f.ext !== 'md') continue;
      try {
        const head = (await fs.readFile(f.abs, 'utf8')).slice(0, 3000);
        const fm = split(head.includes('\n---') ? head : head + '\n---\n');
        const src = list(fm.data.source).filter((s) => /PJH ?file|PJHfile/.test(s));
        const made = list(fm.data.made_from).filter((s) => /PJH ?(?:브레인|brain)|PJHbrain/.test(s));
        if (src.length || made.length) list2.push({ path: f.path, src, made });
      } catch { /* 못 읽은 글 */ }
    }
    memo.mds = { at: Date.now(), list: list2 };
  }
  const out = [];
  for (const m of memo.mds.list) {
    for (const s of m.src) { const hit = await resolveRef(m.path, s); if (hit?.path === filePath) { out.push(m.path); break; } }
  }
  return out;
}

// 3차: 브레인의 그 글로 만든 PJH md의 글(지식 카드를 가리키는 글). 머리말의 made_from을 본다
async function mdsMadeFrom(brainPath) {
  await mdsPointingTo('');                      // PJH md의 머리말을 훑어 둔다(1분 동안 기억한다)
  const out = [];
  for (const m of memo.mds.list) {
    for (const s of m.made || []) { const hit = await resolveRef(m.path, s); if (hit?.path === brainPath) { out.push(m.path); break; } }
  }
  return out;
}

// 거꾸로 가는 사슬: 그것을 출처로 쓰는 것들
export async function usesOf(p) {
  const start = await stepOf(p);
  if (!start.exists) return { start, usedBy: [], note: '시작한 문서가 없다' };
  const rawNode = async (rawPath) => {
    const paths = kindOfPath(rawPath) === 'card' ? [rawPath, ...(await siblingsOf(rawPath))] : [rawPath];
    return { ...(await stepOf(rawPath)), usedBy: await wikisUsing(paths) };
  };
  const mdNode = async (mdPath) => {
    const raws = await rawsUsing(mdPath);
    return { ...(await stepOf(mdPath)), usedBy: await Promise.all(raws.map(rawNode)) };
  };
  let usedBy = [];
  if (start.kind === 'file') usedBy = await Promise.all((await mdsPointingTo(start.path)).map(mdNode));
  else if (start.kind === 'md') usedBy = (await mdNode(start.path)).usedBy;
  else if (start.kind === 'raw' || start.kind === 'card') usedBy = (await rawNode(start.path)).usedBy;
  else if (start.kind === 'wiki') {
    // 이 쪽을 가리키는 다른 쪽(관련 페이지)
    const { wikis } = await scanBrain();
    for (const w of wikis) {
      if (w.path === start.path) continue;
      const name = start.path.split('/').pop();
      if (new RegExp(`\\]\\(${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\)`).test(w.body) && w.path.split('/').slice(0, -1).join('/') === start.path.split('/').slice(0, -1).join('/')) usedBy.push(await stepOf(w.path, { via: '관련 페이지' }));
    }
  }
  // 3차: 이 글로 만든 지식 카드(PJH md의 글)
  if (start.store === 'PJHbrain') for (const p of await mdsMadeFrom(start.path)) usedBy.push(await stepOf(p, { via: '이 글로 만든 지식 카드' }));
  const count = (nodes) => nodes.reduce((n, x) => n + 1 + (x.usedBy ? count(x.usedBy) : 0), 0);
  return { start, usedBy, total: count(usedBy), note: usedBy.length ? '' : '이것을 출처로 쓰는 것을 찾지 못했다' };
}

// 무엇이 무엇에서 만들어졌는지: 원본 방에 새로 놓인 글 하나에 대해, 온 곳(PJH md의 글)과 그 원본을 출처로 대는 위키 쪽
export async function madeFrom(rawPath, changed = { created: [], edited: [] }) {
  forgetChain();
  // 폴더로 된 원본(책, 강의)은 출처가 카드에 적혀 있다
  const folder = /^PJHbrain\/10_knowledge\/raw\/(books|lectures)\//.test(rawPath);
  const holder = folder ? rawPath.split('/').slice(0, -1).join('/') + '/_source.md' : rawPath;
  const doc = await readDoc(holder);
  let from = '';
  for (const s of list(doc?.fm.source)) {
    if (!/PJH ?md|PJHmd/.test(s)) continue;
    const hit = await resolveRef(holder, s);
    if (hit?.path) { from = hit.path; break; }
  }
  const pages = (await wikisUsing([rawPath])).map((w) => w.path);
  const strip = (p) => p.replace(/^PJHbrain\//, '');
  return {
    from, raw: rawPath,
    wiki: pages.map((p) => ({ path: p, action: changed.created.includes(strip(p)) ? 'created' : changed.edited.includes(strip(p)) ? 'edited' : 'cited' })),
  };
}

// 겉모습만(답의 출처에 붙일 때 쓴다)
export const kindName = (logical) => KINDS[kindOfPath(logical)] || '';
export { kindOf };
