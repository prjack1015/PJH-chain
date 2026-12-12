// 지식 카드(3차, B4). 위키 쪽 하나나 대화의 답 하나를 한 장짜리 이미지로 만든다. OpenAI 이미지 API를 부른다.
//  - 이미지 파일은 PJH file의 인박스에, 그 이미지를 가리키는 글은 PJH md의 인박스에 둔다.
//  - 글의 머리말(made_from)에 무엇으로 만들었는지(위키 쪽의 경로)를 적는다. 근거 사슬이 카드 글에서 그 쪽으로 이어진다.
//  - 실행 기록(kind: card)과 활동 피드에 남긴다.
//
// 키: 환경 변수 PJH_OPENAI_ENV가 가리키는 파일(기본 ~/.config/pjh-chain/openai-image.env)을 부를 때마다 이 프로세스가 읽는다.
//     OPENAI_API_KEY의 값은 OpenAI로 가는 요청의 머리줄에만 실린다. 로그, 응답, 실행 기록, 활동 피드, 오류의 글 어디에도 남기지 않는다.
// 모델: 그 파일의 OPENAI_IMAGE_MODEL(빠른 시안은 OPENAI_IMAGE_MODEL_FAST). 없으면 /v1/models에서 이미지 모델을 찾아 새것을 쓴다.
// 돈이 드는 일이다. 한 번에 한 장만 만들고, 하루에 만드는 장수에 상한을 둔다(PJH_CARD_DAILY_MAX, 기본 20).
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { INBOX, Refused, extOf, locate, readText, stateDir, topFolder, writeNew } from './stores.js';
import { build, split, titleOf } from './frontmatter.js';
import { mask, scan } from './secrets.js';
import { safeTitle, today } from './intake.js';
import { saveCodeRun } from './agent.js';
import { getChat } from './chat.js';
import { record } from './activity.js';
import { forgetChain } from './chain.js';
import * as brain from './brain.js';

const ENV_DEFAULT = path.join(os.homedir(), '.config/pjh-chain/openai-image.env');
const envFile = () => (process.env.PJH_OPENAI_ENV || '').trim() || ENV_DEFAULT;
const envLabel = () => { const f = envFile(); return f.startsWith(os.homedir()) ? '~' + f.slice(os.homedir().length) : f; };
const DAILY_MAX = Math.max(1, Number(process.env.PJH_CARD_DAILY_MAX) || 20);
// OpenAI의 주소. 시험할 때만 이 컴퓨터 안의 흉내 서버로 바꿀 수 있다(PJH_OPENAI_BASE). 키가 밖의 다른 곳으로 가지 않게, 이 컴퓨터의 주소가 아니면 받지 않는다
function apiBase() {
  const given = (process.env.PJH_OPENAI_BASE || '').trim().replace(/\/+$/, '');
  if (!given) return 'https://api.openai.com';
  let u;
  try { u = new URL(given); } catch { throw new Refused(500, 'PJH_OPENAI_BASE가 주소가 아닙니다'); }
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)) throw new Refused(500, 'PJH_OPENAI_BASE는 시험용입니다. 이 컴퓨터의 주소(127.0.0.1)만 받습니다');
  return given;
}
export const SIZES = ['1024x1024', '1024x1536', '1536x1024'];
export const QUALITIES = ['low', 'medium', 'high', 'auto'];
const DEFAULT_SIZE = '1024x1024';
const DEFAULT_QUALITY = 'low';
const logFile = () => path.join(stateDir(), 'cards.jsonl');

