// 실시간 음성(B6). 목소리와 대화 진행은 OpenAI의 GPT-Live가 맡고, 판단은 PJH chain의 대화 에이전트에 위임한다(리포터의 구조).
// 주소 셋을 건다. 설명은 app/LIVE.md에 있다.
//   GET  /api/live/status    키가 실시간 음성에 쓰이는지 본다(세션을 열지 않는다)
//   POST /api/live/session   브라우저의 WebRTC 제안(SDP)으로 세션을 연다
//   POST /api/live/delegate  음성 모델이 맡긴 질문을 대화 에이전트의 읽기만 하는 차례로 돌려 답과 출처를 준다
//  - GPT-Live에는 브라우저에 내려보낼 임시 토큰이 없다. 공식 흐름은 서버가 키로 세션을 만들고 SDP 답만 돌려주는 것이다.
//    그래서 브라우저는 키도 토큰도 받지 않는다.
//  - 키는 부를 때마다 PJH_OPENAI_ENV가 가리키는 파일에서 읽는다. 값은 로그, 응답, 오류 어디에도 싣지 않는다.
//  - 음성 모델에는 도구가 없다. 할 수 있는 일은 우리 쪽에 맡기는 것 하나다(delegation: client).
//  - 대화 에이전트는 이 서버의 API로만 부른다(POST /api/chats, POST /api/chats/:id/messages). 늘 확인 모드로, 승인 없이 보낸다.
//    그 차례에는 쓰는 도구가 아예 없다(lib/chat.js가 도구로 막는다).
// 근거로 삼은 공식 문서(2026-12-01에 확인)
//   https://developers.openai.com/api/docs/guides/live
//   https://developers.openai.com/api/docs/guides/voice-webrtc?api=live
//   https://developers.openai.com/api/docs/guides/live-delegation
//   https://developers.openai.com/api/reference/resources/live/methods/create
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { stateDir } from './stores.js';

const OPENAI = 'https://api.openai.com';
// 모델과 목소리. 목소리 noeul은 GPT-Live의 한국어 목소리다
export const LIVE = {
  engine: 'gpt-live',
  model: (process.env.PJH_LIVE_MODEL || 'gpt-live-1.1').trim(),
  voice: (process.env.PJH_LIVE_VOICE || 'noeul').trim(),
  // 음성의 질의에 쓸 대화 에이전트의 모델. 비우면 대화의 기본값(models.json의 defaults.query)이다
  agentModel: (process.env.PJH_LIVE_AGENT_MODEL || '').trim(),
};

// 음성 모델에게 주는 말. 공식 틀의 세 제목(Backchannel policy, Interruption policy, Delegation policy)은 그대로 두고 그 아래를 한국어로 채웠다
export const INSTRUCTIONS = `너는 PJH chain의 음성 창구다. 사용자의 세컨드 브레인(PJH 브레인)에 말로 묻고 답을 듣게 해 준다.
한국어로 말한다. 차분하고 또렷하게, 한 번에 한두 문장으로 짧게 말한다. 목록이나 긴 설명을 늘어놓지 않는다.

Backchannel policy: 맞장구는 드물게, 짧게 한다. 사용자가 말하는 동안에는 끼어들지 않는다.

Interruption policy: 사용자가 끼어들면 바로 말을 멈추고 듣는다.

Delegation policy:
Backend tools:
- 브레인 질의: PJH 브레인(위키, 원본, 내 기록)에서 찾아 답과 출처를 돌려준다. 읽기만 한다. 브레인에 쓰거나 고치는 일은 하지 못한다.

Delegate to the backend when:
- 사용자가 브레인에 있을 만한 내용을 물을 때. 정리해 둔 지식, 읽은 책과 강의, 모은 글, 본인의 결정과 기록이 그렇다.
- 앞의 답을 더 자세히 묻거나 고쳐 물을 때.

Do not delegate when:
- 인사나 잡담, 방금 한 답을 다시 말해 달라는 부탁일 때.
- 무엇을 묻는지 알 수 없어 한마디로 되물어야 할 때.

Delegate to the backend before giving an answer that depends on backend work.
Do not guess the result while waiting.
브레인의 내용은 backend가 돌려준 것만 말한다. 지어내지 않는다. 브레인에 없다고 돌아오면 없다고 말한다.
맡긴 직후에는 "브레인을 찾아보고 있어요"처럼 한마디만 하고, 결과가 올 때까지 조용히 기다린다. 결과는 보통 4초에서 15초 뒤에 온다.
결과가 오면 두세 문장으로 전하고, 출처가 있으면 어느 글에서 왔는지 한마디로 덧붙인다. 예: "LLM 위키의 구조라는 글에서 찾았어요."
브레인에 올리거나 고쳐 달라는 부탁은 여기서 들어주지 못한다. 대화창에서 하라고 안내한다.`;

