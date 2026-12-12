/* PJH chain 프런트엔드. 프레임워크와 빌드 단계 없이 돈다. 부르는 API는 app/API.md에 있다.
   이 파일: 상태, 주소(#/…)에 따른 화면 바꾸기, 옆 칸, 새 대화, 에이전트 세션(대화), 입력 칸.
   목록 화면(수집, 검토·승격, 탐색, 에이전트 모니터링)은 pages.js가 PJH.pages에 붙인다. */
(function () {
'use strict';

// ── 작은 도구 ───────────────────────────────────────────────────────────
var MD = window.PJHMd, esc = MD.esc;
function $(sel, root) { return (root || document).querySelector(sel); }
function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
function num(n) { return Number(n || 0).toLocaleString('ko-KR'); }
function secs(ms) { var s = Math.max(1, Math.round((ms || 0) / 1000)); return s < 60 ? s + '초' : Math.floor(s / 60) + '분 ' + (s % 60) + '초'; }
function clock(ms) { var s = Math.max(0, Math.floor((ms || 0) / 1000)); return Math.floor(s / 60) + ':' + (s % 60 < 10 ? '0' : '') + (s % 60); }
function short(path) { return String(path || '').replace(/^PJHbrain\//, ''); }
function enc(s) { return encodeURIComponent(s); }
function base(path) { var p = String(path || '').split('/'); return p[p.length - 1] || path; }

var DML = '<svg class="dml" viewBox="0 0 15 15" aria-hidden="true"><circle cx="2.5" cy="2.5" r="1.4"></circle><circle cx="7.5" cy="2.5" r="1.4"></circle><circle cx="12.5" cy="2.5" r="1.4"></circle><circle cx="2.5" cy="7.5" r="1.4"></circle><circle cx="7.5" cy="7.5" r="1.4"></circle><circle cx="12.5" cy="7.5" r="1.4"></circle><circle cx="2.5" cy="12.5" r="1.4"></circle><circle cx="7.5" cy="12.5" r="1.4"></circle><circle cx="12.5" cy="12.5" r="1.4"></circle></svg>';
var IC = {
  chevR: '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"></path></svg>',
  chevD: '<svg class="ic ic-xs" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9.5 6 6 6-6"></path></svg>',
  check: '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="m5.5 12.5 4.2 4.2 8.8-9.4"></path></svg>',
  diamond: '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.500 20.500 12 12 20.500 3.500 12z"></path></svg>',
  copy: '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><rect x="8.5" y="8.5" width="11" height="11" rx="2"></rect><path d="M15.5 8.5V6a1.5 1.5 0 0 0-1.5-1.5H6A1.5 1.5 0 0 0 4.5 6v8A1.5 1.5 0 0 0 6 15.5h2.5"></path></svg>',
  db: '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><ellipse cx="12" cy="6.500" rx="7" ry="2.800"></ellipse><path d="M5 6.500v5.500c0 1.500 3.100 2.800 7 2.800s7-1.300 7-2.800V6.500"></path><path d="M5 12v5.500c0 1.500 3.100 2.800 7 2.800s7-1.300 7-2.800V12"></path></svg>',
  left: '<svg class="ic ic-xs" viewBox="0 0 24 24" aria-hidden="true" style="color: var(--ink-4)"><path d="M19 12H5"></path><path d="m11 6-6 6 6 6"></path></svg>',
  go: '<svg class="ic ic-xs go" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14"></path><path d="m13 6 6 6-6 6"></path></svg>',
  x: '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="m6.500 6.500 11 11"></path><path d="m17.500 6.500-11 11"></path></svg>',
  xs: '<svg class="ic ic-xs" viewBox="0 0 24 24" aria-hidden="true" style="stroke-width: 2.4"><path d="m7 7 10 10"></path><path d="m17 7-10 10"></path></svg>',
  pane: '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><rect x="3.500" y="5" width="17" height="14" rx="3"></rect><path d="M14.500 5v14"></path></svg>',
  chat: '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true" style="color: var(--ink-3)"><path d="M5 5.5h14a1.5 1.5 0 0 1 1.5 1.5v8.5A1.5 1.5 0 0 1 19 17h-6.5L8 20.500V17H5a1.5 1.5 0 0 1-1.5-1.5V7A1.5 1.5 0 0 1 5 5.5z"></path></svg>'
};
function dm(on) {
  /* 5×5 점 아이콘. on은 켜진 점의 자리("가로,세로" 0~4) */
  var off = '', lit = '';
  for (var y = 0; y < 5; y++) { for (var x = 0; x < 5; x++) { var d = 'M' + (2 + x * 3.5) + ' ' + (2 + y * 3.5) + 'h.01'; if (on.indexOf(x + ',' + y) >= 0) { lit += d; } else { off += d; } } }
  return '<svg class="dm" viewBox="0 0 18 18" aria-hidden="true"><path class="dm-off" d="' + off + '"></path><path class="dm-on" d="' + lit + '"></path></svg>';
}

// ── API ────────────────────────────────────────────────────────────────
function readJson(res) {
  return res.text().then(function (t) {
    var body;
    try { body = JSON.parse(t); } catch (err) { body = { error: t || 'HTTP ' + res.status }; }
    if (!res.ok) { var e = new Error(body && body.error ? body.error : 'HTTP ' + res.status); e.status = res.status; throw e; }
    return body;
  });
}
var api = {
  get: function (url) { return fetch(url).then(readJson); },
  send: function (method, url, body) { return fetch(url, { method: method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) }).then(readJson); },
  /* 한 줄에 JSON 하나씩 흘러오는 응답을 읽는다. 흐르기 전에 걸린 오류는 던진다 */
  stream: async function (url, opts, onEvent) {
    var res = await fetch(url, opts);
    if (!res.body || (res.headers.get('content-type') || '').indexOf('ndjson') < 0) { await readJson(res).then(function (b) { throw new Error(b && b.error ? b.error : '응답을 읽지 못했습니다'); }); return; }
    var reader = res.body.getReader(), dec = new TextDecoder(), buf = '';
    for (;;) {
      var part = await reader.read();
      if (part.done) { break; }
      buf += dec.decode(part.value, { stream: true });
      var at;
      while ((at = buf.indexOf('\n')) >= 0) {
        var line = buf.slice(0, at);
        buf = buf.slice(at + 1);
        if (line.trim()) { var ev = null; try { ev = JSON.parse(line); } catch (err) { ev = null; } if (ev) { onEvent(ev); } }
      }
    }
  }
};
function jsonPost(body) { return { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }; }

// ── 상태 ───────────────────────────────────────────────────────────────
var S = {
  view: 'home',
  st: null,              // GET /api/state
  models: [], defaults: {},
  stats: {},             // 대화마다 브레인에 쓴 것 { chatId: { c, e } } (실행 기록에서 센다)
  chatId: '', chat: null,
  run: null,             // 지금 흐르는 차례
  local: {},             // 대화마다 화면에만 남기는 줄(수집의 결과)
  route: 'auto', mode: '', model: '',
  nudges: null,          // GET /api/nudges (먼저 챙기기)
  cards: null, cardAsk: '', cardBusy: '',   // 지식 카드: GET /api/cards, 한 번 더 묻는 중인 실행 id, 만드는 중인 실행 id
  effort: '', effortBy: {}, effortLevels: [], effortNames: {},   // 추론 강도: 고른 값, 작업별 기본값, 고를 수 있는 값(백엔드가 줄 때만 온다)
  files: [],
  opened: {},
  pane: { open: true, tab: '', src: 1, turn: -1 },
  confirm: '',           // 되돌리기를 한 번 더 묻는 중인 실행 id
  stick: true
};
try { S.local = JSON.parse(localStorage.getItem('pjh.local.v1') || '{}') || {}; } catch (err) { S.local = {}; }
/* 옆 칸: 폴더를 열고 닫은 것, 대화를 찾는 글 */
S.sideQ = '';
try { S.fold = JSON.parse(localStorage.getItem('pjh.fold.v1') || '{}') || {}; } catch (err) { S.fold = {}; }
function saveLocal() { try { localStorage.setItem('pjh.local.v1', JSON.stringify(S.local)); } catch (err) { /* 저장하지 못해도 화면은 돈다 */ } }
function mode() { return S.mode || (S.st && S.st.settings && S.st.settings.mode) || 'confirm'; }

var el = {};
['app', 'threads', 'bar-t', 'bar-r', 'v-home', 'home-fine', 'v-chat', 'v-page', 'scroll', 'msgs', 'dock-top', 'pane', 'composer', 'ask', 'atts', 'drop', 'file', 'send', 'stop', 'hint',
  'route-t', 'model-t', 'mode-hint', 'env', 'agent', 'agent-t', 'agent-dots', 'agent-face', 'under', 'cols', 'menu', 'toast', 'hello-sub',
  'orb', 'orb-rim', 'orb-soft', 'orb-hot', 'livebox', 'cap-me', 'cap-ai', 'cap-src', 'live-mic', 'live-mic-t', 'live-clock', 'live-to-chat', 'live-end', 'live-under', 'live-note', 'live-start', 'pos-label', 'pos-dot', 'rail-dot', 'rail-review', 'ring-fg', 'rail-brief', 'agent-badge', 'row-face', 'side-toggle', 'side-find', 'side-find-b', 'side-q', 'hello', 'hello-row', 'pet-home', 'wave-cool', 'wave-hot', 'slot-home', 'slot-chat']
  .forEach(function (id) { el[id] = document.getElementById(id); });

var toastTimer = 0;
function toast(text) {
  el.toast.textContent = text;
  el.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(function () { el.toast.hidden = true; }, 4200);
}

// ── 에이전트 캐릭터 ────────────────────────────────────────────────────
/* character/chain-agent.js(Open Bot Avatar)를 붙인다. 화면에 하나만 띄운다: 새 대화에서는 인사말 위에 크게,
   세션에서는 입력 칸 모서리에 작게. 흐르는 차례는 스트림의 줄을 그대로 넣고(feed), 쉬는 동안의 상태는 petState가 정한다 */
var pet = null, petSlot = null, petReady = false;
function petDrop() {
  if (!pet) { return; }
  var host = pet.host;
  pet.destroy();
  if (host && host.parentNode) { host.parentNode.removeChild(host); }
  pet = null;
  petSlot = null;
}
function petPlace() {
  if (!petReady) { return; }
  /* 라이브에서는 구체가 체인을 대신하므로 캐릭터를 내린다 */
  var slot = S.view === 'home' ? (L.on ? null : el['pet-home']) : S.view === 'chat' ? el['agent-face'] : null;
  if (pet && slot === petSlot) { return; }
  var was = pet ? pet.state : '';
  petDrop();
  if (!slot) { return; }
  var host = document.createElement('span');
  host.className = 'pet-host';
  slot.appendChild(host);
  pet = window.ChainAgent.mount(host, { size: S.view === 'home' ? 136 : 46, mode: mode(), state: S.run ? runState(S.run) : was === 'error' ? was : 'idle' });
  petSlot = slot;
  petState();
}
/* 스트림의 줄 하나를 캐릭터에 넣는다 */
var petTimer = 0;
function petFeed(e) {
  var t = e.type;
  /* 옆 칸의 작은 캐릭터도 같은 줄을 받는다. 어느 화면에서나 체인이 일하는지 보인다 */
  if (mini) {
    if (t === 'delta' || t === 'say') { if (mini.state !== 'answering') { mini.set('answering'); } }
    else if (t === 'done' && e.ok === false && (e.canceled || /멈췄/.test(e.error || ''))) { mini.set('idle'); }
    else if (t === 'tool' && e.kind === 'shell') { mini.set(S.run && S.run.kind === 'chatWrite' ? 'writing' : 'searching'); }
    else { mini.feed(e); }
  }
  if (!pet) { return; }
  if (t === 'delta' || t === 'say') {
    /* 도구 사이에 끼는 짧은 말에는 몸짓을 바꾸지 않는다. 글이 0.5초 넘게 이어질 때만 답하는 중으로 넘어간다 */
    if (pet.state !== 'answering' && !petTimer) { petTimer = setTimeout(function () { petTimer = 0; if (pet && S.run) { pet.set('answering'); } }, 500); }
    return;
  }
  if (t === 'tool' || t === 'start' || t === 'done') { clearTimeout(petTimer); petTimer = 0; }
  /* 사람이 멈춘 차례는 오류가 아니므로 느낌표를 띄우지 않는다 */
  if (t === 'done' && e.ok === false && (e.canceled || /멈췄/.test(e.error || ''))) { pet.set('idle'); return; }
  /* 알아보지 못한 셸 명령(Codex 실행기)은 읽기만 하는 차례에서는 검색으로 본다 */
  if (t === 'tool' && e.kind === 'shell') { pet.set(S.run && S.run.kind === 'chatWrite' ? 'writing' : 'searching'); return; }
  pet.feed(e);
}
/* 흐르는 차례가 지금 무엇을 하는지 */
function runState(r) {
  if (r.intake) { return 'writing'; }
  if (r.error) { return 'error'; }
  var last = r.tools[r.tools.length - 1];
  if (last && last.state === 'now') { return last.kind === 'read' || last.kind === 'find' || (last.kind === 'shell' && r.kind !== 'chatWrite') ? 'searching' : 'writing'; }
  if (visible(r.text)) { return 'answering'; }
  return r.kind === 'chatWrite' ? 'writing' : 'searching';
}
function petState() {
  if (!pet) { return; }
  var typing = el.ask.value.trim().length > 0, s;
  if (S.run) { return; }                                                    // 흐르는 동안은 petFeed가 맡는다
  if (S.view === 'chat' && S.chat && S.chat.pending) { s = typing ? 'listening' : 'awaiting'; }
  else if (typing) { s = 'listening'; }
  else if (pet.state === 'done' || pet.state === 'error') { return; }      // 끝남은 잠시 뒤 저절로 대기로 돌아간다. 오류는 다음 입력까지 둔다
  else { s = 'idle'; }
  if (pet.state !== s) { pet.set(s); }
}

// ── 불러오기 ───────────────────────────────────────────────────────────
async function loadState() {
  try { S.st = await api.get('/api/state'); } catch (err) { toast('상태를 불러오지 못했습니다: ' + err.message); return; }
  renderSide();
  renderHome();
  renderComposer();
  /* 먼저 챙기기: 계산으로 내는 알림. 새 대화의 "대기 중인 작업"에 같이 보인다. 못 불러오면 건수만으로 그린다 */
  api.get('/api/nudges').then(function (n) { S.nudges = n; renderHome(); }, function () { S.nudges = null; });
}
async function loadModels() {
  try { var r = await api.get('/api/models'); S.models = r.models || []; S.defaults = r.defaults || {}; S.effortBy = r.effort || {}; S.effortLevels = Array.isArray(r.effortLevels) ? r.effortLevels : []; S.effortNames = r.effortNames || {}; } catch (err) { S.models = []; }
  renderComposer();
}
async function loadStats() {
  try {
    var r = await api.get('/api/runs'), map = {}, undone = {};
    /* 되돌린 실행. 되돌리면 실행 기록에는 표시가 남는데 대화의 그 말(write.reverted)은 그대로라서, 대화만 보면 체크포인트와 "되돌리기" 단추가 남는다(QA 12-01).
       실행 기록을 보고 되돌린 것으로 그린다(checkpointHtml, diffOf). 백엔드가 대화의 말도 고쳐 주면 이 표는 쓰이지 않는다 */
    (r.items || []).forEach(function (x) { if (x.wrote && x.wrote.reverted) { undone[x.id] = true; } });
    S.undone = undone;
    (r.items || []).forEach(function (x) {
      if (!x.chatId || !x.wrote || x.wrote.reverted) { return; }
      var m = map[x.chatId] || (map[x.chatId] = { c: 0, e: 0 });
      m.c += x.wrote.created || 0;
      m.e += x.wrote.edited || 0;
    });
    S.stats = map;
  } catch (err) { /* 없으면 표시하지 않는다 */ }
  renderSide();
}

// ── 주소에 따라 화면을 바꾼다 ──────────────────────────────────────────
/* 승격 화면(옆 줄의 이름은 "브레인", 주소는 #/review). 12-01 22:42에 사용자가 빼자고 해서("검토 승격화면은 빼버리고 전부 자동으로 되는거 어떰?")
   false로 꺼 두었다가, 12-02 00:12에 "승격(브레인) 메뉴 다시 만들어"로 되살렸다. 이 값 하나가 그 화면으로 가는 길
   (옆 줄의 아이콘, 홈의 줄, 수집 카드와 저장 화면의 링크, 구조 그림의 단추)을 켜고 끈다. 화면의 코드는 pages.js의 review()다 */
var REVIEW_PAGE = true;
function route() {
  var parts = location.hash.replace(/^#\/?/, '').split('/');
  closeMenu();
  if (parts[0] === 'c' && parts[1]) { openChat(decodeURIComponent(parts[1])); return; }
  if (parts[0] === 'review' && !REVIEW_PAGE) { location.replace('#/monitor'); return; }      // 꺼 둔 화면의 주소로 들어오면 에이전트 모니터링으로 돌린다
  if (['intake', 'review', 'explore', 'monitor', 'settings', 'graph'].indexOf(parts[0]) >= 0) { showPage(parts[0], parts.slice(1).map(decodeURIComponent)); return; }
  /* 다른 파일이 PJH.pages에 이름표(title)와 함께 붙인 화면. 체인 스레드(#/chain, assistant.js)가 이 길로 열린다 */
  var more = parts[0] && window.PJH && window.PJH.pages && window.PJH.pages[parts[0]];
  if (typeof more === 'function' && more.title) { PAGE_TITLE[parts[0]] = more.title; showPage(parts[0], parts.slice(1).map(decodeURIComponent)); return; }
  showHome();
}
function setView(v) {
  S.view = v;
  el['v-home'].hidden = v !== 'home';
  el['home-fine'].hidden = v !== 'home';
  el['v-chat'].hidden = v !== 'chat';
  el['v-page'].hidden = v === 'home' || v === 'chat';
  el.app.classList.toggle('is-sess', v === 'chat');
  var slot = v === 'chat' ? el['slot-chat'] : el['slot-home'];
  if (el.composer.parentNode !== slot) { slot.appendChild(el.composer); }
  el.composer.classList.toggle('has-agent', v === 'chat');
  el.ask.rows = v === 'chat' ? 1 : 2;
  if (v !== 'home' && L.on) { stopLive(); }           // 다른 화면으로 가면 라이브를 끊는다
  renderLive();
  petPlace();
  grow();
  /* 아이콘 줄의 집은 대화를 보는 동안에도 켜 둔다(대화는 그 아래의 목록이다) */
  $$('[data-nav]').forEach(function (a) {
    var key = a.getAttribute('data-nav');
    a.classList.toggle('is-on', key === v || (key === 'home' && v === 'chat' && a.classList.contains('rail-i')));
  });
  renderSide();
}
function showHome() {
  S.chatId = '';
  S.chat = null;
  setView('home');
  el['bar-t'].textContent = '새 대화';
  setHtml(el['bar-r'], '');
  renderComposer();
  loadGreeting();
  if (window.matchMedia('(min-width: 820px)').matches) { el.ask.focus(); }
}
/* 새 대화의 인사말. 큰 글씨 한 줄은 본인의 지금 상황에 맞춰 백엔드가 낸다(GET /api/greeting. AI가 쓰거나 코드가 만든다).
   그 아래 한 줄은 사실과 단추다. 못 불러오면 정해 둔 문구를 둔다.
   AI가 아직 쓰는 중(pending)이면 2초 뒤에 다시 물어 바뀌었으면 바꾼다. 인사말을 보인 뒤에 "마지막으로 본 때"를 지금으로 고친다 */
var HELLO = '무엇을 저장하거나 질문할까요?';
var greet = null, greetSeq = 0, greetTimer = 0;
function showGreeting() {
  if (S.view !== 'home' || L.on) { return; }
  var text = greet && greet.text ? greet.text : HELLO;
  if (el.hello.textContent !== text) {
    el.hello.textContent = text;
    el.hello.classList.remove('swap-a');
    void el.hello.offsetWidth;
    el.hello.classList.add('swap-a');
  }
  var sub = (greet && greet.sub) || '', act = greet && greet.action && /^#\/(review|monitor|c\/[\w-]+)$/.test(greet.action.href || '') ? greet.action : null;
  if (act && act.href === '#/review' && !REVIEW_PAGE) { act = null; }      // 꺼 둔 검토·승격 화면을 가리키는 단추는 내지 않는다(백엔드가 #/monitor로 바꿔 보내면 다시 나온다)
  setHtml(el['hello-sub'], (sub ? '<span class="clip">' + esc(sub) + '</span>' : '') + (act ? '<a class="lk" href="' + esc(act.href) + '">' + esc(act.label || '열기') + '</a>' : ''));
  el['hello-sub'].hidden = !sub && !act;
  if (greet && greet.kind === 'today') { el.under.hidden = true; }
}
function loadGreeting() {
  if (S.view !== 'home' || L.on) { return; }
  var seq = ++greetSeq, tries = 0, since = 0;
  try { since = Number(localStorage.getItem('pjh.seen') || 0) || 0; } catch (err) { since = 0; }
  clearTimeout(greetTimer);
  (function ask() {
    api.get('/api/greeting?since=' + since).then(function (g) {
      if (seq !== greetSeq) { return; }
      greet = g;
      showGreeting();
      if (g.pending && tries < 4 && S.view === 'home') { tries += 1; greetTimer = setTimeout(ask, 2000); return; }
      try { localStorage.setItem('pjh.seen', String(Date.now())); } catch (err) { /* 기억하지 못해도 화면은 돈다 */ }
    }, function () { /* 인사말 API가 없거나 실패하면 정해 둔 문구를 둔다 */ });
  })();
}
var PAGE_TITLE = { intake: '저장', review: '브레인', explore: '탐색', monitor: '에이전트 모니터링', settings: '설정', graph: '그래프' };
function showPage(name, args) {
  S.chatId = '';
  S.chat = null;
  setView(name);
  el['bar-t'].textContent = PAGE_TITLE[name];
  setHtml(el['bar-r'], '');
  var pages = window.PJH && window.PJH.pages;
  if (pages && pages[name]) { pages[name](el['v-page'], args); }
  else { el['v-page'].innerHTML = '<div class="blank"><b>' + esc(PAGE_TITLE[name]) + '</b><span>이 화면은 붙이는 중입니다.</span></div>'; }
}

// ── 옆 칸 ──────────────────────────────────────────────────────────────
function dayLabel(at) {
  var d = new Date(at), now = new Date();
  var a = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(), b = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  var days = Math.round((b - a) / 86400000);
  return days <= 0 ? '오늘' : days === 1 ? '어제' : days <= 7 ? '지난 7일' : '이전';
}
/* 옆 칸의 목록. 모양은 사용자가 준 Codex 앱의 옆 칸을 따랐다: 에이전트 줄의 숫자, 눈여겨볼 것(승인 대기), 폴더 안의 대화.
   대화는 하는 일에 따라 네 폴더에 나눈다. 폴더를 열고 닫은 것은 이 기기에 기억한다 */
/* 폴더로 나누는 것은 꺼 두었다(사용자 12-01: "폴더 구조를 두니까 어색함 폴더 두지말고 기존처럼 보이게하자").
   지우지 않고 남겨 둔다. true로 바꾸면 하는 일에 따라 네 폴더에 나뉜다 */
var SIDE_FOLDERS = false;
var FOLDS = [['ask', '질의·검색'], ['intake', '저장'], ['promote', '승격·저장'], ['voice', '음성 대화']];   // 승격·저장: 브레인에 쓴 대화(승격, 본인의 말 받아 적기)
var IC_FOLDER = '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8a2 2 0 0 1 2-2h3.500l2 2H18a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"></path></svg>';
var IC_FOLDER_OPEN = '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 17V8a2 2 0 0 1 2-2h3.500l2 2H17a2 2 0 0 1 2 2v1"></path><path d="M4.300 18.200 6.500 12a1.500 1.500 0 0 1 1.400-1h11.600a1 1 0 0 1 .950 1.300l-1.900 5.600a1.500 1.500 0 0 1-1.400 1.100H5.200a1 1 0 0 1-.900-.800z"></path></svg>';
function kindOf(c) {
  var t = c.title || '', d = S.stats[c.id];
  if (/^음성 대화/.test(t)) { return 'voice'; }
  if (/^(수집|저장):/.test(t)) { return 'intake'; }
  if (/승격/.test(t) || (d && (d.c || d.e))) { return 'promote'; }
  return 'ask';
}
function foldOpen(id) { return S.fold[id] !== undefined ? !!S.fold[id] : id === 'ask'; }
function saveFold() { try { localStorage.setItem('pjh.fold.v1', JSON.stringify(S.fold)); } catch (err) { /* 기억하지 못해도 화면은 돈다 */ } }
/* 예전에 만든 대화의 제목은 "수집: …"으로 시작한다. 화면의 낱말을 "저장"으로 바꾼 뒤에 만든 것은 "저장: …"이다. 한 화면에 섞여 보이지 않게 맞춘다(QA 12-01) */
function titleOf(t) { return String(t || '새 대화').replace(/^수집: /, '저장: '); }
function threadHtml(c) {
  var on = S.view === 'chat' && S.chatId === c.id, running = S.run && S.run.chatId === c.id, d = S.stats[c.id];
  var tail = running ? '<span style="margin-left: auto; display: inline-flex">' + DML + '</span>'
    : c.pending ? '<span class="th-dot" role="img" aria-label="승인 대기"></span>'
    : d && (d.c || d.e) ? '<span class="diff" style="margin-left: auto"><b class="plus">+' + d.c + '</b><b class="til">~' + d.e + '</b></span>' : '';
  return '<a class="th' + (on ? ' is-on' : '') + '" href="#/c/' + enc(c.id) + '" title="' + esc(titleOf(c.title)) + '"><span class="clip">' + esc(titleOf(c.title)) + '</span>' + tail + '</a>';
}
function renderSide() {
  var st = S.st;
  if (!st) { return; }
  var chats = st.chats || [], c = st.counts || {};
  var waiting = chats.filter(function (x) { return x.pending; });
  /* 체인 스레드(#/chain, assistant.js)의 고정 대화는 날짜 목록에 넣지 않는다(백엔드가 assistant: true를 단다). 승인 대기는 위에서 이미 셌다 */
  var own = window.PJH && window.PJH.chain && window.PJH.chain.chatId;
  chats = chats.filter(function (x) { return !x.assistant && !(own && own === x.id); });
  var queued = (st.queue && st.queue.candidate) || 0;
  /* 대화의 승인 요청은 승인 큐에도 올라가므로 겹쳐 세지 않는다 */
  var asks = Math.max(waiting.length, queued), review = (c.mdInbox || 0) + queued;
  var ok = !!(st.agent && st.agent.loggedIn), okText = ok ? '체인을 실행할 수 있습니다' : (st.agent && st.agent.hint) || '체인을 실행하려면 로그인이 필요합니다';
  el['pos-label'].textContent = (st.pos.sandbox ? '모래상자 · ' : '') + st.pos.label;
  el['pos-dot'].className = 'side-dot ' + (ok ? 'is-ok' : 'is-bad');
  el['pos-dot'].title = okText;
  el['pos-dot'].setAttribute('aria-label', okText);
  el['agent-badge'].hidden = !asks;
  el['agent-badge'].textContent = asks;
  el['agent-badge'].title = '승인 대기 ' + asks + '건';
  el['rail-dot'].hidden = !asks;
  el['rail-review'].hidden = !review;
  $('.rail [data-nav="review"]').title = '브레인' + (review ? ' · 대기 ' + review + '건' : '');
  $('.rail [data-nav="intake"]').title = '저장' + (st.today && st.today.count ? ' · 오늘 ' + st.today.count + '건' : '');
  var q = S.sideQ.trim().toLowerCase(), h = '';
  if (q) {
    var hits = chats.filter(function (x) { return (x.title || '').toLowerCase().indexOf(q) >= 0; });
    h = '<h2 class="sec">찾은 대화 ' + hits.length + '</h2>' + hits.map(threadHtml).join('');
  } else if (!SIDE_FOLDERS) {
    /* 날짜별 목록(오늘, 어제, 지난 7일, 이전). 사용자가 폴더를 빼고 예전처럼 보이게 하자고 했다 */
    var last = '';
    chats.forEach(function (x) {
      var day = dayLabel(x.updatedAt || x.createdAt);
      if (day !== last) { h += '<h2 class="sec">' + day + '</h2>'; last = day; }
      h += threadHtml(x);
    });
    if (!chats.length) { h += '<p class="sec" style="padding-top: 4px">아직 대화가 없습니다</p>'; }
  } else {
    if (waiting.length) { h += '<h2 class="sec">승인 대기</h2>' + waiting.map(threadHtml).join(''); }
    h += '<h2 class="sec">대화</h2>';
    FOLDS.forEach(function (f) {
      var list = chats.filter(function (x) { return kindOf(x) === f[0]; });
      if (!list.length) { return; }
      var open = foldOpen(f[0]);
      h += '<button type="button" class="row fold" aria-expanded="' + open + '" data-act="fold" data-id="' + f[0] + '">' + (open ? IC_FOLDER_OPEN : IC_FOLDER) + '<span>' + f[1] + '</span><span class="row-n">' + list.length + '</span></button>';
      if (open) { h += '<div class="fold-l">' + list.map(threadHtml).join('') + '</div>'; }
    });
    if (!chats.length) { h += '<p class="sec" style="padding-top: 4px">아직 대화가 없습니다</p>'; }
  }
  setHtml(el.threads, h);
  miniState();
}
/* 옆 칸의 작은 캐릭터. 어느 화면에서나 체인이 지금 일하는지를 보인다. 설정의 모양과 색상을 따른다 */
var mini = null;
function miniMount() {
  if (mini || !window.ChainAgent) { return; }
  var cfg = window.ChainAgent.config();
  mini = window.ChainAgent.mount(el['row-face'], { size: 20, form: 'flat', shape: cfg.shape, color: cfg.color, settle: 3 });
  window.ChainAgent.onConfig(function (now) { if (mini) { mini.set({ shape: now.shape, color: now.color }); } });
  miniState();
}
function miniState() {
  if (!mini || S.run) { return; }
  var waiting = ((S.st && S.st.chats) || []).some(function (x) { return x.pending; });
  var s = waiting ? 'awaiting' : mini.state === 'done' || mini.state === 'error' ? mini.state : 'idle';
  if (mini.state !== s) { mini.set(s); }
}
/* 브리핑의 토큰 게이지를 아이콘 줄 아래의 고리로 보인다 */
function loadBrief() {
  api.get('/api/briefing').then(function (b) {
    var pct = Math.max(0, Math.min(1, b.ratio || 0)), text = '브리핑 ' + num(b.tokens) + ' / ' + num(b.limit) + '토큰';
    el['ring-fg'].setAttribute('stroke-dasharray', (pct * 100).toFixed(1) + ' 100');
    el['rail-brief'].title = text;
    el['rail-brief'].setAttribute('aria-label', text);
  }, function () { /* 못 불러오면 빈 고리로 둔다 */ });
}

// ── 새 대화 ────────────────────────────────────────────────────────────
function renderHome() {
  var st = S.st;
  if (!st) { return; }
  var c = st.counts || {}, rows = '';
  var waiting = (st.chats || []).filter(function (x) { return x.pending; });
  if (st.agent && !st.agent.loggedIn) {
    rows += '<div class="sug" style="color: var(--bad)">' + dm(['2,0', '2,1', '2,2', '2,4']) + '<span>' + esc(st.agent.hint || '체인을 실행하려면 로그인이 필요합니다') + '</span></div>';
  }
  if (waiting.length) {
    rows += '<a class="sug" href="#/c/' + enc(waiting[0].id) + '">' + dm(['0,2', '1,3', '2,2', '3,1', '4,0']) + '<span><b>승인 대기 ' + waiting.length + '건</b>이 있습니다</span>' + IC.go + '</a>';
  }
  /* 먼저 챙기기가 켜져 있으면 승인 큐, 오래된 인박스 문서, 점검 문제도 알린다. 꺼져 있으면 승인과 검토만 보인다 */
  var nudges = S.nudges && S.nudges.enabled ? (S.nudges.items || []) : null, off = S.nudges && S.nudges.enabled === false;
  function nudge(id) { return (nudges || []).filter(function (x) { return x.id === id; })[0] || null; }
  var queued = nudge('pending'), more = queued ? queued.count - waiting.length : 0, stale = nudge('staleInbox'), check = nudge('check');
  /* 검토·승격 화면을 꺼 두면 그 화면을 가리키던 두 줄(승인 큐, 검토 대기)은 내지 않는다. 오래된 인박스 문서는 탐색의 인박스를 가리킨다 */
  if (more > 0 && REVIEW_PAGE) {
    rows += '<a class="sug" href="#/review">' + dm(['0,2', '1,3', '2,2', '3,1', '4,0']) + '<span><b>승격 후보 ' + more + '건</b>이 승인을 기다립니다</span>' + IC.go + '</a>';
  }
  if (c.mdInbox && REVIEW_PAGE) {
    rows += '<a class="sug" href="#/review">' + dm(['0,2', '1,3', '2,2', '3,1', '4,0']) + '<span><b>검토 대기 ' + c.mdInbox + '건</b>이 있습니다</span>' + IC.go + '</a>';
  }
  if (stale) {
    rows += '<a class="sug" href="' + (REVIEW_PAGE ? '#/review' : '#/explore/' + enc(c.mdInboxPath || 'PJHmd/00. 인박스')) + '">' + dm(['2,0', '2,1', '2,2', '3,2', '4,2']) + '<span>인박스에 7일 넘게 있는 문서가 ' + stale.count + '건입니다</span>' + IC.go + '</a>';
  }
  if (check) {
    rows += '<a class="sug" href="#/monitor" style="color: var(--bad)">' + dm(['2,0', '2,1', '2,2', '2,4']) + '<span>기계 점검에서 문제 ' + check.count + '건이 나왔습니다</span>' + IC.go + '</a>';
  }
  if (c.wikiDraft && !off) {
    rows += '<a class="sug" href="#/explore">' + dm(['1,1', '2,1', '3,1', '0,2', '2,2', '4,2', '1,3', '2,3', '3,3']) + '<span>위키 문서 ' + c.wikiDraft + '건이 미검증 상태입니다</span>' + IC.go + '</a>';
  }
  if (!rows) { rows = '<div class="sug" style="color: var(--ink-3)"><span>대기 중인 작업이 없습니다</span></div>'; }
  var asks = (st.asks || []).map(function (a, i) {
    return '<button type="button" class="sug" data-act="ask" data-i="' + i + '">' + IC.chat + '<span>' + esc(a.text) + '</span>' + IC.go + '</button>';
  }).join('');
  el.cols.innerHTML = '<div><h2 class="cols-h">대기 중인 작업</h2>' + rows + '</div><div><h2 class="cols-h">추천 질문</h2>' + (asks || '<div class="sug" style="color: var(--ink-3)"><span>브레인에 위키 문서가 생기면 여기에 뜹니다</span></div>') + '</div>';
  var t = st.today;
  if (t && t.count && t.last) {
    el.under.hidden = false;
    el.under.innerHTML = '<span class="bk">[ <span class="ko">오늘 저장</span> <b>' + t.count + '</b> ]</span><span class="clip" style="min-width: 0">' + esc(t.last.kind) + ' · ' + esc(t.last.title) + '</span><a class="lk" href="#/intake" style="flex: none; margin-left: auto">저장 기록</a>';
  } else { el.under.hidden = true; }
  /* 인사말이 오늘 수집한 것을 이미 말하고 있으면 같은 말을 두 번 하지 않는다 */
  if (L.on || (greet && greet.kind === 'today')) { el.under.hidden = true; }
  el['home-fine'].textContent = '응답에는 근거로 쓴 브레인 문서의 출처가 붙습니다.' + (c.wikiDraft ? ' 위키 문서 ' + c.wikiDraft + '건은 미검증 상태입니다.' : '');
}

// ── 입력 칸 ────────────────────────────────────────────────────────────
function grow() {
  var ta = el.ask;
  ta.style.height = 'auto';
  ta.style.height = Math.min(220, ta.scrollHeight) + 'px';
}
// ── 다음 말 추천 ───────────────────────────────────────────────────────
/* 입력 칸이 비어 있으면 본인이 다음에 보낼 만한 말을 안내 문구 자리에 흐리게 보이고, 탭을 누르면 그 말이 입력된다. 보내지는 않는다.
   사용자 12-02: "여기에 추천 대화글이 나와 탭을 누르면 입력이 되게 해보자". 대화에서는 GET /api/chats/:id/suggest(AI가 한 줄을 쓴다),
   새 대화에서는 브레인에서 뽑은 물음(GET /api/state의 asks)의 첫 것을 쓴다.
   한 글자라도 치거나 파일을 붙이면 감추고 다 지우면 다시 보인다. Esc로 이번 추천을 끈다.
   체인이 도는 동안, 승인을 기다리는 동안, 라이브 중, "저장"을 고른 동안에는 보이지 않는다 */
var SUG = { chatId: '', key: '', text: '', off: '', seq: 0 }, sugEl = null, sugNote = null;
function sugKey(chat) {
  var list = (chat && chat.messages) || [], last = list[list.length - 1];
  return list.length + ':' + ((last && last.at) || 0);
}
/* 대화의 마지막 말이 바뀌었을 때만 새로 받는다. AI가 쓰는 중이면(pending) 한 번 더 기다린다 */
async function loadSuggest(chatId) {
  if (!chatId || !S.chat || S.chat.id !== chatId) { return; }
  var key = sugKey(S.chat);
  if (SUG.chatId === chatId && SUG.key === key) { renderComposer(); return; }
  var seq = ++SUG.seq;
  SUG.chatId = chatId; SUG.key = key; SUG.text = '';
  renderComposer();
  if (S.chat.pending || !S.chat.messages.some(function (m) { return m.role === 'agent'; })) { return; }      // 백엔드도 빈 글을 준다
  for (var i = 0; i < 2; i++) {
    var r = null;
    try { r = await api.get('/api/chats/' + enc(chatId) + '/suggest?wait=' + (i ? 6000 : 4000)); } catch (err) { return; }
    if (seq !== SUG.seq) { return; }      // 그사이에 다른 대화로 갔거나 말이 오갔다
    if (r && r.text) { SUG.text = String(r.text); renderComposer(); return; }
    if (!r || !r.pending) { return; }
  }
}
function sugText() {
  if (L.on || S.run || S.files.length || el.ask.value || S.route === 'add') { return ''; }
  if (S.view === 'chat') {
    if (!S.chat || S.chat.pending || SUG.chatId !== S.chatId || SUG.key !== sugKey(S.chat)) { return ''; }
    return SUG.off === SUG.chatId + '|' + SUG.key ? '' : SUG.text;
  }
  if (S.view === 'home') {
    var a = S.st && S.st.asks && S.st.asks[0], t = a ? String(a.text || '') : '';
    return t && SUG.off !== 'home|' + t ? t : '';
  }
  return '';
}
/* 입력 칸 오른쪽 위의 작은 "Tab" 표시와 화면 읽기 프로그램을 위한 설명. 입력 칸의 마크업은 다른 일로 자주 바뀌어서 여기서 만들어 붙인다 */
function sugShow(text) {
  if (!sugEl) {
    sugEl = document.createElement('span');
    sugEl.className = 'sug-k';
    sugEl.setAttribute('aria-hidden', 'true');
    sugEl.innerHTML = '<kbd>Tab</kbd>';
    el.composer.appendChild(sugEl);
    sugNote = document.createElement('span');
    sugNote.id = 'sug-note';
    sugNote.className = 'sr-only';
    el.composer.appendChild(sugNote);
  }
  sugEl.hidden = !text;
  sugNote.textContent = text ? '추천: ' + text + '. 탭을 누르면 추천한 말이 입력됩니다' : '';
  if (text) { el.ask.setAttribute('aria-describedby', 'sug-note'); } else { el.ask.removeAttribute('aria-describedby'); }
  el.composer.classList.toggle('has-sug', !!text);
}
function hasUrl(text) { return /^\s*https?:\/\//m.test(text); }
/* 입력 칸의 글을 주소와 같이 적은 말로 가른다. 백엔드의 수집과 같은 규칙이다: 줄이 주소로 시작하면 주소, 나머지는 말.
   "주소 요약해 줘"처럼 한 줄에 같이 적은 것도 가른다. 백엔드는 줄 전체가 주소일 때만 주소로 보므로, 가르지 않으면 주소를 가져오지 않고 메모로 수집한다 */
function splitInput(text) {
  var urls = [], rest = [];
  String(text || '').split(/\r?\n/).forEach(function (line) {
    var s = line, hit = false, m;
    while ((m = /^\s*(https?:\/\/\S+)(?:\s+(.*))?$/i.exec(s))) {
      hit = true;
      if (urls.indexOf(m[1]) < 0) { urls.push(m[1]); }
      s = m[2] || '';
    }
    if (!hit) { rest.push(line); } else if (s.trim()) { rest.push(s.trim()); }
  });
  return { urls: urls, words: rest.join('\n').trim() };
}
/* 모델 이름은 실제 모델 이름에서 영어 표기로 만든다(사용자 요청 12-01: "GPT-6 Luna 처럼 영어로 표기되게").
   gpt-6-luna → GPT-6 Luna, gpt-6.1-terra → GPT-6.1 Terra, claude-sonnet-5-5 → Claude Sonnet 5.5.
   이름을 화면에 박아 두지 않고 API가 준 실제 모델 이름에서 만든다. 꼴이 다르면 API가 준 이름(name)을 쓴다 */
function englishModel(id) {
  var s = String(id || '');
  var g = /^gpt-([\d.]+)-([a-z][a-z0-9]*)/i.exec(s);
  if (g) { return 'GPT-' + g[1] + ' ' + g[2].charAt(0).toUpperCase() + g[2].slice(1).toLowerCase(); }
  var c = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2})(?!\d))?/i.exec(s);
  if (c) { return 'Claude ' + c[1].charAt(0).toUpperCase() + c[1].slice(1).toLowerCase() + ' ' + c[2] + (c[3] ? '.' + c[3] : ''); }
  return '';
}
function modelName(id) {
  if (!id) { return ''; }
  var hit = null;
  for (var i = 0; i < S.models.length && !hit; i++) {
    var m = S.models[i];
    if (m.id === id || m.model === id || String(id).indexOf(m.id) >= 0) { hit = m; }
  }
  return englishModel(hit ? (hit.model || hit.id) : id) || englishModel(id) || (hit ? hit.name : String(id));
}
function renderComposer() {
  var text = el.ask.value, busy = !!S.run, has = text.trim().length > 0 || S.files.length > 0;
  el.send.classList.toggle('is-off', !has || busy);
  el.send.disabled = !has || busy;
  var mine = busy && S.run.chatId === S.chatId && S.view === 'chat' && !S.run.intake;
  /* 홈의 둥근 단추는 하나다(사용자가 준 Codex 앱의 입력 칸): 적은 것이 없으면 라이브, 있으면 보내기.
     라이브를 쓸 수 없으면(live-client.js가 없음) 늘 보내기 단추다. 세션에서는 전과 같다 */
  var voice = S.view !== 'chat' && !!window.PJHLive && !has;
  el['live-start'].hidden = !voice;
  el.send.hidden = mine || voice;
  el.stop.hidden = !mine;
  $$('[data-route]').forEach(function (b) { var on = b.getAttribute('data-route') === S.route; b.classList.toggle('is-on', on); b.setAttribute('aria-pressed', on); });
  /* 처리 방식의 낱말은 사용자가 정했다(12-01: "자동 저장 질문 이렇게 단어를 바꿔") */
  el['route-t'].textContent = S.route === 'add' ? '저장' : S.route === 'ask' ? '질문' : '자동';
  /* 고르지 않았을 때의 이름은 "자동"이다(사용자 12-01: "여기는 기본이 아니라 자동으로"). 작업에 따라 모델을 알아서 고른다는 뜻이다.
     단추에는 "모델 자동"이라고 적는다. 입력 칸 왼쪽에 처리 방식을 고르는 "자동"이 이미 있어서 무엇이 자동인지 보이게 했다 */
  /* 추론 강도는 조각을 나눠 적는다. 세션에서는 "이름 · 강도" 그대로이고, 홈에서는 가운뎃점 없이 강도를 옅게 보인다(app.css의 "홈의 입력 칸") */
  setHtml(el['model-t'], esc(S.model ? modelName(S.model) : '모델 자동') + (S.effort ? '<span class="pk-sep"> · </span><span class="pk-e">' + esc(effortName(S.effort)) + '</span>' : ''));
  var m = mode();
  $$('.mode-t').forEach(function (n) { n.textContent = m === 'auto' ? '자동 모드' : '확인 모드'; });
  $$('.mode-s').forEach(function (n) { n.textContent = m === 'auto' ? '자동' : '확인'; });
  $$('[data-menu="mode"]').forEach(function (b) { b.classList.toggle('is-auto', m === 'auto'); });
  el['mode-hint'].textContent = m === 'auto' ? '승인 없이 끝까지 진행하고 결과를 보고합니다' : '브레인에 쓰기 전에 승인을 요청합니다';
  if (S.st) { el.env.textContent = (S.st.pos.sandbox ? '모래상자 · ' : '') + S.st.pos.label; }
  var hint = '', hot = false;
  if (S.route === 'add') { hint = '파일 원본은 PJH file에, 텍스트는 PJH md에 저장합니다'; hot = has; }
  else if (S.route === 'ask') { hint = '브레인의 위키와 원본을 검색합니다'; }
  else if (S.files.length) { hint = '첨부 ' + S.files.length + '건을 저장합니다'; hot = true; }
  else if (hasUrl(text)) { hint = 'URL로 인식해 저장합니다'; hot = true; }
  else if (text.trim()) { hint = '브레인에 질문합니다'; }
  else { hint = 'URL은 저장, 문장은 질문으로 처리합니다'; }
  /* 이 설명 문장은 화면에서 꺼 두었다(index.html의 #hint에 hidden). 글은 계속 채워 두어서 hidden만 떼면 다시 나온다 */
  el.hint.textContent = hint;
  el.hint.className = 'hint only-home' + (hot ? ' hint-heat' : '');
  var pending = S.view === 'chat' && S.chat && S.chat.pending && !busy;
  /* 홈의 안내 문구는 고른 처리 방식을 따른다. 설명 문장을 뺀 대신 지금 무엇을 하게 되는지를 여기서 알린다 */
  var homeHint = S.route === 'add' ? '저장할 글이나 URL을 적으세요' : S.route === 'ask' ? '브레인에 질문하세요' : 'URL을 붙여 넣거나 브레인에 질문하세요';
  el.ask.placeholder = S.view !== 'chat' ? homeHint : pending ? '계획을 고치려면 여기에 적으세요. 예: 주제는 second-brain으로 해 줘' : busy ? '체인이 일하는 중입니다' : '이어서 질문하거나 저장할 것을 붙여 넣으세요';
  /* 붙인 파일 */
  el.atts.hidden = !S.files.length;
  setHtml(el.atts, S.files.map(function (f, i) {
    var ext = f.name.indexOf('.') > 0 ? f.name.split('.').pop().toUpperCase().slice(0, 4) : '파일';
    var size = f.size >= 1048576 ? (f.size / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(f.size / 1024)) + ' KB';
    return '<div class="att-card"><span class="att-badge">' + esc(ext) + '</span><span class="att-meta"><span class="att-name clip">' + esc(f.name) + '</span><span class="t">' + esc(ext + ' · ' + size) + '</span></span>' +
      '<button type="button" class="att-x" aria-label="' + esc(f.name) + ' 제거" data-act="unfile" data-i="' + i + '">' + IC.xs + '</button></div>';
  }).join(''));
  petState();
  if (L.on) { el.ask.placeholder = LIVE_HINT; }      // 라이브(음성 대화) 중의 안내 문구
  /* 다음 말 추천이 있으면 안내 문구 자리에 그 말을 둔다(위의 "다음 말 추천") */
  var sug = sugText();
  if (sug) { el.ask.placeholder = sug; }
  sugShow(sug);
  webShow();
}
// ── 인터넷 조사를 켜고 끄는 단추 ───────────────────────────────────────
/* 체인이 브레인에 없는 것을 인터넷에서도 찾을지. 사용자 12-01 23:48: "인터넷 조사 되게 하자". 기본은 켜짐이다.
   말을 보낼 때 web으로 싣고(say), 누르면 설정(PUT /api/settings의 web)에도 적는다(확인·자동 모드를 고를 때와 같다).
   단추는 입력 칸의 오른쪽 무리(모드 고르기 앞)에 여기서 만들어 붙인다. 입력 칸의 마크업은 다른 일로 자주 바뀐다 */
var IC_WEB = '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.500"></circle><path d="M3.500 12h17"></path><path d="M12 3.500c2.300 2.400 3.500 5.200 3.500 8.500s-1.200 6.100-3.500 8.500c-2.300-2.400-3.500-5.200-3.500-8.500s1.200-6.100 3.500-8.500z"></path></svg>';
var webEl = null;
function webOn() {
  if (S.web !== undefined) { return S.web; }
  return !(S.st && S.st.settings && S.st.settings.web === false);
}
function webShow() {
  if (!webEl) {
    webEl = document.createElement('button');
    webEl.type = 'button';
    webEl.className = 'pk pk-web';
    var right = el.composer.querySelector('.tools-r'), at = right && right.querySelector('[data-menu="mode"]');
    if (right) { right.insertBefore(webEl, at || right.firstChild); } else { el.composer.querySelector('.tools').appendChild(webEl); }
    webEl.addEventListener('click', function () {
      S.web = !webOn();
      if (S.st && S.st.settings) { S.st.settings.web = S.web; }
      api.send('PUT', '/api/settings', { web: S.web }).catch(function (err) { toast('설정을 저장하지 못했습니다: ' + err.message); });
      toast(S.web ? '인터넷 조사를 켰습니다. 브레인에 없는 것은 웹에서도 찾습니다' : '인터넷 조사를 껐습니다. 브레인에서만 찾습니다');
      renderComposer();
    });
  }
  var on = webOn();
  setHtml(webEl, IC_WEB + '<span>' + (on ? '웹' : '웹 끔') + '</span>');
  webEl.classList.toggle('is-off', !on);
  webEl.setAttribute('aria-pressed', on);
  webEl.title = on ? '인터넷 조사 켜짐: 브레인에 없는 것은 웹에서도 찾습니다. 누르면 끕니다' : '인터넷 조사 꺼짐: 브레인에서만 찾습니다. 누르면 켭니다';
}
function addFiles(list) {
  var n = list ? list.length : 0, took = 0;
  for (var i = 0; i < n && S.files.length < 10; i++) { S.files.push(list[i]); took += 1; }
  if (took < n) { toast('첨부는 10개까지입니다. ' + (n - took) + '개는 넣지 않았습니다'); }
  renderComposer();
}
/* 붙여넣기로 온 파일. 클립보드의 화면 캡처는 이름이 늘 image.png라서, 여러 번 붙여도 겹치지 않게 때를 넣은 이름으로 바꾼다 */
function pastedFiles(cd) {
  var list = [], i;
  if (cd.files && cd.files.length) { list = Array.prototype.slice.call(cd.files); }
  else if (cd.items) { for (i = 0; i < cd.items.length; i++) { if (cd.items[i].kind === 'file') { var f = cd.items[i].getAsFile(); if (f) { list.push(f); } } } }
  var d = new Date(), two = function (x) { return (x < 10 ? '0' : '') + x; };
  var stamp = d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()) + ' ' + two(d.getHours()) + two(d.getMinutes()) + two(d.getSeconds());
  var k = 0;
  return list.map(function (file) {
    if (file.name && !/^image\.[a-z0-9]+$/i.test(file.name)) { return file; }
    var ext = (/\.([a-z0-9]+)$/i.exec(file.name || '') || [])[1] || (file.type || '').split('/')[1] || 'png';
    k += 1;
    var name = '붙여넣은 이미지 ' + stamp + (k > 1 || S.files.some(function (x) { return x.name === '붙여넣은 이미지 ' + stamp + '.' + ext; }) ? '-' + (S.files.length + k) : '') + '.' + ext;
    try { return new File([file], name, { type: file.type, lastModified: file.lastModified }); } catch (err) { return file; }
  });
}

// ── 고르는 목록 ────────────────────────────────────────────────────────
/* 모양은 사용자가 준 Claude 앱의 모델 메뉴를 따랐다: 한 줄에 이름, 오른쪽에 고른 표시(체크)나 단축키 숫자, 무리 사이에 가는 줄.
   모델 메뉴에는 추론 강도가 딸려 있다. 백엔드가 고를 수 있는 값(effortLevels)을 줄 때만 목록이 열리고, 안 주면 지금 값을 읽기만 한다 */
var EFFORT_KO = { low: '낮음', medium: '보통', high: '높음', xhigh: '매우 높음', max: '최대' };   // 백엔드가 이름(effortNames)을 주면 그것을 쓴다
var menuAt = null, menuSub = '';
function effortName(v) { return (S.effortNames && S.effortNames[v]) || EFFORT_KO[v] || v || ''; }
function effortDefault() {
  var e = S.effortBy || {};
  return e.query || e.promote ? '질문 ' + effortName(e.query) + ' · 승격 ' + effortName(e.promote) : '';
}
function closeMenu() { el.menu.hidden = true; el.menu.innerHTML = ''; menuAt = null; menuSub = ''; }
function menuRow(o) {
  var right = o.on ? '<span class="menu-c">' + IC.check + '</span>' : o.key != null ? '<span class="menu-k">' + esc(String(o.key)) + '</span>' : '';
  return '<button type="button" class="menu-i' + (o.on ? ' is-on' : '') + '" role="menuitemradio" aria-checked="' + !!o.on + '" data-pick="' + o.kind + '" data-id="' + esc(o.id) + '"' +
    (o.key != null ? ' data-key="' + esc(String(o.key)) + '"' : '') + (o.title ? ' title="' + esc(o.title) + '"' : '') + '>' +
    '<span class="menu-l"><span class="menu-n">' + esc(o.name) + (o.hint ? '<span class="menu-h">' + esc(o.hint) + '</span>' : '') + '</span>' + (o.note ? '<span class="menu-d">' + esc(o.note) + '</span>' : '') + '</span>' +
    '<span class="menu-r">' + right + '</span></button>';
}
function menuHtml(kind) {
  var SEP = '<div class="menu-sep" role="separator"></div>';
  if (kind === 'model' && menuSub === 'effort') {
    return '<button type="button" class="menu-i menu-back" data-sub="">' + IC.left + '<span class="menu-n">추론 강도</span></button>' + SEP +
      menuRow({ kind: 'effort', id: '', name: '자동', hint: effortDefault(), key: 0, on: !S.effort }) +
      S.effortLevels.map(function (v, i) { return menuRow({ kind: 'effort', id: v, name: effortName(v), key: i + 1, on: S.effort === v }); }).join('');
  }
  if (kind === 'model') {
    var d = S.defaults || {}, eff = effortDefault();
    var h = menuRow({ kind: 'model', id: '', name: '자동', note: d.query || d.promote ? '질문 ' + modelName(d.query) + ' · 승격 ' + modelName(d.promote) : '', key: 0, on: !S.model }) +
      S.models.map(function (m, i) { return menuRow({ kind: 'model', id: m.id, name: modelName(m.id), key: i + 1, on: S.model === m.id, title: m.note }); }).join('');
    if (S.effortLevels.length) {
      h += SEP + '<button type="button" class="menu-i" data-sub="effort" aria-haspopup="menu"><span class="menu-l"><span class="menu-n">추론 강도</span></span><span class="menu-r"><span class="menu-v">' + esc(S.effort ? effortName(S.effort) : (eff || '자동')) + '</span>' + IC.chevR + '</span></button>';
    } else if (eff) {
      h += SEP + '<div class="menu-i is-info"><span class="menu-l"><span class="menu-n">추론 강도</span></span><span class="menu-r"><span class="menu-v">' + esc(eff) + '</span></span></div>';
    }
    return h;
  }
  if (kind === 'mode') {
    var m = mode();
    return menuRow({ kind: 'mode', id: 'confirm', name: '확인 모드', note: '브레인에 쓰기 전에 계획을 보이고 승인을 요청합니다', on: m === 'confirm' }) +
      menuRow({ kind: 'mode', id: 'auto', name: '자동 모드', note: '승인 없이 끝까지 진행하고 결과를 보고합니다. 되돌릴 수 있습니다', on: m === 'auto' });
  }
  return menuRow({ kind: 'route', id: 'auto', name: '자동', note: 'URL과 파일은 저장, 문장은 질문으로 처리합니다', on: S.route === 'auto' }) +
    menuRow({ kind: 'route', id: 'add', name: '저장', note: '적은 글을 메모로 저장합니다', on: S.route === 'add' }) +
    menuRow({ kind: 'route', id: 'ask', name: '질문', note: '브레인에 질문합니다', on: S.route === 'ask' });
}
function placeMenu() {
  if (!menuAt) { return; }
  var r = menuAt.anchor.getBoundingClientRect(), w = el.menu.offsetWidth, h = el.menu.offsetHeight;
  var left = Math.max(8, Math.min(window.innerWidth - w - 8, r.left));
  var top = r.bottom + 6 + h > window.innerHeight - 8 ? r.top - h - 6 : r.bottom + 6;
  el.menu.style.left = left + 'px';
  el.menu.style.top = Math.max(8, top) + 'px';
}
function drawMenu() {
  el.menu.innerHTML = menuHtml(menuAt.kind);
  placeMenu();
}
function openMenu(kind, anchor) {
  menuAt = { kind: kind, anchor: anchor };
  menuSub = '';
  el.menu.hidden = false;
  drawMenu();
}
function pick(kind, id) {
  if (kind === 'model') { S.model = id; }
  else if (kind === 'effort') { S.effort = id; }
  else if (kind === 'route') { S.route = id; }
  else {
    S.mode = id;
    if (S.st && S.st.settings) { S.st.settings.mode = id; }
    api.send('PUT', '/api/settings', { mode: id }).catch(function (err) { toast('모드를 저장하지 못했습니다: ' + err.message); });
    if (pet) { pet.set({ mode: id }); }
  }
  closeMenu();
  renderComposer();
}

// ── 에이전트 세션: 대화를 그린다 ───────────────────────────────────────
function summary(tools) {
  var c = {};
  /* 웹 검색과 웹 열기는 따로 센다(백엔드가 kind: find, read에 tag: 웹 검색, 웹 열기로 보낸다) */
  var wFind = 0, wOpen = 0, bOpen = 0, bAct = 0;
  tools.forEach(function (t) {
    if (t.tag === '웹 검색') { wFind++; return; }
    if (t.tag === '웹 열기') { wOpen++; return; }
    /* 체인의 브라우저(tag: 브라우저). 여는 것·읽는 것은 kind: read, 누르기·입력·내리기·뒤로·탭은 kind: code(app/API.md) */
    if (t.tag === '브라우저') { if (t.kind === 'read') { bOpen++; } else { bAct++; } return; }
    c[t.kind] = (c[t.kind] || 0) + 1;
  });
  var out = [];
  if (wFind) { out.push('웹 검색 ' + wFind + '번'); }
  if (wOpen) { out.push('웹 ' + wOpen + '곳 열어 봄'); }
  if (bOpen) { out.push('브라우저로 ' + bOpen + '번 열어 읽음'); }
  if (bAct) { out.push('브라우저 조작 ' + bAct + '번'); }
  if (c.code) { out.push('코드 ' + c.code + '건 실행'); }
  if (c.shell) { out.push('명령 ' + c.shell + '건 실행'); }
  /* 말에 붙어 온 그림은 읽은 파일이 아니라 본 그림으로 센다(백엔드가 kind: read, tag: 그림으로 보낸다) */
  var img = tools.filter(function (t) { return t.kind === 'read' && t.tag === '그림'; }).length;
  if (img) { out.push('그림 ' + img + '장 봄'); }
  if (c.read > img) { out.push('파일 ' + (c.read - img) + '건 읽음'); }
  if (c.find) { out.push(c.find + '건 찾음'); }
  if (c.write) { out.push((out.length ? '' : '파일 ') + c.write + '건 씀'); }
  if (c.edit) { out.push((out.length ? '' : '파일 ') + c.edit + '건 고침'); }
  if (c.tool) { out.push('도구 ' + c.tool + '건'); }
  return out.join(', ');
}
/* 도구 줄에 적는 글은 한 줄로 줄인다. 셸 명령과 실패한 명령의 출력은 길어서, 그대로 두면 대화 칸에 가로 스크롤이 생긴다(QA 12-01).
   줄을 넘는 것은 app.css가 말줄임으로 자르고, 전체 글은 풍선 도움말로 본다 */
function oneLine(s, max) {
  var t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > max ? t.slice(0, max) + '…' : t;
}
function rowHtml(t, live) {
  var cls = 'sr' + (t.kind === 'write' || t.kind === 'edit' ? ' is-w' : t.kind === 'code' || t.kind === 'shell' ? ' is-code' : '') + (t.ok === false ? ' is-bad' : '') + (live && t.state === 'now' ? ' is-now' : '');
  var right = t.ok === false ? oneLine(t.error || '막힘', 90) : t.chars ? num(t.chars) + '자' : '';
  var path = t.path ? '<button type="button" class="path clip" data-act="open" data-path="' + esc(t.path) + '">' + esc(short(t.path)) + '</button>' : '';
  var text = oneLine(t.text, 160), full = oneLine(t.text, 600), why = t.ok === false ? oneLine(t.error, 600) : '';
  /* 웹에서 연 주소는 누르면 새 탭으로 연다. 바깥 주소가 화면에 그대로 보이게 둔다 */
  var url = t.url || (t.tag === '웹 열기' && /^https?:\/\//.test(t.text || '') ? t.text : '');
  var x = url ? '<a class="sr-x clip lk" href="' + esc(url) + '" target="_blank" rel="noopener noreferrer" title="' + esc(url) + '">' + esc(oneLine(url, 160)) + '</a>'
    : '<span class="sr-x clip"' + (full.length > 60 ? ' title="' + esc(full) + '"' : '') + '>' + esc(text) + '</span>';
  return '<div class="' + cls + '"><span class="sr-tag">' + esc(t.tag || '') + '</span>' + path + x + '<span class="sr-r t"' + (why.length > 30 ? ' title="' + esc(why) + '"' : '') + '>' + esc(right) + '</span></div>';
}
function stepHtml(key, tools, meta) {
  var open = !!S.opened[key];
  return '<button type="button" class="stp' + (open ? ' is-open' : '') + '" aria-expanded="' + open + '" data-act="toggle" data-key="' + key + '">' + IC.chevR + '<span>' + esc(summary(tools)) + '</span>' +
    (meta ? '<span class="stp-m">' + esc(meta) + '</span>' : '') + '</button>' + (open ? '<div class="stp-list' + (S.justOpened === key ? '' : ' is-still') + '">' + tools.map(function (t) { return rowHtml(t, false); }).join('') + '</div>' : '');
}
function mdLink(target, label) {
  if (/^https?:\/\//.test(target)) { return '<a class="lk" href="' + esc(target) + '" target="_blank" rel="noopener noreferrer">' + label + '</a>'; }
  return '<span class="code">' + label + '</span>';
}
function answerHtml(m, i) {
  var text = m.answer || '';
  (m.tags || []).forEach(function (t) { if (t.tag) { text = text.split(t.tag).join('\u0001' + t.n + '\u0002'); } });
  text = text.split('[일반 지식]').join('\u0003');
  return MD.render(text, { link: mdLink, headingShift: 1 })
    .replace(/\u0001(\d+)\u0002/g, '<button type="button" class="cite" data-act="src" data-turn="' + i + '" data-n="$1" title="근거 사슬 보기">$1</button>')
    .replace(/\u0003/g, '<span class="bk">[ <span class="ko">일반 지식</span> ]</span>');
}
/* 되돌린 결과의 한 줄. 3차의 끝부터 되돌리면 새로 만든 파일도 치운다(removed). 그 전에 되돌린 것은 새 파일이 남아 있다(createdLeft) */
function revText(rev) {
  if (rev.fromLog) { return '되돌렸습니다. 자세한 것은 에이전트 모니터링의 실행 기록에 있습니다'; }
  var restored = (rev.restored || []).length, left = (rev.createdLeft || []).length;
  var t = '되돌렸습니다. 고친 문서 ' + restored + '건을 실행 전으로 복원했';
  if (rev.removed) { return t + '고 새 문서 ' + rev.removed.length + '건을 치웠습니다' + (left ? '. 치우지 못한 새 문서 ' + left + '건이 남아 있습니다' : ''); }
  return t + '습니다' + (left ? '. 새 문서 ' + left + '건은 그대로 있습니다' : '');
}
function checkpointHtml(m) {
  var w = m.write, c = (w.created || []).length, e = (w.edited || []).length;
  /* 되돌린 실행인지는 대화의 말(write.reverted)과 실행 기록(S.undone) 둘 다에서 본다. 실행 기록에서만 알았으면(fromLog) 자세한 수를 적지 않는다 */
  var rev = w.reverted || (m.runId && S.undone && S.undone[m.runId] ? { fromLog: true } : null);
  /* 바뀐 것이 없는 차례에는 상자를 내지 않는다. 자동 모드에서는 물음도 쓰는 차례로 돌아서, 답마다 "바뀐 파일이 없습니다"가 붙었다(QA 12-01).
     체인이 했다고 답했는데 실제로 한 일이 없을 때는 백엔드가 경고(warn)를 따로 준다 */
  if (!c && !e) { return ''; }
  var text = rev ? revText(rev)
    : '체크포인트 · 새 문서 ' + c + ' · 고친 문서 ' + e + ' · ' + (w.check ? (w.check.ok ? '기계 점검 통과' : '점검에서 문제 ' + ((w.check.problems || []).length) + '건') : '점검하지 않음');
  var asking = S.confirm === m.runId;
  var btn = rev || !m.runId ? '' : '<button type="button" class="btn-s' + (asking ? ' btn-s-heat' : '') + '" data-act="revert" data-run="' + esc(m.runId) + '" style="margin-left: auto">' + (asking ? '되돌리기 확인' : '되돌리기') + '</button>';
  return '<div class="cp' + (rev ? ' is-off' : '') + '">' + IC.diamond + '<span class="cp-t">' + esc(text) + '</span><span class="diff"><b class="plus">+' + c + '</b><b class="til">~' + e + '</b></span>' + btn + '</div>';
}
function metaHtml(m, i) {
  var bits = [];
  if (m.durationMs) { bits.push(secs(m.durationMs) + ' 동안 작업'); }
  /* 말에 그림이 붙어 온 차례는 그림을 본 것을 적는다. 읽은 글자가 없는데 "0자 읽고"라고 하면 어색하다 */
  var imgs = (m.attach || []).filter(function (a) { return a.image; }).length;
  if (imgs) { bits.push('그림 ' + imgs + '장' + (m.readChars ? '과 ' + num(m.readChars) + '자 읽고 ' : ' 보고 ') + num(m.answerChars) + '자 응답'); }
  else if (m.readChars || m.answerChars) { bits.push((m.readChars ? num(m.readChars) + '자 읽고 ' : '') + num(m.answerChars) + '자 응답'); }      // 읽은 것이 없으면 "0자 읽고"를 적지 않는다
  var h = '<div class="turn-meta"><span>' + esc(bits.join(' · ')) + '</span>';
  var name = modelName(m.model || m.modelAsked);
  /* 추론 강도는 작업의 기본값과 다를 때만 모델 옆에 적는다 */
  /* 그 차례가 어느 작업의 기본값으로 돌았는지는 done.task가 알려 준다(3차. 자동 모드의 물음은 query). 없으면 쓴 차례인지로 어림한다 */
  var dflt = (m.task ? m.task === 'promote' : m.wrote) ? S.effortBy.promote : S.effortBy.query;
  var eff = m.effort && m.effort !== (dflt || '') ? ' · ' + effortName(m.effort) : '';
  if (name) { h += '<span class="bk">[ ' + esc(name + eff) + ' ]</span>'; }
  if (m.draft) { h += '<span class="bk bk-heat">[ <span class="ko">미검증</span> ' + m.draft + ' ]</span>'; }
  if (m.mode === 'auto' && m.wrote) { h += '<span class="bk">[ <span class="ko">자동 모드</span> ]</span>'; }
  if (m.answer) {
    var asking = S.cardAsk === m.runId, making = S.cardBusy === m.runId;
    h += '<span style="margin-left: auto; display: inline-flex; align-items: center; gap: 2px">' +
      (m.runId && m.ok !== false ? '<button type="button" class="act' + (asking ? ' is-ask' : '') + '" aria-label="이 응답으로 지식 카드 만들기" title="이 응답으로 지식 카드 만들기" data-act="card" data-run="' + esc(m.runId) + '">' + IC_CARD + (asking ? '<span>한 번 더 누르면 만듭니다</span>' : making ? '<span>만드는 중</span>' : '') + '</button>' : '') +
      '<button type="button" class="act" aria-label="응답 복사" title="응답 복사" data-act="copy" data-turn="' + i + '">' + IC.copy + '</button></span>';
  }
  return h + '</div>';
}

// ── 지식 카드 (B4) ─────────────────────────────────────────────────────
/* 응답 하나를 한 장짜리 이미지로 만든다(POST /api/cards). OpenAI 이미지 API를 부르는 일이라 비용이 든다.
   그래서 한 번 더 눌러야 만든다. 만든 카드는 작업 칸의 "카드"에 보인다 */
var IC_CARD = '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="5" width="16" height="14" rx="2.5"></rect><circle cx="9" cy="10" r="1.6"></circle><path d="m5 17 4.5-4.5 3.5 3.5 2.5-2.5L20 17"></path></svg>';
async function loadCards() {
  try { S.cards = await api.get('/api/cards'); } catch (err) { S.cards = S.cards || null; }
  if (S.view === 'chat') { renderPane(); }
}
function chatCards() {
  return ((S.cards && S.cards.items) || []).filter(function (x) { return x.chatId && x.chatId === S.chatId; });
}
async function makeCard(runId) {
  if (S.cardBusy) { toast('카드를 만드는 중입니다. 끝난 뒤에 눌러 주세요.'); return; }
  if (S.cardAsk !== runId) {
    S.cardAsk = runId;
    renderChat();
    setTimeout(function () { if (S.cardAsk === runId) { S.cardAsk = ''; if (S.view === 'chat') { renderChat(); } } }, 5000);
    return;
  }
  var chatId = S.chatId;
  S.cardAsk = '';
  S.cardBusy = runId;
  S.pane.tab = 'card';
  S.pane.open = true;
  renderChat();
  try {
    await api.send('POST', '/api/cards', { chatId: chatId, runId: runId });
    toast('지식 카드를 만들었습니다');
  } catch (err) { toast('카드를 만들지 못했습니다: ' + err.message); }
  S.cardBusy = '';
  await loadCards();
  loadState();
  if (S.view === 'chat') { renderChat(); }
}
function cardPane() {
  var c = S.cards, list = chatCards(), h = '';
  if (S.cardBusy) { h += '<div class="status">' + DML + '<span>지식 카드를 만드는 중입니다. 10초에서 1분쯤 걸립니다</span></div>'; }
  if (c && c.ready === false) { h += '<p class="pane-empty">' + esc(c.why || '이미지를 만들 키가 준비되지 않았습니다') + '</p>'; }
  else if (!list.length && !S.cardBusy) { h += '<p class="pane-empty">이 대화에서 만든 지식 카드가 아직 없습니다. 응답 아래의 카드 단추를 누르면 그 응답으로 한 장을 만듭니다.</p>'; }
  list.forEach(function (x) {
    if (!x.ok) { h += '<div class="err"><span>' + esc('만들지 못했습니다: ' + (x.error || '')) + '</span></div>'; return; }
    h += '<figure class="kcard"><button type="button" class="kcard-img" data-act="open" data-path="' + esc(x.image) + '" title="탐색에서 열기"><img src="/raw?path=' + enc(x.image) + '" alt="' + esc(x.title) + ' 지식 카드" loading="lazy"></button>' +
      '<figcaption><b>' + esc(x.title) + '</b>' + ((x.keys || []).length ? '<span class="kcard-keys">' + x.keys.map(function (k) { return '<span>' + esc(k) + '</span>'; }).join('') + '</span>' : '') +
      '<span class="t">' + esc([x.model, x.size, x.quality, x.durationMs ? secs(x.durationMs) : ''].filter(Boolean).join(' · ')) + '</span>' +
      '<span><button type="button" class="btn-s" data-act="open" data-path="' + esc(x.note) + '">카드를 가리키는 문서 열기</button></span></figcaption></figure>';
  });
  return h + '<p class="pane-note">AI가 만든 그림입니다. 그림 속 글자는 틀리게 그려질 수 있습니다. 내용의 근거는 그림이 아니라 출처의 문서입니다. 한 장을 만들 때마다 OpenAI 이미지 API의 비용이 듭니다.</p>';
}
function agentHtml(m, i) {
  var tools = m.tools || [], h = '<div class="turn">';
  if (tools.length) { h += stepHtml('m' + i, tools, m.readChars ? num(m.readChars) + '자' : ''); }
  if (m.ok === false) { h += '<div class="err"><span>' + esc(m.error || '끝내지 못했습니다') + '</span></div>'; }
  if (m.answer) { h += '<div class="answer">' + answerHtml(m, i) + '</div>'; }
  /* 이 차례에 체인이 만든 그림(done.images). 답 아래에 보인다. 누르면 탐색에서 그 파일을 연다 */
  if (m.images && m.images.length) {
    h += '<div class="gimgs">' + m.images.map(function (g) {
      return '<figure class="gimg"><button type="button" class="gimg-b' + (imgSeen[g.image] ? ' is-in' : '') + '" data-act="open" data-path="' + esc(g.image) + '" title="탐색에서 열기"><img src="/raw?path=' + enc(g.image) + '" alt="' + esc(g.title || '체인이 만든 그림') + '" loading="lazy"></button>' +
        '<figcaption><b>' + esc(g.title || base(g.image)) + '</b>' + (g.prompt ? '<span>' + esc(g.prompt) + '</span>' : '') + '</figcaption></figure>';
    }).join('') + '</div>';
  }
  /* 체인이 했다고 답했는데 실제로 만들거나 바꾼 것이 없으면 백엔드가 경고를 준다(done.warn) */
  if (m.warn) { h += '<div class="warn"><span>' + esc(m.warn) + '</span></div>'; }
  /* 본인이 "이 글 저장해 줘"라고 해서 체인이 웹에서 본 글을 수집했으면(done.collected) 무엇이 어디로 갔는지 적는다 */
  if (m.collected && m.collected.length) {
    h += '<div class="kept"><span class="kept-h">본 글 ' + m.collected.length + '건을 PJH md 인박스에 저장했습니다</span>' + m.collected.map(function (k) {
      return '<span class="kept-i"><button type="button" class="lk clip" data-act="open" data-path="' + esc(k.note) + '">' + esc(k.title || base(k.note)) + '</button>' +
        (k.url ? '<a class="path clip" href="' + esc(k.url) + '" target="_blank" rel="noopener noreferrer">' + esc(k.url) + '</a>' : '') + '</span>';
    }).join('') + '</div>';
  }
  if (m.write) { h += checkpointHtml(m); }
  h += metaHtml(m, i);
  if (m.request && S.chat && S.chat.pending && S.chat.pending.id === m.request.id && !S.run) {
    h += '<div class="status"><span class="status-dot" aria-hidden="true"></span><span>승인 대기. 브레인에 쓰기 전에 승인이 필요합니다.</span></div>';
  } else if (m.request) {
    /* 승인하지 않고 다른 말을 보내면 그 요청은 지나간 것이 된다. 아무 표시 없이 없어지지 않게 한 줄을 남긴다(QA 12-01) */
    var next = S.chat && S.chat.messages[i + 1];
    if (next && next.role === 'user' && next.approve !== m.request.id) { h += '<div class="status is-past"><span>이 요청은 승인하지 않아 브레인에 쓰지 않았습니다.</span></div>'; }
  }
  return h + '</div>';
}
function userHtml(m) {
  if (m.approve) { return '<div class="me"><div class="ok-chip">' + IC.check + '<span>승인</span><span class="t">' + esc(m.approve) + '</span></div></div>'; }
  /* 음성으로 물은 말에는 백엔드가 체인에게 주는 당부가 붙어 온다. 화면에는 질문만 보인다 */
  var voice = /^\[음성 질의\]\s*([^\n]*)/.exec(m.text || '');
  if (voice) { return '<div class="me"><div class="bubble">' + esc(voice[1]) + '</div><span class="bk" style="margin-top: 4px">[ <span class="ko">음성</span> ]</span></div>'; }
  /* 말에 달린 첨부. 이 기기에 그 수집의 기록이 없을 때(다른 기기에서 보낸 말) 여기서 그린다. 기록이 있으면 수집 쪽의 말풍선이 대신한다(transcript) */
  var atts = (m.attach || []).filter(function (a) { return a.file || a.note; }).map(function (a) {
    var name = base(a.file || a.note), ext = name.indexOf('.') > 0 ? name.split('.').pop().toUpperCase().slice(0, 4) : '파일';
    return '<div class="att-card"><span class="att-badge">' + esc(ext) + '</span><span class="att-meta"><span class="att-name clip">' + esc(name) + '</span><span class="t">' + (a.file ? 'PJH file' : 'PJH md') + '</span></span></div>';
  }).join('');
  return '<div class="me">' + (atts ? '<div class="me-atts">' + atts + '</div>' : '') + '<div class="bubble">' + esc(m.text || '') + '</div></div>';
}
/* 수집 한 건. 에이전트가 아니라 코드가 한 일이다 */
var STEP_TAG = { '받기': '수신', '글': '문서', '글자': '추출' };
function intakeHtml(x, k) {
  var h = '<div class="me">';
  if (x.files && x.files.length) {
    h += '<div class="me-atts">' + x.files.map(function (f) { return '<div class="att-card"><span class="att-badge">' + esc(f.ext) + '</span><span class="att-meta"><span class="att-name clip">' + esc(f.name) + '</span><span class="t">' + esc(f.info) + '</span></span></div>'; }).join('') + '</div>';
  }
  if (x.text) { h += '<div class="bubble">' + esc(x.text) + '</div>'; }
  h += '</div><div class="turn">';
  var steps = x.steps || [], done = x.done, live = !done;
  var rows = steps.map(function (s) {
    var cls = 'sr' + (s.state === 'fail' ? ' is-bad' : '') + (live && s.state === 'now' ? ' is-now' : '');
    var path = s.path ? '<button type="button" class="path clip" data-act="open" data-path="' + esc(s.path) + '">' + esc(s.path) + '</button>' : '';
    return '<div class="' + cls + '"><span class="sr-tag">' + esc(STEP_TAG[s.tag] || s.tag || '') + '</span>' + path + '<span class="sr-x clip">' + esc(s.text || '') + '</span><span class="sr-r t">' + esc(s.right || '') + '</span></div>';
  }).join('');
  if (live) {
    h += '<div class="stp-list is-live">' + rows + '</div><div class="status">' + DML + '<span>저장하는 중</span></div>';
  } else {
    var items = done.items || [], ok = items.filter(function (it) { return it.kind !== '실패'; }), bad = items.length - ok.length, key = 'x' + k, open = !!S.opened[key];
    var label = done.ok === false && !items.length ? '저장하지 못했습니다' : ok.length + '건 저장' + (bad ? ', ' + bad + '건 실패' : '');
    h += '<button type="button" class="stp' + (open ? ' is-open' : '') + '" aria-expanded="' + open + '" data-act="toggle" data-key="' + key + '">' + IC.chevR + '<span>' + esc(label) + '</span><span class="stp-m">수집 파이프라인 · 코드</span></button>';
    if (open) { h += '<div class="stp-list' + (S.justOpened === key ? '' : ' is-still') + '">' + rows + '</div>'; }
    if (done.ok === false && done.error) { h += '<div class="err"><span>' + esc(done.error) + '</span></div>'; }
    var notes = ok.filter(function (it) { return it.note; });
    if (notes.length) {
      /* 무엇이 어디로 갔는지를 받은 것에 맞게 적는다. 파일은 원본이 PJH file에, 그 파일을 가리키는 문서가 PJH md에 간다.
         주소와 글, 마크다운 파일은 PJH md로만 간다 */
      var nFile = ok.filter(function (it) { return it.file; }).length, nText = notes.length - ok.filter(function (it) { return it.file && it.note; }).length;
      var where = nFile && nText ? '텍스트와 파일을 가리키는 문서는 PJH md 인박스에, 파일 원본은 PJH file 인박스에 저장했습니다'
        : nFile ? '원본은 PJH file 인박스에, 그 파일을 가리키는 문서는 PJH md 인박스에 저장했습니다'
        : '텍스트는 PJH md 인박스에 저장했습니다';
      /* 다음에 일어날 일. 수집 뒤의 정리가 켜져 있으면(done.auto.queued) 체인이 뒤에서 정리한다는 것을 알리고, 무엇을 했는지는 에이전트 모니터링에서 본다.
         정리가 걸리지 않았으면(설정에서 꺼 둠) 이 문서를 올려 달라고 체인에게 청하는 단추를 남긴다. 검토·승격 화면으로 가는 링크는 그 화면을 켰을 때만 낸다 */
      var queued = !!(done.auto && done.auto.queued);
      var askUp = '<button type="button" class="lk" data-act="promote" data-path="' + esc(notes[0].note) + '">이 문서 승격 요청</button>';
      /* 정리가 걸렸으면 승격 요청 단추는 내지 않는다(정리가 후보를 만든다. 둘이 같은 문서를 따로 올리지 않게) */
      var next = REVIEW_PAGE ? (queued ? '' : askUp) + '<a class="lk" href="#/review">브레인에서 보기</a>' : queued ? '<a class="lk" href="#/monitor">에이전트 모니터링에서 보기</a>' : askUp;
      h += '<div class="turn-meta"><span>' + where + (queued ? '. 체인이 뒤에서 정리합니다' : '') + '</span><span style="margin-left: auto; display: inline-flex; gap: 12px">' + next + '</span></div>';
    }
    /* 같이 적은 말을 체인에게 넘기지 못했으면 까닭을 남긴다 */
    if (x.said && x.said.ok === false && x.said.error) { h += '<div class="err"><span>' + esc(x.said.error) + '</span></div>'; }
  }
  return h + '</div>';
}
/* 지금 도는 차례가 정말 쓰는 차례인지. 자동 모드에서는 백엔드가 물음도 쓰는 차례(chatWrite)로 돌린다.
   승인한 계획을 따라가는 중이거나 쓰는 도구가 실제로 불렸을 때만 쓰는 차례로 보인다(QA 12-01: 물음에 "승격 진행 · 쓰는 중"이 나옴) */
function writing(r) {
  return !!r && r.kind === 'chatWrite' && ((r.steps && r.steps.length > 0) || r.tools.some(function (t) { return t.kind === 'write' || t.kind === 'edit' || t.kind === 'code'; }));
}
function statusText(r) {
  if (r.queued && !r.kind) { return '차례를 기다리는 중 · 앞에 ' + r.queued + '건'; }
  var last = r.tools[r.tools.length - 1];
  if (last && last.state === 'now') {
    if (/make_image/.test(last.tool || '')) { return '그림을 만드는 중'; }      // 15초에서 1분쯤 걸린다
    var verb = last.kind === 'write' ? '쓰는 중' : last.kind === 'edit' ? '고치는 중' : last.kind === 'find' ? '찾는 중' : last.kind === 'code' ? '코드 실행 중' : last.kind === 'shell' ? '명령 실행 중' : '읽는 중';
    return verb + ' · ' + (short(last.path) || last.text || '');
  }
  if (visible(r.text)) { return '응답 작성 중'; }
  return writing(r) ? '쓰는 차례를 진행하는 중' : '생각하는 중';
}
/* 흘러오는 글 끝에는 앱이 읽을 JSON 블록이 붙는다. 그 앞까지만 보인다 */
function visible(text) {
  var m = String(text || '').search(/^\s*(?:\{"read"|```json)/m);
  return (m >= 0 ? text.slice(0, m) : text || '').replace(/\s+$/, '');
}
/* 흐르는 차례는 세 조각이다: 도구 줄, 흘러오는 글, 상태 줄 */
/* 체인이 만든 그림 가운데 이 화면이 이미 다 받은 것. 다시 그릴 때 자리 표시 상자를 거치지 않게 한다 */
var imgSeen = {};
function liveParts(r) {
  var txt = visible(r.text);
  /* 그림을 만드는 동안(15초에서 1분) 그림이 놓일 자리에 자리 표시 상자를 둔다(사용자 12-01: "그림 만들때 스켈레톤 효과를 넣어봐").
     기본 크기가 1024x1024라 정사각형이다. 끝나면 같은 자리에 그림이 나타난다(agentHtml). 만들지 못했으면 상자를 치우고 까닭을 적는다 */
  var making = r.tools.filter(function (t) { return /make_image/.test(t.tool || ''); });
  var boxes = making.filter(function (t) { return t.ok !== false; }).map(function () {
    return '<figure class="gimg"><div class="gimg-b" role="img" aria-label="그림을 만드는 중"></div><figcaption aria-hidden="true"><span class="sk-l" style="width: 36%"></span><span class="sk-l" style="width: 70%"></span></figcaption></figure>';
  }).join('');
  var failed = making.filter(function (t) { return t.ok === false; }).map(function (t) {
    return '<div class="err"><span>' + esc('그림을 만들지 못했습니다' + (t.error ? ': ' + t.error : '')) + '</span></div>';
  }).join('');
  return {
    tools: r.tools.length ? '<div class="stp-list is-live">' + r.tools.map(function (t) { return rowHtml(t, true); }).join('') + '</div>' : '',
    text: txt ? '<div class="answer">' + MD.render(txt, { link: mdLink, headingShift: 1 }) + '</div>' : '',
    img: (boxes ? '<div class="gimgs">' + boxes + '</div>' : '') + failed,
    status: r.error ? '<div class="err"><span>' + esc(r.error) + '</span></div>' : '<div class="status">' + DML + '<span>' + esc(statusText(r)) + '</span></div>'
  };
}
function liveHtml() {
  var r = S.run;
  if (!r || r.chatId !== S.chatId || r.intake) { return ''; }
  var p = liveParts(r);
  return '<div class="turn is-live" id="live"><div class="live-p" id="live-tools">' + p.tools + '</div><div class="live-p" id="live-text">' + p.text + '</div><div class="live-p" id="live-img">' + p.img + '</div><div class="live-p" id="live-status">' + p.status + '</div></div>';
}
/* 내용이 바뀐 곳만 갈아 끼운다. 통째로 다시 그리면 점과 줄의 움직임이 그때마다 처음부터 다시 시작해서 멈춘 것처럼 보인다 */
function setHtml(node, html) {
  if (!node || node._h === html) { return false; }
  node.innerHTML = html;
  node._h = html;
  return true;
}
function updateLive() {
  var r = S.run, node = document.getElementById('live');
  if (!node) { el.msgs.insertAdjacentHTML('beforeend', liveHtml()); return; }
  var p = liveParts(r);
  setHtml(document.getElementById('live-tools'), p.tools);
  setHtml(document.getElementById('live-text'), p.text);
  setHtml(document.getElementById('live-img'), p.img);
  setHtml(document.getElementById('live-status'), p.status);
}
/* 체인이 만든 그림이 다 받아지면 자리 표시 상자에서 그림으로 바뀐다(app.css의 .gimg-b.is-in). load는 위로 올라오지 않아서 잡는 쪽에서 듣는다.
   받지 못한 그림은 빛을 멈추고 대신 적은 글(alt)이 보이게 둔다 */
function imgIn(t, ok) {
  var box = t && t.tagName === 'IMG' ? t.parentNode : null;
  if (!box || !box.classList || !box.classList.contains('gimg-b')) { return; }
  box.classList.add('is-in');
  if (ok) { imgSeen[box.getAttribute('data-path') || ''] = true; }
}
document.addEventListener('load', function (ev) { imgIn(ev.target, true); }, true);
document.addEventListener('error', function (ev) { imgIn(ev.target, false); }, true);
/* 흐르는 시간은 data-clock(시작한 때)이 붙은 자리에 1초마다 적는다. 그 줄을 다시 그리지 않는다 */
function tickClocks() {
  $$('[data-clock]').forEach(function (n) { n.textContent = clock(Date.now() - Number(n.getAttribute('data-clock'))); });
}
function transcript() {
  var list = [], own = {};
  (S.local[S.chatId] || []).forEach(function (x, k) {
    list.push({ at: x.at, x: x, k: k });
    /* 같이 적은 말을 체인에게 넘긴 수집. 그 말은 수집 쪽의 말풍선에 이미 있다 */
    if (x.said && x.done) { (x.done.items || []).forEach(function (it) { if (it.note) { own[it.note] = 1; } if (it.file) { own[it.file] = 1; } }); }
  });
  ((S.chat && S.chat.messages) || []).forEach(function (m, i) {
    /* 본인의 말풍선은 한 번만 그린다: 이 기기의 수집 기록이 가진 첨부를 단 말은 건너뛴다 */
    var twice = m.role === 'user' && (m.attach || []).some(function (a) { return own[a.note] || own[a.file]; });
    list.push({ at: m.at || 0, m: m, i: i, skip: twice });
  });
  list.sort(function (a, b) { return a.at - b.at; });
  return list;
}
function nearEnd() { var s = el.scroll; return s.scrollHeight - s.scrollTop - s.clientHeight < 120; }
function toEnd() { el.scroll.scrollTop = el.scroll.scrollHeight; }
function renderChat() {
  var keep = S.stick || nearEnd();
  if (!S.chat) { el.msgs.innerHTML = '<p class="wait">대화를 불러오는 중입니다.</p>'; return; }
  var h = transcript().map(function (it) { return it.x ? intakeHtml(it.x, it.k) : it.m.role === 'user' ? (it.skip ? '' : userHtml(it.m)) : agentHtml(it.m, it.i); }).join('');
  if (!h && !S.run) { h = '<p class="wait">아직 주고받은 말이 없습니다. 아래 입력 칸에서 질문하거나 저장하세요.</p>'; }
  el.msgs.innerHTML = h + liveHtml();
  /* 입력 칸 위의 띠(승인 요청 등)를 먼저 그린 뒤에 맨 아래로 내린다. 띠가 생기면 대화가 보이는 자리가 줄어서,
     먼저 내리면 체인의 마지막 말이 띠 아래로 숨는다(QA 12-01) */
  renderDock();
  if (keep) { toEnd(); S.stick = false; }
  renderBar();
  renderPane();
  renderComposer();
}
var liveTimer = 0;
function scheduleLive() {
  if (liveTimer) { return; }
  liveTimer = setTimeout(function () {
    liveTimer = 0;
    if (S.view !== 'chat' || !S.run || S.run.chatId !== S.chatId) { return; }
    var keep = nearEnd();
    if (S.run.intake) { renderChat(); return; }
    updateLive();
    renderDock();
    if (keep) { toEnd(); }
    renderBar();
    /* 작업 칸의 "실행"에 보이는 지금 하는 일과 도구 수(QA 12-01: 도는 동안 "도구 0건"에서 바뀌지 않음) */
    var now = document.getElementById('run-now'), n = document.getElementById('run-n');
    if (now) { now.textContent = statusText(S.run); }
    if (n) { n.textContent = S.run.tools.length + '건'; }
  }, 70);
}

// ── 머리 줄, 입력 칸 위, 에이전트 상태 ─────────────────────────────────
function diffOf(chat) {
  var c = 0, e = 0, check = true, any = false;
  ((chat && chat.messages) || []).forEach(function (m) {
    if (m.role !== 'agent' || !m.write || m.write.reverted || (m.runId && S.undone && S.undone[m.runId])) { return; }
    c += (m.write.created || []).length;
    e += (m.write.edited || []).length;
    if (m.write.check && m.write.check.ok === false) { check = false; }
    any = true;
  });
  return { c: c, e: e, check: check, any: any && (c || e) };
}
function renderBar() {
  if (S.view !== 'chat') { return; }
  el['bar-t'].textContent = titleOf(S.chat && S.chat.title);
  var r = S.run && S.run.chatId === S.chatId ? S.run : null, chip = '';
  if (r) {
    var what = r.intake ? '저장 중' : r.queued && !r.kind ? '차례 대기' : writing(r) ? '쓰는 중' : '읽는 중';
    chip = '<span class="sstat is-run">' + DML + '<span>' + what + ' <span data-clock="' + r.startedAt + '"></span></span></span>';
  } else if (S.chat && S.chat.pending) {
    chip = '<span class="sstat is-ask"><span>승인 대기</span></span>';
  }
  if (setHtml(el['bar-r'], chip + '<button type="button" class="btn-ic hide-narrow' + (S.pane.open ? ' is-on' : '') + '" aria-pressed="' + S.pane.open + '" aria-label="작업 칸" title="작업 칸" data-act="pane">' + IC.pane + '</button>')) { tickClocks(); }
}
function advance(r, e) {
  /* 계획의 단계 가운데 지금 어디쯤인지 어림한다. 코드 도구는 이름으로, 쓰기는 "쓰기"가 든 단계로 맞춘다 */
  if (!r.steps || !r.steps.length) { return; }
  var name = String(e.tool || '').replace(/^mcp__chain__/, ''), from = r.stepAt || 0;
  for (var k = from; k < r.steps.length; k++) {
    var s = r.steps[k];
    if ((e.kind === 'code' && name && s.indexOf(name) >= 0) || ((e.kind === 'write' || e.kind === 'edit') && /쓰기|쓴다|고치/.test(s))) { if (k > from) { r.stepAt = k; } return; }
  }
}
function tasksHtml(r) {
  var steps = r.steps || [], at = r.stepAt || 0, open = !S.opened.tasksShut;
  var now = steps.length ? steps[at] : statusText(r);
  var h = '<div class="tasks"><button type="button" class="tasks-h" aria-expanded="' + open + '" data-act="toggle" data-key="tasksShut">' + DML + '<b>쓰기 진행</b>' +
    (steps.length ? '<span class="t">' + (at + 1) + ' / ' + steps.length + '</span>' : '<span class="t">도구 ' + r.tools.length + '건</span>') +
    '<span class="tasks-now clip">' + esc(now) + '</span><span class="t" data-clock="' + r.startedAt + '" style="margin-left: auto"></span>' +
    (steps.length ? '<svg class="ic ic-xs' + (open ? ' is-up' : '') + '" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9.5 6 6 6-6"></path></svg>' : '') + '</button>';
  if (steps.length && open) {
    h += '<div class="tasks-l">' + steps.map(function (s, i) { return '<div class="tk' + (i < at ? ' is-done' : i === at ? ' is-now' : '') + '"><span class="tk-m" aria-hidden="true"></span><span>' + esc(s) + '</span></div>'; }).join('') + '</div>';
  }
  return h + '</div>';
}
function askHtml(q) {
  var open = !!S.opened.req, docs = q.docs || [], writes = q.writes || [], steps = q.steps || [];
  var h = '<div class="ask" role="group" aria-label="승인 요청"><div class="ask-h"><span class="bk bk-heat">[ <span class="ko">승인 요청</span> ]</span><span class="ask-s">브레인에 쓰기 전 확인</span><span class="t" style="margin-left: auto">' + esc(q.id) + '</span></div>' +
    '<p class="ask-t">' + esc(q.summary || '') + '</p><div class="ask-f">' + (docs.length ? '<span class="fact"><b>' + docs.length + '</b>대상 문서</span>' : '') + '<span class="fact"><b>' + writes.length + '</b>쓸 파일</span><span class="fact"><b>' + steps.length + '</b>단계</span>' +
    '<button type="button" class="lk" aria-expanded="' + open + '" data-act="toggle" data-key="req" style="margin-left: auto">' + (open ? '계획 접기' : '쓸 파일과 단계 보기') + '</button></div>';
  if (open) {
    h += '<div class="ask-plan"><div>' + docs.map(function (p) { return '<div class="pl"><span class="pl-m">▸</span><button type="button" class="path" data-act="open" data-path="' + esc(p) + '">' + esc(p) + '</button></div>'; }).join('') +
      writes.map(function (p) { return '<div class="pl"><span class="pl-m plus">+</span><span class="path">' + esc(p) + '</span></div>'; }).join('') + '</div><div>' +
      steps.map(function (s, i) { return '<div class="pl"><span class="pl-m">' + (i + 1) + '</span><span>' + esc(s) + '</span></div>'; }).join('') + '</div></div>';
  }
  return h + '<div class="ask-a"><span class="ask-n">승인한 차례에만 쓰기 도구가 주어집니다. 계획을 고치려면 아래 입력 칸에 적으세요.</span><button type="button" class="btn-s" data-act="focus">수정 요청</button>' +
    '<button type="button" class="btn-s btn-s-heat" data-act="approve" data-id="' + esc(q.id) + '">승인<span class="kbd2">⌘⏎</span></button></div></div>';
}
var dockKind = '';
function renderDock() {
  if (S.view !== 'chat') { return; }
  var r = S.run && S.run.chatId === S.chatId ? S.run : null, h = '';
  if (S.st && S.st.agent && !S.st.agent.loggedIn) { h += '<div class="banner"><span>' + esc(S.st.agent.hint || '체인을 실행하려면 로그인이 필요합니다') + '</span></div>'; }
  var kind = '';
  if (r && writing(r)) { h += tasksHtml(r); kind = 'tasks'; }
  else if (!r && S.chat && S.chat.pending) { h += askHtml(S.chat.pending); kind = 'ask'; }
  else if (!r) {
    var d = diffOf(S.chat);
    if (d.any) {
      /* "탐색에서 열기"는 이 대화에서 가장 나중에 쓴 문서를 연다. 새로 쓴 위키 쪽이 있으면 그것을, 없으면 새 문서나 고친 문서를(QA 12-01: 마지막에 보던 문서가 열림) */
      var li = lastAgent(function (m) { return m.write && !m.write.reverted && !(m.runId && S.undone && S.undone[m.runId]) && ((m.write.created || []).length || (m.write.edited || []).length); });
      var lw = li >= 0 ? S.chat.messages[li].write : null, made = lw ? (lw.created || []) : [];
      var wrote = lw ? made.filter(function (p) { return /\/wiki\/.+\.md$/.test(p) && !/INDEX\.md$/.test(p); })[0] || made[0] || (lw.edited || [])[0] : '';
      h += '<div class="ctx">' + IC.db + '<span>PJH 브레인</span>' + IC.left + '<span>이 대화</span><span class="diff"><b class="plus">+' + d.c + '</b><b class="til">~' + d.e + '</b></span><span class="t">' + (d.check ? '점검 통과' : '점검 문제 있음') + '</span>' +
        '<span style="margin-left: auto; display: inline-flex; align-items: center; gap: 4px">' +
        (wrote ? '<button type="button" class="btn-s btn-s-plain" data-act="open" data-path="' + esc(wrote) + '">탐색에서 열기</button>' : '<a class="btn-s btn-s-plain" href="#/explore">탐색에서 열기</a>') +
        '<button type="button" class="btn-s" data-act="tab" data-tab="chg">변경 내용</button></span></div>';
      kind = 'ctx';
    }
  }
  /* 같은 띠를 다시 그릴 때는 떠오르는 움직임을 되풀이하지 않는다 */
  kind += ':' + S.chatId;
  el['dock-top'].classList.toggle('is-still', kind === dockKind);
  dockKind = kind;
  if (setHtml(el['dock-top'], h)) { tickClocks(); }
  /* 입력 칸 모서리의 에이전트 상태 */
  var state = 'idle', text = '대기 중';
  if (r) { state = 'run'; text = r.intake ? '저장 중' : statusText(r).split(' · ')[0]; }
  else if (S.chat && S.chat.pending) { state = 'ask'; text = '승인 대기'; }
  else if (S.run) { state = 'run'; text = '다른 대화에서 작업 중'; }
  el.agent.className = 'agent only-chat is-' + state;
  el['agent-dots'].setAttribute('class', state === 'run' ? 'dml' : 'dml is-rest');
  el['agent-t'].textContent = text;
  petState();
}

// ── 오른쪽 작업 칸 ─────────────────────────────────────────────────────
function lastAgent(test) {
  var list = (S.chat && S.chat.messages) || [];
  for (var i = list.length - 1; i >= 0; i--) { if (list[i].role === 'agent' && test(list[i])) { return i; } }
  return -1;
}
function nodeHtml(s, cls, badge) {
  var bad = s.exists === false, can = s.exists && s.store;
  return '<div class="' + cls + (bad ? ' is-bad' : '') + (can ? ' cn-go' : '') + '"' + (can ? ' role="button" tabindex="0" data-act="open" data-path="' + esc(s.path) + '"' : '') + '>' +
    '<span class="cn-h"><span class="bk' + (cls.indexOf('is-start') >= 0 ? ' bk-heat' : '') + '">[ <span class="ko">' + esc(s.kindName || s.kind || '') + '</span> ]</span><span class="cn-b">' + esc(bad ? '끊김' + (s.broken ? ' · ' + s.broken : '') : badge || s.note || '') + '</span></span>' +
    '<span class="cn-t">' + esc(s.title || '') + '</span><span class="path">' + esc(short(s.path)) + '</span></div>';
}
function chainHtml(ch, badge) {
  if (!ch || !ch.start) { return '<p class="pane-empty">이 출처의 근거 사슬을 만들지 못했습니다.</p>'; }
  var rows = [nodeHtml(ch.start, 'cn is-start', badge)], bs = ch.branches || [];
  if (!bs.length && ch.note) { rows.push('<div class="cn is-end is-last"><span class="cn-h"><span class="bk">' + esc(ch.note) + '</span></span></div>'); }
  bs.forEach(function (b, bi) {
    var tag = [b.label, (b.cited || []).join(', ')].filter(Boolean).join(' ');
    if (tag) { rows.push('<div class="cn is-branch"><span class="cn-h"><span class="cn-l">' + esc(tag) + '</span></span></div>'); }
    (b.steps || []).forEach(function (s, si) {
      rows.push(nodeHtml(s, 'cn' + (si > 0 ? ' is-d2' : '')));
      (s.also || []).forEach(function (a) { rows.push('<div class="cn is-d2 is-also"><span class="cn-h"><span class="bk">[ <span class="ko">' + esc(a.kindName || '') + '</span> ]</span></span><span class="path">' + esc(a.path || a.title || '') + '</span></div>'); });
    });
    rows.push('<div class="cn is-d2 is-end' + (bi === bs.length - 1 ? ' is-last' : '') + '"><span class="cn-h"><span class="bk">' + esc(b.endName || '') + '</span></span></div>');
  });
  return '<div class="chain">' + rows.join('') + '</div>';
}
function srcPane() {
  var i = S.pane.turn >= 0 ? S.pane.turn : lastAgent(function (m) { return m.sources && m.sources.length; });
  var m = i >= 0 ? S.chat.messages[i] : null, list = (m && m.sources) || [];
  if (!list.length) { return '<p class="pane-empty">이 대화의 응답에 아직 출처가 없습니다. 브레인에 질문하면 응답이 근거로 댄 문서와 그 원본까지의 사슬이 여기에 나옵니다.</p>'; }
  var cur = list.filter(function (s) { return s.n === S.pane.src; })[0] || list[0];
  /* 웹 출처를 체인이 어떻게 봤는지(from, 3차): page는 열어 읽은 페이지, search는 검색 결과에서만 본 것, unseen은 이 차례에 찾거나 연 적이 없는 주소.
     page가 아니면 백엔드가 준 문장(note)을 그대로 보인다. 고르는 단추에서는 흐린 꼬리표로 가르고 그 문장을 풍선 도움말로 둔다 */
  function unread(s) { return (s.web || s.kind === '웹') && (s.from ? s.from !== 'page' && s.from !== 'browser' : s.opened === false); }      // browser: 웹 검색으로 못 연 쪽을 체인의 브라우저로 다시 읽음
  var h = '<div class="srcpick">' + list.map(function (s) {
    var name = s.web ? s.title || s.domain || s.url : s.title || base(s.ref);
    return '<button type="button" class="sp' + (s === cur ? ' is-on' : '') + (unread(s) ? ' is-unread' : '') + '" aria-pressed="' + (s === cur) + '" data-act="src" data-turn="' + i + '" data-n="' + s.n + '"' + (unread(s) && s.note ? ' title="' + esc(s.note) + '"' : '') + '><span class="cite">' + s.n + '</span>' + (s.web ? '<span class="bk">[ <span class="ko">웹</span> ]</span>' : '') + '<span class="clip">' + esc(name) + '</span></button>';
  }).join('') + '</div>';
  /* 웹에서 온 출처(3차). 브레인 밖의 글이라 근거 사슬이 없다. 주소를 그대로 보이고 누르면 새 탭으로 연다(사용자는 바깥 주소가 화면에 보이기를 바란다) */
  if (cur.web || cur.kind === '웹') {
    var url = cur.url || cur.ref || '', read = !unread(cur);
    h += '<div class="chain"><div class="cn is-start' + (read ? '' : ' is-unread') + '"><span class="cn-h"><span class="bk bk-heat">[ <span class="ko">웹</span> ]</span><span class="cn-b">' + esc(cur.domain || '') + (cur.from === 'browser' ? ' · 브라우저로 읽음' : read && (cur.from === 'page' || cur.opened) ? ' · 열어 읽음' : '') + '</span></span>' +
      '<span class="cn-t">' + esc(cur.title || cur.domain || url) + '</span><a class="path lk" href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">' + esc(url) + '</a>' +
      (!read && cur.note ? '<span class="cn-note">' + esc(cur.note) + '</span>' : '') + '</div>' +
      '<div class="cn is-end is-last"><span class="cn-h"><span class="bk">브레인 밖의 글이다. 브레인에는 남지 않았다</span></span></div></div>';
    return h + '<p class="pane-note">체인이 인터넷에서 찾아 답에 쓴 글입니다. 남기려면 "이 글 저장해 줘"라고 하면 PJH md 인박스에 저장합니다.</p>';
  }
  /* 개인 기록 방(30_private)의 글. 화면에서는 열지 않는다. 대화에서 물으면 체인이 읽어 답한다 */
  if (cur.locked) {
    return h + '<div class="chain"><div class="cn is-start"><span class="cn-h"><span class="bk bk-heat">[ <span class="ko">내 기록</span> ]</span><span class="cn-b">잠김</span></span><span class="cn-t">' + esc(cur.title || '개인 기록') + '</span></div></div>' +
      '<p class="pane-note">개인 기록 방의 글은 화면에서 열지 않습니다. 대화에서 물으면 체인이 읽어 답합니다.</p>';
  }
  if (cur.exists === false) { h += '<p class="pane-empty">체인이 적은 경로를 브레인에서 찾지 못했습니다: ' + esc(cur.ref) + '</p>'; }
  else { h += chainHtml(cur.chain, [cur.status === 'draft' ? '미검증' : cur.status === 'reviewed' ? '검증됨' : '', cur.chars ? num(cur.chars) + '자' : ''].filter(Boolean).join(' · ')); }
  return h + '<p class="pane-note">파일에 적힌 출처를 코드가 따라간 결과입니다. 체인이 만들지 않으며, 끊긴 곳은 끊겼다고 표시합니다.</p>';
}
function chgPane() {
  var i = lastAgent(function (m) { return m.write && ((m.write.created || []).length || (m.write.edited || []).length); });
  if (i < 0) {
    var r = S.run && S.run.chatId === S.chatId && S.run.kind === 'chatWrite';
    return '<p class="pane-empty">' + (r ? '쓰는 중입니다. 끝나면 바뀐 파일을 코드가 앞뒤로 견주어 여기에 적습니다.' : '이 대화에서 브레인에 쓴 것이 아직 없습니다. 확인 모드에서는 승인한 차례에만 씁니다.') + '</p>';
  }
  var m = S.chat.messages[i], w = m.write, rev = w.reverted, h = '';
  var chk = rev ? rev.check : w.check;
  if (chk) {
    h += '<div class="chk' + (chk.ok ? '' : ' is-off') + '">' + IC.check + '<span>' + esc((rev ? '되돌린 뒤의 점검: ' : '') + (chk.ok ? '기계 점검 통과' : '문제 ' + ((chk.problems || []).length) + '건') + (chk.summary ? ' · ' + chk.summary : '')) + '</span></div>';
    if (!chk.ok && chk.problems && chk.problems.length) { h += '<div class="todo">' + chk.problems.map(function (p) { return '<p>' + esc(p) + '</p>'; }).join('') + '</div>'; }
  }
  function files(title, list, mark, cls, tagOf) {
    if (!list || !list.length) { return ''; }
    return '<div><h3 class="m-h">' + title + ' ' + list.length + '</h3><div class="chg">' + list.map(function (p) {
      return '<div class="chg-r"><span class="pl-m ' + cls + '">' + mark + '</span><button type="button" class="path" data-act="open" data-path="PJHbrain/' + esc(p) + '">' + esc(p) + '</button><span class="bk" style="margin-left: auto">' + esc(tagOf(p)) + '</span></div>';
    }).join('') + '</div></div>';
  }
  var restored = (rev && rev.restored) || [], removed = (rev && rev.removed) || [];
  h += files('새 문서', w.created, '+', 'plus', function (p) { return removed.indexOf(p) >= 0 ? '[ 치움 ]' : /\/wiki\/.+\.md$/.test(p) && !/INDEX\.md$/.test(p) ? '[ draft ]' : ''; });
  h += files('고친 문서', w.edited, '~', 'til', function (p) { return restored.indexOf(p) >= 0 ? '[ 복원 ]' : ''; });
  /* 본인의 말을 받아 적은 글(직접 저장). 코드가 대화에서 찾은 문장만 인용으로 적는다 */
  if (w.mine && w.mine.length) {
    h += '<div><h3 class="m-h">받아 적은 말 ' + w.mine.length + '</h3><div class="chg">' + w.mine.map(function (x) {
      var bits = ['본인의 말 ' + (x.quotes || 0) + '문장'];
      if ((x.unverified || []).length) { bits.push('대화에서 찾지 못한 문장 ' + x.unverified.length); }
      if (x.secret) { bits.push('비밀값으로 보여 뺀 곳 ' + x.secret); }
      return '<div class="chg-r"><button type="button" class="path" data-act="open" data-path="PJHbrain/' + esc(x.path) + '">' + esc(x.path) + '</button><span class="t" style="margin-left: auto; text-align: right">' + esc(bits.join(' · ')) + '</span></div>';
    }).join('') + '</div></div>';
  }
  (w.made || []).forEach(function (md) {
    var rows = [];
    if (md.from) { rows.push(nodeHtml({ kindName: 'PJH md', title: base(md.from), path: md.from, exists: true, store: 'PJHmd' }, 'cn is-start', '승격한 문서')); }
    if (md.raw) { rows.push(nodeHtml({ kindName: '원본', title: base(md.raw), path: md.raw, exists: true, store: 'PJHbrain' }, rows.length ? 'cn' : 'cn is-start')); }
    (md.wiki || []).forEach(function (wk, k) {
      rows.push(nodeHtml({ kindName: '위키', title: base(wk.path), path: wk.path, exists: true, store: 'PJHbrain' }, 'cn' + (k === md.wiki.length - 1 ? ' is-last' : ''), wk.action === 'created' ? '새로 씀' : wk.action === 'edited' ? '고침' : '출처로 인용'));
    });
    if (rows.length) { h += '<div><h3 class="m-h">만들어진 경로</h3><div class="chain">' + rows.join('') + '</div></div>'; }
  });
  var rep = m.report;
  if (rep && rep.check && rep.check.length) { h += '<div><h3 class="m-h">확인할 점 ' + rep.check.length + '</h3><div class="todo">' + rep.check.map(function (t) { return '<p>' + esc(t) + '</p>'; }).join('') + '</div></div>'; }
  if (rep && rep.left && rep.left.length) { h += '<div><h3 class="m-h">정리하지 않고 둔 부분</h3><div class="todo">' + rep.left.map(function (t) { return '<p>' + esc(t) + '</p>'; }).join('') + '</div></div>'; }
  var asking = S.confirm === m.runId;
  h += '<div class="pane-act">' + (rev || !m.runId ? '' : '<button type="button" class="btn-s' + (asking ? ' btn-s-heat' : '') + '" data-act="revert" data-run="' + esc(m.runId) + '">' + (asking ? '되돌리기 확인' : '되돌리기') + '</button>') +
    '<span class="pane-note" style="margin: 0">' + (rev ? '고친 문서 ' + restored.length + '건을 실행 전 사본으로 되돌렸습니다. 새 문서 ' + ((rev.createdLeft || []).length) + '건은 지우지 않았습니다.' : '고친 문서만 실행 전으로 되돌립니다. 새 문서는 지우지 않고 목록으로 남깁니다.') + '</span></div>';
  return h;
}
function runPane() {
  var r = S.run && S.run.chatId === S.chatId && !S.run.intake ? S.run : null;
  var i = lastAgent(function () { return true; }), m = i >= 0 ? S.chat.messages[i] : null;
  var agents = ((S.chat && S.chat.messages) || []).filter(function (x) { return x.role === 'agent'; });
  var rows = [['모드', mode() === 'auto' ? '자동' : '확인', 't2']];
  if (r) { rows.push(['지금', statusText(r), 't2', 'run-now'], ['실행 id', r.runId || '', 'path'], ['도구', r.tools.length + '건', 't2', 'run-n']); }      // 넷째 칸은 도는 동안 글만 갈아 끼울 자리의 id(scheduleLive)
  else if (m) {
    rows.push(['모델', modelName(m.model || m.modelAsked || ''), 't2'], ['추론 강도', m.effort ? effortName(m.effort) : '', 't2'], ['차례', agents.length + ' (쓰기 ' + agents.filter(function (x) { return x.wrote; }).length + ')', 't2']);
    rows.push(['읽은 글자 수', num(agents.reduce(function (n, x) { return n + (x.readChars || 0); }, 0)) + '자', 't2'], ['마지막 실행', m.durationMs ? secs(m.durationMs) : '', 't2'], ['실행 id', m.runId || '', 'path']);
  }
  if (S.chat && S.chat.pending) { rows.push(['승인', '대기 중 · ' + S.chat.pending.id, 'path']); }
  return '<div class="chg">' + rows.filter(function (x) { return x[1]; }).map(function (x) { return '<div class="chg-r"><span class="kv-k">' + esc(x[0]) + '</span><span class="' + x[2] + '"' + (x[3] ? ' id="' + x[3] + '"' : '') + ' style="margin-left: auto; text-align: right">' + esc(x[1]) + '</span></div>'; }).join('') + '</div>' +
    '<p class="pane-note">차례마다 실행 기록이 남습니다. 에이전트 모니터링에서 전체 기록과 되돌리기를 볼 수 있습니다.</p><a class="btn-s" href="#/monitor" style="align-self: flex-start">에이전트 모니터링 열기</a>';
}
function renderPane() {
  if (S.view !== 'chat') { return; }
  el.pane.hidden = !S.pane.open;
  if (!S.pane.open || !S.chat) { el.pane.innerHTML = ''; return; }
  var d = diffOf(S.chat);
  var tab = S.pane.tab || (S.run && S.run.chatId === S.chatId && writing(S.run) ? 'run' : lastAgent(function (m) { return m.write && m.write.changed; }) === lastAgent(function () { return true; }) && d.any ? 'chg' : 'src');
  /* 체인이 이 대화에서 브라우저를 썼으면 "브라우저" 탭(체인의 실시간 화면. 상자는 assistant.js의 것)을 더한다(방향 세션 03:10) */
  var cb = window.PJH.chainBrowser, web = !!(cb && cb.usedIn(S.chat, S.run && S.run.chatId === S.chatId ? S.run : null));
  if (tab === 'web' && !web) { tab = 'src'; }
  function seg(id, name, n) { return '<button type="button" class="' + (tab === id ? 'is-on' : '') + '" aria-pressed="' + (tab === id) + '" data-act="tab" data-tab="' + id + '">' + name + (n ? '<span class="seg-n">' + n + '</span>' : '') + '</button>'; }
  el.pane.innerHTML = '<div class="panel-in"><div class="panel-h"><div class="seg" role="group" aria-label="작업 칸 보기">' + seg('src', '근거 사슬') + seg('chg', '변경 내용', d.any ? d.c + d.e : 0) + seg('run', '실행') + seg('card', '카드', chatCards().filter(function (x) { return x.ok; }).length) + (web ? seg('web', '브라우저') : '') + '</div>' +
    '<button type="button" class="btn-ic" aria-label="작업 칸 닫기" data-act="pane" style="margin-left: auto">' + IC.x + '</button></div><div class="pane">' + (tab === 'web' ? '<div class="pane-web" id="pane-web"></div>' : tab === 'chg' ? chgPane() : tab === 'run' ? runPane() : tab === 'card' ? cardPane() : srcPane()) + '</div></div>';
  if (tab === 'web') { cb.mountIn(document.getElementById('pane-web')); }
}

// ── 대화 열기, 말 보내기, 수집 ─────────────────────────────────────────
async function openChat(id) {
  var same = S.chatId === id && S.chat;
  if (!same) {
    S.chatId = id; S.chat = null; S.pane.turn = -1; S.pane.tab = ''; S.pane.src = 1; S.stick = true; S.confirm = '';
    if (pet && !S.run) { pet.set('idle'); }
    /* 여는 대화가 든 폴더가 닫혀 있으면 연다 */
    var entry = ((S.st && S.st.chats) || []).filter(function (x) { return x.id === id; })[0];
    if (SIDE_FOLDERS && entry && !foldOpen(kindOf(entry))) { S.fold[kindOf(entry)] = true; saveFold(); }
  }
  setView('chat');
  renderChat();
  if (S.run && S.run.chatId === id) { return; }            // 흐르는 중이면 끝난 뒤에 다시 읽는다
  try { S.chat = await api.get('/api/chats/' + enc(id)); }
  catch (err) { toast('대화를 열지 못했습니다: ' + err.message); location.hash = '#/'; return; }
  if (S.chatId !== id) { return; }
  S.stick = S.stick || !same;
  renderChat();
  if (!same) { loadCards(); }      // 이 대화에서 만든 지식 카드(작업 칸의 "카드")
  loadSuggest(id);      // 다음 말 추천. 마지막 말이 그대로면 받아 둔 것을 쓴다
}
async function afterRun(chatId) {
  await Promise.all([loadState(), loadStats()]);
  loadBrief();
  if (S.chatId === chatId && S.view === 'chat') {
    try { S.chat = await api.get('/api/chats/' + enc(chatId)); } catch (err) { /* 앞의 것을 그대로 둔다 */ }
    S.pane.turn = -1;
    S.pane.tab = '';
    S.stick = true;
    renderChat();
    loadSuggest(chatId);      // 체인의 답이 끝났다. 다음 말 추천을 받는다
  }
}
/* 대화에 말을 보낸다. body: { text, mode, approve, model, effort, attach }
   보내지 못했으면(흘러나오기 전에 걸린 것, 끊긴 것) { ok: false, error }를 돌려준다 */
async function say(chatId, body, steps) {
  if (S.run) { toast('체인이 일하는 중입니다. 끝난 뒤에 보내 주세요.'); return { ok: false, error: '체인이 일하는 중이었습니다' }; }
  var sent = { ok: true, error: '' };
  if (body.web === undefined) { body.web = webOn(); }      // 인터넷에서도 찾을지(입력 칸의 "웹" 단추)
  var run = S.run = { chatId: chatId, kind: '', tools: [], byId: {}, text: '', queued: 0, startedAt: Date.now(), runId: '', steps: steps || null, stepAt: 0, error: '' };
  if (pet) { pet.set(body.approve ? 'writing' : 'searching'); }
  if (mini) { mini.set(body.approve ? 'writing' : 'searching'); }
  if (S.chatId === chatId && S.chat) {
    S.chat.messages.push({ role: 'user', at: Date.now(), text: body.text || '', mode: body.mode, approve: body.approve || null, attach: body.attach || undefined });
    if (body.approve || S.chat.pending) { S.chat.pending = null; }
    S.stick = true;
    renderChat();
  }
  renderSide();
  try {
    await api.stream('/api/chats/' + enc(chatId) + '/messages', jsonPost(body), function (e) {
      if (e.type === 'queued') { run.queued = e.waiting || 1; }
      else if (e.type === 'start') {
        /* 첫 답이 비었거나 도구가 없다고 답하면 백엔드가 한 번 더 돌린다(done.retried). 그때 start가 또 온다. 앞에 그린 줄을 비워 두 번 그려지지 않게 한다 */
        if (run.runId) { run.tools = []; run.byId = {}; run.text = ''; }
        run.kind = e.kind; run.runId = e.runId || ''; run.startedAt = Date.now(); run.queued = 0; if (S.view === 'chat' && S.chatId === chatId) { renderPane(); renderComposer(); } }
      else if (e.type === 'turn') { run.text = ''; }
      else if (e.type === 'tool') { var row = { id: e.id, kind: e.kind, tag: e.tag, tool: e.tool, path: e.path || '', text: e.text || '', url: e.url || '', chars: e.chars || 0, state: 'now', ok: null }; run.tools.push(row); run.byId[e.id] = row; advance(run, e); }
      /* 체인이 브라우저를 쓰기 시작하면 작업 칸의 "브라우저" 탭으로(넓은 화면에서는 작업 칸을 연다) */
      if (e.type === 'tool' && window.PJH.chainBrowser && window.PJH.chainBrowser.ok() && window.PJH.chainBrowser.isTool(e) && S.pane.tab !== 'web') { S.pane.tab = 'web'; if (window.matchMedia('(min-width: 820px)').matches) { S.pane.open = true; } if (S.view === 'chat' && S.chatId === chatId) { renderPane(); renderBar(); } }
      else if (e.type === 'tool_done') { var t = run.byId[e.id]; if (t) { t.state = 'done'; t.ok = e.ok; t.chars = e.chars || t.chars; t.ms = e.ms; t.error = e.error || ''; } }
      else if (e.type === 'delta') { run.text += e.text || ''; }
      else if (e.type === 'done') { run.done = e; if (e.ok === false) { run.error = e.error || '끝내지 못했습니다'; } }
      petFeed(e);
      scheduleLive();
    });
  } catch (err) {
    toast(err.message);
    if (pet) { pet.set('error'); }
    sent = { ok: false, error: err.message };
  }
  S.run = null;
  await afterRun(chatId);
  renderSide();
  renderComposer();
  return sent;
}
async function newChat(title) { return api.send('POST', '/api/chats', title ? { title: title } : {}); }
/* 수집. 주소, 글, 파일을 받는 코드에 보낸다.
   shown: 말풍선에 보일 글(본인이 적은 그대로). text: 수집에 보내는 글(주소를 한 줄씩 가른 것).
   ask: 주소나 파일과 같이 적은 말이 있으면 { text, mode, model, effort }. 수집이 끝난 뒤 그 말을 체인에게 보낸다(사용자 12-01: 첨부와 말을 같이 보냈는데
   수집만 되고 답이 없어서 "이것도 좀 어색한데"). 수집한 것을 첨부(attach)로 달아서 체인이 그것을 보고 답한다 */
async function intake(chatId, text, files, shown, ask) {
  var item = { at: Date.now(), text: shown == null ? text : shown, files: files.map(function (f) {
    var ext = f.name.indexOf('.') > 0 ? f.name.split('.').pop().toUpperCase().slice(0, 4) : '파일';
    return { name: f.name, ext: ext, info: ext + ' · ' + (f.size >= 1048576 ? (f.size / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(f.size / 1024)) + ' KB') };
  }), steps: [], done: null };
  (S.local[chatId] || (S.local[chatId] = [])).push(item);
  var run = S.run = { chatId: chatId, intake: true, kind: 'intake', tools: [], text: '', startedAt: Date.now() };
  if (pet) { pet.set('writing'); }
  if (mini) { mini.set('writing'); }
  S.stick = true;
  renderChat();
  renderSide();
  var form = new FormData();
  form.append('text', text);
  files.forEach(function (f) { form.append('files', f, f.name); });
  form.append('names', JSON.stringify(files.map(function (f) { return f.name; })));
  try {
    await api.stream('/api/intake', { method: 'POST', body: form }, function (e) {
      if (e.type === 'step') {
        var at = -1;
        item.steps.forEach(function (s, i) { if (s.key === e.key) { at = i; } });
        if (at >= 0) { item.steps[at] = e; } else { item.steps.push(e); }
      } else if (e.type === 'done') { item.done = { ok: e.ok, items: e.items || [], error: e.error || '', auto: e.auto || null }; }
      scheduleLive();
    });
  } catch (err) { item.done = { ok: false, items: [], error: err.message }; }
  if (!item.done) { item.done = { ok: false, items: [], error: '응답이 중간에 끊겼습니다' }; }
  if (ask) {
    /* 수집된 것만 첨부로 단다. 백엔드가 한 번에 열 건까지 받는다 */
    var got = item.done.items.filter(function (it) { return it.kind !== '실패' && (it.note || it.file); }).map(function (it) { return { note: it.note || '', file: it.file || '' }; }).slice(0, 10);
    if (got.length) {
      item.said = { ok: true, error: '' };     // 말풍선을 한 번만 그리는 데도 쓴다(transcript)
      saveLocal();
      S.run = null;                            // 사이에 다른 말이 끼어들지 못하게 바로 넘긴다. 화면은 say가 다시 그린다
      var r = await say(chatId, { text: ask.text, attach: got, mode: ask.mode, model: ask.model, effort: ask.effort });
      if (r && r.ok === false) {
        item.said = { ok: false, error: '같이 적은 말을 체인에게 보내지 못했습니다: ' + r.error };
        saveLocal();
        if (S.chatId === chatId && S.view === 'chat') { renderChat(); }
      }
      return;
    }
    item.said = { ok: false, error: '저장된 것이 없어 같이 적은 말을 체인에게 보내지 않았습니다' };
  }
  saveLocal();
  if (pet) { pet.set(item.done.ok === false ? 'error' : 'done'); }
  if (mini) { mini.set(item.done.ok === false ? 'error' : 'done'); }
  S.run = null;
  void run;
  await loadState();
  S.stick = true;
  if (S.chatId === chatId && S.view === 'chat') { renderChat(); }
  renderSide();
  renderComposer();
}
/* 이 대화에서 방금 모으기만 한 것(같이 적은 말 없이 수집한 것). 바로 다음 말에 첨부로 단다. 수집은 받는 코드가 해서 체인의 대화 기록에 없다.
   달지 않으면 수집한 바로 뒤의 "이 문서를 승격해 줘"에 체인이 어느 문서인지 되묻는다(QA 12-01). 한 번만 달고, 그사이에 말이 오갔으면 달지 않는다 */
function lastIntake(chatId) {
  var list = S.local[chatId] || [], x = list[list.length - 1];
  if (!x || !x.done || x.done.ok === false || x.said || x.used) { return null; }
  var msgs = (S.chat && S.chat.id === chatId && S.chat.messages) || [], last = msgs[msgs.length - 1];
  if (last && (last.at || 0) > x.at) { return null; }
  var got = (x.done.items || []).filter(function (it) { return it.kind !== '실패' && (it.note || it.file); }).map(function (it) { return { note: it.note || '', file: it.file || '' }; }).slice(0, 10);
  return got.length ? { item: x, attach: got } : null;
}
async function submit() {
  if (L.on) { liveSend(); return; }      // 라이브 중에 적어 보낸 것은 음성 세션을 거쳐 묻는다
  var text = el.ask.value.trim(), files = S.files.slice();
  if ((!text && !files.length) || S.run) { return; }
  var asIntake = files.length > 0 || S.route === 'add' || (S.route === 'auto' && hasUrl(text));
  /* 주소나 파일과 같이 적은 말. 있으면 수집한 다음 체인에게 보낸다. "수집"을 골라 보낸 것은 모으기만 한다(그 글은 메모이거나 문서에 남길 말이다) */
  var parts = asIntake ? splitInput(text) : { urls: [], words: '' };
  var words = asIntake && S.route !== 'add' && (files.length || parts.urls.length) ? parts.words : '';
  var chatId = S.chatId;
  try {
    if (!chatId) {
      /* 말이 같이 왔으면 대화의 제목은 그 말로 짓는다. 모으기만 하면 "수집: 이름" */
      var title = !asIntake ? '' : words ? words.replace(/\s+/g, ' ').slice(0, 40)
        : '저장: ' + (files.length ? files[0].name : text.split('\n')[0].replace(/^https?:\/\//, '').slice(0, 40));
      var chat = await newChat(title);
      chatId = chat.id;
      S.chat = { id: chat.id, title: chat.title, messages: [], pending: null };
      S.chatId = chatId;
      S.pane.turn = -1;
      S.pane.tab = '';
      history.replaceState(null, '', '#/c/' + enc(chatId));
      setView('chat');
    }
  } catch (err) { toast('대화를 만들지 못했습니다: ' + err.message); return; }
  el.ask.value = '';
  S.files = [];
  S.route = 'auto';      // 수집·질의로 고른 것은 한 번만 쓴다. 남아 있으면 에이전트에게 한 답이 메모로 수집된다
  grow();
  renderComposer();
  if (asIntake) {
    /* 주소가 있으면 주소를 한 줄씩 앞에 두고 같이 적은 말을 뒤에 둔다. 백엔드가 줄 전체가 주소일 때만 주소로 보기 때문이다 */
    var body = parts.urls.length ? parts.urls.join('\n') + (parts.words ? '\n' + parts.words : '') : text;
    await intake(chatId, body, files, text, words ? { text: words, mode: mode(), model: S.model || undefined, effort: S.effort || undefined } : null);
  } else {
    /* 방금 이 대화에서 모으기만 한 것이 있으면 이 말에 그것을 첨부로 단다 */
    var had = lastIntake(chatId);
    if (had) { had.item.used = true; saveLocal(); }
    await say(chatId, { text: text, attach: had ? had.attach : undefined, mode: mode(), model: S.model || undefined, effort: S.effort || undefined });
  }
}
async function approve(id) {
  if (!S.chat || !S.chat.pending || S.chat.pending.id !== id) { return; }
  var steps = (S.chat.pending.steps || []).slice();
  await say(S.chatId, { text: '', mode: 'confirm', approve: id, model: S.model || undefined, effort: S.effort || undefined }, steps);
}
async function revert(runId) {
  if (S.confirm !== runId) { S.confirm = runId; renderChat(); setTimeout(function () { if (S.confirm === runId) { S.confirm = ''; if (S.view === 'chat') { renderChat(); } } }, 5000); return; }
  S.confirm = '';
  try {
    var r = await api.send('POST', '/api/runs/' + enc(runId) + '/revert', {});
    /* 3차의 끝부터 새로 만든 파일도 치운다(removed). 치우지 못한 것만 createdLeft에 온다 */
    var left = (r.createdLeft || []).length;
    toast('되돌렸습니다. 복원 ' + ((r.restored || []).length) + '건' + (r.removed ? ', 치운 새 문서 ' + r.removed.length + '건' : '') + (left ? ', 남은 새 문서 ' + left + '건' : ''));
    /* 대화의 그 말에도 되돌린 것을 적어 둔다(백엔드도 대화 기록에 적는다). 바로 아래에서 다시 읽으면 그쪽 것으로 바뀐다 */
    ((S.chat && S.chat.messages) || []).forEach(function (m) { if (m.runId === runId && m.write && !m.write.reverted) { m.write.reverted = { restored: r.restored || [], removed: r.removed, createdLeft: r.createdLeft || [], check: r.check }; } });
  } catch (err) { toast('되돌리지 못했습니다: ' + err.message); }
  await afterRun(S.chatId);
}
function openPath(path) {
  if (!path) { return; }
  if (/^https?:\/\//.test(path)) { window.open(path, '_blank', 'noopener'); return; }
  var full = /^(PJHmd|PJHfile|PJHbrain)(\/|$)/.test(path) ? path : 'PJHbrain/' + path;
  location.hash = '#/explore/' + enc(full);
}

// ── 누르는 것, 치는 것 ─────────────────────────────────────────────────
document.addEventListener('click', function (ev) {
  var t = ev.target;
  var p = t.closest('[data-pick]');
  if (p) { pick(p.getAttribute('data-pick'), p.getAttribute('data-id')); return; }
  var sub = t.closest('[data-sub]');
  if (sub && menuAt) { menuSub = sub.getAttribute('data-sub'); drawMenu(); return; }
  var m = t.closest('[data-menu]');
  if (m) { if (!el.menu.hidden && el.menu.getAttribute('data-for') === m.getAttribute('data-menu')) { closeMenu(); } else { el.menu.setAttribute('data-for', m.getAttribute('data-menu')); openMenu(m.getAttribute('data-menu'), m); } return; }
  if (!el.menu.hidden && !t.closest('#menu')) { closeMenu(); }
  var rt = t.closest('[data-route]');
  if (rt) { S.route = rt.getAttribute('data-route'); renderComposer(); return; }
  var a = t.closest('[data-act]');
  if (!a) { return; }
  var act = a.getAttribute('data-act');
  if (act === 'toggle') { var k = a.getAttribute('data-key'); S.opened[k] = !S.opened[k]; S.justOpened = k; if (S.view === 'chat') { var keep = el.scroll.scrollTop; renderChat(); el.scroll.scrollTop = keep; } S.justOpened = ''; }
  else if (act === 'open') { openPath(a.getAttribute('data-path')); }
  else if (act === 'src') { S.pane.turn = Number(a.getAttribute('data-turn')); S.pane.src = Number(a.getAttribute('data-n')); S.pane.tab = 'src'; S.pane.open = true; renderPane(); renderBar(); }
  else if (act === 'tab') { S.pane.tab = a.getAttribute('data-tab'); S.pane.open = true; renderPane(); renderBar(); }
  else if (act === 'pane') { S.pane.open = !S.pane.open; renderPane(); renderBar(); }
  else if (act === 'approve') { approve(a.getAttribute('data-id')); }
  else if (act === 'focus') { el.ask.focus(); }
  else if (act === 'revert') { revert(a.getAttribute('data-run')); }
  else if (act === 'card') { makeCard(a.getAttribute('data-run')); }
  else if (act === 'fold') { var fid = a.getAttribute('data-id'); S.fold[fid] = !foldOpen(fid); saveFold(); renderSide(); }
  else if (act === 'copy') { var msg = S.chat.messages[Number(a.getAttribute('data-turn'))]; if (msg && navigator.clipboard) { navigator.clipboard.writeText(msg.answer || '').then(function () { toast('응답을 복사했습니다'); }, function () { toast('복사하지 못했습니다'); }); } }
  else if (act === 'ask') { var q = S.st.asks[Number(a.getAttribute('data-i'))]; if (q) { el.ask.value = q.text; S.route = 'ask'; submit().then(function () { S.route = 'auto'; renderComposer(); }); } }
  else if (act === 'unfile') { S.files.splice(Number(a.getAttribute('data-i')), 1); renderComposer(); }
  else if (act === 'promote') { say(S.chatId, { text: '이 문서를 승격해 줘: ' + a.getAttribute('data-path'), mode: mode(), model: S.model || undefined, effort: S.effort || undefined }); }
});
document.addEventListener('keydown', function (ev) {
  if (ev.key === 'Escape') { closeMenu(); return; }
  if (!el.menu.hidden && ev.target !== el.ask && !ev.metaKey && !ev.ctrlKey && !ev.altKey) {
    /* 고르는 목록이 열려 있으면 숫자로 고르고 화살표로 옮긴다 */
    if (/^[0-9]$/.test(ev.key)) { var hit = el.menu.querySelector('[data-key="' + ev.key + '"]'); if (hit) { ev.preventDefault(); hit.click(); return; } }
    if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
      var rows = $$('button.menu-i', el.menu), at = rows.indexOf(document.activeElement);
      if (rows.length) { ev.preventDefault(); rows[(at < 0 ? (ev.key === 'ArrowDown' ? 0 : rows.length - 1) : at + (ev.key === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length].focus(); }
      return;
    }
  }
  if ((ev.key === 'Enter' || ev.key === ' ') && ev.target.classList && ev.target.classList.contains('cn-go')) { ev.preventDefault(); openPath(ev.target.getAttribute('data-path')); }
});
el.ask.addEventListener('input', function () { pulses.push(nowT); if (pulses.length > 4) { pulses.shift(); } grow(); renderComposer(); });
el.ask.addEventListener('keydown', function (ev) {
  if (ev.key !== 'Enter' || ev.isComposing || ev.keyCode === 229) { return; }
  if ((ev.metaKey || ev.ctrlKey) && !el.ask.value.trim() && S.chat && S.chat.pending && !S.run) { ev.preventDefault(); approve(S.chat.pending.id); return; }
  if (ev.shiftKey) { return; }
  ev.preventDefault();
  submit();
});
/* 다음 말 추천: 입력 칸이 비어 있고 추천이 보이는 동안 탭은 그 말을 입력 칸에 넣는다(다른 단추로 넘어가지 않는다). Esc는 이번 추천을 끈다.
   추천이 없으면 탭과 Esc는 평소대로 둔다 */
el.ask.addEventListener('keydown', function (ev) {
  if (ev.isComposing || ev.keyCode === 229) { return; }
  var sug = sugText();
  if (!sug) { return; }
  if (ev.key === 'Tab' && !ev.shiftKey && !ev.altKey && !ev.metaKey && !ev.ctrlKey) {
    ev.preventDefault();
    el.ask.value = sug;
    el.ask.setSelectionRange(sug.length, sug.length);
    el.ask.dispatchEvent(new Event('input', { bubbles: true }));
  } else if (ev.key === 'Escape' && el.menu.hidden) {
    SUG.off = S.view === 'chat' ? SUG.chatId + '|' + SUG.key : 'home|' + sug;
    renderComposer();
  }
});
el.send.addEventListener('click', submit);
el.stop.addEventListener('click', function () { api.send('POST', '/api/agent/cancel', {}).then(function (r) { toast(r.ok ? '중지를 요청했습니다' : '체인이 실행 중이 아닙니다'); }, function (err) { toast(err.message); }); });
el.file.addEventListener('change', function () { addFiles(el.file.files); el.file.value = ''; });
/* 붙여넣기: 클립보드에 파일(화면 캡처, 파인더에서 복사한 파일)이 있으면 첨부로 받는다. 글과 주소만 있으면 손대지 않는다.
   파일을 받았을 때는 기본 동작을 막는다. 막지 않으면 파일 이름의 글자가 입력 칸에 같이 들어간다 */
document.addEventListener('paste', function (ev) {
  if ((S.view !== 'home' && S.view !== 'chat') || L.on || !ev.clipboardData) { return; }
  var t = ev.target;
  if (t && t !== el.ask && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) { return; }
  var files = pastedFiles(ev.clipboardData);
  if (!files.length) { return; }
  ev.preventDefault();
  addFiles(files);
  el.ask.focus();
});
el.composer.addEventListener('dragover', function (ev) { ev.preventDefault(); el.drop.hidden = false; el.composer.classList.add('is-drop'); });
el.composer.addEventListener('dragleave', function (ev) { if (!el.composer.contains(ev.relatedTarget)) { el.drop.hidden = true; el.composer.classList.remove('is-drop'); } });
el.composer.addEventListener('drop', function (ev) { ev.preventDefault(); el.drop.hidden = true; el.composer.classList.remove('is-drop'); addFiles(ev.dataTransfer ? ev.dataTransfer.files : null); });
window.addEventListener('hashchange', route);
/* 옆 칸: 목록 접기(아이콘 줄만 남긴다), 대화 찾기 */
function setRail(on) {
  el.app.classList.toggle('is-rail', on);
  el['side-toggle'].setAttribute('aria-pressed', on);
  el['side-toggle'].title = on ? '옆 칸의 목록 펴기' : '옆 칸의 목록 접기';
  el['side-toggle'].setAttribute('aria-label', el['side-toggle'].title);
}
el['side-toggle'].addEventListener('click', function () {
  var on = !el.app.classList.contains('is-rail');
  setRail(on);
  try { localStorage.setItem('pjh.rail', on ? '1' : ''); } catch (err) { /* 기억하지 못해도 화면은 돈다 */ }
});
try { setRail(localStorage.getItem('pjh.rail') === '1'); } catch (err) { setRail(false); }
el['side-find-b'].addEventListener('click', function () {
  var open = el['side-find'].hidden;
  el['side-find'].hidden = !open;
  el['side-find-b'].setAttribute('aria-expanded', open);
  if (open) { el['side-q'].focus(); } else { el['side-q'].value = ''; S.sideQ = ''; renderSide(); }
});
el['side-q'].addEventListener('input', function () { S.sideQ = el['side-q'].value; renderSide(); });
el['side-q'].addEventListener('keydown', function (ev) { if (ev.key === 'Escape') { el['side-find-b'].click(); } });
el['live-start'].hidden = !window.PJHLive;
el['live-start'].addEventListener('click', startLive);
el['live-end'].addEventListener('click', stopLive);
el['live-mic'].addEventListener('click', function () { if (L.obj) { L.muted = L.obj.mute(); renderLive(); } });
el['live-to-chat'].addEventListener('click', function () {
  /* 음성의 질문과 답은 음성 대화용 대화에 쌓인다. 그 대화를 연다 */
  var id = L.chatId || (L.obj && L.obj.chatId) || '';
  stopLive();
  if (id) { location.hash = '#/c/' + enc(id); } else { el.ask.focus(); }
});

// ── 라이브: 실시간 음성 (B6) ───────────────────────────────────────────
/* 목소리와 대화 진행은 GPT 라이브가, 판단은 체인이 맡는다(app/LIVE.md). 연결과 위임은 live-client.js(PJHLive)가 하고
   여기서는 화면만 바꾼다. 화면은 사용자가 준 Codex 앱의 음성 대화 화면을 따랐다(12-01: "라이브 모드일때 채팅UI 가 이렇게 되게 해야지"):
   주고받은 말이 대화처럼 쌓이고(내 말은 오른쪽의 말풍선, 체인의 말은 왼쪽의 본문), 구체는 입력 칸 바로 위 가운데에 놓이고,
   입력 칸은 그대로 남아 그 안에 소리·마이크·끝내기 단추가 놓인다. 적어서 물을 수도 있다.
   예전의 화면(인사말 자리의 큰 구체와 받아쓰기 칸 #livebox)은 지우지 않고 꺼 두었다 */
var LIVE_TEXT = { idle: '대기', connecting: '연결하는 중', listening: '듣는 중', thinking: '브레인 검색 중', speaking: '응답 중', closing: '닫는 중' };
var LIVE_HINT = '말하거나 적어서 물어보세요';
var IC_SPK = '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M4.500 9.500h3l4.500-3.500v12l-4.500-3.500h-3z"></path><path d="M15.500 9.200a4 4 0 0 1 0 5.600"></path><path d="M18 6.800a7.400 7.400 0 0 1 0 10.400"></path></svg>';
var IC_SPK_OFF = '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M4.500 9.500h3l4.500-3.500v12l-4.500-3.500h-3z"></path><path d="m16 9.500 4.500 5"></path><path d="m20.500 9.500-4.500 5"></path></svg>';
var IC_MIC = '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3.500" width="6" height="10.500" rx="3"></rect><path d="M5.500 11.500a6.500 6.500 0 0 0 13 0"></path><path d="M12 18v2.500"></path></svg>';
var IC_MIC_OFF = '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3.500" width="6" height="10.500" rx="3"></rect><path d="M5.500 11.500a6.500 6.500 0 0 0 13 0"></path><path d="M12 18v2.500"></path><path d="M4.500 4.500 19.500 19.500"></path></svg>';
/* lines: 주고받은 말(차례대로). byId와 nodes: 덩이의 id로 찾는 말과 그 말의 DOM. src: 체인의 답에 딸린 출처(그 답을 말하는 줄에 붙인다).
   quiet: 소리 끔. doing: 체인이 지금 읽는 것 */
var L = { on: false, obj: null, state: 'idle', muted: false, quiet: false, heard: -10, startedAt: 0, chatId: '', error: '',
  lines: [], byId: {}, nodes: {}, src: null, doing: '', audio: null, ctl: null, box: null, scroll: null, msgs: null, note: null };
/* 라이브의 화면 조각을 한 번 만든다. 입력 칸의 조작 단추는 여기서 만들어 붙인다(입력 칸의 마크업은 다른 일로 자주 바뀌어서 따로 둔다) */
function lvMount() {
  if (L.ctl) { return; }
  L.box = document.getElementById('lv');
  L.scroll = document.getElementById('lv-scroll');
  L.msgs = document.getElementById('lv-msgs');
  document.getElementById('lv-orb').appendChild(el.orb);      // 구체를 입력 칸 위로 옮긴다
  el.orb.hidden = false;
  L.note = document.createElement('div');                     // 기록의 맨 끝에 놓이는 상태 줄(연결하는 중, 브레인에서 찾는 중, 오류)
  L.note.className = 'lv-note';
  L.msgs.appendChild(L.note);
  var ctl = L.ctl = document.createElement('div');
  ctl.className = 'lv-ctl';
  /* 이름은 영어로 적는다(사용자 12-01: "GPT Live로"). 모델 이름을 영어로 적는 것과 같다 */
  ctl.innerHTML = '<span class="bk">[ GPT Live · <span id="lv-clock">0:00</span> ]</span><span class="lv-state" id="lv-state" role="status"></span>' +
    '<span class="lv-btns"><button type="button" class="btn-ic" id="lv-spk"></button><button type="button" class="btn-ic" id="lv-mic"></button>' +
    '<button type="button" class="send lv-end" id="lv-end" aria-label="음성 대화 끝내기" title="음성 대화 끝내기">' + IC.x + '</button></span>';
  el.composer.querySelector('.tools').appendChild(ctl);
  document.getElementById('lv-spk').addEventListener('click', function () { L.quiet = !L.quiet; if (L.audio) { L.audio.muted = L.quiet; } renderLive(); });
  document.getElementById('lv-mic').addEventListener('click', function () { if (L.obj) { L.muted = L.obj.mute(); renderLive(); } });
  document.getElementById('lv-end').addEventListener('click', endLive);
}
/* 말하는 중인 줄은 방금 나온 낱말을 옅게 보인다(본보기의 흘러나오는 글) */
function lvFresh(text, active) {
  if (!active) { return esc(text); }
  var cut = text.replace(/\s+$/, '').lastIndexOf(' ');
  return esc(text.slice(0, cut + 1)) + '<span class="lv-fresh">' + esc(text.slice(cut + 1)) + '</span>';
}
/* 말 한 덩이를 그린다. 있던 것은 그 자리에서 글만 바꾼다(통째로 다시 그리면 풍선이 매번 새로 나타난다) */
function lvDraw(e) {
  var node = L.nodes[e.id];
  if (!node) {
    node = L.nodes[e.id] = document.createElement('div');
    node.className = e.who === 'user' ? 'me' : 'turn lv-ai';
    L.msgs.insertBefore(node, L.note);
  }
  if (e.who === 'user') { setHtml(node, '<div class="bubble">' + esc(e.text) + '</div>'); return; }
  if (e.bad) { setHtml(node, '<div class="err"><span>' + esc(e.text) + '</span></div>'); return; }
  var src = (e.sources || []).map(function (s) {
    return '<button type="button" class="srcchip" data-act="open" data-path="' + esc(s.path) + '"><span class="cite">' + s.n + '</span><span>' + esc(s.title || base(s.ref)) + '</span></button>';
  }).join('');
  setHtml(node, '<p class="lv-t">' + lvFresh(e.text, L.state === 'speaking' && L.lines[L.lines.length - 1] === e) + '</p>' + (src ? '<div class="attrow lv-src">' + src + '</div>' : ''));
}
function lvEnd(force) {
  var s = L.scroll;
  if (s && (force || s.scrollHeight - s.scrollTop - s.clientHeight < 140)) { s.scrollTop = s.scrollHeight; }
}
function lvAdd(e) {
  var prev = L.lines[L.lines.length - 1];
  L.lines.push(e);
  L.byId[e.id] = e;
  if (prev) { lvDraw(prev); }      // 앞의 줄은 이제 다 나온 글이다
  lvDraw(e);
  lvNote();
  lvEnd(true);
}
function lvNote() {
  var h = '';
  /* 찾는 중이면 그것을 먼저 보인다. 음성이 붙지 않았어도(마이크가 막힘) 적어서 물을 수 있기 때문이다 */
  if (L.state === 'thinking') { h = '<div class="status">' + DML + '<span>브레인에서 찾는 중' + (L.doing ? ' · ' + esc(L.doing) : '') + '</span></div>'; }
  else if (L.error) { h = '<div class="err"><span>' + esc(L.error) + '</span></div>'; }
  else if (L.state === 'connecting') { h = '<div class="status">' + DML + '<span>연결하는 중</span></div>'; }
  else if (!L.lines.length && L.state === 'listening') { h = '<p class="lv-hint">듣고 있습니다. 말하면 받아쓴 글이 여기에 쌓입니다.</p>'; }
  if (setHtml(L.note, h)) { lvEnd(false); }
}
function liveObj() {
  if (L.obj || !window.PJHLive) { return L.obj; }
  /* 소리를 내는 요소를 여기서 만들어 넘긴다. 소리 단추가 이것의 muted를 바꾼다 */
  try { L.audio = new Audio(); L.audio.muted = L.quiet; } catch (err) { L.audio = null; }
  L.obj = window.PJHLive.create({
    audio: L.audio || undefined,
    onState: function (state) {
      L.state = state;
      if (state === 'listening' && !L.startedAt) { L.startedAt = Date.now(); }      // 시계는 붙은 때부터 센다
      if (state !== 'thinking') { L.doing = ''; }
      renderLive();
    },
    onTranscript: function (t) {
      if (!L.on) { return; }
      if (t.who === 'user') { L.heard = nowT; }
      var e = L.byId[t.id];
      if (e) { e.text = t.text; lvDraw(e); lvEnd(false); return; }
      e = { id: t.id, who: t.who === 'user' ? 'user' : 'ai', text: t.text, sources: null };
      /* 체인의 답을 받은 뒤에 처음 나오는 말이 그 답이다. 출처를 그 줄에 붙인다 */
      if (e.who === 'ai' && L.src) { e.sources = L.src; L.src = null; }
      lvAdd(e);
    },
    onQuestion: function (q) {
      if (!L.on) { return; }
      L.src = null;
      /* 적어서 물은 것은 받아쓴 글에 없으므로 여기서 내 말로 넣는다. 말로 물은 것은 받아쓴 글이 이미 있다 */
      if (q.typed) { lvAdd({ id: 'q:' + q.id, who: 'user', text: q.question, sources: null }); }
    },
    onProgress: function (p) {
      if (!L.on || !p || p.type !== 'tool') { return; }
      L.doing = p.path ? base(p.path) : (p.text || '');
      lvNote();
    },
    onAnswer: function (a) {
      if (a.chatId) { L.chatId = a.chatId; }
      if (!L.on) { return; }
      if (a.ok === false) { lvAdd({ id: 'a:' + a.id, who: 'ai', text: a.error || '답을 가져오지 못했습니다', bad: true }); return; }
      var src = (a.sources || []).filter(function (s) { return s.exists !== false; }).slice(0, 4);
      /* 음성이 붙어 있으면 음성 모델이 말하는 대로 받아쓴 글이 온다. 붙지 않았으면 답을 글로 보인다 */
      if (a.spoken) { L.src = src.length ? src : null; }
      else { lvAdd({ id: 'a:' + a.id, who: 'ai', text: a.speech || visible(a.answer || ''), sources: src }); }
      loadState();
    },
    onError: function (e) {
      var msg = (e && e.message) || '라이브에서 오류가 났습니다';
      toast(msg);
      if (!e || e.fatal !== false) { L.error = msg; }      // 질문 하나가 안 된 것은 알리기만 한다. 그 까닭은 기록에 줄로 남는다
      renderLive();
    }
  });
  return L.obj;
}
function renderLive() {
  var on = L.on && S.view === 'home';
  el.app.classList.toggle('is-live', on);                 // 화면의 틀은 app.css의 "라이브의 대화 화면"이 이 표시를 보고 바꾼다
  el['hello-row'].classList.toggle('has-pet', petReady && !on);
  el.livebox.hidden = true;                               // 예전의 받아쓰기 칸과 그 아래 줄. 꺼 두었다
  el['live-under'].hidden = true;
  el['slot-home'].hidden = false;
  el.cols.hidden = on;
  if (S.view !== 'home') { return; }
  el['home-fine'].hidden = on;
  el['bar-t'].textContent = on ? '음성 대화' : '새 대화';
  if (!on) { showGreeting(); renderHome(); renderComposer(); return; }
  el['hello-sub'].hidden = true;
  el.under.hidden = true;
  document.getElementById('lv-state').textContent = L.error && L.state === 'idle' ? '연결하지 못했습니다' : L.muted && L.state === 'listening' ? '마이크 꺼짐' : LIVE_TEXT[L.state] || '대기';
  var spk = document.getElementById('lv-spk'), mic = document.getElementById('lv-mic'), clockEl = document.getElementById('lv-clock');
  setHtml(spk, L.quiet ? IC_SPK_OFF : IC_SPK);
  spk.classList.toggle('is-off', L.quiet);
  spk.setAttribute('aria-pressed', !L.quiet);
  spk.setAttribute('aria-label', L.quiet ? '소리 꺼짐' : '소리 켜짐');
  spk.title = L.quiet ? '소리 켜기' : '소리 끄기';
  setHtml(mic, L.muted ? IC_MIC_OFF : IC_MIC);
  mic.classList.toggle('is-off', L.muted);
  mic.setAttribute('aria-pressed', !L.muted);
  mic.setAttribute('aria-label', L.muted ? '마이크 꺼짐' : '마이크 켜짐');
  mic.title = L.muted ? '마이크 켜기' : '마이크 끄기';
  if (L.startedAt) { clockEl.setAttribute('data-clock', L.startedAt); }
  else { clockEl.removeAttribute('data-clock'); clockEl.textContent = '0:00'; }
  el.ask.placeholder = LIVE_HINT;
  var last = L.lines[L.lines.length - 1];
  if (last) { lvDraw(last); }                             // 말하기가 끝나면 옅게 보이던 낱말이 제 색으로 돌아온다
  lvNote();
  tickClocks();
}
function startLive() {
  var live = liveObj();
  if (!live) { toast('라이브를 불러오지 못했습니다'); return; }
  if (S.run) { toast('체인이 일하는 중입니다. 끝난 뒤에 눌러 주세요.'); return; }
  lvMount();
  L.on = true;
  L.error = '';
  L.chatId = '';
  L.startedAt = 0;
  L.src = null;
  L.doing = '';
  /* 앞의 음성 대화에서 쌓인 말을 비운다. 마이크는 켠 채로 시작한다 */
  Object.keys(L.nodes).forEach(function (k) { if (L.nodes[k].parentNode) { L.nodes[k].parentNode.removeChild(L.nodes[k]); } });
  L.lines = [];
  L.byId = {};
  L.nodes = {};
  L.muted = live.muted ? live.mute(false) : false;
  if (L.audio) { L.audio.muted = L.quiet; }
  renderLive();
  petPlace();
  /* 사람이 누른 그 자리에서 불러야 마이크 권한과 소리 재생이 된다 */
  live.start().then(function (r) {
    if (r && r.ok === false && r.code !== 'stopped') { L.error = r.error || '연결하지 못했습니다'; renderLive(); }
  });
}
function stopLive() {
  if (!L.on) { return; }
  L.on = false;
  if (L.obj) { L.obj.stop(); }
  renderLive();
  petPlace();
  loadState();
}
/* 끝내기 단추. 음성으로 묻고 답한 것이 대화로 남아 있으면 그 대화를 연다(본보기처럼 음성 대화가 글 대화로 이어진다). 없으면 새 대화로 돌아간다 */
function endLive() {
  var id = L.chatId || (L.obj && L.obj.chatId) || '';
  stopLive();
  if (id) { location.hash = '#/c/' + enc(id); } else { el.ask.focus(); }
}
/* 라이브 중에 입력 칸에 적어 보낸 것은 음성 세션을 거쳐 체인에게 묻는다. 답은 소리로도 온다 */
function liveSend() {
  var text = el.ask.value.trim();
  if (!text || !L.obj) { return; }
  el.ask.value = '';
  grow();
  renderComposer();
  L.obj.ask(text);
}

// ── 인사말 뒤의 파도. 1초에 스무 번쯤 다시 찍고, 글을 쓰면 잠깐 높아진다 ──
var field = null, orb = null, t0 = performance.now(), nowT = 0, pulses = [], gL = 1, gR = 1, drawn = false;
function drawWave() {
  if (S.view !== 'home') { return; }
  var calm = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var live = L.on;
  if ((document.hidden || calm) && drawn && !live) { return; }
  if (!field) { field = window.PJHArt.makeField(250, 34); }
  nowT = calm ? 0 : (performance.now() - t0) / 1000;
  var boost = 0, phase = '';
  for (var i = 0; i < pulses.length; i++) { var age = nowT - pulses[i]; if (age >= 0 && age < 4) { boost += Math.exp(-age / 0.9); } }
  var tl = 1 + Math.min(0.6, 0.45 * boost), tr = 1 + Math.min(0.3, 0.2 * boost);
  if (live) {
    /* 라이브: 왼쪽 물결은 내 말, 오른쪽은 체인의 말. 말소리처럼 들쭉날쭉한 세기를 준다 */
    var env = 0.5 + 0.5 * Math.abs(Math.sin(nowT * 9.3) * Math.sin(nowT * 3.1 + 1));
    if (L.state === 'speaking') { phase = 'ai'; tl = 0.25; tr = 0.7 + env; }
    else if (L.state === 'thinking') { phase = 'think'; tl = 0.25; tr = 0.42 + 0.2 * Math.sin(nowT * 4); }
    else if (nowT - L.heard < 1.2 && !L.muted) { phase = 'me'; tl = 0.7 + env; tr = 0.25; }
    else { tl = 0.5; tr = 0.3; }
    if (L.muted) { tl = 0.08; }
  }
  gL += (tl - gL) * 0.2;
  gR += (tr - gR) * 0.2;
  var out = field(nowT, gL, gR);
  el['wave-cool'].textContent = out.cool;
  el['wave-hot'].textContent = out.hot;
  if (live) {
    if (!orb) { orb = window.PJHArt.makeOrb(54, 29); }
    var ob = orb(nowT, gL, gR, phase, !L.muted);
    el['orb-hot'].textContent = ob.hot;
    el['orb-soft'].textContent = ob.soft;
    el['orb-rim'].textContent = ob.rim;
    el.orb.style.setProperty('--glow', ob.glow.toFixed(2));
  }
  drawn = true;
}
setInterval(drawWave, 50);
/* 도는 동안 머리 줄과 진행 단계의 시계를 1초마다 고친다 */
setInterval(tickClocks, 1000);

// ── 다른 파일이 쓰는 것 ────────────────────────────────────────────────
window.PJH = window.PJH || {};
window.PJH.api = api;
window.PJH.S = S;
window.PJH.live = L;
window.PJH.REVIEW_PAGE = REVIEW_PAGE;
window.PJH.ui = { esc: esc, num: num, secs: secs, short: short, enc: enc, base: base, IC: IC, DML: DML, dm: dm, toast: toast, chainHtml: chainHtml, nodeHtml: nodeHtml, openPath: openPath, modelName: modelName, effortName: effortName, mode: mode,
  promote: function (path) { return startPromote(path); }, reload: function () { return Promise.all([loadState(), loadStats()]); } };
/* 작업 칸을 다시 그린다. 체인의 브라우저가 있는지 알게 됐을 때나 도움 요청이 왔을 때 assistant.js가 부른다("브라우저" 탭을 더하려고) */
window.PJH.ui.repane = function () { if (S.view === 'chat') { renderPane(); } };
/* 큐에서 "승격"을 누르면 새 대화를 열고 그 문서를 승격해 달라는 말을 보낸다 */
async function startPromote(path) {
  if (S.run) { toast('체인이 일하는 중입니다. 끝난 뒤에 눌러 주세요.'); return; }
  try {
    var chat = await newChat('승격: ' + base(path).replace(/\.md$/, '').slice(0, 40));
    S.chat = { id: chat.id, title: chat.title, messages: [], pending: null };
    S.chatId = chat.id;
    S.pane.turn = -1;
    S.pane.tab = '';
    history.replaceState(null, '', '#/c/' + enc(chat.id));
    setView('chat');
    await say(chat.id, { text: '이 문서를 승격해 줘: ' + path, mode: mode(), model: S.model || undefined, effort: S.effort || undefined });
  } catch (err) { toast('승격을 시작하지 못했습니다: ' + err.message); }
}

// ── 시작 ───────────────────────────────────────────────────────────────
el['slot-home'].appendChild(el.composer);
$('.rail [data-nav="review"]').hidden = !REVIEW_PAGE;      // 옆 줄의 브레인(승격) 아이콘
drawWave();
route();
/* 캐릭터는 불러온 뒤에 자리를 만든다. 못 불러오면 점 아홉 개가 그대로 상태를 보인다 */
if (window.ChainAgent) {
  window.ChainAgent.load().then(function () {
    petReady = true;
    el['hello-row'].classList.add('has-pet');
    el.composer.classList.add('has-pet');
    petPlace();
    miniMount();
  }, function () { /* 오류는 chain-agent.js가 콘솔에 적는다 */ });
}
loadBrief();
Promise.all([loadState(), loadModels(), loadStats()]).then(function () { if (S.view === 'chat') { renderChat(); } });
})();
