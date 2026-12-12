/* 설정 화면 (#/settings, #/settings/<항목>).
   전에는 에이전트 모니터링의 탭 하나였다. 머리글이 "PJH chain 실행 현황"이고 맨 위에 캐릭터 고르기가 크게 나와서
   설정으로 보이지 않았다(사용자 12-01: "생각했을때 설정이 설정 같지가 않음"). 따로 된 화면으로 뺐다.
   본보기는 Claude 앱의 설정 화면이다: 항목의 목록, 그 옆에 이름과 설명, 줄의 오른쪽 끝에 조작. 항목의 목록은 옆 칸의 둘째 칸에 나온다(side-menu.js).

   여기 있는 설정은 실제로 있는 것뿐이다: GET·PUT /api/settings의 칸과 이 기기에 저장되는 캐릭터의 모습.
   켜고 끄면 바로 저장한다. 예전 탭의 코드는 pages.js에 그대로 남아 있다(쓰지 않는다). */
(function () {
'use strict';
var PJH = window.PJH;
if (!PJH || !PJH.pages) { return; }
var api = PJH.api, ui = PJH.ui, S = PJH.S, esc = ui.esc, num = ui.num;
var root = document.getElementById('v-page');

var CATS = [
  ['general', '일반', '체인이 일하는 방식입니다.'],
  ['auto', '자율 실행', '저장한 문서를 체인이 스스로 정리(Dreaming)하는 때와 범위입니다.'],
  ['nudge', '먼저 챙기기', '챙길 것을 계산해 새 대화 화면에 알립니다.'],
  ['pet', '캐릭터', '체인의 모습입니다. 고른 형태·모양·색상은 이 기기에 저장되고 새 대화와 세션에 똑같이 나옵니다.']
];
var st = { cat: 'general', dream: null, nudges: null, pet: 'idle', entered: false };
var MINUS = '<svg class="ic ic-xs" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 12h12"></path></svg>';
var PLUS = '<svg class="ic ic-xs" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 6v12"></path><path d="M6 12h12"></path></svg>';

function here() { return /^#\/settings(\/|$)/.test(location.hash); }
function settings() { return (S.st && S.st.settings) || {}; }
function two(n) { return (n < 10 ? '0' : '') + n; }
function when(at) {
  if (!at) { return ''; }
  var d = new Date(at), hm = two(d.getHours()) + ':' + two(d.getMinutes());
  return d.toDateString() === new Date().toDateString() ? hm : (d.getMonth() + 1) + '-' + two(d.getDate()) + ' ' + hm;
}
/* 백엔드가 옛 이름으로 적어 보낸 글도 화면에서는 에이전트의 이름으로 보인다 */
function named(s) { return String(s || '').replace(/대화 에이전트/g, '체인'); }

// ── 줄과 조작 ──────────────────────────────────────────────────────────
/* 한 줄: 왼쪽에 이름과 설명, 오른쪽 끝에 조작. descHtml은 이미 안전하게 만든 HTML일 때만 쓴다 */
function row(name, desc, ctl, descHtml) {
  return '<div class="set-row"><div class="set-l"><span class="set-n">' + esc(name) + '</span>' + (descHtml ? '<span class="set-d">' + descHtml + '</span>' : desc ? '<span class="set-d">' + esc(desc) + '</span>' : '') + '</div>' +
    (ctl ? '<div class="set-c">' + ctl + '</div>' : '') + '</div>';
}
function group(name, html) { return '<section class="set-g">' + (name ? '<h2 class="set-h">' + esc(name) + '</h2>' : '') + '<div class="set-rows">' + html + '</div></section>'; }
function sw(on, id, label) {
  return '<button type="button" class="sw' + (on ? ' is-on' : '') + '" role="switch" aria-checked="' + !!on + '" aria-label="' + esc(label) + '" data-set="toggle" data-id="' + esc(id) + '"><span class="sw-k"></span></button>';
}
function seg(act, key, cur, opts, label) {
  return '<div class="seg" role="group" aria-label="' + esc(label) + '">' + opts.map(function (o) {
    return '<button type="button" class="' + (o[0] === cur ? 'is-on' : '') + '" aria-pressed="' + (o[0] === cur) + '" data-set="' + act + '" data-id="' + (key ? key + ':' : '') + o[0] + '">' + esc(o[1]) + '</button>';
  }).join('') + '</div>';
}

// ── 항목 ───────────────────────────────────────────────────────────────
function generalHtml() {
  var m = ui.mode(), d = S.defaults || {}, e = S.effortBy || {};
  function one(kind, id, effort) { return id ? kind + ' ' + ui.modelName(id) + (effort ? ' (' + ui.effortName(effort) + ')' : '') : ''; }
  var models = [one('질문', d.query, e.query), one('승격', d.promote, e.promote)].filter(Boolean).join(' · ');
  return group('',
    row('실행 모드', m === 'auto' ? '승인 없이 끝까지 진행하고 결과를 보고합니다. 쓴 실행은 되돌릴 수 있습니다.' : '브레인에 쓰기 전에 계획을 보이고 승인을 요청합니다.',
      seg('mode', '', m, [['confirm', '확인 모드'], ['auto', '자동 모드']], '실행 모드')) +
    (models ? row('모델', '모델을 고르지 않았을 때(자동) 체인이 쓰는 모델과 추론 강도입니다. 대화마다 입력 칸에서 바꿉니다.', '<span class="set-v">' + esc(models) + '</span>') : ''));
}
function autoHtml() {
  var s = settings(), pol = s.policy || {}, d = st.dream || {}, run = d.running, last = d.last;
  var status = run ? ui.DML + '<span>정리하는 중' + (run.step ? ' · ' + esc(named(run.step)) : '') + '</span>'
    : last ? esc('마지막 정리 ' + when(last.endedAt || last.startedAt) + (last.triggerName ? ' · ' + last.triggerName : '') + ' · 문서 ' + (last.docs || 0) + '건 · 반영 ' + (last.applied || 0) + '건 · 확정 대기 ' + (last.waiting || 0) + '건' + (last.ok === false ? ' · 실패' : ''))
    : '아직 정리한 적이 없습니다.';
  return group('정리하는 때',
      row('저장 직후 정리', '저장이 끝나면 정리(Dreaming)가 문서마다 후보를 만듭니다.', sw(!!s.autoOnIntake, 'autoOnIntake', '저장 직후 정리')) +
      row('정해진 시각에 정리', '서버가 떠 있는 동안 하루 한 번 돕니다.',
        '<input class="set-time t" type="time" id="set-at" value="' + esc(s.dreamAt || '07:30') + '"' + (s.dreamAt ? '' : ' disabled') + ' aria-label="정리할 시각">' + sw(!!s.dreamAt, 'dreamAt', '정해진 시각에 정리')) +
      row('한 번에 볼 문서 수', '정리가 한 번에 보는 문서 수의 상한입니다.',
        '<span class="stepper"><button type="button" class="btn-ic" data-set="docs" data-id="-1" aria-label="줄이기">' + MINUS + '</button><b class="t">' + (s.autoMaxDocs || 3) + '</b><button type="button" class="btn-ic" data-set="docs" data-id="1" aria-label="늘리기">' + PLUS + '</button></span>')) +
    group('반영하는 범위',
      row('남의 자료의 요약', '위키 초안으로 반영합니다. 미검증 표시와 실행 전 사본이 남아 되돌릴 수 있습니다.', seg('policy', 'knowledge', pol.knowledge || 'auto', [['auto', '스스로 반영'], ['confirm', '후보로만']], '남의 자료의 요약')) +
      row('본인의 결정과 판단', '늘 후보로만 올리고 본인의 확정을 기다립니다.', '<span class="st st-rest">확정 필요</span>') +
      row('PJH md 안의 자리', '규칙표로 분명한 것만 옮깁니다. 애매하면 후보에 표시만 합니다.', seg('policy', 'place', pol.place || 'rule', [['rule', '규칙표로 옮김'], ['confirm', '옮기지 않음']], 'PJH md 안의 자리'))) +
    group('지금 실행',
      row('정리 실행', '', '<button type="button" class="btn-s" data-set="dream"' + (run ? ' disabled' : '') + '>지금 정리 실행</button>', '<span class="set-status">' + status + '</span>'));
}
var NUDGE = { pending: '승인 대기', staleInbox: '인박스에 7일 넘게 있는 문서', check: '기계 점검에서 걸린 것', drafts: '미검증 위키 문서' };
function nudgeHtml() {
  var s = settings(), on = s.nudges !== false, n = st.nudges, items = (n && n.items) || [];
  var h = group('', row('먼저 챙기기', '승인 대기, 오래된 인박스 문서, 점검 문제, 미검증 문서를 계산해 새 대화 화면에 알립니다.', sw(on, 'nudges', '먼저 챙기기')));
  if (!on) { return h; }
  return h + group('지금 챙길 것', !n ? '<p class="set-none">불러오는 중입니다.</p>' : !items.length ? '<p class="set-none">지금 챙길 것이 없습니다.</p>' : items.map(function (it) {
    var names = (it.items || []).slice(0, 3).map(function (x) { return x.title || ui.base(x.path || ''); }).filter(Boolean).join(', ');
    return row(NUDGE[it.id] || it.title || '', names, '<span class="st ' + (it.level === 'warn' ? 'st-bad' : it.level === 'todo' ? 'st-heat' : 'st-rest') + '">' + num(it.count) + '건</span>');
  }).join(''));
}
/* 캐릭터: 미리 보기와 상태 단추, 그 옆에 chain-agent.js의 조작판(형태, 모양, 색상) */
var PET_NOTE = {
  idle: ['할 일이 없을 때', '숨 쉬고 깜빡이며 포인터를 따라 몸을 돌립니다'],
  listening: ['입력 칸에 글을 쓰는 동안', '입력 칸 쪽으로 몸을 돌려 내려다봅니다'],
  searching: ['체인이 파일을 읽거나 찾는 동안', '몸이 점 셋으로 바뀌어 물결칩니다'],
  answering: ['응답을 작성하는 동안', '일하는 몸짓을 하고, 이따금 띠가 몸을 한 바퀴 돕니다'],
  writing: ['브레인에 쓰거나 저장하는 동안', '일하는 몸짓을 하고, 이따금 띠가 몸을 한 바퀴 돕니다'],
  awaiting: ['승인을 기다리는 동안', '눈을 가늘게 뜨고 기다립니다'],
  done: ['차례가 끝났을 때', '몇 바퀴 돌며 띠가 날리고 눈이 웃습니다'],
  error: ['끝내지 못했을 때', '몸이 느낌표로 바뀝니다']
};
var petView = null, petCtl = null;
function petNote(id) { var n = PET_NOTE[id] || PET_NOTE.idle; return '<b>' + esc(n[0]) + '</b><br>' + esc(n[1]); }
function petHtml() {
  var CA = window.ChainAgent;
  if (!CA) { return group('', '<p class="set-none">캐릭터를 불러오지 못했습니다.</p>'); }
  return '<div class="set-pet"><div class="petset-view"><div class="petset-stage" id="set-pet-view"></div>' +
    '<div class="petset-states" role="group" aria-label="상태 미리 보기">' + CA.ORDER.map(function (id) {
      return '<button type="button" class="pc' + (id === st.pet ? ' is-on' : '') + '" aria-pressed="' + (id === st.pet) + '" data-set="petstate" data-id="' + id + '">' + esc(CA.STATES[id].ko) + '</button>';
    }).join('') + '</div><p class="petset-does" id="set-pet-does">' + petNote(st.pet) + '</p></div><div class="petset-ctl" id="set-pet-ctl"></div></div>';
}
function dropPet() {
  if (petView) { var h = petView.host; try { petView.destroy(); } catch (err) { /* 이미 사라진 자리 */ } if (h && h.parentNode) { h.parentNode.removeChild(h); } petView = null; }
  if (petCtl) { try { petCtl.destroy(); } catch (err2) { /* 이미 사라진 자리 */ } petCtl = null; }
}
function markPet() {
  var note = document.getElementById('set-pet-does');
  Array.prototype.forEach.call(root.querySelectorAll('[data-set="petstate"]'), function (b) { var on = b.getAttribute('data-id') === st.pet; b.classList.toggle('is-on', on); b.setAttribute('aria-pressed', on); });
  if (note) { note.innerHTML = petNote(st.pet); }
}
function mountPet() {
  var CA = window.ChainAgent, view = document.getElementById('set-pet-view'), ctl = document.getElementById('set-pet-ctl');
  dropPet();
  if (!CA || !view || !ctl) { return; }
  var host = document.createElement('div');
  view.appendChild(host);
  petView = CA.mount(host, { size: 176, state: st.pet, mode: ui.mode(), onState: function (s) { st.pet = s; markPet(); } });
  petCtl = CA.mountSettings(ctl);
}

// ── 그리기 ─────────────────────────────────────────────────────────────
function bodyHtml() { return st.cat === 'auto' ? autoHtml() : st.cat === 'nudge' ? nudgeHtml() : st.cat === 'pet' ? petHtml() : generalHtml(); }
function draw() {
  if (!here()) { return; }
  var cat = CATS.filter(function (c) { return c[0] === st.cat; })[0] || CATS[0];
  /* 항목의 목록은 옆 칸의 둘째 칸에 나온다. 옆 칸을 접었거나 좁은 화면이면 여기의 것이 보인다(in-side) */
  var tabs = '<div class="vbar in-side"><div class="seg" role="group" aria-label="설정의 항목">' + CATS.map(function (c) {
    return '<button type="button" class="' + (c[0] === cat[0] ? 'is-on' : '') + '" aria-pressed="' + (c[0] === cat[0]) + '" data-set="cat" data-id="' + c[0] + '">' + esc(c[1]) + '</button>';
  }).join('') + '</div></div>';
  root.innerHTML = '<section class="manage' + (st.entered ? ' is-still' : '') + '" aria-label="설정"><div class="manage-in set-in"><div class="m-head"><div style="min-width: 0"><h1 class="m-title">' + esc(cat[1]) + '</h1><p class="m-sub">' + esc(cat[2]) + '</p></div></div>' +
    tabs + '<div class="set-body" id="set-body">' + bodyHtml() + '</div></div></section>';
  st.entered = true;
  if (st.cat === 'pet') { mountPet(); } else { dropPet(); }
  if (PJH.sideMenu && PJH.sideMenu.draw) { PJH.sideMenu.draw(); }
}
/* 값이 바뀌면 줄만 다시 그린다. 캐릭터 항목은 미리 보기를 다시 띄우지 않으려고 그대로 둔다 */
function redraw() {
  var b = document.getElementById('set-body');
  if (!b || !here() || st.cat === 'pet') { return; }
  b.innerHTML = bodyHtml();
}

// ── 저장과 불러오기 ────────────────────────────────────────────────────
async function put(patch) {
  try { var r = await api.send('PUT', '/api/settings', patch); if (S.st) { S.st.settings = r; } }
  catch (err) { ui.toast('설정을 저장하지 못했습니다: ' + err.message); }
  redraw();
  if (patch.nudges !== undefined) {
    try { st.nudges = await api.get('/api/nudges'); } catch (err2) { /* 앞의 것을 둔다 */ }
    redraw();
    ui.reload();
  }
}
var timer = 0;
async function poll() {
  clearTimeout(timer);
  try { st.dream = await api.get('/api/dream'); } catch (err) { return; }
  if (!here()) { return; }
  if (st.cat === 'auto') { redraw(); }
  if (st.dream.running || st.dream.queued) { timer = setTimeout(poll, 3000); } else { ui.reload(); }
}
async function runDream() {
  try {
    var r = await api.send('POST', '/api/dream', {});
    ui.toast(r.already ? '정리가 이미 실행 중입니다' : '정리를 시작했습니다');
  } catch (err) { ui.toast('정리를 시작하지 못했습니다: ' + err.message); return; }
  poll();
}
async function load() {
  await Promise.all([
    ui.reload().then(null, function () { /* 앞의 값을 둔다 */ }),
    api.get('/api/dream').then(function (d) { st.dream = d; }, function () { /* 없어도 나머지는 그린다 */ }),
    api.get('/api/nudges').then(function (n) { st.nudges = n; }, function () { /* 없어도 나머지는 그린다 */ })
  ]);
  if (!here()) { return; }
  redraw();
  if (st.dream && (st.dream.running || st.dream.queued)) { poll(); }
}

// ── 누르는 것 ──────────────────────────────────────────────────────────
root.addEventListener('click', function (ev) {
  var a = ev.target.closest('[data-set]');
  if (!a || !here()) { return; }
  var act = a.getAttribute('data-set'), id = a.getAttribute('data-id'), now = settings();
  if (act === 'cat') { location.hash = '#/settings/' + id; }
  else if (act === 'mode') {
    /* 입력 칸의 모드 메뉴와 같은 값이다(app.js의 pick) */
    S.mode = id;
    if (S.st && S.st.settings) { S.st.settings.mode = id; }
    redraw();
    api.send('PUT', '/api/settings', { mode: id }).then(function (r) { if (S.st) { S.st.settings = r; } }, function (err) { ui.toast('모드를 저장하지 못했습니다: ' + err.message); });
  }
  else if (act === 'toggle') {
    if (id === 'dreamAt') { var box = document.getElementById('set-at'); put({ dreamAt: now.dreamAt ? '' : ((box && box.value) || '07:30') }); }
    else { var patch = {}; patch[id] = id === 'nudges' ? now.nudges === false : !now[id]; put(patch); }
  }
  else if (act === 'docs') { put({ autoMaxDocs: Math.max(1, Math.min(10, (now.autoMaxDocs || 3) + Number(id))) }); }
  else if (act === 'policy') { var pair = id.split(':'), pol = {}; pol[pair[0]] = pair[1]; put({ policy: pol }); }
  else if (act === 'dream') { runDream(); }
  else if (act === 'petstate') { st.pet = id; if (petView) { petView.set(id); } markPet(); }
});
root.addEventListener('change', function (ev) {
  /* 정리할 시각을 바꾸면 바로 저장한다 */
  if (ev.target.id === 'set-at' && here() && ev.target.value) { put({ dreamAt: ev.target.value }); }
});

// ── 화면에 붙이기 ──────────────────────────────────────────────────────
PJH.sideMenu = PJH.sideMenu || {};
PJH.sideMenu.settings = function () {
  return CATS.map(function (c) {
    var on = c[0] === st.cat;
    return '<a class="row' + (on ? ' is-on' : '') + '" href="#/settings/' + c[0] + '"' + (on ? ' aria-current="page"' : '') + '><span class="clip">' + esc(c[1]) + '</span></a>';
  }).join('');
};
PJH.pages.settings = function (el, args) {
  /* 항목 없이 열면(아이콘 줄의 톱니) 늘 첫 항목인 일반에서 시작한다 */
  var want = args && args[0];
  st.cat = CATS.some(function (c) { return c[0] === want; }) ? want : CATS[0][0];
  draw();
  load();
};
/* 이 화면을 떠나면 미리 보기를 내리고 지켜보던 것을 멈춘다. 다음에 들어올 때 다시 등장한다 */
window.addEventListener('hashchange', function () { if (!here()) { dropPet(); clearTimeout(timer); st.entered = false; } });
/* 화면이 뜬 뒤에 이 파일이 실렸으면(주소가 이미 설정이면) 여기서 그린다 */
if (here()) { PJH.pages.settings(root, location.hash.replace(/^#\/settings\/?/, '').split('/').filter(Boolean)); }
})();