// 세션의 설정. 위임은 우리 쪽이 맡는다(client). 음성 모델에는 도구를 주지 않는다.
// WebRTC는 소리의 꼴을 연결할 때 정하므로 audio.format을 싣지 않는다. WebSocket으로 붙는 시험 스크립트만 format을 더한다
export const sessionConfig = () => ({
  model: LIVE.model,
  // 앞선 모델(gpt-live-1)은 맡기라는 말을 다르게 적는다(공식 안내의 "Prompting GPT-Live")
  instructions: LIVE.model === 'gpt-live-1' ? INSTRUCTIONS.replaceAll('Delegate to the backend', 'Generate <|SpawnThinking|>').replaceAll('Do not delegate', 'Do not generate <|SpawnThinking|>') : INSTRUCTIONS,
  audio: { output: { voice: LIVE.voice } },
  delegation: { type: 'client' },
});

// ---------- 키 ----------
const envFile = () => {
  const given = (process.env.PJH_OPENAI_ENV || '').trim();
  if (!given) return path.join(os.homedir(), '.config', 'pjh-chain', 'openai-image.env');
  return given.startsWith('~/') ? path.join(os.homedir(), given.slice(2)) : path.resolve(given);
};
// 부를 때마다 파일에서 읽는다(파일의 키를 바꾸면 서버를 다시 띄우지 않아도 된다).
// 값은 OpenAI로 가는 요청의 머리줄로만 쓴다. 찍거나 돌려주지 않는다. scripts/live-roundtrip.mjs도 이 함수로 읽는다
export async function readKey() {
  if (process.env.PJH_ENABLE_AI !== '1') return { key: '', why: '예시 모드에서는 음성 및 인사말 API를 사용하지 않습니다.' };
  let raw;
  try { raw = await fs.readFile(envFile(), 'utf8'); } catch { return { key: '', why: 'PJH_OPENAI_ENV가 가리키는 파일을 읽지 못했습니다' }; }
  let key = '';
  for (const line of raw.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?OPENAI_API_KEY\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    const v = m[1].trim();
    const quoted = /^(["'])(.*)\1$/.exec(v);
    key = quoted ? quoted[2] : v.replace(/\s+#.*$/, '').trim();
  }
  if (/^op:\/\//i.test(key)) return { key: '', why: '파일의 OPENAI_API_KEY가 1Password 참조(op://)입니다. 이 서버는 값을 그대로 읽으니, 값이 든 파일을 PJH_OPENAI_ENV로 알려 주세요' };
  if (!key || /\s/.test(key)) return { key: '', why: 'PJH_OPENAI_ENV가 가리키는 파일에 OPENAI_API_KEY가 없습니다' };
  return { key, why: '' };
}
// OpenAI가 준 글자에서 키처럼 보이는 것을 지운다(오류 문장에 키의 끝자리가 섞여 오는 일이 있다)
const clean = (v, key = '') => {
  let s = String(v ?? '');
  if (key) s = s.split(key).join('[가림]');
  return s.replace(/\b(?:sk|ek|rk)[-_][A-Za-z0-9_*.-]{4,}/g, '[가림]').replace(/\s+/g, ' ').trim().slice(0, 300);
};

// ---------- OpenAI 부르기 ----------
async function callOpenAI(pathname, body) {
  const { key, why } = await readKey();
  if (!key) return { noKey: true, why };
  let res;
  try {
    res = await fetch(OPENAI + pathname, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
  } catch (err) { return { unreachable: true, why: err?.name === 'TimeoutError' ? '20초 안에 답이 오지 않았습니다' : '네트워크를 확인해 주세요' }; }
  const text = await res.text().catch(() => '');
  let json = null;
  try { json = JSON.parse(text); } catch { /* JSON이 아닌 답 */ }
  const e = json && typeof json.error === 'object' && json.error ? json.error : null;
  return {
    ok: res.ok, status: res.status, json,
    // 401과 403의 문장에는 키의 조각이 실려 올 수 있어 싣지 않는다. 종류와 코드만 남긴다
    upstream: { status: res.status, type: clean(e?.type, key), code: clean(e?.code, key), param: clean(e?.param, key), message: res.ok || res.status === 401 || res.status === 403 ? '' : clean(e?.message, key) },
  };
}

// 실패를 사람이 읽을 말로 바꾼다. 우리 서버의 401과 403은 들어오는 말(PJH_TOKEN)의 것이라, 키 문제는 503으로 답한다
function failure(up) {
  if (up.noKey) return { http: 503, code: 'no_key', error: `실시간 음성에 쓸 OpenAI 키를 찾지 못했습니다. ${up.why}`, upstream: null };
  if (up.unreachable) return { http: 502, code: 'unreachable', error: `OpenAI에 닿지 못했습니다. ${up.why}`, upstream: null };
  const u = up.upstream;
  const tail = `(OpenAI ${u.status}${u.code ? ' · ' + u.code : u.type ? ' · ' + u.type : ''})`;
  const fix = '실시간 음성(GPT-Live)을 쓸 수 있는 키를 PJH_OPENAI_ENV가 가리키는 파일의 OPENAI_API_KEY에 넣어 주세요';
  if (u.status === 401) return { http: 503, code: 'key_rejected', upstream: u, error: `이 키로는 실시간 음성을 쓸 수 없습니다. ${u.code === 'expired_secret_key' ? '키가 만료되었습니다' : 'OpenAI가 키를 받아 주지 않았습니다'} ${tail}. ${fix}` };
  if (u.status === 403 || u.status === 404 || u.code === 'model_not_found') return { http: 503, code: 'key_rejected', upstream: u, error: `이 키로는 실시간 음성을 쓸 수 없습니다. 이 키에 ${LIVE.model} 모델이나 실시간 음성의 권한이 없습니다 ${tail}. ${fix}` };
  if (u.status === 429 && u.code === 'insufficient_quota') return { http: 503, code: 'no_quota', upstream: u, error: `이 키로는 실시간 음성을 쓸 수 없습니다. 쓸 수 있는 금액이 남아 있지 않습니다 ${tail}` };
  if (u.status === 429) return { http: 503, code: 'busy', upstream: u, error: `OpenAI가 지금은 세션을 더 열어 주지 않습니다. 잠시 뒤에 다시 해 주세요 ${tail}` };
  return { http: 502, code: 'upstream', upstream: u, error: `OpenAI에서 실시간 음성 세션을 열지 못했습니다 ${tail}` };
}

// 키가 실시간 음성에 쓰이는지 본다. 세션을 열지 않는다: 일부러 틀린 SDP를 보내, 키가 받아들여졌으면 "SDP가 틀렸다"(400)는 답까지 가는지를 본다
export async function liveStatus() {
  const up = await callOpenAI('/v1/live/sessions', { session: { model: LIVE.model }, transport: { type: 'webrtc', sdp: 'x' } });
  const base = { engine: LIVE.engine, model: LIVE.model, voice: LIVE.voice };
  const accepted = !up.noKey && !up.unreachable && (up.ok || (up.status === 400 && up.upstream.code !== 'model_not_found'));
  if (accepted) return { ok: true, ...base, code: '', error: '', upstream: up.upstream };
  const f = failure(up);
  return { ok: false, ...base, code: f.code, error: f.error, upstream: f.upstream };
}

// ---------- 말로 읽기 좋게 줄이기 ----------
const CHUNK = 280;        // session.commentary.append 하나에 싣는 글자 수. 한 번에 500토큰까지라 넉넉히 줄여 잡았다
const SPEECH_MAX = 600;   // 소리로 전할 답의 글자 수. 넘는 부분은 화면에서 보게 한다

// 답에서 출처 꼬리표와 마크다운을 떼어 낸다
export function plainSpeech(answer) {
  let s = String(answer ?? '');
  s = s.replace(/```[\s\S]*?```/g, ' ');                                      // 코드 블록
  s = s.replace(/\[(?:위키|원본|내 기록|웹|브리핑)\s*:[^\]\n]*\]/g, '');          // 출처 꼬리표(웹 주소를 소리 내어 읽지 않게 웹도 뗀다)
  s = s.replace(/\[일반 지식\]/g, '');
  s = s.replace(/!\[[^\]\n]*\]\([^)\n]*\)/g, '');                             // 그림
  s = s.replace(/\[([^\]\n]+)\]\([^)\n]+\)/g, '$1');                          // 링크는 글만
  s = s.replace(/\[\[([^\]|\n]+)(?:\|([^\]\n]+))?\]\]/g, (m, a, b) => b || a); // [[링크]]
  s = s.replace(/^\s{0,3}#{1,6}\s+/gm, '');                                   // 제목
  s = s.replace(/^\s*>\s?/gm, '');                                            // 인용
  s = s.replace(/^\s*\|?[\s:|-]*-[\s:|-]*\|[\s:|-]*$/gm, ' ');                // 표의 가름줄
  s = s.replace(/^\s*(?:[-*+]|\d+[.)])\s+/gm, '');                            // 목록 표시
  s = s.replace(/\|/g, ' ');
  s = s.replace(/\*\*([^*\n]+)\*\*/g, '$1').replace(/__([^_\n]+)__/g, '$1').replace(/\*([^*\n]+)\*/g, '$1').replace(/~~([^~\n]+)~~/g, '$1');
  s = s.replace(/`([^`\n]*)`/g, '$1');
  s = s.replace(/https?:\/\/\S+/g, '');                                       // 주소는 읽지 않는다
  s = s.replace(/(?:PJH(?:md|file|brain)\/|\d\d_[a-z]+\/)\S*/g, '');           // 저장소 경로도 읽지 않는다
  return s.replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, ' ').replace(/\s+([.,!?])/g, '$1').replace(/\(\s*\)/g, '').replace(/\s{2,}/g, ' ').trim();
}
const sentencesOf = (text) => String(text).split(/(?<=[.!?…。])\s+/).map((x) => x.trim()).filter(Boolean);
// 한 번에 보낼 수 있는 길이로 나눈다. 문장을 가르지 않고, 문장 하나가 너무 길 때만 자른다
export function splitForSpeech(text, max = CHUNK) {
  const out = [];
  let cur = '';
  const push = () => { if (cur.trim()) out.push(cur.trim()); cur = ''; };
  for (const sent of sentencesOf(text)) {
    let rest = sent;
    while (rest.length > max) {
      push();
      const cut = rest.lastIndexOf(' ', max);
      const at = cut > max * 0.5 ? cut : max;
      out.push(rest.slice(0, at).trim());
      rest = rest.slice(at).trim();
    }
    if (cur && cur.length + 1 + rest.length > max) push();
    cur = cur ? `${cur} ${rest}` : rest;
  }
  push();
  return out;
}
// 대화 에이전트의 답을 음성 모델이 전할 글로 바꾼다. 출처는 꼬리표를 떼고 글의 이름만 한 문장으로 붙인다
export function toSpeech(answer, sources = []) {
  const all = sentencesOf(plainSpeech(answer));
  const kept = [];
  let size = 0;
  for (const s of all) {
    if (kept.length && size + s.length > SPEECH_MAX) break;
    kept.push(s);
    size += s.length + 1;
  }
  const cut = kept.length < all.length;
  const names = [];
  for (const src of Array.isArray(sources) ? sources : []) {
    if (!src || src.exists === false) continue;
    const name = String(src.title || String(src.ref || src.path || '').split('/').pop().replace(/\.md$/, '')).replace(/\s+/g, ' ').trim();
    if (name && !names.includes(name)) names.push(name);
  }
  const parts = [...kept];
  if (cut) parts.push('나머지는 화면의 답에 있습니다.');
  if (names.length) parts.push(`출처는 ${names.slice(0, 3).map((n) => `「${n}」`).join(', ')}${names.length > 3 ? ` 외 ${names.length - 3}건` : ''}입니다.`);
  const text = parts.join(' ').trim();
  return { text, chunks: splitForSpeech(text), names, cut };
}

// ---------- 위임: 대화 에이전트의 읽기만 하는 차례 ----------
const SELF_PORT = Number(process.env.PJH_PORT || process.env.PORT || 4310);
const SELF_HOST = (process.env.PJH_HOST || '127.0.0.1').trim();
// 이 서버를 이 서버가 부른다. 대화 에이전트를 API로만 쓰려는 것이다
function selfUrl(p) {
  const host = ['', '0.0.0.0', '::', 'localhost'].includes(SELF_HOST) ? '127.0.0.1' : SELF_HOST;
  return `http://${host.includes(':') ? `[${host}]` : host}:${SELF_PORT}${p}`;
}
const selfHeaders = () => ({ 'Content-Type': 'application/json', ...(process.env.PJH_TOKEN ? { Authorization: `Bearer ${process.env.PJH_TOKEN}` } : {}) });

