// 글 안의 저장소 경로와 [[링크]]를 누를 수 있게 실제 자리로 푼다.
// 답 → 위키 쪽 → 원본 카드 → PJH md의 글 → PJH file의 원본 파일로 거슬러 가는 길이 여기서 이어진다.
import fs from 'node:fs/promises';
import { extOf, locate, nfc, readText, walk, Refused } from './stores.js';
import { split } from './frontmatter.js';
import { scan } from './secrets.js';

const EXT = '(?:md|markdown|pdf|png|jpe?g|gif|webp|svg|txt|json|ya?ml|csv|tsv|pptx?|docx?|xlsx?|hwpx?|zip|mp3|m4a|mp4|mov|html?)';
const STORE = '(?:PJHmd|PJHfile|PJHbrain)';
const BARE = new RegExp(`${STORE}/[^\\n\`"'<>|\\])]*?\\.${EXT}(?![A-Za-z0-9])`, 'g');
const TEXT_EXT = new Set(['md', 'markdown', 'txt', 'json', 'yaml', 'yml', 'csv', 'tsv', 'log', 'js', 'mjs', 'ts', 'py', 'sh', 'css', 'html', 'htm', 'xml']);
const IMG_EXT = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp']);
// 브레인의 문서는 "PJH md 01. 개발/…/글.md (2026-12-02 올림)"처럼 저장소 이름을 띄어 적는다
const ALIAS = [[/^PJH ?md[ /]+/, 'PJHmd/'], [/^PJH ?file[ /]+/, 'PJHfile/'], [/^PJH ?(?:브레인|brain)[ /]+/, 'PJHbrain/']];

function joinPath(base, rel) {
  const out = base.split('/').filter(Boolean);
  for (const seg of rel.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') { if (out.length <= 1) return null; out.pop(); } else out.push(seg);
  }
  return out.join('/');
}

