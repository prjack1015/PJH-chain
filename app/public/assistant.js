/* PJH chain의 체인 스레드(#/chain)와 체인 카드(팝오버).
   사용자 12-02 01:2x: "이 버튼을 좀더 강화해보자 해당 버튼을 누루면 gpt 닷츠처럼 개인 비서 창이야 이해했어? 그럼 모빈에서 찾아 ui를 완성시켜봐".
   01:52에 사용자가 자기 ChatGPT 앱의 실제 dots 화면 캡처 세 장을 줬다(방향 세션이 전함). 본보기를 그것으로 바꿨다.
   - 옆 칸의 "체인" 줄을 누르면 체인과의 스레드 화면이 열린다. 체인이 먼저 한 말이 둥근 말풍선으로 시각 순서대로 쌓이고, 사이에 시각 구분이 있다.
   - 맨 위 가운데에 고양이가 "체인" 이름표를 달고 떠 있다. 누르면 오른쪽 위에 체인 카드(팝오버)가 뜬다:
     큰 캐릭터와 마지막 활성 시간, 통화하기와 설정, 체인의 작업 기록, 저장소(dots의 기기 자리), 최근 활동, 결과물.
   - 색은 dots의 어두운 판이 아니라 홈 E의 밝은 토큰이다. 모양(떠 있는 캐릭터와 이름표, 카드의 절 구성, 작은 글씨 상태 줄, 초록 점)은 dots를 따른다.
   - 내용은 모두 이미 있는 API로 채운다. 체인이 먼저 한 말은 활동 기록과 알림을 코드가 모은 것이다(AI가 지어낸 말이 아니다). 기록에 없는 기능은 넣지 않는다.
   앞 판(커밋 46a38b8)의 떠 있는 창은 이 스레드와 팝오버로 나눠 다시 썼다.
   app.js가 내준 것(window.PJH: api, S, ui, pages)과 캐릭터(window.ChainAgent)만 쓴다 */