class Stop extends Error {
  constructor(http, message, code = '') { super(message); this.http = http; this.code = code; }
}
const okChatId = (id) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(String(id));
const today = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(new Date());
const voiceFile = () => path.join(stateDir(), 'live.json');

// 음성 대화용 대화. 하나를 만들어 이어 간다. 날이 바뀌면 새로 만든다(대화가 끝없이 길어지지 않게)
let making = Promise.resolve();
function voiceChat({ fresh = false, signal } = {}) {
  const run = making.then(async () => {
    let saved = null;
    try { saved = JSON.parse(await fs.readFile(voiceFile(), 'utf8')); } catch { /* 처음 */ }
    const day = today();
    if (!fresh && saved && okChatId(saved.chatId) && saved.day === day) return { chatId: saved.chatId, created: false };
    const res = await fetch(selfUrl('/api/chats'), { method: 'POST', headers: selfHeaders(), body: JSON.stringify({ title: `음성 대화 ${day}` }), signal });
    const j = await res.json().catch(() => ({}));
    if (!res.ok || !okChatId(j.id)) throw new Stop(502, j.error || '음성 대화용 대화를 만들지 못했습니다', 'chat');
    await fs.mkdir(stateDir(), { recursive: true });
    await fs.writeFile(voiceFile(), JSON.stringify({ chatId: j.id, day, createdAt: Date.now() }, null, 1), 'utf8');
    return { chatId: j.id, created: true };
  });
  making = run.catch(() => {});
  return run;
}

