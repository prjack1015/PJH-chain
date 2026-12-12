// 활동 피드. 수집, 정리, 승격, 되돌리기, 승인 요청, 확정과 폐기, 외부 AI에게 내준 것을 한 줄씩 적어 둔다.
// 에이전트 모니터링과 "자리를 비운 동안 한 일"이 이 기록을 읽는다.
//  - 줄마다 누가(코드, 에이전트, 본인, 외부 AI), 무엇을, 어느 문서에, 결과가 어땠는지, 이어지는 실행 기록 id가 있다.
//  - 덧붙이기만 한다. 앞의 줄은 고치지 않는다. 서버와 MCP 서버가 같은 파일에 붙인다.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { nfc, readText, stateDir } from './stores.js';
import { mask } from './secrets.js';
import { titleOf } from './frontmatter.js';

const file = () => path.join(stateDir(), 'activity.jsonl');

export const ACTORS = { code: '코드', agent: '에이전트', me: '본인', external: '외부 AI' };
export const TYPES = {
  intake: '수집', dream: '정리', candidate: '후보', place: '자리 옮기기', promote: '승격',
  request: '승인 요청', confirm: '확정', discard: '폐기', revert: '되돌리기', mcp: '외부 AI에게 내줌', briefing: '브리핑', card: '지식 카드', image: '그림 만들기',
  browser: '브라우저',
};
export const RESULTS = { ok: '됨', fail: '안 됨', wait: '기다림', skip: '넘김', info: '' };

const short = (v, n) => mask(String(v ?? '')).replace(/\s+/g, ' ').trim().slice(0, n);

// 문서의 제목: 머리말의 title → 본문의 첫 제목 줄 → 파일 이름. 화면이 경로 대신 보여 준다.
// 개인 기록 방(30_private)의 글은 제목도 내주지 않는다(화면에 내용을 내주지 않는 방이다)
async function docTitle(doc) {
  const name = doc.split('/').pop().replace(/\.md$/i, '');
  if (/^PJHbrain\/30_private(\/|$)/.test(doc)) return '개인 기록';
  if (!/\.md$/i.test(doc)) return name;
  try { return short(titleOf((await readText(doc)).text, name), 120) || name; } catch { return name; }
}

// 한 줄 적는다. 적지 못해도 하던 일은 멈추지 않는다
export async function record(e) {
  const at = Number(e.at) || Date.now();
  const row = {
    id: `a-${at.toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
    at,
    actor: ACTORS[e.actor] ? e.actor : 'code',
    actorName: ACTORS[e.actor] || ACTORS.code,
    who: short(e.who, 40),                         // 에이전트의 이름(정리 에이전트, 대화 에이전트)이나 외부 AI의 이름. 없으면 빈 문자열
    type: TYPES[e.type] ? e.type : 'dream',
    typeName: TYPES[e.type] || '',
    text: short(e.text, 300),                      // 무엇을 했는지 한 줄
    doc: e.doc ? nfc(String(e.doc)).slice(0, 400) : '',   // 어느 문서에
    title: '',                                     // 그 문서의 제목(doc이 있을 때만 채운다)
    result: RESULTS[e.result] !== undefined ? e.result : 'ok',
    resultName: RESULTS[e.result] ?? RESULTS.ok,
    detail: short(e.detail, 300),                  // 결과를 풀어 쓴 말(안 된 까닭 등)
    runId: String(e.runId || ''),                  // 이어지는 실행 기록(GET /api/runs/:id)
    candidateId: String(e.candidateId || ''),      // 이어지는 후보(GET /api/candidates/:id)
    dreamId: String(e.dreamId || ''),
    chatId: String(e.chatId || ''),
  };
  if (row.doc) row.title = e.title ? short(e.title, 120) : await docTitle(row.doc).catch(() => '');
  try {
    await fs.mkdir(stateDir(), { recursive: true });
    await fs.appendFile(file(), JSON.stringify(row) + '\n', 'utf8');
  } catch { /* 적지 못해도 일은 끝났다 */ }
  return row;
}

// since(밀리초) 뒤의 것만, 시간순(옛것이 먼저)으로 준다. limit을 넘으면 새것 쪽을 남긴다
export async function feed({ since = 0, limit = 200, types = null, order = 'asc' } = {}) {
  let raw = '';
  try { raw = await fs.readFile(file(), 'utf8'); } catch { /* 아직 아무 일도 없었다 */ }
  const want = types && types.length ? new Set(types) : null;
  let items = [];
  for (const l of raw.split('\n')) {
    if (!l.trim()) continue;
    try {
      const r = JSON.parse(l);
      if (r.at > since && (!want || want.has(r.type))) items.push(r);
    } catch { /* 깨진 줄 */ }
  }
  items.sort((a, b) => a.at - b.at);
  const total = items.length;
  const max = Math.min(1000, Math.max(1, Math.round(Number(limit)) || 200));
  if (items.length > max) items = items.slice(-max);
  const counts = {};
  for (const r of items) counts[r.type] = (counts[r.type] || 0) + 1;
  if (order === 'desc') items.reverse();
  return { items, counts, total, now: Date.now() };
}

// 체인이나 코드가 마지막으로 적은 줄의 시각(밀리초). 본인이 한 일(확정, 폐기, 되돌리기)의 줄은 건너뛴다. 없으면 0. 파일의 끝만 읽는다
export async function lastAt() {
  let fh = null;
  try {
    fh = await fs.open(file(), 'r');
    const { size } = await fh.stat();
    const len = Math.min(size, 16_384);
    const buf = Buffer.alloc(len);
    await fh.read(buf, 0, len, size - len);
    const lines = buf.toString('utf8').split('\n').filter((l) => l.trim());
    for (let i = lines.length - 1; i >= 0; i -= 1) { try { const row = JSON.parse(lines[i]); const at = Number(row.at); if (at > 0 && row.actor !== 'me') return at; } catch { /* 잘린 줄 */ } }
    return 0;
  } catch { return 0; } finally { await fh?.close().catch(() => {}); }
}

// 외부 AI에게 내준 기록(MCP 서버가 붙인다). 누가 무엇을 물었고 몇 글자를 돌려줬는지
const mcpFile = () => path.join(stateDir(), 'mcp.jsonl');
export async function recordMcp(row) {
  try {
    await fs.mkdir(stateDir(), { recursive: true });
    await fs.appendFile(mcpFile(), JSON.stringify({ at: Date.now(), ...row }) + '\n', 'utf8');
  } catch { /* 적지 못해도 답은 돌려준다 */ }
}
export async function mcpLog(limit = 200) {
  let raw = '';
  try { raw = await fs.readFile(mcpFile(), 'utf8'); } catch { return []; }
  const out = [];
  for (const l of raw.split('\n')) { if (!l.trim()) continue; try { out.push(JSON.parse(l)); } catch { /* 깨진 줄 */ } }
  return out.reverse().slice(0, limit);
}
