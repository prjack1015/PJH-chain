// PJH chain: 수집, 검토·승격, 탐색, 질의·검색의 뒤쪽(API). 시험 페이지는 /test다.
// 2차에서 더한 것: 정리(Dreaming), 승인 큐, 활동 피드, 먼저 챙기기, 브리핑. 외부 AI용 MCP 서버는 mcp-server.mjs에 따로 있다.
//   npm start  →  http://127.0.0.1:4310
// 환경 변수
//   PJH_POS            저장소 뿌리(PJHmd, PJHfile, PJHbrain이 든 폴더). 기본은 app/data/sandbox/pos
//   PJH_HOST           듣는 주소. 기본 127.0.0.1(이 컴퓨터에서만). 다른 기기에서 쓰려면 0.0.0.0이나 그 맥의 주소
//   PJH_PORT           포트. 기본 4310
//   PJH_TOKEN          들어오는 말. PJH_HOST가 이 컴퓨터 밖을 향하면 꼭 있어야 한다
//   PJH_ALLOWED_HOSTS  이 서버를 부를 때 쓰는 이름을 쉼표로(예: relay.example.invalid). 기기 이름과 주소는 저절로 받는다
//   PJH_CLAUDE         claude 명령의 경로. 기본 /opt/homebrew/bin/claude
//   PJH_AGENT_MODEL    에이전트 모델. 기본 sonnet
import express from 'express';
import multer from 'multer';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { APP_DIR, INBOX, Refused, STORES, extOf, info, init, list, locate, move, nfc, readText, rewrite, stateDir, storeAbs, topFolder } from './lib/stores.js';
import { setFields, split, titleOf } from './lib/frontmatter.js';
import { scan, mask } from './lib/secrets.js';
import { clock, intake, intakeLog, today } from './lib/intake.js';
import { CODEX_LOGIN_HINT, EFFORT_NAMES, KIND, LIMITS, LOGIN_HINT, RUNNERS, authStatus, cancel, chooseModel, codexStatus, current, effortLevels, getRun, listRuns, models, runAgent, tokenHint } from './lib/agent.js';
import { citesOf, fileView, meta, readList, resolveRef, PRIVATE_LOCKED, isPrivatePath } from './lib/links.js';
import * as brain from './lib/brain.js';
import { askPrompt, fixPrompt, promotePrompt, triagePrompt } from './lib/prompts.js';
import { ASSISTANT_TITLE, assistantChat, createChat, getChat, getSettings, lineage, listChats, publicChat, publicSettings, recordMade, revertRun, sendMessage, setSettings } from './lib/chat.js';
import { browserState } from './lib/browser.js';
import { PLACE_RULES, TRIGGERS, afterIntake, confirmCandidate, discardCandidate, dreamStatus, startDream, startScheduler } from './lib/dream.js';
import { countCandidates, getCandidate, listCandidates, publicCandidate } from './lib/queue.js';
import { feed, lastAt, mcpLog, record } from './lib/activity.js';
import { nudges } from './lib/nudges.js';
import { getBriefing } from './lib/briefing.js';
import { QUALITIES, SIZES, cardModels, cardStatus, listCards, makeCard, listImages } from './lib/cards.js';
import { chainOf, forgetChain, madeFrom, usesOf } from './lib/chain.js';
import { patchRun } from './lib/agent.js';

const PORT = Number(process.env.PJH_PORT || process.env.PORT || 4310);
const HOST = (process.env.PJH_HOST || '127.0.0.1').trim();
const TOKEN = process.env.PJH_TOKEN || '';
const LOOPBACK = ['127.0.0.1', 'localhost', '::1'].includes(HOST);
if (!LOOPBACK && !TOKEN) {
  console.error(`PJH_HOST=${HOST}는 이 컴퓨터 밖에서도 닿는 주소입니다. 세 저장소를 읽고 쓰는 서비스라서, 들어오는 말(PJH_TOKEN) 없이는 띄우지 않습니다.`);
  console.error('PJH_TOKEN을 정해 다시 띄우거나, PJH_HOST를 빼고 SSH 터널로 쓰세요. README.md에 적혀 있습니다.');
  process.exit(1);
}
const app = express();
app.disable('x-powered-by');