function clean(ref) {
  let r = nfc(String(ref ?? '')).trim().replace(/^<|>$/g, '').replace(/^["'`]|["'`]$/g, '').trim();
  if (!r) return '';
  r = r.replace(/[#?].*$/, '');
  try { r = decodeURIComponent(r); } catch { /* 그대로 쓴다 */ }
  r = r.replace(/^\.\//, '');
  const pos = /(?:^|\/)pos\/(PJH(?:md|file|brain)(?:\/.*)?)$/.exec(r);
  if (pos) r = pos[1];
  for (const [re, to] of ALIAS) r = r.replace(re, to);
  return r.replace(/\/+$/, '');
}

async function exists(logical) {
  try {
    const loc = await locate(logical);
    if (!loc.exists) return null;
    const st = await fs.stat(loc.abs);
    return { path: loc.logical, dir: st.isDirectory() };
  } catch { return null; }
}

// from(글의 경로)에서 본 ref가 저장소의 어디인지
export async function resolveRef(from, ref) {
  const raw = String(ref ?? '').trim();
  if (/^https?:\/\//i.test(raw.replace(/^<|^["'`]/, ''))) return { url: raw.replace(/^<|>$/g, '').replace(/^["'`]|["'`]$/g, '') };
  if (/^[a-z][a-z0-9+.-]*:/i.test(raw) && !/^PJH/.test(raw)) return null;
  const tries = [clean(raw)];
  const tail = new RegExp(`^(.*?\\.${EXT})(?![A-Za-z0-9]).+$`).exec(tries[0]);
  if (tail) tries.push(tail[1].trim());
  const fromSegs = nfc(from).split('/');
  const store = fromSegs[0];
  const dir = fromSegs.slice(0, -1).join('/');
  for (const r of tries) {
    if (!r || r.length > 400 || r.includes('\\') || r.includes('\0')) continue;
    const cands = [];
    if (new RegExp(`^${STORE}(/|$)`).test(r)) cands.push(r);
    else {
      cands.push(joinPath(dir, r));
      cands.push(joinPath(store, r));
      if (store === 'PJHbrain') cands.push(joinPath('PJHbrain/10_knowledge', r));
    }
    for (const c of cands) {
      if (!c) continue;
      const hit = await exists(c);
      if (hit) return hit;
    }
  }
  return null;
}

// [[이름]] 링크. 같은 저장소에서 이름이 같은 글을 찾는다. 같은 폴더의 것이 먼저다
const indexes = new Map();
async function indexOf(store) {
  const hit = indexes.get(store);
  if (hit && Date.now() - hit.at < 20_000) return hit.map;
  const map = new Map();
  for (const f of await walk(store)) {
    const stem = f.name.replace(/\.[A-Za-z0-9]{1,8}$/, '').toLowerCase();
    for (const key of [stem, f.name.toLowerCase()]) { if (!map.has(key)) map.set(key, []); map.get(key).push(f.path); }
  }
  indexes.set(store, { at: Date.now(), map });
  return map;
}
export async function resolveWiki(from, name) {
  const target = nfc(String(name)).split('|')[0].split('#')[0].trim();
  if (!target) return null;
  if (target.includes('/')) { const hit = await resolveRef(from, target) || await resolveRef(from, target + '.md'); if (hit) return hit; }
  const store = nfc(from).split('/')[0];
  const list = (await indexOf(store)).get(target.split('/').pop().toLowerCase());
  if (!list || !list.length) return null;
  const dir = nfc(from).split('/').slice(0, -1).join('/');
  const best = list.find((p) => p.startsWith(dir + '/')) || list.slice().sort((a, b) => a.length - b.length)[0];
  return { path: best, dir: false };
}

export function kindOf(name) {
  const ext = extOf(name);
  if (ext === 'md' || ext === 'markdown') return 'md';
  if (ext === 'pdf') return 'pdf';
  if (IMG_EXT.has(ext)) return 'image';
  if (TEXT_EXT.has(ext)) return 'text';
  return 'other';
}

// 화면이 글 한 건을 그리는 데 필요한 것
export async function fileView(p) {
  const loc = await locate(p);
  if (!loc.exists) throw new Refused(404, '없는 파일입니다');
  const st = await fs.stat(loc.abs);
  if (st.isDirectory()) throw new Refused(400, '폴더입니다');
  const name = loc.segs[loc.segs.length - 1];
  const kind = kindOf(name);
  const base = { path: loc.logical, name, store: loc.store, ext: extOf(name), kind, size: st.size, mtime: Math.round(st.mtimeMs) };
  if (kind !== 'md' && kind !== 'text') return base;
  if (st.size > 2_000_000) return { ...base, kind: 'other', note: '글로 보기에는 너무 큰 파일입니다' };

  const { text } = await readText(loc.logical);
  const safe = scan(text);
  if (kind === 'text') return { ...base, body: safe.text, secrets: safe.count, chars: text.length };

  const fm = split(safe.text);
  const refs = new Map(); // 글에 적힌 그대로 → 종류
  const add = (ref, type) => { const k = String(ref).trim(); if (k && k.length < 400 && refs.size < 500 && !refs.has(k)) refs.set(k, type); };
  const body = fm.body;
  for (const m of body.matchAll(/!?\[[^\]\n]*\]\(\s*(<[^>\n]+>|[^)\s]+)(?:\s+"[^"]*")?\s*\)/g)) add(m[1], 'ref');
  for (const m of body.matchAll(/!?\[\[([^\]\n]+)\]\]/g)) add(m[1], 'wiki');
  for (const m of body.matchAll(/`([^`\n]{3,300})`/g)) if (/\//.test(m[1]) || new RegExp(`\\.${EXT}$`).test(m[1])) add(m[1], 'ref');
  for (const v of Object.values(fm.data)) for (const s of Array.isArray(v) ? v : [v]) {
    if (typeof s !== 'string' || !s) continue;
    if (/^\[\[.+\]\]$/.test(s)) add(s.slice(2, -2), 'wiki');
    else if (/\//.test(s) || new RegExp(`\\.${EXT}(?![A-Za-z0-9])`).test(s)) add(s, 'ref');   // 경로나 주소처럼 생긴 값만
  }
  const bare = [...new Set([...safe.text.matchAll(BARE)].map((m) => m[0]))].slice(0, 200);
  for (const b of bare) add(b, 'ref');

  const links = {};
  for (const [ref, type] of refs) {
    const hit = type === 'wiki' ? await resolveWiki(loc.logical, ref) : await resolveRef(loc.logical, ref);
    if (hit) links[ref] = hit;
  }
  return { ...base, fm: fm.has ? fm.data : null, body, secrets: safe.count, chars: text.length, links, bare: bare.filter((b) => links[b]) };
}

// 근거 조각을 그리는 데 쓰는 겉모습(제목, 상태, 글자 수)
// 개인 기록 방(30_private)의 글은 화면에 내용을 내주지 않는다. 있다는 것과 자리만 알린다
export const isPrivatePath = (p) => /^PJHbrain\/30_private(\/|$)/.test(nfc(String(p ?? '')));
export const PRIVATE_LOCKED = '개인 기록 방(30_private)의 글은 화면에서 열지 않습니다. 대화에서 물으면 체인이 읽어 답합니다';
export async function meta(p) {
  const hit = await exists(p);
  if (!hit || hit.dir) return { path: nfc(p), exists: false };
  if (isPrivatePath(hit.path)) return { path: hit.path, exists: true, locked: true, title: '개인 기록', summary: '', status: '', type: 'note', chars: 0, mtime: 0 };
  try {
    const { text, mtime } = await readText(hit.path);
    const fm = split(text);
    const h = /^#\s+(.+)$/m.exec(fm.body);
    return { path: hit.path, exists: true, title: fm.data.title || (h ? h[1].trim() : hit.path.split('/').pop()), summary: fm.data.summary || '', status: fm.data.status || '', type: fm.data.type || '', chars: text.length, mtime };
  } catch { return { path: hit.path, exists: true, title: hit.path.split('/').pop(), summary: '', status: '', type: '', chars: 0, mtime: 0 }; }
}

// 답에 붙은 출처 꼬리표([위키: …], [원본: …], [내 기록: …])를 실제 파일로 푼다.
// sources는 답이 근거로 댄 파일(처음 나온 차례로 번호를 준다), tags는 답 속의 꼬리표마다 어느 번호인지다
// 웹 주소를 견줄 때 쓰는 꼴: 퍼센트로 적힌 글자를 풀고, 끝의 빗금과 #뒤를 뗀다
const webKey = (u) => { let s = String(u ?? '').trim().replace(/#.*$/, '').replace(/\/+$/, ''); try { s = decodeURI(s); } catch { /* 그대로 */ } return s.toLowerCase(); };
// 답의 마크다운 링크([글](https://…))를 출처 꼬리표로 바꾼다: 글 [웹: 주소]
// 답이 출처로 단 웹 주소 가운데 그 차례에 열어 읽은 것이 하나도 없는가(검색 결과의 짧은 글만 보고 답했다)
export function webUnopened(answer, web) {
  const cited = [...String(answer ?? '').matchAll(/\[웹\s*:\s*`?(https?:\/\/[^\s\]`]+)/g), ...String(answer ?? '').matchAll(/\]\((https?:\/\/[^\s)]+)\)/g)].map((m) => webKey(m[1].replace(/[.,)]+$/, '')));
  if (!cited.length) return false;
  const opened = new Set([...(web?.opened || []), ...(web?.pages || []).filter((p) => p.opened).map((p) => p.url)].map(webKey));
  return !cited.some((u) => opened.has(u));
}
export const webTags = (answer) => String(answer ?? '').replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, (all, label, url) => (/^(위키|원본|내 기록|웹)\s*:/.test(label) ? all : `${label} [웹: ${url}]`));
// webPages: 그 차례에 체인이 웹에서 찾거나 연 것([{ url, title, domain, opened }]). [웹: 주소] 꼬리표의 제목을 여기서 찾는다
export async function citesOf(answer, webPages = []) {
  const sources = [];
  const tags = [];
  const seen = new Map();
  for (const m of answer.matchAll(/\[(위키|원본|내 기록|웹)\s*:\s*([^\]\n]+)\]/g)) {
    if (tags.some((t) => t.tag === m[0])) continue;
    const body = m[2].trim().replace(/^`|`$/g, '');
    if (m[1] === '웹') {
      // 웹에서 온 문장의 출처. 파일이 아니라 바깥 주소다. seen은 이 차례에 실제로 찾거나 연 주소인지다
      const url = (/https?:\/\/[^\s<>"'`]+/.exec(body)?.[0] || '').replace(/[.,)\]]+$/, '');
      if (!url) continue;
      const key = 'web:' + webKey(url);
      if (!seen.has(key)) {
        const page = webPages.find((p) => webKey(p.url) === webKey(url)) || null;
        let domain = page?.domain || '';
        if (!domain) { try { domain = new URL(url).hostname; } catch { /* 주소가 아니다 */ } }
        seen.set(key, sources.length + 1);
        // from: 이 주소를 어떻게 봤는지. page(웹 도구로 열어 읽었다), browser(체인의 브라우저로 열어 읽었다), search(검색 결과에서만 봤다. 페이지를 열지 않았다), unseen(이 차례에 찾거나 연 적이 없는 주소다)
        const from = page?.opened ? (page.via === 'browser' ? 'browser' : 'page') : page ? 'search' : 'unseen';
        const note = from === 'page' || from === 'browser' ? '' : from === 'search' ? '검색 결과에서 본 것이다. 페이지를 열어 읽지 않았다' : '이 차례에 찾거나 연 적이 없는 주소다';
        sources.push({ n: sources.length + 1, kind: '웹', ref: url, url, path: '', exists: true, web: true, title: page?.title || domain || url, domain, seen: !!page, opened: !!page?.opened, from, note });
      }
      tags.push({ tag: m[0], kind: '웹', n: seen.get(key), where: '' });
      continue;
    }
    // 경로에 빈칸이 있을 수 있다(PJH md의 폴더 이름: "01. 개발"). 처음 나오는 .md까지를 경로로 본다
    const ref = /^(.+?\.md)(?![A-Za-z0-9])/.exec(body)?.[1] || body.split(/[\s,]+/)[0];
    const where = body.slice(ref.length).replace(/^[\s,·]+/, '').trim();
    const hit = await resolveRef('PJHbrain/CLAUDE.md', ref);
    const key = hit && !hit.dir ? hit.path : 'x:' + ref;
    if (!seen.has(key)) {
      const info = hit && !hit.dir ? await meta(hit.path) : { path: '', exists: false };
      seen.set(key, sources.length + 1);
      sources.push({ n: sources.length + 1, kind: m[1], ref, ...info });
    }
    tags.push({ tag: m[0], kind: m[1], n: seen.get(key), where });
  }
  return { sources, tags };
}
export async function readList(read) {
  const out = [];
  for (const ref of read) {
    const hit = await resolveRef('PJHbrain/CLAUDE.md', ref);
    out.push(hit && !hit.dir ? { ref, path: hit.path, exists: true } : { ref, path: '', exists: false });
  }
  return out;
}
