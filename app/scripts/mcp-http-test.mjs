// 외부 AI용 MCP의 HTTP 길(lib/mcp-http.js)을 한 바퀴 돌려 본다. 붙이는 법은 app/MCP.md에 있다.
// server.js를 고치지 않고도 볼 수 있게, 시험용 express 앱에 mountMcpHttp만 붙여 띄운다. 모래상자에서 한다.
//   PJH_PORT=4315 PJH_POS=data/sandbox-mcp/pos node scripts/mcp-http-test.mjs            띄우고, 한 바퀴 돌리고, 끝낸다
//   PJH_PORT=4315 PJH_POS=data/sandbox-mcp/pos node scripts/mcp-http-test.mjs --serve    띄워 두기만 한다(다른 MCP 클라이언트로 붙여 볼 때)
//   node scripts/mcp-http-test.mjs --url http://127.0.0.1:4310/mcp                       이미 떠 있는 서버의 /mcp를 돌려 본다
//
// 고를 것
//   --no-ask            ask_brain을 건너뛴다(에이전트를 돌리지 않는다. 나머지는 1초 안에 끝난다)
//   --question "…"      ask_brain에 물을 것
//   --doc PJHbrain/…    read_doc과 show_chain에 쓸 문서
// 보는 것: initialize로 여는 세대(세션, 알림 202, 도구 셋, 내주지 않는 자리, GET 405, Origin 403, DELETE)와
//          요청마다 버전을 싣는 세대(server/discover, resultType, 머리줄 검사, 버전 오류), 내준 기록에 이름이 남는지.
import express from 'express';
import { init, info, stateDir } from '../lib/stores.js';
import { mcpLog } from '../lib/activity.js';
import { mountMcpHttp } from '../lib/mcp-http.js';

const args = process.argv.slice(2);
const opt = { url: '', serve: false, ask: true, question: 'LLM 위키는 어떤 층으로 이루어지나?', doc: 'PJHbrain/10_knowledge/wiki/travel/airport.md' };
for (let i = 0; i < args.length; i += 1) {
  const a = args[i];
  if (a === '--url') opt.url = String(args[++i] || '');
  else if (a === '--serve') opt.serve = true;
  else if (a === '--no-ask') opt.ask = false;
  else if (a === '--question') opt.question = String(args[++i] || opt.question);
  else if (a === '--doc') opt.doc = String(args[++i] || opt.doc);
  else { console.log('node scripts/mcp-http-test.mjs [--serve] [--url 주소] [--no-ask] [--question "…"] [--doc 경로]'); process.exit(a === '--help' || a === '-h' ? 0 : 1); }
}

// ---------- 띄우기 ----------
let server = null;
let mcp = null;
let url = opt.url;
if (!url) {
  const port = Number(process.env.PJH_PORT || 4315);
  const root = await init();
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '2mb' }));               // server.js처럼 전역으로 건다
  mcp = mountMcpHttp(app);
  app.use((req, res) => { res.status(404).json({ error: '없는 주소입니다' }); });
  await new Promise((resolve, reject) => { server = app.listen(port, '127.0.0.1', resolve); server.on('error', reject); });
  url = `http://127.0.0.1:${port}${mcp.route}`;
  console.log(`MCP(HTTP)  ${url}`);
  console.log(`저장소 뿌리  ${root.root}${root.sandbox ? '  (모래상자)' : ''}`);
  console.log(`기록 두는 곳  ${stateDir()}`);
  if (!root.sandbox) console.log('주의: 모래상자가 아니다. 읽기만 하지만 내준 기록이 실제 기록에 남는다.');
}
if (opt.serve) {
  if (!server) { console.error('--serve는 --url과 같이 쓰지 않는다'); process.exit(1); }
  console.log('띄워 두었다. Ctrl+C로 끝낸다.');
  await new Promise(() => {});
}

// ---------- 부르기 ----------
const NAME = 'mcp-http-test';
const post = async (body, headers = {}) => {
  const t0 = Date.now();
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* JSON이 아니다 */ }
  return { status: res.status, headers: res.headers, json, text, ms: Date.now() - t0 };
};
const rows = [];
let failed = 0;
function check(name, r, ok, note = '') {
  if (!ok) failed += 1;
  rows.push({ ok, name, status: r?.status ?? '', ms: r?.ms ?? '', note: ok ? note : `${note} ${r ? (r.text || '').replace(/\s+/g, ' ').slice(0, 200) : ''}`.trim() });
  console.log(`${ok ? '  ok ' : ' FAIL'}  ${name}  ${r?.status ?? ''}  ${r?.ms ?? ''}ms  ${rows[rows.length - 1].note}`);
}
const textOf = (r) => String(r.json?.result?.content?.[0]?.text || '');
const names = (r) => (r.json?.result?.tools || []).map((t) => t.name).sort().join(',');
const WANT = 'ask_brain,read_doc,show_chain';