// 키 파일을 읽는다. KEY=값 줄만 본다. 돌려주는 값은 이 파일 안에서만 쓴다
async function readEnv() {
  if (process.env.PJH_ENABLE_AI !== '1') throw new Refused(503, '예시 모드에서는 이미지 API를 사용하지 않습니다.');
  let raw;
  try { raw = await fs.readFile(envFile(), 'utf8'); } catch { throw new Refused(503, `이미지 생성에 쓸 키 파일을 찾지 못했습니다(${envLabel()}). 환경 변수 PJH_OPENAI_ENV로 자리를 알려 줄 수 있습니다`); }
  const out = {};
  for (const line of raw.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    let v = m[2].trim();
    if (v.length >= 2 && ((v[0] === '"' && v.endsWith('"')) || (v[0] === "'" && v.endsWith("'")))) v = v.slice(1, -1);
    else v = v.replace(/\s+#.*$/, '');
    out[m[1]] = v;
  }
  return out;
}
const okModel = (v) => typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,80}$/.test(v);
// 키가 어떤 꼴인지만 본다(값은 내주지 않는다). 1Password 참조나 빈 값이면 OpenAI에 보내기 전에 알려 준다
function keyKind(v) {
  const k = String(v ?? '');
  if (!k) return 'none';
  if (/^op:\/\//.test(k)) return 'op';
  if (/[\s"'`$<>]/.test(k) || /[^\x21-\x7e]/.test(k)) return 'odd';
  return /^sk-/.test(k) ? 'openai' : 'other';
}
const KEY_KINDS = { none: '값이 비어 있다', op: '1Password 참조(op://)다. 값이 아니라서 이 서버가 그대로 쓸 수 없다', odd: '빈칸이나 따옴표 같은 글자가 섞여 있다', openai: 'OpenAI 키의 꼴이다', other: 'sk-로 시작하지 않는다' };
function needKey(env) {
  const kind = keyKind(env.OPENAI_API_KEY);
  if (kind === 'none') throw new Refused(503, `키 파일(${envLabel()})에 OPENAI_API_KEY가 없습니다`);
  if (kind === 'op') throw new Refused(503, `키 파일(${envLabel()})의 OPENAI_API_KEY가 1Password 참조(op://)입니다. 이 서버는 값을 그대로 읽습니다. 서버를 op run으로 띄워 값을 넣어 주거나, 값이 든 파일을 PJH_OPENAI_ENV로 알려 주세요`);
  if (kind === 'odd') throw new Refused(503, `키 파일(${envLabel()})의 OPENAI_API_KEY에 빈칸이나 따옴표 같은 글자가 섞여 있습니다. 한 줄에 OPENAI_API_KEY=값 꼴로 적어 주세요`);
  return env.OPENAI_API_KEY;
}

// OpenAI의 오류 글은 그대로 옮기지 않는다. 키의 조각이 들어 있을 수 있다
// 키로 보이는 조각(sk-…로 시작하는 것, 길게 이어진 글자와 숫자)은 지우고 옮긴다
const scrub = (s) => mask(String(s ?? '')).replace(/\b(sk|sess|org|proj)-[^\s"'`.,)]+/gi, '‹가림›').replace(/[A-Za-z0-9_*-]{24,}/g, '‹가림›').replace(/\s+/g, ' ').trim().slice(0, 300);
function why(err) {
  const m = String(err?.cause?.code || err?.name || '');
  if (m === 'TimeoutError' || m === 'AbortError') return '시간 안에 답이 오지 않았습니다';
  if (/ENOTFOUND|EAI_AGAIN/.test(m)) return '주소를 찾지 못했습니다(네트워크를 확인하세요)';
  if (/ECONNREFUSED|ECONNRESET|UND_ERR/.test(m)) return '연결하지 못했습니다';
  return '요청을 보내지 못했습니다';
}
async function openai(pathname, key, { body = null, timeout = 180_000 } = {}) {
  let res;
  try {
    res = await fetch(apiBase() + pathname, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${key}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeout),
    });
  } catch (err) { throw new Refused(502, `OpenAI에 닿지 못했습니다: ${why(err)}`); }
  let json = null;
  try { json = await res.json(); } catch { /* JSON이 아닌 답 */ }
  if (res.status === 401 || res.status === 403) {
    // 이 답의 글에는 키의 조각이 들어 있을 수 있어 그대로 옮기지 않는다. 어떤 종류의 거절인지만 가려 알린다
    const said = String(json?.error?.message || '');
    const scopes = /missing scopes?:\s*([a-z0-9_.,\s-]+)/i.exec(said)?.[1]?.replace(/\s+/g, ' ').trim().slice(0, 120) || '';
    const kind = scopes || /insufficient permissions|not have (access|permission)|restricted/i.test(said) ? `이 키에는 이 일을 할 권한이 없습니다${scopes ? ` (없는 권한: ${scopes})` : ''}`
      : /incorrect api key|invalid api key|invalid_api_key/i.test(said + ' ' + String(json?.error?.code || '')) ? 'OpenAI가 이 키를 모른다고 합니다(틀렸거나 지워진 키)'
      : /organization|project/i.test(said) ? '이 키의 조직이나 프로젝트 설정 때문에 거절됐습니다' : 'OpenAI가 키를 받지 않았습니다';
    const told = scrub(said);
    const err = new Refused(502, `${kind} (${res.status}${json?.error?.code ? ', ' + scrub(json.error.code) : ''}). 키 파일(${envLabel()})의 OPENAI_API_KEY를 확인하세요${told ? `. OpenAI의 말: ${told}` : ''}`);
    err.api = { status: res.status, param: '', code: 'auth', scope: !!scopes || /insufficient permissions|not have (access|permission)|restricted/i.test(said) };
    throw err;
  }
  if (!res.ok) {
    const err = new Refused(502, `OpenAI가 ${res.status}로 답했습니다: ${scrub(json?.error?.message) || '까닭을 알려 주지 않았습니다'}`);
    err.api = { status: res.status, param: String(json?.error?.param || ''), code: String(json?.error?.code || '') };
    throw err;
  }
  return json;
}

// 이 키로 쓸 수 있는 이미지 모델. 새것이 먼저다
async function imageModels(key) {
  const j = await openai('/v1/models', key, { timeout: 30_000 });
  return (Array.isArray(j?.data) ? j.data : []).filter((m) => m && typeof m.id === 'string' && /image|dall-e/i.test(m.id) && okModel(m.id))
    .sort((a, b) => (Number(b.created) || 0) - (Number(a.created) || 0)).map((m) => ({ id: m.id, created: Number(m.created) || 0 }));
}

// 만들 수 있는 상태인지(키 파일이 있는지, 모델이 적혀 있는지). 키 값은 내주지 않는다. OpenAI를 부르지 않는다
export async function cardStatus() {
  try {
    const env = await readEnv();
    const kind = keyKind(env.OPENAI_API_KEY);
    const usable = kind === 'openai' || kind === 'other';
    return { ready: usable, why: usable ? '' : `키 파일(${envLabel()})의 OPENAI_API_KEY: ${KEY_KINDS[kind]}`, keyKind: kind, keyNote: KEY_KINDS[kind], envFile: envLabel(), vars: Object.keys(env).sort(), model: okModel(env.OPENAI_IMAGE_MODEL) ? env.OPENAI_IMAGE_MODEL : '', fastModel: okModel(env.OPENAI_IMAGE_MODEL_FAST) ? env.OPENAI_IMAGE_MODEL_FAST : '' };
  } catch (err) { return { ready: false, why: err instanceof Refused ? err.message : '키 파일을 읽지 못했습니다', envFile: envLabel(), model: '', fastModel: '' }; }
}
// 이 키로 쓸 수 있는 이미지 모델을 OpenAI에 물어본다(돈이 들지 않는다). 적어 둔 모델보다 새것이 있는지 같이 알려 준다
export async function cardModels() {
  const env = await readEnv();
  const available = await imageModels(needKey(env));
  const model = okModel(env.OPENAI_IMAGE_MODEL) ? env.OPENAI_IMAGE_MODEL : '';
  const mine = available.find((m) => m.id === model);
  return {
    model, fastModel: okModel(env.OPENAI_IMAGE_MODEL_FAST) ? env.OPENAI_IMAGE_MODEL_FAST : '',
    configuredExists: model ? !!mine : null,
    available: available.map((m) => ({ id: m.id, created: m.created ? new Date(m.created * 1000).toISOString().slice(0, 10) : '' })),
    newer: mine ? available.filter((m) => m.created > mine.created).map((m) => m.id) : [],
  };
}

// ---------- 무엇으로 만들지: 위키 쪽(브레인의 글)이나 대화의 답 ----------
const clean = (s) => String(s ?? '')
  .replace(/\s*\[(위키|원본|내 기록|웹)\s*:[^\]]*\]/g, '').replace(/\s*\[일반 지식\]/g, '').replace(/\s*\[\d\d §[^\]]*\]/g, '')
  .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/[*_`]/g, '').replace(/\s+/g, ' ').trim();
// 카드에 적을 만큼 줄인다. 그림 속 글자는 길수록 틀어진다
function shorten(s, max) {
  const t = clean(s);
  if ([...t].length <= max) return t;
  const cut = [...t].slice(0, max).join('');
  const at = Math.max(cut.lastIndexOf(' '), cut.lastIndexOf(','));
  return (at > max * 0.6 ? cut.slice(0, at) : cut).replace(/[\s,.·]+$/, '') + '…';
}
// 카드에 적을 핵심 한 줄. 글자 수로 자르지 않고 문장 단위로 끊는다. 카드의 문장이 끝까지 읽히게 하려는 것이다.
//  - 상한(soft) 안에 드는 문장까지만 적는다. 첫 문장이 상한 안이면 첫 문장만이다.
//  - 첫 문장이 상한을 넘으면 그 문장을 끝까지 적는다(넉넉한 상한 hard까지).
//  - 한 문장이 그것도 넘을 때만 쉼표나 이음말 뒤에서 끊고 줄임표를 붙인다.
export function cardLine(s, soft = 64, hard = 96) {
  const t = clean(s);
  const len = (x) => [...x].length;
  if (len(t) <= soft) return t;
  const parts = t.split(/(?<=[.?!。])\s+/).map((x) => x.trim()).filter(Boolean);
  let out = '';
  for (const part of parts) {
    const next = out ? `${out} ${part}` : part;
    if (len(next) > soft) break;
    out = next;
  }
  if (out) return out;
  const first = parts[0] || t;
  if (len(first) <= hard) return first;
  const head = [...first].slice(0, hard).join('');
  const cuts = [...head.matchAll(/[,，;]\s|(?<=[가-힣](?:고|며|지만|면서|는데))\s/g)].map((m) => m.index);
  const at = cuts.filter((i) => i > head.length * 0.4).pop();
  return (at ? head.slice(0, at) : head.replace(/\s+\S*$/, '')).replace(/[\s,，;·]+$/, '') + '…';
}
function sectionOf(body, name) {
  const m = new RegExp(`(^|\\n)## ${name}[^\\n]*\\n([\\s\\S]*?)(?=\\n## |$)`).exec(body);
  return m ? m[2] : '';
}
const listItems = (text) => [...String(text).matchAll(/^\s*(?:\d+\.|[-*])\s+(.+)$/gm)].map((m) => clean(m[1])).filter((t) => [...t].length >= 6);
const sentences = (text) => clean(String(text).replace(/^#+ .*$/gm, ' ').replace(/^>.*$/gm, ' ')).split(/(?<=[.?!다요])\s+/).map((t) => t.trim()).filter((t) => [...t].length >= 10);

async function fromDoc(p) {
  const loc = await locate(String(p || ''));
  if (loc.store !== 'PJHbrain' || !loc.exists || extOf(loc.logical) !== 'md') throw new Refused(400, '브레인의 글(위키 쪽)의 경로를 줍니다. 예: PJHbrain/10_knowledge/wiki/주제/쪽.md');
  if (loc.segs[0] === '30_private') throw new Refused(403, '30_private의 글로는 카드를 만들지 않습니다');
  const { text } = await readText(loc.logical);
  if (scan(text).count > 0) throw new Refused(400, '비밀값으로 보이는 곳이 있는 글로는 카드를 만들지 않습니다');
  const fm = split(text);
  let keys = listItems(sectionOf(fm.body, '핵심'));
  if (!keys.length) keys = listItems(fm.body);
  if (!keys.length) keys = sentences(fm.data.summary || fm.body);
  if (!keys.length) throw new Refused(400, '이 글에서 카드에 적을 핵심을 찾지 못했습니다');
  const title = clean(fm.data.title || titleOf(text, loc.segs[loc.segs.length - 1].replace(/\.md$/, '')));
  return { kind: 'doc', label: loc.logical, title, keys: keys.slice(0, 3), madeFrom: [loc.logical], status: String(fm.data.status || ''), type: String(fm.data.type || ''), chatId: '', answerRun: '' };
}
async function fromChat(chatId, runId) {
  const chat = await getChat(String(chatId || ''));
  if (!chat) throw new Refused(404, '없는 대화입니다');
  const all = chat.messages;
  let at = -1;
  for (let i = all.length - 1; i >= 0; i -= 1) {
    const m = all[i];
    if (m.role === 'agent' && m.ok && m.answer && (!runId || m.runId === runId)) { at = i; break; }
  }
  if (at < 0) throw new Refused(404, runId ? '그 실행의 답을 이 대화에서 찾지 못했습니다' : '이 대화에 카드로 만들 답이 없습니다');
  const msg = all[at];
  if (scan(msg.answer).count > 0) throw new Refused(400, '비밀값으로 보이는 곳이 있는 답으로는 카드를 만들지 않습니다');
  if ((msg.sources || []).some((x) => /^PJHbrain\/30_private\//.test(String(x?.path || ''))) || /\[내 기록\s*:\s*`?(PJHbrain\/)?30_private\//.test(msg.answer)) throw new Refused(403, '개인 기록 방(30_private)의 글로 답한 것으로는 카드를 만들지 않습니다');
  const asked = [...all.slice(0, at)].reverse().find((m) => m.role === 'user');
  const body = msg.answer.split(/\n-{3,}\n/)[0];
  // 답의 첫머리(물음에 바로 답한 문장)가 먼저다. 그다음이 목록의 줄이다. 답 자체가 아닌 덧붙임(초안 표시, 날짜 당부, 근거 설명)은 뺀다
  const aside = (t) => /draft|초안|확인하지 않|지금은 다를 수|인터넷 글이라|브레인에 없|일반 지식|^근거는|출처가 (분명|불분명)|덧붙|읽은 파일/.test(t);
  const lead = sentences(body.split(/\n\s*(?:[-*]|\d+\.)\s/)[0]);
  const keys = [...lead, ...listItems(body)].filter((t, i, arr) => !aside(t) && arr.indexOf(t) === i);
  if (!keys.length) throw new Refused(400, '이 답에서 카드에 적을 핵심을 찾지 못했습니다. title과 keys를 직접 줄 수 있습니다');
  const title = clean((asked?.text || chat.title || '답').split(/\r?\n/)[0].split(/[?？,.]/)[0]);
  const madeFrom = (msg.sources || []).filter((s) => s && s.exists && s.path).map((s) => s.path);
  return { kind: 'chat', label: `대화 「${chat.title}」의 답`, title, keys: keys.slice(0, 3), madeFrom, status: '', type: 'answer', chatId: chat.id, answerRun: msg.runId || '' };
}

// 이미지 모델에 줄 말. 카드에 적을 글자를 그대로 주고, 더하지도 바꾸지도 말라고 한다
export function cardPrompt({ title, keys, date }) {
  return [
    '한 장짜리 지식 카드 이미지를 만든다.',
    '모양: 평면 그래픽 디자인. 밝은 종이색 바탕에 진한 글자. 여백을 넉넉히 둔다. 장식은 제목 옆의 작은 그림 하나뿐이다. 사진, 사람 얼굴, 로고, 워터마크는 넣지 않는다.',
    '글자: 아래에 적은 한국어를 한 글자도 바꾸지 말고, 더하지도 빼지도 말고 그대로 또렷하게 적는다. 다른 글자나 영어 문장을 지어 넣지 않는다. 고딕체로 반듯하게 쓴다.',
    '',
    `맨 위에 가장 큰 글자로 제목: 「${title}」`,
    '그 아래에 번호를 붙여 차례대로:',
    ...keys.map((k, i) => `${i + 1}. ${k}`),
    `맨 아래에 작은 글자로: 지식 카드 · ${date}`,
  ].join('\n');
}

function imageKind(buf) {
  if (buf.length > 8 && buf[0] === 0x89 && buf.toString('latin1', 1, 4) === 'PNG') return { ext: 'png', name: 'PNG' };
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8) return { ext: 'jpg', name: 'JPEG' };
  if (buf.length > 12 && buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return { ext: 'webp', name: 'WebP' };
  return null;
}
const human = (n) => (n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');

async function cardLog(limit = 100) {
  let raw = '';
  try { raw = await fs.readFile(logFile(), 'utf8'); } catch { return []; }
  const out = [];
  for (const l of raw.split('\n')) { if (!l.trim()) continue; try { out.push(JSON.parse(l)); } catch { /* 깨진 줄 */ } }
  return out.reverse().slice(0, limit);
}
// 지식 카드의 목록. 같은 기록에 든 대화의 그림(type: image)은 뺀다
export async function listCards(limit = 100) { return (await cardLog(1000)).filter((c) => c.type !== 'image').slice(0, limit); }
// 대화에서 만든 그림의 목록
export async function listImages(limit = 100) { return (await cardLog(1000)).filter((c) => c.type === 'image').slice(0, limit); }

// 이미지 한 장을 OpenAI에서 받아 온다. 지식 카드와 대화의 그림이 같이 쓴다.
// into에는 쓴 모델과 크기, 품질, 토큰 수를 적어 준다(실패해도 어느 모델을 불렀는지 남게 먼저 적는다)
async function paint(prompt, into, { size, quality, fast = false }) {
  const env = await readEnv();
  const key = needKey(env);
  // 모델: 키 파일에 적힌 이름. 없으면 OpenAI에 물어 이미지 모델 가운데 새것을 쓴다
  const named = fast && okModel(env.OPENAI_IMAGE_MODEL_FAST) ? ['OPENAI_IMAGE_MODEL_FAST', env.OPENAI_IMAGE_MODEL_FAST] : okModel(env.OPENAI_IMAGE_MODEL) ? ['OPENAI_IMAGE_MODEL', env.OPENAI_IMAGE_MODEL] : null;
  if (named) { into.modelFrom = named[0]; into.model = named[1]; } else {
    const list = await imageModels(key);
    if (!list.length) throw new Refused(502, '이 키로 쓸 수 있는 이미지 모델을 찾지 못했습니다. 키 파일에 OPENAI_IMAGE_MODEL을 적어 주세요');
    into.modelFrom = '/v1/models'; into.model = list[0].id;
  }
  const ask = (withQuality) => openai('/v1/images/generations', key, { body: { model: into.model, prompt, n: 1, size, ...(withQuality ? { quality } : {}) } });
  let out;
  try { out = await ask(true); } catch (err) {
    // 품질 칸을 받지 않는 모델이면 그 칸을 빼고 한 번 더 한다(거절된 요청에는 돈이 들지 않는다)
    if (err.api?.status === 400 && /quality/i.test(err.api.param + ' ' + err.message)) { out = await ask(false); into.quality = ''; } else throw err;
  }
  const first = Array.isArray(out?.data) ? out.data[0] : null;
  let buf = null;
  if (first?.b64_json) buf = Buffer.from(first.b64_json, 'base64');
  else if (typeof first?.url === 'string' && /^https:\/\//.test(first.url)) {      // 주소로 돌려주는 모델이면 받아 온다
    const res = await fetch(first.url, { signal: AbortSignal.timeout(60_000) });
    if (!res.ok) throw new Refused(502, `만든 이미지를 받아 오지 못했습니다(${res.status})`);
    buf = Buffer.from(await res.arrayBuffer());
  }
  const kind = buf ? imageKind(buf) : null;
  if (!kind) throw new Refused(502, 'OpenAI가 이미지를 돌려주지 않았습니다');
  if (out.usage && typeof out.usage === 'object') into.usage = { input_tokens: Number(out.usage.input_tokens) || 0, output_tokens: Number(out.usage.output_tokens) || 0, total_tokens: Number(out.usage.total_tokens) || 0 };
  if (typeof out.size === 'string') into.size = out.size;
  if (typeof out.quality === 'string') into.quality = out.quality;
  return { buf, kind };
}
// 오늘 만든 장수(지식 카드와 대화의 그림을 같이 센다)
async function madeToday(day) {
  return (await cardLog(500)).filter((c) => c.ok && new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(new Date(c.at)) === day).length;
}

let busy = false;
// 카드 한 장을 만든다. from: { path } 또는 { chatId, runId }. opts: { size, quality, fast, title, keys }
// title과 keys를 주면 글에서 뽑은 것 대신 그것을 카드에 적는다(화면에서 본인이 고친 것)
export async function makeCard(from = {}, { size = '', quality = '', fast = false, title: askedTitle = '', keys: askedKeys = null } = {}) {
  const useSize = String(size || '').trim() || DEFAULT_SIZE;
  const useQuality = String(quality || '').trim() || DEFAULT_QUALITY;
  if (!/^\d{3,4}x\d{3,4}$/.test(useSize) && useSize !== 'auto') throw new Refused(400, '크기는 1024x1024처럼 적습니다');
  if (!QUALITIES.includes(useQuality)) throw new Refused(400, `품질은 ${QUALITIES.join(', ')} 가운데 하나입니다`);
  const src = from.path ? await fromDoc(from.path) : from.chatId ? await fromChat(from.chatId, from.runId) : null;
  if (!src) throw new Refused(400, '무엇으로 만들지 줍니다: { "path": "PJHbrain/…/쪽.md" } 또는 { "chatId": "…" }');
  if (typeof askedTitle === 'string' && clean(askedTitle)) src.title = clean(askedTitle);
  if (Array.isArray(askedKeys)) {
    const given = askedKeys.filter((k) => typeof k === 'string').map(clean).filter(Boolean).slice(0, 3);
    if (!given.length) throw new Refused(400, 'keys는 카드에 적을 핵심 한 가지에서 세 가지입니다');
    if (scan(given.join('\n') + '\n' + src.title).count > 0) throw new Refused(400, '비밀값으로 보이는 글자는 카드에 적지 않습니다');
    src.keys = given;
  }
  if (busy) throw new Refused(409, '지금 다른 카드를 만드는 중입니다. 끝난 뒤에 다시 합니다');
  const day = today();
  const made = await madeToday(day);
  if (made >= DAILY_MAX) throw new Refused(429, `오늘 만든 카드와 그림이 ${made}장입니다. 하루 상한(${DAILY_MAX}장)에 닿았습니다(PJH_CARD_DAILY_MAX)`);

  busy = true;
  const t0 = Date.now();
  const title = shorten(src.title, 28);
  const keys = src.keys.map((k) => cardLine(k));
  const prompt = cardPrompt({ title, keys, date: day });
  const card = { title, keys, from: src.kind, fromLabel: src.label, madeFrom: src.madeFrom, chatId: src.chatId, answerRun: src.answerRun, model: '', modelFrom: '', size: useSize, quality: useQuality, image: '', note: '', bytes: 0, format: '', usage: null, runId: '', durationMs: 0 };
  let error = '';
  let status = 500;
  try {
    const { buf, kind } = await paint(prompt, card, { size: useSize, quality: useQuality, fast });

    // 이미지는 PJH file의 인박스에, 가리키는 글은 PJH md의 인박스에
    const fileInbox = await topFolder('PJHfile', INBOX);
    const mdInbox = await topFolder('PJHmd', INBOX);
    if (!fileInbox || !mdInbox) throw new Refused(500, 'PJH file이나 PJH md에 인박스가 없습니다');
    const stem = `${day}-${safeTitle(title.replace(/…/g, ''), 40)} 지식 카드`;
    const kept = await writeNew(fileInbox, `${stem}.${kind.ext}`, buf);
    card.image = kept.logical; card.bytes = buf.length; card.format = kind.name;
    const pages = [];
    for (const p of src.madeFrom) {
      let st = '';
      try { st = String(split((await readText(p)).text).data.status || ''); } catch { /* 읽지 못한 글 */ }
      pages.push(`- \`${p}\`${st ? ` (status: ${st}${st === 'draft' ? '. 본인이 확인하지 않은 정리' : ''})` : ''}`);
    }
    const fence = prompt.includes('```') ? '````' : '```';
    const text = build({ source: kept.logical, date: day, kind: '지식 카드', status: '받음', made_from: src.madeFrom, made_by: `PJH chain의 이미지 생성 (OpenAI ${card.model})`, ...(src.chatId ? { made_in_chat: src.chatId } : {}) })
      + `\n# ${title} 지식 카드\n\n`
      + `- 이미지: \`${kept.logical}\` (${kind.name} · ${human(buf.length)} · ${card.size})\n- 만든 날: ${day}\n- 무엇으로 만들었나: ${src.kind === 'chat' ? src.label : '브레인의 글'}\n`
      + `- AI가 만든 그림이다(OpenAI ${card.model}). 글자가 틀리게 그려질 수 있다. 내용의 근거는 아래 글이고, 이 그림이 아니다.\n\n`
      + `## 무엇으로 만들었나\n\n${pages.length ? pages.join('\n') : '- 답이 근거로 댄 브레인의 글이 없다'}\n\n`
      + `## 카드에 적으라고 준 글\n\n제목: ${title}\n\n${keys.map((k, i) => `${i + 1}. ${k}`).join('\n')}\n\n`
      + `## 이미지 모델에 준 말\n\n${fence}text\n${prompt}\n${fence}\n`;
    const note = await writeNew(mdInbox, `${stem}.md`, text);
    card.note = note.logical;
    brain.bust();
    forgetChain();
  } catch (err) {
    error = err instanceof Refused ? err.message : '카드를 만들지 못했습니다';
    status = err instanceof Refused ? err.status : 500;
    if (!(err instanceof Refused)) console.error('[지식 카드]', scrub(err?.message));
  } finally { busy = false; }
  card.durationMs = Date.now() - t0;
  const ok = !error;
  try {
    card.runId = await saveCodeRun({
      kind: 'card', label: title, ok, error, startedAt: t0,
      meta: { by: 'me', write: false, from: src.kind, madeFrom: src.madeFrom, chatId: src.chatId, model: card.model, size: card.size, quality: card.quality, image: card.image, note: card.note, usage: card.usage },
      preview: ok ? `지식 카드를 만들었다: ${card.image}` : error,
    });
  } catch { /* 기록을 못 남겨도 결과는 돌려준다 */ }
  try {
    await fs.mkdir(stateDir(), { recursive: true });
    await fs.appendFile(logFile(), JSON.stringify({ at: Date.now(), ok, error, title, keys, from: src.kind, madeFrom: src.madeFrom, chatId: src.chatId, image: card.image, note: card.note, model: card.model, size: card.size, quality: card.quality, bytes: card.bytes, runId: card.runId, durationMs: card.durationMs }) + '\n', 'utf8');
  } catch { /* 기록을 못 남겨도 결과는 돌려준다 */ }
  await record({
    actor: 'code', who: card.model ? `OpenAI ${card.model}` : 'OpenAI 이미지', type: 'card', doc: card.note || src.madeFrom[0] || '', runId: card.runId, chatId: src.chatId,
    text: ok ? `지식 카드를 만듦: ${title}` : `지식 카드를 만들지 못함: ${title}`, result: ok ? 'ok' : 'fail',
    detail: ok ? `이미지 ${card.image} · ${card.size}${card.quality ? ' · ' + card.quality : ''} · ${human(card.bytes)}` : error,
  });
  if (!ok) { const err = new Refused(status, error); err.runId = card.runId; throw err; }
  return card;
}

// ---------- 대화에서 그림 만들기 (chain 도구 make_image) ----------
// 본인이 대화에서 만들어 달라고 한 그림 한 장이다. 지식 카드처럼 글자를 그려 넣는 카드가 아니다.
//  - 이미지는 PJH file의 인박스에, 그것을 가리키는 글은 PJH md의 인박스에 둔다. 글에는 본인이 한 말, 그림을 설명한 글, 대화의 ID를 적는다.
//  - 브레인에는 쓰지 않는다. 그래서 확인 모드의 읽기만 하는 차례에도 승인 없이 된다.
//  - 지식 카드와 같은 하루 상한을 같이 센다. 실행 기록(kind: image)과 활동 피드에 남긴다.
const IMAGE_QUALITY = QUALITIES.includes(String(process.env.PJH_IMAGE_QUALITY || '').trim()) ? String(process.env.PJH_IMAGE_QUALITY).trim() : DEFAULT_QUALITY;
export async function makeImage({ prompt, size = '', title = '', chatId = '', said = '' } = {}) {
  const text = String(prompt ?? '').replace(/\s+/g, ' ').trim().slice(0, 1500);
  if ([...text].length < 2) throw new Refused(400, '어떤 그림인지 설명하는 글(prompt)을 준다');
  if (scan(text).count > 0) throw new Refused(400, '비밀값으로 보이는 글자가 있어 그림을 만들지 않는다');
  const useSize = String(size || '').trim() || DEFAULT_SIZE;
  if (!SIZES.includes(useSize)) throw new Refused(400, `크기(size)는 ${SIZES.join(', ')} 가운데 하나다. 비우면 ${DEFAULT_SIZE}`);
  if (busy) throw new Refused(409, '지금 다른 그림을 만드는 중이다. 끝난 뒤에 다시 한다');
  const day = today();
  const made = await madeToday(day);
  if (made >= DAILY_MAX) throw new Refused(429, `오늘 만든 카드와 그림이 ${made}장이다. 하루 상한(${DAILY_MAX}장)에 닿았다(PJH_CARD_DAILY_MAX)`);

  busy = true;
  const t0 = Date.now();
  const name = shorten(clean(title) || text, 24).replace(/…$/, '');
  const spoken = mask(String(said ?? '')).trim().slice(0, 600);
  const img = { title: name, prompt: text, chatId: String(chatId || ''), model: '', modelFrom: '', size: useSize, quality: IMAGE_QUALITY, image: '', note: '', bytes: 0, format: '', usage: null, runId: '', durationMs: 0 };
  let error = '';
  let status = 500;
  try {
    const { buf, kind } = await paint(text, img, { size: useSize, quality: IMAGE_QUALITY });
    const fileInbox = await topFolder('PJHfile', INBOX);
    const mdInbox = await topFolder('PJHmd', INBOX);
    if (!fileInbox || !mdInbox) throw new Refused(500, 'PJH file이나 PJH md에 인박스가 없습니다');
    const stem = `${day}-${safeTitle(name, 40)} 그림`;
    const kept = await writeNew(fileInbox, `${stem}.${kind.ext}`, buf);
    img.image = kept.logical; img.bytes = buf.length; img.format = kind.name;
    const fence = text.includes('```') ? '````' : '```';
    const body = build({ source: kept.logical, date: day, kind: '그림', status: '받음', made_by: `PJH chain의 이미지 생성 (OpenAI ${img.model})`, ...(img.chatId ? { made_in_chat: img.chatId } : {}) })
      + `\n# ${name} 그림\n\n`
      + `- 이미지: \`${kept.logical}\` (${kind.name} · ${human(buf.length)} · ${img.size})\n- 만든 날: ${day}\n`
      + `- AI가 만든 그림이다(OpenAI ${img.model}). 본인이 PJH chain의 대화에서 만들어 달라고 했다. 실제 사진이나 자료가 아니다.\n\n`
      + (spoken ? `## 본인이 한 말\n\n${spoken.split('\n').map((l) => `> ${l}`.trimEnd()).join('\n')}\n\n` : '')
      + `## 그림을 설명한 글 (이미지 모델에 준 말)\n\n${fence}text\n${text}\n${fence}\n\n`
      + `## 온 곳\n\n- ${img.chatId ? `PJH chain 대화 \`${img.chatId}\`` : 'PJH chain의 대화'} (${day})\n`;
    const note = await writeNew(mdInbox, `${stem}.md`, body);
    img.note = note.logical;
    brain.bust();
    forgetChain();
  } catch (err) {
    error = err instanceof Refused ? err.message : '그림을 만들지 못했습니다';
    status = err instanceof Refused ? err.status : 500;
    if (!(err instanceof Refused)) console.error('[그림 만들기]', scrub(err?.message));
  } finally { busy = false; }
  img.durationMs = Date.now() - t0;
  const ok = !error;
  try {
    img.runId = await saveCodeRun({
      kind: 'image', label: name, ok, error, startedAt: t0,
      meta: { by: 'agent', write: false, chatId: img.chatId, model: img.model, size: img.size, quality: img.quality, image: img.image, note: img.note, prompt: text, usage: img.usage },
      preview: ok ? `그림을 만들었다: ${img.image}` : error,
    });
  } catch { /* 기록을 못 남겨도 결과는 돌려준다 */ }
  try {
    await fs.mkdir(stateDir(), { recursive: true });
    await fs.appendFile(logFile(), JSON.stringify({ at: Date.now(), type: 'image', ok, error, title: name, prompt: text, chatId: img.chatId, image: img.image, note: img.note, model: img.model, size: img.size, quality: img.quality, bytes: img.bytes, runId: img.runId, durationMs: img.durationMs }) + '\n', 'utf8');
  } catch { /* 기록을 못 남겨도 결과는 돌려준다 */ }
  await record({
    actor: 'agent', who: img.model ? `OpenAI ${img.model}` : 'OpenAI 이미지', type: 'image', doc: img.note, runId: img.runId, chatId: img.chatId,
    text: ok ? `그림을 만듦: ${name}` : `그림을 만들지 못함: ${name}`, result: ok ? 'ok' : 'fail',
    detail: ok ? `이미지 ${img.image} · ${img.size}${img.quality ? ' · ' + img.quality : ''} · ${human(img.bytes)}` : error,
  });
  if (!ok) { const err = new Refused(status, error); err.runId = img.runId; throw err; }
  return img;
}