// ---------- 지키는 것 1: 아는 이름으로 부른 것만 받는다(다른 사이트가 이 서버를 몰래 부르지 못하게) ----------
const NAMES = new Set(['127.0.0.1', 'localhost', '[::1]']);
if (!LOOPBACK) {
  if (HOST !== '0.0.0.0' && HOST !== '::') NAMES.add(HOST.includes(':') ? `[${HOST}]` : HOST.toLowerCase());
  const machine = os.hostname().toLowerCase();
  NAMES.add(machine);
  if (!machine.includes('.')) NAMES.add(machine + '.local');
  for (const addrs of Object.values(os.networkInterfaces())) for (const a of addrs || []) NAMES.add(a.family === 'IPv6' ? `[${a.address.split('%')[0]}]` : a.address);
  for (const n of String(process.env.PJH_ALLOWED_HOSTS || '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean)) NAMES.add(n);
}
// 이 컴퓨터의 이름(localhost 등)으로 부르면 포트는 보지 않는다. SSH 터널로 다른 포트에서 열어도 되어야 한다(서버의 서버를 맥북에서 여는 길).
// 대신 Origin은 부른 주소(Host)와 글자 그대로 같아야 한다. 이 컴퓨터의 다른 포트에 뜬 페이지가 이 서버를 부르는 것은 계속 막는다.
const LOCAL_NAMES = new Set(['127.0.0.1', 'localhost', '[::1]']);
// 앞에 세운 대리 서버(tailscale serve 등)를 거쳐 다른 이름으로 열 때: PJH_ALLOWED_HOSTS에 그 이름을 적는다(쉼표로 여럿).
// 이 컴퓨터 안에서만 듣는 때에도 받는다. 그 이름으로는 포트를 보지 않고, https로 온 것도 받는다(대리 서버가 https를 맡는다).
const PROXY_NAMES = new Set(String(process.env.PJH_ALLOWED_HOSTS || '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean));
for (const n of PROXY_NAMES) NAMES.add(n);
const nameOf = (value) => (/^(\[[^\]]+\]|[^:]+)(?::(\d+))?$/.exec(String(value || '').toLowerCase()) || [])[1] || '';
function hostOk(value) {
  const m = /^(\[[^\]]+\]|[^:]+)(?::(\d+))?$/.exec(String(value || '').toLowerCase());
  return !!m && NAMES.has(m[1]) && (LOCAL_NAMES.has(m[1]) || PROXY_NAMES.has(m[1]) || Number(m[2] || 80) === PORT);
}
// 브라우저가 이 서버를 무슨 주소로 불렀는가. 대리 서버가 Host를 바꿔 보내면 X-Forwarded-Host를 본다.
// 그 머리줄은 이 컴퓨터 안에서 온 연결이고 적어 둔 이름일 때만 믿는다
function calledAs(req) {
  const fwd = String(req.headers['x-forwarded-host'] || '').split(',')[0].trim().toLowerCase();
  const peer = String(req.socket?.remoteAddress || '');
  if (fwd && PROXY_NAMES.has(nameOf(fwd)) && (peer === '127.0.0.1' || peer === '::1' || peer === '::ffff:127.0.0.1')) return fwd;
  return String(req.headers.host || '').toLowerCase();
}
function originOk(origin, called) {
  try {
    const u = new URL(origin);
    const name = nameOf(u.host);
    if (!(u.protocol === 'http:' || (u.protocol === 'https:' && PROXY_NAMES.has(name)))) return false;
    if (!hostOk(u.host)) return false;
    // 부른 주소와 같아야 한다. 대리 서버가 포트를 떼고 넘기는 일이 있어, 적어 둔 이름이면 이름만 견준다
    return u.host.toLowerCase() === called || (PROXY_NAMES.has(name) && name === nameOf(called));
  } catch { return false; }
}
app.use((req, res, next) => {
  if (!hostOk(req.headers.host)) { res.status(403).json({ error: '이 이름으로는 열 수 없습니다. PJH_ALLOWED_HOSTS에 이름을 더하세요' }); return; }
  const origin = req.headers.origin;
  if ((origin && !originOk(origin, calledAs(req))) || req.headers['sec-fetch-site'] === 'cross-site') { res.status(403).json({ error: '다른 곳에서 온 요청은 받지 않습니다' }); return; }
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Referrer-Policy', 'no-referrer');
  if (!req.path.startsWith('/raw')) {
    res.set('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob:; frame-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'");
  }
  next();
});

// ---------- 지키는 것 2: PJH_TOKEN이 있으면 그 말을 아는 쪽만 받는다 ----------
// 브라우저에는 말 그대로가 아니라 거기서 만든 값을 쿠키로 준다. 말은 어디에도 찍지 않는다.
const SESSION = TOKEN ? crypto.createHmac('sha256', TOKEN).update('pjh-chain-session').digest('hex') : '';
const same = (a, b) => { const x = Buffer.from(String(a)); const y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
function allowed(req) {
  if (!TOKEN) return true;
  const auth = String(req.headers.authorization || '');
  if (auth.startsWith('Bearer ') && same(auth.slice(7), TOKEN)) return true;
  if (req.headers['x-pjh-token'] && same(req.headers['x-pjh-token'], TOKEN)) return true;
  const cookie = /(?:^|;\s*)pjh_session=([0-9a-f]{64})/.exec(String(req.headers.cookie || ''));
  return !!cookie && same(cookie[1], SESSION);
}
const loginPage = (note) => `<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>PJH chain</title>
<body style="font: 15px/1.6 system-ui, sans-serif; max-width: 420px; margin: 80px auto; padding: 0 16px">
<h1 style="font-size: 18px">PJH chain</h1><p>들어오는 말을 적어 주세요. 서버를 띄울 때 PJH_TOKEN으로 정한 값입니다.</p>
<form method="post" action="/login"><input type="password" name="token" autofocus autocomplete="current-password" style="font: inherit; padding: 6px 8px; width: 240px"> <button style="font: inherit; padding: 6px 12px">들어가기</button></form>
${note ? `<p style="color: #b00020">${note}</p>` : ''}</body></html>`;
if (TOKEN) {
  app.get('/login', (req, res) => { res.type('html').send(loginPage('')); });
  app.post('/login', express.urlencoded({ extended: false, limit: '4kb' }), (req, res) => {
    if (same(req.body?.token || '', TOKEN)) {
      res.set('Set-Cookie', `pjh_session=${SESSION}; Path=/; HttpOnly; SameSite=Strict; Max-Age=2592000`);
      res.redirect('/');
      return;
    }
    setTimeout(() => { res.status(401).type('html').send(loginPage('맞지 않습니다.')); }, 700);
  });
  app.use((req, res, next) => {
    if (allowed(req)) { next(); return; }
    if (req.path.startsWith('/api') || req.path.startsWith('/raw')) { res.status(401).json({ error: '들어오는 말이 필요합니다. /login에서 적거나 Authorization: Bearer 머리줄로 보내세요' }); return; }
    res.redirect('/login');
  });
}

app.use(express.json({ limit: '2mb' }));
// 화면이 생기면 public/index.html이 첫 화면이 된다. 그 전까지는 시험 페이지로 보낸다
app.use(express.static(path.join(APP_DIR, 'public'), { index: 'index.html', etag: false, lastModified: false, setHeaders: (res) => res.set('Cache-Control', 'no-store') }));
app.get('/', (req, res) => { res.redirect('/test'); });
app.get('/test', (req, res) => { res.sendFile(path.join(APP_DIR, 'public', 'test.html'), { headers: { 'Cache-Control': 'no-store' } }); });

const h = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);
// claude의 로그인 상태를 화면에 줄 꼴로. authBy는 무엇으로 부르는지다("token": 토큰 파일, "login": 이 맥의 로그인). verified는 토큰으로 실제로 되는지 본 결과다
const loginHint = (a) => (a.loggedIn ? '' : a.missing ? 'claude 명령을 찾지 못했습니다' : a.authBy === 'token' ? tokenHint() : LOGIN_HINT);
const agentAuth = (a) => ({ loggedIn: a.loggedIn, missing: a.missing, hint: loginHint(a), authBy: a.authBy || 'login', verified: a.verified ?? null });
// 지금 에이전트를 돌리는 실행기의 로그인 상태. 기본 실행기는 codex다(PJH_RUNNER). 다른 실행기의 로그인은 확인하지 않는다
async function agentLogin(fresh = false) {
  const conf = await models();
  if (conf.runner === 'codex') {
    const c = await codexStatus(fresh);
    return { loggedIn: c.loggedIn, missing: c.missing, hint: c.loggedIn ? '' : c.missing ? 'codex 명령을 찾지 못했습니다' : CODEX_LOGIN_HINT, authBy: 'login', verified: null, runner: 'codex', runnerName: RUNNERS.codex };
  }
  return { ...agentAuth(await authStatus(fresh)), runner: 'claude', runnerName: RUNNERS.claude };
}
const now = () => ({ date: today(), time: clock() });

// 한 줄에 JSON 하나씩 흘려보낸다
function stream(res) {
  res.status(200).set({ 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
  res.flushHeaders();
  return (obj) => { if (!res.writableEnded && !res.destroyed) res.write(JSON.stringify(obj) + '\n'); };
}

async function readJson(file, fallback) {
  try { return JSON.parse(await fs.readFile(path.join(stateDir(), file), 'utf8')); } catch { return fallback; }
}
async function writeJson(file, value) {
  await fs.mkdir(path.dirname(path.join(stateDir(), file)), { recursive: true });
  await fs.writeFile(path.join(stateDir(), file), JSON.stringify(value, null, 1), 'utf8');
}

// ---------- 지금 상태 ----------
const ASK = {
  'wiki-scale-trap.md': '위키 규모 함정이 뭐였지?',
  'harness.md': '하네스는 무엇으로 이루어지지?',
  'human-and-ai-knowledge.md': '사람이 쓴 지식과 AI가 정리한 지식은 어떻게 나누지?',
  'llm-wiki-structure.md': 'LLM 위키는 어떤 층으로 이루어지나?',
  'seven-warnings.md': '강의의 주의사항 일곱 가지가 뭐였지?',
  'capture-pipeline.md': '강의가 만드는 수집 경로는 어떤 것들이지?',
  'vault-safety.md': '강의는 볼트의 안전에 대해 뭐라고 하지?',
};
async function suggestions() {
  const pages = (await brain.wikiInfo()).flatMap((t) => t.pages).sort((a, b) => b.mtime - a.mtime);
  const fresh = pages.filter((p) => !ASK[p.file]).slice(0, 2).map((p) => ({ text: `「${p.title}」에 대해 브레인에 정리된 것을 알려 줘`, path: p.path }));
  const known = pages.filter((p) => ASK[p.file]).map((p) => ({ text: ASK[p.file], path: p.path }));
  return [...fresh, ...known].slice(0, 3);
}

app.get('/api/state', h(async (req, res) => {
  const [counts, auth, log, asks, chats, settings, queue, dream] = await Promise.all([brain.stats(), agentLogin(req.query.fresh === '1'), intakeLog(200), suggestions(), listChats(), getSettings(), countCandidates(), dreamStatus()]);
  const day = today();
  const todays = log.filter((r) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(new Date(r.at)) === day && r.kind !== '실패');
  res.json({
    pos: { label: info().label, sandbox: info().sandbox }, counts,
    agent: { ...auth, ...current() },
    today: { date: day, count: todays.length, last: todays[0] ? { title: todays[0].title, kind: todays[0].kind, at: todays[0].at, note: todays[0].note } : null },
    asks, chats,
    settings: publicSettings(settings),
    stores: STORES,
    // 2차에서 더한 칸: 승인 큐의 수와 정리의 지금 상태
    queue,
    dream: { running: dream.running, queued: dream.queued, last: dream.last ? { id: dream.last.id, trigger: dream.last.trigger, endedAt: dream.last.endedAt, ok: dream.last.ok, docs: dream.last.docs, applied: dream.last.applied, waiting: dream.last.waiting } : null },
  });
}));

// ---------- 보기 ----------
app.get('/api/tree', h(async (req, res) => {
  const p = String(req.query.path || '');
  if (!p) { res.json({ path: '', entries: STORES.map((s) => ({ name: s.name, path: s.id, dir: true, size: 0, mtime: 0, ext: '', store: true })) }); return; }
  // 개인 기록 방(30_private)은 화면에 내용을 내주지 않는다. 폴더가 있다는 것만 알린다(대화에서는 체인이 읽는다)
  if (isPrivatePath((await locate(p)).logical)) { res.json({ path: (await locate(p)).logical, entries: [], locked: true, note: PRIVATE_LOCKED }); return; }
  const out = await list(p);
  for (const e of out.entries) if (isPrivatePath(e.path)) e.locked = true;
  res.json(out);
}));
const openOnScreen = async (p) => { if (isPrivatePath((await locate(String(p || ''))).logical)) throw new Refused(403, PRIVATE_LOCKED); return String(p || ''); };
app.get('/api/file', h(async (req, res) => { res.json(await fileView(await openOnScreen(req.query.path))); }));
app.get('/api/meta', h(async (req, res) => {
  const paths = [].concat(req.query.path || []).slice(0, 40).map(String);
  res.json({ items: await Promise.all(paths.map((p) => meta(p).catch(() => ({ path: p, exists: false })))) });
}));
// 근거 사슬(에이전트 없이 코드로만 푼다)
app.get('/api/chain', h(async (req, res) => { res.json(await chainOf(await openOnScreen(req.query.path))); }));
app.get('/api/chain/uses', h(async (req, res) => { res.json(await usesOf(await openOnScreen(req.query.path))); }));
app.get('/api/lineage', h(async (req, res) => { res.json({ items: await lineage(200) }); }));
app.get('/api/resolve', h(async (req, res) => { res.json({ hit: await resolveRef(String(req.query.from || 'PJHbrain/CLAUDE.md'), String(req.query.ref || '')) }); }));

const TYPES = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', bmp: 'image/bmp', mp3: 'audio/mpeg', m4a: 'audio/mp4', mp4: 'video/mp4', mov: 'video/quicktime', txt: 'text/plain; charset=utf-8', md: 'text/plain; charset=utf-8', json: 'application/json; charset=utf-8', csv: 'text/plain; charset=utf-8' };
app.get('/raw', h(async (req, res) => {
  const loc = await locate(await openOnScreen(req.query.path));
  if (!loc.exists) throw new Refused(404, '없는 파일입니다');
  const st = await fs.stat(loc.abs);
  if (st.isDirectory()) throw new Refused(400, '폴더입니다');
  const name = loc.segs[loc.segs.length - 1];
  const ext = extOf(name);
  const type = TYPES[ext] || 'application/octet-stream';
  const headers = { 'Content-Type': type, 'Cache-Control': 'no-store', 'Content-Disposition': `${TYPES[ext] ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(name)}` };
  if (ext === 'svg' || !TYPES[ext]) headers['Content-Security-Policy'] = "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:";
  res.sendFile(loc.abs, { headers, dotfiles: 'allow' });
}));

// ---------- 넣기 (받는 코드) ----------
const upload = multer({ storage: multer.memoryStorage(), defParamCharset: 'utf8', limits: { fileSize: 100 * 1024 * 1024, files: 10, fieldSize: 2 * 1024 * 1024 } });
function fixName(raw) {
  const s = String(raw || '');
  // eslint-disable-next-line no-control-regex
  if (/[\u0080-ÿ]/.test(s) && !/[^\u0000-ÿ]/.test(s)) {
    const t = Buffer.from(s, 'latin1').toString('utf8');
    if (!t.includes('�')) return t;
  }
  return s;
}
app.post('/api/intake', upload.array('files', 10), h(async (req, res) => {
  let names = [];
  try { names = JSON.parse(req.body.names || '[]'); } catch { names = []; }
  const files = (req.files || []).map((f, i) => ({ name: nfc(typeof names[i] === 'string' && names[i] ? names[i] : fixName(f.originalname)), buffer: f.buffer, size: f.size }));
  const emit = stream(res);
  try {
    const out = await intake({ text: String(req.body.text || ''), files }, emit);
    brain.bust();
    for (const it of out.items) {
      await record({ actor: 'code', type: 'intake', text: it.kind === '실패' ? `받지 못함: ${it.title}` : `${it.kind}${it.kind === '주소' ? '를' : '을'} 받아 인박스에 둠: ${it.title}`, doc: it.note, result: it.kind === '실패' ? 'fail' : 'ok', detail: it.failed || (it.file ? `원본 파일: ${it.file}` : it.kind === '주소' ? it.source : '') });
    }
    // 설정 autoOnIntake가 켜져 있으면 수집 직후에 정리(Dreaming)를 건다(기본은 꺼짐). 답을 기다리지 않고 뒤에서 돈다
    const auto = await afterIntake(out.items.map((i) => i.note).filter(Boolean)).catch(() => null);
    forgetChain();
    emit({ type: 'done', ok: out.items.some((i) => i.kind !== '실패'), items: out.items, auto });
  } catch (err) {
    emit({ type: 'done', ok: false, items: [], error: err instanceof Refused ? err.message : '넣지 못했습니다' });
    if (!(err instanceof Refused)) console.error('[넣기]', err.message);
  }
  res.end();
}));
app.get('/api/intake/log', h(async (req, res) => { res.json({ items: await intakeLog(100) }); }));

// ---------- 고르기 ----------
const PICKS = 'picks.json';
const TRIAGE = 'triage.json';

async function cardOf(p, triage) {
  const card = await brain.noteCard(p);
  const { text } = await readText(card.path);
  card.secrets = scan(text).count;
  card.excluded = card.inInbox ? '' : brain.excludedByPath(card.path);
  const saved = triage[card.path];
  card.plan = saved && saved.mtime === card.mtime ? saved.plan : null;
  card.planAt = card.plan ? saved.at : 0;
  return card;
}
async function candidates() {
  const triage = await readJson(TRIAGE, {});
  const inboxPath = await topFolder('PJHmd', INBOX);
  const inbox = [];
  if (inboxPath) {
    for (const e of (await list(inboxPath)).entries) {
      if (e.dir || e.ext !== 'md') continue;
      try { inbox.push(await cardOf(e.path, triage)); } catch { /* 못 읽은 글은 넘긴다 */ }
    }
  }
  inbox.sort((a, b) => b.mtime - a.mtime);
  const extra = [];
  for (const p of await readJson(PICKS, [])) {
    try { const c = await cardOf(p, triage); if (!c.inInbox) extra.push(c); } catch { /* 사라진 글 */ }
  }
  return { inbox, extra };
}
app.get('/api/inbox', h(async (req, res) => {
  const { inbox, extra } = await candidates();
  res.json({ inbox, extra, types: Object.entries(brain.TYPES).map(([id, t]) => ({ id, name: t.name })), platforms: brain.PLATFORMS, topics: (await brain.stats()).topics });
}));
app.post('/api/picks', h(async (req, res) => {
  const loc = await locate(String(req.body.path || ''));
  if (loc.store !== 'PJHmd' || !loc.exists || extOf(loc.logical) !== 'md') throw new Refused(400, 'PJH md의 글만 후보로 더할 수 있습니다');
  if (/^00\./.test(loc.segs[0] || '')) throw new Refused(400, '인박스의 글은 이미 고르기에 있습니다');
  const why = brain.excludedByPath(loc.logical);
  if (why) throw new Refused(400, why);
  const picks = await readJson(PICKS, []);
  if (!picks.includes(loc.logical)) picks.push(loc.logical);
  await writeJson(PICKS, picks.slice(-30));
  res.json({ ok: true, path: loc.logical });
}));
app.post('/api/picks/remove', h(async (req, res) => {
  const p = nfc(String(req.body.path || ''));
  await writeJson(PICKS, (await readJson(PICKS, [])).filter((x) => x !== p));
  res.json({ ok: true });
}));

// 에이전트가 낸 계획을 앱이 쓰는 꼴로 다듬는다
function shapePlan(raw, card) {
  const s = (v) => (typeof v === 'string' ? v.trim() : '');
  const type = brain.TYPES[s(raw.type)] ? s(raw.type) : '';
  const plan = {
    summary: s(raw.summary), md_dest: s(raw.md_dest).replace(/^PJHmd\//, ''), md_reason: s(raw.md_reason),
    promote: raw.promote === true, promote_reason: s(raw.promote_reason),
    type, platform: brain.PLATFORMS.includes(s(raw.platform)) ? s(raw.platform) : '',
    raw_path: s(raw.raw_path).replace(/^PJHbrain\//, ''), topic: s(raw.topic), topic_new: raw.topic_new === true, topic_title: s(raw.topic_title),
    published: /^\d{4}-\d{2}-\d{2}$/.test(s(raw.published)) ? s(raw.published) : '',
    tags: Array.isArray(raw.tags) ? raw.tags.map(s).filter(Boolean).slice(0, 6) : [],
    keys: Array.isArray(raw.keys) ? raw.keys.map(s).filter(Boolean).slice(0, 3) : [],
    pages: Array.isArray(raw.pages) ? raw.pages.filter((p) => p && typeof p === 'object').map((p) => ({ action: p.action === 'edit' ? 'edit' : 'new', path: s(p.path).replace(/^PJHbrain\//, ''), what: s(p.what) })).filter((p) => p.path).slice(0, 4) : [],
    secret: raw.secret === true || card.secrets > 0, note: s(raw.note), why: '', blocked: '',
  };
  if (!card.inInbox) plan.md_dest = card.folder;
  const destWhy = plan.md_dest ? brain.excludedByPath('PJHmd/' + plan.md_dest + '/x.md') : '';
  if (plan.secret) plan.blocked = '비밀값으로 보이는 곳이 있어 올리기에서 뺍니다. 값을 1Password로 옮기고 글에서 지운 뒤에 다시 추립니다';
  else if (card.excluded) plan.blocked = card.excluded;
  else if (destWhy) plan.blocked = destWhy;
  if (plan.blocked) plan.promote = false;
  return plan;
}

app.post('/api/triage', h(async (req, res) => {
  const emit = stream(res);
  let mine = '';
  let finished = false;
  res.on('close', () => { if (!finished && mine && current().running?.id === mine) cancel(); });
  try {
    const { inbox, extra } = await candidates();
    const asked = Array.isArray(req.body.paths) && req.body.paths.length ? new Set(req.body.paths.map((p) => nfc(String(p)))) : null;
    const cards = [...inbox, ...extra].filter((c) => (asked ? asked.has(c.path) : true)).filter((c) => !c.excluded).slice(0, 10);
    if (!cards.length) throw new Refused(400, '추릴 글이 없습니다');
    emit({ type: 'note', text: `글 ${cards.length}건의 본문을 읽어 올리는 에이전트에게 넘깁니다` });
    const notes = [];
    for (const c of cards) {
      const { text } = await readText(c.path);
      const safe = scan(split(text).body);
      const limit = 6000;
      notes.push({ path: c.path, inInbox: c.inInbox, kind: c.kind, source: mask(String(c.source)), date: c.date, masked: safe.count, cut: safe.text.length > limit ? limit : 0, body: safe.text.slice(0, limit) });
    }
    const counts = await brain.stats();
    const prompt = triagePrompt({ notes, table: await brain.mdPlacementTable(), folders: await brain.mdFolders(3), topics: counts.topics, now: now() });
    const out = await runAgent({ kind: 'triage', model: await chooseModel(req.body.model, 'promote'), label: `글 ${cards.length}건`, prompt, cwd: storeAbs('PJHbrain'), deny: ['Read(./30_private/**)'], onEvent: (e) => { if (e.type === 'start') mine = e.runId; if (e.type !== 'delta' && e.type !== 'say') emit(e); } });
    finished = true;
    if (!out.ok) { emit({ type: 'done', ok: false, error: out.error, authError: out.authError, runId: out.runId, durationMs: out.durationMs, costUsd: out.costUsd }); res.end(); return; }
    const items = Array.isArray(out.json?.items) ? out.json.items : null;
    if (!items) { emit({ type: 'done', ok: false, error: '에이전트가 정해진 꼴(JSON)로 답하지 않았습니다. 다시 추려 보세요', runId: out.runId, durationMs: out.durationMs, costUsd: out.costUsd }); res.end(); return; }
    const saved = await readJson(TRIAGE, {});
    const result = [];
    cards.forEach((c, i) => {
      const raw = items.find((it) => Number(it?.n) === i + 1) || items[i];
      if (!raw) return;
      const plan = shapePlan(raw, c);
      saved[c.path] = { at: Date.now(), mtime: c.mtime, plan };
      result.push({ path: c.path, plan });
    });
    await writeJson(TRIAGE, saved);
    emit({ type: 'done', ok: true, items: result, runId: out.runId, durationMs: out.durationMs, costUsd: out.costUsd, readChars: out.readChars });
  } catch (err) {
    finished = true;
    emit({ type: 'done', ok: false, error: err instanceof Refused ? err.message : '후보를 추리지 못했습니다' });
    if (!(err instanceof Refused)) console.error('[후보 추리기]', err.message);
  }
  res.end();
}));

// 인박스의 글을 PJH md 안의 자리로 옮긴다. 사람이 화면에서 승인한 일이다
async function placeNote(p, dest) {
  const done = await brain.placeNote(p, dest);
  if (done.moved) {
    const saved = await readJson(TRIAGE, {});
    if (saved[done.from]) { delete saved[done.from]; await writeJson(TRIAGE, saved); }
  }
  return done;
}
app.post('/api/place', h(async (req, res) => { res.json(await placeNote(String(req.body.path || ''), String(req.body.md_dest || ''))); }));

// ---------- 올리기 ----------
const DENY_WRITE = ['Read(./30_private/**)', 'Edit(./30_private/**)', 'Edit(./01_me/**)', 'Edit(./.claude/**)', 'Edit(./00_inbox/**)', 'Edit(./20_mine/**)', 'Edit(./40_projects/**)', 'Edit(./50_outputs/**)', 'Edit(./99_system/**)', 'Edit(./10_knowledge/log.md)', 'Edit(./10_knowledge/answers/**)', 'Edit(./CLAUDE.md)', 'Edit(./AGENTS.md)', 'Edit(./STATUS.md)', 'Edit(./**/CLAUDE.md)'];

async function promoteOne(item, emit) {
  const say = (text, state = 'ok', extra = {}) => emit({ type: 'step', item: item.path, text, state, ...extra });
  const result = { path: nfc(String(item.path || '')), ok: false, error: '', moved: null, raw: '', changed: { created: [], edited: [] }, outside: [], report: null, check: null, fixed: false, runs: [], costUsd: 0, durationMs: 0, placedOnly: false };
  const t0 = Date.now();
  try {
    // 0. 글을 읽고, 올려도 되는 글인지 코드로 본다
    const first = await readText(result.path);
    if (first.loc.store !== 'PJHmd' || extOf(first.loc.logical) !== 'md') throw new Refused(400, 'PJH md의 글만 올립니다');
    if (scan(first.text).count > 0) throw new Refused(400, '비밀값으로 보이는 곳이 있어 올리지 않습니다');
    const here = brain.excludedByPath(first.loc.logical);
    if (here && !/^00\./.test(first.loc.segs[0] || '')) throw new Refused(400, here);

    // 에이전트가 후보 추리기에서 낸 안(사람이 고치기 전의 것)
    const offered = (await readJson(TRIAGE, {}))[first.loc.logical]?.plan || null;

    // 1. 옮기기 전에 먼저 본다: 갈 자리가 쓸 만한지, 계획이 규칙에 맞는지, 이미 올린 글이 아닌지.
    //    여기서 걸리면 아무것도 옮기지 않는다. 글은 인박스에 그대로 있어서 화면에서 고쳐 다시 올릴 수 있다
    const inInbox = /^00\./.test(first.loc.segs[0] || '');
    const name = first.loc.segs[first.loc.segs.length - 1];
    const dest = inInbox ? await brain.checkMdDest(item.plan?.md_dest || '') : '';
    const destBlocked = inInbox ? brain.excludedByPath(`${dest}/${name}`) : '';
    let plan = null;
    if (!destBlocked) {
      const early = await brain.findPromoted([first.loc.logical, inInbox ? `${dest}/${name}` : '']);
      if (early?.where === 'raw') throw new Refused(409, `이미 올린 글입니다. 원본 방의 ${early.path.replace(/^PJHbrain\//, '')}에 있습니다`);
      plan = await brain.checkPlan(item.plan || {});
    }

    // 2. 인박스의 글이면 PJH md 안의 자리로 옮긴다(코드). 사람이 화면에서 승인한 자리다
    const placed = await placeNote(first.loc.logical, item.plan?.md_dest || '');
    if (placed.moved) { result.moved = { from: placed.from, to: placed.to }; say('PJH md 안의 자리로 옮김', 'ok', { tag: '자리', path: placed.to }); }
    const mdPath = placed.to;
    result.path = mdPath;
    const blocked = destBlocked || brain.excludedByPath(mdPath);
    if (blocked || !plan) { result.placedOnly = placed.moved; throw new Refused(400, `${placed.moved ? '자리로 옮기기만 했습니다. ' : ''}${blocked}`); }
    const dup = await brain.findPromoted([mdPath, placed.from]);
    if (dup?.where === 'raw') throw new Refused(409, `이미 올린 글입니다. 원본 방의 ${dup.path.replace(/^PJHbrain\//, '')}에 있습니다`);
    // 에이전트가 낸 안을 그대로 받은 것과 사람이 고친 것을 가려 넘긴다
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    const edited = !offered ? ['type', 'raw_path', 'topic', 'keys', 'pages'] : [
      ...(offered.type === plan.type ? [] : ['type']),
      ...(offered.raw_path === plan.raw_path ? [] : ['raw_path']),
      ...(offered.topic === plan.topic && (!plan.topic_new || offered.topic_title === plan.topic_title) ? [] : ['topic']),
      ...(same(offered.keys, plan.keys) ? [] : ['keys']),
      ...(same((offered.pages || []).map((p) => p.path), plan.pages.map((p) => p.path)) ? [] : ['pages']),
    ];
    const { text } = await readText(mdPath);
    const fm = split(text);
    const title = titleOf(text, mdPath.split('/').pop().replace(/\.md$/, ''));
    const src = Array.isArray(fm.data.source) ? fm.data.source[0] : fm.data.source;
    const url = /^https?:\/\//.test(String(src || '')) ? String(src) : '';
    // 본 날(created): PJH md에 적힌 받은 날, 없으면 올린 날
    const date = /^\d{4}-\d{2}-\d{2}$/.test(String(fm.data.date || '')) ? String(fm.data.date) : today();

    // 3. 고른 것의 복사본을 브레인의 입구에 놓는다(코드). 앞의 올리기가 끝나지 않아 이미 놓여 있으면 그것을 쓴다
    let inboxPath;
    if (dup?.where === 'inbox') { inboxPath = dup.path; say('입구에 이미 놓여 있던 복사본을 이어 씀', 'ok', { tag: '입구', path: inboxPath }); }
    else {
      inboxPath = await brain.placeInInbox({ mdPath, name: plan.raw_path.split('/').pop(), today: today() });
      say('고른 것의 복사본을 브레인의 입구에 놓음', 'ok', { tag: '입구', path: inboxPath });
    }

    // 4. 올리는 에이전트가 계획대로 위키와 목차를 쓴다
    const before = await brain.snapshot();
    const rel = inboxPath.replace(/^PJHbrain\//, '');
    const single = brain.TYPES[plan.type].single;
    const deny = single ? [...DENY_WRITE, 'Edit(./10_knowledge/raw/**)'] : DENY_WRITE;
    const out = await runAgent({
      kind: 'promote', model: await chooseModel(item.model, 'promote'), label: title.slice(0, 60), cwd: storeAbs('PJHbrain'), write: true, deny,
      prompt: promotePrompt({ plan, edited, note: { title, rel: mdPath.replace(/^PJHmd\//, ''), url, date, kind: fm.data.kind || '', chars: fm.body.length }, inboxPath: rel, now: now() }),
      onEvent: (e) => { if (e.type !== 'delta') emit({ ...e, item: item.path }); },
      meta: { mdPath, raw: plan.raw_path },
    });
    result.runs.push(out.runId);
    result.costUsd += out.costUsd;
    result.report = out.json;
    const after = await brain.snapshot();
    const d = brain.diff(before, after);
    const strip = (p) => p.replace(/^PJHbrain\//, '');
    const allowed = new Set([...plan.pages.map((p) => p.path), '10_knowledge/INDEX.md', `10_knowledge/wiki/${plan.topic}/INDEX.md`, plan.raw_path.split('/').slice(0, -1).join('/') + '/_source.md']);
    result.changed = { created: d.created.map(strip), edited: d.edited.map(strip) };
    result.outside = [...d.created, ...d.edited].map(strip).filter((p) => !allowed.has(p));
    if (!out.ok) throw new Refused(500, out.error || '에이전트가 끝내지 못했습니다');
    if (out.json && out.json.ok === false) throw new Refused(500, `에이전트가 계획대로 하지 못했습니다: ${mask(String(out.json.reason || '까닭을 적지 않음')).slice(0, 240)}`);
    if (!d.created.length && !d.edited.length) throw new Refused(500, '브레인에 바뀐 것이 없습니다. 입구의 복사본은 그대로 두었습니다');

    // 5. 입구의 글을 원본 방으로 옮기고 머리말을 브레인의 것으로 바꾼다(코드). 줄 수를 맞춘다(코드). log.md에 한 줄 붙인다(코드)
    const head = brain.rawFrontmatter({ plan, title, created: date, url, mdPath, today: today() });
    const put = await brain.moveToRaw({ inboxPath, plan, head, mdPath });
    result.raw = put.path;
    result.sameBody = put.same;
    say(`입구의 글을 원본 방으로 옮기고 머리말을 바꿈${put.same === true ? ' · 본문이 원문과 같음' : put.same === false ? ' · 본문이 원문과 다름' : ''}`, put.same === false ? 'fail' : 'ok', { tag: '원본', path: result.raw });
    const counted = await brain.fixLineCounts(plan.topic);
    if (counted) say(`주제 목차의 줄 수 ${counted}곳을 실제 줄 수로 맞춤`, 'ok', { tag: '줄 수', path: `PJHbrain/10_knowledge/wiki/${plan.topic}/INDEX.md` });
    const made = result.changed.created.filter((p) => p.startsWith('10_knowledge/wiki/') && !p.endsWith('INDEX.md'));
    const fixed = result.changed.edited.filter((p) => p.startsWith('10_knowledge/wiki/') && !p.endsWith('INDEX.md'));
    await brain.appendLog(`- ${today()} ${clock()} | 올리기 | ${plan.raw_path.replace(/^10_knowledge\//, '')}, wiki/${plan.topic} | PJH chain의 올리는 에이전트가 PJH md의 글 「${title.replace(/\|/g, ' ')}」를 넣었다. 본인이 화면에서 고른 것이다. 새 쪽 ${made.length}, 고친 쪽 ${fixed.length}`);
    say('log.md에 한 줄 붙임', 'ok', { tag: '기록', path: 'PJHbrain/10_knowledge/log.md' });

    // 6. 기계 점검. 문제가 나오면 그 메시지를 넘겨 한 번 더 고치게 한다
    say('기계 점검을 돌리는 중', 'now', { tag: '점검', key: 'check' });
    let chk = await brain.check();
    if (!chk.ok && chk.ran) {
      say(`점검이 문제 ${chk.problems.length}건을 찾음. 에이전트에게 고치게 함`, 'fail', { tag: '점검', key: 'check' });
      const touched = [...new Set([...result.changed.created, ...result.changed.edited, `10_knowledge/wiki/${plan.topic}/INDEX.md`, '10_knowledge/INDEX.md'])].filter((p) => !p.startsWith('10_knowledge/raw/'));
      const fix = await runAgent({
        kind: 'fix', model: await chooseModel(item.model, 'promote'), label: title.slice(0, 60), cwd: storeAbs('PJHbrain'), write: true, deny,
        prompt: fixPrompt({ problems: chk.problems.slice(0, 30), touched, plan, now: now() }),
        onEvent: (e) => { if (e.type !== 'delta') emit({ ...e, item: item.path }); },
        meta: { mdPath, raw: plan.raw_path },
      });
      result.runs.push(fix.runId);
      result.costUsd += fix.costUsd;
      result.fixed = fix.ok;
      await brain.fixLineCounts(plan.topic);
      chk = await brain.check();
    }
    result.check = chk;
    say(chk.ok ? `기계 점검 통과 · ${chk.summary}` : chk.ran ? `기계 점검에 문제 ${chk.problems.length}건이 남음` : chk.problems[0], chk.ok ? 'ok' : 'fail', { tag: '점검', key: 'check' });

    // 7. PJH md의 글 머리말에 브레인에 올린 날을 적는다(코드)
    const latest = await readText(mdPath);
    await rewrite(mdPath, setFields(latest.text, { status: '올림', promoted: today(), brain: result.raw }));
    say('PJH md의 글 머리말에 올린 날을 적음', 'ok', { tag: '머리말', path: mdPath });
    // 이 올리기로 브레인에서 바뀐 파일 전부(에이전트가 쓴 것과 코드가 옮기고 붙인 것)를 앞뒤를 견주어 적는다
    const all = brain.diff(before, await brain.snapshot());
    result.changed = { created: all.created.map(strip), edited: all.edited.map(strip) };
    // 무엇이 무엇에서 만들어졌는지 적어 둔다
    result.made = [await madeFrom(result.raw, result.changed)];
    await recordMade(result.made, { runId: out.runId, mode: 'confirm' });
    await patchRun(out.runId, { made: result.made });
    result.ok = true;
  } catch (err) {
    result.error = err instanceof Refused ? err.message : '올리지 못했습니다';
    if (!(err instanceof Refused)) console.error('[올리기]', err.message);
  }
  result.durationMs = Date.now() - t0;
  brain.bust();
  return result;
}

app.post('/api/promote', h(async (req, res) => {
  const emit = stream(res);
  const items = (Array.isArray(req.body.items) ? req.body.items : []).filter((i) => i && typeof i.path === 'string').slice(0, 10).map((i) => ({ ...i, model: i.model || req.body.model }));
  if (!items.length) { emit({ type: 'done', ok: false, error: '올릴 글을 고르지 않았습니다', results: [] }); res.end(); return; }
  const results = [];
  for (const [i, item] of items.entries()) {      // 쓰는 일은 한 번에 한 건만
    emit({ type: 'item_start', item: item.path, n: i + 1, total: items.length });
    const r = await promoteOne(item, emit);
    results.push(r);
    emit({ type: 'item_done', item: item.path, result: r });
  }
  emit({ type: 'done', ok: results.some((r) => r.ok), results });
  res.end();
}));

// ---------- 꺼내기 ----------
app.post('/api/ask', h(async (req, res) => {
  const question = String(req.body.question || '').trim().slice(0, 2000);
  const history = (Array.isArray(req.body.history) ? req.body.history : []).slice(-3).map((x) => ({ q: String(x?.q || '').slice(0, 300), a: String(x?.a || '').slice(0, 1200) })).filter((x) => x.q);
  const emit = stream(res);
  if (!question) { emit({ type: 'done', ok: false, error: '물을 것이 없습니다' }); res.end(); return; }
  let mine = '';
  let finished = false;
  res.on('close', () => { if (!finished && mine && current().running?.id === mine) cancel(); });
  try {
    const out = await runAgent({ kind: 'ask', model: await chooseModel(req.body.model, 'query'), label: question.slice(0, 60), prompt: askPrompt({ question, history, now: now() }), cwd: storeAbs('PJHbrain'), deny: ['Read(./30_private/**)'], onEvent: (e) => { if (e.type === 'start') mine = e.runId; emit(e); } });
    finished = true;
    const read = Array.isArray(out.json?.read) ? out.json.read.filter((x) => typeof x === 'string').slice(0, 30) : [];
    const answer = out.ok ? out.text : '';
    const cites = out.ok ? await citesOf(answer) : { sources: [], tags: [] };
    for (const src of cites.sources) if (src.exists) src.chain = await chainOf(src.path).catch(() => null);
    emit({
      type: 'done', ok: out.ok, error: out.error, authError: out.authError, answer, sources: cites.sources, tags: cites.tags,
      read: out.ok ? await readList(read) : [], missing: Array.isArray(out.json?.missing) ? out.json.missing.filter((x) => typeof x === 'string').slice(0, 10) : [],
      keep: out.json?.keep === true, shaped: !!out.json,
      draft: cites.sources.filter((x) => x.type === 'wiki' && x.status !== 'reviewed').length,
      runId: out.runId, model: out.model, durationMs: out.durationMs, costUsd: out.costUsd, readChars: out.readChars, answerChars: answer.length,
    });
  } catch (err) {
    finished = true;
    emit({ type: 'done', ok: false, error: '답하지 못했습니다' });
    console.error('[꺼내기]', err.message);
  }
  res.end();
}));

// ---------- 에이전트 관리 ----------
// 체인이나 코드가 마지막으로 일한 때(밀리초). 지금 돌고 있으면 지금이다. 한 번도 없었으면 null
async function lastActive() {
  if (current().running) return Date.now();
  const [run] = await listRuns(1);
  return Math.max(await lastAt(), run ? Number(run.startedAt || 0) + Number(run.durationMs || 0) : 0) || null;
}
app.get('/api/agent/status', h(async (req, res) => { res.json({ ...(await agentLogin(req.query.fresh === '1')), ...current(), lastActiveAt: await lastActive() }); }));
app.post('/api/agent/cancel', h(async (req, res) => { res.json({ ok: cancel() }); }));
app.get('/api/runs', h(async (req, res) => { res.json({ items: await listRuns(200), limits: Object.fromEntries(Object.entries(LIMITS).map(([k, v]) => [k, { name: KIND[k].name, minutes: v / 60000 }])) }); }));
app.get('/api/runs/:id', h(async (req, res) => { const r = await getRun(req.params.id); if (!r) throw new Refused(404, '없는 기록입니다'); res.json(r); }));

// ---------- 대화 에이전트 ----------
app.get('/api/settings', h(async (req, res) => { res.json(publicSettings(await getSettings())); }));
app.put('/api/settings', h(async (req, res) => {
  const b = req.body || {};
  const st = await setSettings({ mode: b.mode, autoMaxDocs: b.autoMaxDocs, autoOnIntake: b.autoOnIntake, dreamAt: b.dreamAt, policy: b.policy, nudges: b.nudges, web: b.web });
  res.json(publicSettings(st));
}));
// 고를 수 있는 모델. 지금 실행기의 모델만 내놓는다(기본은 codex: 루나, 테라, 솔). 모델마다 실제 모델 이름(model), 어느 실행기의 것인지(runner),
// 승격에 쓸 수 있는지(canPromote)를 같이 준다. runners는 실행기와 지금 쓰는 실행기의 로그인 상태다
app.get('/api/models', h(async (req, res) => {
  const { hidden, ...conf } = await models();
  const login = await agentLogin(req.query.fresh === '1');
  // 말마다 고를 수 있는 추론 강도. codex가 알려 주는 값에서 만든다. Claude 실행기면 이 칸들이 오지 않는다(화면은 effort의 기본값을 읽기 전용으로 보인다)
  const eff = await effortLevels();
  res.json({
    ...conf,
    ...(eff.levels.length ? { effortLevels: eff.levels, effortNames: Object.fromEntries(eff.levels.map((e) => [e, EFFORT_NAMES[e] || e])), effortFrom: eff.from } : {}),
    runners: Object.entries(RUNNERS).map(([id, name]) => ({
      id, name, active: id === conf.runner,
      ready: id === conf.runner ? login.loggedIn : null, hint: id === conf.runner ? login.hint : '',
      does: id === conf.runner ? '질의·검색과 승격' : `지금은 쓰지 않는다. PJH_RUNNER=${id}로 띄우면 이 실행기로 돈다`,
    })),
  });
}));
app.post('/api/chats', h(async (req, res) => { res.json(await createChat(String(req.body?.title || ''), req.body?.model)); }));
app.get('/api/chats', h(async (req, res) => { res.json({ items: await listChats() }); }));
// 체인과의 고정 대화(개인 비서 화면). 처음 부를 때 "체인"이라는 대화를 만든다. 말은 POST /api/chats/:id/messages로 보낸다
app.get('/api/assistant', h(async (req, res) => {
  const chat = await assistantChat();
  const b = browserState();
  res.json({ chatId: chat.id, title: ASSISTANT_TITLE, lastActiveAt: await lastActive(), browser: { on: b.on, running: b.running } });
}));
app.get('/api/chats/:id', h(async (req, res) => {
  const chat = await getChat(req.params.id);
  if (!chat) throw new Refused(404, '없는 대화입니다');
  res.json(publicChat(chat));
}));
app.post('/api/chats/:id/messages', h(async (req, res) => {
  const b = req.body || {};
  let emit = null;
  let mine = '';
  let writing = false;
  let finished = false;
  // 보낸 것이 맞지 않으면(없는 대화, 승인할 계획이 없음) 흘려보내기 전에 오류로 답한다
  const out = (e) => {
    if (!emit) emit = stream(res);
    if (e.type === 'start') { mine = e.runId; writing = e.kind === 'chatWrite'; }
    emit(e);
  };
  // 읽기만 하는 차례는 브라우저가 닫히면 멈춘다. 쓰는 차례는 끝까지 간다
  res.on('close', () => { if (!finished && mine && !writing && current().running?.id === mine) cancel(); });
  try {
    const done = await sendMessage({ chatId: req.params.id, text: b.text, mode: b.mode, approve: b.approve, model: b.model, effort: b.effort, attach: b.attach, web: b.web, browser: b.browser !== false }, out);
    finished = true;
    out({ type: 'done', ...done });
  } catch (err) {
    finished = true;
    if (!emit) throw err;
    out({ type: 'done', ok: false, error: err instanceof Refused ? err.message : '답하지 못했습니다' });
    if (!(err instanceof Refused)) console.error('[대화]', err.message);
  }
  res.end();
}));
// 쓰기가 든 실행을 되돌린다. 고친 파일을 실행 전 사본으로 되돌리고, 새로 생긴 파일은 목록만 준다
app.post('/api/runs/:id/revert', h(async (req, res) => { res.json(await revertRun(req.params.id, { force: req.body?.force === true })); }));

// ---------- 2차: 정리(Dreaming) ----------
// 손으로 건다. 뒤에서 돌고 바로 답한다. wait를 true로 보내면 끝날 때까지 기다렸다가 결과를 준다
app.post('/api/dream', h(async (req, res) => {
  const b = req.body || {};
  if (String(b.model ?? '').trim()) await chooseModel(b.model, 'dream');
  const r = await startDream({ trigger: 'manual', model: String(b.model ?? '').trim(), paths: Array.isArray(b.paths) ? b.paths.map(String).slice(0, 10) : [] });
  if (b.wait === true) {
    const rec = await r.promise;
    res.json({ ok: !!rec.ok, started: r.started, already: r.already, dreamId: r.dreamId, dream: rec });
    return;
  }
  res.json({ ok: true, started: r.started, already: r.already, dreamId: r.dreamId });
}));
app.get('/api/dream', h(async (req, res) => {
  res.json({ ...(await dreamStatus()), triggers: TRIGGERS, placeRules: PLACE_RULES.map((r) => ({ id: r.id, name: r.name, dest: r.dest, why: r.why })) });
}));

// ---------- 2차: 승인 큐 ----------
app.get('/api/candidates', h(async (req, res) => {
  const { items, counts } = await listCandidates({ status: String(req.query.status || ''), source: String(req.query.source || ''), limit: Number(req.query.limit) || 200 });
  res.json({ items: items.map(publicCandidate), counts });
}));
app.get('/api/candidates/:id', h(async (req, res) => {
  const c = await getCandidate(req.params.id);
  if (!c) throw new Refused(404, '없는 후보입니다');
  res.json(publicCandidate(c));
}));
// 확정. 본문에 plan을 실으면 고쳐서 확정이다. 쓰는 차례라 끝날 때까지 줄을 흘려보낸다(stream을 false로 보내면 끝난 뒤 JSON 하나로 답한다)
app.post('/api/candidates/:id/confirm', h(async (req, res) => {
  const b = req.body || {};
  const plan = b.plan && typeof b.plan === 'object' ? b.plan : null;
  if (b.stream === false) { res.json(await confirmCandidate(req.params.id, { plan, model: b.model })); return; }
  let emit = null;
  const out = (e) => { if (!emit) emit = stream(res); emit(e); };
  try {
    // 보낸 것이 맞지 않으면(없는 후보, 이미 반영함) 흘려보내기 전에 오류로 답한다. 쓰기는 브라우저가 닫혀도 끝까지 간다
    const done = await confirmCandidate(req.params.id, { plan, model: b.model }, out);
    out({ type: 'done', ...done });
  } catch (err) {
    if (!emit) throw err;
    out({ type: 'done', ok: false, error: err instanceof Refused ? err.message : '확정하지 못했습니다' });
    if (!(err instanceof Refused)) console.error('[확정]', err.message);
  }
  res.end();
}));
app.post('/api/candidates/:id/discard', h(async (req, res) => { res.json(await discardCandidate(req.params.id, { why: req.body?.why })); }));

// ---------- 2차: 활동 피드, 먼저 챙기기, 브리핑, 외부 AI에게 내준 기록 ----------
app.get('/api/activity', h(async (req, res) => {
  const types = String(req.query.type || '').split(',').map((x) => x.trim()).filter(Boolean);
  res.json(await feed({ since: Number(req.query.since) || 0, limit: Number(req.query.limit) || 200, types, order: req.query.order === 'desc' ? 'desc' : 'asc' }));
}));
app.get('/api/nudges', h(async (req, res) => { res.json(await nudges()); }));
app.get('/api/briefing', h(async (req, res) => { res.json(await getBriefing()); }));
app.post('/api/briefing/rebuild', h(async (req, res) => { res.json(await getBriefing({ force: true })); }));
app.get('/api/mcp/log', h(async (req, res) => { res.json({ items: await mcpLog(Number(req.query.limit) || 200) }); }));

// ---------- 3차: 지식 카드 (이미지 생성. 돈이 드는 일이다) ----------
// 만들 수 있는 상태인지와 지금까지 만든 카드. OpenAI를 부르지 않는다. 키 값은 내주지 않는다
app.get('/api/cards', h(async (req, res) => { res.json({ ...(await cardStatus()), sizes: SIZES, qualities: QUALITIES, items: await listCards(Number(req.query.limit) || 100) }); }));
// 이 키로 쓸 수 있는 이미지 모델을 OpenAI에 물어본다(돈이 들지 않는다)
app.get('/api/cards/models', h(async (req, res) => { res.json(await cardModels()); }));
// 대화에서 체인이 만든 그림의 목록(새것이 먼저). 지식 카드와 하루 상한을 같이 센다
app.get('/api/images', h(async (req, res) => { res.json({ items: await listImages(Number(req.query.limit) || 100) }); }));
// 카드 한 장을 만든다. 위키 쪽의 경로(path)나 대화의 답(chatId, 없어도 되는 runId)으로
app.post('/api/cards', h(async (req, res) => {
  const b = req.body || {};
  const card = await makeCard({ path: b.path, chatId: b.chatId, runId: b.runId }, { size: b.size, quality: b.quality, fast: b.fast === true, title: b.title, keys: b.keys });
  res.json({ ok: true, card });
}));

await import('./lib/live.js').then((m) => m.mountLive(app)).catch((err) => console.error('[실시간 음성] 붙이지 못했습니다:', err.message));   // 3차: 실시간 음성(B6). 주소는 LIVE.md
await import('./lib/greeting.js').then((m) => m.mountGreeting(app)).catch((err) => console.error('[홈 인사말] 붙이지 못했습니다:', err.message));   // 홈 인사말: 상황은 코드가 모으고 문장은 AI가 쓴다(GET /api/greeting)
await import('./lib/suggest.js').then((m) => m.mountSuggest(app)).catch((err) => console.error('[다음 말 추천] 붙이지 못했습니다:', err.message));   // 입력 칸에 흐리게 보이는 다음 말(GET /api/chats/:id/suggest)
await import('./lib/mcp-http.js').then((m) => m.mountMcpHttp(app)).catch((err) => console.error('[MCP HTTP] 붙이지 못했습니다:', err.message));   // 외부 AI용 MCP를 HTTP로(/mcp). 붙이는 법은 MCP.md
await import('./lib/mcp-public.js').then((m) => m.startPublicMcp()).catch((err) => console.error('[바깥 MCP] 띄우지 못했습니다:', err.message));   // 바깥에서 붙는 MCP 문(다른 포트, 토큰이 든 주소 하나). PJH_MCP_PUBLIC_PORT가 있을 때만 뜬다
await import('./lib/graph.js').then((m) => m.mountGraph(app)).catch((err) => console.error('[그래프] 붙이지 못했습니다:', err.message));   // 그래프 뷰의 자료(GET /api/graph). 파일이 아직 없으면 건너뛴다
await import('./lib/browser.js').then((m) => m.mountBrowser(app)).catch((err) => console.error('[브라우저] 붙이지 못했습니다:', err.message));   // 체인의 브라우저(GET /api/browser, /api/browser/stream, POST /api/browser/control·input·open)

// ---------- 오류 ----------
app.use((req, res) => { res.status(404).json({ error: '없는 주소입니다' }); });
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (res.headersSent) { try { res.end(); } catch { /* 이미 닫힘 */ } return; }
  if (err instanceof Refused) { res.status(err.status).json({ error: err.message }); return; }
  if (err instanceof multer.MulterError) { res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? '파일 하나는 100MB까지 받습니다' : err.code === 'LIMIT_FILE_COUNT' ? '한 번에 열 개까지 받습니다' : '파일을 받지 못했습니다' }); return; }
  if (err?.type === 'entity.parse.failed' || err?.type === 'entity.too.large') { res.status(400).json({ error: '요청을 읽지 못했습니다' }); return; }
  console.error('[서버]', err?.message || err);
  res.status(500).json({ error: '서버에서 문제가 생겼습니다' });
});

const root = await init();
await fs.mkdir(stateDir(), { recursive: true });
if (process.env.PJH_SCHEDULE === "1") startScheduler(); // 설정 dreamAt의 시각에 하루 한 번 정리를 건다(서버가 떠 있는 동안)
effortLevels().catch(() => {});   // 고를 수 있는 추론 강도를 codex에게서 미리 읽어 둔다(GET /api/models가 기다리지 않게)
app.listen(PORT, HOST, () => {
  console.log(`PJH chain  http://${HOST.includes(':') ? `[${HOST}]` : HOST}:${PORT}/test`);
  console.log(`저장소 뿌리  ${root.root}${root.sandbox ? '  (모래상자)' : ''}`);
  console.log(`기록 두는 곳  ${stateDir()}`);
  if (!LOOPBACK) console.log('이 컴퓨터 밖에서도 닿습니다. 들어오는 말(PJH_TOKEN)을 아는 쪽만 받습니다.');
});