(function () {
'use strict';
var PJH = window.PJH;
if (!PJH || !PJH.api || !PJH.ui) { return; }
var api = PJH.api, S = PJH.S, ui = PJH.ui, esc = ui.esc, enc = ui.enc, num = ui.num, base = ui.base;

/* 아이콘. 화면에 이미 있는 것은 빌린다 */
function svgOf(sel) { var n = document.querySelector(sel); return n ? n.outerHTML : ''; }
var IC_MON = svgOf('.rail [data-nav="monitor"] svg');
var IC_GEAR = svgOf('.rail [data-nav="settings"] svg');
var IC_LIVE = svgOf('#live-start svg');
var IC_UP = svgOf('#send svg');
function svg(paths) { return '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">' + paths + '</svg>'; }
var IC_PHONE = svg('<path d="M6.500 4h3l1.500 4-2 1.300a9 9 0 0 0 5.700 5.700L16 13l4 1.500v3a2 2 0 0 1-2.200 2A15.500 15.500 0 0 1 4.500 6.200 2 2 0 0 1 6.500 4z"></path>');
var IC_CLOCK = svg('<path d="M4.500 12a7.500 7.500 0 1 0 2.200-5.300"></path><path d="M4.500 4.500v3h3"></path><path d="M12 8v4.200l2.800 1.800"></path>');
var IC_DOC = svg('<path d="M7 3.500h6.500L18 8v11a1.500 1.500 0 0 1-1.500 1.500h-9A1.500 1.500 0 0 1 6 19V5a1.500 1.500 0 0 1 1-1.500z"></path><path d="M13 3.500V8h5"></path><path d="M9 12.500h6M9 15.500h4"></path>');
var IC_FOLDER = svg('<path d="M4 8a2 2 0 0 1 2-2h3.500l2 2H18a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"></path>');
var IC_PLUG = svg('<path d="M9 3.500v4M15 3.500v4"></path><path d="M6.500 7.500h11V11a5.500 5.500 0 0 1-11 0z"></path><path d="M12 16.500v4"></path>');
var IC_CHEV = svg('<path d="m6 9.500 6 6 6-6"></path>');
var IC_DOWN = svg('<path d="M12 5v14"></path><path d="m6.500 13.500 5.500 5.500 5.500-5.500"></path>');
var IC_CAT = svg('<path d="M5 9.500 5.500 4l4.200 3.200a8 8 0 0 1 4.600 0L18.500 4l.5 5.500A7 7 0 0 1 20 13c0 4-3.600 6.500-8 6.500S4 17 4 13a7 7 0 0 1 1-3.500z"></path><circle cx="9.200" cy="12.800" r="1" style="fill: currentColor; stroke: none"></circle><circle cx="14.800" cy="12.800" r="1" style="fill: currentColor; stroke: none"></circle>');

var IC_COMPASS = svg('<circle cx="12" cy="12" r="8.500"></circle><path d="m15.300 8.700-2 4.600-4.600 2 2-4.600z"></path>');
var IC_PANEL = svg('<rect x="3.500" y="5" width="17" height="14" rx="2.500"></rect><path d="M14.500 5v14"></path>');
var IC_PLUS = svg('<path d="M12 5.500v13M5.500 12h13"></path>');
var IC_BACK = svg('<path d="M19 12H5"></path><path d="m11 6-6 6 6 6"></path>');
var IC_RELOAD = svg('<path d="M19.500 12a7.500 7.500 0 1 1-2.200-5.300"></path><path d="M19.500 4.500v3.500H16"></path>');

var D = {};                    // 읽어 온 것
var T = { on: false, root: null, fast: 0, slow: 0, pet: null, stuck: true };       // 스레드 화면
var P = { open: false, el: null, big: null, mini: null, more: { act: false, out: false }, closing: 0 };   // 체인 카드
var C = { ok: null, id: '', info: null, chat: null, run: null, files: [], local: [], trying: false };     // 고정 스레드(GET /api/assistant). ok: null 모름, false 백엔드에 없음
var W = { ok: null, st: null, frame: null, es: null, open: false, busy: false, dy: 0, wheel: 0 };      // 체인의 브라우저(GET /api/browser)
var rowEl = document.getElementById('row-agent'), barBtn = null;

// ── 때를 적는 법 ──────────────────────────────────────────────────────
function pad(n) { return (n < 10 ? '0' : '') + n; }
function sameDay(a, b) { return a.toDateString() === b.toDateString(); }
/* 말풍선 사이의 시각 구분: "오늘 오전 7:08", "어제 오후 3:00", "12월 1일 오전 9:00"(dots와 같은 꼴) */
function sepOf(at) {
  var d = new Date(at), n = new Date(), y = new Date(n.getTime() - 86400000), h = d.getHours();
  var day = sameDay(d, n) ? '오늘' : sameDay(d, y) ? '어제' : (d.getMonth() + 1) + '월 ' + d.getDate() + '일';
  return day + ' ' + (h < 12 ? '오전' : '오후') + ' ' + ((h % 12) || 12) + ':' + pad(d.getMinutes());
}
function ago(at) {
  var m = Math.max(0, Math.round((Date.now() - at) / 60000));
  return m < 1 ? '방금' : m < 60 ? m + '분 전' : m < 1440 ? Math.round(m / 60) + '시간 전' : Math.round(m / 1440) + '일 전';
}
/* 최근 활동의 작은 글씨: "12. 1. · 밤"(dots의 꼴. 올해가 아니면 앞에 해를 붙인다) */
function partOf(at) { var h = new Date(at).getHours(); return h < 5 ? '새벽' : h < 11 ? '아침' : h < 17 ? '낮' : h < 21 ? '저녁' : '밤'; }
function dateOf(at) {
  var d = new Date(at), y = d.getFullYear() === new Date().getFullYear() ? '' : d.getFullYear() + '. ';
  return y + (d.getMonth() + 1) + '. ' + d.getDate() + '. · ' + partOf(at);
}
function named(s) { return String(s || '').replace(/대화 에이전트/g, '체인'); }

/* 체인 카드의 저장소 절. 사용자가 02:40에 그 절을 캡처해 붙이며 "이것빼"라고 했다. 지우지 않고 꺼 둔다. true로 바꾸면 다시 나온다 */
var SHOW_STORES = false;

/* 경로 대신 제목(방향 세션 02:45). 화면에 나올 문서의 제목을 GET /api/meta?path=…&path=…로 한 번에 받아 둔다.
   받기 전과 못 받은 것은 파일 이름(.md를 뗀 것)을 쓴다. 활동 기록에 title이 오면 그것을 먼저 쓴다 */
var TITLES = {}, ASKED = {}, WANT = [];
function titleOf(path, given) {
  if (given) { return given; }
  if (!path) { return ''; }
  if (TITLES[path]) { return TITLES[path]; }
  if (!ASKED[path]) { ASKED[path] = 1; WANT.push(path); }
  return base(path).replace(/\.md$/, '');
}
function fetchTitles() {
  while (WANT.length) {
    (function (list) {
      api.get('/api/meta?' + list.map(function (p) { return 'path=' + encodeURIComponent(p); }).join('&')).then(function (r) {
        ((r && r.items) || []).forEach(function (m, i) {
          if (m && m.title && !m.locked) { TITLES[list[i]] = m.title; if (m.path) { TITLES[m.path] = m.title; } }
        });
        redraw();
      }, function () { /* 못 받으면 파일 이름 그대로 둔다 */ });
    })(WANT.splice(0, 40));
  }
}
/* 개인 기록 방(30_private)의 경로는 어디에도 보이지 않는다(방향 세션 02:45). 그런 줄은 통째로 뺀다 */
function privy(x) { return /30_private/.test([x.text, x.doc, x.detail, x.label, x.name, x.image, x.note].join(' ')); }
/* 글 속의 저장소 경로를 제목으로 바꾼다("이 문서를 승격해 줘: PJHmd/00. 인박스/….md" → 「제목」) */
var PATH_RE = /PJH(?:md|file|brain)\/[^\n]*?\.(?:md|png|jpe?g|webp|gif|pdf)/g;
function dePath(s) { return String(s || '').replace(PATH_RE, function (p) { return '「' + titleOf(p) + '」'; }); }
/* 바깥 AI의 이름. MCP로 붙은 쪽이 알린 이름에서 */
function outsider(who) { return /openai|chatgpt/i.test(who || '') ? 'ChatGPT' : /claude/i.test(who || '') ? 'Claude' : '바깥 AI'; }
/* 한 일 한 줄의 글. 경로가 든 줄은 제목으로, 바깥 AI의 질의는 "ChatGPT가 물어봄: …"으로 */
function actText(a) {
  var t = String(a.text || ''), at = t.indexOf(': ');
  var head = at >= 0 ? t.slice(0, at) : t, rest = at >= 0 ? t.slice(at + 2) : '';
  if (a.type === 'mcp') {
    var who = outsider(a.who);
    if (head === '브레인에 질의') { return who + '가 물어봄: ' + rest; }
    if (head === '문서 하나 읽기') { return who + '가 문서를 읽어 감: 「' + titleOf(a.doc || rest, a.title) + '」'; }
    if (head === '근거 사슬 보기') { return who + '가 근거 사슬을 봄: 「' + titleOf(a.doc || rest, a.title) + '」'; }
    return who + '에게 내줌: ' + dePath(rest);
  }
  if (a.type === 'promote' && /^본인의 말을 받아 적음/.test(t) && a.doc) {
    var n = rest ? rest.split(', ').length : 1;
    return '본인의 말을 받아 적음: 「' + titleOf(a.doc, a.title) + '」' + (n > 1 ? ' 외 ' + (n - 1) + '건' : '');
  }
  if (a.type === 'place' && a.doc && a.result === 'ok') { return 'PJH md 안의 자리로 옮김: 「' + titleOf(a.doc, a.title) + '」'; }
  if (a.doc && a.title && t.indexOf(a.doc) >= 0) { t = t.replace(a.doc, '「' + a.title + '」'); }      // 활동 기록에 title이 오면(백엔드가 더할 것)
  return dePath(t);
}

// ── 불러오기 ───────────────────────────────────────────────────────────
function get(key, url) {
  return api.get(url).then(function (r) { D[key] = r; redraw(); }, function () { /* 못 읽은 칸은 비워 둔다 */ });
}
function loadFast() {
  get('status', '/api/agent/status');
  get('dream', '/api/dream');
  if (T.on && W.ok !== false && !W.es) { loadWeb(); }      // 브라우저 칸이 닫혀 있는 동안은 상태만 읽는다(체인이 쓰기 시작하면 칸을 연다)
}
function loadSlow() {
  get('greet', '/api/greeting?wait=2500');
  get('brief', '/api/briefing');
  get('cands', '/api/candidates?status=candidate&limit=50');
  get('nudges', '/api/nudges');
  get('act', '/api/activity?limit=80&order=desc');
  if (C.ok) { loadConv(); }       // 대화 화면에서 이어 간 것도 스레드에 보이게
  else if (C.ok === null && !C.trying && T.on) { loadAssistant(); }      // 고정 스레드를 못 읽었으면 다시 읽어 본다
}
function loadCard() {
  get('runs', '/api/runs');
  get('images', '/api/images');
  get('cards', '/api/cards?limit=12');
  if (SHOW_STORES) { get('mcp', '/api/activity?type=mcp&limit=1&order=desc'); }
  get('made', '/api/activity?type=promote&limit=40&order=desc');        // 체인이 브레인에 쓴 위키 쪽과 받아 적은 메모
}
/* 도움 요청 띠도 같이 다시 본다(차례가 끝난 뒤에 띠가 나와야 한다. 모래상자 시험에서 찾음) */
function redraw() { if (T.on) { drawThread(); } if (P.open) { drawPop(); } faceAll(); drawNeed(); fetchTitles(); }

// ── 체인이 지금 무엇을 하는지 ─────────────────────────────────────────
function waiting() {
  var chats = ((S.st && S.st.chats) || []).filter(function (x) { return x.pending; }).length;
  return chats + (D.cands && D.cands.counts ? D.cands.counts.candidate || 0 : 0);
}
function nowOf() {
  var r = S.run, st = D.status && D.status.running, dr = D.dream && D.dream.running;
  if (C.run) { return { s: 'searching', t: '답하는 중', at: C.run.startedAt }; }
  if (r) { return { s: r.kind === 'chatWrite' ? 'writing' : 'searching', t: r.intake ? '저장하는 중' : '대화에서 일하는 중', at: r.startedAt }; }
  if (dr) { return { s: 'writing', t: '정리하는 중', at: dr.startedAt }; }
  if (st) { return { s: 'searching', t: (st.name || '일') + '하는 중', at: st.startedAt }; }
  if (waiting()) { return { s: 'awaiting', t: '승인을 기다리는 중' }; }
  return { s: 'idle', t: '' };
}
/* 마지막 활성 시간: 백엔드가 주는 lastActiveAt(agent/status, assistant)과 활동 기록, 실행 기록 가운데 가장 나중 */
function lastActive() {
  var t = Math.max((D.status && D.status.lastActiveAt) || 0, (C.info && C.info.lastActiveAt) || 0);
  var a = D.act && D.act.items && D.act.items[0], r = D.runs && D.runs.items && D.runs.items[0];
  if (a) { t = Math.max(t, a.at || 0); }
  if (r) { t = Math.max(t, (r.startedAt || 0) + (r.durationMs || 0)); }
  return t;
}
function faceAll() {
  var s = nowOf().s;
  [T.pet, P.big, P.mini].forEach(function (f) {
    if (f && f.state !== s && !(s === 'idle' && (f.state === 'done' || f.state === 'error'))) { f.set(s); }
  });
}
function mountPet(host, size, flat) {
  if (!window.ChainAgent || !host) { return Promise.resolve(null); }
  return window.ChainAgent.load().then(function () {
    if (!host.isConnected) { return null; }
    var o = { size: size, mode: ui.mode(), state: nowOf().s };
    if (flat) { var cfg = window.ChainAgent.config(); o.form = 'flat'; o.shape = cfg.shape; o.color = cfg.color; o.settle = 3; }
    return window.ChainAgent.mount(host, o);
  }, function () { return null; });
}

// ── 스레드: 체인이 먼저 한 말 ─────────────────────────────────────────
function setHtml(node, html) { if (node && node._h !== html) { node.innerHTML = html; node._h = html; return true; } return false; }
function li(inner, right) { return '<li><span class="cth-li">' + inner + '</span>' + (right || '') + '</li>'; }
function resultOf(a) {
  var cls = a.result === 'ok' ? 'st-ok' : a.result === 'fail' ? 'st-bad' : a.result === 'wait' ? 'st-heat' : 'st-rest';
  return a.resultName ? '<span class="st ' + cls + '">' + esc(a.resultName) + '</span>' : '';
}
/* 활동 한 줄. 대화에서 난 일은 그 대화로, 문서가 있으면 탐색으로 간다 */
function actLi(a) {
  var text = esc(named(actText(a)));
  var inner = a.chatId ? '<a class="lk" href="#/c/' + enc(a.chatId) + '">' + text + '</a>'
    : a.doc ? '<button type="button" class="lk" data-c="open" data-path="' + esc(a.doc) + '">' + text + '</button>' : text;
  return li(inner, resultOf(a));
}
/* 스레드에 올리는 한 일: 체인과 코드, 외부 AI가 한 것 가운데 뜻이 있는 것(방향 세션 01:58: "정리가 끝남, 승격 후보가 생김" 같은 것)과 받은 글.
   본인이 한 것(확정, 폐기, 되돌리기), 대화 안의 승인 요청과 그것이 지나간 것(그 대화에 있다), 브리핑(따로 한 말풍선),
   정리의 시작과 새 문서가 없던 정리는 뺀다 */
var MEANT = { intake: 1, dream: 1, candidate: 1, place: 1, promote: 1, mcp: 1, card: 1, image: 1 };
function meant(a) {
  if (!MEANT[a.type] || a.actor === 'me' || privy(a)) { return false; }
  if (a.type === 'dream' && (a.result === 'info' || a.result === 'skip')) { return false; }
  return !(a.type === 'mcp' && a.result !== 'ok');       // 바깥 AI에게 내주지 않은(거절한) 질의는 뺀다(방향 세션 02:45)
}
/* 시각 순서의 말 덩이. 한 일(최근 하루, 셋보다 적으면 최근 12건)은 20분 안에 이어진 것을 한 말풍선으로 묶는다. 브리핑은 만든 때에 한 말풍선 */
function groups() {
  /* 스레드에서 한 수집은 그 자리의 말풍선이 이미 보이므로 활동 기록의 같은 줄(받은 글)은 뺀다 */
  var mine = {};
  (C.local || []).forEach(function (x) { ((x.done && x.done.items) || []).forEach(function (it) { if (it.note) { mine[it.note] = 1; } }); });
  var acts = ((D.act && D.act.items) || []).filter(function (a) { return meant(a) && !(a.type === 'intake' && a.doc && mine[a.doc]); }), cut = Date.now() - 86400000;
  var recent = acts.filter(function (a) { return a.at >= cut; });
  acts = (recent.length >= 3 ? recent : acts.slice(0, 12)).reverse();
  var out = [], cur = null;
  acts.forEach(function (a) {
    if (cur && cur.kind === 'act' && a.at - cur.last <= 20 * 60000) { cur.items.push(a); cur.last = a.at; return; }
    cur = { kind: 'act', at: a.at, last: a.at, items: [a] };
    out.push(cur);
  });
  var b = D.brief;
  if (b && b.builtAt) { out.push({ kind: 'brief', at: b.builtAt }); }
  /* 고정 스레드의 본인 말과 체인의 답, 지금 도는 답. "지금" 말풍선(인사말과 확인할 것)은 맨 아래에 두되,
     인사말을 쓴 뒤에 주고받은 말이 있으면 인사말을 쓴 때에 둔다(새 인사말이 오면 다시 맨 아래로 간다) */
  var msgs = (C.chat && C.chat.messages) || [], lastMsg = 0;
  msgs.forEach(function (m) { out.push({ kind: m.role === 'user' ? 'me' : 'ans', at: m.at || 0, m: m }); lastMsg = Math.max(lastMsg, m.at || 0); });
  (C.local || []).forEach(function (x) { out.push({ kind: 'in', at: x.at || 0, x: x }); lastMsg = Math.max(lastMsg, x.at || 0); });      // 스레드에서 한 수집
  if (C.run) { out.push({ kind: 'live', at: Date.now() }); lastMsg = Date.now(); }
  var g = D.greet;
  out.push({ kind: 'now', at: g && g.at && lastMsg > g.at ? g.at : Infinity });
  return out.sort(function (x, y) { return x.at === y.at ? 0 : x.at < y.at ? -1 : 1; });
}
/* ── 고정 스레드의 말(방향 세션 02:45의 약속 A) ── */
/* 답의 마크다운. 출처 꼬리표는 번호 조각으로, [일반 지식]은 작은 글씨로, 개인 기록 방의 경로는 보이지 않게 */
function linkOf(target, label) {
  if (/^https?:\/\//i.test(target)) { return '<a class="lk" href="' + esc(target) + '" target="_blank" rel="noopener">' + label + '</a>'; }
  if (/30_private/.test(target)) { return label; }
  return '<button type="button" class="lk" data-c="open" data-path="' + esc(target) + '">' + label + '</button>';
}
function mdAnswer(text, tags) {
  var s = String(text || '').replace(/```json[\s\S]*$/, '');       // 흐르는 동안 끝에 붙는 JSON 블록은 그리지 않는다
  (tags || []).forEach(function (t) { if (t && t.tag) { s = s.split(t.tag).join('\u0012' + (t.n || '') + '\u0013'); } });
  s = s.replace(/\[일반 지식\]/g, '\u0014').replace(/\[[^\]\n]*30_private[^\]\n]*\]/g, '\u0015').replace(/\S*30_private\/\S+/g, '\u0015');
  var html = window.PJHMd ? window.PJHMd.render(s, { link: linkOf }) : '<p>' + esc(s).replace(/\n/g, '<br>') + '</p>';
  return html.replace(/\u0012(\d*)\u0013/g, function (m0, n) { return n ? '<span class="cite">' + n + '</span>' : ''; })
    .replace(/\u0014/g, '<span class="cth-gk">일반 지식</span>').replace(/\u0015/g, '<span class="cth-gk">개인 기록</span>');
}
/* 출처: 번호와 제목. 웹은 새 탭, 문서는 탐색에서. 잠긴 것(개인 기록)은 뺀다 */
function srcHtml(list, pages) {
  var out = (list || []).filter(function (s) { return s && !s.locked && !/30_private/.test((s.path || '') + (s.ref || '')); }).slice(0, 6).map(function (s) {
    /* 브라우저로 다시 읽은 웹 출처(from: "browser")는 "도메인 · 브라우저로 읽음"(방향 세션 03:10) */
    var name = s.web ? (s.from === 'browser' ? (s.domain || s.url || '') + ' · 브라우저로 읽음' : (s.domain ? s.domain + ' · ' : '') + (s.title || s.url || '')) : (s.title || titleOf(s.path) || s.ref || '');
    var inner = '<span class="cite">' + esc(s.n) + '</span><span class="clip">' + esc(name) + '</span>';
    return s.web && s.url ? '<a class="cth-src" href="' + esc(s.url) + '" target="_blank" rel="noopener" title="' + esc(s.title || s.url) + '">' + inner + '</a>'
      : '<button type="button" class="cth-src" data-c="open" data-path="' + esc(s.path || '') + '">' + inner + '</button>';
  });
  (pages || []).slice(0, 4).forEach(function (p) {      // 체인이 브라우저로 본 쪽(done.browser.pages)
    if (p && p.url && out.some(function (h) { return h.indexOf('href="' + esc(p.url) + '"') >= 0; })) { return; }      // 출처에 이미 있는 쪽은 한 번만
    if (p && p.url) { out.push('<a class="cth-src" href="' + esc(p.url) + '" target="_blank" rel="noopener">' + IC_COMPASS + '<span class="clip">' + esc(p.title || p.url) + '</span></a>'); }
  });
  return out.length ? '<div class="cth-srcs">' + out.join('') + '</div>' : '';
}
function meHtml(m) {
  var t = m.text || (m.approve ? '승인한다. 계획대로 해 줘.' : '');
  return '<div class="me"><div class="bubble cth-mine">' + esc(t).replace(/\n/g, '<br>') + (m.attach && m.attach.length ? '<span class="cth-att">첨부 ' + m.attach.length + '개</span>' : '') + '</div></div>';
}
/* 스레드에서 한 수집: 본인이 보낸 주소와 파일(같이 적은 말은 대화의 말풍선으로 따로 나온다), 저장한 결과. 도는 동안에는 지금 단계 */
function inHtml(x) {
  var shown = x.said ? (x.urls || []).join('\n') : x.text || '';
  var me = (shown ? esc(shown).replace(/\n/g, '<br>') : '') + ((x.files || []).length ? '<span class="cth-files-in">' + x.files.map(function (f) { return '<span class="cth-file">' + esc(f.name) + ' · ' + esc(f.info) + '</span>'; }).join('') + '</span>' : '');
  var res;
  if (!x.done) {
    var last = (x.steps || [])[(x.steps || []).length - 1];
    res = '<p class="cth-st"><span class="cth-dot" aria-hidden="true"></span>' + esc((last && last.text) || '저장하는 중') + ' <span data-clock="' + x.at + '"></span></p>';
  } else if (!(x.done.items || []).length) {
    res = '<p>저장하지 못했어요' + (x.done.error ? ': ' + esc(x.done.error) : '') + '</p>';
  } else {
    res = '<p>' + (x.said ? '저장하고 같이 적은 말을 체인에게 보냈어요.' : '저장했어요.') + '</p><ul class="cth-list">' + x.done.items.map(function (it) {
      var bad = it.kind === '실패', name = it.title || (it.note ? base(it.note).replace(/\.md$/, '') : '') || '이름 없음';
      var inner = bad ? esc('저장하지 못함' + (it.failed ? ': ' + it.failed : '')) : it.note ? '<button type="button" class="lk" data-c="open" data-path="' + esc(it.note) + '">' + esc(name) + '</button>' : esc(name);
      return li(inner, '<span class="st ' + (bad ? 'st-bad' : 'st-ok') + '">' + (bad ? '안 됨' : esc(it.kind || '저장')) + '</span>');
    }).join('') + '</ul>' + (x.note ? '<p class="cth-sub">' + esc(x.note) + '</p>' : '');
  }
  return (me ? '<div class="me"><div class="bubble cth-mine">' + me + '</div></div>' : '') + '<div class="cth-b">' + res + '</div>';
}
/* 체인의 답. 승인이 필요한 차례, 그림, 쓴 것 같은 복잡한 것은 한 줄로 알리고 "대화에서 보기"로 넘긴다 */
function answerHtml(m) {
  var notes = [];
  if (m.ok === false) { notes.push('끝내지 못했어요'); }
  if (m.request) { notes.push('승인이 필요한 일이 있어요'); }
  if (m.images && m.images.length) { notes.push('그림 ' + m.images.length + '장을 만들었어요'); }
  if (m.write && m.write.changed) { notes.push('브레인에 썼어요'); }      // 자동 모드에서는 쓰는 차례가 늘 열려 있어 write가 와도 바뀐 것이 없을 수 있다(write.changed)
  var tail = notes.length ? '<p class="cth-more">' + esc(notes.join(' · ')) + ' · <a class="lk" href="#/c/' + enc(C.id) + '">대화에서 보기</a></p>' : '';
  /* 경고(done.warn): 웹이나 브라우저에서 읽은 차례라 브레인에 쓴 것을 코드가 되돌렸을 때, 했다는 말과 달리 바뀐 것이 없을 때 등. 대화 화면과 같은 모양 */
  if (m.warn) { tail = '<div class="warn"><span>' + esc(dePath(m.warn)).replace(/\S*30_private\/\S+/g, '개인 기록') + '</span></div>' + tail; }
  var body = m.answer ? '<div class="answer">' + mdAnswer(m.answer, m.tags) + '</div>' : m.ok === false ? '<p>' + esc(dePath(m.error || '답을 끝내지 못했어요')).replace(/\S*30_private\/\S+/g, '개인 기록') + '</p>' : '';
  return '<div class="cth-b cth-ans">' + body + srcHtml(m.sources, m.browser && m.browser.pages) + tail + '</div>';
}
/* 지금 도는 답: 무엇을 하는지 한 줄(도구), 흘러오는 글 */
function toolLine(t) {
  var what = t.url || (t.path ? titleOf(t.path) : '') || t.text || '';
  if (/30_private/.test(what + (t.path || ''))) { what = '개인 기록'; }
  return (t.tag || t.tool || '일하는 중') + (what ? ' · ' + what : '');
}
function liveHtml() {
  var r = C.run;
  if (r.done && r.done.ok !== false) { return answerHtml(r.done); }
  var last = r.tools[r.tools.length - 1];
  var st = r.queued ? '차례를 기다리는 중' : last && last.state === 'now' ? toolLine(last) : r.text ? '' : '생각하는 중';
  return '<div class="cth-b cth-ans is-live">' + (st ? '<p class="cth-st"><span class="cth-dot" aria-hidden="true"></span>' + esc(st) + ' <span data-clock="' + r.startedAt + '"></span></p>' : '') +
    (r.text ? '<div class="answer">' + mdAnswer(r.text) + '</div>' : '') + '</div>';
}
/* 고정 스레드를 읽는다. 백엔드에 없으면(404) C.ok = false로 두고 예전처럼 새 대화로 보낸다 */
function loadAssistant() {
  return api.get('/api/assistant').then(function (r) {
    if (!r || !r.chatId) { C.ok = false; redraw(); return; }
    C.ok = true;
    C.info = r;
    if (C.id !== r.chatId) { C.id = r.chatId; loadLocal(); }
    PJH.chain.chatId = r.chatId;
    if (r.browser && W.ok === null) { loadWeb(); }
    return loadConv();
  }, function (err) { C.ok = err && err.status === 404 ? false : C.ok; redraw(); });
}
function loadConv(force) {
  if (!C.id || (C.run && !force)) { return Promise.resolve(); }
  var id = C.id;
  return api.get('/api/chats/' + encodeURIComponent(id)).then(function (c) {
    if (C.id !== id) { return; }      // 그사이 다른 대화로 바뀌었으면 늦게 온 답은 버린다
    C.chat = c;
    redraw();
  }, function () { /* 앞의 것을 그대로 둔다 */ });
}
/* 스레드에서 보낸다(POST /api/chats/:id/messages). 흐름은 app.js의 대화 화면과 같은 줄(start, tool, tool_done, delta, done)이다 */
var painting = 0;
function paint() { if (!painting) { painting = requestAnimationFrame(function () { painting = 0; redraw(); }); } }
/* attach: 수집한 것([{ note, file }]). 같이 적은 말에 달아 보낸다 */
function sayHere(text, attach) {
  if (C.run || S.run) { ui.toast('체인이 일하는 중입니다. 끝난 뒤에 보내 주세요.'); return; }
  var run = C.run = { text: '', tools: [], startedAt: Date.now(), done: null, queued: 0, started: false };
  if (W.helped === 'thread') { W.helped = ''; }      // 새 차례가 시작되면 "계속하기"는 거둔다
  if (!C.chat) { C.chat = { id: C.id, messages: [] }; }
  C.chat.messages.push({ role: 'user', at: Date.now(), text: text, attach: attach || undefined });
  T.stuck = true;
  redraw();
  var body = { text: text }, set = S.st && S.st.settings;
  if (attach && attach.length) { body.attach = attach; }
  if (set && set.web !== undefined) { body.web = set.web !== false; }
  api.stream('/api/chats/' + encodeURIComponent(C.id) + '/messages', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }, function (e) {
    if (e.type === 'queued') { run.queued = e.waiting || 1; }
    else if (e.type === 'start') { if (run.started) { run.text = ''; run.tools = []; } run.started = true; run.queued = 0; }
    else if (e.type === 'turn') { run.text = ''; }
    else if (e.type === 'tool') {
      run.tools.push({ id: e.id, tag: e.tag, tool: e.tool, text: e.text || '', url: e.url || '', path: e.path || '', state: 'now' });
      if (isBrowserTool(e)) { openWeb(); }      // 체인이 브라우저를 쓰기 시작했다
    }
    else if (e.type === 'tool_done') { run.tools.forEach(function (t) { if (t.id === e.id) { t.state = 'done'; } }); }
    else if (e.type === 'delta') { run.text += e.text || ''; }
    else if (e.type === 'done') { run.done = e; }
    paint();
  }).catch(function (err) { ui.toast(err.message); }).then(function () {
    return loadConv(true);
  }).then(function () {
    C.run = null;
    T.stuck = true;
    redraw();
  });
}
function bubbleOf(g) {
  if (g.kind === 'brief') {
    var b = D.brief, c = b.counts || {};
    return '<div class="cth-b"><p>브리핑을 새로 만들었어요. 정의 문서 ' + (c.me || 0) + '건, 확정한 결정 ' + (c.decisions || 0) + '건, 검증된 위키 ' + (c.wiki || 0) + '건을 넣었고 ' +
      esc(num(b.tokens || 0)) + '토큰이에요.' + (c.wikiDraft ? ' 미검증 위키 ' + c.wikiDraft + '건은 넣지 않았어요.' : '') + '</p>' +
      '<p class="cth-more"><a class="lk" href="#/monitor/brief">브리핑 보기</a></p></div>';
  }
  var n = g.items.length;
  return '<div class="cth-b"><p>' + (n > 1 ? '이 무렵에 ' + n + '가지 일을 했어요.' : '이 일을 했어요.') + '</p><ul class="cth-list">' + g.items.map(actLi).join('') + '</ul></div>';
}
/* 지금: 상황 인사말(AI가 쓴 한 줄)과 내 확인이 필요한 것 */
function nowBubble() {
  var g = D.greet, items = [];
  ((S.st && S.st.chats) || []).filter(function (x) { return x.pending; }).slice(0, 3).forEach(function (x) {
    items.push(li('<a class="lk" href="#/c/' + enc(x.id) + '">승인을 기다리는 대화 · ' + esc(x.title || '대화') + '</a>'));
  });
  var c = D.cands && D.cands.counts ? D.cands.counts.candidate || 0 : 0;
  if (c) { items.push(li('<a class="lk" href="' + (PJH.REVIEW_PAGE ? '#/review' : '#/monitor') + '">승격 후보 <b>' + c + '건</b>이 확정을 기다려요</a>')); }
  var inbox = S.st && S.st.counts ? S.st.counts.mdInbox || 0 : 0;
  if (inbox && PJH.REVIEW_PAGE) { items.push(li('<a class="lk" href="#/review">인박스에 검토 대기 <b>' + inbox + '건</b>이 있어요</a>')); }
  var nd = D.nudges;
  if (nd && nd.enabled !== false) {
    (nd.items || []).forEach(function (x) {
      if (x.id === 'pending' || !x.count) { return; }
      var href = x.id === 'staleInbox' ? '#/explore/' + enc('PJHmd/00. 인박스') : x.id === 'drafts' ? '#/explore' : '#/monitor';
      items.push(li('<a class="lk" href="' + href + '">' + esc(x.title || '') + ' <b>' + x.count + '건</b></a>'));
    });
  }
  var h = '<div class="cth-b is-now">';
  if (g && g.text) {
    h += '<p class="cth-lead">' + esc(g.text) + '</p>' + (g.sub ? '<p class="cth-sub">' + esc(g.sub) + '</p>' : '') +
      (g.action && g.action.href ? '<p class="cth-more"><a class="lk" href="' + esc(g.action.href) + '">' + esc(g.action.label || '열기') + '</a></p>' : '');
  }
  h += items.length ? '<p>확인해 줄 것이 있어요.</p><ul class="cth-list">' + items.join('') + '</ul>' : '<p>지금 확인해 줄 것은 없어요.</p>';
  return h + '</div>';
}
function drawThread() {
  if (!T.root) { return; }
  var msgs = T.root.querySelector('#cth-msgs'), now = nowOf(), prev = 0;
  var h = '<p class="cth-note">' + (C.ok === true ? '체인이 먼저 알린 것과 주고받은 말이 여기에 쌓여요. 주소나 파일은 저장한 뒤에 같이 적은 말에 답해요. 승인이 필요한 일은 대화에서 이어 가요.'
    : C.ok === false ? '이 서버에는 체인 스레드가 없어요. 체인이 활동 기록과 알림을 모아 먼저 알리고, 아래에 쓰면 새 대화로 보내요.'
    : '체인 스레드를 불러오는 중이에요.') + '</p>';
  /* 시각 구분은 앞의 것과 10분 넘게 떨어졌거나 날이 바뀌었을 때만 넣는다(주고받은 말 사이마다 넣지 않게). "지금" 말풍선에는 늘 붙인다 */
  groups().forEach(function (g) {
    if (g.kind === 'now') {
      h += '<p class="cth-time">' + (g.at !== Infinity ? esc(sepOf(g.at)) : now.at && !C.run ? '지금 · ' + esc(now.t) + ' <span data-clock="' + now.at + '"></span>' : '지금') + '</p>' + nowBubble();
      prev = g.at === Infinity ? Date.now() : g.at;
      return;
    }
    if (g.kind !== 'live' && (!prev || g.at - prev >= 10 * 60000 || !sameDay(new Date(prev), new Date(g.at)))) { h += '<p class="cth-time">' + esc(sepOf(g.at)) + '</p>'; }
    prev = g.kind === 'act' ? g.last : g.at;
    h += g.kind === 'me' ? meHtml(g.m) : g.kind === 'ans' ? answerHtml(g.m) : g.kind === 'live' ? liveHtml() : g.kind === 'in' ? inHtml(g.x) : bubbleOf(g);
  });
  var near = T.stuck || (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 160);
  if (setHtml(msgs, h) && near) { window.scrollTo(0, document.documentElement.scrollHeight); T.stuck = false; }
}

/* 스레드 화면. app.js의 showPage가 부른다(#/chain) */
function threadPage(root) {
  T.on = true;
  T.root = root;
  T.stuck = true;
  W.open = false;
  root.innerHTML = '<div class="cth-wrap" id="cth-wrap">' +
    '<section class="cth" aria-label="체인">' +
      '<div class="cth-top"><div class="cth-pet"><button type="button" class="cth-face" id="cth-face" aria-haspopup="dialog" aria-controls="cpo" aria-expanded="false" aria-label="체인 카드 열기" title="체인"><span class="cth-face-in" id="cth-face-in"></span></button>' +
        '<span class="cth-tag">체인</span></div>' +
        '<button type="button" class="btn-ic cth-webbtn" id="cth-webbtn" data-w="toggle" aria-controls="cbr" aria-expanded="false" aria-label="체인의 브라우저" title="체인의 브라우저" hidden>' + IC_PANEL + '</button></div>' +
      '<div class="cth-msgs" id="cth-msgs" aria-live="polite"></div>' +
      '<div class="cth-dock"><button type="button" class="cth-down" id="cth-down" aria-label="맨 아래로" title="맨 아래로" hidden>' + IC_DOWN + '</button>' +
        '<div class="cbr-need" id="cth-need" role="status" hidden></div>' +
        /* 붙인 파일(붙여 넣기, 끌어 놓기, + 단추). 보내면 먼저 수집하고 같이 적은 말에 첨부로 단다 */
        '<div class="cth-files" id="cth-files" hidden></div>' +
        '<form class="cth-in" id="cth-form"><label class="sr-only" for="cth-q">체인에게 보낼 말</label>' +
        '<button type="button" class="btn-ic" data-c="attach" aria-label="파일 붙이기" title="파일 붙이기">' + IC_PLUS + '</button>' +
        '<input type="file" id="cth-file" multiple hidden>' +
        '<textarea id="cth-q" rows="1" placeholder="체인에게 메시지 보내기"></textarea>' +
        (window.PJHLive ? '<button type="button" class="btn-ic" data-c="call" title="통화하기: GPT Live로 말로 묻고 목소리로 듣습니다" aria-label="통화하기">' + IC_LIVE + '</button>' : '') +
        '<button type="submit" class="send" aria-label="체인에게 보내기">' + IC_UP + '</button></form></div>' +
    '</section>' +
    /* 체인의 브라우저(오른쪽 칸). 열기 전에는 감춰 둔다 */
    '<aside class="cbr" id="cbr" aria-label="체인의 브라우저" hidden></aside></div>';      // 안은 webBox()가 만든 상자 하나를 옮겨 붙인다
  var q = root.querySelector('#cth-q');
  root.querySelector('#cth-form').addEventListener('submit', function (ev) { ev.preventDefault(); send(q.value); });
  q.addEventListener('input', function () { q.style.height = 'auto'; q.style.height = Math.min(120, q.scrollHeight) + 'px'; });
  q.addEventListener('keydown', function (ev) { if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing && ev.keyCode !== 229) { ev.preventDefault(); send(q.value); } });
  root.querySelector('#cth-face').addEventListener('click', function () { if (P.open) { closePop(true); } else { openPop(); } });
  root.querySelector('#cth-down').addEventListener('click', function () { window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'smooth' }); });
  /* 말풍선 속 문서 줄을 누르면 탐색에서 연다. 입력 칸의 GPT Live 단추(data-c="call")도 여기서 받는다 */
  root.querySelector('.cth').addEventListener('click', function (ev) {
    var b = ev.target.closest('[data-c="open"], [data-c="call"], [data-c="attach"], [data-c="unfile"]');
    if (!b) { return; }
    var c = b.getAttribute('data-c');
    if (c === 'call') { call(); }
    else if (c === 'attach') { root.querySelector('#cth-file').click(); }
    else if (c === 'unfile') { C.files.splice(Number(b.getAttribute('data-i')), 1); drawFiles(); }
    else { ui.openPath(b.getAttribute('data-path')); }
  });
  /* 파일 붙이기: + 단추, 붙여 넣기, 끌어 놓기 */
  var picker = root.querySelector('#cth-file');
  picker.addEventListener('change', function () { addFiles(picker.files); picker.value = ''; });
  q.addEventListener('paste', function (ev) {
    var fs = [].slice.call((ev.clipboardData && ev.clipboardData.files) || []);
    if (fs.length) { ev.preventDefault(); addFiles(fs); }
  });
  var cth = root.querySelector('.cth');
  cth.addEventListener('dragover', function (ev) { if (ev.dataTransfer && [].indexOf.call(ev.dataTransfer.types || [], 'Files') >= 0) { ev.preventDefault(); } });
  cth.addEventListener('drop', function (ev) { if (ev.dataTransfer && ev.dataTransfer.files && ev.dataTransfer.files.length) { ev.preventDefault(); addFiles(ev.dataTransfer.files); } });
  C.files = [];
  wireWeb(root);
  if (T.pet) { T.pet.destroy(); T.pet = null; }
  /* 캐릭터는 단추 안의 칸에 붙인다(캐릭터가 자기 칸에 role="img"를 달기 때문에 단추에 바로 붙이면 단추가 아니게 된다) */
  mountPet(root.querySelector('#cth-face-in'), 56).then(function (p) { if (p && T.on && root.isConnected) { T.pet = p; } else if (p) { p.destroy(); } });
  drawThread();
  loadAssistant();
  loadWeb();
  loadFast();
  loadSlow();
  clearInterval(T.fast);
  clearInterval(T.slow);
  T.fast = setInterval(function () { loadFast(); redraw(); }, 3000);
  T.slow = setInterval(loadSlow, 20000);
  if (window.matchMedia('(min-width: 820px)').matches) { setTimeout(function () { if (T.on) { q.focus({ preventScroll: true }); } }, 80); }
  markRow();
}
threadPage.title = '체인';
function leaveThread() {
  if (!T.on) { return; }
  T.on = false;
  clearInterval(T.fast);
  clearInterval(T.slow);
  if (T.pet) { T.pet.destroy(); T.pet = null; }
  stopWeb();
  W.open = false;
  T.root = null;
  closePop(false);
}

// ── 체인의 브라우저(방향 세션 02:45의 약속 B. 02:50에 제어권과 로그인, 03:10에 도움 요청·다른 사이트·대화 화면의 탭을 더함) ──
/* GET /api/browser → { on, running, url, title, busy, controller: "chain"|"me", at, sites: [{ id, name, loggedIn }], need }.
   GET /api/browser/stream(text/event-stream)의 state(위와 같은 꼴)와 frame({ data: base64 jpeg, w, h, at }). 붙으면 지금 상태와 마지막 화면이 먼저 온다.
   실시간 화면은 서버의 본 서버(Tailscale 안)에서만 나온다. 백엔드에 없으면(404) 칸과 단추를 감춘다.
   상자 하나(webBox)를 만들어 두고 체인 스레드의 오른쪽 칸(#cbr)이나 대화 화면 작업 칸의 "브라우저" 탭
   (app.js가 #pane-web을 만들고 PJH.chainBrowser.mountIn을 부른다)에 옮겨 붙인다. 보이지 않게 되면 화면 받기를 끊는다.
   제어권을 가져오면 화면 위의 누르기·스크롤·키 입력을 프레임 픽셀 좌표로 바꿔 POST /api/browser/input으로 보낸다.
   로그인할 때 비밀번호를 칠 수 있으므로 입력한 글자는 화면 어디에도 보이거나 남기지 않는다(미리 보기, 로그, localStorage 모두).
   글자는 보이지 않는 입력 칸에 잠깐 들어왔다가 바로 보내고 지운다.
   도움 요청: 사람 확인이나 로그인 벽에서 체인이 멈추면 상태에 need: { reason: "captcha"|"login"|"blocked", url, site, at }가 온다.
   아래 줄을 "체인이 도움을 요청합니다 · …"로 바꾸고 제어권 단추를 강조하고, 대화에 한 줄 띠를 둔다.
   내가 도와준 뒤 체인에게 돌려주면 띠에 "계속하기" 칩이 생긴다(누르면 "계속해"를 보낸다) */
var NEED = { captcha: '사람 확인이 필요해요', login: '로그인이 필요해요', blocked: '페이지가 막혔어요' };
function needText(n) { return '체인이 도움을 요청합니다 · ' + (NEED[n && n.reason] || '도움이 필요해요') + (n && n.reason === 'login' && n.site ? ' (' + n.site + ')' : ''); }
function webEl(id) { return W.box && W.box.querySelector('#' + id); }
function isMe() { return !!(W.st && W.st.controller === 'me'); }
/* 체인의 브라우저 도구: 흐름의 tool은 mcp__chain__browser_open 같은 이름이고 tag는 "브라우저"다(app/API.md) */
function isBrowserTool(t) { return /(^|_)browser_/i.test((t && t.tool) || '') || /브라우저/.test((t && t.tag) || ''); }
/* 이 대화에서 체인이 브라우저를 썼는지(지금 도는 차례의 도구, 지난 답의 browser, 지난 차례의 도구) */
function usedIn(chat, run) {
  if (W.ok === false) { return false; }      // 아직 모르면(null) 도구 줄로 판단한다. 체인이 브라우저 도구를 썼으면 브라우저가 있는 서버다
  if (((run && run.tools) || []).some(isBrowserTool)) { return true; }
  return ((chat && chat.messages) || []).some(function (m) {
    return (m.browser && ((m.browser.pages && m.browser.pages.length) || m.browser.need)) || (m.tools || []).some(isBrowserTool);
  });
}
function chatInvolved() { return S.view === 'chat' && usedIn(S.chat, S.run && S.run.chatId === S.chatId ? S.run : null); }
function loadWeb() {
  return api.get('/api/browser').then(function (r) {
    var first = W.ok !== true;
    W.ok = true;
    seenWeb(r);
    if (first && ui.repane) { ui.repane(); }      // 대화 화면의 작업 칸에 "브라우저" 탭이 생길 수 있다
  }, function (err) {
    if (err && err.status === 404) { W.ok = false; }
    drawWeb();
  });
}
/* 새 상태. 체인이 브라우저를 쓰기 시작하면(busy가 켜지면) 스레드의 칸을 저절로 연다. 도움 요청이 새로 오면 대화 화면의 작업 칸도 다시 그린다 */
function seenWeb(st) {
  if (st && typeof st === 'object') { W.st = st; }
  var busy = !!(W.st && W.st.busy && W.st.controller !== 'me'), need = !!(W.st && W.st.need);
  if (busy && !W.busy && T.on && !W.open) { openWeb(); }
  W.busy = busy;
  drawWeb();
  if (need && !W.hadNeed && S.view === 'chat' && ui.repane) { ui.repane(); }
  W.hadNeed = need;
  if (P.open) { drawPop(); }
}
function streamWeb() {
  if (W.es || typeof window.EventSource !== 'function' || W.ok === false) { return; }
  var es = W.es = new window.EventSource('/api/browser/stream');
  function gone() { if (!W.box || !W.box.isConnected) { stopWeb(); drawNeed(); return true; } return false; }
  es.addEventListener('state', function (ev) { if (gone()) { return; } try { W.ok = true; seenWeb(JSON.parse(ev.data)); } catch (err) { /* 읽지 못한 줄은 넘긴다 */ } });
  es.addEventListener('frame', function (ev) {
    if (gone()) { return; }
    var f = null;
    try { f = JSON.parse(ev.data); } catch (err) { return; }
    var img = webEl('cbr-img');
    if (!f || !f.data || !img) { return; }
    W.frame = { w: f.w || 0, h: f.h || 0, at: f.at || Date.now() };
    img.src = 'data:image/jpeg;base64,' + f.data;
    drawWeb();
  });
  es.onerror = function () { if (es.readyState === 2) { if (W.es === es) { W.es = null; } drawWeb(); } };
}
function stopWeb() { if (W.es) { W.es.close(); W.es = null; } W.frame = null; }
/* 상자를 그 자리에 붙인다. inPane: 대화 화면의 작업 칸(닫기 단추는 작업 칸의 것을 쓴다) */
function mountWeb(host, inPane) {
  var b = webBox();
  if (b.parentNode !== host) { host.appendChild(b); }
  b.classList.toggle('in-pane', !!inPane);
  streamWeb();
  drawWeb();
  /* 작업 칸은 다시 그릴 때마다 상자를 떼었다 붙인다. 내가 치던 중이었으면 입력 칸에 초점을 되돌린다 */
  if (isMe() && Date.now() - (W.typedAt || 0) < 5000) { focusKeys(); }
}
function openWeb() {
  if (!T.root || W.ok === false) { return; }
  W.open = true;
  var aside = T.root.querySelector('#cbr');
  aside.hidden = false;
  T.root.querySelector('#cth-wrap').classList.add('has-web');
  mountWeb(aside, false);
}
/* 닫으면 화면 받기를 끊고, 내가 제어하던 중이면 체인에게 돌려준다 */
function closeWeb() {
  if (!T.root) { return; }
  W.open = false;
  T.root.querySelector('#cbr').hidden = true;
  T.root.querySelector('#cth-wrap').classList.remove('has-web');
  stopWeb();
  if (isMe()) { control('chain'); }
  drawWeb();
}
function webBox() {
  if (W.box) { return W.box; }
  var b = W.box = document.createElement('div');
  b.className = 'cbr-box';
  b.innerHTML =
    '<div class="cbr-h"><span class="cbr-tab">' + IC_COMPASS + '<b>체인의 브라우저</b></span><span class="cbr-url clip" id="cbr-url"></span>' +
      /* 앞 페이지로, 다시 읽기(input의 back, reload). 내가 제어하는 동안만 보인다 */
      '<button type="button" class="btn-ic cbr-nav" data-w="back" aria-label="앞 페이지로" title="앞 페이지로">' + IC_BACK + '</button>' +
      '<button type="button" class="btn-ic cbr-nav" data-w="reload" aria-label="다시 읽기" title="다시 읽기">' + IC_RELOAD + '</button>' +
      '<button type="button" class="btn-ic cbr-x" data-w="close" aria-label="브라우저 칸 닫기" title="닫기">' + ui.IC.x + '</button></div>' +
    /* 탭 줄(사용자 04:00: "이런식으로 탭이 있는게 좋지 않을까..? 필요할때마다 열게"). Chrome처럼 탭마다 제목과 닫기, 끝에 새 탭(+).
       체인이 연 탭에는 작은 고양이 표시. 많으면 줄 안에서 옆으로 구른다 */
    '<div class="cbr-tabs" id="cbr-tabs" role="tablist" aria-label="체인의 브라우저 탭"></div>' +
    /* 새 탭: 주소를 넣으면 새 탭으로 열고 제어권을 가져온다(목록에 없는 사이트에 로그인할 때도 여기로. 예: 학교 도서관 논문 DB) */
    '<form class="cbr-newtab" id="cbr-newtab" hidden><label class="sr-only" for="cbr-newtab-url">새 탭에서 열 주소</label>' +
      '<input id="cbr-newtab-url" type="text" inputmode="url" placeholder="주소를 넣으면 새 탭으로 열어요" autocomplete="off" spellcheck="false">' +
      /* 로그인할 곳이면 그 사이트를 "로그인한 곳"으로 적고(체인은 거기서 링크 이동과 읽기만) 제어권을 가져온다. 그냥 둘러볼 주소는 login: false */
      '<label class="cbr-newtab-login"><input type="checkbox" id="cbr-newtab-login">로그인할 곳</label>' +
      '<button type="submit" class="cbr-login">열기</button><button type="button" class="btn-ic" data-w="newtab-x" aria-label="새 탭 열기 그만두기" title="그만두기">' + ui.IC.xs + '</button></form>' +
    /* 로그인 상태 */
    '<div class="cbr-sites"><span class="cbr-sitelist" id="cbr-sitelist"></span></div>' +
    '<div class="cbr-view"><div class="cbr-screen" id="cbr-screen" hidden><img id="cbr-img" alt="체인의 브라우저 화면" draggable="false">' +
      '<textarea class="cbr-keys" id="cbr-keys" aria-label="브라우저에 입력" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" tabindex="-1"></textarea></div>' +
      '<p class="cbr-empty" id="cbr-empty"></p></div>' +
    '<div class="cbr-f" id="cbr-f" aria-live="polite"></div>';
  var screen = b.querySelector('#cbr-screen'), keys = b.querySelector('#cbr-keys');
  b.addEventListener('click', function (ev) {
    var x = ev.target.closest('[data-w]');
    if (!x) { return; }
    var w = x.getAttribute('data-w');
    if (w === 'close') { if (W.sheet && W.sheet.contains(x)) { closeSheet(); } else { closeWeb(); } }
    else if (w === 'take') { control('me'); }
    else if (w === 'give') { control('chain'); }
    else if (w === 'login') { login({ site: x.getAttribute('data-site') }); }
    else if ((w === 'back' || w === 'reload') && isMe()) { webInput({ type: w }); }
    else if (w === 'tab' && x.getAttribute('data-id') && !x.closest('.cbr-t').classList.contains('is-on')) { tabCall('/api/browser/tab', x.getAttribute('data-id'), '탭을 바꾸지 못했어요'); }
    else if (w === 'tabx') { tabCall('/api/browser/tab/close', x.getAttribute('data-id'), '탭을 닫지 못했어요'); }
    else if (w === 'newtab') { var f = b.querySelector('#cbr-newtab'); f.hidden = false; f.querySelector('input').focus(); }
    else if (w === 'newtab-x') { var f2 = b.querySelector('#cbr-newtab'); f2.querySelector('input').value = ''; f2.hidden = true; }
  });
  b.querySelector('#cbr-newtab').addEventListener('submit', function (ev) {
    ev.preventDefault();
    var i = b.querySelector('#cbr-newtab-url'), u = i.value.trim();
    if (!u) { i.focus(); return; }
    if (!/^https?:\/\//i.test(u)) { u = 'https://' + u; }
    if (!/^https?:\/\/[^\s/]+\.[^\s]+/i.test(u)) { ui.toast('주소를 알아보지 못했어요'); return; }
    i.value = '';
    b.querySelector('#cbr-newtab').hidden = true;
    var forLogin = b.querySelector('#cbr-newtab-login');
    if (forLogin.checked) { forLogin.checked = false; login({ url: u, newTab: true, login: true }); return; }
    /* 그냥 둘러보기: 새 탭으로 열기만 한다(로그인한 곳으로 적지 않고 제어권도 그대로) */
    api.send('POST', '/api/browser/open', { url: u, newTab: true, login: false }).then(function (r) {
      if (r && typeof r === 'object' && (r.tabs || r.url !== undefined)) { seenWeb(Object.assign({}, W.st, r)); }
    }, function (err) { ui.toast('그 주소를 열지 못했어요: ' + err.message); });
  });
  b.querySelector('#cbr-newtab-url').addEventListener('keydown', function (ev) {
    if (ev.key === 'Escape') { ev.stopPropagation(); ev.target.value = ''; b.querySelector('#cbr-newtab').hidden = true; }
  });
  screen.addEventListener('click', function (ev) {
    if (!isMe()) { return; }
    var p = framePoint(ev);
    if (p) { webInput({ type: 'click', x: p.x, y: p.y }); }
    focusKeys();
  });
  screen.addEventListener('wheel', function (ev) {
    if (!isMe()) { return; }
    ev.preventDefault();
    var p = framePoint(ev);
    if (p) { W.at = p; }
    W.dy += ev.deltaY;
    if (!W.wheel) {
      W.wheel = setTimeout(function () {
        var dy = Math.round(W.dy), at = W.at || { x: 0, y: 0 };
        W.dy = 0;
        W.wheel = 0;
        if (dy) { webInput({ type: 'scroll', x: at.x, y: at.y, dy: dy }); }
      }, 80);
    }
  }, { passive: false });
  /* 키: 특수 키는 key로, 글자는 text로. 한글처럼 조합하는 글자는 조합이 끝난 뒤에 보낸다. 앱의 단축키가 받지 않게 여기서 멈춘다 */
  keys.addEventListener('keydown', function (ev) {
    ev.stopPropagation();
    W.typedAt = Date.now();
    if (!isMe() || ev.isComposing || ev.keyCode === 229) { return; }
    if ((ev.metaKey || ev.ctrlKey) && ev.key.length === 1 && ev.key.toLowerCase() !== 'v') { ev.preventDefault(); webInput({ type: 'key', key: (ev.metaKey ? 'Meta+' : 'Control+') + ev.key }); return; }
    if (WEB_KEYS[ev.key]) { ev.preventDefault(); flushKeys(); webInput({ type: 'key', key: ev.shiftKey && ev.key === 'Tab' ? 'Shift+Tab' : ev.key }); }
  });
  keys.addEventListener('input', function (ev) { if (!ev.isComposing) { flushKeys(); } });
  keys.addEventListener('compositionend', flushKeys);
  keys.addEventListener('blur', function () { keys.value = ''; });
  return b;
}
function drawWeb() {
  var btn = T.on && T.root && T.root.querySelector('#cth-webbtn');
  if (btn) { btn.hidden = W.ok !== true; btn.setAttribute('aria-expanded', W.open ? 'true' : 'false'); btn.classList.toggle('is-on', W.open); }
  drawNeed();
  if (!W.box) { return; }
  var st = W.st || {}, me = isMe(), live = !!(st.on && W.frame && W.es);
  W.box.classList.toggle('is-me', me);
  W.box.classList.toggle('is-need', !!st.need && !me);
  /* 머리에는 지금 탭의 주소(제목은 탭 줄에 있다) */
  var url = webEl('cbr-url');
  url.textContent = st.on ? (st.url || st.title || '') : '';
  url.title = st.url || '';
  drawTabs(st);
  setHtml(webEl('cbr-sitelist'), (st.sites || []).map(function (s) {
    return '<span class="cbr-site"><span class="cbr-dot' + (s.loggedIn ? ' is-on' : '') + '" aria-hidden="true"></span>' + esc(s.name || s.id) +
      (s.loggedIn ? '<span class="sr-only">: 로그인됨</span>' : '<button type="button" class="cbr-login" data-w="login" data-site="' + esc(s.id) + '"' + (st.on ? '' : ' disabled') + '>로그인</button>') + '</span>';
  }).join(''));
  [].forEach.call(webEl('cbr-newtab').elements, function (n) { n.disabled = !st.on; });
  webEl('cbr-screen').hidden = !live;
  var empty = webEl('cbr-empty');
  empty.hidden = live;
  empty.textContent = !st.on ? '체인의 브라우저가 꺼져 있어요. 실시간 화면은 서버의 본 서버(Tailscale 안)에서만 보여요.'
    : !W.es ? '화면을 받지 못했어요. 칸을 닫았다가 다시 열어 보세요.'
    : st.running === false ? '체인의 브라우저가 쉬고 있어요. 체인이 쓰기 시작하거나 사이트를 열면 화면이 나와요.' : '화면을 받는 중이에요';
  setHtml(webEl('cbr-f'), me
    ? '<span class="cbr-who is-me">내가 제어 중입니다</span><button type="button" class="cbr-btn" data-w="give">체인에게 돌려주기</button>'
    : st.need
      ? '<span class="cbr-who is-need">' + esc(needText(st.need)) + '</span><button type="button" class="cbr-btn is-heat" data-w="take">제어권 가져오기</button>'
      : '<span class="cbr-who">체인에게 제어권이 있습니다</span><button type="button" class="cbr-btn" data-w="take"' + (st.on ? '' : ' disabled') + '>제어권 가져오기</button>');
}
/* 탭 줄. 상태의 tabs: [{ id, title, url, active, by: "chain"|"me", at }](8개까지). 아직 tabs가 없는 백엔드면 지금 페이지 하나를 탭처럼 보인다(닫기 없음).
   활성 탭이 바뀌면(체인이 새 탭을 열었을 때도) 그 탭이 보이게 줄을 굴린다 */
function hostOf(u) { var m = /^https?:\/\/([^\/?#]+)/i.exec(u || ''); return m ? m[1].replace(/^www\./, '') : ''; }
function drawTabs(st) {
  var box = webEl('cbr-tabs');
  if (!box) { return; }
  var tabs = st.tabs && st.tabs.length ? st.tabs : st.on && st.url ? [{ id: '', title: st.title, url: st.url, active: true, by: 'chain', one: true }] : [];
  var h = tabs.map(function (t) {
    var name = t.title || hostOf(t.url) || '새 탭', mine = t.by === 'me';
    return '<div class="cbr-t' + (t.active ? ' is-on' : '') + (mine ? ' is-mine' : '') + '">' +
      '<button type="button" class="cbr-t-b" role="tab" aria-selected="' + !!t.active + '" data-w="tab" data-id="' + esc(t.id || '') + '" title="' + esc(name + (t.url ? ' — ' + t.url : '') + (mine ? ' · 내가 연 탭' : ' · 체인이 연 탭')) + '">' +
        (mine ? '' : '<span class="cbr-t-by">' + IC_CAT + '<span class="sr-only">체인이 연 탭: </span></span>') + '<span class="clip">' + esc(name) + '</span></button>' +
      (t.one ? '' : '<button type="button" class="cbr-t-x" data-w="tabx" data-id="' + esc(t.id) + '" aria-label="' + esc(name) + ' 탭 닫기" title="탭 닫기">' + ui.IC.xs + '</button>') + '</div>';
  }).join('') + (st.on ? '<button type="button" class="cbr-t-new" data-w="newtab" aria-label="새 탭" title="새 탭">' + IC_PLUS + '</button>' : '');
  setHtml(box, h);
  var on = tabs.filter(function (t) { return t.active; })[0], id = on ? on.id || on.url : '';
  if (id !== W.tabOn) {
    W.tabOn = id;
    var el = box.querySelector('.cbr-t.is-on');
    if (el) { box.scrollLeft = Math.max(0, el.offsetLeft - box.clientWidth + el.offsetWidth + 40); }
  }
}
/* 탭 바꾸기(POST /api/browser/tab { id })와 닫기(POST /api/browser/tab/close { id }). 돌아온 상태로 다시 그린다. 실시간 화면은 흐름이 그 탭으로 바꾼다 */
function tabCall(url, id, fail) {
  if (!id) { return; }
  api.send('POST', url, { id: id }).then(function (r) { if (r && typeof r === 'object' && (r.tabs || r.url !== undefined)) { seenWeb(Object.assign({}, W.st, r)); } }, function (err) { ui.toast(fail + ': ' + err.message); });
}
/* 대화의 한 줄 띠. where: 'thread'(체인 스레드)나 'chat'(대화 화면). 도움 요청이 있으면 그것, 내가 도와주고 돌려준 뒤에는 "계속하기" */
function narrow() { return window.matchMedia('(max-width: 819px)').matches; }      // 이 폭에서는 대화 화면의 작업 칸이 보이지 않는다(ui-e.css)
function needHtml(where, key) {
  var st = W.st || {};
  if (st.need && !isMe()) {
    /* 대화 화면에서는 app.js가 작업 칸의 브라우저 탭을 연다. 작업 칸이 없는 좁은 화면에서는 전체 화면으로 띄운다 */
    var open = where === 'chat' ? (narrow() ? ' data-w="sheet"' : ' data-act="tab" data-tab="web"') : ' data-w="open"';
    return '<span class="cbr-need-dot" aria-hidden="true"></span><span class="cbr-need-t">' + esc(needText(st.need)) + '</span><button type="button" class="cbr-chip is-heat"' + open + '>브라우저 열기</button>';
  }
  if (W.helped && W.helped === key) {
    return '<span class="cbr-need-t is-done">브라우저를 체인에게 돌려줬어요</span><button type="button" class="cbr-chip" data-w="cont">계속하기</button>';
  }
  return '';
}
function drawNeed() {
  var tb = T.on && T.root && T.root.querySelector('#cth-need');
  if (tb) { var h = C.run ? '' : needHtml('thread', 'thread'); setHtml(tb, h); tb.hidden = !h; tb.classList.toggle('is-done', !(W.st && W.st.need)); }
  var cb = chatBand();
  if (cb) {
    var h2 = '', running = S.run && S.run.chatId === S.chatId;
    if (S.view === 'chat' && S.chatId) {
      if (W.st && W.st.need && !isMe()) { h2 = chatInvolved() ? needHtml('chat', S.chatId) : ''; }
      else if (!running) { h2 = needHtml('chat', S.chatId); }
      else if (narrow() && W.st && W.st.busy && chatInvolved()) {      // 좁은 화면: 작업 칸 대신 띠에서 실시간 화면을 연다
        h2 = '<span class="cbr-need-t is-done">체인이 브라우저로 보는 중이에요</span><button type="button" class="cbr-chip" data-w="sheet">브라우저 보기</button>';
      }
    }
    setHtml(cb, h2);
    cb.hidden = !h2;
    cb.classList.toggle('is-done', !(W.st && W.st.need));
  }
}
/* 대화 화면의 띠 자리: 입력 칸 위(#dock-top 앞). app.js가 다시 그리지 않는 곳에 하나 만들어 둔다 */
function chatBand() {
  if (W.band && W.band.isConnected) { return W.band; }
  var top = document.getElementById('dock-top');
  if (!top || !top.parentNode) { return null; }
  var b = W.band = document.createElement('div');
  b.className = 'cbr-need is-chat';
  b.hidden = true;
  b.setAttribute('role', 'status');
  top.parentNode.insertBefore(b, top);
  b.addEventListener('click', onNeedClick);
  return b;
}
function onNeedClick(ev) {
  var b = ev.target.closest('[data-w]');
  if (!b) { return; }      // data-act 단추(작업 칸의 브라우저 탭 열기)는 app.js가 받는다
  var w = b.getAttribute('data-w');
  if (w === 'open') {
    openWeb();
    needTab();
    var take = webEl('cbr-f') && webEl('cbr-f').querySelector('[data-w="take"]');
    if (take) { take.focus(); }
  } else if (w === 'cont') { goOn(); }
  else if (w === 'sheet') { openSheet(); needTab(); }
}
/* 도움을 청한 탭(need.tab)이 앞에 있지 않으면 앞으로 가져온다 */
function needTab() {
  var n = W.st && W.st.need, on = W.st && (W.st.tabs || []).filter(function (t) { return t.active; })[0];
  if (n && n.tab && (!on || on.id !== n.tab)) { tabCall('/api/browser/tab', n.tab, '도움을 청한 탭으로 가지 못했어요'); }
}
/* 좁은 화면의 대화 화면: 브라우저 상자를 전체 화면으로 띄운다. 닫기는 상자의 닫기 단추 */
function openSheet() {
  if (W.ok === false) { return; }
  if (!W.sheet) {
    W.sheet = document.createElement('div');
    W.sheet.className = 'cbr cbr-sheet';
    W.sheet.setAttribute('role', 'dialog');
    W.sheet.setAttribute('aria-label', '체인의 브라우저');
  }
  if (!W.sheet.isConnected) { document.body.appendChild(W.sheet); }
  mountWeb(W.sheet, false);
}
function closeSheet() {
  if (!W.sheet || !W.sheet.isConnected) { return; }
  W.sheet.remove();
  stopWeb();
  if (isMe()) { control('chain'); }
  drawWeb();
}
/* "계속하기": 도와준 뒤 체인에게 "계속해"를 보낸다. 체인 스레드는 그 스레드로, 대화 화면은 그 대화의 입력 칸으로 */
function goOn() {
  var where = W.helped;
  W.helped = '';
  drawNeed();
  if (where === 'thread') { if (T.on) { send('계속해', { keep: true }); } return; }      // 입력 칸에 쓰던 글은 그대로 둔다
  var ask = document.getElementById('ask');
  if (!ask || S.view !== 'chat' || S.chatId !== where) { return; }
  ask.value = '계속해';
  ask.dispatchEvent(new Event('input', { bubbles: true }));
  ask.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
}
/* 제어권. 도움 요청이 있을 때 가져갔다가 돌려주면 그 자리(스레드나 그 대화)에 "계속하기"를 둔다 */
function control(who) {
  var forNeed = !!(W.st && W.st.need), here = T.on ? 'thread' : S.view === 'chat' ? S.chatId : '';
  return api.send('POST', '/api/browser/control', { who: who }).then(function (r) {
    if (who === 'me' && forNeed) { W.tookFor = here; }
    if (who === 'chain' && W.tookFor) { W.helped = W.tookFor; W.tookFor = ''; }
    seenWeb(Object.assign({}, W.st, r && r.controller ? r : { controller: who }));
    if (who === 'me') { focusKeys(); }
  }, function (err) { ui.toast('제어권을 바꾸지 못했어요: ' + err.message); });
}
/* 로그인: 그 사이트(목록의 것은 { site }, 다른 사이트는 { url })를 열고 제어권을 가져온 채로 칸을 연다. 로그인은 본인이 직접 한다 */
function login(body) {
  if (T.on) { openWeb(); }
  api.send('POST', '/api/browser/open', body).then(function (r) {
    if (r && r.controller) { seenWeb(Object.assign({}, W.st, r)); }
    return isMe() ? focusKeys() : control('me');
  }, function (err) { ui.toast('그 사이트를 열지 못했어요: ' + err.message); });
}
function focusKeys() { var k = webEl('cbr-keys'); if (k) { k.focus({ preventScroll: true }); } }
/* 브라우저로 보낸다. 보낸 글자는 어디에도 남기지 않는다(오류 알림에도 싣지 않는다) */
function webInput(p) { api.send('POST', '/api/browser/input', p).catch(function () { ui.toast('브라우저에 보내지 못했어요'); }); }
/* 화면의 점을 프레임의 픽셀 좌표로. 그림은 비율을 지킨 채 줄어 있으므로 보이는 크기에 대한 비로 바꾼다 */
function framePoint(ev) {
  var img = webEl('cbr-img'), f = W.frame;
  if (!img || !f || !f.w || !f.h) { return null; }
  var r = img.getBoundingClientRect();
  if (!r.width || !r.height) { return null; }
  var x = (ev.clientX - r.left) * f.w / r.width, y = (ev.clientY - r.top) * f.h / r.height;
  if (x < 0 || y < 0 || x > f.w || y > f.h) { return null; }
  return { x: Math.round(x), y: Math.round(y) };
}
var WEB_KEYS = { Enter: 1, Backspace: 1, Delete: 1, Tab: 1, Escape: 1, ArrowUp: 1, ArrowDown: 1, ArrowLeft: 1, ArrowRight: 1, Home: 1, End: 1, PageUp: 1, PageDown: 1 };
function flushKeys() {
  var k = webEl('cbr-keys');
  if (!k || !k.value) { return; }
  var t = k.value;
  k.value = '';
  if (isMe()) { webInput({ type: 'text', text: t }); }
  t = '';
}
/* 스레드 화면의 단추들(띠 오른쪽의 칸 단추, 입력 칸 위의 도움 요청 띠) */
function wireWeb(root) {
  root.querySelector('#cth-webbtn').addEventListener('click', function () { if (W.open) { closeWeb(); } else { openWeb(); } });
  root.querySelector('#cth-need').addEventListener('click', onNeedClick);
}
/* 대화 화면(#/c/…)에서도 체인이 브라우저를 쓰는지 본다: 브라우저가 있는지 한 번 묻고, 그 대화가 브라우저를 쓰는 동안 3초마다 상태(도움 요청)를 읽는다 */
setInterval(function () {
  if (S.view !== 'chat' || T.on) { return; }
  if (W.ok === null) { loadWeb(); return; }
  if (W.ok && !W.es && chatInvolved()) { loadWeb(); return; }
  drawNeed();
}, 3000);
PJH.chainBrowser = {
  ok: function () { return W.ok !== false; },      // 404로 없는 것을 안 때만 false(모를 때 도구 줄을 놓치지 않게)
  usedIn: usedIn,
  isTool: isBrowserTool,
  mountIn: function (host) { if (host && W.ok !== false) { mountWeb(host, true); } }
};
/* 이 서버에 체인의 브라우저가 있는지 처음에 한 번 묻는다(대화 화면에서 체인이 브라우저를 쓰기 시작할 때 바로 탭을 보이려고) */
loadWeb();

// ── 체인 카드(팝오버) ──────────────────────────────────────────────────
function buildPop() {
  P.el = document.createElement('div');
  P.el.className = 'cpo';
  P.el.id = 'cpo';
  P.el.hidden = true;
  P.el.setAttribute('role', 'dialog');
  P.el.setAttribute('aria-label', '체인');
  /* 구르면 머리가 작은 줄(캐릭터와 이름)로 바뀐다(dots). 닫기 단추는 전체 화면(좁은 화면)에서만 보인다 */
  P.el.innerHTML = '<div class="cpo-mini" aria-hidden="true"><span class="cpo-mini-face" id="cpo-mini-face"></span><b>체인</b></div>' +
    '<button type="button" class="btn-ic cpo-x" data-c="x" aria-label="닫기" title="닫기">' + ui.IC.x + '</button><div class="cpo-scroll" id="cpo-scroll"></div>';
  document.body.appendChild(P.el);
  P.el.querySelector('#cpo-scroll').addEventListener('scroll', function () { P.el.classList.toggle('is-scrolled', this.scrollTop > 84); });
  P.el.addEventListener('click', function (ev) {
    var a = ev.target.closest('[data-c]');
    if (!a) { if (ev.target.closest('a[href]')) { closePop(false); } return; }
    var act = a.getAttribute('data-c');
    if (act === 'call') { call(); }
    else if (act === 'x') { closePop(true); }
    else if (act === 'web') { closePop(false); openWeb(); }
    else if (act === 'more') { P.more[a.getAttribute('data-k')] = !P.more[a.getAttribute('data-k')]; drawPop(); }
    else if (act === 'open') { closePop(false); ui.openPath(a.getAttribute('data-path')); }
  });
}
function popRow(icon, title, sub, opts) {
  opts = opts || {};
  var tag = opts.href ? 'a' : opts.path || opts.act ? 'button' : 'div';
  var attrs = opts.href ? ' href="' + esc(opts.href) + '"' : opts.path ? ' type="button" data-c="open" data-path="' + esc(opts.path) + '"' : opts.act ? ' type="button" data-c="' + opts.act + '"' : '';
  return '<' + tag + ' class="cpo-i' + (tag === 'div' ? '' : ' is-go') + '"' + attrs + '><span class="cpo-ic' + (opts.dot ? ' has-dot' + (opts.dot === 'off' ? ' is-off' : '') : '') + '">' + icon + '</span>' +
    '<span class="cpo-t"><span class="clip">' + esc(title) + '</span>' + (sub ? '<span class="cpo-s clip">' + esc(sub) + '</span>' : '') + '</span></' + tag + '>';
}
function moreBtn(key, n, max) {
  if (n <= max) { return ''; }
  var on = P.more[key];
  return '<button type="button" class="cpo-i cpo-more' + (on ? ' is-open' : '') + '" data-c="more" data-k="' + key + '" aria-expanded="' + on + '"><span class="cpo-ic">' + IC_CHEV + '</span><span class="cpo-t">' + (on ? '접기' : '더 보기') + '</span></button>';
}
/* 저장소(dots의 기기 자리). 세 저장소와 바깥 연결, 체인이 거기서 할 수 있는 것(실제 규칙) */
/* 카드의 "체인의 브라우저" 줄(dots의 "…의 브라우저" 줄)의 작은 글씨 */
function webSub() {
  var st = W.st;
  if (!st) { return ''; }
  if (!st.on) { return '꺼져 있음 · 본 서버에서만 보여요'; }
  var who = st.controller === 'me' ? '내가 제어 중' : st.busy ? '체인이 쓰는 중' : '쉬는 중';
  var page = st.title || st.url || '', sites = (st.sites || []).filter(function (s) { return s.loggedIn; }).map(function (s) { return s.name || s.id; });
  return who + (page ? ' · ' + page : sites.length ? ' · 로그인: ' + sites.join(', ') : '');
}
function storesHtml() {
  var auto = ui.mode() === 'auto';
  var mcp = D.mcp && D.mcp.items && D.mcp.items[0];
  return popRow(IC_DOC, 'PJH md', '수집한 글의 인박스 · 자리를 옮기고 올린 표시를 담', { dot: 'on' }) +
    popRow(IC_FOLDER, 'PJH file', '원본 파일 · 읽고, 만든 그림을 인박스에 둠', { dot: 'on' }) +
    popRow(ui.IC.db, 'PJH brain', auto ? '자동 모드 · 위키를 바로 쓰고 미검증으로 표시' : '확인 모드 · 승인한 뒤에 위키를 씀', { dot: 'on' }) +
    popRow(IC_PLUG, 'ChatGPT · MCP', '읽기만 내줌 · ' + (mcp ? '마지막 질의 ' + ago(mcp.at) : '아직 질의 없음'), { dot: mcp ? 'on' : 'off' });
}
/* 최근 활동(dots에서는 맡긴 일의 목록). 정리 예약, 먼저 챙기기, 최근 실행 */
function recentHtml() {
  var rows = [], d = D.dream, nd = D.nudges;
  if (d) {
    var sub = d.running ? '지금 정리하는 중' : d.dreamAt ? '매일 ' + d.dreamAt + (d.autoOnIntake ? ' · 저장한 뒤에도' : '') : d.autoOnIntake ? '저장한 뒤에 바로' : '일시 중지됨';
    rows.push(popRow(IC_CLOCK, '정리(Dreaming)', sub, { href: '#/settings' }));
  }
  if (nd) { rows.push(popRow(IC_CLOCK, '먼저 챙기기', nd.enabled === false ? '일시 중지됨' : '모니터링 중', { href: '#/settings' })); }
  /* 읽기만 한 대화 차례와 개인 기록 방이 보이는 것은 뺀다. 이름 속의 경로는 제목으로 */
  var runs = ((D.runs && D.runs.items) || []).filter(function (r) { return r.kind !== 'chat' && !privy(r); });
  var max = P.more.act ? 8 : 3;
  runs.slice(0, max).forEach(function (r) {
    rows.push(popRow(r.chatId ? ui.IC.chat : IC_CLOCK, dePath(named(r.label || r.name || r.kind)), dateOf(r.startedAt) + (r.ok === false ? ' · 끝내지 못함' : ''), { href: r.chatId ? '#/c/' + enc(r.chatId) : '#/monitor' }));
  });
  return rows.join('') + moreBtn('act', runs.length, 3);
}
/* 결과물: 체인이 만든 그림과 지식 카드(작은 그림), 브레인에 쓴 위키 쪽과 받아 적은 메모(활동 기록의 승격 줄).
   이름은 제목이다(그림과 카드는 그 기록의 title, 문서는 /api/meta의 title. 받기 전에는 파일 이름). 개인 기록 방의 것은 뺀다.
   새것부터 셋, 더 보기로 여덟. 누르면 탐색에서 연다 */
function outHtml() {
  var list = [], seen = {};
  ((D.images && D.images.items) || []).forEach(function (x) { if (x.ok && x.image && !privy(x)) { list.push({ at: x.at, path: x.image, img: true, name: x.title, k: '그림' }); } });
  ((D.cards && D.cards.items) || []).forEach(function (x) { if (x.ok && x.image && !privy(x)) { list.push({ at: x.at, path: x.image, img: true, name: x.title, k: '지식 카드' }); } });
  ((D.made && D.made.items) || []).forEach(function (a) {
    if (a.result !== 'ok' || !a.doc || seen[a.doc] || privy(a)) { return; }
    seen[a.doc] = 1;
    list.push({ at: a.at, path: a.doc, name: titleOf(a.doc, a.title), k: /\/20_mine\/notes\//.test(a.doc) ? '메모' : /\/wiki\//.test(a.doc) ? '위키' : '브레인' });
  });
  list.sort(function (a, b) { return (b.at || 0) - (a.at || 0); });
  if (!list.length) { return '<p class="cpo-none">아직 만든 것이 없어요</p>'; }
  var max = P.more.out ? 8 : 3;
  return list.slice(0, max).map(function (x) {
    var lead = x.img ? '<span class="cpo-thumb"><img src="/raw?path=' + enc(x.path) + '" alt="" loading="lazy"></span>' : '<span class="cpo-ic">' + IC_DOC + '</span>';
    var name = x.name || base(x.path).replace(/\.md$/, '');
    return '<button type="button" class="cpo-i is-go" data-c="open" data-path="' + esc(x.path) + '" title="' + esc(name) + '">' + lead +
      '<span class="cpo-t"><span class="clip">' + esc(name) + '</span></span><span class="cpo-k">' + x.k + '</span></button>';
  }).join('') + moreBtn('out', list.length, 3);
}
/* 체인은 화면에 한 마리만(사용자 02:40: "체인이 두마리가 되잖아"). 카드가 열리면 떠 있는 고양이가 카드의 캐릭터 자리로 날아가며 사라지고,
   카드의 캐릭터가 그 자리에서 나타난다. 카드가 닫히면 거꾸로 돌아온다. 움직임을 줄이는 설정에서는 그냥 감추고 보인다 */
function flyPet(toCard) {
  var pet = T.root && T.root.querySelector('.cth-pet');
  if (!pet) { return; }
  if (!toCard) { pet.classList.remove('is-away'); pet.style.transform = ''; return; }
  /* 크기는 offsetWidth로 잰다(카드의 캐릭터 칸은 붙기 전에 작게 줄여 둔 모양이라 보이는 크기로 재면 틀린다) */
  var fa = pet.querySelector('.cth-face'), a = fa.getBoundingClientRect(), f = P.el && P.el.querySelector('#cpo-face'), b = f && f.getBoundingClientRect();
  if (b && fa.offsetWidth) {
    var dx = (b.left + b.width / 2) - (a.left + a.width / 2), dy = (b.top + b.height / 2) - (a.top + a.height / 2);
    pet.style.transform = 'translate(' + Math.round(dx) + 'px, ' + Math.round(dy) + 'px) scale(' + (f.offsetWidth / fa.offsetWidth).toFixed(3) + ')';
  }
  pet.classList.add('is-away');
}
function drawPop() {
  if (!P.el) { return; }
  var now = nowOf(), last = lastActive();
  var line = now.at ? now.t + ' · ' : '';
  line += last ? '마지막 활성 시간: ' + ago(last) : '마지막 활성 시간: 기록 없음';
  setHtml(P.el.querySelector('#cpo-scroll'),
    '<div class="cpo-head"><span class="cpo-face" id="cpo-face"></span><div class="cpo-who"><b>체인</b><span>' + esc(line) + '</span></div></div>' +
    '<div class="cpo-btns"><button type="button" class="cpo-btn" data-c="call"' + (window.PJHLive ? '' : ' disabled') + '>' + IC_PHONE + '<span>통화하기</span></button>' +
      '<a class="cpo-btn" href="#/settings">' + IC_GEAR + '<span>설정</span></a></div>' +
    (W.ok ? popRow(IC_COMPASS, '체인의 브라우저', webSub(), { act: 'web', dot: W.st && W.st.on ? 'on' : 'off' }) : '') +
    popRow(IC_MON, '체인의 작업 기록', '', { href: '#/monitor' }) +
    (SHOW_STORES ? '<h4 class="cpo-h">저장소</h4>' + storesHtml() : '') +
    '<h4 class="cpo-h">최근 활동</h4>' + recentHtml() +
    '<h4 class="cpo-h">결과물</h4>' + outHtml());
  /* 큰 캐릭터는 다시 그리면 자리가 새로 생기므로 그때 다시 붙인다 */
  var host = P.el.querySelector('#cpo-face');
  if (host && !host.firstChild) {
    if (P.big) { P.big.destroy(); P.big = null; }
    mountPet(host, 64).then(function (p) { if (p && P.open && host.isConnected) { P.big = p; } else if (p) { p.destroy(); } });
  }
}
/* 오른쪽 위, 머리 줄 바로 아래에 뜬다. 좁은 화면에서는 전체 화면이다 */
function placePop() {
  var full = window.matchMedia('(max-width: 819px)').matches;
  P.el.classList.toggle('is-full', full);
  if (full) { P.el.style.top = ''; return; }
  var bar = document.querySelector('.main > .bar'), br = bar ? bar.getBoundingClientRect() : { bottom: 56 };
  P.el.style.top = Math.round(br.bottom + 6) + 'px';
}
function openPop() {
  if (!P.el) { buildPop(); }
  if (P.closing) { clearTimeout(P.closing); P.closing = 0; }
  P.open = true;
  P.el.hidden = false;
  P.el.classList.remove('is-scrolled');
  drawPop();
  placePop();
  void P.el.offsetWidth;
  P.el.classList.add('is-in');
  flyPet(true);
  var f = document.getElementById('cth-face');
  if (f) { f.setAttribute('aria-expanded', 'true'); }
  if (!P.mini) { mountPet(P.el.querySelector('#cpo-mini-face'), 22, true).then(function (p) { if (p && P.open) { P.mini = p; } else if (p) { p.destroy(); } }); }
  loadCard();
  loadFast();
}
function closePop(back) {
  if (!P.open) { return; }
  P.open = false;
  P.el.classList.remove('is-in');
  flyPet(false);
  var f = document.getElementById('cth-face');
  if (f) { f.setAttribute('aria-expanded', 'false'); if (back) { f.focus(); } }
  P.closing = setTimeout(function () {
    P.closing = 0;
    P.el.hidden = true;
    if (P.big) { P.big.destroy(); P.big = null; }
    if (P.mini) { P.mini.destroy(); P.mini = null; }
    P.el.querySelector('#cpo-scroll')._h = '';
  }, 170);
}

// ── 보내기와 통화 ──────────────────────────────────────────────────────
/* 보낸 말은 새 대화로 간다(새 대화 화면의 입력 칸에 넣고 보낸다). 고정된 체인 스레드가 백엔드에 생기면 그리로 바꾼다 */
function home(go) {
  if (S.view === 'home' && !S.chatId) { go(); return; }
  window.addEventListener('hashchange', function once() { window.removeEventListener('hashchange', once); setTimeout(go, 0); });
  location.hash = '#/';
}
/* 체인 화면에서 보내는 모든 말은 고정 스레드로 간다(사용자 04:10: "여기서 채팅을하면 여기서 채팅이 되게 해야지....").
   직접 쓴 말, 붙인 파일, 주소가 섞인 말, "계속하기"가 모두 여기를 지난다. 새 대화를 만들지 않는다.
   opts.keep: 입력 칸과 붙인 파일을 건드리지 않는다("계속하기"처럼 입력 칸 밖에서 보낼 때).
   고정 스레드를 아직 못 읽었으면 다시 읽고 보낸다. 그래도 안 되면 알리고 입력 칸의 글은 그대로 둔다(조용히 새 대화로 보내지 않는다) */
function send(text, opts) {
  opts = opts || {};
  text = String(text || '').trim();
  var files = opts.keep ? [] : (C.files || []).slice();
  if (!text && !files.length) { return; }
  if (C.run || S.run) { ui.toast('체인이 일하는 중입니다. 끝난 뒤에 보내 주세요.'); return; }
  if (C.ok === true && C.id) { sendHere(text, files, opts); return; }
  if (C.ok === false) { sendElsewhere(text, files); return; }
  if (C.trying) { ui.toast('체인 스레드를 불러오는 중이에요. 잠시 뒤에 보내 주세요.'); return; }
  C.trying = true;
  loadAssistant().then(function () {
    C.trying = false;
    if (C.ok === true && C.id) { sendHere(text, files, opts); }
    else if (C.ok === false) { sendElsewhere(text, files); }
    else { ui.toast('체인 스레드를 불러오지 못했어요. 입력한 글은 그대로 두었어요. 잠시 뒤에 다시 보내 주세요.'); }
  });
}
/* 고정 스레드가 없는 서버(GET /api/assistant가 404)에서만: 알리고 새 대화로 보낸다. 파일은 보내지 못한다 */
function sendElsewhere(text, files) {
  if (files.length) { ui.toast('이 서버에는 체인 스레드가 없어서 파일은 여기서 보낼 수 없어요. 새 대화에서 붙여 주세요.'); return; }
  ui.toast('이 서버에는 체인 스레드가 없어서 새 대화로 보내요');
  clearComposer();
  home(function () {
    var ask = document.getElementById('ask');
    if (!ask) { return; }
    ask.value = text;
    ask.dispatchEvent(new Event('input', { bubbles: true }));
    ask.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  });
}
/* 붙인 파일. 수집이 한 번에 열 개까지 받는다 */
function addFiles(list) {
  [].slice.call(list || []).forEach(function (f) { if (C.files.length < 10) { C.files.push(f); } });
  if ((list || []).length && C.files.length >= 10) { ui.toast('파일은 한 번에 열 개까지 붙일 수 있어요'); }
  drawFiles();
  var q = T.root && T.root.querySelector('#cth-q');
  if (q) { q.focus({ preventScroll: true }); }
}
function drawFiles() {
  var box = T.root && T.root.querySelector('#cth-files');
  if (!box) { return; }
  box.hidden = !C.files.length;
  box.innerHTML = C.files.map(function (f, i) {
    var x = fileInfo(f);
    return '<span class="cth-file">' + esc(x.name) + ' · ' + esc(x.info) + '<button type="button" class="cth-file-x" data-c="unfile" data-i="' + i + '" aria-label="' + esc(x.name) + ' 빼기">' + ui.IC.xs + '</button></span>';
  }).join('');
}
function clearComposer() {
  var q = T.root && T.root.querySelector('#cth-q');
  if (q) { q.value = ''; q.style.height = ''; }
  C.files = [];
  drawFiles();
}
/* 주소와 말을 가른다(app.js의 splitInput과 같은 규칙: 줄 앞의 주소들을 떼고 나머지는 말) */
function splitUrls(text) {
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
/* 고정 스레드로 보낸다. 주소나 파일이 있으면 홈처럼 먼저 수집하고, 같이 적은 말이 있으면 그 결과를 attach로 달아 스레드의 대화로 보낸다 */
function sendHere(text, files, opts) {
  if (!opts.keep) { clearComposer(); }
  if (!files.length && !/https?:\/\/\S/i.test(text)) { sayHere(text); return; }
  var parts = splitUrls(text);
  if (!files.length && !parts.urls.length) { sayHere(text); return; }      // 주소가 줄 가운데에만 있으면 말로 보낸다(홈과 같다)
  var body = parts.urls.length ? parts.urls.join('\n') + (parts.words ? '\n' + parts.words : '') : text;
  intakeHere(body, files, text, parts.urls, parts.words);
}
/* 스레드에서 한 수집. 서버의 대화 기록에는 남지 않으므로(받는 코드가 한다) 이 브라우저에 고정 스레드별로 적어 둔다(app.js의 S.local과 같은 방식) */
function localKey() { return 'pjh-chain-thread-local:' + C.id; }
function loadLocal() { try { C.local = JSON.parse(localStorage.getItem(localKey()) || '[]') || []; } catch (err) { C.local = []; } }
function saveLocal() {
  try { localStorage.setItem(localKey(), JSON.stringify((C.local || []).slice(-30).map(function (x) { return { at: x.at, text: x.text, urls: x.urls, files: x.files, said: x.said, note: x.note, done: x.done }; }))); }
  catch (err) { /* 저장소를 못 쓰면 이번만 보인다 */ }
}
function fileInfo(f) {
  var ext = f.name.indexOf('.') > 0 ? f.name.split('.').pop().toUpperCase().slice(0, 4) : '파일';
  return { name: f.name, info: ext + ' · ' + (f.size >= 1048576 ? (f.size / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(f.size / 1024)) + ' KB') };
}
function intakeHere(body, files, shown, urls, words) {
  var item = { at: Date.now(), text: shown, urls: urls, files: files.map(fileInfo), steps: [], done: null };
  C.local = C.local || [];
  C.local.push(item);
  C.run = { intake: true, text: '', tools: [], startedAt: Date.now(), done: null, queued: 0 };
  if (W.helped === 'thread') { W.helped = ''; }
  T.stuck = true;
  redraw();
  var form = new FormData();
  form.append('text', body);
  files.forEach(function (f) { form.append('files', f, f.name); });
  form.append('names', JSON.stringify(files.map(function (f) { return f.name; })));
  api.stream('/api/intake', { method: 'POST', body: form }, function (e) {
    if (e.type === 'step') {
      var at = -1;
      item.steps.forEach(function (s, i) { if (s.key === e.key) { at = i; } });
      if (at >= 0) { item.steps[at] = e; } else { item.steps.push(e); }
    } else if (e.type === 'done') {
      item.done = { ok: e.ok, error: e.error || '', items: (e.items || []).map(function (it) { return { kind: it.kind, title: it.title || '', note: it.note || '', file: it.file || '', failed: it.failed || '' }; }) };
    }
    paint();
  }).catch(function (err) { item.done = { ok: false, items: [], error: err.message }; }).then(function () {
    if (!item.done) { item.done = { ok: false, items: [], error: '응답이 중간에 끊겼어요' }; }
    var got = item.done.items.filter(function (it) { return it.kind !== '실패' && (it.note || it.file); }).map(function (it) { return { note: it.note, file: it.file }; }).slice(0, 10);
    C.run = null;
    get('act', '/api/activity?limit=80&order=desc');
    if (words && got.length) { item.said = true; saveLocal(); sayHere(words, got); return; }
    if (words) { item.note = '저장된 것이 없어 같이 적은 말은 보내지 않았어요'; }
    saveLocal();
    T.stuck = true;
    redraw();
  });
}
/* 통화하기: 새 대화 화면의 GPT Live를 연다 */
function call() {
  closePop(false);
  home(function () { var b = document.getElementById('live-start'); if (b) { b.click(); } });
}

// ── 붙이기 ─────────────────────────────────────────────────────────────
PJH.pages = PJH.pages || {};
PJH.pages.chain = threadPage;
/* 옆 칸의 체인 줄은 스레드로 간다(원래는 에이전트 모니터링으로 가던 링크. 에이전트 모니터링은 아이콘 줄과 체인 카드에 있다) */
function markRow() {
  var on = /^#\/chain(\/|$)/.test(location.hash);
  if (rowEl) { rowEl.classList.toggle('is-on', on); rowEl.setAttribute('aria-current', on ? 'page' : 'false'); }
  if (barBtn) { barBtn.classList.toggle('is-on', on); }
}
if (rowEl) {
  rowEl.setAttribute('href', '#/chain');
  rowEl.title = '체인';
}
/* 옆 칸의 줄이 보이지 않을 때(좁은 화면, 목록을 접음, 다른 화면의 메뉴)의 입구. 머리 줄 오른쪽 끝의 작은 단추. 보일지는 assistant.css가 정한다 */
var bar = document.querySelector('.main > .bar');
if (bar) {
  barBtn = document.createElement('a');
  barBtn.className = 'btn-ic asst-bar';
  barBtn.href = '#/chain';
  barBtn.setAttribute('aria-label', '체인');
  barBtn.title = '체인';
  barBtn.innerHTML = IC_CAT;
  bar.appendChild(barBtn);
}
window.addEventListener('hashchange', function () {
  markRow();
  closeSheet();      // 다른 대화나 화면으로 가면 전체 화면의 브라우저는 닫는다
  if (!/^#\/chain(\/|$)/.test(location.hash)) { leaveThread(); }
  else if (P.open) { closePop(false); }
});
/* 바깥을 누르거나 Esc를 누르면 체인 카드를 닫는다 */
document.addEventListener('pointerdown', function (ev) {
  if (!P.open || P.el.contains(ev.target)) { return; }
  var f = document.getElementById('cth-face');
  if (f && f.contains(ev.target)) { return; }
  closePop(false);
}, true);
document.addEventListener('keydown', function (ev) { if (P.open && ev.key === 'Escape') { closePop(true); } });
window.addEventListener('resize', function () { if (P.open) { placePop(); flyPet(true); } });
/* 맨 아래에서 멀어지면 아래로 가는 단추를 보인다(dots의 아래 화살표) */
window.addEventListener('scroll', function () {
  var d = T.on && T.root && T.root.querySelector('#cth-down');
  if (d) { d.hidden = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 240; }
}, { passive: true });
/* 새 판 알림: 배치한 뒤에도 열려 있던 탭이 옛 코드를 돌리지 않게(방향 세션 04:10. 맥 스튜디오에서 옛 화면이 새 대화를 만들었다).
   화면 파일들의 크기를 1분마다(그리고 탭으로 돌아왔을 때) 서버에 물어(HEAD) 처음과 다르면 "새 판이 있어요 · 새로 고침"을 띄운다.
   서버가 정적 파일에 ETag와 Last-Modified를 주지 않아서 크기로 본다(app/server.js). 하나라도 못 읽으면 그 차례는 넘긴다 */
var VER = { base: '', shown: false, busy: false };
var VER_FILES = ['/', '/app.js', '/pages.js', '/assistant.js', '/assistant.css', '/side-menu.js'];
function checkVer() {
  if (VER.shown || VER.busy || document.hidden) { return; }
  VER.busy = true;
  Promise.all(VER_FILES.map(function (u) {
    return fetch(u, { method: 'HEAD', cache: 'no-store' }).then(function (r) { return r.ok ? r.headers.get('content-length') || '' : ''; }, function () { return ''; });
  })).then(function (sizes) {
    VER.busy = false;
    if (sizes.some(function (s) { return !s; })) { return; }
    var v = sizes.join('|');
    if (!VER.base) { VER.base = v; return; }
    if (v !== VER.base) { showVer(); }
  });
}
function showVer() {
  VER.shown = true;
  var bar = document.createElement('div');
  bar.className = 'ver-bar';
  bar.setAttribute('role', 'status');
  bar.innerHTML = '<span>새 판이 있어요</span><button type="button" class="cbr-chip is-heat">새로 고침</button>';
  bar.querySelector('button').addEventListener('click', function () { location.reload(); });
  document.body.appendChild(bar);
}
checkVer();
setInterval(checkVer, 60000);
document.addEventListener('visibilitychange', function () { if (!document.hidden) { checkVer(); } });
/* chatId: 고정 스레드의 대화. app.js의 옆 칸 목록이 이 대화를 날짜 목록에서 뺄 때 쓴다(백엔드의 assistant: true와 같이) */
PJH.chain = { open: openPop, close: function () { closePop(false); }, chatId: '' };
/* S.run이 바뀌는 것(이 화면에서 보낸 말이 도는 동안)은 따로 알림이 없어서 빠른 읽기 때 같이 본다 */
markRow();
/* 처음 연 주소가 #/chain이면 app.js가 이 화면을 모르던 때라 홈을 그렸다. 다시 그리게 한다 */
if (/^#\/chain(\/|$)/.test(location.hash)) { window.dispatchEvent(new Event('hashchange')); }
})();