// 대화 에이전트에게 보낼 말. 대화에 본인의 말로 남는다. 질문을 맨 앞줄에 둔다(실행 기록과 대화 목록에서 무엇을 물었는지 보이게)
export function voicePrompt({ question, context = [], typed = false }) {
  const before = context.length ? `\n\n앞서 오간 말(받아쓴 글)\n${context.map((c) => `${c.who === 'assistant' ? '음성 모델' : '사용자'}: ${c.text}`).join('\n')}` : '';
  return `[음성 질의] ${question}

위 줄은 사용자가 음성 대화에서 ${typed ? '글로 물은 것이다.' : '말로 물은 것을 받아쓴 글이다. 틀린 글자나 끊긴 말이 있을 수 있으니 뜻을 헤아려 답한다.'}
- 답은 음성 모델이 소리 내어 전한다. 두세 문장으로 쓰고, 길어도 네 문장을 넘기지 않는다. 목록, 제목, 굵은 글씨, 표를 쓰지 않는다.
- 출처 꼬리표는 평소대로 문장마다 붙인다. 화면에는 꼬리표가 보이고 소리로는 읽지 않는다.
- 이 차례는 읽기만 한다. 브레인에 쓰자는 부탁이면 계획이나 승인 요청(approval)을 내지 말고, 대화창에서 올려 달라고 하면 된다고 한 문장으로 답한다.
- 브레인에 없으면 없다고 한 문장으로 답한다. 무엇을 묻는지 알 수 없으면 되물을 말을 한 문장으로 적는다.${before}`;
}

