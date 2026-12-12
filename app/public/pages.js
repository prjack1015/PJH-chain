/* PJH chain의 목록 화면 넷: 수집, 검토·승격, 탐색, 에이전트 모니터링.
   app.js가 주소(#/intake, #/review, #/explore, #/monitor)에 따라 PJH.pages의 함수를 부른다.
   틀은 하나다: 왼쪽에 제목·거르는 단추·목록, 오른쪽에 고른 것의 상세. 부품은 ui-e.css의 것을 쓴다. */
(function () {
'use strict';
var PJH = window.PJH, api = PJH.api, ui = PJH.ui, S = PJH.S, MD = window.PJHMd;
var esc = ui.esc, num = ui.num, enc = ui.enc, IC = ui.IC, DML = ui.DML;
var root = document.getElementById('v-page');
var P = { cur: '', intake: null, review: null, explore: null, monitor: null };

function hhmm(at) { var d = new Date(at); return (d.getHours() < 10 ? '0' : '') + d.getHours() + ':' + (d.getMinutes() < 10 ? '0' : '') + d.getMinutes(); }
function when(at) {
  if (!at) { return ''; }
  var d = new Date(at), n = new Date();
  if (d.toDateString() === n.toDateString()) { return hhmm(at); }
  return (d.getMonth() + 1) + '-' + (d.getDate() < 10 ? '0' : '') + d.getDate();
}
function day(at) { if (!at) { return ''; } var d = new Date(at); return d.getFullYear() + '-' + (d.getMonth() < 9 ? '0' : '') + (d.getMonth() + 1) + '-' + (d.getDate() < 10 ? '0' : '') + d.getDate() + ' ' + hhmm(at); }
function host(url) { return String(url || '').replace(/^https?:\/\//, '').split('/')[0]; }
function jsonPost(body) { return { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) }; }

// ── 틀 ─────────────────────────────────────────────────────────────────
function page(o) {
  /* 등장하는 움직임은 화면에 들어올 때 한 번만 한다. 줄을 고르거나 필터를 바꿔 다시 그릴 때는 그대로 바뀐다.
     오른쪽 칸은 열릴 때만 미끄러져 들어오고, 열린 채 내용이 바뀔 때는 움직이지 않는다 */
  var still = P.fresh ? '' : ' is-still', panelStill = P.hadPanel ? ' is-still' : '';
  P.fresh = false;
  P.hadPanel = !!o.panel;
  return '<section class="manage' + still + '" aria-label="' + esc(o.title) + '"><div class="manage-in"><div class="m-head"><div style="min-width: 0"><h1 class="m-title">' + esc(o.title) + '</h1><p class="m-sub">' + esc(o.sub) + '</p></div>' + (o.counts || '') + '</div>' +
    (o.top || '') + (o.bar ? '<div class="vbar">' + o.bar + '</div>' : '') + o.body + (o.foot ? '<p class="m-foot">' + esc(o.foot) + '</p>' : '') + '</div></section>' +
    (o.panel ? '<aside class="panel' + (o.wide ? ' is-wide' : '') + panelStill + '" aria-label="선택한 항목의 상세"><div class="panel-in">' + o.panel + '</div></aside>' : '');
}
function tabs(list, cur) {
  return '<div class="seg" role="group" aria-label="필터">' + list.map(function (t) {
    return '<button type="button" class="' + (t.id === cur ? 'is-on' : '') + '" aria-pressed="' + (t.id === cur) + '" data-p="tab" data-id="' + t.id + '">' + esc(t.name) + (t.n === undefined ? '' : ' <span class="seg-n">' + t.n + '</span>') + '</button>';
  }).join('') + '</div>';
}
function rows(list, none) {
  if (!list.length) { return '<div class="paths"><p class="lrow-none">' + esc(none) + '</p></div>'; }
  return '<div class="paths">' + list.map(function (r) {
    return '<button type="button" class="lrow' + (r.on ? ' is-on' : '') + '" aria-pressed="' + !!r.on + '" data-p="row" data-id="' + esc(r.id) + '"><span class="lrow-lead">' + esc(r.lead || '') + '</span><span class="lrow-main"><span class="lrow-t clip">' + esc(r.title || '') + '</span><span class="lrow-s clip">' + esc(r.sub || '') + '</span></span>' +
      (r.rightHtml || '<span class="lrow-r st ' + (r.cls || 'st-rest') + '">' + esc(r.right || '') + '</span>') + '</button>';
  }).join('') + '</div>';
}
function head(kind) { return '<div class="panel-h"><span class="bk">[ <span class="ko">' + esc(kind) + '</span> ]</span><button type="button" class="btn-ic" aria-label="닫기" data-p="close" style="margin-left: auto">' + IC.x + '</button></div>'; }
function kv(k, html) { return html ? '<div><h3 class="m-h">' + esc(k) + '</h3>' + html + '</div>' : ''; }
function txt(s) { return s ? '<p class="detail-t">' + esc(s) + '</p>' : ''; }
function pathBtn(p) { return p ? '<button type="button" class="path" data-act="open" data-path="' + esc(p) + '">' + esc(p) + '</button>' : ''; }
function list(items) { return items && items.length ? '<div class="todo">' + items.map(function (t) { return '<p>' + esc(t) + '</p>'; }).join('') + '</div>' : ''; }
function title(name, status, cls) { return '<div><h2 class="detail-h">' + esc(name) + '</h2>' + (status ? '<p style="margin-top: 6px"><span class="st ' + cls + '">' + esc(status) + '</span></p>' : '') + '</div>'; }
function named(s) { return String(s || '').replace(/대화 에이전트/g, '체인'); }
function loading(t, sub) { root.innerHTML = page({ title: t, sub: sub, body: '<div class="paths"><p class="lrow-none">불러오는 중입니다.</p></div>' }); }

// ── 수집 ───────────────────────────────────────────────────────────────
var INTAKE_SUB = '입력 칸에서 저장한 URL, 글, 파일입니다. 수집 파이프라인이 파일 원본은 PJH file에, 텍스트는 PJH md에 저장합니다.';
async function intake() {
  var st = P.intake || (P.intake = { tab: 'all', sel: -1, items: null });
  if (!st.items) { loading('저장', INTAKE_SUB); }
  try { st.items = (await api.get('/api/intake/log')).items || []; } catch (err) { ui.toast('저장 기록을 불러오지 못했습니다: ' + err.message); st.items = st.items || []; }
  if (P.cur === 'intake') { drawIntake(); }
}
function drawIntake() {
  var st = P.intake, all = st.items || [];
  var bad = all.filter(function (x) { return x.kind === '실패' || x.failed; }), ok = all.filter(function (x) { return !(x.kind === '실패' || x.failed); });
  var shown = st.tab === 'bad' ? bad : st.tab === 'done' ? ok : all;
  var x = st.sel >= 0 ? all[st.sel] : null, panel = '';
  if (x) {
    var failed = x.kind === '실패' || x.failed;
    panel = head('저장 항목') + '<div class="detail">' + title(x.title || '(제목 없음)', failed ? '실패' : '완료', failed ? 'st-bad' : 'st-ok') + kv('유형', txt(x.kind)) +
      kv('출처', x.source ? (/^https?:\/\//.test(x.source) ? '<a class="path lk" href="' + esc(x.source) + '" target="_blank" rel="noopener noreferrer">' + esc(x.source) + '</a>' : '<p class="path">' + esc(x.source) + '</p>') : '') +
      kv('문서', pathBtn(x.note)) + kv('파일 원본', pathBtn(x.file)) + kv('저장 시각', txt(day(x.at))) + kv('받을 때의 상태', txt(x.status)) + kv('실패 사유', x.failed ? '<p class="detail-t" style="color: var(--bad)">' + esc(x.failed) + '</p>' : '') +
      /* 승격 요청과 검토·승격으로 가는 단추. 검토·승격 화면을 꺼 두면(PJH.REVIEW_PAGE) 내지 않는다. 정리는 체인이 뒤에서 한다 */
      (x.note && !failed && PJH.REVIEW_PAGE ? '<div style="display: flex; gap: 8px"><button type="button" class="btn-s btn-s-ink" style="min-height: 34px" data-p="promote" data-path="' + esc(x.note) + '">승격 요청</button><a class="btn-s" style="min-height: 34px" href="#/review">브레인에서 보기</a></div>' : '') + '</div>';
  }
  root.innerHTML = page({
    title: '저장', sub: INTAKE_SUB,
    bar: tabs([{ id: 'all', name: '전체', n: all.length }, { id: 'done', name: '완료', n: ok.length }, { id: 'bad', name: '실패', n: bad.length }], st.tab),
    body: rows(shown.map(function (it) {
      var i = all.indexOf(it), failed = it.kind === '실패' || it.failed;
      return { id: String(i), on: i === st.sel, lead: when(it.at), title: it.title || '(제목 없음)', /* 상태는 받을 때의 것이라 줄에는 적지 않는다. 승격되어 옮겨진 뒤에도 "받음"으로 남아 지금의 상태처럼 읽혔다(QA 12-01). 받을 때 걸린 것("본문 없음")만 적는다 */
        sub: [it.kind, /^https?:\/\//.test(it.source || '') ? host(it.source) : '', failed ? it.failed : (it.status && it.status !== '받음' ? it.status : '')].filter(Boolean).join(' · '), right: failed ? '실패' : '완료', cls: failed ? 'st-bad' : 'st-ok' };
    }), all.length ? '해당하는 항목이 없습니다.' : '아직 저장한 것이 없습니다. 새 대화의 입력 칸에 URL을 붙여 넣거나 파일을 끌어다 놓으세요.'),
    foot: '저장은 대화의 입력 칸에서 합니다. 이 화면은 저장 기록을 보여 줍니다.',
    panel: panel
  });
}

// ── 검토·승격 ──────────────────────────────────────────────────────────
var REVIEW_SUB = '저장된 문서 가운데 브레인에 반영할 것을 승인하는 큐입니다. 승인된 문서만 체인이 위키로 정리합니다.';
async function review() {
  var st = P.review || (P.review = { tab: 'open', sel: '', cands: null, inbox: null, busy: null, confirm: '' });
  if (!st.cands) { loading('브레인', REVIEW_SUB); }
  try {
    var r = await Promise.all([api.get('/api/candidates'), api.get('/api/inbox')]);
    st.cands = r[0].items || [];
    st.inbox = (r[1].inbox || []).concat(r[1].extra || []);
  } catch (err) { ui.toast('큐를 불러오지 못했습니다: ' + err.message); st.cands = st.cands || []; st.inbox = st.inbox || []; }
  if (P.cur === 'review') { drawReview(); }
}
function reviewRows() {
  var st = P.review, cands = st.cands || [], open = [], up = [], skip = [], taken = {};
  cands.forEach(function (c) {
    if (c.doc) { taken[c.doc.path] = 1; taken[c.doc.origPath] = 1; }
    var lead = c.kind === 'mine' ? '결정' : c.kind === 'request' ? '요청' : '자료';
    var name = (c.doc && c.doc.title) || (c.chat && c.chat.title) || c.summary || c.id;
    var row = { id: 'c:' + c.id, lead: lead, title: name, sub: c.summary && c.summary !== name ? c.summary : c.kindWhy || '', c: c };
    if (c.status === 'applied') { row.right = c.result && c.result.reverted ? '되돌림' : c.result && c.result.by === 'auto' ? '자동 반영' : '승인됨'; row.cls = c.result && c.result.reverted ? 'st-rest' : 'st-ok'; up.push(row); }
    else if (c.status === 'discarded') { row.right = '보류됨'; row.cls = 'st-rest'; skip.push(row); }
    else { row.right = c.blocked ? '승격 불가' : (c.flags || []).some(function (f) { return f.id === 'place'; }) ? '자리 확인 필요' : '검토 대기'; row.cls = c.blocked ? 'st-bad' : 'st-heat'; open.push(row); }
  });
  (st.inbox || []).forEach(function (d) {
    if (taken[d.path]) { return; }
    var row = { id: 'd:' + d.path, lead: d.kind || '문서', title: d.title || d.name, sub: [/^https?:\/\//.test(d.source || '') ? host(d.source) : d.folder, num(d.chars) + '자', d.date].filter(Boolean).join(' · '), d: d };
    if (d.promoted) { row.right = '승격됨'; row.cls = 'st-ok'; up.push(row); return; }
    row.right = d.excluded ? '승격 제외' : d.secrets ? '비밀값 ' + d.secrets : '검토 대기';
    row.cls = d.excluded ? 'st-rest' : d.secrets ? 'st-bad' : 'st-heat';
    open.push(row);
  });
  return { open: open, up: up, skip: skip };
}
function candPanel(c) {
  var st = P.review, busy = st.busy && st.busy.id === c.id ? st.busy : null, plan = c.plan || {}, res = c.result;
  var status = c.status === 'applied' ? (res && res.reverted ? '되돌림' : res && res.by === 'auto' ? '자동 반영' : '승인됨') : c.status === 'discarded' ? '보류됨' : c.blocked ? '승격 불가' : '검토 대기';
  var h = head(c.kind === 'request' ? '승인 요청' : '승격 후보') + '<div class="detail">' + title((c.doc && c.doc.title) || (c.chat && c.chat.title) || c.summary, status, c.status === 'applied' ? 'st-ok' : c.status === 'discarded' ? 'st-rest' : c.blocked ? 'st-bad' : 'st-heat');
  h += kv('요약', txt(c.summary)) + kv('유형', txt([c.kindName, c.kindWhy].filter(Boolean).join(' · ')));
  if (c.doc) { h += kv('문서', pathBtn(c.doc.path)); }
  if (c.place && c.place.dest) { h += kv('PJH md 안의 자리', '<p class="path">' + esc(c.place.dest) + '</p>' + (c.place.reason ? '<p class="m-foot" style="margin-top: 4px">' + esc(c.place.reason) + '</p>' : '')); }
  if (c.chat) { h += kv('쓸 파일', (c.chat.writes || []).map(function (p) { return '<p class="path">' + esc(p) + '</p>'; }).join('')) + kv('단계', list(c.chat.steps)); }
  if (plan.topic) { h += kv('주제', txt(plan.topic + (plan.topic_title ? ' · ' + plan.topic_title : '') + (plan.topic_new ? ' (새 주제)' : ''))); }
  if (plan.mine_path) { h += kv('옮겨 적을 곳', '<p class="path">' + esc(plan.mine_path) + '</p>'); }
  h += kv('남길 핵심', list(plan.keys));
  if (plan.pages && plan.pages.length) {
    h += kv('만들 문서와 고칠 문서', '<div class="chg">' + plan.pages.map(function (p) { return '<div class="chg-r"><span class="pl-m ' + (p.action === 'new' ? 'plus">+' : 'til">~') + '</span><span style="min-width: 0"><span class="path">' + esc(p.path) + '</span>' + (p.what ? '<span class="m-foot" style="display: block; margin-top: 2px">' + esc(p.what) + '</span>' : '') + '</span></div>'; }).join('') + '</div>');
  }
  if (c.evidence && c.evidence.length) {
    h += kv('근거 구절 ' + c.evidence.length, c.evidence.slice(0, 4).map(function (e) { return '<p class="quote" style="margin-top: 7px">' + esc(e.quote || '') + '<span class="t" style="display: block; margin-top: 3px; white-space: normal">' + esc([e.section, e.heading].filter(Boolean).join(' ')) + '</span></p>'; }).join(''));
  }
  if (c.flags && c.flags.length) { h += kv('걸린 것', list(c.flags.map(function (f) { return f.name + (f.detail ? ': ' + f.detail : ''); }))); }
  if (c.policy && c.policy.why) { h += kv('승격 게이트의 판정', txt(c.policy.why)); }
  if (c.blocked) { h += kv('승격할 수 없는 까닭', '<p class="detail-t" style="color: var(--bad)">' + esc(c.blocked) + '</p>'); }
  if (c.lastError) { h += kv('지난 시도', '<p class="detail-t" style="color: var(--bad)">' + esc(c.lastError) + '</p>'); }
  if (res) {
    h += kv('반영 결과', '<div class="chk' + (res.check && res.check.ok === false ? ' is-off' : '') + '">' + IC.check + '<span>' + esc((res.by === 'auto' ? '정리가 스스로 반영' : '본인이 승인') + ' · ' + (res.check ? (res.check.ok ? '기계 점검 통과' : '점검 문제 ' + ((res.check.problems || []).length) + '건') : '점검 없음')) + '</span></div>');
    var files = (res.created || []).map(function (p) { return ['+', 'plus', p]; }).concat((res.edited || []).map(function (p) { return ['~', 'til', p]; }));
    if (files.length) { h += kv('바뀐 파일 ' + files.length, '<div class="chg">' + files.map(function (f) { return '<div class="chg-r"><span class="pl-m ' + f[1] + '">' + f[0] + '</span><button type="button" class="path" data-act="open" data-path="PJHbrain/' + esc(f[2]) + '">' + esc(f[2]) + '</button></div>'; }).join('') + '</div>'); }
  }
  if (c.discard) { h += kv('보류한 까닭', txt((c.discard.by === 'system' ? '대화에서 지나간 요청' : '본인이 보류') + (c.discard.why ? ' · ' + c.discard.why : ''))); }
  if (busy) {
    h += kv('반영하는 중', '<div class="stp-list is-live" style="margin: 0">' + busy.rows.map(function (r) { return '<div class="sr' + (r.state === 'now' ? ' is-now' : '') + (r.state === 'fail' ? ' is-bad' : '') + '"><span class="sr-tag">' + esc(r.tag || '') + '</span><span class="sr-x clip">' + esc(r.text || ui.short(r.path) || '') + '</span></div>'; }).join('') + '</div><div class="status" style="margin-top: 8px">' + DML + '<span>체인이 계획대로 반영하는 중입니다. 1분쯤 걸립니다.</span></div>');
  } else {
    var btn = '';
    if (c.kind === 'request' && c.chat) { btn += '<a class="btn-s btn-s-ink" style="min-height: 34px" href="#/c/' + enc(c.chat.chatId) + '">대화에서 승인</a>'; }
    else if (c.canConfirm) { btn += '<button type="button" class="btn-s btn-s-ink" style="min-height: 34px" data-p="confirm" data-id="' + esc(c.id) + '">승인</button>'; }
    if (c.canDiscard) { btn += '<button type="button" class="btn-s" style="min-height: 34px" data-p="discard" data-id="' + esc(c.id) + '">보류</button>'; }
    if (res && res.runId && !res.reverted) { btn += '<button type="button" class="btn-s' + (st.confirm === res.runId ? ' btn-s-heat' : '') + '" style="min-height: 34px" data-p="revert" data-run="' + esc(res.runId) + '">' + (st.confirm === res.runId ? '되돌리기 확인' : '되돌리기') + '</button>'; }
    if (btn) { h += '<div style="display: flex; flex-wrap: wrap; gap: 8px">' + btn + '</div>'; }
  }
  return h + '</div>';
}
function docPanel(d) {
  var can = !d.excluded && !d.secrets && !d.promoted;
  return head('저장한 문서') + '<div class="detail">' + title(d.title || d.name, d.promoted ? '승격됨' : d.excluded ? '승격 제외' : d.secrets ? '비밀값 ' + d.secrets + '곳' : '검토 대기', d.promoted ? 'st-ok' : d.excluded ? 'st-rest' : d.secrets ? 'st-bad' : 'st-heat') +
    kv('유형', txt(d.kind)) + kv('출처', d.source ? '<p class="path">' + esc(d.source) + '</p>' : '') + kv('위치', pathBtn(d.path)) + kv('분량', txt(num(d.chars) + '자 · ' + (d.date || ''))) +
    kv('승격하지 않는 까닭', d.excluded ? txt(d.excluded) : d.secrets ? txt('비밀값으로 보이는 곳이 있어 체인이 읽지 못합니다.') : '') +
    (can ? '<div style="display: flex; gap: 8px"><button type="button" class="btn-s btn-s-ink" style="min-height: 34px" data-p="promote" data-path="' + esc(d.path) + '">승격 요청</button></div><p class="m-foot">누르면 새 대화에서 체인이 이 문서의 승격 계획을 세웁니다. 확인 모드에서는 승인한 뒤에 브레인에 씁니다.</p>' : '') + '</div>';
}
function drawReview() {
  var st = P.review, g = reviewRows(), cur = st.tab === 'up' ? g.up : st.tab === 'skip' ? g.skip : g.open;
  var all = g.open.concat(g.up, g.skip), sel = all.filter(function (r) { return r.id === st.sel; })[0];
  cur.forEach(function (r) { r.on = r.id === st.sel; });
  /* 화면을 통째로 다시 그려서 그대로 두면 오른쪽 칸이 맨 위로 돌아간다. 같은 줄을 보고 있으면 스크롤 자리를 지키고,
     맨 아래에 있었으면 계속 맨 아래에 둔다. 승인을 누르면 진행 줄과 반영 결과가 칸의 맨 아래에 생기므로 한 번 그리로 내린다(st.jump).
     (QA 12-02: 승인을 누르자 칸이 맨 위로 튀어 진행이 보이지 않았다) */
  var before = root.querySelector('.panel-in'), same = !!before && st.panelOf === st.sel;
  var keep = same ? before.scrollTop : 0, atEnd = same && before.scrollHeight - before.scrollTop - before.clientHeight < 40;
  root.innerHTML = page({
    title: '브레인', sub: REVIEW_SUB,
    bar: tabs([{ id: 'open', name: '검토 대기', n: g.open.length }, { id: 'up', name: '승인됨', n: g.up.length }, { id: 'skip', name: '보류됨', n: g.skip.length }], st.tab),
    body: rows(cur, st.tab === 'open' ? '검토를 기다리는 문서가 없습니다. 저장한 문서가 여기에 올라옵니다.' : st.tab === 'up' ? '아직 승인한 것이 없습니다.' : '보류한 것이 없습니다.'),
    foot: '승인 전에는 브레인에 반영되지 않습니다. 보류해도 문서는 있던 자리에 그대로 있습니다.',
    panel: sel ? (sel.c ? candPanel(sel.c) : docPanel(sel.d)) : '', wide: !!(sel && sel.c)
  });
  var after = root.querySelector('.panel-in');
  st.panelOf = st.sel;
  if (after) { after.scrollTop = st.jump || atEnd ? after.scrollHeight : keep; }
  st.jump = false;
}
async function confirmCand(id) {
  var st = P.review;
  if (st.busy) { return; }
  var busy = st.busy = { id: id, rows: [], byKey: {} };
  st.jump = true;
  drawReview();
  try {
    await api.stream('/api/candidates/' + enc(id) + '/confirm', jsonPost({ model: S.model || undefined }), function (e) {
      if (e.type === 'step') { var k = 's:' + (e.key || e.text), r = busy.byKey[k]; if (!r) { r = busy.byKey[k] = {}; busy.rows.push(r); } r.tag = e.tag; r.text = e.text; r.path = e.path; r.state = e.state; }
      else if (e.type === 'tool') { var t = busy.byKey['t:' + e.id] = { tag: e.tag, text: e.text, path: e.path, state: 'now' }; busy.rows.push(t); }
      else if (e.type === 'tool_done') { var d = busy.byKey['t:' + e.id]; if (d) { d.state = e.ok === false ? 'fail' : 'ok'; } }
      else if (e.type === 'done') { if (e.ok === false) { ui.toast('반영하지 못했습니다: ' + (e.error || '')); } else { ui.toast('브레인에 반영했습니다'); } }
      if (P.cur === 'review') { drawReview(); }
    });
  } catch (err) { ui.toast('반영하지 못했습니다: ' + err.message); }
  st.busy = null;
  ui.reload();
  review();
}

// ── 탐색 ───────────────────────────────────────────────────────────────
var EXPLORE_SUB = '세 저장소와 위키를 트리로 탐색하고 문서를 엽니다. 문서에서 원본까지, 원본에서 그것을 쓰는 문서까지 근거 사슬을 따라갑니다.';
var STORE_ORDER = ['PJHbrain', 'PJHmd', 'PJHfile'];
var FOLDER = '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M3.5 7A1.5 1.5 0 0 1 5 5.5h4l2 2.5h8a1.5 1.5 0 0 1 1.5 1.5V17a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 17z"></path></svg>';
var LOCK = '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><rect x="5.500" y="10.500" width="13" height="9" rx="2"></rect><path d="M8.500 10.500V8a3.500 3.500 0 0 1 7 0v2.500"></path></svg>';
function isLocked(path) { return /^PJHbrain\/30_private(\/|$)/.test(path); }
async function kidsOf(path) {
  var st = P.explore;
  if (st.kids[path] || isLocked(path)) { return st.kids[path] || []; }
  try { st.kids[path] = (await api.get('/api/tree?path=' + enc(path))).entries || []; } catch (err) { st.kids[path] = []; ui.toast('폴더를 열지 못했습니다: ' + err.message); }
  return st.kids[path];
}
async function explore(args) {
  var st = P.explore || (P.explore = { kids: {}, open: {}, dir: '', file: null, meta: {}, chain: null, uses: null, q: '', loadingFile: '' });
  var target = args && args[0] ? args.join('/') : '';
  if (!st.kids['']) { loading('탐색', EXPLORE_SUB); await kidsOf(''); }
  if (target) { await openTarget(target); }
  else if (!st.dir) { st.open.PJHbrain = true; await kidsOf('PJHbrain'); await pickDir('PJHbrain/10_knowledge'); return; }
  if (P.cur === 'explore') { drawExplore(); }
}
async function openTarget(path) {
  var st = P.explore, parts = path.split('/'), acc = '';
  for (var i = 0; i < parts.length - 1; i++) { acc = acc ? acc + '/' + parts[i] : parts[i]; st.open[acc] = true; await kidsOf(acc); }
  var parent = parts.slice(0, -1).join('/'), entry = (st.kids[parent] || []).filter(function (e) { return e.path === path; })[0];
  if (entry && entry.dir || (!entry && parts.length === 1)) { await pickDir(path); return; }
  st.dir = parent;
  await openFile(path);
}
async function pickDir(path) {
  var st = P.explore;
  st.dir = path;
  st.file = null;
  st.chain = null;
  st.uses = null;
  st.q = '';
  st.open[path] = true;
  if (P.cur === 'explore') { drawExplore(); }
  var kids = await kidsOf(path);
  var mds = kids.filter(function (e) { return !e.dir && e.ext === 'md' && !st.meta[e.path]; }).slice(0, 40);
  if (mds.length) {
    try { ((await api.get('/api/meta?' + mds.map(function (e) { return 'path=' + enc(e.path); }).join('&'))).items || []).forEach(function (m) { st.meta[m.path] = m; }); } catch (err) { /* 제목 없이 이름만 보인다 */ }
  }
  if (P.cur === 'explore' && st.dir === path && !st.file) { drawExplore(); }
}
async function openFile(path) {
  var st = P.explore;
  st.loadingFile = path;
  st.chain = null;
  st.uses = null;
  try { st.file = await api.get('/api/file?path=' + enc(path)); }
  catch (err) { ui.toast('문서를 열지 못했습니다: ' + err.message); st.loadingFile = ''; if (P.cur === 'explore') { drawExplore(); } return; }
  st.loadingFile = '';
  if (P.cur === 'explore') { drawExplore(); root.querySelector('.manage').scrollIntoView(); window.scrollTo(0, 0); }
  api.get('/api/chain?path=' + enc(path)).then(function (c) { if (st.file && st.file.path === path) { st.chain = c; if (P.cur === 'explore') { drawExplore(true); } } }, function () {});
  api.get('/api/chain/uses?path=' + enc(path)).then(function (u) { if (st.file && st.file.path === path) { st.uses = u; if (P.cur === 'explore') { drawExplore(true); } } }, function () {});
}
function treeHtml() {
  var st = P.explore, out = [];
  function walk(entries, depth) {
    entries.forEach(function (e) {
      if (!e.dir) { return; }
      var lock = isLocked(e.path), on = st.dir === e.path && !st.file, inside = st.dir === e.path;
      out.push('<button type="button" class="tnode' + (depth === 0 ? ' is-root' : '') + (lock ? ' is-lock' : '') + (on || (inside && st.file) ? ' is-on' : '') + '" style="padding-left: ' + (8 + depth * 15) + 'px" aria-pressed="' + on + '" data-p="dir" data-path="' + esc(e.path) + '">' +
        (depth === 0 ? IC.db : lock ? LOCK : FOLDER) + '<span class="clip" style="min-width: 0">' + esc(e.name) + '</span></button>');
      if (st.open[e.path] && st.kids[e.path] && !lock) { walk(st.kids[e.path], depth + 1); }
    });
  }
  var rootKids = (st.kids[''] || []).slice().sort(function (a, b) { return STORE_ORDER.indexOf(a.path) - STORE_ORDER.indexOf(b.path); });
  walk(rootKids, 0);
  return '<nav class="tree" aria-label="저장소 트리">' + out.join('') + '</nav>';
}
function docLink(file) {
  return function (target, label) {
    var hit = file.links && file.links[target];
    if (hit && hit.path) { return '<button type="button" class="lk" data-act="open" data-path="' + esc(hit.path) + '">' + label + '</button>'; }
    if (hit && hit.url) { return '<a class="lk" href="' + esc(hit.url) + '" target="_blank" rel="noopener noreferrer">' + label + '</a>'; }
    if (/^https?:\/\//.test(target)) { return '<a class="lk" href="' + esc(target) + '" target="_blank" rel="noopener noreferrer">' + label + '</a>'; }
    return '<span class="code">' + label + '</span>';
  };
}
function docCode(file) {
  return function (code) {
    var hit = file.links && file.links[code];
    if (hit && hit.path) { return '<button type="button" class="code lk" data-act="open" data-path="' + esc(hit.path) + '">' + esc(code) + '</button>'; }
    return '<span class="code">' + esc(code) + '</span>';
  };
}
function fileBody(f) {
  var raw = '/raw?path=' + enc(f.path);
  if (f.kind === 'md' || f.kind === 'text') {
    return (f.secrets ? '<div class="banner" style="max-width: none">비밀값으로 보이는 곳 ' + f.secrets + '군데를 가렸습니다.</div>' : '') +
      '<article class="doc answer">' + (f.kind === 'md' ? MD.render(f.body || '', { link: docLink(f), code: docCode(f) }) : '<pre class="codeblock">' + esc(f.body || '') + '</pre>') + '</article>';
  }
  if (f.kind === 'pdf') { return '<iframe class="docframe" title="' + esc(f.name) + '" src="' + raw + '"></iframe>'; }
  if (f.kind === 'image') { return '<img class="docimg" alt="' + esc(f.name) + '" src="' + raw + '">'; }
  return '<div class="paths"><p class="lrow-none">이 형식은 화면에서 열지 못합니다. <a class="lk" href="' + raw + '">파일 내려받기</a></p></div>';
}
/* 위키 문서 하나를 지식 카드로 만든다. 끝나면 만든 이미지를 연다 */
async function makeDocCard(path) {
  var st = P.explore;
  if (st.cardBusy) { return; }
  if (!st.cardAsk) {
    st.cardAsk = true;
    drawExplore(true);
    setTimeout(function () { if (st.cardAsk) { st.cardAsk = false; if (P.cur === 'explore') { drawExplore(true); } } }, 5000);
    return;
  }
  st.cardAsk = false;
  st.cardBusy = true;
  drawExplore(true);
  try {
    var r = await api.send('POST', '/api/cards', { path: path });
    st.cardBusy = false;
    ui.toast('지식 카드를 만들었습니다');
    ui.reload();
    if (r.card && r.card.image) { ui.openPath(r.card.image); return; }
  } catch (err) { ui.toast('카드를 만들지 못했습니다: ' + err.message); }
  st.cardBusy = false;
  if (P.cur === 'explore') { drawExplore(true); }
}
function drawExplore(keepScroll) {
  var st = P.explore, f = st.file, y = window.scrollY;
  var crumb = (f ? f.path : st.dir).split('/'), kids = st.kids[st.dir] || [];
  var body, panel = '';
  if (f) {
    var fm = f.fm || {}, stt = fm.status === 'draft' ? '미검증' : fm.status === 'reviewed' ? '검증됨' : fm.status || '';
    body = '<div class="lbody is-split">' + treeHtml() + '<div class="docwrap"><div class="doc-h"><button type="button" class="btn-s btn-s-plain" data-p="dir" data-path="' + esc(st.dir) + '">' + IC.left + '<span>목록</span></button>' +
      '<h2 class="detail-h" style="min-width: 0">' + esc(fm.title || f.name) + '</h2>' + (stt ? '<span class="bk' + (fm.status === 'draft' ? ' bk-heat' : '') + '">[ <span class="ko">' + esc(stt) + '</span> ]</span>' : '') + '</div>' + fileBody(f) + '</div></div>';
    var info = kv('경로', '<p class="path">' + esc(f.path) + '</p>') + kv('분량', txt((f.chars ? num(f.chars) + '자 · ' : '') + day(f.mtime))) +
      (fm.type || fm.tags ? kv('머리말', txt([fm.type ? '종류 ' + fm.type : '', Array.isArray(fm.tags) ? fm.tags.join(', ') : '', fm.source ? '' : ''].filter(Boolean).join(' · '))) : '');
    var chain = st.chain ? ui.chainHtml(st.chain, stt) : '<p class="pane-note">근거 사슬을 따라가는 중입니다.</p>';
    var uses = '';
    if (st.uses) {
      var flat = [];
      (function walk(list, depth) { (list || []).forEach(function (u) { flat.push([u, depth]); walk(u.usedBy, depth + 1); }); })(st.uses.usedBy, 0);
      uses = flat.length ? '<div class="chain">' + flat.map(function (x, i) { return ui.nodeHtml(x[0], 'cn' + (x[1] > 0 ? ' is-d2' : '') + (i === flat.length - 1 ? ' is-last' : ''), x[0].via || ''); }).join('') + '</div>' : '<p class="pane-note">' + esc(st.uses.note || '이것을 출처로 쓰는 문서를 찾지 못했습니다.') + '</p>';
    }
    var inboxDoc = /^PJHmd\//.test(f.path) && f.kind === 'md';
    /* 위키 문서는 지식 카드로 만들 수 있다(B4). 비용이 드는 일이라 한 번 더 눌러야 만든다 */
    var wikiDoc = /^PJHbrain\/10_knowledge\/wiki\/.+\.md$/.test(f.path) && !/INDEX\.md$/.test(f.path);
    panel = head('문서') + '<div class="detail">' + info + kv('근거 사슬 (이 문서의 출처)', chain) + kv('이 문서를 출처로 쓰는 곳', uses || '<p class="pane-note">찾는 중입니다.</p>') +
      (inboxDoc ? '<div><button type="button" class="btn-s btn-s-ink" style="min-height: 34px" data-p="promote" data-path="' + esc(f.path) + '">승격 요청</button></div>' : '') +
      (wikiDoc ? '<div class="pane-act"><button type="button" class="btn-s' + (st.cardAsk ? ' btn-s-heat' : '') + '" style="min-height: 34px" data-p="card" data-path="' + esc(f.path) + '"' + (st.cardBusy ? ' disabled' : '') + '>' + (st.cardBusy ? '카드를 만드는 중' : st.cardAsk ? '한 번 더 누르면 만듭니다' : '지식 카드 만들기') + '</button>' +
        '<span class="pane-note" style="margin: 0">이 문서의 제목과 핵심으로 이미지 한 장을 만듭니다. OpenAI 이미지 API의 비용이 듭니다.</span></div>' : '') + '</div>';
  } else {
    var q = st.q.trim().toLowerCase();
    var list = kids.filter(function (e) { var m = st.meta[e.path]; return !q || (e.name + ' ' + ((m && m.title) || '') + ' ' + ((m && m.summary) || '')).toLowerCase().indexOf(q) >= 0; }).map(function (e) {
      var m = st.meta[e.path] || {};
      if (e.dir) { return { id: 'dir:' + e.path, lead: '폴더', title: e.name, sub: isLocked(e.path) ? '비공개 폴더' : '', right: '', cls: 'st-rest' }; }
      return { id: 'file:' + e.path, lead: e.ext || '파일', title: m.title || e.name, sub: m.summary || (m.title ? e.name : ''), rightHtml: '<span class="lrow-r t">' + (m.chars ? num(m.chars) + '자' : when(e.mtime)) + (m.status === 'draft' ? ' · 미검증' : '') + '</span>' };
    });
    var none = isLocked(st.dir) ? '비공개 폴더입니다. 체인이 읽지 않으며 이 화면에서도 열지 않습니다.' : st.loadingFile ? '문서를 여는 중입니다.' : q ? '검색 결과가 없습니다.' : st.kids[st.dir] ? '빈 폴더입니다.' : '불러오는 중입니다.';
    body = '<div class="lbody is-split">' + treeHtml() + rows(list, none) + '</div>';
  }
  root.innerHTML = page({
    title: '탐색', sub: EXPLORE_SUB,
    bar: '<p class="crumb"><span class="path">' + esc(crumb.join(' / ')) + '</span><span class="t">' + (f ? '' : '항목 ' + kids.length + '건') + '</span></p>' +
      (f ? '' : '<label class="find">' + '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5"></circle><path d="m20 20-4.2-4.2"></path></svg><span class="sr-only">문서 검색</span><input id="p-find" type="text" placeholder="이 폴더에서 검색" value="' + esc(st.q) + '"></label>'),
    body: body, panel: panel, wide: !!f,
    foot: '30_private는 비공개 폴더입니다. 위키의 미검증 표시는 본인이 원문과 대조하지 않은 정리라는 뜻입니다.'
  });
  if (keepScroll) { window.scrollTo(0, y); }
}

// ── 에이전트 모니터링 ──────────────────────────────────────────────────
var MON_SUB = '체인이 언제 무엇을 읽고 썼는지 보여 줍니다. 쓴 실행은 되돌릴 수 있습니다.';
var PARTS = {
  people: ['수집 채널', '사용자', '프런트엔드의 입력 칸으로 URL, 글, 파일을 수집한다. 폰과 맥의 공유하기는 발표 뒤에 붙인다.'],
  receiver: ['수집 파이프라인', '코드', '수집된 입력을 파일과 텍스트로 분류해 PJH file과 PJH md의 인박스에 저장한다.'],
  file: ['PJH file', '저장소', '파일 원본. 내 드라이브/pos/PJHfile'],
  md: ['PJH md', '저장소', '작업 문서. 브레인의 전 단계. 내 드라이브/pos/PJHmd'],
  lifter: ['체인 · 승격', '에이전트', '체인이 승인된 문서를 출처와 함께 위키로 정리한다. 확인 모드에서는 승인한 차례에만 쓴다.'],
  /* 검토·승격 화면을 꺼 두면 이 문은 큐가 아니라 승인 자체를 뜻한다: 확인 모드의 대화 속 승인, 자동 모드의 미검증 표시와 되돌리기 */
  gate: PJH.REVIEW_PAGE ? ['검토·승격 큐', '사용자', '수집된 문서 가운데 브레인에 반영할 것을 사용자가 승인한다. 승인 전에는 반영되지 않는다.']
    : ['승인', '사용자', '자동 모드에서는 체인이 바로 반영하고 미검증으로 표시한다. 실행마다 되돌릴 수 있다. 확인 모드에서는 대화에서 본인이 승인한 것만 반영된다.'],
  brain: ['PJH 브레인', '저장소', '지식 베이스. 승인된 문서만 반영된다. 내 드라이브/pos/PJHbrain'],
  picker: ['체인 · 검색', '에이전트', '체인이 관련 문서를 찾아 읽고 출처와 함께 응답한다. 승격을 하는 것과 같은 에이전트다.'],
  screen: ['프런트엔드', '코드', '이 화면. 백엔드 API를 호출한다.'],
  mcp: ['MCP 서버', '코드', '외부 AI의 질의를 받는 읽기 전용 인터페이스.'],
  external: ['외부 AI', '외부 AI', '작업용 AI와 개인용 에이전트. MCP 서버로 질의하거나 저장소에 직접 접근한다.'],
  vault: ['1Password', '저장소', '비밀값. 값은 화면에 표시하지 않는다.'],
  work: ['프로젝트', '저장소', '소스 코드를 관리하는 로컬 폴더'],
};
var CALL = { people: [0.187, 0.02, 'b'], lifter: [0.33, 0.12, 'b'], receiver: [0.43, 0.03, 'b'], file: [0.56, 0.10, 'b'], vault: [0.62, 0.22, 'b'], brain: [0.73, 0.30, 'b'], picker: [0.80, 0.40, 'b'], screen: [0.84, 0.50, 'l'], mcp: [0.87, 0.585, 'l'], external: [0.93, 0.69, 'l'], work: [0.11, 0.44, 'r'], md: [0.27, 0.56, 'r'], gate: [0.45, 0.84, 't'] };
var fig = null, figLoading = null;
function loadFig() {
  if (window.PJHChainFig) { return Promise.resolve(); }
  if (!figLoading) { figLoading = new Promise(function (ok) { var s = document.createElement('script'); s.src = '/fig-chain.js'; s.onload = ok; s.onerror = ok; document.head.appendChild(s); }); }
  return figLoading;
}
async function monitor(args) {
  /* 설정은 따로 된 화면으로 옮겼다(settings.js, #/settings). 예전 주소로 오면 그리로 보낸다.
     이 파일의 설정 탭 코드(autoHtml, nudgeHtml, petSetHtml 등)는 지우지 않고 남겨 두었다. 지금은 쓰지 않는다 */
  if (args && args[0] === 'set') { location.replace('#/settings'); return; }
  var st = P.monitor || (P.monitor = { tab: 'act', runs: null, act: null, sel: '', run: null, part: '', confirm: '', cands: 0, pet: 'idle' });
  if (args && args[0] === 'brief') { st.tab = args[0]; st.sel = ''; st.run = null; st.part = ''; }
  if (!st.runs) { loading('PJH chain 실행 현황', MON_SUB); }
  try {
    var r = await Promise.all([api.get('/api/runs'), api.get('/api/activity?order=desc&limit=200'), ui.reload(), loadFig()]);
    st.runs = r[0].items || [];
    st.act = r[1].items || [];
  } catch (err) { ui.toast('기록을 불러오지 못했습니다: ' + err.message); st.runs = st.runs || []; st.act = st.act || []; }
  if (P.cur === 'monitor') { drawMonitor(); }
  loadExtras();
}
/* 설정과 브리핑 탭이 쓰는 것: 정리의 상태, 먼저 챙기기의 목록, 브리핑. 하나가 안 와도 나머지는 그린다 */
async function loadExtras() {
  var st = P.monitor;
  await Promise.all([
    api.get('/api/dream').then(function (d) { st.dream = d; }, function () { st.dream = st.dream || null; }),
    api.get('/api/nudges').then(function (n) { st.nudges = n; }, function () { st.nudges = st.nudges || null; }),
    api.get('/api/briefing').then(function (b) { st.brief = b; }, function () { st.brief = st.brief || null; })
  ]);
  if (P.cur !== 'monitor') { return; }
  if (st.tab === 'set') { drawSettings(); } else if (st.tab === 'brief') { drawMonitor(); }
  if (st.dream && (st.dream.running || st.dream.queued)) { pollDream(); }
}
function hotParts() {
  var a = S.st && S.st.agent && S.st.agent.running, q = (S.st && S.st.queue && S.st.queue.candidate) || 0, pend = ((S.st && S.st.chats) || []).filter(function (c) { return c.pending; }).length;
  return { lifter: !!(a && a.kind === 'chatWrite'), picker: !!(a && a.kind !== 'chatWrite'), gate: q + pend > 0 };
}
function drawMonitor() {
  var st = P.monitor, stt = S.st || {}, c = stt.counts || {}, running = stt.agent && stt.agent.running, hot = hotParts();
  var waiting = ((stt.queue && stt.queue.candidate) || 0) + (stt.chats || []).filter(function (x) { return x.pending; }).length;
  var counts = '<div class="m-counts"><span class="bk">[ <span class="ko">오늘 저장</span> <b>' + ((stt.today && stt.today.count) || 0) + '</b> ]</span><span class="bk' + (waiting ? ' bk-heat' : '') + '">[ <span class="ko">승인 대기</span> <b>' + waiting + '</b> ]</span><span class="bk">[ <span class="ko">위키</span> <b>' + (c.wikiPages || 0) + '</b> ]</span></div>';
  var isSet = st.tab === 'set', noFig = isSet || st.tab === 'brief';
  var top = (running ?'<div class="banner" style="max-width: none">' + DML + '<span style="min-width: 0"><b>실행 중</b> · ' + esc(running.label || running.name || '') + '</span><button type="button" class="btn-s" data-p="cancel" style="margin-left: auto">중지</button></div>' : '') +
    (noFig ? '' : '<div class="figbox' + (window.PJHChainFig ? '' : ' is-empty') + '"><div class="fig-in"><div class="fig-host" id="fig-host"></div><div class="fig-leads" id="fig-leads" aria-hidden="true"></div>' +
    Object.keys(PARTS).map(function (id) { return '<button type="button" class="fig-tag' + (st.part === id ? ' is-on' : '') + (hot[id] ? ' is-hot' : '') + '" data-p="part" data-id="' + id + '">' + esc(PARTS[id][0]) + '</button>'; }).join('') + '</div>' +
    '<p class="fig-note"><span class="hide-narrow">부품이나 이름표를 선택하면 오른쪽에 역할이 표시됩니다. </span>문 앞의 카드는 승인 대기 ' + waiting + '건, 꽂이의 카드는 위키 문서 ' + (c.wikiPages || 0) + '건입니다.</p></div>');
  var body = '';
  if (isSet) { body = petSetHtml() + '<div class="m-sec" id="set-auto">' + autoHtml() + '</div><div class="m-sec" id="set-nudge">' + nudgeHtml() + '</div>'; }
  else if (st.tab === 'brief') { body = briefHtml(); }
  else if (st.tab === 'runs') {
    body = rows((st.runs || []).map(function (r) {
      var w = r.wrote, name = ui.modelName(r.model || r.modelAsked);
      return { id: 'run:' + r.id, on: st.sel === r.id, lead: when(r.startedAt), title: r.label || r.name, sub: [r.name, name, r.mode === 'auto' ? '자동' : r.mode === 'confirm' ? '확인' : '', ui.secs(r.durationMs), r.readChars ? num(r.readChars) + '자 읽음' : ''].filter(Boolean).join(' · '),
        rightHtml: !r.ok ? '<span class="lrow-r st st-bad">실패</span>' : w ? '<span class="lrow-r diff' + (w.reverted ? '" style="opacity: 0.45' : '') + '"><b class="plus">+' + (w.created || 0) + '</b><b class="til">~' + (w.edited || 0) + '</b></span>' : '<span class="lrow-r st st-rest">읽기</span>' };
    }), '아직 실행 기록이 없습니다.');
  } else if (st.tab === 'map') {
    function chip(id) { return '<button type="button" class="pc' + (st.part === id ? ' is-on' : '') + (hot[id] ? ' is-hot' : '') + '" aria-pressed="' + (st.part === id) + '" data-p="part" data-id="' + id + '">' + esc(PARTS[id][0]) + '</button>'; }
    var AR = '<svg class="ic ic-xs pc-arrow" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14"></path><path d="m13 6 6 6-6 6"></path></svg>', DOT = '<span class="pc-or" aria-hidden="true">·</span>';
    function pathRow(name, items, note) { return '<div class="path-row"><span class="path-n">' + name + '</span>' + items.join('') + '<span class="path-note hide-narrow">' + note + '</span></div>'; }
    body = '<div class="m-sec"><h2 class="m-h">경로 4</h2><div class="paths">' +
      pathRow('수집 경로', [chip('people'), AR, chip('receiver'), AR, chip('file'), DOT, chip('md')], '파일 원본은 PJH file에, 텍스트는 PJH md에') +
      pathRow('승격 경로', [chip('md'), AR, chip('lifter'), AR, chip('gate'), AR, chip('brain')], '확인 모드에서는 승인한 뒤에 쓴다') +
      pathRow('검색 경로', [chip('brain'), AR, chip('picker'), AR, chip('screen'), DOT, chip('mcp')], '프런트엔드는 사용자에게, MCP 서버는 외부 AI에게') +
      pathRow('직접 접근', [chip('external'), AR, chip('file'), DOT, chip('md'), DOT, chip('brain')], 'PJH chain을 거치지 않음') + '</div></div>' +
      '<div class="m-sec"><h2 class="m-h">저장소 5</h2><div class="stores">' + ['file', 'md', 'brain', 'vault', 'work'].map(function (id) { return '<button type="button" class="store' + (st.part === id ? ' is-on' : '') + '" data-p="part" data-id="' + id + '"><span class="store-n">' + esc(PARTS[id][0]) + '</span><span class="store-d">' + esc(PARTS[id][2]) + '</span></button>'; }).join('') + '</div></div>';
  } else {
    body = rows((st.act || []).map(function (a) {
      /* 에이전트의 이름은 체인이다. 백엔드가 옛 이름으로 적어 보낸 줄도 화면에서는 이름으로 보인다 */
      return { id: 'act:' + a.id, on: !!a.runId && st.sel === a.runId, lead: when(a.at), title: named(a.text), sub: [a.actor === 'agent' ? '체인' : (a.who || a.actorName), a.typeName, named(a.detail)].filter(Boolean).join(' · '), right: a.resultName || '', cls: a.result === 'ok' ? 'st-ok' : a.result === 'fail' ? 'st-bad' : a.result === 'wait' ? 'st-heat' : 'st-rest' };
    }), '아직 활동이 없습니다. 저장하거나 질문하면 여기에 시간순으로 쌓입니다.');
  }
  var panel = '';
  if (st.sel && st.run) { panel = runPanel(st.run); }
  else if (st.sel) { panel = head('실행') + '<div class="detail"><p class="pane-note">실행 기록을 불러오는 중입니다.</p></div>'; }
  else if (st.part) { var p = PARTS[st.part]; panel = head(p[1]) + '<div class="detail">' + title(p[0], hot[st.part] ? '진행 중' : '', 'st-heat') + kv('역할', txt(p[2])) + (st.part === 'gate' && PJH.REVIEW_PAGE ? '<div><a class="btn-s" style="min-height: 34px" href="#/review">브레인으로 이동</a></div>' : '') + '</div>'; }
  root.innerHTML = page({
    title: 'PJH chain 실행 현황', sub: MON_SUB, counts: counts, top: top,
    bar: tabs([{ id: 'act', name: '활동', n: (st.act || []).length }, { id: 'runs', name: '실행 기록', n: (st.runs || []).length }, { id: 'map', name: '구조' }, { id: 'brief', name: '브리핑' }], st.tab),
    body: body, panel: panel, wide: !!(st.sel && st.run)
  });
  mountFig(waiting, c.wikiPages || 0);
  if (isSet) { mountPetSet(); } else { dropPetSet(); }
}

// ── 설정: 자율 실행과 먼저 챙기기 (B1) ─────────────────────────────────
/* 설정의 칸은 GET·PUT /api/settings의 것이다. 켜고 끄면 바로 저장한다.
   캐릭터 미리 보기를 다시 띄우지 않으려고 이 두 단만 따로 다시 그린다(drawSettings) */
var ICON_MINUS = '<svg class="ic ic-xs" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 12h12"></path></svg>';
var ICON_PLUS = '<svg class="ic ic-xs" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 6v12"></path><path d="M6 12h12"></path></svg>';
function sw(on, act, id, label) {
  return '<button type="button" class="sw' + (on ? ' is-on' : '') + '" role="switch" aria-checked="' + !!on + '" aria-label="' + esc(label) + '" data-p="' + act + '" data-id="' + esc(id || '') + '"><span class="sw-k"></span></button>';
}
function setRow(name, desc, ctl) {
  return '<div class="mrow is-set"><span class="mrow-n">' + esc(name) + '</span><span class="mrow-d">' + esc(desc) + '</span><span class="mrow-s">' + ctl + '</span></div>';
}
function seg2(key, cur, opts) {
  return '<div class="seg" role="group" aria-label="' + esc(key) + '">' + opts.map(function (o) {
    return '<button type="button" class="' + (o[0] === cur ? 'is-on' : '') + '" aria-pressed="' + (o[0] === cur) + '" data-p="set-policy" data-id="' + key + ':' + o[0] + '">' + esc(o[1]) + '</button>';
  }).join('') + '</div>';
}
function autoHtml() {
  var s = (S.st && S.st.settings) || {}, pol = s.policy || {}, d = P.monitor.dream || {}, run = d.running, last = d.last;
  var status = run ? DML + '<span>정리하는 중 · ' + esc(named(run.step || '')) + '</span>'
    : last ? '<span>마지막 정리 ' + esc(when(last.endedAt || last.startedAt)) + ' · ' + esc(last.triggerName || '') + ' · 문서 ' + (last.docs || 0) + '건 · 반영 ' + (last.applied || 0) + '건 · 확정 대기 ' + (last.waiting || 0) + '건' + (last.ok === false ? ' · 실패' : '') + '</span>'
    : '<span>아직 정리한 적이 없습니다</span>';
  return '<h2 class="m-h">자율 실행</h2><div class="paths">' +
    setRow('수집 직후 정리', '수집이 끝나면 정리(Dreaming)가 문서마다 후보를 만듭니다', sw(!!s.autoOnIntake, 'set-toggle', 'autoOnIntake', '수집 직후 정리')) +
    setRow('정해진 시각에 정리', '서버가 떠 있는 동안 하루 한 번 돕니다', '<input class="set-time t" type="time" id="set-dream-at" value="' + esc(s.dreamAt || '07:30') + '"' + (s.dreamAt ? '' : ' disabled') + ' aria-label="정리할 시각">' + sw(!!s.dreamAt, 'set-dream-at', '', '정해진 시각에 정리')) +
    setRow('한 번에 볼 문서 수', '정리가 한 번에 보는 문서 수의 상한입니다', '<span class="stepper"><button type="button" class="btn-ic" data-p="set-docs" data-id="-1" aria-label="줄이기">' + ICON_MINUS + '</button><b class="t">' + (s.autoMaxDocs || 3) + '</b><button type="button" class="btn-ic" data-p="set-docs" data-id="1" aria-label="늘리기">' + ICON_PLUS + '</button></span>') +
    setRow('남의 자료의 요약', '위키 초안으로 반영합니다. 미검증 표시와 실행 전 사본이 남아 되돌릴 수 있습니다', seg2('knowledge', pol.knowledge || 'auto', [['auto', '스스로 반영'], ['confirm', '후보로만']])) +
    setRow('본인의 결정과 판단', '늘 후보로만 올리고 본인의 확정을 기다립니다', '<span class="st st-rest">확정 필요</span>') +
    setRow('PJH md 안의 자리', '규칙표로 분명한 것만 옮깁니다. 애매하면 후보에 표시만 합니다', seg2('place', pol.place || 'rule', [['rule', '규칙표로 옮김'], ['confirm', '옮기지 않음']])) +
    '<div class="mrow is-set"><span class="mrow-d set-status">' + status + '</span><span class="mrow-s"><button type="button" class="btn-s" data-p="dream-run"' + (run ? ' disabled' : '') + '>지금 정리 실행</button></span></div></div>';
}
var NUDGE = {
  /* 검토·승격 화면을 꺼 두면 승인 대기는 에이전트 모니터링을, 오래된 인박스 문서는 탐색의 인박스를 가리킨다 */
  pending: ['승인 대기', PJH.REVIEW_PAGE ? '#/review' : '#/monitor'],
  staleInbox: ['인박스에 7일 넘게 있는 문서', PJH.REVIEW_PAGE ? '#/review' : '#/explore/' + encodeURIComponent('PJHmd/00. 인박스')],
  check: ['기계 점검에서 걸린 것', '#/monitor'],
  drafts: ['미검증 위키 문서', '#/explore']
};
function nudgeHtml() {
  var s = (S.st && S.st.settings) || {}, n = P.monitor.nudges, items = (n && n.items) || [], on = s.nudges !== false;
  var list = !on ? '<p class="lrow-none">먼저 챙기기가 꺼져 있습니다.</p>'
    : !n ? '<p class="lrow-none">불러오는 중입니다.</p>'
    : !items.length ? '<p class="lrow-none">지금 챙길 것이 없습니다.</p>'
    : items.map(function (it) {
      var def = NUDGE[it.id] || [it.title, '#/'], names = (it.items || []).slice(0, 3).map(function (x) { return x.title || ui.base(x.path || ''); }).filter(Boolean).join(', ');
      return '<a class="mrow" href="' + def[1] + '"><span class="mrow-n">' + esc(def[0]) + '</span><span class="mrow-d clip">' + esc(names) + '</span><span class="mrow-s st ' + (it.level === 'warn' ? 'st-bad' : it.level === 'todo' ? 'st-heat' : 'st-rest') + '">' + num(it.count) + '건</span></a>';
    }).join('');
  return '<h2 class="m-h">먼저 챙기기</h2><div class="paths">' +
    setRow('먼저 챙기기', '승인 대기, 오래된 인박스 문서, 점검 문제, 미검증 문서를 계산해 새 대화 화면에 알립니다', sw(on, 'set-toggle', 'nudges', '먼저 챙기기')) + list + '</div>';
}
function drawSettings() {
  var a = document.getElementById('set-auto'), n = document.getElementById('set-nudge');
  if (a) { a.innerHTML = autoHtml(); }
  if (n) { n.innerHTML = nudgeHtml(); }
}
async function putSettings(patch) {
  try { var r = await api.send('PUT', '/api/settings', patch); if (S.st) { S.st.settings = r; } }
  catch (err) { ui.toast('설정을 저장하지 못했습니다: ' + err.message); }
  drawSettings();
  if (patch.nudges !== undefined) {
    try { P.monitor.nudges = await api.get('/api/nudges'); } catch (err2) { /* 앞의 것을 둔다 */ }
    drawSettings();
    ui.reload();
  }
}
var dreamTimer = 0;
async function pollDream() {
  clearTimeout(dreamTimer);
  try { P.monitor.dream = await api.get('/api/dream'); } catch (err) { return; }
  if (P.cur === 'monitor' && P.monitor.tab === 'set') { drawSettings(); }
  if (P.monitor.dream.running || P.monitor.dream.queued) { dreamTimer = setTimeout(pollDream, 3000); }
  else { ui.reload(); }
}
async function runDream() {
  try {
    var r = await api.send('POST', '/api/dream', {});
    ui.toast(r.already ? '정리가 이미 실행 중입니다' : PJH.REVIEW_PAGE ? '정리를 시작했습니다. 끝나면 브레인 화면에 승격 후보가 올라옵니다' : '정리를 시작했습니다. 끝나면 활동에 결과가 나옵니다');
  } catch (err) { ui.toast('정리를 시작하지 못했습니다: ' + err.message); return; }
  pollDream();
}

// ── 브리핑 (B3) ────────────────────────────────────────────────────────
/* 확정된 기억만으로 만든 코어 기억. 체인을 부를 때마다 고정으로 들어간다. 게이지는 GET /api/briefing의 ratio로 그린다 */
function briefHtml() {
  var st = P.monitor, b = st.brief;
  if (!b) { return '<div class="paths"><p class="lrow-none">브리핑을 불러오는 중입니다.</p></div>'; }
  var lim = b.limit || 2000, lo = (b.target && b.target[0]) || 0, pct = Math.max(0, Math.min(1, b.ratio || 0)), c = b.counts || {};
  /* 브리핑에 적힌 수는 만들 때의 것이다. 그 뒤에 미검증 문서가 늘었으면 지금의 수를 같이 적는다(QA 12-01: 옛 숫자가 지금 것처럼 읽힘) */
  var draftNow = S.st && S.st.counts ? S.st.counts.wikiDraft : null;
  var mix = '정의 문서 ' + (c.me || 0) + '건, 확정한 결정 ' + (c.decisions || 0) + '건, 검증된 위키 문서 ' + (c.wiki || 0) + '건으로 만들었습니다.' + (c.wikiDraft ? ' 만들 때 미검증 위키 문서 ' + c.wikiDraft + '건은 넣지 않았습니다' + (draftNow != null && draftNow !== c.wikiDraft ? '(지금은 ' + draftNow + '건입니다)' : '') + '.' : '');
  var h = '<div class="m-sec"><h2 class="m-h">브리핑</h2><div class="brief">' +
    '<div class="brief-n"><b class="t">' + num(b.tokens) + '</b><span class="t">/ ' + num(lim) + '토큰</span><span class="st ' + (b.tokens < lo ? 'st-rest' : 'st-ok') + '" style="margin-left: auto">' + (b.tokens < lo ? '목표보다 적음' : '목표 범위') + '</span></div>' +
    '<div class="gauge" role="meter" aria-label="브리핑의 토큰 수" aria-valuemin="0" aria-valuemax="' + lim + '" aria-valuenow="' + (b.tokens || 0) + '"><span class="gauge-goal" style="left: ' + (lo / lim * 100).toFixed(1) + '%"></span><span class="gauge-fill" style="width: ' + (pct * 100).toFixed(1) + '%"></span></div>' +
    '<p class="pane-note">확정된 기억만으로 만든 코어 기억입니다. 체인을 부를 때마다 고정으로 들어갑니다. 목표는 ' + num(lo) + '~' + num(lim) + '토큰이고, 토큰 수는 어림입니다.</p>' +
    '<p class="pane-note">' + esc(mix) + '</p>' +
    '<div class="pane-act"><button type="button" class="btn-s" data-p="brief-rebuild">다시 만들기</button><button type="button" class="btn-s btn-s-plain" aria-expanded="' + !!st.briefOpen + '" data-p="brief-open">' + (st.briefOpen ? '본문 접기' : '본문 보기') + '</button><span class="pane-note t" style="margin: 0; text-align: right">만든 때 ' + esc(when(b.builtAt)) + '</span></div></div></div>';
  if (st.briefOpen) { h += '<div class="doc answer">' + MD.render(b.text || '', { headingShift: 1 }) + '</div>'; }
  h += '<div class="m-sec"><h2 class="m-h">들어간 재료 ' + (b.sources || []).length + '</h2>' + rows((b.sources || []).map(function (s, i) {
    return { id: 'doc:' + s.path, lead: String(i + 1), title: s.title, sub: s.kindName + ' · ' + ui.short(s.path), right: num(s.tokens) + '토큰' };
  }), '아직 들어간 재료가 없습니다.') + '</div>';
  if (b.dropped && b.dropped.length) {
    h += '<div class="m-sec"><h2 class="m-h">상한을 넘어 뺀 재료 ' + b.dropped.length + '</h2>' + rows(b.dropped.map(function (s, i) {
      return { id: 'doc:' + s.path, lead: String(i + 1), title: s.title, sub: s.kindName + ' · ' + (s.why || ui.short(s.path)), right: '뺌' };
    }), '') + '</div>';
  }
  return h;
}

// ── 설정: 에이전트 캐릭터 ──────────────────────────────────────────────
/* Mobbin의 Grok Bot 에이전트 설정 화면처럼 캐릭터를 고르는 칸을 둔다. 조작판은 chain-agent.js의 것을 그대로 넣고,
   왼쪽에 미리 보기를 붙였다. 고른 값은 이 기기에 저장되고 새 대화와 세션의 캐릭터가 따라 바뀐다 */
var PET_NOTE = {
  idle: ['할 일이 없을 때', '숨 쉬고 깜빡이며 포인터를 따라 몸을 돌립니다'],
  listening: ['입력 칸에 글을 쓰는 동안', '입력 칸 쪽으로 몸을 돌려 내려다봅니다'],
  searching: ['체인이 파일을 읽거나 찾는 동안', '몸이 점 셋으로 바뀌어 물결칩니다'],
  answering: ['응답을 작성하는 동안', '일하는 몸짓을 하고, 이따금 띠가 몸을 한 바퀴 돕니다'],
  writing: ['브레인에 쓰거나 수집하는 동안', '일하는 몸짓을 하고, 이따금 띠가 몸을 한 바퀴 돕니다'],
  awaiting: ['승인을 기다리는 동안', '눈을 가늘게 뜨고 기다립니다'],
  done: ['차례가 끝났을 때', '몇 바퀴 돌며 띠가 날리고 눈이 웃습니다'],
  error: ['끝내지 못했을 때', '몸이 느낌표로 바뀝니다']
};
var petView = null, petCtl = null;
function petNote(id) { var n = PET_NOTE[id] || PET_NOTE.idle; return '<b style="color: var(--ink-2); font-weight: 500">' + esc(n[0]) + '</b><br>' + esc(n[1]); }
function petSetHtml() {
  var CA = window.ChainAgent, cur = P.monitor.pet || 'idle';
  if (!CA) { return '<div class="paths"><p class="lrow-none">캐릭터를 불러오지 못했습니다.</p></div>'; }
  return '<div class="m-sec"><h2 class="m-h">캐릭터</h2><div class="petset"><div class="petset-view"><div class="petset-stage" id="pet-view"></div>' +
    '<div class="petset-states" role="group" aria-label="상태 미리 보기">' + CA.ORDER.map(function (id) {
      return '<button type="button" class="pc' + (id === cur ? ' is-on' : '') + '" aria-pressed="' + (id === cur) + '" data-p="petstate" data-id="' + id + '">' + esc(CA.STATES[id].ko) + '</button>';
    }).join('') + '</div><p class="petset-does" id="pet-does">' + petNote(cur) + '</p></div><div class="petset-ctl" id="pet-ctl"></div></div>' +
    '<p class="pane-note">고른 형태·모양·색상은 새 대화와 세션의 입력 칸에 똑같이 나옵니다. 움직임은 체인의 상태를 따릅니다.</p></div>';
}
function dropPetSet() {
  if (petView) { var h = petView.host; try { petView.destroy(); } catch (err) { /* 이미 사라진 자리 */ } if (h && h.parentNode) { h.parentNode.removeChild(h); } petView = null; }
  if (petCtl) { try { petCtl.destroy(); } catch (err2) { /* 이미 사라진 자리 */ } petCtl = null; }
}
function markPet() {
  var cur = P.monitor.pet || 'idle', note = document.getElementById('pet-does');
  Array.prototype.forEach.call(root.querySelectorAll('[data-p="petstate"]'), function (b) { var on = b.getAttribute('data-id') === cur; b.classList.toggle('is-on', on); b.setAttribute('aria-pressed', on); });
  if (note) { note.innerHTML = petNote(cur); }
}
function mountPetSet() {
  var CA = window.ChainAgent, view = document.getElementById('pet-view'), ctl = document.getElementById('pet-ctl'), st = P.monitor;
  dropPetSet();
  if (!CA || !view || !ctl) { return; }
  var host = document.createElement('div');
  view.appendChild(host);
  petView = CA.mount(host, { size: 184, state: st.pet || 'idle', mode: ui.mode(), onState: function (s) { st.pet = s; markPet(); } });
  petCtl = CA.mountSettings(ctl);
}
/* 이 화면을 떠나면 미리 보기를 내린다. 캐릭터는 화면에 하나만 돈다 */
window.addEventListener('hashchange', function () { if (!/^#\/monitor/.test(location.hash)) { dropPetSet(); } });
function runPanel(r) {
  var st = P.monitor, w = r.write, h = head('실행') + '<div class="detail">' + title(r.label || r.name || r.id, r.ok ? (w ? (w.reverted ? '되돌림' : '브레인에 씀') : '완료') : '실패', r.ok ? (w && !w.reverted ? 'st-ok' : 'st-rest') : 'st-bad');
  h += '<div class="chg">' + [['종류', r.name], ['모델', ui.modelName(r.model || r.modelAsked)], ['추론 강도', r.effort ? ui.effortName(r.effort) : ''], ['모드', r.meta && r.meta.mode === 'auto' ? '자동' : r.meta && r.meta.mode === 'confirm' ? '확인' : ''], ['걸린 시간', r.durationMs ? ui.secs(r.durationMs) : ''], ['읽은 글자 수', r.readChars ? num(r.readChars) + '자' : ''], ['실행 id', r.id]]
    .filter(function (x) { return x[1]; }).map(function (x) { return '<div class="chg-r"><span class="kv-k">' + esc(x[0]) + '</span><span class="path" style="margin-left: auto; text-align: right">' + esc(x[1]) + '</span></div>'; }).join('') + '</div>';
  if (r.error) { h += kv('오류', '<p class="detail-t" style="color: var(--bad)">' + esc(r.error) + '</p>'); }
  if (w) {
    var files = (w.created || []).map(function (p) { return ['+', 'plus', p]; }).concat((w.edited || []).map(function (p) { return ['~', 'til', p]; }));
    if (w.check) { h += '<div class="chk' + (w.check.ok ? '' : ' is-off') + '">' + IC.check + '<span>' + esc((w.check.ok ? '기계 점검 통과' : '점검 문제 ' + ((w.check.problems || []).length) + '건') + (w.check.summary ? ' · ' + w.check.summary : '')) + '</span></div>'; }
    if (files.length) { h += kv('바뀐 파일 ' + files.length, '<div class="chg">' + files.map(function (f) { return '<div class="chg-r"><span class="pl-m ' + f[1] + '">' + f[0] + '</span><button type="button" class="path" data-act="open" data-path="PJHbrain/' + esc(f[2]) + '">' + esc(f[2]) + '</button></div>'; }).join('') + '</div>'); }
    if (!w.reverted && files.length) { h += '<div class="pane-act"><button type="button" class="btn-s' + (st.confirm === r.id ? ' btn-s-heat' : '') + '" data-p="revert" data-run="' + esc(r.id) + '">' + (st.confirm === r.id ? '되돌리기 확인' : '되돌리기') + '</button><span class="pane-note" style="margin: 0">고친 문서만 실행 전으로 되돌립니다. 새 문서는 지우지 않습니다.</span></div>'; }
    if (w.reverted) { h += kv('되돌림', txt('복원 ' + ((w.reverted.restored || []).length) + '건, 남긴 새 문서 ' + ((w.reverted.createdLeft || []).length) + '건')); }
  }
  var lines = r.lines || [];
  if (lines.length) {
    h += kv('읽고 쓴 것 ' + lines.length, '<div class="stp-list" style="margin: 2px 0 0">' + lines.map(function (t) {
      return '<div class="sr' + (t.kind === 'write' || t.kind === 'edit' ? ' is-w' : t.kind === 'code' || t.kind === 'shell' ? ' is-code' : '') + (t.ok === false ? ' is-bad' : '') + '"><span class="sr-tag">' + esc(t.tag || '') + '</span>' + (t.path ? '<button type="button" class="path clip" data-act="open" data-path="' + esc(t.path) + '">' + esc(ui.short(t.path)) + '</button>' : '') + '<span class="sr-x clip">' + esc(t.text || '') + '</span><span class="sr-r t">' + (t.chars ? num(t.chars) + '자' : '') + '</span></div>';
    }).join('') + '</div>');
  }
  if (r.meta && r.meta.chatId) { h += '<div><a class="btn-s" style="min-height: 34px" href="#/c/' + enc(r.meta.chatId) + '">이 대화 열기</a></div>'; }
  return h + '</div>';
}
function mountFig(waiting, pages) {
  var kit = window.PJHChainFig, host = document.getElementById('fig-host'), st = P.monitor;
  if (!kit || !host) { return; }
  if (fig) { try { fig.destroy(); } catch (err) { /* 이미 사라진 자리 */ } fig = null; }
  fig = kit.mount(host, { receiving: S.run && S.run.intake ? 2 : 0, waiting: Math.min(8, waiting), pages: Math.min(24, pages) });
  fig.onSelect(function (id) { if (P.cur !== 'monitor') { return; } st.part = id || ''; st.sel = ''; st.run = null; drawMonitor(); });
  if (st.part) { fig.select(st.part); }
  layoutTags();
  if (document.fonts && document.fonts.ready) { document.fonts.ready.then(layoutTags); }
}
/* 이름표는 그림의 빈 자리에 두고 부품과 가는 선으로 잇는다. 자리는 시안과 같다 */
function layoutTags() {
  var host = document.getElementById('fig-host'), lead = document.getElementById('fig-leads');
  if (!host || !fig || P.cur !== 'monitor') { return; }
  var W = host.clientWidth, H = host.clientHeight, an = fig.anchors(), ox = host.offsetLeft, oy = host.offsetTop, lines = '';
  if (!W || !H) { return; }
  Array.prototype.forEach.call(root.querySelectorAll('.fig-tag'), function (el) {
    var id = el.getAttribute('data-id'), a = an[id], c = CALL[id];
    if (!a || !c) { return; }
    var ax = a.x * W + ox, ay = a.y * H + oy, px = c[0] * W + ox, py = c[1] * H + oy, w = el.offsetWidth, h = el.offsetHeight;
    el.style.left = (c[2] === 'l' ? px : c[2] === 'r' ? px - w : px - w / 2).toFixed(1) + 'px';
    el.style.top = (c[2] === 't' ? py : c[2] === 'b' ? py - h : py - h / 2).toFixed(1) + 'px';
    el.style.opacity = '1';
    var kind = el.classList.contains('is-on') ? ' is-on' : el.classList.contains('is-hot') ? ' is-hot' : '';
    lines += '<line class="lead' + kind + '" x1="' + px.toFixed(1) + '" y1="' + py.toFixed(1) + '" x2="' + ax.toFixed(1) + '" y2="' + ay.toFixed(1) + '"></line><circle class="lead-dot' + kind + '" cx="' + ax.toFixed(1) + '" cy="' + ay.toFixed(1) + '" r="2.5"></circle>';
  });
  if (lead) { lead.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg">' + lines + '</svg>'; }
}
window.addEventListener('resize', function () { if (P.cur === 'monitor') { layoutTags(); } });
async function pickRun(id) {
  var st = P.monitor;
  st.sel = id;
  st.run = null;
  st.part = '';
  drawMonitor();
  try { st.run = await api.get('/api/runs/' + enc(id)); } catch (err) { ui.toast('실행 기록을 열지 못했습니다: ' + err.message); st.sel = ''; }
  if (P.cur === 'monitor') { drawMonitor(); }
}
async function revertRun(st, runId, again) {
  if (st.confirm !== runId) { st.confirm = runId; again(); setTimeout(function () { if (st.confirm === runId) { st.confirm = ''; again(); } }, 5000); return; }
  st.confirm = '';
  try { var r = await api.send('POST', '/api/runs/' + enc(runId) + '/revert', {}); ui.toast('되돌렸습니다. 복원 ' + ((r.restored || []).length) + '건, 남긴 새 문서 ' + ((r.createdLeft || []).length) + '건'); }
  catch (err) { ui.toast('되돌리지 못했습니다: ' + err.message); }
  ui.reload();
}

// ── 누르는 것 ──────────────────────────────────────────────────────────
root.addEventListener('click', function (ev) {
  var a = ev.target.closest('[data-p]');
  if (!a) { return; }
  var act = a.getAttribute('data-p'), id = a.getAttribute('data-id'), cur = P.cur, st = P[cur];
  if (act === 'promote') { ui.promote(a.getAttribute('data-path')); return; }
  if (cur === 'intake') {
    if (act === 'tab') { st.tab = id; st.sel = -1; } else if (act === 'row') { st.sel = Number(id); } else if (act === 'close') { st.sel = -1; }
    drawIntake();
  } else if (cur === 'review') {
    if (act === 'tab') { st.tab = id; st.sel = ''; } else if (act === 'row') { st.sel = id; } else if (act === 'close') { st.sel = ''; }
    else if (act === 'confirm') { confirmCand(id); return; }
    else if (act === 'discard') { api.send('POST', '/api/candidates/' + enc(id) + '/discard', {}).then(function () { ui.toast('보류했습니다. 문서는 그대로 있습니다'); ui.reload(); review(); }, function (err) { ui.toast('보류하지 못했습니다: ' + err.message); }); return; }
    else if (act === 'revert') { revertRun(st, a.getAttribute('data-run'), function () { if (P.cur === 'review') { drawReview(); } }).then(function () { if (!st.confirm) { review(); } }); return; }
    drawReview();
  } else if (cur === 'explore') {
    if (act === 'dir') { var p = a.getAttribute('data-path'); if (st.dir === p && !st.file && st.open[p] && p.indexOf('/') > 0) { st.open[p] = false; drawExplore(); } else { history.replaceState(null, '', '#/explore/' + enc(p)); pickDir(p); } }
    else if (act === 'row') { var path = id.replace(/^(dir|file):/, ''); location.hash = '#/explore/' + enc(path); }
    else if (act === 'close') { history.replaceState(null, '', '#/explore/' + enc(st.dir)); pickDir(st.dir); }
    else if (act === 'card') { makeDocCard(a.getAttribute('data-path')); }
  } else if (cur === 'monitor') {
    var now = (S.st && S.st.settings) || {};
    if (act === 'tab') { st.tab = id; st.sel = ''; st.run = null; history.replaceState(null, '', id === 'set' || id === 'brief' ? '#/monitor/' + id : '#/monitor'); drawMonitor(); }
    else if (act === 'petstate') { st.pet = id; if (petView) { petView.set(id); } markPet(); }
    else if (act === 'set-toggle') { var patch = {}; patch[id] = id === 'nudges' ? now.nudges === false : !now[id]; putSettings(patch); }
    else if (act === 'set-dream-at') { var box = document.getElementById('set-dream-at'); putSettings({ dreamAt: now.dreamAt ? '' : ((box && box.value) || '07:30') }); }
    else if (act === 'set-docs') { putSettings({ autoMaxDocs: Math.max(1, Math.min(10, (now.autoMaxDocs || 3) + Number(id))) }); }
    else if (act === 'set-policy') { var pair = id.split(':'), pol = {}; pol[pair[0]] = pair[1]; putSettings({ policy: pol }); }
    else if (act === 'dream-run') { runDream(); }
    else if (act === 'brief-rebuild') { api.send('POST', '/api/briefing/rebuild', {}).then(function (b) { st.brief = b; ui.toast('브리핑을 다시 만들었습니다'); if (P.cur === 'monitor') { drawMonitor(); } }, function (err) { ui.toast('브리핑을 다시 만들지 못했습니다: ' + err.message); }); }
    else if (act === 'brief-open') { st.briefOpen = !st.briefOpen; drawMonitor(); }
    else if (act === 'close') { st.sel = ''; st.run = null; st.part = ''; drawMonitor(); }
    else if (act === 'part') { st.part = st.part === id ? '' : id; st.sel = ''; st.run = null; drawMonitor(); }
    else if (act === 'cancel') { api.send('POST', '/api/agent/cancel', {}).then(function (r) { ui.toast(r.ok ? '중지를 요청했습니다' : '체인이 실행 중이 아닙니다'); monitor(); }, function (err) { ui.toast(err.message); }); }
    else if (act === 'revert') { revertRun(st, a.getAttribute('data-run'), function () { if (P.cur === 'monitor') { drawMonitor(); } }).then(function () { if (!st.confirm) { var keep = st.sel; monitor().then(function () { if (keep) { pickRun(keep); } }); } }); }
    else if (act === 'row') {
      if (id.indexOf('doc:') === 0) { ui.openPath(id.slice(4)); }
      else if (id.indexOf('run:') === 0) { pickRun(id.slice(4)); }
      else { var item = (st.act || []).filter(function (x) { return 'act:' + x.id === id; })[0]; if (item && item.runId) { pickRun(item.runId); } else if (item && item.candidateId && PJH.REVIEW_PAGE) { location.hash = '#/review'; } else if (item && item.chatId) { location.hash = '#/c/' + enc(item.chatId); } else if (item && item.doc) { ui.openPath(item.doc); } }
    }
  }
});
root.addEventListener('change', function (ev) {
  /* 정리할 시각을 바꾸면 바로 저장한다 */
  if (ev.target.id === 'set-dream-at' && P.cur === 'monitor' && ev.target.value) { putSettings({ dreamAt: ev.target.value }); }
});
root.addEventListener('input', function (ev) {
  if (ev.target.id === 'p-find' && P.cur === 'explore') {
    P.explore.q = ev.target.value;
    drawExplore(true);
    var box = document.getElementById('p-find');
    if (box) { box.focus(); box.setSelectionRange(box.value.length, box.value.length); }
  }
});

function enter(name) { if (P.cur !== name) { P.fresh = true; P.hadPanel = false; } P.cur = name; }
PJH.pages = {
  intake: function () { enter('intake'); return intake(); },
  review: function () { enter('review'); return review(); },
  explore: function (el, args) { enter('explore'); return explore(args); },
  monitor: function (el, args) { enter('monitor'); return monitor(args); }
};
/* 대화나 새 대화로 나가면 다음에 들어올 때 다시 등장한다 */
window.addEventListener('hashchange', function () { if (!/^#\/(intake|review|explore|monitor)/.test(location.hash)) { P.cur = ''; } });
/* 이 파일보다 먼저 주소를 읽었으면 다시 읽게 한다 */
if (['intake', 'review', 'explore', 'monitor'].indexOf(S.view) >= 0) { window.dispatchEvent(new Event('hashchange')); }
})();
