// 저장소 셋(PJH md, PJH file, PJH 브레인)을 읽고 쓰는 가장 아래층.
// 이 파일이 지키는 것
//  1. 경로를 받는 모든 일은 저장소 뿌리 밖으로 나가지 못한다.
//  2. 한글 이름은 NFC와 NFD가 섞일 수 있다. 짐작해 이어 붙이지 않고 폴더를 나열해 NFC로 견준다.
//  3. 새로 만드는 이름은 NFC로 쓴다. 있는 것을 덮어쓰지 않는다. 지우는 함수는 없다.
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

export const nfc = (s) => String(s).normalize('NFC');
export const APP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DATA_DIR = path.join(APP_DIR, 'data');

const DEFAULT_POS = path.join(DATA_DIR, 'sandbox', 'pos');

export const STORES = [
  { id: 'PJHmd', name: 'PJH md', does: '일하는 글. 브레인의 전단계.' },
  { id: 'PJHfile', name: 'PJH file', does: '파일 원본. 개인 파일 폴더.' },
  { id: 'PJHbrain', name: 'PJH 브레인', does: '남기는 지식. 고른 것만.' },
];
const STORE_IDS = STORES.map((s) => s.id);
export const INBOX = '00. 인박스';

export class Refused extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const S = { root: '', sandbox: false, stores: {} };

// 폴더 나열을 아주 잠깐 기억한다. 앱이 무엇을 쓰면 바로 잊는다.
const seen = new Map();
export function forget() { seen.clear(); }
async function namesIn(dirAbs) {
  const hit = seen.get(dirAbs);
  const now = Date.now();
  if (hit && now - hit.at < 1500) return hit.names;
  const names = await fs.readdir(dirAbs);
  seen.set(dirAbs, { at: now, names });
  if (seen.size > 400) seen.delete(seen.keys().next().value);
  return names;
}

// 폴더 안에서 이름을 NFC로 견주어 실제 이름을 찾는다
export async function findChild(dirAbs, name) {
  const want = nfc(name);
  let names;
  try { names = await namesIn(dirAbs); } catch { return null; }
  for (const n of names) if (nfc(n) === want) return n;
  return null;
}

// 절대 경로를 실제 이름으로 바꾼다. ASCII 조각은 그대로 잇고, 한글 조각만 나열해 견준다
async function realNames(abs) {
  const parts = path.resolve(abs).split(path.sep).filter(Boolean);
  let cur = path.sep;
  for (const p of parts) {
    // eslint-disable-next-line no-control-regex
    if (/^[\x00-\x7f]*$/.test(p)) { cur = path.join(cur, p); continue; }
    const hit = await findChild(cur, p);
    cur = path.join(cur, hit ?? p);
  }
  return cur;
}

export async function init() {
  const given = process.env.PJH_POS && process.env.PJH_POS.trim();
  let root = given ? path.resolve(given) : DEFAULT_POS;
  if (given && !path.isAbsolute(given)) {
    try { await fs.access(root); } catch { root = path.resolve(APP_DIR, given); }
  }
  root = await realNames(root);
  let st;
  try { st = await fs.stat(root); } catch { throw new Error(`저장소 뿌리를 찾지 못했습니다: ${root}`); }
  if (!st.isDirectory()) throw new Error(`저장소 뿌리가 폴더가 아닙니다: ${root}`);
  S.root = root;
  S.sandbox = path.resolve(root).startsWith(DATA_DIR + path.sep);
  for (const id of STORE_IDS) {
    const hit = await findChild(root, id);
    if (!hit) throw new Error(`저장소 ${id}가 뿌리에 없습니다: ${root}`);
    const abs = path.join(root, hit);
    S.stores[id] = { abs, real: await fs.realpath(abs) };
  }
  return info();
}

export function info() {
  const home = os.homedir();
  let label = S.root.startsWith(home) ? '~' + S.root.slice(home.length) : S.root;
  const drive = nfc(S.root).match(/GoogleDrive-[^/]+\/(.+)$/);
  if (drive) label = drive[1];
  if (S.sandbox) label = path.relative(APP_DIR, S.root);
  return { root: S.root, label: nfc(label).split(path.sep).join(' / '), sandbox: S.sandbox };
}
export const storeAbs = (id) => S.stores[id].abs;