// 흘러나오는 응답(NDJSON)을 한 줄씩 읽는다
async function* ndjson(body) {
  const dec = new TextDecoder();
  let buf = '';
  for await (const chunk of body) {
    buf += dec.decode(chunk, { stream: true });
    let at;
    while ((at = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, at);
      buf = buf.slice(at + 1);
      if (!line.trim()) continue;
      try { yield JSON.parse(line); } catch { /* 깨진 줄은 넘긴다 */ }
    }
  }
  if (buf.trim()) { try { yield JSON.parse(buf); } catch { /* 깨진 줄 */ } }
}

// 대화에 말을 보내고 done을 받는다. 늘 확인 모드로, 승인 없이 보낸다(읽기만 하는 차례)
async function sendToAgent({ chatId, text, model, signal }, emit) {
  const res = await fetch(selfUrl(`/api/chats/${chatId}/messages`), { method: 'POST', headers: selfHeaders(), body: JSON.stringify({ text, mode: 'confirm', ...(model ? { model } : {}) }), signal });
  if (!(res.headers.get('content-type') || '').includes('ndjson')) {
    const j = await res.json().catch(() => ({}));
    return { http: res.status, error: String(j.error || '대화 에이전트를 부르지 못했습니다') };
  }
  let done = null;
  for await (const e of ndjson(res.body)) {
    if (e.type === 'done') done = e;
    else if (e.type === 'queued') emit({ type: 'queued', waiting: e.waiting });
    else if (e.type === 'start') emit({ type: 'start', runId: e.runId, limitMs: e.limitMs });
    else if (e.type === 'tool') emit({ type: 'tool', id: e.id, kind: e.kind, tag: e.tag, path: e.path, text: e.text });
    else if (e.type === 'tool_done') emit({ type: 'tool_done', id: e.id, ok: e.ok, chars: e.chars, ms: e.ms, error: e.error || '' });
  }
  return { http: 200, done };
}