// ---------- initialize로 여는 세대 ----------
console.log('\n[1] initialize로 여는 세대 (2025-11-25)');
let r = await post({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: NAME, version: '1.0' } } });
const sid = r.headers.get('mcp-session-id') || '';
check('initialize', r, r.status === 200 && !!sid && r.json?.result?.serverInfo?.name === 'pjh-chain' && r.json?.result?.protocolVersion === '2025-11-25' && r.json?.id === 1, `세션 ${sid.slice(0, 8)}… 서버 ${r.json?.result?.serverInfo?.name} ${r.json?.result?.serverInfo?.version}`);
const S = { 'Mcp-Session-Id': sid, 'MCP-Protocol-Version': '2025-11-25' };
r = await post({ jsonrpc: '2.0', method: 'notifications/initialized' }, S);
check('알림(notifications/initialized)에 202', r, r.status === 202 && r.text === '');
r = await post({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, S);
check('tools/list', r, r.status === 200 && names(r) === WANT && (r.json.result.tools || []).every((t) => t.annotations?.readOnlyHint === true), `도구 ${names(r)} (모두 readOnlyHint)`);
r = await post({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'read_doc', arguments: { path: opt.doc } } }, S);
check('tools/call read_doc', r, r.status === 200 && !r.json?.result?.isError && textOf(r).startsWith('경로:'), `${textOf(r).length.toLocaleString('ko-KR')}자`);
r = await post({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'show_chain', arguments: { path: opt.doc } } }, S);
check('tools/call show_chain', r, r.status === 200 && !r.json?.result?.isError && textOf(r).startsWith('시작:'), `${textOf(r).length.toLocaleString('ko-KR')}자`);
r = await post({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'read_doc', arguments: { path: 'PJHbrain/30_private/CLAUDE.md' } } }, S);
check('내주지 않는 자리(30_private)는 거절', r, r.status === 200 && r.json?.result?.isError === true && textOf(r).includes('내주지'), textOf(r).slice(0, 60));
r = await post({ jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'read_doc', arguments: { path: 'PJHfile/00. 인박스' } } }, S);
check('내주지 않는 자리(PJH file)는 거절', r, r.status === 200 && r.json?.result?.isError === true, textOf(r).slice(0, 60));
r = await post({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'write_doc', arguments: { path: opt.doc, text: 'x' } } }, S);
check('쓰는 도구는 없다', r, r.status === 200 && r.json?.result?.isError === true && textOf(r).includes('없는 도구'), textOf(r).slice(0, 60));
if (opt.ask) {
  console.log(`      ask_brain: "${opt.question}" (에이전트가 돈다. 10초에서 1분쯤 걸린다)`);
  r = await post({ jsonrpc: '2.0', id: 8, method: 'tools/call', params: { name: 'ask_brain', arguments: { question: opt.question } } }, S);
  check('tools/call ask_brain', r, r.status === 200 && !r.json?.result?.isError && textOf(r).includes('출처'), `${(r.ms / 1000).toFixed(1)}초, ${textOf(r).length.toLocaleString('ko-KR')}자: ${textOf(r).replace(/\s+/g, ' ').slice(0, 80)}…`);
}
r = await fetch(url, { headers: { Accept: 'text/event-stream', ...S } }).then(async (res) => ({ status: res.status, text: await res.text(), headers: res.headers, ms: 0 }));
check('GET에는 405', r, r.status === 405 && /POST/.test(r.headers.get('allow') || ''));
r = await post({ jsonrpc: '2.0', id: 9, method: 'tools/list' }, { ...S, Origin: 'https://evil.example' });
check('다른 Origin에는 403', r, r.status === 403);
r = await post({ jsonrpc: '2.0', id: 10, method: 'tools/list' });
check('세션 없이 온 요청도 받는다', r, r.status === 200 && names(r) === WANT && !r.headers.get('mcp-session-id'));
r = await post({ jsonrpc: '2.0', id: 11, method: 'tools/list' }, { 'Mcp-Session-Id': 'restart-before-00000000' });
check('모르는 세션으로 온 요청도 받는다', r, r.status === 200 && names(r) === WANT);
r = await post([{ jsonrpc: '2.0', id: 12, method: 'tools/list' }], S);
check('묶음(batch)에는 400', r, r.status === 400 && r.json?.error?.code === -32600);
r = await post('{"jsonrpc": "2.0", ', S);
check('깨진 JSON에는 400', r, r.status === 400);
r = await post({ jsonrpc: '2.0', id: 13, method: 'no/such' }, S);
check('없는 method는 -32601', r, r.status === 200 && r.json?.error?.code === -32601 && r.json?.id === 13);
r = await fetch(url, { method: 'DELETE', headers: S }).then(async (res) => ({ status: res.status, text: await res.text(), ms: 0 }));
check('DELETE로 세션을 끝낸다', r, r.status === 204);
r = await post({ jsonrpc: '2.0', id: 14, method: 'tools/list' }, S);
check('끝낸 세션에는 404', r, r.status === 404);