// 글 속의 실제 경로를 저장소 경로로 바꾼다. 화면에 흘리는 줄, 실행 기록, 답에 이 컴퓨터의 경로(계정 이름이 든 폴더 이름)가 나가지 않게 하려는 것이다.
//  - 저장소의 실제 경로는 PJHbrain/…, PJHmd/…, PJHfile/…로 바꾼다. brainAs를 ''로 주면 브레인의 것은 작업 폴더에서 본 상대 경로가 된다(답에 쓴다).
//  - 홈 폴더 아래의 나머지 경로는 가린다.
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export const HIDDEN_PATH = '‹가린 경로›';
export function tidyPaths(text, { brainAs = 'PJHbrain' } = {}) {
  let out = String(text ?? '');
  if (!out || !S.root) return out;
  const pairs = [];
  for (const id of STORE_IDS) {
    const st = S.stores[id];
    if (!st) continue;
    const to = id === 'PJHbrain' ? brainAs : id;
    for (const abs of new Set([st.abs, st.real])) for (const form of new Set([abs, abs.normalize('NFC'), abs.normalize('NFD')])) pairs.push([form, to]);
  }
  pairs.sort((a, b) => b[0].length - a[0].length);
  for (const [abs, to] of pairs) {
    out = out.split(abs + '/').join(to ? to + '/' : '');
    out = out.split(abs).join(to || '.');
  }
  const home = os.homedir();
  for (const h of new Set([home, home.normalize('NFC'), home.normalize('NFD')])) {
    const e = escapeRe(h);
    out = out.replace(new RegExp(`(['"])${e}[^'"\\n]*\\1`, 'g'), `$1${HIDDEN_PATH}$1`);       // 따옴표로 싼 경로는 닫는 따옴표까지
    out = out.replace(new RegExp(`${e}(/[^\\s'"\`;|&()<>]*)?`, 'g'), HIDDEN_PATH);
  }
  return out;
}
// 앱이 남기는 기록(돈 기록, 넣은 기록, 추린 계획, 대화)을 두는 곳.
// 실제 저장소로 띄우면 app/data/, 모래상자로 띄우면 그 모래상자 옆의 state/다. 시험한 기록이 실제 기록에 섞이지 않는다
export const stateDir = () => (S.sandbox ? path.join(path.dirname(S.root), 'state') : DATA_DIR);

// "PJHmd/00. 인박스/글.md" 꼴의 경로를 저장소와 조각으로 가른다
export function parseLogical(p) {
  if (typeof p !== 'string' || !p.trim()) throw new Refused(400, '경로가 없습니다');
  if (p.includes('\0') || p.includes('\\')) throw new Refused(400, '쓸 수 없는 글자가 든 경로입니다');
  if (p.startsWith('/') || p.startsWith('~') || /^[A-Za-z]:/.test(p)) throw new Refused(400, '저장소 안의 경로만 받습니다');
  const segs = nfc(p).split('/').map((s) => s.trim()).filter((s) => s.length);
  if (segs.some((s) => s === '.' || s === '..')) throw new Refused(400, '저장소 밖으로 나가는 경로입니다');
  const store = segs.shift();
  if (!STORE_IDS.includes(store)) throw new Refused(400, '저장소 이름(PJHmd, PJHfile, PJHbrain)으로 시작해야 합니다');
  return { store, segs };
}

// 경로를 실제 자리로 바꾼다. 없는 꼬리는 NFC 이름 그대로 붙인다(새로 만들 때 쓴다)
export async function locate(p) {
  const { store, segs } = parseLogical(p);
  const base = S.stores[store];
  let cur = base.abs;
  let lastReal = base.abs;
  let exists = true;
  const out = [];
  for (const seg of segs) {
    let hit = exists ? await findChild(cur, seg) : null;
    if (hit === null) { exists = false; hit = seg; }
    cur = path.join(cur, hit);
    out.push(nfc(hit));
    if (exists) lastReal = cur;
  }
  // 바로가기(심볼릭 링크)를 타고 밖으로 나가는 것을 막는다
  const real = await fs.realpath(lastReal);
  if (real !== base.real && !real.startsWith(base.real + path.sep)) throw new Refused(403, '저장소 밖을 가리키는 경로입니다');
  return { store, segs: out, abs: cur, exists, logical: [store, ...out].join('/') };
}

// 절대 경로를 저장소 경로로 되돌린다. 저장소 밖이면 null
export function toLogical(abs) {
  const a = nfc(path.resolve(abs));
  for (const id of STORE_IDS) {
    for (const base of [nfc(S.stores[id].abs), nfc(S.stores[id].real)]) {
      if (a === base) return id;
      if (a.startsWith(base + path.sep)) return id + '/' + a.slice(base.length + 1).split(path.sep).join('/');
    }
  }
  return null;
}

const HIDE = (name) => name === '.DS_Store' || name === 'Icon\r' || (name.startsWith('.') && name !== '.claude');
export const extOf = (name) => { const m = /\.([A-Za-z0-9]{1,8})$/.exec(name); return m ? m[1].toLowerCase() : ''; };
const byName = (a, b) => (a.dir === b.dir ? a.name.localeCompare(b.name, 'ko', { numeric: true }) : a.dir ? -1 : 1);

export async function list(p) {
  const loc = await locate(p);
  if (!loc.exists) throw new Refused(404, '없는 폴더입니다');
  let ents;
  try { ents = await fs.readdir(loc.abs, { withFileTypes: true }); } catch { throw new Refused(400, '폴더가 아닙니다'); }
  const out = [];
  for (const e of ents) {
    if (HIDE(e.name) || e.isSymbolicLink()) continue;      // 바로가기는 보이지 않는다. 저장소 밖을 가리킬 수 있다
    let st;
    try { st = await fs.stat(path.join(loc.abs, e.name)); } catch { continue; }
    const name = nfc(e.name);
    out.push({ name, path: loc.logical + '/' + name, dir: st.isDirectory(), size: st.size, mtime: Math.round(st.mtimeMs), ext: st.isDirectory() ? '' : extOf(name) });
  }
  return { path: loc.logical, entries: out.sort(byName) };
}