// 질문 하나를 대화 에이전트에게 맡기고, 말로 전할 글과 화면에 보일 답을 같이 돌려준다
export async function delegate({ question, context = [], chatId = '', fresh = false, model = '', typed = false, delegationId = null, signal }, emit = () => {}) {
  const t0 = Date.now();
  let chat = okChatId(chatId) && !fresh ? { chatId, created: false } : await voiceChat({ fresh, signal });
  emit({ type: 'chat', chatId: chat.chatId, created: chat.created });
  const text = voicePrompt({ question, context, typed });
  const useModel = model || LIVE.agentModel;
  let out = await sendToAgent({ chatId: chat.chatId, text, model: useModel, signal }, emit);
  if (out.http === 404) {            // 대화가 사라졌으면 새로 만들어 한 번 더 한다
    chat = await voiceChat({ fresh: true, signal });
    emit({ type: 'chat', chatId: chat.chatId, created: true });
    out = await sendToAgent({ chatId: chat.chatId, text, model: useModel, signal }, emit);
  }
  if (!out.done) throw new Stop(out.http >= 400 && out.http < 500 ? out.http : 502, out.error || '대화 에이전트가 답 없이 끝났습니다', 'agent');
  const d = out.done;
  const answer = String(d.answer || '');
  const sources = Array.isArray(d.sources) ? d.sources : [];
  let spoken;
  if (!d.ok) {
    const say = d.authError ? '브레인을 찾는 에이전트의 로그인이 풀려 있어서 답을 가져오지 못했습니다.' : '브레인에서 답을 가져오지 못했습니다. 잠시 뒤에 다시 물어봐 주세요.';
    spoken = { text: say, chunks: [say], names: [], cut: false };
  } else spoken = toSpeech(answer, sources);
  if (!spoken.text) spoken = { text: '브레인에서 답을 찾지 못했습니다.', chunks: ['브레인에서 답을 찾지 못했습니다.'], names: [], cut: false };
  return {
    ok: !!d.ok, error: String(d.error || ''), authError: !!d.authError,
    delegationId, chatId: chat.chatId, question, typed,
    speech: spoken.text, chunks: spoken.chunks, cut: spoken.cut, sourceNames: spoken.names,
    answer, sources, tags: Array.isArray(d.tags) ? d.tags : [], read: Array.isArray(d.read) ? d.read : [], missing: Array.isArray(d.missing) ? d.missing : [], draft: Number(d.draft) || 0,
    // 읽기만 하는 차례다. wrote가 true로 오는 일은 없어야 한다. 에이전트가 승인을 청했으면 그 사실만 알린다(음성으로는 승인하지 못한다)
    wrote: !!d.wrote, request: d.request ? { id: String(d.request.id || ''), summary: String(d.request.summary || '') } : null,
    runId: String(d.runId || ''), model: String(d.model || ''), durationMs: Number(d.durationMs) || 0, costUsd: Number(d.costUsd) || 0, readChars: Number(d.readChars) || 0, answerChars: Number(d.answerChars) || 0,
    tookMs: Date.now() - t0,
  };
}

const h = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);
const short = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

