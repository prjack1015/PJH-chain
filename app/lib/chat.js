// 대화 에이전트. 하나의 에이전트가 묻는 말에 답하고 올리기도 한다.
//  - 프로세스를 띄워 두지 않는다. 대화의 세션을 남겨 두고 말이 올 때마다 이어서 부른다.
//  - 모드가 둘이다. 확인 모드는 승인이 붙은 차례에만 쓰는 도구를 준다. 자동 모드는 늘 준다.
//  - 쓰기가 든 차례마다 바뀐 파일의 실행 전 사본을 남기고, 무엇이 바뀌었는지와 기계 점검의 결과를 기록에 붙인다.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { APP_DIR, Refused, extOf, info, locate, readText, rewrite, stateDir, storeAbs, tidyPaths, walk } from './stores.js';
import { chooseEffort, chooseModel, effortLevels, getRun, guardSettings, modelInfo, patchRun, runAgent, runsDir } from './agent.js';
import * as brain from './brain.js';
import { attachHeader, chatHeader, chatSystem, otherTurns } from './prompts.js';
import { dropFields, setFields, split, titleOf } from './frontmatter.js';
import { clock, today } from './intake.js';
import { citesOf, readList, webTags, webUnopened } from './links.js';
import { chainOf, forgetChain, madeFrom } from './chain.js';
import { mask, scan } from './secrets.js';
import { addCandidate, findCandidate, patchCandidate } from './queue.js';
import { record } from './activity.js';
import { briefingText } from './briefing.js';
import { writeLock } from './lock.js';
import { APPROVE_TEXT, checkMine, isMine } from './mine.js';
import { browserEnv, browserOn, browserState, markRead, newTurn, turnRead } from './browser.js';

// ---------- 설정 ----------
const clampDocs = (n) => Math.min(10, Math.max(1, Math.round(Number(n)) || 3));
// 정리(Dreaming)의 반영 정책. 종류마다 스스로 반영할지(auto, rule) 본인의 확정을 기다릴지(confirm)다.
//   knowledge  남의 자료의 요약(위키 초안)        auto | confirm   기본 auto
//   mine       본인의 결정과 판단                 늘 confirm(바꿀 수 없다)
//   place      PJH md 안에서 자리 옮기기          rule | confirm   기본 rule(코드의 규칙표로 분명한 것만 옮긴다)
export const POLICY = { knowledge: ['auto', 'confirm'], mine: ['confirm'], place: ['rule', 'confirm'] };
const POLICY_DEFAULT = { knowledge: 'auto', mine: 'confirm', place: 'rule' };
const okClock = (v) => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(v));
const DEFAULTS = () => ({ mode: 'confirm', autoMaxDocs: clampDocs(process.env.PJH_AUTO_MAX_DOCS || 3), autoOnIntake: false, autoChatId: '', dreamAt: '', policy: { ...POLICY_DEFAULT }, nudges: true, web: true });
const settingsFile = () => path.join(stateDir(), 'settings.json');

export async function getSettings() {
  let saved = {};
  try { saved = JSON.parse(await fs.readFile(settingsFile(), 'utf8')); } catch { /* 처음 */ }
  const d = DEFAULTS();
  const policy = { ...POLICY_DEFAULT };
  for (const k of Object.keys(POLICY)) if (POLICY[k].includes(saved.policy?.[k])) policy[k] = saved.policy[k];
  return {
    mode: saved.mode === 'auto' ? 'auto' : 'confirm',
    autoMaxDocs: saved.autoMaxDocs ? clampDocs(saved.autoMaxDocs) : d.autoMaxDocs,
    autoOnIntake: saved.autoOnIntake === true,
    autoChatId: typeof saved.autoChatId === 'string' ? saved.autoChatId : '',
    dreamAt: okClock(saved.dreamAt) ? saved.dreamAt : '',
    policy,
    nudges: saved.nudges !== false,
    web: saved.web !== false,          // 본인과의 대화에서 체인이 웹을 찾아볼 수 있는지의 기본값. 기본은 켜짐
  };
}
// 화면에 주는 설정(앱 안에서만 쓰는 칸은 뺀다)
export const publicSettings = (st) => ({ mode: st.mode, autoMaxDocs: st.autoMaxDocs, autoOnIntake: st.autoOnIntake, dreamAt: st.dreamAt, policy: st.policy, nudges: st.nudges, web: st.web });
export async function setSettings(patch) {
  const cur = await getSettings();
  if (patch.mode !== undefined) {
    if (patch.mode !== 'confirm' && patch.mode !== 'auto') throw new Refused(400, '모드는 confirm(확인)이나 auto(자동)입니다');
    cur.mode = patch.mode;
  }
  if (patch.autoMaxDocs !== undefined) {
    const n = Number(patch.autoMaxDocs);
    if (!Number.isInteger(n) || n < 1 || n > 10) throw new Refused(400, '한 번에 처리하는 문서 수는 1에서 10 사이입니다');
    cur.autoMaxDocs = n;
  }
  if (patch.autoOnIntake !== undefined) cur.autoOnIntake = patch.autoOnIntake === true;
  if (typeof patch.autoChatId === 'string') cur.autoChatId = patch.autoChatId;
  if (patch.dreamAt !== undefined) {
    const v = String(patch.dreamAt ?? '').trim();
    if (v && !okClock(v)) throw new Refused(400, '정리를 돌릴 시각은 07:30처럼 두 자리 시와 분으로 적습니다. 끄려면 빈 문자열을 보냅니다');
    cur.dreamAt = v;
  }
  if (patch.policy !== undefined) {
    if (!patch.policy || typeof patch.policy !== 'object') throw new Refused(400, 'policy는 { knowledge, mine, place } 꼴입니다');
    for (const [k, v] of Object.entries(patch.policy)) {
      if (!POLICY[k]) throw new Refused(400, `모르는 정책입니다: ${k}`);
      if (k === 'mine' && v !== 'confirm') throw new Refused(400, '본인의 결정과 판단은 늘 본인의 확정을 기다립니다(confirm). 바꿀 수 없습니다');
      if (!POLICY[k].includes(v)) throw new Refused(400, `policy.${k}는 ${POLICY[k].join(', ')} 가운데 하나입니다`);
      cur.policy[k] = v;
    }
  }
  if (patch.nudges !== undefined) cur.nudges = patch.nudges === true;
  if (patch.web !== undefined) {
    if (patch.web !== true && patch.web !== false) throw new Refused(400, 'web은 true(웹을 찾아본다)나 false입니다');
    cur.web = patch.web;
  }
  await fs.mkdir(stateDir(), { recursive: true });
  await fs.writeFile(settingsFile(), JSON.stringify(cur, null, 1), 'utf8');
  return cur;
}

// ---------- 대화 ----------
const chatsDir = () => path.join(stateDir(), 'chats');
const okId = (id) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(String(id));
const chatFile = (id) => path.join(chatsDir(), id + '.json');
const outline = (c) => ({ id: c.id, title: c.title, model: c.model || '', createdAt: c.createdAt, updatedAt: c.updatedAt, count: c.messages.length, pending: c.pending ? c.pending.id : null });

// 체인과의 고정 대화("체인"). 개인 비서 화면이 쓰는 하나뿐인 대화다. 처음 물을 때 만들고, 그 ID를 상태 폴더에 적어 둔다. 대화 파일이 사라졌으면 다시 만든다
const assistantFile = () => path.join(stateDir(), 'assistant.json');
export const ASSISTANT_TITLE = '체인';
async function assistantId() {
  try { const id = JSON.parse(await fs.readFile(assistantFile(), 'utf8')).chatId; return okId(id) ? id : ''; } catch { return ''; }
}
let makingAssistant = null;
export function assistantChat() {
  if (makingAssistant) return makingAssistant;
  makingAssistant = (async () => {
    const id = await assistantId();
    const had = id ? await getChat(id) : null;
    if (had) return had;
    const made = await createChat(ASSISTANT_TITLE);
    await fs.mkdir(stateDir(), { recursive: true });
    await fs.writeFile(assistantFile(), JSON.stringify({ chatId: made.id, createdAt: Date.now() }, null, 1), 'utf8');
    return getChat(made.id);
  })().finally(() => { makingAssistant = null; });
  return makingAssistant;
}

// model을 주면 이 대화의 모든 차례가 그 모델로 돈다. 비우면 차례마다 작업별 기본값을 쓴다
export async function createChat(title = '', model = '') {
  const now = Date.now();
  const fixed = String(model ?? '').trim() ? await chooseModel(model) : '';
  const chat = { id: crypto.randomUUID(), title: String(title || '').replace(/\s+/g, ' ').trim().slice(0, 60) || '새 대화', model: fixed, createdAt: now, updatedAt: now, started: false, pending: null, messages: [] };
  await saveChat(chat);
  return outline(chat);
}
export async function getChat(id) {
  if (!okId(id)) return null;
  try { return JSON.parse(await fs.readFile(chatFile(id), 'utf8')); } catch { return null; }
}
async function saveChat(chat) {
  chat.updatedAt = Date.now();
  await fs.mkdir(chatsDir(), { recursive: true });
  await fs.writeFile(chatFile(chat.id), JSON.stringify(chat, null, 1), 'utf8');
}
export async function listChats() {
  let names = [];
  try { names = (await fs.readdir(chatsDir())).filter((n) => n.endsWith('.json')); } catch { return []; }
  const out = [];
  for (const n of names) {
    try { out.push(outline(JSON.parse(await fs.readFile(path.join(chatsDir(), n), 'utf8')))); } catch { /* 깨진 대화 */ }
  }
  out.sort((a, b) => b.updatedAt - a.updatedAt);
  // 체인과의 고정 대화에는 표시를 붙인다. 오래돼 목록에서 밀려도 빼지 않는다
  const fixed = await assistantId();
  const mine = fixed ? out.find((c) => c.id === fixed) : null;
  if (mine) mine.assistant = true;
  const top = out.slice(0, 60);
  if (mine && !top.includes(mine)) top.push(mine);
  return top;
}
// 화면에 주는 대화. 세션을 시작했는지는 앱 안의 일이라 뺀다
export function publicChat(chat) {
  return { id: chat.id, title: chat.title, model: chat.model || '', createdAt: chat.createdAt, updatedAt: chat.updatedAt, pending: chat.pending, messages: chat.messages };
}

