// 계획대로 승격한다. 승인 큐의 확정과 정리(Dreaming)의 자동 반영이 같이 쓴다.
//  - promoteByPlan: 남의 자료를 원본 방과 위키로 올린다. 차례는 1차의 올리기(POST /api/promote)와 같다.
//    코드가 자리를 옮기고 입구에 놓고 원본 방으로 옮기고 기록을 붙이며, 에이전트는 위키의 쪽과 목차만 쓴다.
//    1차의 그 길과 다른 점: 쓰기 전의 브레인을 기억해 두었다가 실행 전 사본과 바뀐 파일, 점검 결과를 실행 기록에 붙인다.
//    그래서 되돌리기(POST /api/runs/:id/revert)가 된다. 에이전트의 파일 도구는 지키는 코드(guard.mjs)를 거친다.
//  - writeDecision: 본인이 확정한 결정과 판단을 20_mine/decisions/에 옮겨 적는다. 에이전트 없이 코드가 쓴다.
//    본인의 말(원문의 구절)과 AI가 붙인 말을 나눠 적는다.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Refused, ensureDir, extOf, info, list, locate, nfc, readText, rewrite, stateDir, storeAbs } from './stores.js';
import { chooseModel, modelInfo, runAgent, saveCodeRun } from './agent.js';
import * as brain from './brain.js';
import { fixPrompt, promotePrompt } from './prompts.js';
import { setFields, split, titleOf } from './frontmatter.js';
import { mask, scan } from './secrets.js';
import { clock, today } from './intake.js';
import { afterWrite, hookSettings, publicWrite, recordMade, rememberBrain } from './chat.js';
import { withWriteLock } from './lock.js';

