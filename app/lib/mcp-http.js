// 외부 AI용 MCP 서버를 HTTP로 내주는 곳(Streamable HTTP). ChatGPT의 "사용자 지정 MCP 서버"처럼 표준 입출력으로 붙지 못하는 쪽을 위한 길이다.
// 주소 하나를 건다. 붙이는 법은 app/MCP.md에 있다.
//   POST   /mcp   JSON-RPC 한 건을 받아 JSON 한 건으로 답한다. 알림과 응답에는 202
//   GET    /mcp   405 (서버가 먼저 보내는 스트림은 없다)
//   DELETE /mcp   세션을 끝낸다(Mcp-Session-Id)
//
// 도구를 다시 짜지 않는다. mcp-server.mjs를 자식 프로세스로 띄워 JSON-RPC를 그대로 이어 준다(HTTP 요청 ↔ 표준 입출력의 한 줄).
// 그래서 도구 셋(ask_brain, read_doc, show_chain), 내주지 않는 자리의 규칙, 내준 기록(mcp.jsonl과 활동 피드)이 표준 입출력으로 붙었을 때와 같다.
// 쓰는 도구는 없다. 이 파일은 도구를 더하지도 빼지도 않는다.
//
// MCP에는 세대가 둘 있다. 둘 다 받는다(본문으로 가린다).
//  - initialize로 여는 세대(2025-03-26 ~ 2025-11-25): initialize에 세션(Mcp-Session-Id)을 주고 세션마다 자식 하나를 둔다.
//    자식은 안 쓰면 내린다. 세션은 남겨 두고, 다시 오면 자식을 새로 띄운다(도구에는 세션마다 다른 상태가 없다).
//    세션 없이 온 요청과 서버가 다시 뜨기 전의 세션으로 온 요청도 받아 준다. 붙은 쪽이 다시 initialize하지 않아도 끊기지 않는다.
//  - 요청마다 버전을 싣는 세대(2026-07-28): 세션이 없다. server/discover에 답하고, 결과에 resultType, ttlMs, cacheScope를 채운다.
//    붙은 쪽의 이름(_meta의 clientInfo)마다 자식 하나를 두어 내준 기록에 누가 물었는지가 남게 한다.
// 명세보다 너그러운 곳: 새 세대의 머리줄(MCP-Protocol-Version, Mcp-Method, Mcp-Name)이 빠진 요청은 받는다(중계가 떼어 낼 수 있다).
//   본문과 다른 머리줄만 거절한다. 묶음(batch)은 받지 않는다. 답은 늘 JSON 한 건이다(SSE로 흘리지 않는다).
//
// 지키는 것
//  - 이 파일은 서버를 바깥에 열지 않는다. 듣는 주소는 server.js가 정한다(기본 127.0.0.1).
//  - Origin 머리줄이 있으면 이 서버의 화면에서 온 것만 받는다(다른 사이트가 브라우저로 이 주소를 부르지 못하게). 아니면 403.
//  - 인증은 없다. 이 컴퓨터 안에서 붙는 쪽(터널 클라이언트, Claude Code, Codex)을 믿는다. PJH_TOKEN을 쓰는 서버에서는 server.js가 먼저 막는다.
// 근거로 삼은 문서(2026-12-01에 확인)
//   https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http
//   https://modelcontextprotocol.io/specification/2026-07-28/basic/versioning
//   https://modelcontextprotocol.io/specification/2025-11-25/basic/transports
//   https://developers.openai.com/api/docs/guides/custom-mcp-server
//   https://developers.openai.com/api/docs/guides/secure-mcp-tunnels
import express from 'express';
import crypto from 'node:crypto';
import path from 'node:path';
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import { APP_DIR, info } from './stores.js';

