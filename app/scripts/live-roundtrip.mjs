// 실시간 음성(B6)을 마이크 없이 한 바퀴 돌려 본다. 키가 살아 있어야 돈다.
//   1. 맥의 say로 한국어 질문을 소리로 만든다(24kHz, 16비트, 한 채널).
//   2. GPT-Live에 WebSocket으로 붙어 그 소리를 마이크처럼 제 속도로 흘려 넣는다(GPT-Live에는 글로 묻는 이벤트가 없다).
//   3. 음성 모델이 맡기면(session.delegation.created) 브라우저와 같은 코드(public/live-client.js의 속)가 받아쓴 글로 질문을 만들어
//      우리 서버의 POST /api/live/delegate에 묻고, 답을 session.commentary.append로 돌려준다.
//   4. 음성 모델이 그 답을 말하는지(받아쓴 글이 오는지) 보고, 걸린 시간을 적고 닫는다.
//
// 먼저 서버를 띄운다(대화 에이전트가 이 서버에서 돈다). 모래상자에서 한다.
//   PJH_PORT=4312 PJH_POS=data/sandbox-live/pos node server.js
//   node scripts/live-roundtrip.mjs "LLM 위키는 어떤 층으로 이루어져 있어?"
//
// 고를 것
//   --server http://127.0.0.1:4312   우리 서버(기본값)
//   --say Yuna                       say의 목소리(기본 Yuna)
//   --save 답.wav                    음성 모델이 낸 소리를 파일로 남긴다(afplay 답.wav로 듣는다)
//   --timeout 150                    전체 시간 제한(초)
//   --ws ws://127.0.0.1:9999/…       붙을 주소를 바꾼다(가짜 서버로 이 스크립트를 시험할 때). OpenAI가 아닌 주소에는 키를 보내지 않는다
// 키는 lib/live.js가 PJH_OPENAI_ENV가 가리키는 파일에서 읽는다. 이 스크립트는 키를 찍지 않는다.
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { LIVE, readKey, sessionConfig } from '../lib/live.js';
import '../public/live-client.js';

const { createCore } = globalThis.PJHLive;
const RATE = 24000;
const OPENAI_WS = 'wss://api.openai.com/v1/live/sessions';

// ---------- 받은 것 ----------
const args = process.argv.slice(2);
const opt = { server: 'http://127.0.0.1:4312', say: 'Yuna', save: '', timeout: 150, ws: OPENAI_WS, question: '' };
for (let i = 0; i < args.length; i += 1) {
  const a = args[i];
  if (a === '--server') opt.server = String(args[++i] || '').replace(/\/+$/, '');
  else if (a === '--say') opt.say = String(args[++i] || 'Yuna');
  else if (a === '--save') opt.save = String(args[++i] || '');
  else if (a === '--timeout') opt.timeout = Number(args[++i]) || 150;
  else if (a === '--ws') opt.ws = String(args[++i] || OPENAI_WS);
  else if (a === '--help' || a === '-h') { console.log('node scripts/live-roundtrip.mjs "질문" [--server 주소] [--say 목소리] [--save 파일.wav] [--timeout 초]'); process.exit(0); }
  else if (!a.startsWith('--')) opt.question = a;
}
if (!opt.question) opt.question = 'LLM 위키는 어떤 층으로 이루어져 있어?';
const toOpenAI = (() => { try { return new URL(opt.ws).hostname === 'api.openai.com'; } catch { return false; } })();

const t0 = Date.now();
const at = () => `+${String(((Date.now() - t0) / 1000).toFixed(2)).padStart(6)}s`;
const say = (...a) => console.log(at(), ...a);
const short = (s, n = 110) => { const x = String(s ?? '').replace(/\s+/g, ' '); return x.length > n ? x.slice(0, n) + '…' : x; };