// 폴더 아래의 파일을 모두 훑는다
export async function walk(p, { maxDepth = 12 } = {}) {
  const loc = await locate(p);
  const out = [];
  if (!loc.exists) return out;
  async function go(abs, logical, depth) {
    let ents;
    try { ents = await fs.readdir(abs, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      if (HIDE(e.name) || e.isSymbolicLink()) continue;
      const name = nfc(e.name);
      const next = path.join(abs, e.name);
      if (e.isDirectory()) { if (depth < maxDepth) await go(next, logical + '/' + name, depth + 1); } else if (e.isFile()) out.push({ path: logical + '/' + name, abs: next, name, ext: extOf(name) });
    }
  }
  await go(loc.abs, loc.logical, 0);
  return out;
}

export async function readText(p, limit = 2_000_000) {
  const loc = await locate(p);
  if (!loc.exists) throw new Refused(404, '없는 파일입니다');
  const st = await fs.stat(loc.abs);
  if (st.isDirectory()) throw new Refused(400, '폴더입니다');
  if (st.size > limit) throw new Refused(413, '글로 보기에는 너무 큰 파일입니다');
  return { loc, text: await fs.readFile(loc.abs, 'utf8'), size: st.size, mtime: Math.round(st.mtimeMs) };
}

// 폴더를 만든다. 이미 있는 조각은 실제 이름을 쓰고, 없는 조각만 NFC 이름으로 만든다
export async function ensureDir(p) {
  const loc = await locate(p);
  if (!loc.exists) { await fs.mkdir(loc.abs, { recursive: true }); forget(); }
  return locate(p);
}

// 같은 이름이 있으면 덮어쓰지 않고 번호를 붙인다
export async function freeName(dirAbs, name) {
  const want = nfc(name).replace(/[/\\\0]/g, ' ').trim() || '이름 없음';
  const m = /^(.*?)(\.[A-Za-z0-9]{1,8})?$/.exec(want);
  const stem = m[1] || want;
  const ext = m[2] || '';
  let names = [];
  try { names = (await fs.readdir(dirAbs)).map(nfc); } catch { /* 새 폴더 */ }
  const taken = new Set(names);
  if (!taken.has(want)) return want;
  for (let i = 2; i < 1000; i += 1) { const c = `${stem}-${i}${ext}`; if (!taken.has(c)) return c; }
  throw new Refused(409, '같은 이름이 너무 많습니다');
}

// 새 파일을 쓴다. dirLogical은 있어야 한다
export async function writeNew(dirLogical, name, data) {
  const dir = await locate(dirLogical);
  if (!dir.exists) throw new Refused(404, `넣을 폴더가 없습니다: ${dirLogical}`);
  for (let tries = 0; tries < 5; tries += 1) {
    const free = await freeName(dir.abs, name);
    try {
      await fs.writeFile(path.join(dir.abs, free), data, { flag: 'wx' });
      forget();
      return { logical: dir.logical + '/' + free, abs: path.join(dir.abs, free), name: free };
    } catch (err) { if (err.code !== 'EEXIST') throw err; forget(); }
  }
  throw new Refused(409, '파일을 만들지 못했습니다');
}

// 이미 있는 글의 내용을 바꿔 쓴다(머리말에 한 줄 적을 때만 쓴다)
export async function rewrite(p, text) {
  const loc = await locate(p);
  if (!loc.exists) throw new Refused(404, '없는 파일입니다');
  await fs.writeFile(loc.abs, text, 'utf8');
  forget();
  return loc;
}

// 저장소 안에서 파일을 옮긴다. 같은 이름이 있으면 번호를 붙인다
export async function move(fromLogical, toDirLogical) {
  const from = await locate(fromLogical);
  if (!from.exists) throw new Refused(404, '옮길 파일이 없습니다');
  const dir = await ensureDir(toDirLogical);
  if (dir.store !== from.store) throw new Refused(400, '같은 저장소 안에서만 옮깁니다');
  const name = await freeName(dir.abs, from.segs[from.segs.length - 1]);
  await fs.rename(from.abs, path.join(dir.abs, name));
  forget();
  return { from: from.logical, to: dir.logical + '/' + name };
}

// 맨 위 칸을 이름으로 찾는다. 못 찾으면 앞의 번호로 짚는다
export async function topFolder(store, name) {
  const base = S.stores[store].abs;
  const hit = await findChild(base, name);
  if (hit) return store + '/' + nfc(hit);
  const num = /^\d\d\./.exec(name);
  if (num) for (const n of await namesIn(base)) if (nfc(n).startsWith(num[0])) return store + '/' + nfc(n);
  return null;
}