const SERVER = path.join(APP_DIR, 'mcp-server.mjs');
const MODERN = ['2026-07-28'];                                             // 요청마다 버전을 싣는 세대
const LEGACY = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];   // initialize로 여는 세대. 앞의 것이 기본이다
const K = {
  version: 'io.modelcontextprotocol/protocolVersion', client: 'io.modelcontextprotocol/clientInfo',
  caps: 'io.modelcontextprotocol/clientCapabilities', server: 'io.modelcontextprotocol/serverInfo',
};
// 새 세대에서 ttlMs와 cacheScope가 꼭 있어야 하는 결과
const CACHEABLE = new Set(['server/discover', 'tools/list', 'prompts/list', 'resources/list', 'resources/templates/list', 'resources/read']);
// Mcp-Name 머리줄이 본문의 어느 값을 비추는지
const NAMED = { 'tools/call': 'name', 'prompts/get': 'name', 'resources/read': 'uri' };
const TTL_MS = 5 * 60_000;             // 도구 목록은 코드가 바뀔 때만 바뀐다
const MAX_SESSIONS = 300;              // 기억해 두는 세션. 넘으면 오래된 것부터 잊는다
const MAX_WAITING = 8;                 // 자식 하나에 줄 세우는 요청. 자식은 한 번에 하나씩 한다
const KILL_AFTER = 4 * 60_000;         // 내리기로 한 자식이 하던 질의를 마칠 때까지 기다리는 시간
const ROOM_WAIT = 20_000;              // 자식이 상한만큼 떠서 다 일하고 있을 때 자리가 나기를 기다리는 시간
const ANON = ' anon';                  // 세션 없이 온 요청이 같이 쓰는 자리(붙은 쪽이 줄 수 없는 이름이다. 세션 id에는 빈칸이 못 온다)
const SID = /^[\x21-\x7e]{1,128}$/;
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);

class Busy extends Error {}
const isModern = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && v >= MODERN[0];
const span = (ms) => (ms >= 60_000 ? `${Math.round(ms / 60_000)}분` : `${Math.round(ms / 1000)}초`);
const clientOf = (c) => (c && typeof c === 'object' && typeof c.name === 'string' && c.name.trim()
  ? { name: c.name.trim().slice(0, 60), version: typeof c.version === 'string' ? c.version.trim().slice(0, 30) : '' } : null);
// 누가 어느 방식으로 붙었는지 서버의 로그에 한 줄 남긴다(도구를 부르기 전에는 내준 기록에 아무것도 남지 않아서)
// eslint-disable-next-line no-control-regex
const note = (client, how) => console.log(`[MCP HTTP] 붙음: ${client ? `${client.name} ${client.version}`.replace(/[\x00-\x1f\x7f]+/g, ' ').trim() : '이름을 알리지 않은 쪽'} · ${how}`);
// "=?base64?…?=" 꼴로 온 머리줄 값을 푼다(ASCII가 아닌 이름은 이렇게 온다)
const unwrap = (v) => { const m = /^=\?base64\?(.*)\?=$/.exec(String(v).trim()); return m ? Buffer.from(m[1], 'base64').toString('utf8') : String(v).trim(); };

function send(res, status, body) {
  if (res.headersSent || res.destroyed) return;          // 붙은 쪽이 먼저 끊었으면 버린다
  if (body === undefined) res.status(status).end(); else res.status(status).json(body);
}
const fail = (res, status, code, message, id = null, data = undefined) => send(res, status, { jsonrpc: '2.0', id, error: { code, message, ...(data ? { data } : {}) } });

// Origin이 있으면 이 서버의 화면(같은 주소, 이 컴퓨터의 이름)에서 온 것만 받는다. MCP 클라이언트는 Origin을 보내지 않는다
function originOk(req) {
  const origin = req.headers.origin;
  if (origin === undefined) return true;
  try { const u = new URL(String(origin)); return LOOPBACK.has(u.hostname) && u.host === String(req.headers.host || '').toLowerCase(); } catch { return false; }
}

