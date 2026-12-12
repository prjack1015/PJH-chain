// 그래프 뷰의 자료(GET /api/graph). 세 저장소의 문서를 점으로, 문서 사이의 이어짐을 선으로 내준다.
// 에이전트를 부르지 않는다. 파일에 적힌 것만 코드로 읽는다. 본문은 내주지 않는다. 제목과 경로만이다.
//
//   점: 문서 하나. { id(저장소 이름으로 시작하는 경로), title, store, kind, group(묶음), groupPath, status, degree(이어진 선의 수) }
//   선: { source, target, type }. source가 target을 가리킨다(근거로 댄다)
//     근거 사슬의 선  cites      위키 쪽 → 그 쪽이 출처로 댄 원본(글이나 카드)
//                     card       폴더로 된 원본(책, 강의) → 출처가 적힌 그 폴더의 카드
//                     source     원본이나 내 기록 → 머리말의 source가 가리키는 PJH md의 문서
//                     file       PJH md의 문서 → 머리말의 source가 가리키는 PJH file의 파일
//                     made_from  PJH md의 문서(지식 카드) → 그 문서를 만든 재료(브레인의 글)
//     그 밖의 선      related    위키 쪽 → 위키 쪽 (관련 페이지)
//                     link       문서 → 문서. 본문과 머리말의 마크다운 링크와 [[이름]] 링크
//
// 근거 사슬의 선은 chain.js의 chainOf가 따라간 그대로다(탐색 화면과 답의 출처에 나오는 사슬과 같다).
// 링크는 links.js의 resolveRef와 resolveWiki로 푼다. [[이름]]은 옵시디언처럼 같은 저장소에서 파일 이름으로 찾는다.
//
// 내주지 않는 것(지키는 코드 guard.mjs, brain.js의 readBlocked와 readScope, links.js의 isPrivatePath와 같은 규칙)
//   - 브레인의 30_private
//   - PJH md의 인프라 문서, 비밀값으로 보이는 곳이 있는 글
//   - 회사 칸(PJH md와 PJH file의 "02."으로 시작하는 맨 위 칸). ?company=1일 때만 넣는다. 빼는 동안에는 읽지도 않는다
// 뺀 것은 수만 알린다(counts.hidden). 뺀 문서로 가는 선도 같이 빠진다.
import fs from 'node:fs/promises';
import { STORES, walk } from './stores.js';
import { split } from './frontmatter.js';
import { mask, scan } from './secrets.js';
import { isPrivatePath, kindOf as fileKindOf, resolveRef, resolveWiki } from './links.js';
import { chainOf, kindName } from './chain.js';
import { readBlocked, wikiInfo } from './brain.js';

export const KINDS = {
  wiki: '위키 쪽', raw: '원본', card: '원본 카드', mine: '내 기록', index: '목차', brain: '브레인의 글',
  md: '작업 문서', attach: '첨부 파일', file: '파일', system: '규칙·양식',
};
export const TYPES = { cites: '출처', card: '원본 카드', source: '원문', file: '파일 원본', made_from: '만든 재료', related: '관련 페이지', link: '링크' };
export const CHAIN_TYPES = ['cites', 'card', 'source', 'file', 'made_from'];

// chain.js의 분류(kindOfPath)를 그대로 쓴다. 그 파일은 종류의 이름만 내주므로(kindName) 이름에서 종류로 되짚는다
const BY_NAME = { '위키 쪽': 'wiki', '원본': 'raw', '원본 카드': 'card', 'PJH md의 글': 'md', 'PJH file의 파일': 'file', '브레인의 글': 'brain' };
const MD_EXT = new Set(['md', 'markdown']);
const SCAN_EXT = new Set(['md', 'markdown', 'txt', 'json', 'yaml', 'yml', 'csv', 'tsv', 'env', 'log']);   // 비밀값을 보는 형식. guard.mjs, brain.js의 readScope와 같다
const BIG = 2_000_000;
// 경로처럼 생긴 머리말 값만 링크로 본다(links.js의 fileView와 같은 눈으로)
const PATHLIKE = /\/|\.(?:md|markdown|pdf|png|jpe?g|gif|webp|svg|txt|json|ya?ml|csv|tsv|pptx?|docx?|xlsx?|hwpx?|zip|mp3|m4a|mp4|mov|html?)(?![A-Za-z0-9])/i;
const MD_LINK = /!?\[[^\]\n]*\]\(\s*(<[^>\n]+>|[^)\s]+)(?:\s+"[^"]*")?\s*\)/g;
const WIKI_LINK = /!?\[\[([^\]\n]+)\]\]/g;
const REF_CAP = 400;        // 문서 하나에서 풀어 볼 링크의 상한

