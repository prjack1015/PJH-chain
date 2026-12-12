// 승인 큐. 후보를 두는 곳이다.
//  - 후보는 정리(Dreaming)가 문서마다 만든 것과, 대화 에이전트가 낸 승인 요청 두 가지다.
//  - 상태는 셋이다: 후보(candidate) / 반영(applied) / 폐기(discarded).
//  - 후보 하나가 파일 하나다(data/candidates/<id>.json). 지우지 않는다.
// 이 파일은 넣고 꺼내기만 한다. 확정과 폐기가 하는 일은 lib/dream.js에 있다.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Refused, stateDir } from './stores.js';

export const STATUS = { candidate: '후보', applied: '반영', discarded: '폐기' };
export const KINDS = { knowledge: '남의 자료', mine: '본인의 결정·판단', request: '대화의 승인 요청' };
export const SOURCES = { dream: '정리', chat: '대화' };

const dir = () => path.join(stateDir(), 'candidates');
const okId = (id) => /^c-[0-9a-f]{8}$/.test(String(id));
const fileOf = (id) => path.join(dir(), id + '.json');

// 상태를 거르는 말은 영문과 한글을 다 받는다
export function statusKey(v) {
  const s = String(v ?? '').trim();
  if (!s || s === 'all' || s === '전체') return '';
  if (STATUS[s]) return s;
  const hit = Object.entries(STATUS).find(([, name]) => name === s);
  if (hit) return hit[0];
  throw new Refused(400, '상태는 candidate(후보), applied(반영), discarded(폐기), all 가운데 하나입니다');
}

async function write(c) {
  c.updatedAt = Date.now();
  await fs.mkdir(dir(), { recursive: true });
  const tmp = fileOf(c.id) + '.tmp';
  await fs.writeFile(tmp, JSON.stringify(c, null, 1), 'utf8');
  await fs.rename(tmp, fileOf(c.id));        // 반쯤 쓰인 파일이 읽히지 않게 한다
  return c;
}

export async function addCandidate(fields) {
  const now = Date.now();
  const c = {
    id: 'c-' + crypto.randomBytes(4).toString('hex'),
    source: 'dream', status: 'candidate', createdAt: now, updatedAt: now,
    kind: 'knowledge', kindWhy: '', summary: '',
    doc: null, place: null, plan: null, promote: false, promoteWhy: '', evidence: [], dropped: [], flags: [], blocked: '',
    policy: null, dreamId: '', runId: '', chat: null, result: null, discard: null, lastError: '',
    ...fields,
  };
  return write(c);
}
export async function getCandidate(id) {
  if (!okId(id)) return null;
  try { return JSON.parse(await fs.readFile(fileOf(id), 'utf8')); } catch { return null; }
}
export async function saveCandidate(c) { return write(c); }
// 읽어서 고치고 다시 쓴다. fn이 고친다
export async function patchCandidate(id, fn) {
  const c = await getCandidate(id);
  if (!c) return null;
  if (typeof fn === 'function') await fn(c); else Object.assign(c, fn);
  return write(c);
}

async function all() {
  let names = [];
  try { names = (await fs.readdir(dir())).filter((n) => /^c-[0-9a-f]{8}\.json$/.test(n)); } catch { return []; }
  const out = [];
  for (const n of names) {
    try { out.push(JSON.parse(await fs.readFile(path.join(dir(), n), 'utf8'))); } catch { /* 깨진 후보는 넘긴다 */ }
  }
  return out.sort((a, b) => b.createdAt - a.createdAt);
}
export async function listCandidates({ status = '', source = '', limit = 200 } = {}) {
  const want = statusKey(status);
  const items = await all();
  const counts = { candidate: 0, applied: 0, discarded: 0 };
  for (const c of items) if (counts[c.status] !== undefined) counts[c.status] += 1;
  const picked = items.filter((c) => (!want || c.status === want) && (!source || c.source === source)).slice(0, Math.min(500, Math.max(1, Number(limit) || 200)));
  return { items: picked, counts };
}
export async function findCandidate(pred) { return (await all()).find(pred) || null; }
export async function countCandidates() { return (await listCandidates({ limit: 1 })).counts; }

// 화면에 주는 꼴. 이름을 붙여 준다
export function publicCandidate(c) {
  if (!c) return null;
  return {
    ...c,
    statusName: STATUS[c.status] || '',
    kindName: KINDS[c.kind] || '',
    sourceName: SOURCES[c.source] || '',
    // 확정 단추를 살릴지: 후보이고, 막힌 까닭이 없을 때
    canConfirm: c.status === 'candidate' && !c.blocked,
    canDiscard: c.status === 'candidate',
  };
}