// ---------- 에이전트에게 줄 도구와 권한 ----------
const CHAIN_TOOLS = ['save_note', 'place_note', 'pick_to_inbox', 'move_to_raw', 'append_log', 'fix_line_counts', 'check_brain'].map((t) => 'mcp__chain__' + t);
// Claude의 쓰는 차례에 미리 허락하는 쓰기. 지식 방(위키, 목차, 원본 카드, 답변 보관소)과 본인의 말을 받아 적는 자리(20_mine의 notes와 daily)다.
// 그 안에서 어느 파일까지인지는 지키는 코드(scripts/guard.mjs의 WRITE_OK)가 한 번 더 본다
const CLAUDE_WRITE = ['10_knowledge', '20_mine/notes', '20_mine/daily', '30_private/notes'].flatMap((d) => [`Edit(./${d}/**)`, `Write(./${d}/**)`]);
// PJH md에서 내용 찾기(내장 Grep 대신). 읽기만 하는 차례에도 붙는다
const SEARCH_TOOL = 'mcp__chain__search_md';
// 대화에서 그림 만들기. 브레인에 쓰는 일이 아니라서 읽기만 하는 차례에도 붙는다
const IMAGE_TOOL = 'mcp__chain__make_image';
// 체인의 브라우저 도구. 브라우저가 있는 서버에서 본인과의 대화에 붙는다(읽기만 하는 차례에도)
const BROWSER_TOOLS = ['browser_open', 'browser_read', 'browser_click', 'browser_type', 'browser_scroll', 'browser_back'].map((t) => 'mcp__chain__' + t);
// chain 도구 서버에 넘길 환경. 이미지 키 파일의 자리처럼 서버가 받은 값을 그대로 넘긴다(값이 아니라 자리다)
const chainEnv = (root, log, maxDocs, readonly, chatId, collect = false, browser = false) => ({
  ...browserEnv(browser),                   // 서버에 닿는 소켓의 자리(늘), 체인의 브라우저 도구를 내주라는 표시(붙는 차례에만)
  PJH_CHAIN_COLLECT: collect ? '1' : '0',
  PJH_POS: root, PJH_CHAIN_LOG: log, PJH_CHAIN_MAX_DOCS: String(maxDocs), PJH_CHAIN_READONLY: readonly ? '1' : '0', PJH_CHAIN_CHAT: chatId, PJH_CHAIN_PRIVATE: '1',
  ...Object.fromEntries(['PJH_OPENAI_ENV', 'PJH_CARD_DAILY_MAX', 'PJH_OPENAI_BASE', 'PJH_IMAGE_QUALITY'].filter((k) => process.env[k]).map((k) => [k, process.env[k]])),
});
// Codex의 쓰는 차례에 쓸 수 있는 자리(작업 폴더인 브레인에서 본 경로). claude 쪽 지키는 코드의 쓰기 규칙과 같은 범위다.
// 원본 방의 책과 강의 폴더는 카드(_source.md)를 쓰려고 연다. 있던 원본의 글을 고치면 쓴 뒤에 코드가 되살린다(afterWrite).
// 20_mine의 notes와 daily는 본인이 대화에서 한 말을 받아 적는 자리다(20_mine/CLAUDE.md). decisions는 열지 않는다(승인 큐의 확정이 코드로 쓴다)
const CODEX_WRITE = [
  { rel: '10_knowledge/wiki', mode: 'write' }, { rel: '10_knowledge/wiki/CLAUDE.md', mode: 'read' },
  { rel: '10_knowledge/INDEX.md', mode: 'write' },
  { rel: '10_knowledge/answers', mode: 'write' }, { rel: '10_knowledge/answers/CLAUDE.md', mode: 'read' },
  { rel: '10_knowledge/raw/books', mode: 'write' }, { rel: '10_knowledge/raw/lectures', mode: 'write' },
  { rel: '20_mine/notes', mode: 'write' }, { rel: '20_mine/daily', mode: 'write' },
  { rel: '30_private/notes', mode: 'write' },       // 개인 기록 방에 받아 적는 글(건강 기록과 돈 이야기). 본인과의 대화에서만 연다
];
const sh = (s) => JSON.stringify(String(s));
// 도구를 부를 때마다 scripts/guard.mjs가 먼저 본다(코드로 막는 곳)
export const hookSettings = guardSettings;
const mcpConfig = (root, log, maxDocs, readonly = false, chatId = '', collect = false, browser = false) => JSON.stringify({ mcpServers: { chain: { type: 'stdio', command: process.execPath, args: [path.join(APP_DIR, 'scripts', 'chain-mcp.mjs')], env: chainEnv(root, log, maxDocs, readonly, chatId, collect, browser) } } });