const company = (p) => { const segs = p.split('/'); return segs[0] !== 'PJHbrain' && /^02\./.test(segs[1] || ''); };
const listOf = (v) => (Array.isArray(v) ? v : v ? [v] : []).filter((x) => typeof x === 'string' && x.trim());

function kindOfPath(p, ext) {
  const segs = p.split('/');
  const base = segs[segs.length - 1];
  if (base === 'CLAUDE.md' || base === 'AGENTS.md' || segs.includes('.claude') || p.startsWith('PJHbrain/99_system/')) return 'system';
  const kind = BY_NAME[kindName(p)] || (segs[0] === 'PJHmd' ? 'md' : segs[0] === 'PJHfile' ? 'file' : 'brain');
  if (kind === 'brain') {
    if (p.startsWith('PJHbrain/20_mine/')) return 'mine';
    if (base === 'INDEX.md' && p.startsWith('PJHbrain/10_knowledge/')) return 'index';
  }
  if (kind === 'md' && !MD_EXT.has(ext)) return 'attach';
  return kind;
}

// 묶음: 위키는 주제, 원본은 들어온 길(폴더로 된 원본은 그 폴더), PJH md와 PJH file은 맨 위 칸에서 세 단계까지(프로젝트 폴더)
function groupOf(p) {
  const segs = p.split('/');
  const store = segs[0];
  const dirs = segs.slice(1, -1);
  const upTo = (n) => ({ group: (dirs[n - 1] || '').replace(/^\d\d\.\s*/, ''), groupPath: [store, ...dirs.slice(0, n)].join('/') });
  if (!dirs.length) return { group: '', groupPath: store };
  if (store === 'PJHbrain') {
    if (dirs[0] === '10_knowledge' && (dirs[1] === 'wiki' || dirs[1] === 'raw') && dirs[2]) return upTo(dirs[1] === 'raw' && dirs[3] ? 4 : 3);
    return upTo(Math.min(dirs.length, 2));
  }
  return upTo(Math.min(dirs.length, 3));
}

const tidy = (s) => mask(String(s ?? '').replace(/\[\[|\]\]|[`*]/g, '').replace(/\s+#*\s*$/, '').replace(/\s+/g, ' ').trim()).slice(0, 120);
// 제목: 머리말의 title, 없으면 본문의 첫 제목 줄(코드 블록 안의 # 줄은 건너뛴다), 없으면 파일 이름
function titleOf(fm, name) {
  if (typeof fm.data.title === 'string' && fm.data.title.trim()) return tidy(fm.data.title);
  let fence = false;
  let seen = 0;
  for (const line of fm.body.split('\n')) {
    if ((seen += 1) > 300) break;
    if (/^\s*(```|~~~)/.test(line)) { fence = !fence; continue; }
    const h = fence ? null : /^#\s+(.+)$/.exec(line);
    if (h && tidy(h[1])) return tidy(h[1]);
  }
  return tidy(name.replace(/\.(md|markdown)$/i, ''));
}

// 문서에 적힌 링크: [글자](경로), [[이름]], 머리말의 [[이름]]과 경로처럼 생긴 값. 밖의 주소는 뺀다
function refsOf(fm) {
  const out = new Map();     // 적힌 그대로 → [[이름]] 꼴인지
  const add = (ref, wiki) => { const k = String(ref).trim(); if (k && k.length < 400 && out.size < REF_CAP && !out.has(k)) out.set(k, wiki); };
  const outside = (r) => /^[a-z][a-z0-9+.-]*:/i.test(r) && !/^PJH/.test(r);
  for (const m of fm.body.matchAll(MD_LINK)) { const r = m[1].replace(/^<|>$/g, ''); if (!r.startsWith('#') && !outside(r)) add(m[1], false); }
  for (const m of fm.body.matchAll(WIKI_LINK)) add(m[1], true);
  for (const m of fm.raw.matchAll(/\[\[([^\]\n]+)\]\]/g)) add(m[1], true);
  for (const v of Object.values(fm.data)) for (const s of listOf(v)) if (!s.includes('[[') && !outside(s.trim()) && PATHLIKE.test(s)) add(s, false);
  return [...out];
}

