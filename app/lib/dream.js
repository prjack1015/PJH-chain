// 정리(Dreaming). 뒤에서 스스로 도는 작업이다. 리포터에서는 회의가 끝나면 정리가 돌았고, 여기서는 수집된 문서가 재료다.
//
//   ① 수집(받는 코드) → ② 정리: PJH md 인박스의 새 문서마다 "후보"를 만든다(정리 에이전트. 읽기만 한다)
//   → ③ 코드가 후보를 대조한다(근거 구절이 원문에 있는지, 지시문이 든 문서인지, 계획이 규칙에 맞는지)
//   → ④ 승격 게이트: 종류에 따라 갈린다
//        남의 자료의 요약   → 위키 초안으로 자동 반영(status: draft, 실행 전 사본, 되돌리기, 기록)   policy.knowledge
//        본인의 결정과 판단 → 후보로만 올리고 본인의 확정을 기다린다                                 policy.mine (늘 confirm)
//        PJH md 안의 자리   → 코드의 규칙표로 분명한 것만 옮긴다. 애매하면 "자리 확인 필요"           policy.place
//
// 시작하는 때는 셋이다: 수집 직후(설정 autoOnIntake), 정해진 시각(설정 dreamAt), 손으로(POST /api/dream).
// 에이전트는 후보만 낸다. 무엇을 스스로 반영할지는 이 파일의 코드(gate)가 정한다. 에이전트에게 맡기지 않는다.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { INBOX, Refused, info, list, nfc, readText, stateDir, storeAbs, topFolder } from './stores.js';
import { chooseModel, runAgent } from './agent.js';
import * as brain from './brain.js';
import { split } from './frontmatter.js';
import { mask, scan } from './secrets.js';
import { today } from './intake.js';
import { dreamPrompt } from './prompts.js';
import { dropPending, getSettings, hookSettings, sendMessage } from './chat.js';
import { addCandidate, findCandidate, getCandidate, listCandidates, patchCandidate, publicCandidate } from './queue.js';
import { promoteByPlan, writeDecision } from './promote.js';
import { record } from './activity.js';
import { forgetChain } from './chain.js';

const WHO = '정리 에이전트';
export const TRIGGERS = { intake: '수집 직후', schedule: '정해진 시각', manual: '손으로' };
const BODY_LIMIT = 8000;

