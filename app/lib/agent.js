// 내부 에이전트를 부른다. 이 맥의 claude 명령을 화면 없이 돌린다. API 키는 쓰지 않는다.
//  - 한 번에 하나만 돈다(줄 세우기).
//  - 시간 제한을 넘으면 멈추고 실패로 적는다.
//  - 돈 기록은 data/runs/에 JSON으로 남긴다.
import { spawn, execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { APP_DIR, Refused, stateDir, tidyPaths, toLogical, nfc } from './stores.js';
import { mask } from './secrets.js';

const BIN = process.env.PJH_CLAUDE || (existsSync('/opt/homebrew/bin/claude') ? '/opt/homebrew/bin/claude' : 'claude');
const MODEL = process.env.PJH_AGENT_MODEL || 'sonnet';
// 두 번째 실행기(3차, B5): codex 명령. GPT 계열 모델을 화면 없이 돌린다. ChatGPT 로그인으로 돈다. API 키는 쓰지 않는다
const CODEX_BIN = process.env.PJH_CODEX || (existsSync(path.join(os.homedir(), '.local/bin/codex')) ? path.join(os.homedir(), '.local/bin/codex') : 'codex');
export const RUNNERS = { claude: 'Claude Code', codex: 'Codex' };
// Codex가 스스로 갖고 오는 기능 가운데 이 앱의 에이전트에게 주지 않는 것. 부를 때마다 --disable로 끈다(사용자의 설정 파일은 고치지 않는다).
//  - apps: 사용자의 ChatGPT 계정에 이어진 앱과 커넥터(mcp__codex_apps__…). 수집한 글을 읽는 에이전트가 본인의 다른 서비스에 닿으면 안 된다.
//  - image_generation: Codex의 그림 만들기. 만든 그림이 ~/.codex/generated_images에만 남아 앱이 모른다("만들었어요"라고 답하고 아무것도 없던 까닭). 그림은 chain 도구 make_image로 만든다.
//  - plugins, remote_plugin, plugin_sharing, skill_search, skill_mcp_dependency_install: 사용자의 플러그인과 그 MCP 서버, 스킬이 끌어오는 것.
//  - memories, goals, in_app_local_automation: Codex의 기억과 목표, 자동화. 이 앱의 기억은 브리핑이다.
//  - browser_use…, computer_use: 브라우저와 화면 다루기.
//  - hooks: 사용자의 Codex 훅.
//  - tool_search_always_defer_mcp_tools, tool_suggest: chain 도구가 찾아야 보이는 도구가 되지 않게 한다.
//  - multi_agent, collaboration_modes: 하위 에이전트. 끄는 선택지를 주어도 spawn_agent 등의 도구는 남는다(0.172.0). 프롬프트로 쓰지 말라고 한다.
const CODEX_OFF = ['apps', 'image_generation', 'plugins', 'remote_plugin', 'plugin_sharing', 'memories', 'browser_use', 'browser_use_external', 'browser_use_full_cdp_access', 'computer_use',
  'goals', 'in_app_local_automation', 'skill_search', 'skill_mcp_dependency_install', 'tool_search_always_defer_mcp_tools', 'tool_suggest', 'multi_agent', 'collaboration_modes', 'hooks'];
// Codex로 승격(쓰기)까지 돌린다. 운영체제의 샌드박스가 쓰기를 정해 준 자리로 묶는다(승인이 붙은 차례와 자동 모드에만 쓰기가 열린다).
// 옮기고 붙이는 일은 chain 도구(scripts/chain-mcp.mjs)를 Codex에도 MCP 서버로 붙여 코드가 한다.
export const CODEX_PROMOTE = true;
const guessRunner = (id) => (/^(gpt|o\d|codex)/i.test(String(id)) ? 'codex' : 'claude');

// 어느 실행기로 에이전트를 돌리는가. 기본은 codex다(본인이 GPT 계열만 쓰기로 정했다. 2026-12-01).
// 환경 변수 PJH_RUNNER(claude | codex)가 먼저고, 없으면 models.json의 runner, 그것도 없으면 codex다.
// Claude 실행기는 지우지 않았다. PJH_RUNNER=claude로 띄우면 다시 Claude 계열이 목록에 나오고 기본으로 돈다.
const runnerName = (conf) => {
  const v = String(process.env.PJH_RUNNER || conf.runner || 'codex').trim().toLowerCase();
  return RUNNERS[v] ? v : 'codex';
};
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
// 화면에 보일 이름
export const EFFORT_NAMES = { low: '낮음', medium: '보통', high: '높음', xhigh: '매우 높음', max: '최대' };
// 내놓지 않는 강도. ultra는 하위 에이전트를 스스로 띄우는 강도(automatic task delegation)다
const EFFORT_SKIP = ['ultra'];
// 강도가 높으면 오래 걸린다. 작업별 시간 제한을 그만큼 늘린다
const EFFORT_SLOW = { high: 1.5, xhigh: 2, max: 3 };
const okModel = (v) => /^[A-Za-z0-9][A-Za-z0-9._\[\]-]{0,63}$/.test(String(v));

// 고를 수 있는 모델과 작업별 기본값(app/models.json). 파일을 고치면 다음 부름부터 바뀐다.
// 돌려주는 models는 지금 실행기의 것만이다. 다른 실행기의 모델은 목록에 내놓지 않는다(이름을 직접 주면 돈다)
export async function models() {
  let conf = {};
  try { conf = JSON.parse(await fs.readFile(path.join(APP_DIR, 'models.json'), 'utf8')); } catch { /* 파일이 없으면 기본값 */ }
  // 옛 꼴(맨 위에 models, defaults)은 Claude 계열의 것으로 본다
  const groups = { claude: conf.claude || { models: conf.models, defaults: conf.defaults }, codex: conf.codex || {} };
  const shape = (runner) => (Array.isArray(groups[runner]?.models) ? groups[runner].models : []).filter((m) => m && typeof m.id === 'string' && okModel(m.id)).map((m) => {
    const canPromote = runner === 'claude' || (runner === 'codex' && CODEX_PROMOTE);
    return {
      id: m.id, name: String(m.name || m.id), runner, note: String(m.note || ''),
      // 어느 실행기의 모델인지, 실제 모델 이름, 승격에 쓸 수 있는지
      runnerName: RUNNERS[runner], model: typeof m.model === 'string' && m.model ? m.model : m.id,
      canQuery: true, canPromote, promoteNote: canPromote ? '' : '질의·검색만 한다',
      // 명령에 넘길 모델 이름. 빈 문자열이면 그 실행기의 기본 모델로 돈다
      cli: typeof m.model === 'string' ? m.model : m.id,
    };
  });
  const lists = { claude: shape('claude'), codex: shape('codex') };
  if (!lists.claude.length) lists.claude.push({ id: MODEL, name: MODEL, runner: 'claude', note: '', runnerName: RUNNERS.claude, model: MODEL, canQuery: true, canPromote: true, promoteNote: '', cli: MODEL });
  let runner = runnerName(conf);
  if (!lists[runner].length) runner = 'claude';
  const list = lists[runner];
  const d = groups[runner]?.defaults || {};
  const pick = (v) => (typeof v === 'string' && list.some((m) => m.id === v) ? v : list[0].id);
  const e = groups[runner]?.effort || {};
  const eff = (v, fallback) => (EFFORTS.includes(v) ? v : fallback);
  return {
    models: list,
    defaults: { query: pick(d.query), promote: pick(d.promote), dream: pick(d.dream ?? d.query) },
    // 3차: 지금 실행기와, 그 실행기가 codex일 때 작업별 추론 강도(사용자의 codex 설정과 따로 준다)
    runner, runnerName: RUNNERS[runner],
    effort: { query: eff(e.query, 'low'), promote: eff(e.promote, 'medium'), dream: eff(e.dream, 'low') },
    hidden: lists[runner === 'codex' ? 'claude' : 'codex'],
  };
}
// 받은 값이 쓸 수 있는 모델인지 본다. 비어 있으면 그 작업의 기본값을 준다
export async function chooseModel(asked, task = 'query') {
  const conf = await models();
  const v = String(asked ?? '').trim();
  if (!v) return conf.defaults[task] || conf.defaults.query;
  if (!okModel(v)) throw new Refused(400, '모델 이름이 맞지 않습니다');
  const hit = [...conf.models, ...conf.hidden].find((m) => m.id === v);
  const runner = hit ? hit.runner : guessRunner(v);
  if (!RUNNERS[runner]) throw new Refused(400, `${hit.name}은 아직 붙이지 않은 실행기(${runner})의 모델입니다`);
  if (runner === 'codex' && task === 'promote' && !CODEX_PROMOTE) throw new Refused(400, `${hit ? hit.name : v}은 GPT 계열(Codex) 모델이라 질의·검색만 합니다`);
  return v;
}
// 그 모델이 어느 실행기의 것인지와 명령에 넘길 이름
export async function modelInfo(id) {
  const v = String(id ?? '').trim();
  const conf = await models();
  const hit = [...conf.models, ...conf.hidden].find((m) => m.id === v);
  if (hit) return { id: v, runner: hit.runner, cli: hit.cli, name: hit.name, effort: conf.effort };
  return { id: v, runner: v ? guessRunner(v) : conf.runner, cli: v, name: v, effort: conf.effort };
}
// codex 명령의 로그인 상태(로그인했는지만 본다. 계정 정보는 읽지 않는다)
let codexAuth = { at: 0, value: null };
export function codexStatus(fresh = false) {
  if (process.env.PJH_ENABLE_AI !== "1") return Promise.resolve({loggedIn:false, missing:false, checkedAt:Date.now()});
  if (!fresh && codexAuth.value && Date.now() - codexAuth.at < 60_000) return Promise.resolve(codexAuth.value);
  return new Promise((resolve) => {
    execFile(CODEX_BIN, ['login', 'status'], { env: cleanEnv(), timeout: 15_000 }, (err, stdout, stderr) => {
      const said = String(stdout || '') + String(stderr || '');
      const value = { loggedIn: !err && /logged in/i.test(said) && !/not logged in/i.test(said), missing: !!(err && err.code === 'ENOENT'), checkedAt: Date.now() };
      codexAuth = { at: Date.now(), value };
      resolve(value);
    });
  });
}
export const CODEX_LOGIN_HINT = '터미널에서 codex login을 한 번 해야 합니다';
export const runsDir = () => path.join(stateDir(), 'runs');

export const LIMITS = { chat: 4 * 60_000, chatWrite: 10 * 60_000, ask: 3 * 60_000, triage: 4 * 60_000, promote: 10 * 60_000, fix: 5 * 60_000, dream: 5 * 60_000, mcpAsk: 3 * 60_000 };
// 추론 강도에 따른 시간 제한. 높음은 1.5배, 매우 높음은 2배, 최대는 3배다(대화의 질의 4분 → 6, 8, 12분. 쓰는 차례 10분 → 15, 20, 30분)
export const limitFor = (kind, effort = '') => Math.round(LIMITS[kind] * (EFFORT_SLOW[effort] || 1));

// 말마다 고를 수 있는 추론 강도(3차의 끝). codex가 알려 주는 값에서 만든다: 목록의 모델(루나, 테라, 솔)이 다 받는 것만 남기고 ultra는 뺀다.
// codex에게서 읽지 못하면 EFFORTS(low, medium, high, xhigh, max)를 쓴다. Claude 실행기는 추론 강도를 받지 않아서 빈 목록이다
let effortMemo = { at: 0, levels: null, from: '' };
export async function effortLevels() {
  const conf = await models();
  if (conf.runner !== 'codex') return { levels: [], from: 'none' };
  if (effortMemo.levels && Date.now() - effortMemo.at < (effortMemo.from === 'codex' ? 30 * 60_000 : 60_000)) return { levels: effortMemo.levels, from: effortMemo.from };
  let levels = null;
  try {
    let bin = CODEX_BIN;
    try { if (path.isAbsolute(CODEX_BIN)) bin = await fs.realpath(CODEX_BIN); } catch { /* 그대로 쓴다 */ }
    const out = await new Promise((resolve, reject) => execFile(bin, ['debug', 'models'], { cwd: os.tmpdir(), env: cleanEnv(), timeout: 15_000, maxBuffer: 64 * 1024 * 1024 }, (err, stdout) => (err ? reject(err) : resolve(stdout))));
    const catalog = JSON.parse(out).models;
    const sets = conf.models.map((m) => catalog.find((c) => c.slug === m.cli)?.supported_reasoning_levels?.map((l) => String(l.effort))).filter(Array.isArray);
    if (sets.length && sets.length === conf.models.length) {
      const common = sets[0].filter((e) => /^[a-z]{2,12}$/.test(e) && !EFFORT_SKIP.includes(e) && sets.every((x) => x.includes(e)));
      if (common.length) levels = [...EFFORTS.filter((e) => common.includes(e)), ...common.filter((e) => !EFFORTS.includes(e))];
    }
  } catch { /* 못 읽으면 아래의 기본 목록 */ }
  effortMemo = { at: Date.now(), levels: levels || EFFORTS, from: levels ? 'codex' : 'fallback' };
  return { levels: effortMemo.levels, from: effortMemo.from };
}
// 말에 붙어 온 추론 강도를 본다. 비었으면 ''(작업별 기본값을 쓴다), 받지 않는 값이면 400
export async function chooseEffort(asked) {
  const v = String(asked ?? '').trim().toLowerCase();
  if (!v) return '';
  const { levels } = await effortLevels();
  const ok = levels.length ? levels : EFFORTS;      // Claude 실행기는 값을 보기만 하고 쓰지 않는다
  if (!ok.includes(v)) throw new Refused(400, `추론 강도(effort)는 ${ok.join(', ')} 가운데 하나입니다. 비우면 작업별 기본값을 씁니다`);
  return v;
}
export const KIND = {
  chat: { name: '대화', agent: '대화 에이전트' },
  chatWrite: { name: '대화(쓰기)', agent: '대화 에이전트' },
  ask: { name: '꺼내기', agent: '꺼내는 에이전트' },
  triage: { name: '후보 추리기', agent: '올리는 에이전트' },
  promote: { name: '올리기', agent: '올리는 에이전트' },
  fix: { name: '올린 뒤 고치기', agent: '올리는 에이전트' },
  dream: { name: '정리(후보 만들기)', agent: '정리 에이전트' },          // 2차. 읽기만 한다
  mcpAsk: { name: '외부 AI의 질의', agent: '질의 에이전트(외부 AI용)' },  // 2차. 읽기만 한다
  decide: { name: '결정 옮겨 적기', agent: '코드' },                      // 2차. 에이전트 없이 코드가 쓴 일의 기록
  card: { name: '지식 카드 만들기', agent: '코드(OpenAI 이미지 모델)' },   // 3차. 이미지 API를 부른 일의 기록
  image: { name: '그림 만들기', agent: '코드(OpenAI 이미지 모델)' },       // 3차. 대화에서 체인이 make_image로 만든 그림
};
export const LOGIN_HINT = '터미널에서 claude auth login을 한 번 해야 합니다';

// 에이전트가 파일 도구를 부를 때마다 scripts/guard.mjs가 먼저 보게 하는 설정(PreToolUse 훅). 프롬프트가 아니라 코드로 막는 곳이다
const shq = (v) => JSON.stringify(String(v));
export const guardSettings = () => JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'Read|Grep|Glob|Write|Edit|MultiEdit|NotebookEdit', hooks: [{ type: 'command', command: `${shq(process.execPath)} ${shq(path.join(APP_DIR, 'scripts', 'guard.mjs'))}` }] }] } });