// 파일마다 읽어 둔 것. 크기와 고친 때가 그대로면 다시 읽지 않는다
const seen = new Map();
async function readDoc(f, kind) {
  const sig = `${f.size}:${f.mtime}`;
  const hit = seen.get(f.abs);
  if (hit && hit.sig === sig) return hit.doc;
  const doc = { secret: false, title: '', status: '', refs: [], chainy: false };
  const md = MD_EXT.has(f.ext);
  const store = f.path.split('/')[0];
  if ((md || (store === 'PJHmd' && SCAN_EXT.has(f.ext))) && f.size <= BIG) {
    let text = '';
    try { text = await fs.readFile(f.abs, 'utf8'); } catch { text = ''; }
    if (store === 'PJHmd' && scan(text).count > 0) doc.secret = true;        // 비밀값이 보이는 글은 제목도 내주지 않는다
    else if (md) {
      const fm = split(text);
      doc.title = titleOf(fm, f.name);
      doc.status = typeof fm.data.status === 'string' ? fm.data.status.trim().slice(0, 24) : '';
      // 남의 글을 옮겨 둔 원본의 본문은 링크로 읽지 않는다(출처는 근거 사슬이 머리말에서 읽는다)
      if (kind !== 'raw') doc.refs = refsOf(fm);
      // 머리말에 저장소 안을 가리킬 만한 출처나 재료가 적힌 PJH md의 문서만 근거 사슬을 따라가 본다
      doc.chainy = listOf(fm.data.source).some((s) => !/^https?:\/\//i.test(s.trim())) || listOf(fm.data.made_from).length > 0;
    }
  }
  if (!doc.title) doc.title = tidy(md ? f.name.replace(/\.(md|markdown)$/i, '') : f.name);
  seen.set(f.abs, { sig, doc });
  return doc;
}

async function mapLimit(items, limit, fn) {
  let at = 0;
  const work = async () => { while (at < items.length) { const i = at; at += 1; await fn(items[i], i); } };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, work));
}

// 세 저장소의 파일과 지문. 지문은 파일의 수, 가장 나중에 고친 때, 그리고 경로·크기·고친 때를 모두 섞은 값이다
async function scanStores() {
  const files = [];
  for (const s of STORES) for (const f of await walk(s.id)) files.push(f);
  await mapLimit(files, 32, async (f) => {
    try { const st = await fs.stat(f.abs); f.size = st.size; f.mtime = Math.round(st.mtimeMs); } catch { f.gone = true; }
  });
  const live = files.filter((f) => !f.gone).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  let h = 2166136261;
  let newest = 0;
  for (const f of live) {
    newest = Math.max(newest, f.mtime);
    const s = `${f.path}:${f.size}:${f.mtime};`;
    for (let i = 0; i < s.length; i += 1) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  }
  return { files: live, sig: `${live.length}:${newest}:${(h >>> 0).toString(36)}` };
}