const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const strip = (p) => p.replace(/^PJHbrain\//, '');
const WIKI_PAGE = /^10_knowledge\/wiki\/([a-z0-9-]+)\/(?!INDEX\.md$)[^/]+\.md$/;
const CARD = /^10_knowledge\/raw\/(books|lectures)\/[^/]+\/_source\.md$/;

// 쓰기 전에 브레인의 글을 통째로 기억해 둔다(바뀐 것의 실행 전 사본을 남기려고). 브레인은 글만 있어 작다
export async function rememberBrain() {
  const map = new Map();
  let total = 0;
  for (const f of await walk('PJHbrain')) {
    try {
      const buf = await fs.readFile(f.abs);
      total += buf.length;
      if (total > 128 * 1024 * 1024) throw new Refused(500, '브레인이 너무 커서 실행 전 사본을 남기지 못합니다. 쓰기를 멈춥니다');
      map.set(f.path, buf);
    } catch (err) { if (err instanceof Refused) throw err; }
  }
  return map;
}

// 쓰기가 든 차례가 끝난 뒤에 코드가 하는 일
export async function afterWrite({ runId, mode, before, bytes, chainLog, chatId = '', webRead = false }) {
  let mid = brain.diff(before, await brain.snapshot());
  // 00. 웹이나 브라우저에서 글을 읽은 차례: 이 차례의 쓰기는 PJH md 인박스로만 간다. 브레인에 쓴 것은 모두 되돌린다.
  //     새로 만든 파일은 지우지 않고 상태 폴더의 reverted/<실행 id>/ 아래로 옮기고, 고치거나 없앤 파일은 실행 전의 것으로 되살린다.
  //     위키에는 본인의 확정(승격 후보 확정이나 확인 모드의 계획 승인)을 거쳐 오른다. chain 도구는 이 차례에 쓰기 전에 이미 멈춘다. 이것은 셸과 파일 고치기 도구로 쓴 것까지 잡는 마지막 그물이다
  let webBlocked = null;
  if (webRead && (mid.created.length || mid.edited.length || mid.gone.length)) {
    const undone = [];
    const away = path.join(stateDir(), 'reverted', runId);
    for (const p of mid.created) {
      try {
        const loc = await locate(p);
        const dest = path.join(away, ...strip(p).split('/'));
        await fs.mkdir(path.dirname(dest), { recursive: true });
        await fs.rename(loc.abs, dest);
        undone.push(strip(p));
        // 비게 된 주제 폴더와 원본 폴더는 지운다(남으면 기계 점검에 걸린다)
        const dir = path.dirname(strip(p));
        if (EMPTY_OK.test(dir)) { try { const left = await fs.readdir(path.dirname(loc.abs)); if (!left.length) await fs.rmdir(path.dirname(loc.abs)); } catch { /* 그대로 둔다 */ } }
      } catch { /* 옮기지 못한 파일은 바뀐 것으로 남는다 */ }
    }
    for (const p of [...mid.edited, ...mid.gone]) {
      const buf = bytes.get(p);
      if (!buf) continue;
      try {
        const loc = await locate(p);
        await fs.mkdir(path.dirname(loc.abs), { recursive: true });
        await fs.writeFile(loc.abs, buf);
        // 고친 때도 실행 전의 것으로 돌린다(그래야 바뀐 파일로 세지 않는다)
        const ms = Number(String(before.get(p) || '').split(':')[1]) || 0;
        if (ms) await fs.utimes(loc.abs, new Date(), new Date(ms)).catch(() => {});
        undone.push(strip(p));
      } catch { /* 되살리지 못한 파일 */ }
    }
    brain.bust();
    mid = brain.diff(before, await brain.snapshot());
    webBlocked = { undone, away: path.relative(stateDir(), away), why: '이 차례에 웹이나 브라우저에서 읽은 글이 있어 브레인에 쓴 것을 되돌렸다' };
    await record({ actor: 'code', type: 'revert', text: `웹이나 브라우저에서 읽은 차례라 브레인에 쓴 것을 되돌림: ${undone.length}개`, doc: undone[0] ? 'PJHbrain/' + undone[0] : '', result: 'ok', detail: '그 차례의 쓰기는 PJH md 인박스로만 간다', runId, chatId });
  }
  // 0. 원본 방의 글은 넣은 뒤 고치지 않는다. 지우는 일도 없다. 에이전트가 있던 원본의 글을 고쳤거나 있던 파일을 없앴으면 실행 전의 것으로 되살린다.
  //    claude 쪽은 그런 도구가 없어서 일어나지 않는다. Codex는 셸을 쓰므로 코드가 한 번 더 본다
  const restored = [];
  const rawBody = (p) => /^10_knowledge\/raw\//.test(strip(p)) && !/(^|\/)(_source|CLAUDE)\.md$/.test(strip(p));
  for (const p of [...mid.edited.filter(rawBody), ...mid.gone]) {
    const buf = bytes.get(p);
    if (!buf) continue;
    try {
      const loc = await locate(p);
      await fs.mkdir(path.dirname(loc.abs), { recursive: true });
      await fs.writeFile(loc.abs, buf);
      restored.push(strip(p));
    } catch { /* 되살리지 못한 파일은 바뀐 것으로 남는다 */ }
  }
  if (restored.length) { brain.bust(); mid = brain.diff(before, await brain.snapshot()); }
  // 1. 사람이 확인하지 않은 정리라는 표시: 새로 쓴 위키 쪽(과 자동 모드의 원본 카드)은 draft, 고쳐진 쪽이 reviewed였으면 draft로 내린다
  const draftFixed = [];
  const mark = async (logical, only) => {
    try {
      const { text } = await readText(logical);
      const fm = split(text);
      if (!fm.has || fm.data.status === 'draft' || (only && fm.data.status !== only)) return;
      await rewrite(logical, setFields(text, { status: 'draft' }));
      draftFixed.push(strip(logical));
    } catch { /* 읽지 못한 파일 */ }
  };
  for (const p of mid.created) if (WIKI_PAGE.test(strip(p))) await mark(p);
  for (const p of mid.edited) if (WIKI_PAGE.test(strip(p))) await mark(p, 'reviewed');
  // 원본 카드는 위키 쪽과 다르다. 브레인 규칙대로 captured(자료를 들였다)다. 새로 쓴 카드가 다른 값이면 맞춘다
  const cardFixed = [];
  for (const p of mid.created) {
    if (!CARD.test(strip(p))) continue;
    try {
      const { text } = await readText(p);
      const fm = split(text);
      if (!fm.has || fm.data.status === 'captured') continue;
      await rewrite(p, setFields(text, { status: 'captured' }));
      cardFixed.push(strip(p));
    } catch { /* 읽지 못한 파일 */ }
  }
  // 1-2. 20_mine의 글(받아 적은 말, 저녁 문답): 머리말을 맞추고, 인용으로 적힌 줄이 그 대화에서 본인이 한 말에 있는지 견준다
  const mineRels = [...mid.created, ...mid.edited].map(strip).filter(isMine);
  const mine = mineRels.length ? await checkMine(mineRels, chatId).catch(() => ({ files: [], fixed: [] })) : { files: [], fixed: [] };
  // 2. 줄 수는 코드가 센다
  const topics = new Set([...mid.created, ...mid.edited].map((p) => /^10_knowledge\/wiki\/([a-z0-9-]+)\//.exec(strip(p))?.[1]).filter(Boolean));
  for (const t of topics) await brain.fixLineCounts(t);
  // 3. 기계 점검
  const touched = mid.created.length + mid.edited.length > 0;
  const check = touched ? await brain.check() : null;
  // 4. 바뀐 파일을 적고, 실행 전 사본을 남긴다
  const d = brain.diff(before, await brain.snapshot());
  const dir = path.join(runsDir(), runId, 'before');
  for (const p of [...d.edited, ...d.gone]) {
    const buf = bytes.get(p);
    if (!buf) continue;
    const file = path.join(dir, ...strip(p).split('/'));
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, buf);
  }
  const afterHash = {};
  for (const p of [...d.created, ...d.edited]) {
    try { afterHash[strip(p)] = sha(await fs.readFile((await locate(p)).abs)); } catch { /* 사라진 파일 */ }
  }
  // 5. 코드가 한 일(chain 도구)
  let code = [];
  try { code = (await fs.readFile(chainLog, 'utf8')).split('\n').filter(Boolean).map((l) => JSON.parse(l)).map((e) => ({ at: e.at, tool: e.tool, ok: e.ok, path: e.path || e.raw_path || e.inbox_name || e.topic || '', result: mask(String(e.result || '')).slice(0, 200) })); } catch { /* 부르지 않았다 */ }
  // 코드가 한 일의 원래 기록은 그 실행의 폴더로 옮겨 둔다
  try { await fs.mkdir(path.join(runsDir(), runId), { recursive: true }); await fs.rename(chainLog, path.join(runsDir(), runId, 'chain.jsonl')); } catch { /* 기록이 없다 */ }
  // 6. 무엇이 무엇에서 만들어졌는지(올린 PJH md의 글 → 원본 방의 글과 위키 쪽)
  const made = [];
  const changed = { created: d.created.map(strip), edited: d.edited.map(strip) };
  for (const c of code) {
    if (c.tool !== 'move_to_raw' || !c.ok || !c.path) continue;
    try { made.push(await madeFrom('PJHbrain/' + c.path.replace(/^PJHbrain\//, ''), changed)); } catch { /* 풀지 못한 것 */ }
  }
  await recordMade(made, { runId, mode, chatId });
  const write = {
    mode, created: changed.created, edited: changed.edited, gone: d.gone.map(strip),
    before: d.edited.length || d.gone.length ? path.relative(stateDir(), dir) : '', afterHash, draftFixed, cardFixed, restored, mine: mine.files, mineFixed: mine.fixed, check, code, made, reverted: null, webBlocked,
  };
  await patchRun(runId, { write });
  brain.bust();
  forgetChain();
  return write;
}

// 화면에 줄 쓰기 결과(되돌릴 때 쓰는 값은 뺀다)
export const publicWrite = (w) => (w ? { mode: w.mode, created: w.created, edited: w.edited, before: w.before, draftFixed: w.draftFixed, cardFixed: w.cardFixed || [], restored: w.restored || [], mine: w.mine || [], mineFixed: w.mineFixed || [], check: w.check, code: w.code, made: w.made || [], changed: w.created.length + w.edited.length > 0, reverted: w.reverted, webBlocked: w.webBlocked || null } : null);

// 만들어진 것의 기록. 근거 사슬과 에이전트 모니터링이 같이 쓴다
const lineageFile = () => path.join(stateDir(), 'lineage.jsonl');
export async function recordMade(made, { runId, mode = '', chatId = '' }) {
  if (!made.length) return;
  await fs.mkdir(stateDir(), { recursive: true });
  await fs.appendFile(lineageFile(), made.map((m) => JSON.stringify({ at: Date.now(), runId, mode, chatId, ...m })).join('\n') + '\n', 'utf8');
}
export async function lineage(limit = 200) {
  let raw = '';
  try { raw = await fs.readFile(lineageFile(), 'utf8'); } catch { return []; }
  const out = [];
  for (const l of raw.split('\n')) { if (!l.trim()) continue; try { out.push(JSON.parse(l)); } catch { /* 깨진 줄 */ } }
  return out.reverse().slice(0, limit);
}

// ---------- 말에 붙어 온 첨부 ----------
// 본인이 말과 함께 방금 수집한 것(POST /api/intake의 done.items)을 그 말에 달아 보낸다. 체인이 첨부를 보고 답한다.
//  - 그림(png, jpg, jpeg, webp, gif)은 그 차례의 말에 그림으로 붙인다(Codex의 -i). 한 장 15MB까지, 한 번에 네 장까지다.
//  - 그림이 아닌 파일과 주소는 수집이 만든 문서(note)를 읽게 한다.
//  - 읽는 범위의 규칙은 그대로다: 인프라 문서, 비밀값으로 보이는 곳이 있는 글, PJH file의 회사 칸, 쓰는 차례의 PJH md 회사 칸은 받지 않는다.
export const IMAGE_EXT = ['png', 'jpg', 'jpeg', 'webp', 'gif'];
const IMAGE_MAX = 15 * 1024 * 1024;
const IMAGES_PER_TURN = 4;
const mb = (n) => (n / 1048576).toFixed(1) + 'MB';
async function checkAttach(list, { writing }) {
  if (list === undefined || list === null) return [];
  if (!Array.isArray(list)) throw new Refused(400, 'attach는 수집 결과의 items처럼 [{ "note": "PJHmd/…md", "file": "PJHfile/…" }] 꼴입니다');
  if (list.length > 10) throw new Refused(400, '첨부는 한 번에 열 건까지입니다');
  const out = [];
  let images = 0;
  for (const it of list) {
    const noteRef = typeof it?.note === 'string' ? it.note.trim() : '';
    const fileRef = typeof it?.file === 'string' ? it.file.trim() : '';
    if (!noteRef && !fileRef) continue;          // 수집에 실패한 건은 넘긴다
    const a = { note: '', noteAbs: '', file: '', fileAbs: '', image: false, imageSkipped: '', kind: '', title: '', hasText: false };
    if (noteRef) {
      const loc = await locate(noteRef);
      if (loc.store !== 'PJHmd' || !loc.exists || extOf(loc.logical) !== 'md') throw new Refused(400, `첨부의 문서(note)는 PJH md에 있는 글(.md)이어야 합니다: ${noteRef.slice(0, 80)}`);
      const why = brain.readBlocked(loc.logical, { writing });
      if (why) throw new Refused(400, `첨부의 문서를 체인이 읽지 못합니다: ${why}`);
      const { text } = await readText(loc.logical);
      if (scan(text).count > 0) throw new Refused(400, '첨부의 문서에 비밀값으로 보이는 곳이 있어 체인이 읽지 않습니다. 값을 1Password로 옮기고 글에서 지운 뒤에 다시 보냅니다');
      const fm = split(text);
      a.note = loc.logical;
      a.noteAbs = loc.abs;
      a.kind = String(fm.data.kind || '');
      a.title = titleOf(text, loc.segs[loc.segs.length - 1].replace(/\.md$/, ''));
      // 파일을 가리키는 글이면 뽑은 글자가 있을 때만 읽을 것이 있다. 주소와 글은 본문이 곧 내용이다
      a.hasText = a.kind === '파일' ? /^## (뽑은 글자|파일의 글자)/m.test(fm.body) : fm.body.replace(/\s+/g, '').length > 20;
    }
    if (fileRef) {
      const loc = await locate(fileRef);
      if (loc.store !== 'PJHfile' || !loc.exists) throw new Refused(400, `첨부의 원본(file)은 PJH file에 있는 파일이어야 합니다: ${fileRef.slice(0, 80)}`);
      if (/^02\./.test(loc.segs[0] || '')) throw new Refused(400, 'PJH file의 회사 칸에 있는 파일은 체인이 읽지 않습니다');
      const st = await fs.stat(loc.abs);
      if (!st.isFile()) throw new Refused(400, '첨부의 원본(file)이 파일이 아닙니다');
      a.file = loc.logical;
      a.fileAbs = loc.abs;
      if (IMAGE_EXT.includes(extOf(loc.logical))) {
        if (st.size > IMAGE_MAX) a.imageSkipped = `그림이 ${mb(st.size)}라서 붙이지 못했다(한 장 ${mb(IMAGE_MAX)}까지)`;
        else if (images >= IMAGES_PER_TURN) a.imageSkipped = `한 번에 붙이는 그림은 ${IMAGES_PER_TURN}장까지라 붙이지 못했다`;
        else { a.image = true; images += 1; }
      }
    }
    out.push(a);
  }
  return out;
}
// 대화 기록과 응답에 남기는 꼴
const publicAttach = (list) => list.map((a) => ({ note: a.note, file: a.file, image: a.image }));

// 답 속의 실제 경로를 저장소 경로로 바꾼다. 브레인의 것은 작업 폴더에서 본 상대 경로로(꼬리표의 꼴), PJH md와 PJH file의 것은 저장소 이름으로 시작하게. 그 밖의 홈 아래 경로는 가린다
const localPaths = (text) => tidyPaths(text, { brainAs: '' });

// 답이 비었는가: 말도 없고, 승인 요청이나 보고도 없고, 쓰거나 코드에 맡긴 일도 없다
const emptyTurn = (o) => o.ok && !String(o.text || '').trim() && !(o.json && (o.json.approval || o.json.report)) && !(o.lines || []).some((l) => ['write', 'edit', 'code'].includes(l.kind));

// 확인 모드의 읽기만 하는 차례에: 계획을 내겠다, 승인을 받겠다고만 하고 승인 요청(approval)이 없는가. 또는 올려 달라는 말에 계획 대신 물음으로 끝냈는가
const PLAN_LATER = /(승인\s?(을|를)?\s?(받|요청하|청하)(겠|을게)|승인\s?요청(을|를)?\s?(드리|올리|내|하)(겠|릴게|을게|ㄹ게)|계획(을|를)?\s?(정리|세워|세우|만들|작성)[^.\n]{0,24}(겠습|겠어|할게|을게|ㄹ게))/;
const ASKED_PROMOTE = /(승격|브레인에\s?올려|올려\s?줘|올려줘|올려\s?주세요|올리자)/;
const noPlanCard = (o, { mode, write, said }) => o.ok && mode === 'confirm' && !write && !(o.json && o.json.approval)
  && (PLAN_LATER.test(String(o.text || '')) || (ASKED_PROMOTE.test(String(said)) && /[?？][\s🤖]*$/u.test(String(o.text || '').trim())));

// 본인이 무엇을 해 달라고 했는데, 도구를 한 번도 부르지 않고 도구가 없다고 답했는가
const noToolClaim = (o) => o.ok && /도구[^.\n]{0,24}(없|사용할 수 없|쓸 수 없|제공되지|불러올 수 없|보이지 않)/.test(String(o.text || '')) && !(o.lines || []).some((l) => ['code', 'read', 'find'].includes(l.kind));

// 아무것도 읽거나 찾지 않고 "찾지 못했다", "기록이 없다"고 답했는가. 첨부를 보고 답한 차례와 승인 요청을 낸 차례는 보지 않는다
const NOT_FOUND = /(찾지 못했|찾을 수 없|기록이 없|기록은 없|기록을 찾지|적혀 있지 않|브레인에 없|확인되지 않|확인할 수 없|확인하지 못했|알 수 없)/;
const LOOKED = ['read', 'find', 'code', 'shell', 'write', 'edit'];
// 지식을 묻는 말에 아무것도 찾아보지 않고 일반 지식으로만 답했는가(브레인에 있는 것은 브레인으로 답해야 한다)
const generalUnread = (o) => o.ok && /\[일반 지식\]/.test(String(o.text || '')) && !/\[(위키|원본|내 기록|웹)\s*:/.test(String(o.text || '')) && !(o.lines || []).some((l) => LOOKED.includes(l.kind));
// 아무것도 읽거나 돌리지 않고 읽었다, 실행했다, 확인했다고 답했는가
const didNothingClaim = (o) => o.ok && /(실행했|돌렸습|돌렸어|읽어\s?봤|읽어\s?보니|읽었습|읽었어|확인했습|확인했어|찾아봤|찾아\s?보니|열어\s?봤|검색했|살펴봤|살펴보니)/.test(String(o.text || '')) && !(o.lines || []).length;
// 본인의 기록을 묻는 말("내가 …라고 했지")에 개인 기록 방을 찾아보지 않고 없다고 답했는가. 운동, 몸, 돈 이야기는 그 방에 있다
const ownRecordMiss = (o, said) => o.ok && /(내가|내\s|나는|나의|제가|저의)/.test(String(said)) && NOT_FOUND.test(String(o.text || '')) && !(o.json && o.json.approval)
  && !(o.lines || []).some((l) => /30_private/.test(`${l.path || ''} ${l.text || ''}`));
const notFoundUnread = (o) => o.ok && NOT_FOUND.test(String(o.text || '')) && !(o.json && o.json.approval) && !(o.lines || []).some((l) => LOOKED.includes(l.kind));

// 그 차례에 chain 도구가 한 일의 기록(도구 서버가 한 줄씩 적는다)
// chain 도구의 기록에서 브라우저로 연 페이지를 뽑는다(주소와 제목. 같은 주소는 한 번만)
function browsedPages(entries) {
  const pages = new Map();
  for (const e of entries) {
    if (!e || e.ok !== true || !/^browser_/.test(String(e.tool)) || /^browser_(tabs|close_tab|scroll)$/.test(String(e.tool)) || !/^https?:\/\//.test(String(e.url || ''))) continue;
    const url = mask(String(e.url)).slice(0, 500);
    pages.set(url, { url, title: mask(String(e.title || pages.get(url)?.title || '')).replace(/\s+/g, ' ').slice(0, 160) });
  }
  return [...pages.values()].slice(0, 40);
}
// 브라우저로 연 페이지를 그 차례의 웹 기록(out.web)에 열어 읽은 것으로 넣는다. 출처 꼬리표([웹: 주소])가 그 페이지를 가리키면 읽은 페이지로 본다
function mergeBrowsed(out, browsed) {
  if (!out || !browsed.length) return;
  const web = out.web || { on: false, queries: [], opened: [], pages: [] };
  const pages = new Map((web.pages || []).map((p) => [p.url, p]));
  const opened = [...(web.opened || [])];
  for (const b of browsed) {
    let domain = '';
    try { domain = new URL(b.url).hostname.replace(/^www\./, ''); } catch { /* 그대로 */ }
    const had = pages.get(b.url);
    // via: 웹 도구로 이미 열어 읽은 페이지면 그대로(web), 브라우저로만 읽었으면 browser(출처의 from이 "browser"가 된다)
    pages.set(b.url, { ...had, url: b.url, title: b.title || had?.title || '', domain: had?.domain || domain, opened: true, via: had?.opened ? had.via || 'web' : 'browser' });
    if (!opened.includes(b.url)) opened.push(b.url);
  }
  out.web = { ...web, opened: opened.slice(0, 40), pages: [...pages.values()].slice(0, 100) };
}
async function readChainLog(file) {
  try { return (await fs.readFile(file, 'utf8')).split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean); } catch { return []; }
}

// 하지 않은 일을 했다고 말했는지 본다. 본인이 무엇을 해 달라고 했고(만들어, 저장해, 올려…), 답이 했다고 말하는데,
// 그 차례에 바뀐 파일도 만든 그림도 된 도구 호출도 없으면 경고를 돌려준다. 계획을 내고 승인을 청한 차례는 보지 않는다.
// 브레인의 글에서 온 문장(출처 꼬리표가 붙은 문장)은 보지 않는다("부잔이 마인드맵을 만들었다" 같은 말)
const ASKED_ACTION = /(만들어|그려|저장|적어|기억해|올려|승격|추가해|기록해|남겨|넣어)/;
const CLAIMED = /(만들었|그렸|저장했|올렸|승격했|추가했|기록했|반영했|넣었|남겼|적어\s*(두었|뒀|놨|놓았)|받아\s*적었|기억해\s*(두었|뒀))(어요|습니다|어|다|네요|지요|죠|음)(?![가-힣])/;
const PROMISED = /(기억해|적어|저장해|남겨|기록해)\s*(둘게|두겠|놓을게|놓겠)/;
export const WEB_WRITE_UNDONE = '이 차례에 웹이나 브라우저에서 읽은 글이 있어 브레인에 쓴 것을 코드가 되돌렸습니다. 남길 것은 PJH md 인박스로 가고, 위키에는 본인이 확정한 뒤에 오릅니다.';
export const NOTHING_DONE = '이 차례에 실제로 만들거나 바꾼 것이 없습니다';
export const WEB_UNREAD = '웹 출처 가운데 페이지를 열어 읽지 않은 것이 있습니다. 검색 결과에서 본 내용입니다';
export function falseClaim({ said, answer, did, request, sources = [] }) {
  if (did || request) return '';
  if (!ASKED_ACTION.test(String(said))) return '';
  // 출처가 붙은 문장은 브레인의 글에서 온 말로 보고 넘어간다. 꼬리표가 실제로 있는 파일을 가리킬 때만이다(없는 파일을 지어 붙인 것은 출처가 아니다)
  const real = sources.filter((x) => x && x.exists).map((x) => String(x.ref));
  const sourced = (line) => {
    const tags = [...line.matchAll(/\[(?:위키|원본|내 기록|웹)\s*:\s*([^\]\n]+)\]/g)].map((m) => m[1].trim().replace(/^`|`$/g, ''));
    return tags.length > 0 && tags.every((t) => real.some((r) => t.startsWith(r)));
  };
  // 문장 뒤에 붙은 출처 꼬리표는 그 문장의 것으로 본다("…만들었습니다. [위키: …]")
  // "이미 적어 뒀어요"처럼 전에 해 둔 일을 알리는 문장은 이 차례에 했다는 말이 아니다
  const earlier = (line) => /(이미|앞서|전에|지난번|예전에|아까)/.test(line);
  const hit = String(answer).split(/(?<=[.!?。])\s+(?!\[)|\n+/).some((line) => (CLAIMED.test(line) || PROMISED.test(line)) && !sourced(line) && !earlier(line));
  return hit ? NOTHING_DONE : '';
}

// ---------- 말 보내기 ----------
// emit으로 흘릴 줄을 내보내고, 끝나면 done에 담을 것을 돌려준다
export async function sendMessage({ chatId, text, mode, approve, model, effort, attach, web, browser }, emit = () => {}) {
  const chat = await getChat(chatId);
  if (!chat) throw new Refused(404, '없는 대화입니다');
  const settings = await getSettings();
  const useMode = mode === 'auto' || mode === 'confirm' ? mode : settings.mode;
  let said = String(text ?? '').trim().slice(0, 8000);
  let write = useMode === 'auto';
  let requestId = '';
  if (approve) {
    if (!chat.pending) throw new Refused(409, '승인을 기다리는 계획이 없습니다');
    if (approve !== true && approve !== chat.pending.id) throw new Refused(409, '그 계획은 이미 지나갔습니다. 지금 기다리는 계획을 승인해 주세요');
    write = true;
    requestId = chat.pending.id;
    if (!said) said = APPROVE_TEXT;
  }
  if (!said) throw new Refused(400, '보낼 말이 없습니다');
  // 모델: 이 말에 붙은 것 > 대화를 만들 때 정한 것 > 작업별 기본값(쓰는 차례는 승격의 것, 아니면 질의·검색의 것)
  const picked = String(model ?? '').trim() || chat.model || '';
  // 자동 모드는 늘 쓰기가 열려 있다. 그래도 본인의 말이 무엇을 해 달라는 것이 아니면(묻는 말이면) 질의의 기본 모델과 강도로 돈다.
  // 승인한 차례와, 해 달라는 말(만들어, 저장해, 올려…)이 온 자동 모드의 차례만 승격의 것으로 돈다
  const task = write && (requestId || ASKED_ACTION.test(said)) ? 'promote' : 'query';
  const useModel = await chooseModel(picked, task);
  // 어느 실행기로 도는가. GPT 계열이면 codex 명령으로 돈다(기본). 모드와 승인의 뜻은 같다: 쓰기는 승인이 붙은 차례와 자동 모드에만 열린다
  const codex = (await modelInfo(useModel)).runner === 'codex';
  // 추론 강도: 이 말에 붙은 것이 있으면 그 차례에 쓴다. 없으면 작업별 기본값(models.json의 effort). 받지 않는 값이면 여기서 400이다. Claude 실행기는 쓰지 않는다
  const useEffort = await chooseEffort(effort);
  // 웹 검색: 이 말에 붙은 값(true, false)이 먼저고, 없으면 설정의 기본값이다. GPT 계열(Codex)로 도는 차례에만 된다
  if (web !== undefined && web !== null && web !== true && web !== false) throw new Refused(400, 'web은 true(이 차례에 웹을 찾아본다)나 false입니다. 빼면 설정의 기본값을 씁니다');
  // 승인한 계획을 실행하는 차례에는 웹과 브라우저를 붙이지 않는다(승인받은 것만 쓴다. 새로 읽은 웹의 글이 승인 없이 위키에 들어가지 않게)
  const useWeb = codex && !requestId && (web === true || web === false ? web : settings.web);
  // 체인의 브라우저: Chrome이 있는 서버에서 본인이 대화로 보낸 말에만 붙는다(웹 검색을 켰는지와는 따로다. 승인 큐에서 확정해 도는 차례와 승인한 계획의 차례에는 붙지 않는다)
  const useBrowser = browser === true && !requestId && browserOn();
  // 웹이나 브라우저에서 본 것을 남기는 도구(collect_url, inbox_note)는 본인이 이 차례에 저장해 달라고 했을 때만 내준다. 남기는 곳은 PJH md의 인박스다
  // 주소를 주고 요약해 달라는 말도 받는다(유튜브의 자막, 소셜 글의 사진과 동영상은 수집이 읽는다)
  const mayCollect = (useWeb || useBrowser) && (/(저장|수집|스크랩|보관|남겨|넣어|담아)/.test(said) || (/https?:\/\//.test(said) && /(요약|정리|무슨 내용|내용이 뭐|뭐라고|받아 ?적)/.test(said)));
  // 첨부: 이 말과 함께 방금 수집한 것. 받지 못하는 것이면 여기서 400이다
  const attached = await checkAttach(attach, { writing: write });

  chat.messages.push({ role: 'user', at: Date.now(), text: said, mode: useMode, approve: requestId || null, ...(useEffort ? { effort: useEffort } : {}), ...(attached.length ? { attach: publicAttach(attached) } : {}), ...(web === true || web === false ? { web } : {}) });
  if (chat.title === '새 대화') chat.title = said.replace(/\s+/g, ' ').slice(0, 40);
  const passed = chat.pending && !requestId ? chat.pending.id : '';
  chat.pending = null;                       // 새 말이 오면 앞의 승인 요청은 지나간 것이다
  await saveChat(chat);
  // 승인 큐에 올라 있던 요청이 지나갔으면 폐기로 돌린다(본인이 대화에서 다른 말을 했다)
  if (passed) await requestGone(chat.id, passed, '대화에서 다른 말을 보내 지나간 요청입니다');
  if (requestId) await record({ actor: 'me', type: 'confirm', text: '대화 에이전트의 승인 요청을 확정함', doc: '', result: 'ok', chatId: chat.id, candidateId: (await requestCandidate(chat.id, requestId))?.id || '' });

  const root = info().root;
  const [brainAbs, mdAbs, fileAbs] = ['PJHbrain', 'PJHmd', 'PJHfile'].map(storeAbs);
  const chainLog = path.join(stateDir(), 'tmp', `chain-${Date.now()}-${crypto.randomBytes(3).toString('hex')}.jsonl`);
  await fs.mkdir(path.dirname(chainLog), { recursive: true });
  // 쓰는 차례는 한 번에 하나만 돈다. 앞뒤의 브레인을 견주는 일이 다른 쓰기(승인 큐의 확정, 정리의 자동 반영)와 섞이지 않게 줄을 선다
  const release = write ? await writeLock() : null;
  let before = null;
  let bytes = null;
  let out;
  let wrote = null;
  let chainDone = [];
  let firstEmpty = '';
  let retryWhy = '';
  let retryEffort = '';
  let researched = false;
  const turnAt = Date.now();
  // 웹 검색이 켜진 차례에는 본인의 말 바로 뒤에 한 줄을 붙인다(머리줄의 규칙만으로는 검색 결과의 짧은 글만 보고 답하는 때가 많았다). 대화 기록에는 본인의 말만 남는다
  const webTail = useWeb ? '\n\n[PJH chain의 알림: 브레인에 없어 웹에서 찾게 되면 웹 도구로 검색한 뒤 근거가 될 페이지를 반드시 열어 읽고 답한다. 웹 도구는 이 차례에 켜져 있다. 셸의 네트워크와는 다른 것이다]' : '';
  // 이 차례의 추론 강도. 본인이 고르지 않았으면: 무엇을 해 달라는 말(만들어, 저장해, 올려…)이 온 읽기만 하는 차례는 쓰는 일의 강도(보통)로 돈다.
  // 계획을 내거나 도구를 불러야 하는 차례라서다. 그 밖에는 빈 값이고 실행기가 작업별 기본값을 쓴다
  const effortOf = (await modelInfo(useModel)).effort || {};
  const turnEffort = useEffort || (task === 'promote' || ASKED_ACTION.test(said) ? effortOf.promote : effortOf.query) || '';
  // 한 번 더 할 때의 추론 강도: 이 차례의 것에서 한 단계 올린다
  const againEffort = await (async () => {
    const { levels } = await effortLevels();
    const cur = turnEffort || (write ? effortOf.promote : effortOf.query) || '';
    const i = levels.indexOf(cur);
    return i >= 0 && i < levels.length - 1 ? levels[i + 1] : cur;
  })();
  try {
    before = write ? await brain.snapshot() : null;
    bytes = write ? await rememberBrain() : null;
    // 브리핑(확정된 기억으로 만든 코어 기억)을 부를 때마다 고정으로 넣는다. 못 만들면 없이 간다
    const briefing = await briefingText().catch(() => '');

    // 실행기가 바뀐 차례면 그 사이에 다른 실행기와 나눈 말을 짧게 붙여 준다(세션이 실행기마다 따로다)
    const missed = otherTurns(missedTurns(chat, codex ? 'codex' : 'claude'));
    const now = { date: today(), time: clock() };
    // Codex는 운영체제의 샌드박스로 막는다. 읽을 수 있는 뿌리와 그 안에서 막을 자리(인프라 문서, 비밀값이 보이는 글, 회사 칸)를 코드가 정해 넘긴다
    const scope = codex ? await brain.readScope({ writing: write }) : null;
    // 앞 차례가 브라우저에서 사람 확인이나 로그인 때문에 멈췄으면, 이번 차례의 머리줄에 이어서 읽으라고 적는다
    const lastNeed = useBrowser ? [...chat.messages].reverse().find((m) => m.role === 'agent')?.browser?.need || null : null;
    const header = chatHeader({ now, mode: useMode, write, requestId, maxDocs: settings.autoMaxDocs, runner: codex ? 'codex' : 'claude', web: useWeb, collect: mayCollect, browser: useBrowser, resume: lastNeed });
    // GPT 계열(Codex)에는 시스템 프롬프트를 덧붙이는 길이 없어서 말 앞에 붙인다. 그 대화의 첫 차례에 주고, 규칙이나 브리핑이 그 뒤에 바뀌었으면 다시 준다
    const codexSys = codex ? chatSystem({ brainAbs, mdAbs, fileAbs, briefing, runner: 'codex' }) : '';
    const codexSysSig = codex ? sha(codexSys).slice(0, 16) : '';
    const sysForCodex = () => {
      if (!chat.codexThread) return codexSys + '\n\n---\n\n';
      if (chat.codexSys === codexSysSig) return '';
      return codexSys + '\n\n(이 대화의 앞에서 받은 규칙이나 브리핑이 바뀌었다. 위의 것이 지금의 것이다. 앞의 것 대신 이것을 따른다.)\n\n---\n\n';
    };
    // 첨부가 있으면 머리줄 아래에 무엇이 붙어 왔는지 적는다. 그림은 Codex에는 말에 붙여 주고, Claude에는 Read로 열 자리를 알려 준다
    const attachNote = attached.length ? '\n' + attachHeader(attached, { runner: codex ? 'codex' : 'claude' }) : '';
    // 흐름의 줄을 그대로 내보내면서, 웹 검색이 일어나면 이 차례에 웹에서 읽었다고 표시한다(브레인에 쓰는 도구가 그것을 보고 멈춘다)
    const onEvent = (ev) => { if (ev && ev.type === 'tool' && ev.tool === 'web_search') markRead(chat.id, 'web'); emit(ev); };
    // again이 있으면 빈 답을 받고 한 번 더 하는 차례다. 그 말을 붙이고 추론 강도를 한 단계 올린다
    const opts = (resume, again = '') => ({
      kind: write ? 'chatWrite' : 'chat',
      model: useModel,
      effort: again ? retryEffort : turnEffort,
      label: said.replace(/\s+/g, ' ').slice(0, 60),
      // 세션은 codex의 것(thread)을 따로 잇는다
      prompt: codex ? `${sysForCodex()}${header}${attachNote}${missed}${again}\n\n${said}${webTail}` : `${header}${attachNote}${missed}${again}\n\n${said}`,
      // 말에 그림으로 붙일 파일(Codex만). 화면에 보일 이름은 저장소 경로다
      images: codex ? attached.filter((a) => a.image).map((a) => ({ abs: a.fileAbs, path: a.file })) : [],
      web: useWeb,
      cwd: brainAbs,
      tools: write ? ['Read', 'Grep', 'Glob', 'Write', 'Edit'] : ['Read', 'Grep', 'Glob'],
      // 쓰기는 브레인의 지식 방과 본인의 말을 받아 적는 자리(20_mine의 notes와 daily) 안에서만 미리 허락한다. 그 밖의 쓰기는 물어볼 사람이 없어 저절로 거절된다
      allowed: [...(write ? ['Read', 'Grep', 'Glob', ...CLAUDE_WRITE, ...CHAIN_TOOLS, SEARCH_TOOL, IMAGE_TOOL] : ['Read', 'Grep', 'Glob', SEARCH_TOOL, IMAGE_TOOL]), ...(useBrowser ? BROWSER_TOOLS : [])],
      // 개인 기록 방(30_private)은 본인과의 대화에서 읽는다. 쓰는 것은 notes에 받아 적는 것뿐이다(지키는 코드가 본다)
      deny: ['Edit(./01_me/**)', 'Edit(./.claude/**)'],
      addDirs: [mdAbs, fileAbs],
      session: codex ? { id: chat.id, thread: chat.codexThread || '' } : { id: chat.id, resume },
      // Codex의 샌드박스: 읽기는 세 저장소(막는 자리는 뺀다), 쓰기는 쓰는 차례에만 위키·목차·답변 보관소·책과 강의의 원본 방·20_mine의 notes와 daily. chain 도구는 쓰는 차례에만 붙는다
      codex: codex ? {
        read: scope.read, deny: scope.deny, write: write ? CODEX_WRITE : [], openPrivate: true,
        // chain 도구 서버는 늘 붙인다. 쓰는 차례에는 전부를, 읽기만 하는 차례에는 search_md와 make_image만 내준다(브레인에 쓰는 도구는 없다)
        mcp: { command: process.execPath, args: [path.join(APP_DIR, 'scripts', 'chain-mcp.mjs')], env: chainEnv(root, chainLog, settings.autoMaxDocs, !write, chat.id, mayCollect, useBrowser) },
      } : undefined,
      settings: hookSettings(),
      // 쓰는 차례에는 chain 도구 전부를, 읽기만 하는 차례에는 찾는 도구(search_md)만 붙인다
      mcp: mcpConfig(root, chainLog, settings.autoMaxDocs, !write, chat.id, mayCollect, useBrowser),
      env: { PJH_POS: root, PJH_GUARD_WRITE: write ? '1' : '0', PJH_GUARD_PRIVATE: '1' },
      appendSystem: chatSystem({ brainAbs, mdAbs, fileAbs, briefing }),
      onEvent,
      meta: { chatId: chat.id, mode: useMode, write, approve: requestId || null, ...(attached.length ? { attach: publicAttach(attached) } : {}) },
    });
    // 이 차례에 브라우저로 연 페이지를 웹에서 연 것에 보탠다(브라우저로 읽은 것도 열어 읽은 것이다)
    const withBrowsed = async (o) => { mergeBrowsed(o, browsedPages(await readChainLog(chainLog))); return o; };
    // 이 차례에 웹이나 브라우저에서 글을 읽었는지 표시를 새로 시작한다(웹 검색은 흐름의 줄로, 브라우저는 그 코드가 표시한다)
    newTurn(chat.id);
    out = await withBrowsed(await runAgent(opts(chat.started)));
    if (codex) {
      // 이어 가던 codex의 세션을 찾지 못하면 새 세션으로 다시 한다(처음부터 규칙을 다시 준다)
      if (!out.ok && chat.codexThread && !out.text && /not found|no (such )?(rollout|session|thread)|unknown (session|thread)|could not (find|resume)/i.test(out.error)) {
        chat.codexThread = '';
        out = await withBrowsed(await runAgent(opts(false)));
      }
    } else if (out.noSession && chat.started) out = await withBrowsed(await runAgent(opts(false)));       // 세션 파일이 사라졌으면 새로 시작한다
    else if (out.sessionTaken && !chat.started) out = await withBrowsed(await runAgent(opts(true))); // 이미 시작된 세션이면 이어서 한다
    if (codex) { if (out.thread) { chat.codexThread = out.thread; chat.codexSys = codexSysSig; } } else if (!out.authError) chat.started = true;
    // 한 번만 더 하는 두 경우. 낮은 강도의 모델이 이럴 때가 있다
    //  - 답이 비어 있다(말도 없고 한 일도 없다).
    //  - 본인이 무엇을 해 달라고 했는데 도구를 한 번도 부르지 않고 "도구가 없다"고 답했다. chain 도구는 찾아야 보이는 도구라(codex) 찾아보지 않고 없다고 하는 때가 있다.
    //  - 아무것도 읽지 않고 "찾지 못했다", "기록이 없다"고 답했다. 브리핑만 보고 없다고 한 것이다.
    //  - 확인 모드에서 계획과 승인 요청을 내야 할 차례에 물음으로 끝내거나 "승인받겠습니다"처럼 다음에 하겠다는 말로 끝냈다(승인 요청이 없다).
    // 브라우저가 붙지 않은 차례에 브라우저 도구가 없다고 한 것은 맞는 말이다(다시 돌리지 않는다)
    const noTool = noToolClaim(out) && !(!useBrowser && /(브라우저|browser_)/.test(String(out.text || '')));
    const noCard = !noTool && noPlanCard(out, { mode: useMode, write, said });
    // 그 대화의 첫 차례에 아무것도 읽거나 돌리지 않고 "읽었다", "실행했다", "확인했다"고 답한 것도 받는다(뒤의 차례는 앞에서 읽은 것을 말할 수 있어 보지 않는다)
    const firstTurn = !chat.messages.some((m) => m.role === 'agent');
    const noLook = !noTool && !noCard && (notFoundUnread(out) || generalUnread(out) || ownRecordMiss(out, said) || (firstTurn && didNothingClaim(out)));
    //  - 웹에서 찾아 답하면서 출처로 단 페이지를 하나도 열어 읽지 않았다(검색 결과의 짧은 글만 봤다).
    const noOpen = !noTool && !noCard && !noLook && out.ok && useWeb && webUnopened(out.text, out.web);
    //  - 웹 검색이 켜져 있는데 한 번도 찾아보지 않고 인터넷을 볼 수 없다고 답했다(셸의 네트워크가 막힌 것을 웹을 못 쓰는 것으로 안다).
    const noWeb = !noTool && !noCard && !noLook && !noOpen && out.ok && useWeb && !(out.web?.queries?.length || out.web?.opened?.length)
      && /(네트워크[가는]?\s?(차단|막)|웹\s?검색[을이]?\s?(할 수 없|하지 못|못)|인터넷[을에]?[^.\n]{0,16}(수 없|못\s?했|못해)|온라인[^.\n]{0,12}(수 없|못))/.test(String(out.text || ''));
    if (emptyTurn(out) || noTool || noCard || noLook || noOpen || noWeb) {
      firstEmpty = out.runId;
      retryWhy = noWeb ? '웹을 찾아보지 않고 볼 수 없다고 답해서 한 번 더 했습니다' : noOpen ? '웹 페이지를 열어 읽지 않고 답해서 한 번 더 했습니다' : noTool ? '도구가 없다고 답해서 한 번 더 했습니다' : noCard ? '계획과 승인 요청을 내지 않아 한 번 더 했습니다' : noLook ? '찾아볼 곳을 다 찾아보지 않고 답해서 한 번 더 했습니다' : '첫 답이 비어 있어 한 번 더 했습니다';
      const firstWeb = out.web;
      const nudge = noWeb
        ? '\n\n(바로 앞 차례에 네가 인터넷을 볼 수 없다고 답했는데 그렇지 않다. 이 차례에는 웹 검색이 켜져 있다. 셸 명령의 네트워크는 막혀 있지만 웹 도구(web)는 쓸 수 있다. 도구 목록에 바로 보이지 않으면 도구 찾기로 web을 불러와 검색하고, 근거가 될 페이지를 열어 읽은 뒤 본인의 아래 말에 다시 답한다.)'
        : noOpen
        ? `\n\n(바로 앞 차례에 네가 검색 결과에 딸려 온 짧은 글만 보고 답했다. 출처로 단 페이지를 열어 읽지 않았다. 근거가 될 페이지를 웹 도구로 열어 읽고, 그 페이지가 물은 것을 말하는 페이지인지 확인한 뒤 본인의 아래 말에 다시 답한다. 판 번호나 날짜 같은 사실은 페이지에 적힌 그대로 옮긴다. 출처로는 실제로 열어 읽은 페이지만 단다.${useBrowser ? ' 웹 도구로 열리지 않거나 본문이 비어 있으면(자바스크립트로 그려지는 페이지, 봇 차단) chain 도구 browser_open으로 그 주소를 체인의 브라우저에서 열어 읽는다. 출처마다 탭 하나다.' : ''} 그래도 열리지 않으면 열지 못했다고 말한다.)`
        : noTool
        ? '\n\n(바로 앞 차례에 네가 도구가 없다고 답했는데 그렇지 않다. chain 도구(mcp__chain)는 이 차례에 붙어 있다. 도구 목록에 바로 보이지 않으면 도구 찾기로 mcp__chain의 도구를 불러와 부른다. 본인의 아래 말을 다시 처리한다.)'
        : noCard
          ? '\n\n(바로 앞 차례에 네가 계획과 승인 요청을 내지 않고 물음이나 "하겠다"는 말로 끝냈다. 확인 모드에서 브레인에 쓸 일은 묻지 않고 한 차례에 계획을 낸다. 정할 것(PJH md에서 갈 자리, 들어온 길, 넣을 주제)은 기본값으로 정해 계획에 적는다. 올릴 글을 아직 읽지 않았으면 지금 읽는다. 계획을 말하고 그 답의 끝의 JSON에 approval을 채운다. 본인의 아래 말을 다시 처리한다.)'
        : noLook
          ? '\n\n(바로 앞 차례에 네가 찾아볼 곳을 다 찾아보지 않고 답했다. 브리핑에 없다고 없는 것이 아니다. 브레인을 실제로 찾아본다: 지식이면 10_knowledge의 목차와 위키를, 본인의 기록이면 20_mine/notes, 20_mine/daily, 30_private/notes 세 곳을 함께(운동, 몸, 돈 이야기는 30_private/notes에 있다). 셸 명령으로 파일 이름을 보고 낱말로 내용을 찾은 뒤에 본인의 아래 말에 다시 답한다.)'
          : '\n\n(바로 앞 차례에 네가 낸 답이 비어 있었다. 본인의 아래 말에 다시 답한다. 해야 할 일이 있으면 도구를 실제로 부르고, 할 수 없는 일이면 할 수 없다고 말한다.)';
      // 페이지를 열지 않은 것은 같은 강도로 다시 한다(더 생각할 일이 아니라 페이지를 열 일이다). 나머지는 강도를 한 단계 올린다
      retryEffort = noOpen ? (turnEffort || effortOf.query || againEffort) : againEffort;
      out = await withBrowsed(await runAgent(opts(true, nudge + '\n(앞 차례의 답은 본인에게 보이지 않았다. "다시 확인했다"거나 "앞서 답했다"는 말을 하지 않고 처음 답하듯 답한다.)')));
      // 두 번 돈 차례의 웹 기록은 합친다(앞의 것에서 찾은 낱말과 본 페이지도 이 차례의 것이다)
      if (firstWeb && out.web) {
        const pages = new Map([...(firstWeb.pages || []), ...(out.web.pages || [])].map((p) => [p.url, p]));
        for (const p of firstWeb.pages || []) if (p.opened) pages.set(p.url, { ...pages.get(p.url), opened: true });
        out.web = { on: out.web.on, queries: [...(firstWeb.queries || []), ...(out.web.queries || [])].slice(0, 30), opened: [...new Set([...(firstWeb.opened || []), ...(out.web.opened || [])])].slice(0, 30), pages: [...pages.values()].slice(0, 80) };
      }
      if (codex) { if (out.thread) { chat.codexThread = out.thread; chat.codexSys = codexSysSig; } }
      if (emptyTurn(out)) { out.ok = false; out.error = '체인이 답을 내지 않았습니다. 한 번 더 보내 주세요'; }
    }

    // 이 차례에 chain 도구가 한 일을 읽는다(그림 만들기는 읽기만 하는 차례에도 있다). 쓰는 차례의 것은 afterWrite가 실행의 폴더로 옮긴다
    chainDone = await readChainLog(chainLog);
    // 이 차례에 웹이나 브라우저에서 글을 읽었는가. 읽었으면 이 차례의 쓰기는 PJH md 인박스로만 간다: 브레인에 쓴 것은 코드가 되돌린다
    researched = turnRead(chat.id).any || !!(out.web?.queries?.length || out.web?.opened?.length);
    wrote = write ? await afterWrite({ runId: out.runId, mode: useMode, before, bytes, chainLog, chatId: chat.id, webRead: researched }) : null;
    if (!write && chainDone.length) { try { await fs.mkdir(path.join(runsDir(), out.runId), { recursive: true }); await fs.rename(chainLog, path.join(runsDir(), out.runId, 'chain.jsonl')); } catch { /* 옮기지 못해도 된다 */ } }
  } finally { if (release) release(); }
  // 답에 이 컴퓨터의 실제 경로(/Users/…)가 들어 있으면 저장소 경로로 바꾼다. 브레인의 것은 작업 폴더에서 본 상대 경로로, PJH md와 PJH file의 것은 저장소 이름으로 시작하게
  // 웹 주소를 마크다운 링크로 적었으면 출처 꼬리표([웹: 주소])로 바꾼다
  const answer = webTags(localPaths(out.text));
  const cites = out.ok ? await citesOf(answer, out.web?.pages || []) : { sources: [], tags: [] };
  for (const src of cites.sources) if (src.exists && !src.locked) src.chain = await chainOf(src.path).catch(() => null);   // 출처마다 근거 사슬을 붙인다(개인 기록 방의 글은 자리만 알린다)
  const ask = out.json?.approval && typeof out.json.approval === 'object' ? out.json.approval : null;
  const list = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string').map((x) => x.slice(0, 300)).slice(0, 20) : []);
  // 승인 요청은 확인 모드의 쓰기가 안 되는 차례에만 받는다
  const request = out.ok && ask && useMode === 'confirm' && !write
    ? { id: 'r-' + crypto.randomBytes(4).toString('hex'), at: Date.now(), summary: String(ask.summary || '').slice(0, 300), docs: list(ask.docs), writes: list(ask.writes), steps: list(ask.steps) }
    : null;
  const report = out.json?.report && typeof out.json.report === 'object' ? out.json.report : null;
  // 이 차례에 만든 그림(make_image가 된 것만). 프런트엔드가 바로 띄운다
  const images = chainDone.filter((e) => e.tool === 'make_image' && e.ok && e.image).map((e) => ({ image: String(e.image), note: String(e.note || ''), prompt: mask(String(e.prompt || '')).slice(0, 1500), title: String(e.title || '') }));
  // 이 차례에 수집한 웹 주소(collect_url이 된 것)
  const collected = chainDone.filter((e) => e.tool === 'collect_url' && e.ok && e.note).map((e) => ({ note: String(e.note), url: String(e.url || ''), title: String(e.title || '') }));
  // 하지 않은 일을 했다고 말했는지 코드로 한 번 더 본다
  const changedNow = wrote ? wrote.created.length + wrote.edited.length : 0;
  const didTools = chainDone.filter((e) => e.ok && !['check_brain', 'fix_line_counts'].includes(e.tool) && !/^browser_/.test(String(e.tool))).length;   // 브라우저로 본 것은 만들거나 바꾼 일이 아니다
  // 이 차례에 브라우저로 연 페이지
  const browsed = browsedPages(chainDone);
  // 경고는 둘이다: 하지 않은 일을 했다고 말했을 때, 웹 출처를 열어 읽지 않고 검색 결과만 보고 답했을 때(한 번 더 돌린 뒤에도 그럴 때)
  const claimWarn = out.ok ? falseClaim({ said, answer, did: changedNow > 0 || images.length > 0 || didTools > 0, request, sources: cites.sources }) : '';
  const webWarn = cites.sources.some((x) => x.kind === '웹' && !['page', 'browser'].includes(x.from)) ? WEB_UNREAD : '';
  const blockWarn = wrote?.webBlocked?.undone?.length ? WEB_WRITE_UNDONE : '';
  const warn = [claimWarn, webWarn, blockWarn].filter(Boolean).join(' ');
  // 브라우저가 이 차례에 사람 확인이나 로그인 벽에서 멈추고 본인의 도움을 청했는가
  const bst = useBrowser ? browserState() : null;
  const need = bst?.need && bst.need.at >= turnAt ? bst.need : null;

  const reply = {
    role: 'agent', at: Date.now(), ok: out.ok, error: out.error, mode: useMode, wrote: write,
    answer, sources: cites.sources, tags: cites.tags,
    read: out.ok ? await readList(list(out.json?.read)) : [], missing: list(out.json?.missing),
    request, report, write: publicWrite(wrote), attach: publicAttach(attached), images, collected, web: { on: useWeb, queries: out.web?.queries || [], opened: out.web?.opened || [] }, browser: browsed.length || need ? { pages: browsed, need } : null, warn, retried: firstEmpty ? { why: retryWhy, runId: firstEmpty } : null,
    tools: out.lines.map((l) => ({ kind: l.kind, tag: l.tag, path: l.path, text: l.text, ok: l.ok, chars: l.chars, ms: l.ms, error: l.error || '' })),
    runId: out.runId, model: out.model || useModel, modelAsked: useModel, task, runner: codex ? 'codex' : 'claude', effort: out.effort || '', durationMs: out.durationMs, costUsd: out.costUsd, readChars: out.readChars, answerChars: answer.length,
  };
  const fresh = (await getChat(chat.id)) || chat;
  fresh.started = chat.started;
  if (chat.codexThread) { fresh.codexThread = chat.codexThread; fresh.codexSys = chat.codexSys || ''; }
  fresh.messages.push(reply);
  fresh.pending = request;
  await saveChat(fresh);
  await afterTurn({ chat: fresh, out, useMode, write, requestId, request, wrote, report }).catch(() => {});

  const { role, at, tools, ...rest } = reply;
  return { ...rest, authError: out.authError, shaped: !!out.json, chatId: chat.id, draft: cites.sources.filter((x) => x.type === 'wiki' && x.status !== 'reviewed').length };
}

// 그 실행기가 마지막으로 돈 뒤에 다른 실행기와 나눈 말(세 번까지, 짧게). 처음 도는 실행기면 가장 최근의 것들이다
function missedTurns(chat, runner) {
  const out = [];
  const msgs = chat.messages;
  for (let i = msgs.length - 1; i >= 0 && out.length < 3; i -= 1) {
    const m = msgs[i];
    if (m.role !== 'agent') continue;
    if ((m.runner || 'claude') === runner) break;
    const asked = [...msgs.slice(0, i)].reverse().find((x) => x.role === 'user');
    if (!m.ok || !m.answer || !asked) continue;
    out.unshift({ q: mask(String(asked.text)).replace(/\s+/g, ' ').slice(0, 300), a: mask(String(m.answer)).replace(/\s+/g, ' ').slice(0, 600) });
  }
  return out;
}

// ---------- 승인 큐와 활동 피드에 잇기 ----------
const requestCandidate = (chatId, requestId) => findCandidate((c) => c.source === 'chat' && c.chat?.chatId === chatId && c.chat?.requestId === requestId);
// 승인 요청이 지나갔거나 본인이 버렸을 때
async function requestGone(chatId, requestId, why, by = 'system') {
  const c = await requestCandidate(chatId, requestId);
  if (!c || c.status !== 'candidate') return;
  await patchCandidate(c.id, { status: 'discarded', discard: { at: Date.now(), why, by } });
  await record({ actor: by === 'me' ? 'me' : 'code', type: 'discard', text: `승인 요청이 지나감: ${c.summary}`, doc: c.doc?.path || '', result: 'skip', detail: why, chatId, candidateId: c.id });
}
// 승인 큐에서 대화의 승인 요청을 버렸을 때: 대화에서 기다리던 계획도 치운다
export async function dropPending(chatId, requestId) {
  const chat = await getChat(chatId);
  if (!chat || chat.pending?.id !== requestId) return false;
  chat.pending = null;
  await saveChat(chat);
  return true;
}
// 한 차례가 끝난 뒤: 승인 요청은 큐에 올리고, 쓴 일은 활동 피드에 적고, 확정된 요청은 반영으로 돌린다
async function afterTurn({ chat, out, useMode, write, requestId, request, wrote, report }) {
  const who = '대화 에이전트';
  if (request) {
    const first = request.docs[0] || '';
    const c = await addCandidate({
      source: 'chat', kind: 'request', summary: request.summary,
      doc: first ? { path: first, origPath: first, title: first.split('/').pop().replace(/\.md$/, '') } : null,
      chat: { chatId: chat.id, requestId: request.id, title: chat.title, docs: request.docs, writes: request.writes, steps: request.steps },
      policy: { applied: 'confirm', why: '확인 모드의 대화에서 에이전트가 계획을 내고 승인을 청했다' },
      runId: out.runId,
    });
    await record({ actor: 'agent', who, type: 'request', text: `승인을 청함: ${request.summary}`, doc: first, result: 'wait', runId: out.runId, chatId: chat.id, candidateId: c.id });
  }
  if (!write) return;
  const changed = wrote ? wrote.created.length + wrote.edited.length : 0;
  const made = wrote?.made || [];
  // 본인의 말을 받아 적은 차례(20_mine의 notes와 daily)는 올린 글이 없다. 그 파일이 대상이다
  const mineFiles = wrote ? [...wrote.created, ...wrote.edited].filter(isMine) : [];
  const onlyMine = changed > 0 && mineFiles.length === changed;
  const doc = made[0]?.from || (Array.isArray(report?.docs) && typeof report.docs[0] === 'string' ? report.docs[0] : '') || (mineFiles[0] ? 'PJHbrain/' + mineFiles[0] : '');
  let candidateId = '';
  if (requestId) {
    const c = await requestCandidate(chat.id, requestId);
    if (c) {
      candidateId = c.id;
      await patchCandidate(c.id, (x) => {
        if (out.ok && changed) {
          x.status = 'applied';
          x.result = { by: 'me', at: Date.now(), ok: true, runId: out.runId, runs: [out.runId], raw: made[0]?.raw || '', mine: mineFiles[0] ? 'PJHbrain/' + mineFiles[0] : '', wiki: made.flatMap((m) => m.wiki || []), created: wrote.created, edited: wrote.edited, check: wrote.check, edited_plan: false, editedFields: [], reverted: null };
          x.lastError = '';
        } else {
          x.status = 'discarded';
          x.discard = { at: Date.now(), why: out.ok ? '승인했지만 브레인에 바뀐 것이 없습니다' : `승인한 차례가 끝나지 못했습니다: ${out.error}`, by: 'system' };
        }
      });
    }
  }
  if (changed || !out.ok) {
    await record({
      actor: 'agent', who, type: 'promote', doc, runId: out.runId, chatId: chat.id, candidateId,
      text: onlyMine ? `본인의 말을 받아 적음(${useMode === 'auto' ? '자동 모드' : '승인받은 계획'}): ${mineFiles.join(', ')}`
        : changed ? `브레인에 씀(${useMode === 'auto' ? '자동 모드' : '승인받은 계획'}): 새 파일 ${wrote.created.length}, 고친 파일 ${wrote.edited.length}` : '쓰는 차례가 끝나지 못함',
      result: out.ok && changed ? 'ok' : 'fail',
      detail: !out.ok ? out.error : wrote.check && !wrote.check.ok ? `기계 점검에 문제 ${wrote.check.problems.length}건` : wrote.check?.ok ? '기계 점검 통과' : '',
    });
  }
}

// ---------- 되돌리기 ----------
// 쓰기가 든 실행을 되돌린다.
//  - 고친 파일은 실행 전 사본으로 되돌린다.
//  - 그 실행이 새로 만든 파일은 치운다. 지우지 않고 상태 폴더의 reverted/<실행 id>/ 아래로 옮긴다(원하면 다시 살릴 수 있다).
//    그 실행 뒤에 또 바뀐 파일은 건드리지 않는다(force면 한다). 비게 된 주제 폴더와 원본 폴더는 지운다(빈 주제 폴더가 남으면 기계 점검에 걸린다).
//  - PJH md에서 자리를 옮긴 글은 그 자리에 그대로 둔다. 머리말의 올린 표시(status: 올림, promoted, brain)만 지운다.
//  - 되돌린 뒤 기계 점검을 다시 돌려 결과를 싣고, 대화 기록의 그 말에도 적는다.
const EMPTY_OK = /^10_knowledge\/(wiki\/[^/]+|raw\/(books|lectures)\/[^/]+)$/;
export async function revertRun(id, { force = false } = {}) {
  const rec = await getRun(id);
  if (!rec || !rec.write) throw new Refused(404, '쓰기가 든 실행이 아닙니다');
  if (rec.write.reverted) throw new Refused(409, '이미 되돌린 실행입니다');
  const release = await writeLock();
  try {
    const restored = [];
    const skipped = [];
    for (const rel of [...rec.write.edited, ...(rec.write.gone || [])]) {
      let buf;
      try { buf = await fs.readFile(path.join(runsDir(), id, 'before', ...rel.split('/'))); } catch { skipped.push({ path: rel, why: '실행 전 사본이 없습니다' }); continue; }
      const loc = await locate('PJHbrain/' + rel);
      if (loc.exists && !force) {
        const now = sha(await fs.readFile(loc.abs));
        if (rec.write.afterHash?.[rel] && now !== rec.write.afterHash[rel]) { skipped.push({ path: rel, why: '그 실행 뒤에 또 바뀌어서 되돌리지 않았습니다' }); continue; }
      }
      await fs.mkdir(path.dirname(loc.abs), { recursive: true });
      await fs.writeFile(loc.abs, buf);
      restored.push(rel);
    }
    // 새로 만든 파일을 보관 자리로 옮긴다
    const trash = path.join(stateDir(), 'reverted', id);
    const removed = [];
    const createdLeft = [];
    for (const rel of rec.write.created || []) {
      const loc = await locate('PJHbrain/' + rel);
      if (!loc.exists) continue;                                   // 이미 없는 파일
      if (!force) {
        const now = sha(await fs.readFile(loc.abs));
        if (rec.write.afterHash?.[rel] && now !== rec.write.afterHash[rel]) { createdLeft.push(rel); skipped.push({ path: rel, why: '그 실행 뒤에 또 바뀌어서 치우지 않았습니다' }); continue; }
      }
      const to = path.join(trash, ...rel.split('/'));
      try {
        await fs.mkdir(path.dirname(to), { recursive: true });
        await fs.rename(loc.abs, to).catch(async () => { await fs.copyFile(loc.abs, to); await fs.unlink(loc.abs); });   // 다른 디스크면 복사하고 지운다
        removed.push(rel);
        // 비게 된 주제 폴더와 원본 폴더는 지운다
        const dirRel = rel.split('/').slice(0, -1).join('/');
        if (EMPTY_OK.test(dirRel)) { try { if (!(await fs.readdir(path.dirname(loc.abs))).filter((n) => n !== '.DS_Store').length) await fs.rm(path.dirname(loc.abs), { recursive: true }); } catch { /* 비지 않았다 */ } }
      } catch { createdLeft.push(rel); skipped.push({ path: rel, why: '치우지 못했습니다' }); }
    }
    // PJH md에서 자리를 옮긴 글: 자리는 그대로 두고, 올린 표시만 지운다
    const mdKept = [];
    for (const m of rec.write.made || []) {
      if (!m?.from) continue;
      try {
        const { text } = await readText(m.from);
        const fm = split(text);
        const marked = fm.has && fm.data.status === '올림';
        if (marked) await rewrite(m.from, setFields(dropFields(text, ['promoted', 'brain']), { status: '자리 잡음' }));
        mdKept.push({ path: m.from, note: marked ? 'PJH md 안의 자리는 그대로 두고, 머리말의 올린 표시만 지웠습니다' : 'PJH md 안의 자리는 그대로 두었습니다' });
      } catch { /* 그 글이 없다 */ }
    }
    brain.bust();
    const reverted = { at: Date.now(), restored, removed, skipped, createdLeft, trash: removed.length ? path.relative(stateDir(), trash) : '', mdKept, check: await brain.check() };
    await patchRun(id, { write: { ...rec.write, reverted } });
    forgetChain();
    // 대화 기록의 그 말에도 적는다(화면이 대화의 것을 본다)
    const chatId = rec.meta?.chatId || '';
    if (chatId) {
      const chat = await getChat(chatId);
      const msg = chat?.messages.find((x) => x.role === 'agent' && x.runId === id && x.write);
      if (msg) { msg.write.reverted = reverted; msg.write.check = reverted.check; await saveChat(chat); }
    }
    // 이 실행으로 반영된 후보가 있으면 되돌렸다고 적어 둔다
    const c = await findCandidate((x) => x.result?.runId === id);
    if (c) await patchCandidate(c.id, (x) => { x.result.reverted = { at: reverted.at, restored: restored.length, removed: removed.length, skipped: skipped.length, createdLeft }; });
    await record({
      actor: 'me', type: 'revert', runId: id, candidateId: c?.id || '', chatId, doc: rec.write.made?.[0]?.from || c?.doc?.path || (removed[0] ? 'PJHbrain/' + removed[0] : ''),
      text: `실행을 되돌림: 고친 파일 ${restored.length}개를 실행 전으로, 새로 만든 파일 ${removed.length}개를 치움`, result: skipped.length ? 'fail' : 'ok',
      detail: [skipped.length ? `되돌리지 못한 파일 ${skipped.length}개` : '', mdKept.length ? `PJH md에서 자리를 옮긴 글 ${mdKept.length}건은 그 자리에 둠` : '', reverted.check?.ok ? '기계 점검 통과' : reverted.check ? `기계 점검에 문제 ${reverted.check.problems.length}건` : ''].filter(Boolean).join(' · '),
    });
    return reverted;
  } finally { release(); }
}

// 수집이 끝났을 때의 자동 처리(autoOnIntake)는 2차에서 정리(Dreaming)로 옮겼다. lib/dream.js의 afterIntake를 본다.