// 서버에 붙인다. 고를 것: route(주소), idleMs(자식을 안 쓰면 내릴 때까지), maxChildren(함께 떠 있는 자식의 수), callMs(답을 기다리는 가장 긴 시간)
export function mountMcpHttp(app, { route = '/mcp', idleMs = 10 * 60_000, maxChildren = 6, callMs = 5 * 60_000 } = {}) {
  const sessions = new Map();          // id → { id, client, version, child, opening }
  const ended = new Set();             // 붙은 쪽이 끝낸 세션. 그 id로 다시 오면 404
  const live = new Set();              // 떠 있는 자식
  const waiters = new Set();           // 자식의 자리가 나기를 기다리는 쪽
  const wake = () => { for (const w of [...waiters]) w(); waiters.clear(); };

  function open(id, client, version) {
    if (sessions.size >= MAX_SESSIONS) for (const [k, s] of sessions) { if (!s.child && !s.opening) sessions.delete(k); if (sessions.size < MAX_SESSIONS) break; }
    const s = { id, client, version, child: null, opening: null };
    sessions.set(id, s);
    return s;
  }

  // 자식을 내린다. 입력을 닫으면 하던 일을 마치고 스스로 끝난다(mcp-server.mjs가 그렇게 한다)
  function retire(child) {
    if (child.retired) return;
    child.retired = true;
    clearTimeout(child.timer);
    live.delete(child);
    if (child.session.child === child) child.session.child = null;
    try { child.proc.stdin.end(); } catch { /* 이미 끝남 */ }
    const t = setTimeout(() => { try { child.proc.kill('SIGTERM'); } catch { /* 이미 끝남 */ } }, KILL_AFTER);
    t.unref();
    child.proc.once('exit', () => clearTimeout(t));
    wake();
  }

  // 자식에게 묻고 답을 기다린다. id는 우리 것으로 바꿔 보낸다(붙은 쪽들이 같은 id를 쓸 수 있다)
  function ask(child, msg) {
    return new Promise((resolve, reject) => {
      if (child.dead || child.retired) { reject(new Error('MCP 서버 프로세스가 끝났다')); return; }
      const id = `h${child.seq += 1}`;
      clearTimeout(child.timer);
      const late = setTimeout(() => { if (child.waiting.delete(id)) { rest(child); reject(new Error(`${span(callMs)} 안에 답이 오지 않았다`)); } }, callMs);
      late.unref();
      child.waiting.set(id, { resolve, reject, id: msg.id, late });
      child.proc.stdin.write(JSON.stringify({ ...msg, id }) + '\n');
    });
  }
  const tell = (child, msg) => { if (!child.dead && !child.retired) child.proc.stdin.write(JSON.stringify(msg) + '\n'); };
  // 할 일이 없어진 자식. 안 쓰면 내릴 시계를 걸고, 자리를 기다리는 쪽을 깨운다
  function rest(child) {
    if (child.waiting.size || child.dead || child.retired) return;
    child.used = Date.now();
    child.timer = setTimeout(() => retire(child), idleMs);
    child.timer.unref();
    wake();
  }

  // 자식의 자리를 얻어 띄운다. 상한만큼 떠 있으면 가장 오래 쉰 자식을 내리고, 다 일하고 있으면 자리가 날 때까지 기다린다
  async function claim(session, init) {
    const until = Date.now() + ROOM_WAIT;
    for (;;) {
      if (live.size >= maxChildren) {
        const idle = [...live].filter((c) => c.hello && !c.waiting.size).sort((a, b) => a.used - b.used)[0];
        if (idle) retire(idle);
      }
      if (live.size < maxChildren) return start(session, init);       // 자리를 보고 바로 띄운다(사이에 다른 요청이 끼지 않는다)
      if (Date.now() >= until) throw new Busy('지금 처리 중인 요청이 많다. 조금 뒤에 다시 보낸다');
      await new Promise((r) => { waiters.add(r); setTimeout(r, 500).unref(); });
    }
  }

  // 자식을 띄우고 첫 줄로 initialize를 보낸다. 붙은 쪽의 이름이 여기서 자식에게 간다(내준 기록의 "누가")
  function start(session, init) {
    const env = { ...process.env };
    if (info().root) env.PJH_POS = info().root;          // 서버가 푼 절대 경로를 넘긴다. 상대 경로는 자식의 자리에서 달리 풀릴 수 있다
    const proc = spawn(process.execPath, [SERVER], { cwd: APP_DIR, env, stdio: ['pipe', 'pipe', 'pipe'] });
    const child = { proc, session, waiting: new Map(), seq: 0, hello: null, dead: false, retired: false, timer: null, used: Date.now(), ready: null };
    live.add(child);
    session.child = child;
    const gone = (why) => {
      if (child.dead) return;
      child.dead = true;
      clearTimeout(child.timer);
      live.delete(child);
      if (session.child === child) session.child = null;
      for (const w of child.waiting.values()) { clearTimeout(w.late); w.reject(new Error(why)); }
      child.waiting.clear();
      wake();
    };
    proc.on('error', (err) => gone(`MCP 서버 프로세스를 띄우지 못했다: ${err.message}`));
    proc.on('exit', (code, signal) => gone(`MCP 서버 프로세스가 끝났다(${signal || code})`));
    proc.stdin.on('error', () => { /* 자식이 먼저 끝났다. exit에서 정리한다 */ });
    readline.createInterface({ input: proc.stdout, crlfDelay: Infinity }).on('line', (raw) => {
      let m;
      try { m = JSON.parse(raw); } catch { return; }
      const w = m && child.waiting.get(m.id);
      if (!w) return;
      child.waiting.delete(m.id);
      clearTimeout(w.late);
      rest(child);
      w.resolve({ ...m, id: w.id });
    });
    readline.createInterface({ input: proc.stderr, crlfDelay: Infinity }).on('line', (l) => { if (l.trim()) console.error('[MCP HTTP] mcp-server:', l.slice(0, 400)); });
    child.ready = ask(child, init).then((r) => {
      if (r.error || !r.result) throw new Error(r.error?.message || 'MCP 서버가 initialize에 답하지 않았다');
      child.hello = r.result;
      return child;
    });
    child.ready.catch(() => { if (!child.dead) retire(child); });
    return child;
  }

  // 세션의 자식을 준다. 없으면 띄운다(기억해 둔 이름으로 initialize를 대신 보낸다)
  async function ensure(session) {
    sessions.delete(session.id);
    sessions.set(session.id, session);                   // 방금 쓴 것을 맨 뒤로
    let child = session.child;
    if (!child || child.dead || child.retired) {
      // 같은 세션에 요청이 동시에 와도 자식은 하나만 띄운다
      session.opening ||= claim(session, { jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: LEGACY.includes(session.version) ? session.version : LEGACY[0], capabilities: {}, ...(session.client ? { clientInfo: session.client } : {}) } })
        .then((c) => { c.ready.then(() => tell(c, { jsonrpc: '2.0', method: 'notifications/initialized' })).catch(() => {}); return c; })
        .finally(() => { session.opening = null; });
      child = await session.opening;
    }
    await child.ready;
    if (child.waiting.size >= MAX_WAITING) throw new Busy('이 세션에 기다리는 요청이 많다. 조금 뒤에 다시 보낸다');
    return child;
  }

  // ---------- initialize로 여는 세대 ----------
  async function legacy(req, res, msg, hasId) {
    const sid = String(req.headers['mcp-session-id'] || '').trim();
    if (msg.method === 'initialize' && hasId) {
      const p = msg.params && typeof msg.params === 'object' ? msg.params : {};
      const version = LEGACY.includes(p.protocolVersion) ? p.protocolVersion : LEGACY[0];     // 모르는 버전을 청하면 우리가 아는 가장 새 것으로 답한다
      const session = open(crypto.randomUUID(), clientOf(p.clientInfo), version);
      const child = await (await claim(session, { ...msg, params: { ...p, protocolVersion: version } })).ready;
      res.set('Mcp-Session-Id', session.id);
      send(res, 200, { jsonrpc: '2.0', id: msg.id, result: child.hello });
      note(session.client, `initialize ${version}`);
      return;
    }
    let session;
    if (sid) {
      if (!SID.test(sid)) { fail(res, 400, -32000, 'Bad Request: Mcp-Session-Id가 맞지 않는다', hasId ? msg.id : null); return; }
      if (ended.has(sid)) { fail(res, 404, -32001, 'Session not found: 끝낸 세션이다. initialize부터 다시 한다', hasId ? msg.id : null); return; }
      session = sessions.get(sid);
      if (!session) { session = open(sid, null, ''); note(null, '모르는 세션으로 옴(서버가 다시 뜨기 전의 세션으로 보고 받는다)'); }
      res.set('Mcp-Session-Id', sid);
    } else {
      session = sessions.get(ANON);
      if (!session) { session = open(ANON, null, ''); note(null, '세션 없이 옴'); }
    }
    if (!hasId) {                                               // 알림. 자식이 떠 있으면 넘기고(자식은 알림에 답하지 않는다) 받았다고만 한다
      if (session.child) tell(session.child, msg);
      send(res, 202);
      return;
    }
    send(res, 200, await ask(await ensure(session), msg));
  }

  // ---------- 요청마다 버전을 싣는 세대 ----------
  async function modern(req, res, msg, hasId, meta) {
    const id = hasId ? msg.id : null;
    const claimed = meta[K.version];
    const header = String(req.headers['mcp-protocol-version'] || '').trim();
    if (header && header !== claimed) { fail(res, 400, -32020, `Header mismatch: MCP-Protocol-Version 머리줄(${header})이 본문의 버전(${claimed})과 다르다`, id); return; }
    if (!MODERN.includes(claimed)) { fail(res, 400, -32022, 'Unsupported protocol version', id, { supported: [...MODERN, ...LEGACY], requested: claimed }); return; }
    const hm = req.headers['mcp-method'];
    if (hm !== undefined && String(hm).trim() !== msg.method) { fail(res, 400, -32020, `Header mismatch: Mcp-Method 머리줄(${String(hm).trim()})이 본문의 method(${msg.method})와 다르다`, id); return; }
    const hn = req.headers['mcp-name'];
    if (hn !== undefined && NAMED[msg.method] && unwrap(hn) !== String(msg.params[NAMED[msg.method]] ?? '')) { fail(res, 400, -32020, 'Header mismatch: Mcp-Name 머리줄이 본문의 값과 다르다', id); return; }
    const caps = meta[K.caps];
    if (!caps || typeof caps !== 'object' || Array.isArray(caps)) { fail(res, 400, -32602, `Invalid params: _meta에 ${K.caps}가 없다`, id); return; }
    if (!hasId) { send(res, 202); return; }                     // 이 세대에는 HTTP로 오는 알림이 없다. 받았다고만 한다
    if (msg.method === 'initialize') { fail(res, 404, -32601, 'Method not found: initialize는 2025-11-25까지의 방식이다. 이 버전에서는 요청마다 _meta에 버전을 싣는다', id); return; }
    const who = clientOf(meta[K.client]);
    const key = ` m:${who ? `${who.name}\n${who.version}` : ''}`;
    let session = sessions.get(key);
    if (!session) { session = open(key, who, ''); note(who, `요청마다 버전을 싣는 방식 ${claimed}`); }
    const child = await ensure(session);
    if (msg.method === 'server/discover') {
      const h = child.hello;
      send(res, 200, { jsonrpc: '2.0', id, result: complete(msg.method, { supportedVersions: [...MODERN, ...LEGACY], capabilities: h.capabilities || {}, ...(h.instructions ? { instructions: h.instructions } : {}) }, h) });
      return;
    }
    const out = await ask(child, msg);
    if (out.error) { send(res, out.error.code === -32601 ? 404 : 200, out); return; }
    send(res, 200, { ...out, result: complete(msg.method, out.result, child.hello) });
  }
  // 자식의 결과(옛 세대의 꼴)에 새 세대가 꼭 있어야 한다고 한 칸을 채운다
  function complete(method, result, hello) {
    const r = result && typeof result === 'object' && !Array.isArray(result) ? result : {};
    const out = { resultType: 'complete', ...r };
    if (CACHEABLE.has(method)) {
      if (typeof out.ttlMs !== 'number') out.ttlMs = TTL_MS;
      if (out.cacheScope !== 'public' && out.cacheScope !== 'private') out.cacheScope = 'private';
    }
    if (hello?.serverInfo) out._meta = { ...(r._meta && typeof r._meta === 'object' ? r._meta : {}), [K.server]: hello.serverInfo };
    return out;
  }

  async function post(req, res) {
    if (!/application\/json|application\/\*|\*\/\*/.test(String(req.headers.accept || '*/*').toLowerCase())) { fail(res, 406, -32000, 'Not Acceptable: Accept에 application/json이 있어야 한다'); return; }
    const msg = req.body;
    if (msg === undefined || !req.is('application/json')) { fail(res, 415, -32000, 'Unsupported Media Type: 본문은 JSON이어야 한다(Content-Type: application/json)'); return; }
    if (Array.isArray(msg)) { fail(res, 400, -32600, 'Invalid Request: 묶음(batch)은 받지 않는다. 한 번에 한 건씩 보낸다'); return; }
    if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0') { fail(res, 400, -32600, 'Invalid Request: JSON-RPC 2.0 메시지가 아니다'); return; }
    const hasId = (typeof msg.id === 'string' || typeof msg.id === 'number');
    if (typeof msg.method !== 'string') {
      // 붙은 쪽이 보낸 응답. 이 서버는 붙은 쪽에 묻는 일이 없으니 받았다고만 한다
      if (hasId && ('result' in msg || 'error' in msg)) send(res, 202); else fail(res, 400, -32600, 'Invalid Request: method가 없다', hasId ? msg.id : null);
      return;
    }
    const meta = msg.params && typeof msg.params === 'object' && msg.params._meta && typeof msg.params._meta === 'object' ? msg.params._meta : null;
    if (meta && typeof meta[K.version] === 'string') { await modern(req, res, msg, hasId, meta); return; }
    const header = String(req.headers['mcp-protocol-version'] || '').trim();
    if (isModern(header)) { fail(res, 400, -32602, `Invalid params: 머리줄의 버전은 ${header}인데 요청의 _meta에 ${K.version}이 없다`, hasId ? msg.id : null); return; }
    if (header && !LEGACY.includes(header)) { fail(res, 400, -32000, `Bad Request: 받지 않는 MCP-Protocol-Version이다(${header.slice(0, 40)}). 받는 것: ${[...MODERN, ...LEGACY].join(', ')}`, hasId ? msg.id : null); return; }
    await legacy(req, res, msg, hasId);
  }

  function remove(req, res) {
    const sid = String(req.headers['mcp-session-id'] || '').trim();
    const session = SID.test(sid) ? sessions.get(sid) : null;
    if (!sid) { res.set('Allow', 'POST'); fail(res, 405, -32000, 'Method Not Allowed: 끝낼 세션(Mcp-Session-Id)이 없다'); return; }
    if (!session) { fail(res, 404, -32001, 'Session not found'); return; }
    if (session.child) retire(session.child);
    sessions.delete(sid);
    ended.add(sid);
    if (ended.size > 1000) ended.delete(ended.values().next().value);
    send(res, 204);
  }

  app.all(route, express.json({ limit: '1mb' }), (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!originOk(req)) { fail(res, 403, -32000, 'Forbidden: 다른 곳(Origin)에서 온 요청은 받지 않는다'); return; }
    if (req.method === 'DELETE') { remove(req, res); return; }
    if (req.method !== 'POST') { res.set('Allow', 'POST, DELETE'); fail(res, 405, -32000, 'Method Not Allowed: POST로 JSON-RPC를 보낸다. 서버가 먼저 보내는 스트림(GET)은 없다'); return; }
    post(req, res).catch((err) => {
      const id = (typeof req.body?.id === 'string' || typeof req.body?.id === 'number') ? req.body.id : null;
      if (err instanceof Busy) { res.set('Retry-After', '5'); fail(res, 503, -32000, err.message, id); return; }
      console.error('[MCP HTTP]', err?.message || err);
      fail(res, 200, -32603, `Internal error: ${err?.message || '하지 못했다'}`, id);       // 자식이 죽었거나 답하지 않았다. 까닭을 붙은 쪽에 알린다
    });
  });
  // 본문을 읽지 못했을 때도 JSON-RPC의 꼴로 답한다
  // eslint-disable-next-line no-unused-vars
  app.use(route, (err, req, res, next) => {
    if (err?.type === 'entity.parse.failed') { fail(res, 400, -32700, 'Parse error: JSON을 읽지 못했다'); return; }
    if (err?.type === 'entity.too.large') { fail(res, 413, -32600, 'Invalid Request: 요청이 너무 크다'); return; }
    next(err);
  });

  // 시험과 정리에 쓴다. 떠 있는 자식을 다 내린다
  return { route, stats: () => ({ sessions: sessions.size, children: live.size }), close: () => { for (const c of [...live]) retire(c); } };
}