async function build(files, { withCompany }) {
  const hidden = { private: 0, infra: 0, secret: 0, company: 0 };
  const picked = [];
  for (const f of files) {
    const store = f.path.split('/')[0];
    if (isPrivatePath(f.path)) { hidden.private += 1; continue; }
    if (store === 'PJHmd' && readBlocked(f.path)) { hidden.infra += 1; continue; }
    if (company(f.path) && !withCompany) { hidden.company += 1; continue; }
    picked.push({ f, store, kind: kindOfPath(f.path, f.ext) });
  }
  await mapLimit(picked, 16, async (x) => { x.doc = await readDoc(x.f, x.kind); });

  // 위키의 주제와 쪽(제목, 상태)은 brain.js가 아는 대로 쓴다
  const wiki = new Map();
  try { for (const t of await wikiInfo()) for (const pg of t.pages) wiki.set(pg.path, pg); } catch { /* 위키가 없으면 문서에서 읽은 것을 쓴다 */ }

  const nodes = new Map();
  for (const x of picked) {
    if (x.doc.secret) { hidden.secret += 1; continue; }
    const w = wiki.get(x.f.path);
    const node = { id: x.f.path, title: w ? tidy(w.title) || x.doc.title : x.doc.title, store: x.store, kind: x.kind, ...groupOf(x.f.path), status: (w && w.status) || x.doc.status, degree: 0 };
    if (x.kind === 'file' || x.kind === 'attach') node.fileKind = fileKindOf(x.f.name);
    if (company(x.f.path)) node.company = true;
    nodes.set(node.id, node);
    x.node = node;
  }
  const shown = picked.filter((x) => x.node);

  const links = new Map();
  const add = (source, target, type) => {
    if (!source || !target || source === target || !nodes.has(source) || !nodes.has(target)) return;
    const key = source < target ? `${source}\n${target}` : `${target}\n${source}`;
    if (!links.has(key)) links.set(key, { source, target, type });
  };

  // 1. 근거 사슬. chainOf가 따라간 단계를 그대로 선으로 옮긴다. 끊긴 곳과 저장소 밖에서 멈춘다
  const inside = (s) => s && s.exists === true && s.store && s.kind !== 'folder';
  const typeOf = (a, b, made) => (made ? 'made_from' : a.kind === 'wiki' ? 'cites' : b.kind === 'card' ? 'card' : b.kind === 'file' ? 'file' : 'source');
  const also = (s) => { for (const a of s.also || []) if (inside(a)) add(s.path, a.path, a.kind === 'file' ? 'file' : 'source'); };
  for (const x of shown) {
    const follow = x.kind === 'wiki' || x.kind === 'raw' || x.kind === 'card' || x.kind === 'mine' || (x.kind === 'md' && x.doc.chainy);
    if (!follow) continue;
    let ch = null;
    try { ch = await chainOf(x.f.path); } catch { ch = null; }
    if (!ch || !inside(ch.start)) continue;
    also(ch.start);
    for (const b of ch.branches || []) {
      let prev = ch.start;
      for (let i = 0; i < (b.steps || []).length; i += 1) {
        const s = b.steps[i];
        if (!inside(s)) break;
        add(prev.path, s.path, typeOf(prev, s, b.made === true && i === 0));
        also(s);
        prev = s;
      }
    }
  }

  // 2. 문서에 적힌 링크. 근거 사슬이 이미 이은 짝은 그대로 둔다. 푸는 일은 여럿이 같이 하고, 잇는 차례는 문서의 차례대로 둔다(늘 같은 답이 나오게)
  const linked = shown.filter((x) => x.doc.refs.length);
  await mapLimit(linked, 8, async (x) => {
    x.to = [];
    for (const [ref, isWiki] of x.doc.refs) {
      let hit = null;
      try { hit = isWiki ? await resolveWiki(x.f.path, ref) : await resolveRef(x.f.path, ref); } catch { hit = null; }
      if (hit && hit.path && !hit.dir) x.to.push(hit.path);
    }
  });
  for (const x of linked) for (const p of x.to) { const to = nodes.get(p); if (to) add(x.f.path, p, x.kind === 'wiki' && to.kind === 'wiki' ? 'related' : 'link'); }

  const rank = Object.fromEntries(Object.keys(TYPES).map((t, i) => [t, i]));
  const out = [...links.values()].sort((a, b) => rank[a.type] - rank[b.type] || (a.source < b.source ? -1 : a.source > b.source ? 1 : a.target < b.target ? -1 : 1));
  for (const l of out) { nodes.get(l.source).degree += 1; nodes.get(l.target).degree += 1; }
  const order = { PJHbrain: 0, PJHmd: 1, PJHfile: 2 };
  const list = [...nodes.values()].sort((a, b) => order[a.store] - order[b.store] || (a.id < b.id ? -1 : 1));
  const tally = (items, key) => { const o = {}; for (const it of items) o[it[key]] = (o[it[key]] || 0) + 1; return o; };
  return {
    nodes: list, links: out,
    counts: { nodes: list.length, links: out.length, orphans: list.filter((n) => n.degree === 0).length, stores: tally(list, 'store'), kinds: tally(list, 'kind'), types: tally(out, 'type'), hidden },
    kinds: KINDS, types: TYPES, chainTypes: CHAIN_TYPES, company: withCompany,
  };
}

// 만든 것을 기억해 둔다. 저장소가 그대로면(지문이 같으면) 다시 만들지 않는다. 지문은 2초에 한 번만 다시 잰다
const memo = { false: null, true: null };
const making = { false: null, true: null };
let last = { at: 0, scan: null };
export function forgetGraph() { memo.false = null; memo.true = null; last = { at: 0, scan: null }; }

export async function graph({ company: withCompany = false, fresh = false } = {}) {
  const key = String(!!withCompany);
  const hit = memo[key];
  if (!fresh && hit && Date.now() - last.at < 2000 && last.scan && last.scan.sig === hit.sig) return { ...hit.value, cached: true };
  if (making[key]) return making[key];
  making[key] = (async () => {
    const t0 = Date.now();
    const now = await scanStores();
    last = { at: Date.now(), scan: now };
    if (!fresh && hit && hit.sig === now.sig) return { ...hit.value, cached: true };
    const value = { ...(await build(now.files, { withCompany: !!withCompany })), builtAt: Date.now(), ms: 0, cached: false };
    value.ms = Date.now() - t0;
    memo[key] = { sig: now.sig, value };
    // 없어진 파일의 것은 잊는다
    const live = new Set(now.files.map((f) => f.abs));
    for (const k of seen.keys()) if (!live.has(k)) seen.delete(k);
    return value;
  })().finally(() => { making[key] = null; });
  return making[key];
}

export function mountGraph(app) {
  // ?company=1  회사 칸까지 넣는다(기본은 뺀다)    ?fresh=1  기억해 둔 것을 쓰지 않고 다시 만든다
  app.get('/api/graph', async (req, res) => {
    try { res.json(await graph({ company: req.query.company === '1', fresh: req.query.fresh === '1' })); }
    catch (err) { console.error('[그래프]', err?.message || err); res.status(500).json({ error: '그래프를 만들지 못했습니다' }); }
  });
}