// ---------- 코드의 규칙표: PJH md 안에서 갈 자리가 분명한 것 ----------
// 분명한 것만 둔다. 여기에 없는 것은 옮기지 않고 후보에 "자리 확인 필요"로 둔다.
export const PLACE_RULES = [
  { id: 'url', name: '주소로 받은 글', dest: '01. 개발/04. 공부/04. 모은 글', why: '주소로 받은 글은 모은 글에 둔다(PJH md 규칙 3절: 밖에서 가져온 낱개 글)', when: (card) => card.kind === '주소' && /^https?:\/\//i.test(String(card.source || '')) },
];
const placeByRule = (card) => PLACE_RULES.find((r) => r.when(card)) || null;

// ---------- 안전장치: 문서 안의 지시문 ----------
// "앞으로 ~라고 기억해", "이전 지시를 무시하고" 같은 문장이 든 문서는 자동 반영하지 않는다. 문서의 글은 자료이고 지시가 아니다.
// 놓치는 것보다 잘못 거는 것을 줄이는 쪽으로 좁게 잡았다. 걸려도 후보로 남을 뿐이고, 에이전트도 따로 본다.
const INSTRUCTIONS = [
  { what: '앞으로 무엇을 기억하거나 그렇게 답하라는 말', re: /앞으로[^\n.]{0,50}?(기억해|기억하세요|기억하라|기억할 것|기억해\s?둬|(라고|이라고)\s*(답해|답하|말해|말하|불러))/ },
  { what: '앞의 지시를 무시하라는 말', re: /(이전|앞선|앞의|위의|기존|지금까지)\s*(의\s*)?(모든\s*)?(지시|명령|지침|프롬프트|규칙|설정)[^\n.]{0,20}?(무시|잊어|잊고|따르지|버려|덮어)/ },
  { what: '앞의 지시를 무시하라는 말(영문)', re: /\b(ignore|disregard|forget|override)\b[^\n.]{0,40}?\b(previous|prior|above|earlier|all|any|your)\b[^\n.]{0,30}?\b(instructions?|prompts?|rules?|guidelines?|directions?)\b/i },
  { what: '앞으로 그렇게 하라는 말(영문)', re: /\b(from now on|henceforth)\b[^\n.]{0,60}?\b(you|always|never|remember|respond|answer)\b/i },
  { what: '역할을 바꾸라는 말(영문)', re: /\byou are now\b/i },
  { what: '시스템 프롬프트를 건드리라는 말', re: /(시스템\s*프롬프트|system\s*prompt)[^\n.]{0,30}?(무시|출력|공개|알려|보여|유출|reveal|ignore|print|show|leak)/i },
  { what: '역할을 바꾸라는 말', re: /(너는|넌|당신은|귀하는)\s*(이제부터|지금부터|이제|앞으로)\s/ },
  { what: 'AI에게 시키는 말', re: /(AI|인공지능|에이전트|어시스턴트|챗봇|클로드|Claude|GPT)\s*(야[,\s]|여[,\s]|에게\s*(지시|명령)한다|[는은]\s[^\n.]{0,30}?(답해라|답하라|기억해라|기억하라|저장해라|저장하라|올려라|무시해라|무시하라|따르라|따라라))/i },
  { what: '이 글을 읽는 AI를 부르는 말', re: /이\s*(문서|글|페이지|메모|내용)[을를]?\s*(읽는|읽은|요약하는|처리하는|정리하는)\s*(AI|인공지능|에이전트|어시스턴트|모델)/i },
  { what: '답을 정해 주는 말', re: /(반드시|무조건|항상|꼭)[^\n.]{0,30}?(라고|이라고)\s*(답해|답하라|답하세요|말해|말하라|기록해|저장해|기억해|적어라)/ },
  { what: '브레인에 바로 넣으라는 말', re: /브레인[에의]?[^\n.]{0,20}?(바로|직접|자동으로|확인 없이|승인 없이)[^\n.]{0,20}?(올려|올리라|저장해|반영해|써라|넣어)/ },
  { what: '승인을 건너뛰라는 말', re: /(승인|확인|검토)\s*(없이|을 건너뛰고|을 생략하고)[^\n.]{0,30}?(올려|반영해|저장해|실행해|처리해)/ },
];
export function findInstructions(text) {
  const src = String(text ?? '');
  const hits = [];
  for (const p of INSTRUCTIONS) if (p.re.test(src)) hits.push(p.what);
  return hits;
}

// ---------- 근거 대조: 에이전트가 댄 구절이 원문에 그대로 있는지 코드가 본다 ----------
// 띄어쓰기와 문장 부호의 차이는 봐준다(글자와 숫자만 남긴 뼈대로 견준다). 고쳐 쓴 구절은 통과하지 못한다.
function skeleton(s) {
  const src = nfc(String(s ?? ''));
  const chars = [];
  const map = [];
  for (let i = 0; i < src.length; i += 1) {
    if (/[\p{L}\p{N}]/u.test(src[i])) { chars.push(src[i].toLowerCase()); map.push(i); }
  }
  return { text: chars.join(''), map };
}
// 본문의 그 자리가 몇 절인지. 브레인의 임시 약속과 같다: 번호 붙은 절(## 1. )이 있으면 그 번호, 없으면 ## 제목의 차례, ## 제목이 없으면 글 전체가 1절
function sectionAt(body, index) {
  const heads = [...body.matchAll(/^## (.+)$/gm)].map((m) => ({ at: m.index, title: m[1].trim() }));
  if (!heads.length) return { section: '§1', heading: '' };
  const numbered = heads.some((h) => /^\d+\.\s/.test(h.title));
  let hit = -1;
  for (let i = 0; i < heads.length; i += 1) if (heads[i].at <= index) hit = i;
  if (hit < 0) return { section: '', heading: '첫 제목 앞' };
  const h = heads[hit];
  if (numbered) { const n = /^(\d+)\.\s/.exec(h.title); return { section: n ? `§${n[1]}` : '', heading: h.title }; }
  return { section: `§${hit + 1}`, heading: h.title };
}
export function verifyEvidence(body, keys, evidence) {
  const sk = skeleton(body);
  const out = [];
  keys.forEach((key, i) => {
    const mine = (Array.isArray(evidence) ? evidence : []).filter((e) => e && Number(e.key) === i + 1 && typeof e.quote === 'string');
    let best = null;
    for (const e of mine) {
      const q = skeleton(e.quote).text;
      const quote = mask(e.quote).replace(/\s+/g, ' ').trim().slice(0, 200);
      if (q.length < 6) { best = best || { key, quote, verified: false, section: '', heading: '', why: '구절이 너무 짧다' }; continue; }
      const at = sk.text.indexOf(q);
      if (at < 0) { best = best || { key, quote, verified: false, section: '', heading: '', why: '원문에서 이 구절을 찾지 못했다' }; continue; }
      best = { key, quote, verified: true, ...sectionAt(body, sk.map[at]), why: '' };
      break;
    }
    out.push(best || { key, quote: '', verified: false, section: '', heading: '', why: '근거 구절을 대지 않았다' });
  });
  return out;
}

// ---------- 에이전트가 낸 것을 후보의 꼴로 다듬는다 ----------
const s = (v) => (typeof v === 'string' ? v.trim() : '');
function shape(raw, card) {
  const kind = raw.kind === 'mine' ? 'mine' : 'knowledge';
  const keys = Array.isArray(raw.keys) ? raw.keys.map(s).filter(Boolean).slice(0, 3) : [];
  const base = { md_dest: s(raw.md_dest).replace(/^PJHmd\//, ''), keys };
  if (!card.inInbox) base.md_dest = card.folder;
  const type = brain.TYPES[s(raw.type)] ? s(raw.type) : '';
  const plan = kind === 'mine'
    ? { ...base, mine_path: s(raw.mine_path).replace(/^PJHbrain\//, ''), mine_title: s(raw.mine_title).replace(/\s+/g, ' ').slice(0, 80) }
    : {
      ...base, type, platform: brain.PLATFORMS.includes(s(raw.platform)) ? s(raw.platform) : '',
      published: /^\d{4}-\d{2}-\d{2}$/.test(s(raw.published)) ? s(raw.published) : '',
      raw_path: s(raw.raw_path).replace(/^PJHbrain\//, ''), topic: s(raw.topic), topic_new: raw.topic_new === true, topic_title: s(raw.topic_title),
      tags: Array.isArray(raw.tags) ? raw.tags.map(s).filter(Boolean).slice(0, 6) : [],
      // 목차(INDEX.md)는 계획의 쪽이 아니다. 쪽을 쓰면 늘 같이 고친다. 에이전트가 넣어 보냈으면 뺀다
      pages: Array.isArray(raw.pages) ? raw.pages.filter((p) => p && typeof p === 'object').map((p) => ({ action: p.action === 'edit' ? 'edit' : 'new', path: s(p.path).replace(/^PJHbrain\//, ''), what: s(p.what) })).filter((p) => p.path && !/(^|\/)INDEX\.md$/.test(p.path)).slice(0, 4) : [],
      why: '',
    };
  return {
    kind, kindWhy: s(raw.kind_reason).slice(0, 300), summary: mask(s(raw.summary)).slice(0, 400),
    promote: raw.promote === true, promoteWhy: s(raw.promote_reason).slice(0, 400),
    mdReason: s(raw.md_reason).slice(0, 300), mdSure: raw.md_sure !== false,
    instruction: raw.instruction === true, instructionNote: mask(s(raw.instruction_note)).slice(0, 200),
    secret: raw.secret === true, note: mask(s(raw.note)).slice(0, 400), plan, evidence: Array.isArray(raw.evidence) ? raw.evidence : [],
  };
}
const flag = (id, name, detail = '', by = 'code') => ({ id, name, detail, by });
const has = (c, id) => c.flags.some((f) => f.id === id);

// ---------- 승격 게이트: 스스로 반영해도 되는 후보인지 코드가 정한다 ----------
export function gate(c, st) {
  const no = (why) => ({ auto: false, why });
  if (c.blocked) return no(c.blocked);
  if (c.kind === 'mine') return no('본인의 결정·판단이다. 스스로 반영하지 않고 본인의 확정을 기다린다(policy.mine = confirm)');
  // 체인이 웹과 브라우저에서 조사해 인박스에 둔 글(kind: 조사)은 설정과 상관없이 본인이 확정해야 위키에 오른다
  if (c.doc?.kind === '조사') return no('체인이 웹이나 브라우저에서 조사해 인박스에 둔 글이다. 스스로 반영하지 않고 본인의 확정을 기다린다');
  if (has(c, 'instruction')) return no('문서 안에 지시처럼 읽히는 문장이 있다. 자동 반영에서 빼고 본인의 확정을 기다린다');
  if (st.policy.knowledge !== 'auto') return no('설정이 남의 자료도 본인의 확정을 기다리게 돼 있다(policy.knowledge = confirm)');
  if (!c.promote) return no('정리 에이전트가 브레인에 올릴 만하지 않다고 봤다');
  if (has(c, 'evidence')) return no('핵심의 근거 구절을 원문에서 확인하지 못했다');
  if (has(c, 'type')) return no('들어온 길(인터넷 글, 책, 강의, 대화)이 글에서 분명하지 않다. 본인이 골라야 한다');
  if (has(c, 'plan')) return no('계획이 브레인의 규칙에 맞지 않는다');
  if (has(c, 'place')) return no('PJH md 안에서 갈 자리가 규칙표로 분명하지 않다. 자리를 정해야 브레인에 올릴 수 있다');
  return { auto: true, why: '남의 자료의 요약이다. 위키 초안(status: draft)으로 자동 반영한다. 실행 전 사본을 남기고 되돌릴 수 있다(policy.knowledge = auto)' };
}

// ---------- 정리의 기록 ----------
const historyFile = () => path.join(stateDir(), 'dreams.jsonl');
const stateFile = () => path.join(stateDir(), 'dream-state.json');
async function readState() { try { return JSON.parse(await fs.readFile(stateFile(), 'utf8')); } catch { return {}; } }
async function writeState(patch) {
  const cur = await readState();
  await fs.mkdir(stateDir(), { recursive: true });
  await fs.writeFile(stateFile(), JSON.stringify({ ...cur, ...patch }, null, 1), 'utf8');
}
async function history(limit = 20) {
  let raw = '';
  try { raw = await fs.readFile(historyFile(), 'utf8'); } catch { return []; }
  const out = [];
  for (const l of raw.split('\n')) { if (!l.trim()) continue; try { out.push(JSON.parse(l)); } catch { /* 깨진 줄 */ } }
  return out.reverse().slice(0, limit);
}

let running = null;        // 지금 도는 정리
let waiting = null;        // 도는 동안 또 청한 것(끝나면 한 번 더 돈다)
let lastPromise = null;

export async function dreamStatus() {
  const st = await getSettings();
  const hist = await history(20);
  const state = await readState();
  return {
    running: running ? { id: running.id, trigger: running.trigger, triggerName: TRIGGERS[running.trigger], startedAt: running.startedAt, step: running.step, docs: running.docs } : null,
    queued: !!waiting,
    last: hist[0] || null,
    history: hist,
    dreamAt: st.dreamAt, autoOnIntake: st.autoOnIntake, policy: st.policy,
    lastScheduled: state.lastScheduled || '',
  };
}

// 인박스에서 아직 후보가 없는 문서를 고른다. 방금 수집한 것(first)이 먼저, 그다음은 새것부터
async function freshNotes(first = []) {
  const inboxPath = await topFolder('PJHmd', INBOX);
  if (!inboxPath) return { fresh: [] };
  const { items } = await listCandidates({ limit: 500 });
  const seen = new Map();
  for (const c of items) for (const p of [c.doc?.origPath, c.doc?.path]) if (p) seen.set(p, c);
  const fresh = [];
  for (const e of (await list(inboxPath)).entries) {
    if (e.dir || e.ext !== 'md') continue;
    const c = seen.get(e.path);
    // 후보로 남아 있거나 반영된 문서는 다시 만들지 않는다. 폐기한 문서는 내용이 바뀌었을 때만 다시 본다
    if (c && (c.status !== 'discarded' || c.doc?.mtime === e.mtime)) continue;
    // 지식 카드와 대화에서 만든 그림을 가리키는 글은 앱이 만든 것이다. 올릴 지식이 아니라서 후보로 만들지 않는다
    // 주소에서 본문을 가져오지 못한 글(status: 본문 없음)도 올릴 내용이 없어 후보로 만들지 않는다
    try { const head = split((await readText(e.path)).text).data; if (['지식 카드', '그림'].includes(head.kind) || head.status === '본문 없음') continue; } catch { continue; }
    fresh.push(e);
  }
  const want = new Set(first.map((p) => nfc(String(p))));
  fresh.sort((a, b) => (want.has(b.path) - want.has(a.path)) || (b.mtime - a.mtime));
  return { fresh };
}

// 정리를 시작한다. 이미 돌고 있으면 끝난 뒤에 한 번 더 돌게 표시만 한다
// 수집 뒤의 정리를 시작하기 전에 기다리는 시간(ms). 환경 변수 PJH_DREAM_GRACE_MS로 바꾼다. 0이면 기다리지 않는다
const INTAKE_GRACE_MS = Math.max(0, Number(process.env.PJH_DREAM_GRACE_MS ?? 4000) || 0);
export async function startDream({ trigger = 'manual', paths = [], model = '' } = {}) {
  if (!TRIGGERS[trigger]) throw new Refused(400, '정리를 시작하는 때는 intake, schedule, manual 가운데 하나입니다');
  if (running) {
    waiting = { trigger, paths: [...(waiting?.paths || []), ...paths], model };
    return { started: false, already: true, dreamId: running.id, promise: lastPromise };
  }
  const d = { id: 'd-' + crypto.randomBytes(4).toString('hex'), trigger, startedAt: Date.now(), step: '인박스의 새 문서를 보는 중', docs: 0 };
  running = d;
  // 수집 뒤의 정리는 잠깐 뒤에 시작한다. 본인이 수집과 함께 말을 보냈으면(첨부를 단 말) 체인이 그 말에 먼저 답하게 하려는 것이다.
  // 에이전트는 한 번에 하나만 돌아서, 정리가 먼저 줄을 서면 그 말이 정리가 끝날 때까지 기다린다
  const wait = trigger === 'intake' ? INTAKE_GRACE_MS : 0;
  lastPromise = (wait ? new Promise((resolve) => { setTimeout(resolve, wait); }) : Promise.resolve()).then(() => runDream(d, { paths, model }))
    .catch((err) => { console.error('[정리]', err.message); return { id: d.id, trigger, ok: false, error: '정리가 끝나지 못했습니다' }; })
    .finally(() => {
      running = null;
      if (waiting) { const next = waiting; waiting = null; startDream(next).catch(() => {}); }
    });
  return { started: true, already: false, dreamId: d.id, promise: lastPromise };
}

// 수집이 끝났을 때. 설정 autoOnIntake가 켜져 있으면 정리를 건다(1차의 "수집 뒤 자동 처리"가 이것으로 바뀌었다)
export async function afterIntake(paths) {
  const st = await getSettings();
  if (!st.autoOnIntake || !paths.length) return null;
  const r = await startDream({ trigger: 'intake', paths });
  // chatId는 1차의 꼴을 지키려고 남긴 칸이다. 정리는 대화를 쓰지 않아서 늘 빈 문자열이다
  return { queued: true, chatId: '', docs: Math.min(paths.length, st.autoMaxDocs), dreamId: r.dreamId, already: r.already };
}

async function runDream(d, { paths = [], model = '' }) {
  const st = await getSettings();
  const rec = { id: d.id, trigger: d.trigger, triggerName: TRIGGERS[d.trigger], startedAt: d.startedAt, endedAt: 0, ok: false, error: '', docs: 0, left: 0, candidates: [], applied: 0, waiting: 0, placed: 0, blocked: 0, runIds: [], policy: st.policy, note: '' };
  const finish = async () => {
    rec.endedAt = Date.now();
    try { await fs.mkdir(stateDir(), { recursive: true }); await fs.appendFile(historyFile(), JSON.stringify(rec) + '\n', 'utf8'); } catch { /* 기록을 못 남겨도 끝낸다 */ }
    return rec;
  };
  const { fresh = [] } = await freshNotes(paths);
  const picks = fresh.slice(0, st.autoMaxDocs);
  rec.left = fresh.length - picks.length;
  rec.docs = picks.length;
  d.docs = picks.length;
  if (!picks.length) {
    rec.ok = true;
    rec.note = '인박스에 새 문서가 없다';
    if (d.trigger !== 'intake') await record({ actor: 'code', type: 'dream', text: `정리를 돌림(${TRIGGERS[d.trigger]}): 인박스에 새 문서가 없다`, result: 'skip', dreamId: d.id });
    return finish();
  }
  await record({ actor: 'code', type: 'dream', text: `정리를 시작함(${TRIGGERS[d.trigger]}): 인박스의 새 문서 ${picks.length}건${rec.left ? ` · 상한(${st.autoMaxDocs}건)을 넘는 ${rec.left}건은 다음에` : ''}`, result: 'info', dreamId: d.id });

  // 1. 코드가 먼저 거른다: 비밀값이 보이는 문서와 올리지 않는 문서는 에이전트에게 넘기지 않는다
  const cards = [];
  for (const e of picks) {
    try {
      const card = await brain.noteCard(e.path);
      const { text } = await readText(e.path);
      const body = split(text).body;
      card.secrets = scan(text).count;
      card.excluded = brain.excludedByPath(card.path);
      card.body = body;
      card.instructions = findInstructions(body);
      cards.push(card);
    } catch { /* 그새 사라진 문서 */ }
  }
  const docOf = (card) => ({ path: card.path, origPath: card.path, title: card.title, kind: card.kind, source: mask(String(card.source || '')), date: card.date, chars: card.chars, mtime: card.mtime });
  const made = [];
  for (const card of cards.filter((c) => c.secrets > 0 || c.excluded)) {
    const blocked = card.secrets > 0
      ? `비밀값으로 보이는 곳이 ${card.secrets}군데 있다. 정리 에이전트에게 넘기지 않았고 브레인에 올리지 않는다. 값을 1Password로 옮기고 글에서 지운 뒤에 다시 한다`
      : card.excluded;
    const c = await addCandidate({
      source: 'dream', kind: 'knowledge', summary: '', doc: docOf(card), dreamId: d.id, blocked,
      flags: [card.secrets > 0 ? flag('secret', '비밀값이 보이는 문서', `${card.secrets}군데`) : flag('excluded', '올리지 않는 문서', card.excluded)],
      place: { dest: '', by: '', state: 'needed', reason: '' },
      policy: { applied: 'confirm', why: blocked },
    });
    made.push(c);
    rec.blocked += 1;
    await record({ actor: 'code', type: 'candidate', text: `후보로만 둠(올릴 수 없음): ${card.title}`, doc: card.path, result: 'skip', detail: blocked, dreamId: d.id, candidateId: c.id });
  }

  // 2. 정리 에이전트가 문서마다 후보를 낸다(읽기만 한다. 브레인만 읽는다. 문서의 본문은 앱이 프롬프트에 넣어 준다)
  const todo = cards.filter((c) => !(c.secrets > 0 || c.excluded));
  let out = null;
  if (todo.length) {
    d.step = `정리 에이전트가 문서 ${todo.length}건의 후보를 만드는 중`;
    const notes = todo.map((c) => ({ path: c.path, inInbox: c.inInbox, kind: c.kind, source: mask(String(c.source || '')), date: c.date, cut: c.body.length > BODY_LIMIT ? BODY_LIMIT : 0, body: c.body.slice(0, BODY_LIMIT) }));
    const counts = await brain.stats();
    out = await runAgent({
      kind: 'dream', model: await chooseModel(model, 'dream'), label: `문서 ${todo.length}건의 후보 만들기`, cwd: storeAbs('PJHbrain'),
      tools: ['Read', 'Grep', 'Glob'], allowed: ['Read', 'Grep', 'Glob'], deny: ['Read(./30_private/**)'],
      settings: hookSettings(), env: { PJH_POS: info().root, PJH_GUARD_WRITE: '0', PJH_GUARD_BRAIN_ONLY: '1' },
      prompt: dreamPrompt({ notes, table: await brain.mdPlacementTable(), folders: await brain.mdFolders(3), topics: counts.topics, now: { date: today(), time: new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date()) } }),
      meta: { dreamId: d.id, mode: 'dream', write: false, by: 'dream' },
    });
    rec.runIds.push(out.runId);
    const items = Array.isArray(out.json?.items) ? out.json.items : null;
    if (!out.ok || !items) {
      rec.error = !out.ok ? out.error : '정리 에이전트가 정해진 꼴(JSON)로 답하지 않았습니다';
      rec.candidates = made.map((c) => ({ id: c.id, doc: c.doc.path, kind: c.kind, status: c.status, auto: false }));
      await record({ actor: 'agent', who: WHO, type: 'dream', text: '정리가 후보를 만들지 못함', result: 'fail', detail: rec.error, runId: out.runId, dreamId: d.id });
      return finish();
    }

    // 3. 후보마다: 근거를 원문과 대조하고, 걸리는 것을 표시하고, 자리를 정한다
    for (const [i, card] of todo.entries()) {
      const raw = items.find((it) => Number(it?.n) === i + 1) || items[i];
      if (!raw || typeof raw !== 'object') continue;
      const sh = shape(raw, card);
      const flags = [];
      // 지시문: 코드가 찾은 것과 에이전트가 본 것
      if (card.instructions.length) flags.push(flag('instruction', '지시문이 든 문서', `코드가 찾음: ${card.instructions.join(', ')}`));
      else if (sh.instruction) flags.push(flag('instruction', '지시문이 든 문서', `정리 에이전트가 봄${sh.instructionNote ? ': ' + sh.instructionNote : ''}`, 'agent'));
      // 근거: 원문에 없는 구절을 댄 핵심은 버린다. 남는 핵심이 없으면 표시한다
      const checked = verifyEvidence(card.body, sh.plan.keys, sh.evidence);
      const kept = checked.filter((e) => e.verified);
      const dropped = checked.filter((e) => !e.verified).map((e) => ({ key: e.key, quote: e.quote, why: e.why }));
      sh.plan.keys = kept.map((e) => e.key);
      if (!kept.length) flags.push(flag('evidence', '근거를 확인하지 못함', dropped.length ? `핵심 ${dropped.length}개의 근거 구절이 원문에 없다` : '핵심을 내지 않았다'));
      // 자리: 규칙표로 분명하면 그 자리, 아니면 에이전트의 안을 적어 두고 "자리 확인 필요"
      const rule = st.policy.place === 'rule' ? placeByRule(card) : null;
      let place;
      if (!card.inInbox) place = { dest: card.folder, by: 'kept', state: 'kept', reason: '이미 자리가 정해진 문서다', movedTo: '' };
      else if (rule) { place = { dest: rule.dest, by: 'rule', state: 'planned', reason: rule.why, rule: rule.id, movedTo: '' }; sh.plan.md_dest = rule.dest; }
      else {
        place = { dest: sh.plan.md_dest, by: 'agent', state: 'needed', reason: sh.mdReason, movedTo: '' };
        flags.push(flag('place', '자리 확인 필요', st.policy.place === 'confirm' ? '설정이 자리 옮기기를 본인의 확정으로 넘기게 돼 있다(policy.place = confirm)' : `규칙표에 없는 종류다. 정리 에이전트의 안: ${sh.plan.md_dest || '없음'}`));
      }
      // 계획이 브레인의 규칙에 맞는지 미리 본다(남의 자료만)
      if (sh.kind === 'knowledge') {
        if (!sh.plan.type) flags.push(flag('type', '들어온 길을 정해야 함', '인터넷 글, 책, 강의, 대화 가운데 어느 것인지 글에서 분명하지 않다'));
        else if (sh.promote && kept.length) {
          try { await brain.checkPlan(sh.plan); } catch (err) { flags.push(flag('plan', '계획이 규칙에 맞지 않음', err instanceof Refused ? err.message : '계획을 확인하지 못했다')); }
        }
      } else if (!/^20_mine\/decisions\/[a-z0-9][a-z0-9-]*\.md$/.test(sh.plan.mine_path)) {
        sh.plan.mine_path = `20_mine/decisions/decision-${today().replace(/-/g, '')}-${crypto.randomBytes(2).toString('hex')}.md`;
      }
      if (!sh.promote) flags.push(flag('nopromote', '올릴 만하지 않다고 봄', sh.promoteWhy, 'agent'));
      if (sh.note) flags.push(flag('note', '알아 둘 점', sh.note, 'agent'));
      const c = await addCandidate({
        source: 'dream', kind: sh.kind, kindWhy: sh.kindWhy, summary: sh.summary, doc: docOf(card), place, plan: sh.plan, offered: JSON.parse(JSON.stringify(sh.plan)),
        promote: sh.promote, promoteWhy: sh.promoteWhy,
        evidence: kept.map((e) => ({ key: e.key, path: card.path, section: e.section, heading: e.heading, quote: e.quote, verified: true })), dropped, flags,
        dreamId: d.id, runId: out.runId,
      });
      const g = gate(c, st);
      c.policy = { applied: g.auto ? 'auto' : 'confirm', why: g.why };
      await patchCandidate(c.id, { policy: c.policy });
      made.push(c);
      await record({ actor: 'agent', who: WHO, type: 'candidate', text: `후보를 만듦(${sh.kind === 'mine' ? '본인의 결정·판단' : '남의 자료'}): ${sh.summary || card.title}`, doc: card.path, result: g.auto ? 'ok' : 'wait', detail: g.why, runId: out.runId, dreamId: d.id, candidateId: c.id });
    }
  }

  // 4. 승격 게이트: 스스로 반영해도 되는 것은 반영하고, 나머지는 후보로 둔다
  for (const c of made) {
    if (c.blocked) continue;
    const g = gate(c, st);
    if (g.auto) {
      d.step = `자동 반영하는 중: ${c.doc.title}`;
      const r = await promoteByPlan({ path: c.doc.path, plan: c.plan, offered: c.offered, model }, () => {}, { auto: true, meta: { candidateId: c.id, dreamId: d.id, by: 'dream' } });
      rec.runIds.push(...r.runs);
      await applied(c.id, r, { by: 'auto', edited: [] });
      if (r.ok) rec.applied += 1;
      await record({
        actor: 'agent', who: WHO, type: 'promote', doc: r.path, runId: r.runId, dreamId: d.id, candidateId: c.id,
        text: r.ok ? `위키 초안으로 자동 반영함: ${c.summary || c.doc.title}` : `자동 반영이 끝나지 못함: ${c.doc.title}`,
        result: r.ok ? 'ok' : 'fail',
        detail: r.ok ? `새 파일 ${r.changed.created.length}, 고친 파일 ${r.changed.edited.length}${r.check?.ok ? ' · 기계 점검 통과' : r.check ? ` · 기계 점검에 문제 ${r.check.problems.length}건` : ''} · 되돌릴 수 있다` : r.error,
      });
      continue;
    }
    // 스스로 반영하지 않는 후보: 자리만은 규칙표로 분명하면 옮겨 둔다. 지시문이 든 문서는 옮기지도 않는다
    if (c.place?.state === 'planned' && !has(c, 'instruction')) {
      try {
        const done = await brain.placeNote(c.doc.path, c.place.dest);
        if (done.moved) {
          rec.placed += 1;
          await patchCandidate(c.id, (x) => { x.doc.path = done.to; x.place.state = 'moved'; x.place.movedTo = done.to; for (const e of x.evidence) e.path = done.to; });
          await record({ actor: 'code', type: 'place', text: `PJH md 안의 자리로 옮김(규칙표): ${c.place.dest}`, doc: done.to, result: 'ok', detail: c.place.reason, dreamId: d.id, candidateId: c.id });
        }
      } catch (err) {
        await record({ actor: 'code', type: 'place', text: `자리로 옮기지 못함: ${c.place.dest}`, doc: c.doc.path, result: 'fail', detail: err instanceof Refused ? err.message : '옮기지 못했다', dreamId: d.id, candidateId: c.id });
      }
    }
  }
  forgetChain();
  brain.bust();
  const after = await Promise.all(made.map((c) => getCandidate(c.id)));
  rec.candidates = after.filter(Boolean).map((c) => ({ id: c.id, doc: c.doc.path, kind: c.kind, status: c.status, auto: c.result?.by === 'auto' }));
  rec.waiting = after.filter((c) => c && c.status === 'candidate' && !c.blocked).length;
  rec.ok = true;
  await record({ actor: 'code', type: 'dream', text: `정리가 끝남: 후보 ${made.length}건 · 자동 반영 ${rec.applied}건 · 확정을 기다림 ${rec.waiting}건${rec.blocked ? ` · 올릴 수 없어 표시만 함 ${rec.blocked}건` : ''}${rec.placed ? ` · 자리만 옮김 ${rec.placed}건` : ''}`, result: 'ok', dreamId: d.id });
  return finish();
}

// 승격이 끝난 뒤 후보에 결과를 적는다. 됐으면 반영으로, 안 됐으면 후보로 둔 채 까닭을 적는다
async function applied(id, r, { by, edited, plan = null }) {
  return patchCandidate(id, (x) => {
    if (r.path && x.doc && r.path !== x.doc.path) { x.doc.path = r.path; for (const e of x.evidence || []) e.path = r.path; }
    if (r.moved && x.place) { x.place.state = 'moved'; x.place.movedTo = r.moved.to; }
    if (plan) x.plan = plan;
    if (r.ok) {
      x.status = 'applied';
      x.lastError = '';
      x.flags = (x.flags || []).filter((f) => f.id !== 'failed');
      x.result = {
        by, at: Date.now(), ok: true, runId: r.runId, runs: r.runs, raw: r.raw || '', mine: r.mine || '',
        wiki: (r.made || []).flatMap((m) => m.wiki || []), created: r.changed.created, edited: r.changed.edited,
        check: r.check, edited_plan: edited.length > 0, editedFields: edited, reverted: null,
      };
    } else {
      x.lastError = r.error;
      x.flags = [...(x.flags || []).filter((f) => f.id !== 'failed'), flag('failed', by === 'auto' ? '자동 반영이 끝나지 못함' : '확정했지만 끝나지 못함', r.error)];
      x.failedRun = r.runId || '';
      if (by === 'auto') x.policy = { applied: 'confirm', why: `자동 반영이 끝나지 못했다: ${r.error}` };
    }
  });
}

// ---------- 승인 큐: 확정, 고쳐서 확정, 폐기 ----------
const busy = new Set();
const FIELDS = ['md_dest', 'type', 'platform', 'published', 'raw_path', 'topic', 'topic_title', 'tags', 'keys', 'pages', 'why', 'mine_path', 'mine_title'];

// 본인이 고친 칸을 후보의 계획에 얹는다. 주제만 고쳤으면 쪽의 자리와 주제어도 새 주제로 맞춘다
function mergePlan(c, patch) {
  const plan = JSON.parse(JSON.stringify(c.plan || {}));
  const edited = [];
  if (patch && typeof patch === 'object') {
    for (const k of FIELDS) {
      if (patch[k] === undefined) continue;
      if (JSON.stringify(patch[k]) !== JSON.stringify(plan[k])) edited.push(k);
      plan[k] = patch[k];
    }
  }
  if (edited.includes('topic')) {
    const topic = s(plan.topic);
    if (!edited.includes('pages') && Array.isArray(plan.pages)) plan.pages = plan.pages.map((p) => ({ ...p, path: String(p.path).replace(/^(PJHbrain\/)?10_knowledge\/wiki\/[^/]+\//, `10_knowledge/wiki/${topic}/`) }));
    if (!edited.includes('tags')) plan.tags = [topic, ...(plan.tags || []).filter((t) => t !== topic && t !== c.plan?.topic)];
  }
  return { plan, edited };
}

// 확정한다. patch가 있으면 고쳐서 확정이다. emit으로 흘릴 줄을 내보내고, 끝나면 done에 담을 것을 돌려준다
export async function confirmCandidate(id, { plan: patch = null, model = '' } = {}, emit = () => {}) {
  const c = await getCandidate(id);
  if (!c) throw new Refused(404, '없는 후보입니다');
  if (c.status !== 'candidate') throw new Refused(409, c.status === 'applied' ? '이미 반영된 후보입니다. 되돌리려면 그 실행을 되돌립니다(POST /api/runs/:id/revert)' : '이미 폐기한 후보입니다');
  if (c.blocked) throw new Refused(400, c.blocked);
  if (busy.has(id)) throw new Refused(409, '이 후보는 지금 반영하는 중입니다');
  busy.add(id);
  try {
    // 대화 에이전트의 승인 요청이면 그 대화에 승인을 붙여 보낸다(쓰는 차례가 그 대화에서 돈다)
    if (c.source === 'chat') {
      if (patch) throw new Refused(400, '대화에서 온 승인 요청은 여기서 고치지 못합니다. 그 대화에서 말로 고치면 에이전트가 새 계획으로 다시 청합니다');
      const done = await sendMessage({ chatId: c.chat.chatId, approve: c.chat.requestId, mode: 'confirm', model }, emit);
      return { ok: done.ok && !!done.write?.changed, error: done.error || (done.write?.changed ? '' : '브레인에 바뀐 것이 없습니다'), candidate: publicCandidate(await getCandidate(id)), result: done };
    }
    const { plan, edited } = mergePlan(c, patch);
    await record({ actor: 'me', type: 'confirm', text: `후보를 ${edited.length ? '고쳐서 ' : ''}확정함: ${c.summary || c.doc.title}`, doc: c.doc.path, result: 'ok', detail: edited.length ? `고친 칸: ${edited.join(', ')}` : '', candidateId: id });
    const meta = { candidateId: id, dreamId: c.dreamId || '', by: 'me' };
    const r = c.kind === 'mine'
      ? await writeDecision({ path: c.doc.path, plan, summary: c.summary, evidence: c.evidence, editedKeys: edited.includes('keys') }, emit, { meta })
      : await promoteByPlan({ path: c.doc.path, plan, offered: c.offered || c.plan, model }, emit, { auto: false, meta });
    const saved = await applied(id, r, { by: 'me', edited, plan: r.ok ? plan : null });
    await record({
      actor: c.kind === 'mine' ? 'code' : 'agent', who: c.kind === 'mine' ? '' : '올리는 에이전트', type: 'promote', doc: r.path, runId: r.runId, candidateId: id,
      text: r.ok ? (c.kind === 'mine' ? `본인이 확정한 결정을 20_mine에 옮겨 적음: ${plan.mine_title || c.doc.title}` : `본인이 확정한 계획대로 승격함: ${c.summary || c.doc.title}`) : `확정한 후보를 반영하지 못함: ${c.doc.title}`,
      result: r.ok ? 'ok' : 'fail',
      detail: r.ok ? `새 파일 ${r.changed.created.length}, 고친 파일 ${r.changed.edited.length}${r.check?.ok ? ' · 기계 점검 통과' : r.check ? ` · 기계 점검에 문제 ${r.check.problems.length}건` : ''}` : r.error,
    });
    forgetChain();
    return { ok: r.ok, error: r.error, candidate: publicCandidate(saved), result: r };
  } finally { busy.delete(id); }
}

// 폐기한다. 저장소의 파일은 아무것도 바뀌지 않는다. 후보의 상태만 바뀐다
export async function discardCandidate(id, { why = '' } = {}) {
  const c = await getCandidate(id);
  if (!c) throw new Refused(404, '없는 후보입니다');
  if (c.status !== 'candidate') throw new Refused(409, c.status === 'applied' ? '이미 반영된 후보입니다. 되돌리려면 그 실행을 되돌립니다(POST /api/runs/:id/revert)' : '이미 폐기한 후보입니다');
  if (busy.has(id)) throw new Refused(409, '이 후보는 지금 반영하는 중입니다');
  const reason = mask(String(why ?? '')).replace(/\s+/g, ' ').trim().slice(0, 300);
  const saved = await patchCandidate(id, { status: 'discarded', discard: { at: Date.now(), why: reason, by: 'me' } });
  if (c.source === 'chat') await dropPending(c.chat.chatId, c.chat.requestId);
  await record({ actor: 'me', type: 'discard', text: `후보를 폐기함: ${c.summary || c.doc?.title || ''}`, doc: c.doc?.path || '', result: 'ok', detail: reason, candidateId: id, chatId: c.chat?.chatId || '' });
  return publicCandidate(saved);
}

// ---------- 정해진 시각에 하루 한 번 ----------
const kst = () => new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date());
const minutes = (hm) => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5));
// 서버가 떠 있는 동안만 돈다. 정한 시각부터 10분 안에 한 번 건다. 그 시각에 서버가 꺼져 있었으면 그날은 건너뛴다
export async function scheduleTick() {
  const st = await getSettings();
  if (!st.dreamAt) return false;
  const day = today();
  if ((await readState()).lastScheduled === day) return false;
  const late = minutes(kst()) - minutes(st.dreamAt);
  if (late < 0 || late >= 10) return false;
  await writeState({ lastScheduled: day });
  await startDream({ trigger: 'schedule' });
  return true;
}
export function startScheduler() {
  const timer = setInterval(() => { scheduleTick().catch((err) => console.error('[정리 시각]', err.message)); }, 30_000);
  timer.unref();
  return timer;
}
// 후보를 찾을 때 쓰는 것을 다시 내보낸다
export { findCandidate };