// 부모 프로세스의 CLAUDE*, ANTHROPIC* 변수를 물려주지 않는다. 터미널에서 새로 연 것과 같은 환경으로 부른다
function cleanEnv() {
  const env = {};
  for (const k of ['HOME', 'USER', 'LOGNAME', 'SHELL', 'TMPDIR', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TZ', 'TERM', 'HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'https_proxy', 'http_proxy', 'no_proxy', 'SSL_CERT_FILE', 'NODE_EXTRA_CA_CERTS']) {
    if (process.env[k]) env[k] = process.env[k];
  }
  env.PATH = [...new Set([path.dirname(process.execPath), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin'])].join(':');
  if (!env.LANG) env.LANG = 'ko_KR.UTF-8';
  env.CLAUDE_CODE_DISABLE_AUTO_MEMORY = '1';
  return env;
}

// 로그인 상태. 로그인했는지와 방식만 본다. 계정 정보는 읽지 않는다
// ---------- 장기 토큰 파일 (3차의 끝. 맥 스튜디오용) ----------
// SSH로 띄운 프로세스는 키체인에 닿지 못해서 `claude auth login`의 로그인을 쓰지 못한다("Not logged in").
// 그래서 환경 변수 PJH_CLAUDE_ENV가 가리키는 파일(기본 ~/.config/pjh-chain/claude-oauth.env)이 있으면
// 그 안의 CLAUDE_CODE_OAUTH_TOKEN=… 줄을 읽어 claude를 부를 때 자식 프로세스의 환경으로만 넘긴다(`claude setup-token`이 내주는 토큰이다).
// 파일이 없으면 지금처럼 그냥 부른다(맥북에서는 키체인으로 된다). 부모의 CLAUDE*, ANTHROPIC* 변수는 여전히 물려주지 않는다.
// 토큰 값은 로그, 응답, 실행 기록 어디에도 남기지 않는다.
const CLAUDE_ENV_DEFAULT = path.join(os.homedir(), '.config/pjh-chain/claude-oauth.env');
const claudeEnvFile = () => (process.env.PJH_CLAUDE_ENV || '').trim() || CLAUDE_ENV_DEFAULT;
const claudeEnvLabel = () => { const f = claudeEnvFile(); return f.startsWith(os.homedir()) ? '~' + f.slice(os.homedir().length) : f; };
let warned = '';
// 돌려주는 것: { token(없으면 빈 문자열), sig(파일이 바뀌었는지 가리는 값. 토큰에서 만든 것이 아니다) }
async function claudeToken() {
  let raw;
  let st;
  try { st = await fs.stat(claudeEnvFile()); raw = await fs.readFile(claudeEnvFile(), 'utf8'); } catch { return { token: '', sig: '' }; }
  let token = '';
  for (const line of raw.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?CLAUDE_CODE_OAUTH_TOKEN\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    let v = m[1].trim();
    if (v.length >= 2 && ((v[0] === '"' && v.endsWith('"')) || (v[0] === "'" && v.endsWith("'")))) v = v.slice(1, -1);
    else v = v.replace(/\s+#.*$/, '');
    token = v.trim();
  }
  if (!token || /\s/.test(token)) return { token: '', sig: '' };
  // 다른 사용자가 읽을 수 있게 열려 있으면 경고만 남긴다(값은 찍지 않는다). 같은 상태로는 한 번만 알린다
  const mode = st.mode & 0o777;
  const key = `${claudeEnvFile()}:${mode}`;
  if ((mode & 0o077) && warned !== key) {
    warned = key;
    console.warn(`[claude 토큰] ${claudeEnvLabel()}의 권한이 ${mode.toString(8)}이라 다른 사용자가 읽을 수 있습니다. chmod 600을 권합니다`);
  }
  return { token, sig: `${st.size}:${Math.round(st.mtimeMs)}` };
}
// claude를 부를 때의 환경. 토큰 파일이 있으면 CLAUDE_CODE_OAUTH_TOKEN을 더한다
async function claudeEnv(extra = {}) {
  const env = { ...cleanEnv(), ...extra };
  const { token } = await claudeToken();
  if (token) env.CLAUDE_CODE_OAUTH_TOKEN = token;
  return env;
}

// 토큰으로 실제로 되는지. `claude auth status`는 토큰이 환경에 있기만 하면 로그인됐다고 답한다(값이 틀려도). 그래서 가장 작은 호출 한 번으로 본다.
// 된 것은 10분, 안 된 것은 20초 동안 기억한다(고친 것이 바로 보이게). 에이전트가 실제로 돈 결과도 여기에 적는다. 파일이 바뀌면 다시 본다
let probe = { at: 0, ok: null, sig: '', busy: null };
function probeToken(sig, force = false) {
  const age = Date.now() - probe.at;
  if (probe.sig === sig && probe.ok !== null && age < (probe.ok ? 10 * 60_000 : 20_000) && !(force && age > 20_000)) return Promise.resolve(probe.ok);
  if (probe.busy) return probe.busy;
  probe.busy = (async () => {
    const env = await claudeEnv();
    const ok = await new Promise((resolve) => {
      const args = ['-p', '--model', 'haiku', '--output-format', 'json', '--max-turns', '1', '--tools', '', '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}',
        '--setting-sources', 'project', '--disable-slash-commands', '--no-session-persistence', '--permission-prompts', 'none', '한 낱말로만 답해라: 됨'];
      execFile(BIN, args, { env, cwd: os.tmpdir(), timeout: 60_000, maxBuffer: 1024 * 1024 }, (err, stdout) => {
        try { const j = JSON.parse(String(stdout).trim().split('\n').pop()); resolve(j.type === 'result' && j.is_error !== true); } catch { resolve(false); }
      });
    });
    probe = { at: Date.now(), ok, sig, busy: null };
    return ok;
  })();
  return probe.busy;
}
const noteToken = async (ok) => { const { token, sig } = await claudeToken(); if (token) probe = { at: Date.now(), ok, sig, busy: probe.busy }; };

let auth = { at: 0, value: null };
// 돌려주는 것: loggedIn, method, missing, checkedAt, 그리고 authBy("token": 토큰 파일로 부른다, "login": 이 맥의 로그인으로 부른다),
// tokenFile(토큰 파일의 자리. 값이 아니다), verified(토큰으로 실제로 되는지 본 결과. 토큰을 쓰지 않으면 null)
export async function authStatus(fresh = false) {
  if (process.env.PJH_ENABLE_AI !== "1") return {loggedIn:false, missing:false, checkedAt:Date.now()};
  if (!fresh && auth.value && Date.now() - auth.at < 20_000) return auth.value;
  const { token, sig } = await claudeToken();
  const env = await claudeEnv();
  const st = await new Promise((resolve) => {
    execFile(BIN, ['auth', 'status'], { env, timeout: 15_000 }, (err, stdout) => {
      let loggedIn = false;
      let method = '';
      try { const j = JSON.parse(stdout); loggedIn = j.loggedIn === true; method = String(j.authMethod || ''); } catch { /* 읽지 못한 답 */ }
      resolve({ loggedIn, method, missing: !!(err && err.code === 'ENOENT') });
    });
  });
  const value = { ...st, checkedAt: Date.now(), authBy: token ? 'token' : 'login', tokenFile: token ? claudeEnvLabel() : '', verified: null };
  if (token && !st.missing) {
    value.verified = await probeToken(sig, fresh);
    value.loggedIn = value.verified;
  }
  auth = { at: Date.now(), value };
  return value;
}
export const tokenHint = () => `토큰 파일(${claudeEnvLabel()})의 토큰으로 claude를 부르지 못했습니다. claude setup-token으로 새 토큰을 받아 그 파일에 CLAUDE_CODE_OAUTH_TOKEN=… 한 줄로 넣으세요`;
const markLoggedOut = () => {
  const prev = auth.value || {};
  auth = { at: Date.now(), value: { loggedIn: false, method: 'none', missing: false, checkedAt: Date.now(), authBy: prev.authBy || 'login', tokenFile: prev.tokenFile || '', verified: prev.authBy === 'token' ? false : null } };
  noteToken(false).catch(() => {});
};

// 줄 세우기
let tail = Promise.resolve();
const line = { running: null, waiting: 0 };
function enqueue(fn) {
  line.waiting += 1;
  const p = tail.then(() => { line.waiting -= 1; return fn(); });
  tail = p.catch(() => {});
  return p;
}
export function current() {
  const r = line.running;
  return { running: r ? { id: r.id, kind: r.kind, name: KIND[r.kind].name, agent: KIND[r.kind].agent, label: r.label, startedAt: r.startedAt } : null, waiting: line.waiting };
}
export function cancel() {
  const r = line.running;
  if (!r) return false;
  r.canceled = true;
  stop(r.child);
  return true;
}
function stop(child) {
  try { child.kill('SIGTERM'); } catch { /* 이미 끝남 */ }
  setTimeout(() => { try { if (child.exitCode === null) child.kill('SIGKILL'); } catch { /* 이미 끝남 */ } }, 3000).unref();
}

const pad = (n, w = 2) => String(n).padStart(w, '0');
function newRunId(kind) {
  const d = new Date();
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}-${kind}-${Math.random().toString(36).slice(2, 6)}`;
}

const TOOL = {
  Read: { tag: '읽기', kind: 'read' },
  Grep: { tag: '찾기', kind: 'find' },
  Glob: { tag: '찾기', kind: 'find' },
  Write: { tag: '쓰기', kind: 'write' },
  Edit: { tag: '고치기', kind: 'edit' },
};

// 앱의 도구(chain). 파일을 옮기고 붙이는 일을 코드가 한다
const CHAIN = {
  place_note: 'PJH md 안의 자리로 옮기기',
  pick_to_inbox: '고른 글을 브레인의 입구에 놓기',
  move_to_raw: '입구의 글을 원본 방으로 옮기기',
  append_log: 'log.md에 한 줄 붙이기',
  fix_line_counts: '주제 목차의 줄 수 맞추기',
  check_brain: '기계 점검',
  search_md: 'PJH md에서 내용 찾기',
  save_note: '본인의 말을 받아 적기',
  make_image: '그림 만들기',
  collect_url: '주소를 수집하기',
  browser_open: '브라우저에서 열기',
  browser_read: '브라우저의 화면 읽기',
  browser_click: '브라우저에서 누르기',
  browser_type: '브라우저의 칸에 입력',
  browser_scroll: '브라우저 화면 움직이기',
  browser_back: '브라우저의 앞 페이지로',
  browser_tabs: '브라우저의 탭 목록',
  browser_switch: '브라우저의 탭 바꾸기',
  browser_close_tab: '브라우저의 탭 닫기',
  inbox_note: 'PJH md 인박스에 조사한 글 두기',
};
// chain 도구의 줄에 붙일 꼬리표. 브라우저 도구는 따로 가른다(여는 것과 읽는 것은 읽기다)
const chainTag = (tool) => (tool === 'search_md' ? { tag: '찾기', kind: 'find' } : /^browser_/.test(tool) ? { tag: '브라우저', kind: ['browser_open', 'browser_read', 'browser_switch', 'browser_tabs'].includes(tool) ? 'read' : 'code' } : { tag: '코드', kind: 'code' });

// 에이전트의 답 끝에 붙은 JSON 블록을 떼어 낸다
export function splitJson(text) {
  const src = String(text ?? '');
  const fences = [...src.matchAll(/```(?:json)?[ \t]*\n([\s\S]*?)\n?```/g)];
  for (let i = fences.length - 1; i >= 0; i -= 1) {
    try {
      const json = JSON.parse(fences[i][1]);
      if (json && typeof json === 'object') return { json, text: (src.slice(0, fences[i].index) + src.slice(fences[i].index + fences[i][0].length)).trim() };
    } catch { /* 다음 후보 */ }
  }
  const starts = [...src.matchAll(/(^|\n)[ \t]*\{/g)].map((m) => m.index + m[0].lastIndexOf('{'));
  for (const at of starts) {
    try {
      const json = JSON.parse(src.slice(at).trim().replace(/```\s*$/, '').trim());
      if (json && typeof json === 'object') return { json, text: src.slice(0, at).trim() };
    } catch { /* 다음 후보 */ }
  }
  // 블록 끝에 군더더기가 붙었거나 닫는 줄이 빠진 답(모델이 가끔 그렇게 낸다): 줄 맨 앞의 { 에서 짝이 맞는 } 까지만 떼어 읽는다
  for (let i = starts.length - 1; i >= 0; i -= 1) {
    const end = matchBrace(src, starts[i]);
    if (end < 0) continue;
    try {
      const json = JSON.parse(src.slice(starts[i], end + 1));
      if (json && typeof json === 'object' && src.slice(end + 1).replace(/[`"'}\]\s]/g, '').length < 12) {
        return { json, text: src.slice(0, starts[i]).replace(/```(?:json)?\s*$/, '').trim() };
      }
    } catch { /* 다음 후보 */ }
  }
  return { json: null, text: src.trim() };
}
// at의 { 와 짝이 맞는 } 의 자리. 따옴표 안의 괄호는 세지 않는다
function matchBrace(src, at) {
  let depth = 0;
  let inStr = false;
  for (let i = at; i < src.length; i += 1) {
    const ch = src[i];
    if (inStr) { if (ch === '\\') i += 1; else if (ch === '"') inStr = false; continue; }
    if (ch === '"') inStr = true;
    else if (ch === '{') depth += 1;
    else if (ch === '}') { depth -= 1; if (depth === 0) return i; }
  }
  return -1;
}