const DENY_WRITE = ['Read(./30_private/**)', 'Edit(./30_private/**)', 'Edit(./01_me/**)', 'Edit(./.claude/**)', 'Edit(./00_inbox/**)', 'Edit(./20_mine/**)', 'Edit(./40_projects/**)', 'Edit(./50_outputs/**)', 'Edit(./99_system/**)', 'Edit(./10_knowledge/log.md)', 'Edit(./10_knowledge/answers/**)', 'Edit(./CLAUDE.md)', 'Edit(./AGENTS.md)', 'Edit(./STATUS.md)', 'Edit(./**/CLAUDE.md)'];
const strip = (p) => p.replace(/^PJHbrain\//, '');
const tmpLog = async () => {
  const f = path.join(stateDir(), 'tmp', `chain-${Date.now()}-${crypto.randomBytes(3).toString('hex')}.jsonl`);
  await fs.mkdir(path.dirname(f), { recursive: true });
  return f;
};

// item: { path, plan, offered(에이전트가 낸 안. 본인이 무엇을 고쳤는지 가리는 데 쓴다), model }
// opts: { auto(정리가 스스로 반영하는 것이면 true), meta(실행 기록에 붙일 것: candidateId, dreamId, by) }
export function promoteByPlan(item, emit = () => {}, opts = {}) {
  return withWriteLock(() => promoteLocked(item, emit, opts));     // 브레인에 쓰는 일은 한 번에 하나만
}
async function promoteLocked(item, emit, { auto = false, meta = {} } = {}) {
  const asked = nfc(String(item.path || ''));
  const say = (text, state = 'ok', extra = {}) => emit({ type: 'step', item: asked, text, state, ...extra });
  const result = { path: asked, ok: false, error: '', moved: null, raw: '', sameBody: null, changed: { created: [], edited: [] }, outside: [], report: null, check: null, fixed: false, made: [], runs: [], runId: '', write: null, costUsd: 0, durationMs: 0 };
  const t0 = Date.now();
  const mode = auto ? 'auto' : 'confirm';
  let before = null;
  let bytes = null;
  const code = [];                      // 코드가 한 일. chain 도구의 기록과 같은 꼴로 적는다
  const did = (tool, ok, fields, text) => code.push({ at: Date.now(), tool, ok, ...fields, result: String(text).slice(0, 300) });
  try {
    // 0. 글을 읽고, 올려도 되는 글인지 코드로 본다
    const first = await readText(asked);
    if (first.loc.store !== 'PJHmd' || extOf(first.loc.logical) !== 'md') throw new Refused(400, 'PJH md의 글만 올립니다');
    if (scan(first.text).count > 0) throw new Refused(400, '비밀값으로 보이는 곳이 있어 올리지 않습니다');
    const inInbox = /^00\./.test(first.loc.segs[0] || '');
    const here = brain.excludedByPath(first.loc.logical);
    if (here && !inInbox) throw new Refused(400, here);

    // 1. 옮기기 전에 먼저 본다: 갈 자리, 계획, 이미 올린 글인지. 여기서 걸리면 아무것도 바뀌지 않는다
    const name = first.loc.segs[first.loc.segs.length - 1];
    const dest = inInbox ? await brain.checkMdDest(item.plan?.md_dest || '') : '';
    const destBlocked = inInbox ? brain.excludedByPath(`${dest}/${name}`) : '';
    if (destBlocked) throw new Refused(400, `${destBlocked} 자리만 옮기려면 POST /api/place를 씁니다`);
    const early = await brain.findPromoted([first.loc.logical, inInbox ? `${dest}/${name}` : '']);
    if (early?.where === 'raw') throw new Refused(409, `이미 올린 글입니다. 원본 방의 ${strip(early.path)}에 있습니다`);
    const plan = await brain.checkPlan(item.plan || {});
    // 어느 모델로 쓸지. GPT 계열(Codex)이면 운영체제의 샌드박스가 쓰기를 위키의 쪽과 목차로 묶는다. 폴더로 된 원본(책, 강의)은 카드를 써야 해서 Claude 계열만 한다
    const useModel = await chooseModel(item.model, 'promote');
    const codex = (await modelInfo(useModel)).runner === 'codex';
    // Codex의 샌드박스에 넘길 쓰는 자리: 위키의 쪽과 목차. 폴더로 된 원본(책, 강의)이면 카드를 쓸 그 방도 연다(있던 원본의 글을 고치면 쓴 뒤에 코드가 되살린다)
    const codexOpts = { write: [{ rel: '10_knowledge/wiki', mode: 'write' }, { rel: '10_knowledge/INDEX.md', mode: 'write' }, { rel: '10_knowledge/wiki/CLAUDE.md', mode: 'read' },
      ...(brain.TYPES[plan.type].single ? [] : [{ rel: `10_knowledge/raw/${brain.TYPES[plan.type].folder}`, mode: 'write' }])] };

    // 쓰기 전의 브레인을 기억해 둔다(실행 전 사본과 되돌리기)
    before = await brain.snapshot();
    bytes = await rememberBrain();

    // 2. 인박스의 글이면 PJH md 안의 자리로 옮긴다(코드)
    const placed = await brain.placeNote(first.loc.logical, item.plan?.md_dest || '');
    if (placed.moved) {
      result.moved = { from: placed.from, to: placed.to };
      did('place_note', true, { path: placed.from, dest: dest.replace(/^PJHmd\//, '') }, `옮겼다. 지금 자리: ${placed.to}`);
      say('PJH md 안의 자리로 옮김', 'ok', { tag: '자리', path: placed.to });
    }
    const mdPath = placed.to;
    result.path = mdPath;
    const dup = await brain.findPromoted([mdPath, placed.from]);
    if (dup?.where === 'raw') throw new Refused(409, `이미 올린 글입니다. 원본 방의 ${strip(dup.path)}에 있습니다`);

    // 에이전트가 낸 안을 그대로 받은 것과 본인이 고친 것을 가려 넘긴다
    const offered = item.offered || null;
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    const edited = auto ? [] : !offered ? ['type', 'raw_path', 'topic', 'keys', 'pages'] : [
      ...(offered.type === plan.type ? [] : ['type']),
      ...(String(offered.raw_path || '').replace(/^PJHbrain\//, '') === plan.raw_path ? [] : ['raw_path']),
      ...(offered.topic === plan.topic && (!plan.topic_new || offered.topic_title === plan.topic_title) ? [] : ['topic']),
      ...(same(offered.keys, plan.keys) ? [] : ['keys']),
      ...(same((offered.pages || []).map((p) => String(p.path).replace(/^PJHbrain\//, '')), plan.pages.map((p) => p.path)) ? [] : ['pages']),
    ];
    const { text } = await readText(mdPath);
    const fm = split(text);
    const title = titleOf(text, mdPath.split('/').pop().replace(/\.md$/, ''));
    const src = Array.isArray(fm.data.source) ? fm.data.source[0] : fm.data.source;
    const url = /^https?:\/\//.test(String(src || '')) ? String(src) : '';
    const date = /^\d{4}-\d{2}-\d{2}$/.test(String(fm.data.date || '')) ? String(fm.data.date) : today();

    // 3. 복사본을 브레인의 입구에 놓는다(코드). 앞의 승격이 끝나지 않아 이미 놓여 있으면 그것을 쓴다
    let inboxPath;
    if (dup?.where === 'inbox') {
      inboxPath = dup.path;
      say('입구에 이미 놓여 있던 복사본을 이어 씀', 'ok', { tag: '입구', path: inboxPath });
    } else {
      inboxPath = await brain.placeInInbox({ mdPath, name: plan.raw_path.split('/').pop(), today: today() });
      did('pick_to_inbox', true, { path: mdPath, name: inboxPath.split('/').pop() }, `입구에 놓았다: ${strip(inboxPath)}`);
      say('복사본을 브레인의 입구에 놓음', 'ok', { tag: '입구', path: inboxPath });
    }

    // 4. 에이전트가 계획대로 위키의 쪽과 목차를 쓴다. 파일 도구는 지키는 코드를 거친다
    const mid = await brain.snapshot();
    const rel = strip(inboxPath);
    const single = brain.TYPES[plan.type].single;
    const deny = single ? [...DENY_WRITE, 'Edit(./10_knowledge/raw/**)'] : DENY_WRITE;
    const guard = { settings: hookSettings(), env: { PJH_POS: info().root, PJH_GUARD_WRITE: '1' } };
    const out = await runAgent({
      kind: 'promote', model: useModel, label: title.slice(0, 60), cwd: storeAbs('PJHbrain'), write: true, deny, ...guard, codex: codexOpts,
      prompt: promotePrompt({ plan, edited, auto, runner: codex ? 'codex' : 'claude', note: { title, rel: mdPath.replace(/^PJHmd\//, ''), url, date, kind: fm.data.kind || '', chars: fm.body.length }, inboxPath: rel, now: { date: today(), time: clock() } }),
      onEvent: (e) => { if (e.type !== 'delta') emit({ ...e, item: asked }); },
      meta: { mdPath, raw: plan.raw_path, mode, write: true, ...meta },
    });
    result.runId = out.runId;
    result.runs.push(out.runId);
    result.costUsd += out.costUsd;
    result.report = out.json;
    let d = brain.diff(mid, await brain.snapshot());
    // 지우는 일은 없어야 한다. 에이전트가 있던 파일을 없앴으면 바로 되살린다(Claude 쪽에는 지우는 도구가 없다. Codex는 셸을 쓰므로 코드가 한 번 더 본다)
    if (d.gone.length) {
      for (const p of d.gone) {
        const buf = bytes.get(p);
        if (!buf) continue;
        const loc = await locate(p);
        await fs.mkdir(path.dirname(loc.abs), { recursive: true });
        await fs.writeFile(loc.abs, buf);
      }
      result.restoredGone = d.gone.map(strip);
      say(`에이전트가 없앤 파일 ${d.gone.length}개를 되살림`, 'fail', { tag: '되살림' });
      brain.bust();
      d = brain.diff(mid, await brain.snapshot());
    }
    const allowed = new Set([...plan.pages.map((p) => p.path), '10_knowledge/INDEX.md', `10_knowledge/wiki/${plan.topic}/INDEX.md`, plan.raw_path.split('/').slice(0, -1).join('/') + '/_source.md']);
    result.outside = [...d.created, ...d.edited].map(strip).filter((p) => !allowed.has(p));
    if (!out.ok) throw new Refused(500, out.error || '에이전트가 끝내지 못했습니다');
    if (out.json && out.json.ok === false) throw new Refused(500, `에이전트가 계획대로 하지 못했습니다: ${mask(String(out.json.reason || '까닭을 적지 않음')).slice(0, 240)}`);
    if (!d.created.length && !d.edited.length) throw new Refused(500, '브레인에 바뀐 것이 없습니다. 입구의 복사본은 그대로 두었습니다');

    // 5. 입구의 글을 원본 방으로 옮기고 머리말을 바꾼다(코드). 줄 수를 맞추고(코드) log.md에 한 줄 붙인다(코드)
    const head = brain.rawFrontmatter({ plan, title, created: date, url, mdPath, today: today() });
    const put = await brain.moveToRaw({ inboxPath, plan, head, mdPath });
    result.raw = put.path;
    result.sameBody = put.same;
    did('move_to_raw', true, { inbox_name: inboxPath.split('/').pop(), raw_path: plan.raw_path, type: plan.type }, `원본 방으로 옮겼다: ${plan.raw_path}. 본문이 원문과 ${put.same === true ? '같다' : put.same === false ? '다르다(확인이 필요하다)' : '같은지 보지 못했다'}`);
    say(`입구의 글을 원본 방으로 옮기고 머리말을 바꿈${put.same === true ? ' · 본문이 원문과 같음' : put.same === false ? ' · 본문이 원문과 다름' : ''}`, put.same === false ? 'fail' : 'ok', { tag: '원본', path: result.raw });
    const counted = await brain.fixLineCounts(plan.topic);
    did('fix_line_counts', true, { topic: plan.topic }, counted ? `주제 목차의 줄 수 ${counted}곳을 실제 줄 수로 맞췄다` : '고칠 곳이 없었다');
    const made = d.created.map(strip).filter((p) => p.startsWith('10_knowledge/wiki/') && !p.endsWith('INDEX.md'));
    const fixedPages = d.edited.map(strip).filter((p) => p.startsWith('10_knowledge/wiki/') && !p.endsWith('INDEX.md'));
    const who = auto
      ? 'PJH chain의 정리(Dreaming)가 반영 정책(남의 자료의 요약은 자동 반영)에 따라'
      : 'PJH chain의 올리는 에이전트가 본인이 승인 큐에서 확정한 계획대로';
    const line = `- ${today()} ${clock()} | 올리기 | ${plan.raw_path.replace(/^10_knowledge\//, '')}, wiki/${plan.topic} | ${who} PJH md의 글 「${title.replace(/\|/g, ' ')}」를 넣었다.${auto ? ' 본인 확인 전이다.' : ''} 새 쪽 ${made.length}, 고친 쪽 ${fixedPages.length}`;
    await brain.appendLog(line);
    did('append_log', true, {}, `붙였다: ${line}`);
    say('log.md에 한 줄 붙임', 'ok', { tag: '기록', path: 'PJHbrain/10_knowledge/log.md' });

    // 6. 기계 점검. 문제가 나오면 그 메시지를 넘겨 한 번 더 고치게 한다
    say('기계 점검을 돌리는 중', 'now', { tag: '점검', key: 'check' });
    let chk = await brain.check();
    if (!chk.ok && chk.ran) {
      say(`점검이 문제 ${chk.problems.length}건을 찾음. 에이전트에게 고치게 함`, 'fail', { tag: '점검', key: 'check' });
      const touched = [...new Set([...d.created.map(strip), ...d.edited.map(strip), `10_knowledge/wiki/${plan.topic}/INDEX.md`, '10_knowledge/INDEX.md'])].filter((p) => !p.startsWith('10_knowledge/raw/'));
      const fix = await runAgent({
        kind: 'fix', model: useModel, label: title.slice(0, 60), cwd: storeAbs('PJHbrain'), write: true, deny, ...guard, codex: codexOpts,
        prompt: fixPrompt({ problems: chk.problems.slice(0, 30), touched, plan, now: { date: today(), time: clock() } }),
        onEvent: (e) => { if (e.type !== 'delta') emit({ ...e, item: asked }); },
        meta: { mdPath, raw: plan.raw_path, mode, write: true, ...meta },
      });
      result.runs.push(fix.runId);
      result.costUsd += fix.costUsd;
      result.fixed = fix.ok;
      await brain.fixLineCounts(plan.topic);
      chk = await brain.check();
    }
    result.check = chk;
    did('check_brain', chk.ok, {}, chk.ok ? `문제 없음. ${chk.summary}` : `${chk.summary} · 문제 ${chk.problems.length}건`);
    say(chk.ok ? `기계 점검 통과 · ${chk.summary}` : chk.ran ? `기계 점검에 문제 ${chk.problems.length}건이 남음` : chk.problems[0], chk.ok ? 'ok' : 'fail', { tag: '점검', key: 'check' });

    // 7. PJH md의 글 머리말에 브레인에 올린 날을 적는다(코드)
    const latest = await readText(mdPath);
    await rewrite(mdPath, setFields(latest.text, { status: '올림', promoted: today(), brain: result.raw }));
    say('PJH md의 글 머리말에 올린 날을 적음', 'ok', { tag: '머리말', path: mdPath });
    result.ok = true;
  } catch (err) {
    result.error = err instanceof Refused ? err.message : '올리지 못했습니다';
    result.status = err instanceof Refused ? err.status : 500;
    if (!(err instanceof Refused)) console.error('[승격]', err.message);
  }

  // 에이전트가 돌았으면, 끝까지 갔든 중간에 멈췄든 사본·바뀐 파일·점검·만들어진 것을 실행 기록에 붙인다(1차의 쓴 뒤 처리 그대로)
  if (before && result.runId) {
    try {
      const chainLog = await tmpLog();
      await fs.writeFile(chainLog, code.map((c) => JSON.stringify(c)).join('\n') + (code.length ? '\n' : ''), 'utf8');
      const w = await afterWrite({ runId: result.runId, mode, before, bytes, chainLog });
      result.write = publicWrite(w);
      result.changed = { created: w.created, edited: w.edited };
      result.made = w.made;
      if (w.check) result.check = w.check;
    } catch (err) { console.error('[승격 뒤 기록]', err.message); }
  }
  result.durationMs = Date.now() - t0;
  brain.bust();
  return result;
}

// ---------- 본인의 결정과 판단: 20_mine/decisions/ ----------
const MINE_PATH = /^20_mine\/decisions\/[a-z0-9][a-z0-9-]*\.md$/;
const oneLine = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const q = (s) => JSON.stringify(String(s));

// 같은 PJH md의 글에서 이미 옮겨 적은 결정이 있는지
async function findDecision(mdRel) {
  try {
    for (const e of (await list('PJHbrain/20_mine/decisions')).entries) {
      if (e.dir || e.ext !== 'md') continue;
      const fm = split((await readText(e.path)).text);
      if (fm.has && fm.raw.includes(mdRel)) return e.path;
    }
  } catch { /* 아직 폴더가 없다 */ }
  return '';
}

// item: { path, plan: { md_dest, mine_path, mine_title, keys }, summary, evidence: [{ key, quote, section, verified }], editedKeys(본인이 핵심을 고쳤는지) }
export function writeDecision(item, emit = () => {}, opts = {}) {
  return withWriteLock(() => decideLocked(item, emit, opts));
}
async function decideLocked(item, emit, { meta = {} } = {}) {
  const asked = nfc(String(item.path || ''));
  const say = (text, state = 'ok', extra = {}) => emit({ type: 'step', item: asked, text, state, ...extra });
  const result = { path: asked, ok: false, error: '', moved: null, raw: '', mine: '', changed: { created: [], edited: [] }, check: null, made: [], runs: [], runId: '', write: null, costUsd: 0, durationMs: 0 };
  const t0 = Date.now();
  let before = null;
  let bytes = null;
  const code = [];
  const did = (tool, ok, fields, text) => code.push({ at: Date.now(), tool, ok, ...fields, result: String(text).slice(0, 300) });
  try {
    const first = await readText(asked);
    if (first.loc.store !== 'PJHmd' || extOf(first.loc.logical) !== 'md') throw new Refused(400, 'PJH md의 글만 올립니다');
    if (scan(first.text).count > 0) throw new Refused(400, '비밀값으로 보이는 곳이 있어 올리지 않습니다');
    const inInbox = /^00\./.test(first.loc.segs[0] || '');
    const here = brain.excludedByPath(first.loc.logical, { decisions: true });
    if (here && !inInbox) throw new Refused(400, here);
    const plan = item.plan || {};
    const name = first.loc.segs[first.loc.segs.length - 1];
    if (inInbox && !oneLine(plan.md_dest)) throw new Refused(400, 'PJH md 안에서 갈 자리가 정해지지 않았습니다. 고쳐서 확정할 때 md_dest를 같이 보냅니다(예: "03. 개인")');
    const dest = inInbox ? await brain.checkMdDest(plan.md_dest) : '';
    const destBlocked = inInbox ? brain.excludedByPath(`${dest}/${name}`, { decisions: true }) : '';
    if (destBlocked) throw new Refused(400, destBlocked);
    const minePath = oneLine(plan.mine_path).replace(/^PJHbrain\//, '');
    if (!MINE_PATH.test(minePath)) throw new Refused(400, '결정을 둘 자리는 20_mine/decisions/영문-이름.md 꼴이어야 합니다');
    if ((await locate('PJHbrain/' + minePath)).exists) throw new Refused(409, `같은 이름의 결정이 이미 있습니다: ${minePath}`);
    const keys = (Array.isArray(plan.keys) ? plan.keys : []).map(oneLine).filter(Boolean);
    if (keys.length < 1 || keys.length > 3) throw new Refused(400, '확정할 내용은 한 가지에서 세 가지입니다');
    const already = await findDecision(first.loc.logical.replace(/^PJHmd\//, ''));
    if (already) throw new Refused(409, `이미 옮겨 적은 결정입니다: ${strip(already)}`);

    before = await brain.snapshot();
    bytes = await rememberBrain();

    const placed = await brain.placeNote(first.loc.logical, plan.md_dest || '');
    if (placed.moved) {
      result.moved = { from: placed.from, to: placed.to };
      did('place_note', true, { path: placed.from, dest: dest.replace(/^PJHmd\//, '') }, `옮겼다. 지금 자리: ${placed.to}`);
      say('PJH md 안의 자리로 옮김', 'ok', { tag: '자리', path: placed.to });
    }
    const mdPath = placed.to;
    result.path = mdPath;
    const mdRel = mdPath.replace(/^PJHmd\//, '');
    const { text } = await readText(mdPath);
    const fm = split(text);
    const date = /^\d{4}-\d{2}-\d{2}$/.test(String(fm.data.date || '')) ? String(fm.data.date) : today();
    const title = oneLine(plan.mine_title) || titleOf(text, name.replace(/\.md$/, ''));
    const quotes = (item.evidence || []).filter((e) => e && e.verified && oneLine(e.quote));

    // 본인의 말은 원문의 구절 그대로 인용으로 적고, AI가 붙인 말에는 표시를 한다(20_mine의 규칙)
    const lines = [
      '---', 'type: note', `title: ${q(title)}`, `created: ${today()}`, 'tags: [decision]', 'status: captured', 'source:', `  - ${q(`PJH md ${mdRel} (${date})`)}`, '---', '',
      `# ${title}`, '',
      `> 본인이 PJH chain의 승인 큐에서 확정한 결정이다(${today()}).`, '',
      '## 확정한 내용', '',
      item.editedKeys ? 'AI가 원문에서 뽑은 후보를 본인이 고쳐서 확정했다.' : 'AI가 원문에서 뽑은 후보를 본인이 그대로 확정했다.', '',
      ...keys.map((k, i) => `${i + 1}. ${k}`), '',
    ];
    if (quotes.length) {
      lines.push('## 원문에서 (본인이 쓴 그대로)', '', '코드가 원문과 대조해 그대로 있는 것을 확인한 구절이다.', '');
      for (const e of quotes) lines.push(`> ${oneLine(e.quote)}`, '', `${e.section ? `${e.section}${e.heading ? ' ' + e.heading : ''}` : '원문'}에서.`, '');
    }
    if (oneLine(item.summary)) lines.push('## AI 정리', '', 'AI(정리 에이전트)가 붙인 한 줄 요약이다. 본인의 말이 아니다.', '', `- ${oneLine(item.summary)}`, '');
    lines.push('## 온 곳', '', `- PJH md \`${mdRel}\` (받은 날 ${date})`, '');
    const dir = await ensureDir('PJHbrain/20_mine/decisions');
    const file = path.join(dir.abs, minePath.split('/').pop());
    await fs.writeFile(file, mask(lines.join('\n')), { encoding: 'utf8', flag: 'wx' });
    result.mine = 'PJHbrain/' + minePath;      // 원본 방에는 아무것도 놓지 않는다. raw는 빈 문자열로 둔다
    brain.bust();
    say('결정을 20_mine/decisions에 옮겨 적음', 'ok', { tag: '결정', path: result.mine });

    const line = `- ${today()} ${clock()} | 올리기 | ${minePath} | PJH chain의 승인 큐에서 본인이 확정한 결정을 옮겨 적었다. 온 곳은 PJH md의 「${titleOf(text, name).replace(/\|/g, ' ')}」다. 에이전트 없이 코드가 썼다`;
    await brain.appendLog(line);
    did('append_log', true, {}, `붙였다: ${line}`);
    say('log.md에 한 줄 붙임', 'ok', { tag: '기록', path: 'PJHbrain/10_knowledge/log.md' });

    const latest = await readText(mdPath);
    await rewrite(mdPath, setFields(latest.text, { status: '올림', promoted: today(), brain: result.mine }));
    say('PJH md의 글 머리말에 올린 날을 적음', 'ok', { tag: '머리말', path: mdPath });
    result.ok = true;
  } catch (err) {
    result.error = err instanceof Refused ? err.message : '옮겨 적지 못했습니다';
    result.status = err instanceof Refused ? err.status : 500;
    if (!(err instanceof Refused)) console.error('[결정 옮겨 적기]', err.message);
  }
  if (before) {
    try {
      result.runId = await saveCodeRun({ kind: 'decide', label: oneLine(item.plan?.mine_title || asked.split('/').pop()).slice(0, 60), ok: result.ok, error: result.error, startedAt: t0, meta: { mdPath: result.path, mode: 'confirm', write: true, ...meta }, preview: result.ok ? `결정을 ${strip(result.mine)}에 옮겨 적었다` : result.error });
      result.runs.push(result.runId);
      const chainLog = await tmpLog();
      await fs.writeFile(chainLog, code.map((c) => JSON.stringify(c)).join('\n') + (code.length ? '\n' : ''), 'utf8');
      const w = await afterWrite({ runId: result.runId, mode: 'confirm', before, bytes, chainLog });
      result.write = publicWrite(w);
      result.changed = { created: w.created, edited: w.edited };
      result.check = w.check;
      if (result.ok) {
        result.made = [{ from: result.path, raw: '', wiki: [], mine: result.mine }];
        await recordMade(result.made, { runId: result.runId, mode: 'confirm' });
      }
    } catch (err) { console.error('[결정 뒤 기록]', err.message); }
  }
  result.durationMs = Date.now() - t0;
  brain.bust();
  return result;
}