// ---------- 질문을 소리로 ----------
function run(cmd, argv) {
  return new Promise((resolve, reject) => execFile(cmd, argv, { timeout: 60_000 }, (err, stdout, stderr) => (err ? reject(new Error(String(stderr || err.message).trim())) : resolve(stdout))));
}
// WAV에서 소리(PCM)만 꺼낸다
function pcmOf(wav) {
  if (wav.toString('ascii', 0, 4) !== 'RIFF' || wav.toString('ascii', 8, 12) !== 'WAVE') throw new Error('say가 만든 파일이 WAV가 아닙니다');
  let fmt = null;
  let pos = 12;
  while (pos + 8 <= wav.length) {
    const id = wav.toString('ascii', pos, pos + 4);
    const size = wav.readUInt32LE(pos + 4);
    if (id === 'fmt ') fmt = { format: wav.readUInt16LE(pos + 8), channels: wav.readUInt16LE(pos + 10), rate: wav.readUInt32LE(pos + 12), bits: wav.readUInt16LE(pos + 22) };
    if (id === 'data') {
      if (!fmt || fmt.format !== 1 || fmt.channels !== 1 || fmt.rate !== RATE || fmt.bits !== 16) throw new Error(`소리의 꼴이 다릅니다(${JSON.stringify(fmt)}). 24kHz, 16비트, 한 채널이어야 합니다`);
      const data = wav.subarray(pos + 8, Math.min(wav.length, pos + 8 + size));
      return data.subarray(0, data.length - (data.length % 2));
    }
    pos += 8 + size + (size % 2);
  }
  throw new Error('WAV에 소리가 없습니다');
}
async function synth(text) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pjh-live-'));
  const file = path.join(dir, 'question.wav');
  try {
    await run('say', ['-v', opt.say, '-o', file, `--data-format=LEI16@${RATE}`, text]);
    return pcmOf(await fs.readFile(file));
  } finally { await fs.rm(dir, { recursive: true, force: true }).catch(() => {}); }
}
function wavOf(pcm) {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVE', 8); h.write('fmt ', 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(RATE, 24); h.writeUInt32LE(RATE * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

// ---------- 시작 ----------
console.log(`질문: ${opt.question}`);
console.log(`우리 서버: ${opt.server} · 음성 모델: ${LIVE.model} · 목소리: ${LIVE.voice} · 붙을 곳: ${toOpenAI ? 'OpenAI' : opt.ws + ' (시험용 주소. 키를 보내지 않는다)'}\n`);

// 1. 서버가 떠 있는지, 키가 받아들여지는지
let status;
try { status = await (await fetch(`${opt.server}/api/live/status`, { signal: AbortSignal.timeout(30_000) })).json(); } catch { console.error(`우리 서버(${opt.server})에 닿지 못했습니다. 먼저 서버를 띄워 주세요.`); process.exit(2); }
if (toOpenAI && !status.ok) { console.error(`멈춥니다. ${status.error}`); console.error(`(OpenAI의 답: ${status.upstream ? `${status.upstream.status} · ${status.upstream.type} · ${status.upstream.code}` : '없음'})`); process.exit(2); }
say(toOpenAI ? '키가 받아들여졌다' : '시험용 주소라 키를 확인하지 않는다');

// 2. 질문을 소리로
let question;
try { question = await synth(opt.question); } catch (err) { console.error(`질문을 소리로 만들지 못했습니다: ${err.message}`); process.exit(2); }
say(`질문을 소리로 만들었다 (${(question.length / 2 / RATE).toFixed(1)}초, say -v ${opt.say})`);

// 3. 붙는다
let auth = 'Bearer mock';
if (toOpenAI) {
  const k = await readKey();
  if (!k.key) { console.error(`멈춥니다. ${k.why}`); process.exit(2); }
  auth = `Bearer ${k.key}`;
}
const ws = new WebSocket(opt.ws, { headers: { Authorization: auth } });
auth = '';

const seen = { started: 0, delegated: 0, questionAt: 0, answerAt: 0, firstSpeechAfterAnswer: 0, closed: null, usage: 0, errors: [], heard: '', saidBefore: '', saidAfter: '', answer: null, lastOutputAt: 0, appended: 0, audioEndAt: 0 };
const outAudio = [];
let pump = null;
let finishing = false;
let finished = false;

const core = createCore({
  baseUrl: opt.server,
  send: (e) => { if (ws.readyState !== WebSocket.OPEN) return false; ws.send(JSON.stringify(e)); return true; },
  onState: (s, prev, label) => say(`상태: ${label}`),
  onQuestion: (q) => { seen.questionAt = Date.now(); say(`질문을 만들어 우리 서버에 물었다: "${q.question}"${q.context.length ? ` (앞서 오간 말 ${q.context.length}덩이)` : ''}`); },
  onProgress: (p) => {
    if (p.type === 'queued') say(`  앞의 일을 기다린다 (${p.waiting})`);
    else if (p.type === 'start') say(`  대화 에이전트가 돌기 시작했다 (${p.runId})`);
    else if (p.type === 'tool') say(`  ${p.tag || p.kind} ${p.path || p.text || ''}`);
  },
  onAnswer: (a) => {
    seen.answer = a;
    seen.answerAt = Date.now();
    say(a.ok ? `답을 받아 음성 모델에 돌려주었다 (${a.spoken}덩이, ${a.speech.length}자). 맡긴 때부터 ${(a.waitedMs / 1000).toFixed(1)}초, 에이전트 ${(a.durationMs / 1000).toFixed(1)}초` : `답을 받지 못했다: ${a.error}`);
  },
  onSend: (e) => { if (e.type === 'session.commentary.append') say(`→ session.commentary.append ${e.event_id} "${short(e.content, 70)}"`); },
  onError: (e) => { seen.errors.push(`${e.code}: ${e.message}`); say(`오류: ${e.code} · ${e.message}`); },
});

function startAudio() {
  // 마이크처럼 제 속도로 보낸다. 앞에 0.5초 조용히 있다가 질문을 내고, 그 뒤로는 끝날 때까지 조용한 소리를 계속 보낸다
  const lead = Buffer.alloc(RATE * 2 * 0.5);
  const stream = Buffer.concat([lead, question]);
  let sentBytes = 0;
  const begun = Date.now();
  seen.audioEndAt = begun + (stream.length / 2 / RATE) * 1000;
  pump = setInterval(() => {
    if (ws.readyState !== WebSocket.OPEN) return;
    const due = Math.floor(((Date.now() - begun) / 1000) * RATE) * 2;
    let n = due - sentBytes;
    if (n <= 0) return;
    n = Math.min(n, RATE * 2);                                   // 한 번에 1초치까지만
    const chunk = Buffer.alloc(n);
    if (sentBytes < stream.length) stream.copy(chunk, 0, sentBytes, Math.min(stream.length, sentBytes + n));
    sentBytes += n;
    ws.send(JSON.stringify({ type: 'session.input_audio.append', audio: chunk.toString('base64') }));
  }, 100);
  say('질문의 소리를 흘려 넣기 시작했다');
}

function close(why) {
  if (finishing) return;
  finishing = true;
  say(`닫는다 (${why})`);
  core.cancelAll();
  if (ws.readyState === WebSocket.OPEN) {
    try { ws.send(JSON.stringify({ type: 'session.close', event_id: 'pjh_close' })); } catch { /* 이미 닫힘 */ }
    setTimeout(() => { if (!finished) { say('session.closed가 15초 안에 오지 않았다'); done(); } }, 15_000);
  } else done();
}

async function done() {
  if (finished) return;
  finished = true;
  if (pump) clearInterval(pump);
  try { ws.close(); } catch { /* 이미 닫힘 */ }
  if (opt.save && outAudio.length) {
    try { await fs.writeFile(opt.save, wavOf(Buffer.concat(outAudio))); console.log(`\n음성 모델의 소리를 남겼다: ${path.resolve(opt.save)} (afplay로 듣는다)`); } catch (err) { console.log(`\n소리를 남기지 못했다: ${err.message}`); }
  }
  const a = seen.answer;
  const checks = [
    ['세션이 시작됐다 (session.started)', !!seen.started],
    ['질문을 받아썼다 (session.input_transcript.delta)', !!seen.heard.trim()],
    ['음성 모델이 맡겼다 (session.delegation.created)', !!seen.delegated],
    ['대화 에이전트가 답했다 (POST /api/live/delegate)', !!(a && a.ok)],
    ['답을 돌려주었다 (session.commentary.append)', !!(a && a.spoken > 0)],
    ['음성 모델이 답을 말했다 (돌려준 뒤의 session.output_transcript.delta)', !!seen.saidAfter.trim()],
    ['마지막 이벤트가 왔다 (session.closed)', !!seen.closed],
  ];
  console.log('\n──────── 결과 ────────');
  for (const [name, ok] of checks) console.log(`${ok ? '통과' : '실패'} · ${name}`);
  console.log(`\n받아쓴 질문: ${seen.heard.trim() || '(없음)'}`);
  console.log(`맡기기 전후에 한 말: ${seen.saidBefore.trim() || '(없음)'}`);
  console.log(`답을 돌려준 뒤에 한 말: ${seen.saidAfter.trim() || '(없음)'}`);
  if (a && a.ok) {
    console.log(`\n대화 에이전트의 원래 답:\n${a.answer}`);
    console.log(`\n출처: ${(a.sources || []).map((s) => `${s.kind} 「${s.title || s.ref}」`).join(', ') || '(없음)'}`);
  }
  const sec = (ms) => (ms > 0 ? (ms / 1000).toFixed(1) + '초' : '확인하지 못함');
  console.log('\n걸린 시간');
  console.log(`  질문의 소리가 끝난 뒤 맡길 때까지: ${sec(seen.delegated && seen.audioEndAt ? seen.delegated - seen.audioEndAt : 0)}`);
  console.log(`  맡긴 때부터 답을 돌려줄 때까지(도구 호출에서 답까지): ${sec(seen.delegated && seen.answerAt ? seen.answerAt - seen.delegated : 0)}${a && a.durationMs ? ` (그 가운데 대화 에이전트 ${sec(a.durationMs)})` : ''}`);
  console.log(`  답을 돌려준 뒤 음성 모델이 말하기 시작할 때까지: ${sec(seen.firstSpeechAfterAnswer && seen.answerAt ? seen.firstSpeechAfterAnswer - seen.answerAt : 0)}`);
  console.log(`  음성 세션을 쓴 시간: ${seen.usage ? seen.usage + '초 (약 ' + ((seen.usage / 60) * 0.05).toFixed(3) + '달러)' : '확인하지 못함'}`);
  if (seen.errors.length) console.log(`\n오류 ${seen.errors.length}건: ${seen.errors.join(' / ')}`);
  const ok = checks.every(([, v]) => v);
  console.log(ok ? '\n한 바퀴 돌았다.' : '\n끝까지 돌지 못했다. 위의 실패한 줄을 본다.');
  process.exit(ok ? 0 : 1);
}

ws.addEventListener('open', () => {
  say('붙었다. session.start를 보낸다');
  core.connecting();
  ws.send(JSON.stringify({ type: 'session.start', event_id: 'pjh_start', session: { ...sessionConfig(), audio: { format: { type: 'audio/pcm', rate: RATE }, output: { voice: LIVE.voice } } } }));
});
ws.addEventListener('message', (m) => {
  let e;
  try { e = JSON.parse(typeof m.data === 'string' ? m.data : Buffer.from(m.data).toString('utf8')); } catch { return; }
  switch (e.type) {
    case 'session.started': seen.started = Date.now(); say(`← session.started ${e.session?.id || ''}`); core.handle(e); startAudio(); return;
    case 'session.output_audio.delta': if (opt.save && typeof e.delta === 'string') outAudio.push(Buffer.from(e.delta, 'base64')); return;
    case 'session.input_transcript.delta': seen.heard += e.delta || ''; say(`← 받아쓴 글(사용자) ${e.start_ms}~${e.end_ms}ms "${short(e.delta, 60)}"`); break;
    case 'session.output_transcript.delta':
      seen.lastOutputAt = Date.now();
      if (seen.answerAt) { if (!seen.firstSpeechAfterAnswer) seen.firstSpeechAfterAnswer = Date.now(); seen.saidAfter += e.delta || ''; } else seen.saidBefore += e.delta || '';
      say(`← 받아쓴 글(음성 모델) ${e.start_ms}~${e.end_ms}ms "${short(e.delta, 60)}"`);
      break;
    case 'session.delegation.created': seen.delegated = Date.now(); say(`← session.delegation.created ${e.delegation?.id || ''} (offset ${e.offset_ms}ms, target ${e.delegation?.target || ''})`); break;
    case 'session.commentary.appended': seen.appended += 1; say(`← session.commentary.appended ${e.client_event_id || ''}`); break;
    case 'session.usage.updated': seen.usage = e.usage?.seconds || seen.usage; break;
    case 'session.closed': seen.closed = e; seen.usage = e.usage?.seconds || seen.usage; say(`← session.closed (${e.reason || ''})`); core.handle(e); done(); return;
    case 'error': say(`← error ${JSON.stringify(e.error || {})}`); break;
    default: say(`← ${e.type}`); break;
  }
  core.handle(e);
});
ws.addEventListener('error', () => {
  if (finished) return;
  if (!seen.started) { console.error('\nWebSocket으로 붙지 못했습니다. 키가 거부됐거나 이 키에 GPT-Live 권한이 없을 수 있습니다. GET /api/live/status의 답을 봐 주세요.'); process.exit(2); }
  seen.errors.push('WebSocket 오류');
});
ws.addEventListener('close', () => { if (!finished) { if (!seen.closed) say('마지막 이벤트(session.closed) 없이 끊겼다'); done(); } });

// 언제 닫을지 본다
const watch = setInterval(() => {
  if (finishing) return;
  const now = Date.now();
  if (now - t0 > opt.timeout * 1000) { close(`시간 제한 ${opt.timeout}초`); return; }
  if (!seen.started) return;
  // 답을 돌려준 뒤: 음성 모델이 말을 마치고 4초 조용하면 닫는다. 말이 없으면 30초까지 기다린다
  if (seen.answerAt) {
    if (seen.firstSpeechAfterAnswer && now - seen.lastOutputAt > 4000) close('음성 모델이 답을 다 말했다');
    else if (!seen.firstSpeechAfterAnswer && now - seen.answerAt > 30_000) close('답을 돌려준 뒤 30초 동안 말이 없었다');
    return;
  }
  // 질문이 끝나고 30초가 지나도 맡기지 않으면 닫는다(스스로 답했거나 되물은 것이다)
  if (!seen.delegated && seen.audioEndAt && now - seen.audioEndAt > 30_000) close('질문이 끝나고 30초 동안 맡기지 않았다');
}, 500);
watch.unref?.();