// server.js가 한 줄로 부른다. 여기서는 주소만 건다(파일을 읽거나 밖을 부르는 일은 요청이 올 때 한다)
export function mountLive(app) {
  app.get('/api/live/status', h(async (req, res) => {
    const st = await liveStatus();
    if (!st.ok) console.error('[실시간 음성] 키를 쓸 수 없음:', st.code, st.upstream ? `${st.upstream.status} ${st.upstream.type} ${st.upstream.code}` : '');
    res.json(st);
  }));

  // 브라우저가 만든 WebRTC 제안(SDP)을 받아 OpenAI에 세션을 만들고, SDP 답과 세션 id를 돌려준다. 키는 서버에만 있다
  app.post('/api/live/session', h(async (req, res) => {
    const sdp = typeof req.body?.sdp === 'string' ? req.body.sdp : '';
    if (!sdp.trim().startsWith('v=') || sdp.length > 64 * 1024) { res.status(400).json({ error: 'WebRTC 제안(SDP)을 sdp에 실어 보내 주세요', code: 'bad_sdp' }); return; }
    const up = await callOpenAI('/v1/live/sessions', { session: sessionConfig(), transport: { type: 'webrtc', sdp } });
    const answer = up.ok ? up.json?.transport?.sdp : '';
    if (!up.ok || typeof answer !== 'string' || !answer) {
      const f = up.ok ? { http: 502, code: 'upstream', error: 'OpenAI가 SDP 답 없이 답했습니다', upstream: up.upstream } : failure(up);
      console.error('[실시간 음성] 세션을 열지 못함:', f.code, f.upstream ? `${f.upstream.status} ${f.upstream.type} ${f.upstream.code}` : '');
      res.status(f.http).json({ error: f.error, code: f.code, upstream: f.upstream });
      return;
    }
    res.status(201).json({ ok: true, sessionId: String(up.json?.session?.id || ''), sdp: answer, engine: LIVE.engine, model: LIVE.model, voice: LIVE.voice });
  }));

  // 음성 모델이 맡긴 질문(브라우저가 받아쓴 글로 만든다)을 대화 에이전트의 읽기만 하는 차례로 돌린다.
  // 답은 흘러나온다(한 줄에 JSON 하나). stream을 false로 보내면 끝난 뒤 JSON 하나로 답한다
  app.post('/api/live/delegate', h(async (req, res) => {
    const b = req.body || {};
    const question = short(b.question, 2000);
    if (!question) { res.status(400).json({ error: '물을 말이 없습니다', code: 'no_question' }); return; }
    if (b.chatId && !okChatId(b.chatId)) { res.status(400).json({ error: '대화 id가 맞지 않습니다', code: 'bad_chat' }); return; }
    const context = (Array.isArray(b.context) ? b.context : []).filter((c) => c && typeof c.text === 'string' && c.text.trim()).slice(-8).map((c) => ({ who: c.who === 'assistant' ? 'assistant' : 'user', text: short(c.text, 400) }));
    const args = { question, context, chatId: b.chatId ? String(b.chatId) : '', fresh: b.fresh === true, model: short(b.model, 64), typed: b.typed === true, delegationId: b.delegationId == null ? null : short(b.delegationId, 128) };
    const wantStream = b.stream !== false;
    const stop = new AbortController();
    let finished = false;
    // 브라우저가 닫히면 멈춘다(읽기만 하는 차례라 멈춰도 남는 것이 없다)
    res.on('close', () => { if (!finished) stop.abort(); });
    let started = false;
    const emit = (e) => {
      if (!wantStream || res.writableEnded || res.destroyed) return;
      if (!started) { started = true; res.status(200).set({ 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' }); res.flushHeaders(); }
      res.write(JSON.stringify(e) + '\n');
    };
    try {
      const out = await delegate({ ...args, signal: stop.signal }, emit);
      finished = true;
      if (!out.ok) console.error('[실시간 음성] 대화 에이전트가 답하지 못함:', out.authError ? '로그인이 풀림' : short(out.error, 120));
      if (wantStream) { emit({ type: 'done', ...out }); res.end(); } else res.json(out);
    } catch (err) {
      finished = true;
      if (stop.signal.aborted) { try { res.end(); } catch { /* 이미 닫힘 */ } return; }
      const known = err instanceof Stop;
      const error = known ? err.message : '브레인에 묻지 못했습니다';
      if (!known) console.error('[실시간 음성] 위임 실패:', err?.message || err);
      const say = '브레인에서 답을 가져오지 못했습니다. 잠시 뒤에 다시 물어봐 주세요.';
      if (started) { emit({ type: 'done', ok: false, error, code: known ? err.code : 'failed', delegationId: args.delegationId, question, speech: say, chunks: [say], answer: '', sources: [], tags: [] }); res.end(); } else res.status(known ? err.http : 502).json({ error, code: known ? err.code : 'failed' });
    }
  }));
}