// ---------- 요청마다 버전을 싣는 세대 ----------
console.log('\n[2] 요청마다 버전을 싣는 세대 (2026-07-28)');
const V = '2026-07-28';
const meta = { 'io.modelcontextprotocol/protocolVersion': V, 'io.modelcontextprotocol/clientInfo': { name: `${NAME}-modern`, version: '2.0' }, 'io.modelcontextprotocol/clientCapabilities': {} };
const H = (method, name) => ({ 'MCP-Protocol-Version': V, 'Mcp-Method': method, ...(name ? { 'Mcp-Name': name } : {}) });
r = await post({ jsonrpc: '2.0', id: 'd1', method: 'server/discover', params: { _meta: meta } }, H('server/discover'));
let x = r.json?.result || {};
check('server/discover', r, r.status === 200 && x.resultType === 'complete' && x.supportedVersions?.includes(V) && !!x.capabilities?.tools && typeof x.ttlMs === 'number' && ['public', 'private'].includes(x.cacheScope) && x._meta?.['io.modelcontextprotocol/serverInfo']?.name === 'pjh-chain' && !r.headers.get('mcp-session-id'), `버전 ${(x.supportedVersions || []).join(', ')}`);
r = await post({ jsonrpc: '2.0', id: 'd2', method: 'tools/list', params: { _meta: meta } }, H('tools/list'));
x = r.json?.result || {};
check('tools/list', r, r.status === 200 && names(r) === WANT && x.resultType === 'complete' && typeof x.ttlMs === 'number' && !!x.cacheScope, `resultType ${x.resultType}, ttlMs ${x.ttlMs}, cacheScope ${x.cacheScope}`);
r = await post({ jsonrpc: '2.0', id: 'd3', method: 'tools/call', params: { name: 'read_doc', arguments: { path: opt.doc }, _meta: meta } }, H('tools/call', 'read_doc'));
check('tools/call read_doc', r, r.status === 200 && r.json?.result?.resultType === 'complete' && !r.json.result.isError && textOf(r).startsWith('경로:'), `${textOf(r).length.toLocaleString('ko-KR')}자`);
r = await post({ jsonrpc: '2.0', id: 'd4', method: 'tools/call', params: { name: 'read_doc', arguments: { path: opt.doc }, _meta: meta } }, H('tools/call', 'show_chain'));
check('머리줄이 본문과 다르면 400 (-32020)', r, r.status === 400 && r.json?.error?.code === -32020);
r = await post({ jsonrpc: '2.0', id: 'd5', method: 'tools/list', params: { _meta: { ...meta, 'io.modelcontextprotocol/protocolVersion': '2099-01-01' } } }, { 'MCP-Protocol-Version': '2099-01-01', 'Mcp-Method': 'tools/list' });
check('받지 않는 버전에는 400 (-32022)', r, r.status === 400 && r.json?.error?.code === -32022 && r.json.error.data?.supported?.includes(V), `supported ${(r.json?.error?.data?.supported || []).join(', ')}`);
r = await post({ jsonrpc: '2.0', id: 'd6', method: 'tools/list' }, H('tools/list'));
check('머리줄은 새 세대인데 본문에 버전이 없으면 400 (-32602)', r, r.status === 400 && r.json?.error?.code === -32602);
r = await post({ jsonrpc: '2.0', id: 'd7', method: 'no/such', params: { _meta: meta } }, H('no/such'));
check('없는 method에는 404 (-32601)', r, r.status === 404 && r.json?.error?.code === -32601);

// ---------- 내준 기록 ----------
console.log('\n[3] 내준 기록');
let log = null;
if (server) log = await mcpLog(40);
else { try { log = (await fetch(new URL('/api/mcp/log?limit=40', url)).then((res) => res.json())).items; } catch { /* 이 서버에는 그 주소가 없다 */ } }
if (log) {
  const mine = log.filter((l) => l.client === NAME && l.tool === 'read_doc' && l.ok);
  const modern = log.filter((l) => l.client === `${NAME}-modern` && l.tool === 'read_doc' && l.ok);
  const refused = log.filter((l) => l.client === NAME && !l.ok);
  check('누가 물었는지 남는다(세션)', null, mine.length > 0, `${NAME}: ${log.filter((l) => l.client === NAME).length}건`);
  check('누가 물었는지 남는다(세션 없는 세대)', null, modern.length > 0, `${NAME}-modern: ${log.filter((l) => l.client === `${NAME}-modern`).length}건`);
  check('내주지 않은 것도 남는다', null, refused.length > 0, refused[0]?.error?.slice(0, 50) || '');
} else console.log('  (기록을 읽을 길이 없어 건너뛴다)');

console.log(`\n${rows.length}가지 가운데 ${rows.length - failed}가지 통과${failed ? `, ${failed}가지 실패` : ''}${info().root ? `  (저장소 ${info().label})` : ''}`);
mcp?.close();
server?.close();
setTimeout(() => process.exit(failed ? 1 : 0), 300);