function describe(name, input, cwd) {
  const rel = (p) => {
    if (!p) return '';
    const abs = path.isAbsolute(p) ? p : path.resolve(cwd, p);
    return toLogical(abs) ?? nfc(p);
  };
  if (name === 'Read') return { path: rel(input.file_path), text: '' };
  if (name === 'Write') return { path: rel(input.file_path), text: '', chars: typeof input.content === 'string' ? input.content.length : 0 };
  if (name === 'Edit') return { path: rel(input.file_path), text: '' };
  if (name === 'Grep') return { path: input.path ? rel(input.path) : '', text: `“${String(input.pattern ?? '').slice(0, 60)}”${input.glob ? ' · ' + input.glob : ''}` };
  if (name === 'Glob') return { path: input.path ? rel(input.path) : '', text: String(input.pattern ?? '').slice(0, 80) };
  if (name === 'mcp__chain__search_md') return { path: input.folder ? nfc(String(input.folder)) : 'PJHmd', text: `“${String(input.query ?? '').slice(0, 60)}”` };
  if (name.startsWith('mcp__chain__browser_')) {
    // 브라우저 도구: 무엇을 열고 무엇을 누르는지 한 줄로. 여는 주소는 url에도 싣는다
    const what = name.slice('mcp__chain__'.length);
    const url = what === 'browser_open' ? mask(String(input.url ?? '')).slice(0, 500) : '';
    const text = what === 'browser_open' ? url
      : what === 'browser_click' ? `누르기: ${input.text ? `“${mask(String(input.text)).slice(0, 60)}”` : `${Number(input.n) || '?'}번`}`
        : what === 'browser_type' ? `입력: ${Number(input.n) || '?'}번 칸에 “${mask(String(input.text ?? '')).replace(/\s+/g, ' ').slice(0, 60)}”${input.enter === true ? ' + Enter' : ''}`
          : what === 'browser_scroll' ? `${Number(input.dy) < 0 ? '위로' : '아래로'} 움직이기`
            : what === 'browser_switch' ? `탭 바꾸기: ${String(input.id ?? '').slice(0, 12)}`
              : what === 'browser_close_tab' ? `탭 닫기: ${String(input.id ?? '').slice(0, 12)}`
                : CHAIN[what] || what;
    return { path: '', text, url };
  }
  if (name.startsWith('mcp__chain__')) {
    const what = name.slice('mcp__chain__'.length);
    const p = input.raw_path ? 'PJHbrain/' + String(input.raw_path).replace(/^PJHbrain\//, '') : input.path ? nfc(String(input.path)) : input.inbox_name ? 'PJHbrain/00_inbox/' + input.inbox_name : input.topic ? `PJHbrain/10_knowledge/wiki/${input.topic}/INDEX.md` : '';
    return { path: p, text: CHAIN[what] || what };
  }
  return { path: '', text: '' };
}

// 에이전트 하나를 돌린다. onEvent로 화면에 흘릴 줄을 내보낸다
export function runAgent(opts) {
  if (process.env.PJH_ENABLE_AI !== '1') return Promise.reject(new Error('예시 모드입니다. AI 질의는 PJH_ENABLE_AI=1로 시작한 경우에만 실행합니다.'));
  if (line.running || line.waiting) opts.onEvent?.({ type: 'queued', waiting: line.waiting + (line.running ? 1 : 0) });
  return enqueue(() => execute(opts));
}

// opts
//   write        쓰는 도구를 준다(옛 길: acceptEdits로 작업 폴더 안에서 쓴다)
//   tools        줄 도구를 직접 정한다(없으면 write에 따라 정한다)
//   allowed      미리 허락할 도구와 규칙
//   deny         막을 규칙
//   addDirs      작업 폴더 말고 더 읽게 할 폴더
//   session      { id, resume } 대화를 이어 갈 때. 없으면 세션을 남기지 않는다
//   settings     claude에 넘길 설정(JSON 글). 훅을 건다
//   mcp          앱의 도구 서버 설정(JSON 글). 없으면 MCP를 싣지 않는다
//   env          더 넘길 환경 변수
//   appendSystem 시스템 프롬프트에 덧붙일 말
async function execute(opts) {
  // 모델이 GPT 계열이면 두 번째 실행기(codex 명령)로 돌린다
  const info = await modelInfo(opts.model || (await models()).defaults.query);
  if (info.runner === 'codex') return executeCodex(opts, info);
  return executeClaude({ ...opts, model: info.cli || opts.model });
}
async function executeClaude({ kind, label = '', prompt, cwd, model = '', write = false, tools = null, allowed = null, deny = [], addDirs = [], session = null, settings = '', mcp = '', env = {}, appendSystem = '', permissionMode = '', timeoutMs = LIMITS[kind], onEvent = () => {}, meta = {} }) {
  const id = newRunId(kind);
  const startedAt = Date.now();
  const args = [
    '-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
    '--model', model || MODEL,
    '--tools', (tools || (write ? ['Read', 'Grep', 'Glob', 'Write', 'Edit'] : ['Read', 'Grep', 'Glob'])).join(','),
    '--allowedTools', (allowed || ['Read', 'Grep', 'Glob']).join(','),
    '--strict-mcp-config', '--mcp-config', mcp || '{"mcpServers":{}}',
    '--setting-sources', 'project',
    '--disable-slash-commands',
    '--permission-prompts', 'none',
  ];
  if (session) args.push(session.resume ? '--resume' : '--session-id', session.id);
  else args.push('--no-session-persistence');
  const mode = permissionMode || (write && !allowed ? 'acceptEdits' : '');
  if (mode) args.push('--permission-mode', mode);
  if (deny.length) args.push('--disallowedTools', deny.join(','));
  if (addDirs.length) args.push('--add-dir', ...addDirs);
  if (settings) args.push('--settings', settings);
  if (appendSystem) args.push('--append-system-prompt', appendSystem);

  const rec = {
    id, kind, name: KIND[kind].name, agent: KIND[kind].agent, label, startedAt, endedAt: 0, durationMs: 0,
    ok: false, error: '', authError: false, timedOut: false, canceled: false,
    costUsd: 0, numTurns: 0, model: '', modelAsked: model || MODEL, readChars: 0, wroteChars: 0, answerChars: 0, lines: [], denials: 0, meta,
  };
  const at = () => Date.now() - startedAt;
  const open = new Map();
  let finalText = '';
  let lastAssistantText = '';
  let resultEvent = null;
  let stderr = '';

  onEvent({ type: 'start', runId: id, kind, name: rec.name, agent: rec.agent, limitMs: timeoutMs });
  // 토큰 파일이 있으면 그 토큰을 자식 프로세스의 환경에 넣는다(값은 여기 말고 어디에도 남기지 않는다)
  const childEnv = await claudeEnv(env);

  const outcome = await new Promise((resolve) => {
    let child;
    try {
      child = spawn(BIN, args, { cwd, env: childEnv, stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (err) { resolve({ spawnError: err }); return; }
    const me = { id, kind, label, startedAt, child, canceled: false };
    line.running = me;
    const timer = setTimeout(() => { rec.timedOut = true; stop(child); }, timeoutMs);
    child.on('error', (err) => { clearTimeout(timer); resolve({ spawnError: err, me }); });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (d) => { stderr = (stderr + d).slice(-4000); });
    child.stdin.on('error', () => {});
    child.stdin.end(prompt, 'utf8');

    const rl = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
    rl.on('line', (raw) => {
      if (!raw.trim()) return;
      let j;
      try { j = JSON.parse(raw); } catch { return; }      // 모르는 줄은 넘긴다
      try { handle(j); } catch { /* 한 줄이 이상해도 멈추지 않는다 */ }
    });
    child.on('close', (code) => { clearTimeout(timer); rl.close(); resolve({ code, me }); });
  });

  function handle(j) {
    if (j.type === 'system' && j.subtype === 'init') { rec.model = String(j.model || ''); return; }
    if (j.type === 'stream_event' && j.event) {
      const e = j.event;
      if (e.type === 'message_start') onEvent({ type: 'turn' });
      else if (e.type === 'content_block_delta' && e.delta?.type === 'text_delta' && e.delta.text) onEvent({ type: 'delta', text: e.delta.text });
      return;
    }
    if (j.type === 'assistant' && j.message) {
      if (j.error === 'authentication_failed') rec.authError = true;
      for (const c of j.message.content || []) {
        if (c.type === 'text' && c.text) { lastAssistantText = c.text; onEvent({ type: 'say', text: c.text }); }
        if (c.type === 'tool_use') {
          const t = TOOL[c.name] || (c.name.startsWith('mcp__chain__') ? chainTag(c.name.slice('mcp__chain__'.length)) : { tag: c.name, kind: 'tool' });
          const d = describe(c.name, c.input || {}, cwd);
          const row = { t: at(), kind: t.kind, tag: t.tag, tool: c.name, path: d.path, text: d.text, ok: null, chars: d.chars || 0, ms: 0 };
          rec.lines.push(row);
          open.set(c.id, row);
          onEvent({ type: 'tool', id: c.id, tool: c.name, kind: t.kind, tag: t.tag, path: d.path, text: d.text, chars: row.chars });
        }
      }
      return;
    }
    if (j.type === 'user' && j.message && Array.isArray(j.message.content)) {
      for (const c of j.message.content) {
        if (c.type !== 'tool_result') continue;
        const row = open.get(c.tool_use_id);
        if (!row) continue;
        open.delete(c.tool_use_id);
        row.ok = !c.is_error;
        row.ms = at() - row.t;
        const body = typeof c.content === 'string' ? c.content : Array.isArray(c.content) ? c.content.map((x) => x.text || '').join('') : '';
        if (row.kind === 'read' && row.ok) {
          row.chars = typeof j.tool_use_result?.file?.content === 'string' ? j.tool_use_result.file.content.length : body.length;
          rec.readChars += row.chars;
        }
        if ((row.kind === 'write' || row.kind === 'edit') && row.ok) rec.wroteChars += row.chars;
        if (!row.ok) { row.error = tidyPaths(mask(body)).replace(/\s+/g, ' ').slice(0, 200); rec.denials += 1; }
        onEvent({ type: 'tool_done', id: c.tool_use_id, ok: row.ok, chars: row.chars, ms: row.ms, error: row.error || '' });
      }
      return;
    }
    if (j.type === 'result') { resultEvent = j; if (typeof j.result === 'string') finalText = j.result; }
  }

  if (line.running && line.running.id === id) { rec.canceled = !!line.running.canceled; line.running = null; }

  rec.endedAt = Date.now();
  rec.durationMs = rec.endedAt - startedAt;
  if (!finalText) finalText = lastAssistantText;
  if (resultEvent) {
    rec.costUsd = Number(resultEvent.total_cost_usd) || 0;
    rec.numTurns = Number(resultEvent.num_turns) || 0;
  }
  if (/Failed to authenticate|authentication_failed|Not logged in|Please run \/login|OAuth (token|session)/i.test(finalText + ' ' + stderr) && (!resultEvent || resultEvent.is_error)) rec.authError = true;

  if (outcome.spawnError) rec.error = outcome.spawnError.code === 'ENOENT' ? 'claude 명령을 찾지 못했습니다' : `에이전트를 띄우지 못했습니다 (${outcome.spawnError.code || '알 수 없는 오류'})`;
  else if (rec.canceled) rec.error = '사람이 멈췄습니다';
  else if (rec.timedOut) rec.error = `시간 제한(${Math.round(timeoutMs / 60000)}분)을 넘겨 멈췄습니다`;
  else if (rec.authError) { rec.error = childEnv.CLAUDE_CODE_OAUTH_TOKEN ? tokenHint() : LOGIN_HINT; markLoggedOut(); }
  else if (!resultEvent) rec.error = `에이전트가 답 없이 끝났습니다${stderr.trim() ? ': ' + mask(stderr.trim().split('\n').pop()).slice(0, 200) : ''}`;
  else if (resultEvent.is_error) rec.error = mask(finalText || '에이전트가 오류로 끝났습니다').replace(/\s+/g, ' ').slice(0, 300);
  rec.ok = !rec.error;
  if (rec.ok && childEnv.CLAUDE_CODE_OAUTH_TOKEN) noteToken(true).catch(() => {});      // 토큰으로 실제로 돌았다

  const parts = splitJson(finalText);
  rec.answerChars = parts.text.length;
  rec.preview = tidyPaths(mask(parts.text), { brainAs: '' }).slice(0, 700);
  for (const row of rec.lines) if (row.ok === null) row.ok = false;

  try {
    await fs.mkdir(runsDir(), { recursive: true });
    await fs.writeFile(path.join(runsDir(), id + '.json'), JSON.stringify(rec, null, 1), 'utf8');
  } catch { /* 기록을 못 남겨도 일은 끝낸다 */ }

  const noSession = !resultEvent && /No conversation found|session.*not found/i.test(stderr);
  const sessionTaken = !resultEvent && /already (in use|exists)/i.test(stderr);
  return { runId: id, model: rec.model, modelAsked: rec.modelAsked, noSession, sessionTaken, ok: rec.ok, error: rec.error, authError: rec.authError, text: parts.text, json: parts.json, raw: finalText, durationMs: rec.durationMs, costUsd: rec.costUsd, numTurns: rec.numTurns, readChars: rec.readChars, wroteChars: rec.wroteChars, answerChars: rec.answerChars, lines: rec.lines };
}

// ---------- 두 번째 실행기: codex 명령 (3차, B5) ----------
// claude 쪽의 안전장치(턴마다 도구 바꾸기, 파일 도구 앞의 훅)는 Codex에 그대로 옮겨지지 않는다. Codex는 파일을 셸 명령으로 읽고 쓴다.
// 그래서 운영체제의 샌드박스(codex의 권한 프로필)로 막는다. 프롬프트의 당부가 아니다.
//   읽기: 작업 폴더(브레인)와 시스템의 최소한만. 브레인의 30_private는 뺀다. PJH md, PJH file, 홈의 다른 곳은 읽지 못한다.
//   쓰기: 없다. 쓰는 차례(codexWrite를 준 차례)에만 그 자리들에 쓴다.
//   네트워크: 없다(명령이 밖으로 나가지 못한다). 웹 검색도 끈다.
// 사용자의 codex 설정(config.toml: MCP 서버, 훅, 지침)은 싣지 않는다. 로그인만 쓴다.
export function codexPermissions({ cwd, real, read = [], deny = [], write = [], openPrivate = false }) {
  const fsmap = { ':minimal': 'read' };
  // codex가 샌드박스 안에서 자기 도우미 프로그램을 돌린다(작업 폴더의 AGENTS.md를 읽을 때 등). 그 프로그램이 있는 곳은 읽을 수 있어야 한다.
  // 로그인 정보(~/.codex/auth.json)는 이 폴더 밖에 있어서 읽히지 않는다
  fsmap[path.join(os.homedir(), '.codex', 'packages')] = 'read';
  for (const root of new Set([cwd, real])) {
    fsmap[root] = 'read';
    // 개인 기록 방은 본인과의 대화에서만 연다(openPrivate). 정리, 승격, 외부 AI용 질의에서는 읽지 못한다
    if (!openPrivate) fsmap[path.join(root, '30_private')] = 'none';
  }
  for (const r of read) fsmap[r] = 'read';                   // 더 읽을 수 있는 뿌리(PJH md, PJH file)
  // 쓰는 차례에 쓸 수 있는 자리(작업 폴더에서 본 경로). mode가 read면 그 안에서 쓰지 못하게 다시 막는 자리다
  for (const w of write) for (const root of new Set([cwd, real])) fsmap[path.join(root, ...String(w.rel).split('/'))] = w.mode === 'read' ? 'read' : 'write';
  for (const d of deny) fsmap[d] = 'none';                   // 그 안에서 읽지 못하게 막는 자리(인프라 문서, 비밀값이 보이는 글, 회사 칸)
  const toml = '{' + Object.entries(fsmap).map(([k, v]) => `${JSON.stringify(k)}=${JSON.stringify(v)}`).join(',') + '}';
  return ['-c', 'default_permissions="pjh"', '-c', `permissions.pjh.filesystem=${toml}`];
}
// 앱의 도구(chain)를 Codex에 MCP 서버로 붙인다. 이 서버는 샌드박스 밖에서 돈다(코드가 하는 일이다). 도구를 부를 때 승인을 묻지 않게 한다(물어볼 사람이 없다)
function codexMcp(mcp) {
  if (!mcp) return [];
  const q = (v) => JSON.stringify(String(v));
  const env = '{' + Object.entries(mcp.env || {}).map(([k, v]) => `${k}=${q(v)}`).join(',') + '}';
  // 도구 하나의 시간 제한을 넉넉히 준다(그림 만들기가 한 장에 15초에서 1분쯤 걸린다. codex의 기본은 60초다)
  // required=true: 차례를 시작하기 전에 이 서버가 붙는 것을 기다리게 한다. 없으면 codex가 서버를 뒤에서 늦게 띄워서(mcp_lazy_stdio_startup)
  // 첫 요청에 도구가 빠지는 때가 있다(체인이 "그림 만드는 도구가 없다"고 답했다). 서버가 붙지 못하면 그 차례가 오류로 끝난다
  return ['-c', `mcp_servers.chain={command=${q(mcp.command)},args=[${(mcp.args || []).map(q).join(',')}],env=${env},default_tools_approval_mode="approve",tool_timeout_sec=240,required=true}`];
}
// Codex가 돌린 셸 명령을 화면의 한 줄로 바꾼다(읽기인지 찾기인지, 어느 파일인지)
// 셸 명령을 낱말로 가른다. 따옴표로 싼 경로(빈칸이 든 한글 폴더 이름)를 한 낱말로 본다
function shellWords(c) {
  const out = [];
  let cur = '';
  let quote = '';
  let any = false;
  for (let i = 0; i < c.length; i += 1) {
    const ch = c[i];
    if (quote) {
      if (ch === quote) quote = '';
      else if (ch === '\\' && quote === '"' && i + 1 < c.length) { i += 1; cur += c[i]; }
      else cur += ch;
      continue;
    }
    if (ch === "'" || ch === '"') { quote = ch; any = true; continue; }
    if (ch === '\\' && i + 1 < c.length) { i += 1; cur += c[i]; any = true; continue; }
    if (/[\s;|&]/.test(ch)) { if (cur || any) out.push(cur); cur = ''; any = false; continue; }
    cur += ch;
  }
  if (cur || any) out.push(cur);
  return out;
}
function describeShell(command, cwd) {
  let c = String(command ?? '').trim();
  const wrapped = /^\S*\/(?:zsh|bash|sh) -l?c (['"])([\s\S]*)\1$/.exec(c);
  if (wrapped) c = wrapped[1] === "'" ? wrapped[2].replace(/'\\''/g, "'") : wrapped[2].replace(/\\(["\\$`])/g, '$1');
  const words = shellWords(c);
  const first = (words[0] || '').replace(/^.*\//, '');
  const kind = /^(cat|sed|head|tail|nl|less|awk)$/.test(first) ? 'read' : /^(rg|grep|find|ls|fd|tree|wc)$/.test(first) ? 'find' : 'shell';
  let p = '';
  // 여러 파일을 한 번에 읽은 명령이면 맨 뒤의 것을 보인다(규칙 문서를 먼저 읽고 정작 볼 글을 맨 뒤에 읽는다)
  for (const tok of [...words].reverse()) {
    if (!tok || tok.startsWith('-') || !/[/.]/.test(tok) || tok.length > 400) continue;
    const abs = path.isAbsolute(tok) ? tok : path.resolve(cwd, tok);
    const logical = existsSync(abs) ? toLogical(abs) : null;
    if (logical) { p = logical; break; }
  }
  return { kind, tag: kind === 'read' ? '읽기' : kind === 'find' ? '찾기' : '명령', path: p, text: kind === 'read' ? '' : tidyPaths(mask(c)).replace(/\s+/g, ' ').slice(0, 160) };
}
// 안 된 셸 명령의 까닭 한 줄. 명령의 출력에는 읽은 파일의 내용이 섞여 있어 통째로 내보내지 않는다. 오류로 보이는 마지막 줄만 고르고 실제 경로는 바꾼다
export function shellError(output, exitCode) {
  const lines = String(output ?? '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const hit = [...lines].reverse().find((l) => l.length <= 300 && /(No such file|not permitted|Permission denied|denied|not found|cannot |can't |unable to|error|failed|invalid|unknown|usage:|없|못)/i.test(l) && /^[\w./ -]{0,40}:|error|denied|not permitted/i.test(l));
  const why = hit ? tidyPaths(mask(hit)).replace(/\s+/g, ' ').slice(0, 160) : '';
  return why ? `${why} (종료 코드 ${exitCode ?? '?'})` : `명령이 실패했다(종료 코드 ${exitCode ?? '?'})`;
}

// opts는 claude 쪽과 같다. Codex에만 있는 것: session.thread(이어 갈 대화의 id), codex({ read, deny, write, mcp }: 샌드박스에 줄 읽기와 쓰기의 범위와 붙일 chain 도구)
async function executeCodex({ kind, label = '', prompt, cwd, write = false, session = null, codex = {}, codexWrite = null, images = [], web = false, effort: askedEffort = '', timeoutMs: givenLimit = 0, onEvent = () => {}, meta = {} }, info) {
  const writePaths = Array.isArray(codex.write) && codex.write.length ? codex.write : Array.isArray(codexWrite) ? codexWrite : [];
  // 쓰는 차례인지는 쓸 자리를 받았는지로 안다(대화는 write를 따로 넘기지 않고 쓸 자리만 넘긴다)
  const writing = writePaths.length > 0;
  // 추론 강도는 사용자의 codex 설정과 따로 준다. 말에 붙어 온 것이 먼저고, 없으면 작업별 기본값이다: 읽기만 하는 일은 낮게, 쓰는 일은 보통으로(models.json의 effort)
  const effort = (EFFORTS.includes(askedEffort) || /^[a-z]{2,12}$/.test(askedEffort) ? askedEffort : '') || (kind === 'dream' ? info.effort?.dream : writing ? info.effort?.promote : info.effort?.query);
  // 강도가 높으면 시간 제한도 늘린다(부르는 쪽이 제한을 따로 주지 않았을 때)
  const timeoutMs = givenLimit || limitFor(kind, effort);
  const id = newRunId(kind);
  const startedAt = Date.now();
  const rec = {
    id, kind, name: KIND[kind].name, agent: KIND[kind].agent, label, startedAt, endedAt: 0, durationMs: 0,
    ok: false, error: '', authError: false, timedOut: false, canceled: false,
    costUsd: 0, numTurns: 0, model: info.cli || 'Codex 기본 모델', modelAsked: info.id, runner: 'codex', effort: effort || '', usage: null,
    readChars: 0, wroteChars: 0, answerChars: 0, lines: [], denials: 0, meta: { ...meta, runner: 'codex' },
  };
  const at = () => Date.now() - startedAt;
  onEvent({ type: 'start', runId: id, kind, name: rec.name, agent: rec.agent, limitMs: timeoutMs, runner: 'codex' });
  const finish = async (extra = {}) => {
    rec.endedAt = Date.now();
    rec.durationMs = rec.endedAt - startedAt;
    rec.ok = !rec.error;
    for (const row of rec.lines) if (row.ok === null) row.ok = false;
    try { await fs.mkdir(runsDir(), { recursive: true }); await fs.writeFile(path.join(runsDir(), id + '.json'), JSON.stringify(rec, null, 1), 'utf8'); } catch { /* 기록을 못 남겨도 일은 끝낸다 */ }
    return { runId: id, model: rec.model, modelAsked: rec.modelAsked, runner: 'codex', effort: rec.effort, limitMs: timeoutMs, noSession: false, sessionTaken: false, ok: rec.ok, error: rec.error, authError: rec.authError, text: '', json: null, raw: '', durationMs: rec.durationMs, costUsd: 0, numTurns: rec.numTurns, readChars: rec.readChars, wroteChars: rec.wroteChars, answerChars: rec.answerChars, lines: rec.lines, thread: '', ...extra };
  };
  // 쓰는 차례는 쓸 자리를 코드가 정해 준 때에만 돌린다. 아니면 읽기만 한다
  if (write && !writing) { rec.error = 'GPT 계열(Codex)로는 이 쓰는 차례를 돌리지 않습니다(쓸 자리를 정해 주지 않은 옛 길입니다)'; return finish(); }
  let real = cwd;
  try { real = await fs.realpath(cwd); } catch { /* 그대로 쓴다 */ }
  // codex는 바로가기(~/.local/bin/codex)가 아니라 실제 프로그램의 자리로 부른다. 샌드박스 안에서 자기 자신을 다시 돌리는데, 바로가기의 자리는 읽지 못하게 막혀 있다
  let bin = CODEX_BIN;
  try { if (path.isAbsolute(CODEX_BIN)) bin = await fs.realpath(CODEX_BIN); } catch { /* 그대로 쓴다 */ }
  const resume = session && session.thread ? String(session.thread) : '';
  // 말에 그림으로 붙일 파일. 새 대화에도 이어 가는 대화(exec resume)에도 -i로 붙는다. 값이 여럿일 수 있는 선택지라 뒤에 다른 선택지가 오게 맨 앞에 둔다
  const pics = (Array.isArray(images) ? images : []).filter((x) => x && typeof x.abs === 'string' && path.isAbsolute(x.abs)).slice(0, 8);
  const args = ['exec', ...(resume ? ['resume', resume] : []), ...pics.flatMap((x) => ['-i', x.abs]), '--json', '--skip-git-repo-check', '--ignore-user-config', '--ignore-rules',
    ...CODEX_OFF.flatMap((f) => ['--disable', f]),
    // 웹 검색은 본인과의 대화에서 켰을 때만 연다(live). 정리, 승격, 외부 AI용 질의는 늘 꺼 둔다. 셸 명령의 네트워크는 어느 쪽이든 샌드박스가 막는다
    '-c', `web_search="${web === true ? 'live' : 'disabled'}"`, ...(effort ? ['-c', `model_reasoning_effort="${effort}"`] : []),
    ...codexPermissions({ cwd, real, read: codex.read || [], deny: codex.deny || [], write: writePaths, openPrivate: codex.openPrivate === true }), ...codexMcp(codex.mcp)];
  if (info.cli) args.push('-m', info.cli);
  if (!session) args.push('--ephemeral');
  args.push('-');                                           // 프롬프트는 표준 입력으로 준다

  // 붙인 그림은 읽은 것의 줄로 남긴다
  for (const x of pics) {
    const row = { t: at(), kind: 'read', tag: '그림', tool: 'attach', path: nfc(String(x.path || '')), text: '말에 붙여 보냄', ok: true, chars: 0, ms: 0 };
    rec.lines.push(row);
    onEvent({ type: 'tool', id: `attach:${rec.lines.length}`, tool: 'attach', kind: 'read', tag: '그림', path: row.path, text: row.text, chars: 0 });
    onEvent({ type: 'tool_done', id: `attach:${rec.lines.length}`, ok: true, chars: 0, ms: 0, error: '' });
  }
  const open = new Map();
  // 이 차례에 웹에서 찾은 것과 연 것(주소와 제목만 남긴다. 본문은 남기지 않는다)
  const webStart = new Map();
  const webPages = new Map();
  const webQueries = [];
  const webOpened = [];
  let thread = resume;
  let finalText = '';
  let failed = '';
  let stderr = '';
  const outcome = await new Promise((resolve) => {
    let child;
    try { child = spawn(bin, args, { cwd, env: cleanEnv(), stdio: ['pipe', 'pipe', 'pipe'] }); } catch (err) { resolve({ spawnError: err }); return; }
    const me = { id, kind, label, startedAt, child, canceled: false };
    line.running = me;
    const timer = setTimeout(() => { rec.timedOut = true; stop(child); }, timeoutMs);
    child.on('error', (err) => { clearTimeout(timer); resolve({ spawnError: err, me }); });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (d) => { stderr = (stderr + d).slice(-4000); });
    child.stdin.on('error', () => {});
    child.stdin.end(prompt, 'utf8');
    const rl = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
    rl.on('line', (raw) => {
      if (!raw.trim()) return;
      // 문제를 찾을 때만 켠다: codex가 낸 줄을 그대로 실행 기록의 폴더에 남긴다(PJH_CODEX_RAW=1). 읽은 글이 그대로 들어가므로 평소에는 끈다
      if (process.env.PJH_CODEX_RAW === '1') fs.mkdir(path.join(runsDir(), id), { recursive: true }).then(() => fs.appendFile(path.join(runsDir(), id, 'codex.jsonl'), raw + '\n', 'utf8')).catch(() => {});
      let j;
      try { j = JSON.parse(raw); } catch { return; }
      try { handle(j); } catch (err) { console.error('[codex 줄]', String(err?.message || err).slice(0, 200)); }     // 한 줄이 이상해도 멈추지 않는다
    });
    child.on('close', (code) => { clearTimeout(timer); rl.close(); resolve({ code, me }); });
  });

  function handle(j) {
    if (j.type === 'thread.started') { thread = String(j.thread_id || thread); return; }
    if (j.type === 'turn.completed') {
      rec.numTurns += 1;
      const u = j.usage || {};
      rec.usage = { input_tokens: Number(u.input_tokens) || 0, cached_input_tokens: Number(u.cached_input_tokens) || 0, output_tokens: Number(u.output_tokens) || 0 };
      return;
    }
    if (j.type === 'turn.failed' || j.type === 'error') { failed = String(j.error?.message || j.message || failed || '실패했습니다'); return; }
    const it = j.item;
    if (!it || (j.type !== 'item.started' && j.type !== 'item.completed')) return;
    if (it.type === 'agent_message' && j.type === 'item.completed' && typeof it.text === 'string') {
      finalText = it.text;                                  // 마지막 말이 답이다. 앞의 말은 하는 일을 알리는 말이다
      onEvent({ type: 'turn' });
      onEvent({ type: 'delta', text: it.text });
      onEvent({ type: 'say', text: it.text });
      return;
    }
    if (it.type === 'command_execution') {
      if (j.type === 'item.started' || !open.has(it.id)) {
        const d = describeShell(it.command, cwd);
        const row = { t: at(), kind: d.kind, tag: d.tag, tool: 'shell', path: d.path, text: d.text, ok: null, chars: 0, ms: 0 };
        rec.lines.push(row);
        open.set(it.id, row);
        onEvent({ type: 'tool', id: it.id, tool: 'shell', kind: d.kind, tag: d.tag, path: d.path, text: d.text, chars: 0 });
      }
      if (j.type === 'item.completed') {
        const row = open.get(it.id);
        open.delete(it.id);
        const outText = typeof it.aggregated_output === 'string' ? it.aggregated_output : '';
        // 찾는 명령(grep 등)이 아무것도 찾지 못해 1로 끝난 것은 실패가 아니다
        row.ok = it.exit_code === 0 || (row.kind === 'find' && it.exit_code === 1 && !outText.trim());
        row.ms = at() - row.t;
        row.chars = outText.length;
        if (row.ok && (row.kind === 'read' || row.kind === 'find')) rec.readChars += row.chars;
        // 안 된 명령은 까닭 한 줄만 남긴다. 출력에는 읽은 글이 섞여 있어 통째로 내보내지 않는다
        if (!row.ok) { row.error = shellError(outText, it.exit_code); rec.denials += 1; }
        onEvent({ type: 'tool_done', id: it.id, ok: row.ok, chars: row.chars, ms: row.ms, error: row.error || '' });
      }
      return;
    }
    // 앱의 도구(chain)를 부른 줄. claude 쪽과 같은 꼴로 내보낸다
    if (it.type === 'mcp_tool_call') {
      const name = `mcp__${it.server}__${it.tool}`;
      if (j.type === 'item.started' || !open.has(it.id)) {
        const t = it.server === 'chain' ? chainTag(String(it.tool || '')) : { tag: '코드', kind: 'code' };
        const d = describe(name, it.arguments || {}, cwd);
        const row = { t: at(), kind: t.kind, tag: t.tag, tool: name, path: d.path, text: d.text, ...(d.url ? { url: d.url } : {}), ok: null, chars: 0, ms: 0 };
        rec.lines.push(row);
        open.set(it.id, row);
        onEvent({ type: 'tool', id: it.id, tool: name, kind: t.kind, tag: t.tag, path: d.path, text: d.text, ...(d.url ? { url: d.url } : {}), chars: 0 });
      }
      if (j.type === 'item.completed') {
        const row = open.get(it.id);
        open.delete(it.id);
        const body = Array.isArray(it.result?.content) ? it.result.content.map((x) => x.text || '').join('') : '';
        row.ok = it.status !== 'failed' && !it.error && it.result?.is_error !== true && it.result?.isError !== true;
        row.ms = at() - row.t;
        row.chars = body.length;
        if (!row.ok) { row.error = tidyPaths(mask(String(it.error?.message || body))).replace(/\s+/g, ' ').slice(0, 200); rec.denials += 1; }
        onEvent({ type: 'tool_done', id: it.id, ok: row.ok, chars: row.chars, ms: row.ms, error: row.error || '' });
      }
      return;
    }
    // 웹을 찾거나 연 줄. 시작할 때는 무엇을 찾는지 아직 모른다(query가 비어 온다). 끝났을 때 한 줄로 내보낸다
    if (it.type === 'web_search') {
      if (j.type === 'item.started') { webStart.set(it.id, at()); return; }
      const act = it.action && typeof it.action === 'object' ? it.action : {};
      const opened = act.type === 'open_page' || act.type === 'open';
      const url = opened ? mask(String(act.url || it.query || '')).slice(0, 500) : '';
      const query = opened ? '' : mask(String(act.query || it.query || '')).replace(/\s+/g, ' ').slice(0, 200);
      const results = (Array.isArray(it.results) ? it.results : []).filter((r) => r && typeof r.url === 'string' && /^https?:\/\//.test(r.url));
      for (const r of results) {
        const key = r.url.slice(0, 500);
        const had = webPages.get(key);
        webPages.set(key, { url: key, title: mask(String(r.title || had?.title || '')).replace(/\s+/g, ' ').slice(0, 160), domain: String(r.domain || had?.domain || '').slice(0, 80), opened: opened || !!had?.opened });
      }
      if (opened && url && !webPages.has(url)) webPages.set(url, { url, title: '', domain: '', opened: true });
      if (!opened && !query) return;                      // 무엇을 했는지 알 수 없는 줄(페이지 안에서 찾기 등)은 넘긴다
      const began = webStart.get(it.id) ?? at();
      const row = { t: began, kind: opened ? 'read' : 'find', tag: opened ? '웹 열기' : '웹 검색', tool: 'web_search', path: '', text: opened ? url : query, url, ok: true, chars: 0, ms: at() - began, results: results.length };
      rec.lines.push(row);
      if (opened) webOpened.push(url); else webQueries.push(query);
      onEvent({ type: 'tool', id: it.id, tool: 'web_search', kind: row.kind, tag: row.tag, path: '', text: row.text, url, chars: 0 });
      onEvent({ type: 'tool_done', id: it.id, ok: true, chars: 0, ms: row.ms, error: '' });
      return;
    }
    if (it.type === 'file_change' && j.type === 'item.completed') {
      for (const c of Array.isArray(it.changes) ? it.changes : []) {
        const abs = path.isAbsolute(String(c.path || '')) ? String(c.path) : path.resolve(cwd, String(c.path || ''));
        const fresh = c.kind === 'add';
        const row = { t: at(), kind: fresh ? 'write' : 'edit', tag: fresh ? '쓰기' : '고치기', tool: 'apply_patch', path: toLogical(abs) ?? nfc(String(c.path || '')), text: '', ok: it.status !== 'failed', chars: 0, ms: 0 };
        rec.lines.push(row);
        onEvent({ type: 'tool', id: `${it.id}:${rec.lines.length}`, tool: 'apply_patch', kind: row.kind, tag: row.tag, path: row.path, text: '', chars: 0 });
        onEvent({ type: 'tool_done', id: `${it.id}:${rec.lines.length}`, ok: row.ok, chars: 0, ms: 0, error: row.ok ? '' : '쓰지 못했다' });
      }
    }
  }

  if (line.running && line.running.id === id) { rec.canceled = !!line.running.canceled; line.running = null; }
  const said = `${failed} ${stderr}`;
  if (/not logged in|login required|please (run|log ?in)|401 Unauthorized|token (is |has )?expired|refresh token/i.test(said) && !finalText) rec.authError = true;
  if (outcome.spawnError) rec.error = outcome.spawnError.code === 'ENOENT' ? 'codex 명령을 찾지 못했습니다' : `Codex를 띄우지 못했습니다 (${outcome.spawnError.code || '알 수 없는 오류'})`;
  else if (rec.canceled) rec.error = '사람이 멈췄습니다';
  else if (rec.timedOut) rec.error = `시간 제한(${Math.round(timeoutMs / 60000)}분)을 넘겨 멈췄습니다`;
  else if (rec.authError) rec.error = CODEX_LOGIN_HINT;
  else if (failed) rec.error = mask(failed).replace(/\s+/g, ' ').slice(0, 300);
  else if (!finalText) rec.error = `Codex가 답 없이 끝났습니다${stderr.trim() ? ': ' + mask(stderr.trim().split('\n').pop()).replace(/\s+/g, ' ').slice(0, 400) : ''}`;
  const parts = splitJson(finalText);
  rec.answerChars = parts.text.length;
  rec.preview = tidyPaths(mask(parts.text), { brainAs: '' }).slice(0, 700);
  rec.thread = thread;
  const webDone = { on: web === true, queries: webQueries.slice(0, 30), opened: webOpened.slice(0, 30), pages: [...webPages.values()].slice(0, 80) };
  if (web === true) rec.web = { on: true, queries: webDone.queries, opened: webDone.opened, pages: webDone.pages.length };
  return finish({ text: parts.text, json: parts.json, raw: finalText, thread, web: webDone });
}

// 에이전트 없이 코드가 브레인에 쓴 일도 실행 기록으로 남긴다(되돌리기와 에이전트 모니터링이 같은 길을 타게)
export async function saveCodeRun({ kind, label = '', ok = true, error = '', startedAt = Date.now(), meta = {}, lines = [], preview = '' }) {
  const id = newRunId(kind);
  const now = Date.now();
  const rec = {
    id, kind, name: KIND[kind].name, agent: KIND[kind].agent, label, startedAt, endedAt: now, durationMs: now - startedAt,
    ok, error, authError: false, timedOut: false, canceled: false,
    costUsd: 0, numTurns: 0, model: '', modelAsked: '', readChars: 0, wroteChars: 0, answerChars: 0, lines, denials: 0, meta, preview: mask(preview).slice(0, 700),
  };
  await fs.mkdir(runsDir(), { recursive: true });
  await fs.writeFile(path.join(runsDir(), id + '.json'), JSON.stringify(rec, null, 1), 'utf8');
  return id;
}

// 끝난 기록에 덧붙인다(쓰기가 든 실행의 바뀐 파일, 점검 결과, 되돌린 일)
export async function patchRun(id, patch) {
  const file = path.join(runsDir(), id + '.json');
  try {
    const rec = JSON.parse(await fs.readFile(file, 'utf8'));
    Object.assign(rec, patch);
    await fs.writeFile(file, JSON.stringify(rec, null, 1), 'utf8');
    return rec;
  } catch { return null; }
}

// 돈 기록
export async function listRuns(limit = 200) {
  let names = [];
  try { names = (await fs.readdir(runsDir())).filter((n) => n.endsWith('.json')).sort().reverse().slice(0, limit); } catch { return []; }
  const out = [];
  for (const n of names) {
    try {
      const r = JSON.parse(await fs.readFile(path.join(runsDir(), n), 'utf8'));
      out.push({
        id: r.id, kind: r.kind, name: r.name, agent: r.agent, label: r.label, startedAt: r.startedAt, durationMs: r.durationMs, costUsd: r.costUsd, ok: r.ok, error: r.error,
        numTurns: r.numTurns, readChars: r.readChars, wroteChars: r.wroteChars, answerChars: r.answerChars, lineCount: (r.lines || []).length,
        mode: r.meta?.mode || '', chatId: r.meta?.chatId || '', model: r.model || '', modelAsked: r.modelAsked || '', runner: r.runner || 'claude', effort: r.effort || '',
        candidateId: r.meta?.candidateId || '', dreamId: r.meta?.dreamId || '', by: r.meta?.by || '',
        wrote: r.write ? { created: r.write.created.length, edited: r.write.edited.length, checkOk: !!r.write.check?.ok, reverted: !!r.write.reverted } : null,
      });
    } catch { /* 깨진 기록은 넘긴다 */ }
  }
  return out;
}
export async function getRun(id) {
  if (!/^[0-9]{8}-[0-9]{6}-[A-Za-z]+-[a-z0-9]{1,6}$/.test(String(id))) return null;
  try { return JSON.parse(await fs.readFile(path.join(runsDir(), id + '.json'), 'utf8')); } catch { return null; }
}
