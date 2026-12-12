/*
 * chain-agent.js — PJH chain의 대화 에이전트 캐릭터
 *
 * 몸의 모양, 상태별 움직임, 깜빡임, 시선, 3D로 도는 몸, 털·유리 재질은 모두
 * Open Bot Avatar(https://github.com/DominikScholz/open-bot-avatar, MIT)의 것이다.
 * 같은 폴더 vendor/open-bot-avatar/의 사본을 불러 쓴다. 움직임을 따로 만들지 않는다(사용자 결정 2026-12-01).
 * 이 파일이 하는 일은 셋이다.
 *   1. 에이전트의 상태를 Open Bot Avatar의 상태 여섯(idle, thinking, working, waiting, blocked, done)에 대응시킨다.
 *   2. 설정: 형태(털, 민무늬, 유리, 코드 글자), 모양, 색상을 고르고 이 기기에 저장한다.
 *   3. 코드 글자 형태: Open Bot Avatar가 계산한 프레임의 윤곽을 글자(' .:-=+xX')로 다시 찍는다.
 *
 * 쓰는 법
 *   var agent = ChainAgent.mount(el, { size: 320 });   // 설정에 저장된 형태·모양·색상으로 뜬다
 *   agent.set('searching');                             // 상태 하나로 조작한다
 *   agent.feed({ type: 'tool', kind: 'read' });         // 백엔드가 흘려보내는 줄을 그대로 넣어도 된다
 *   agent.look(0, 0.8);  agent.look(null);              // 보는 곳을 정한다(-1~1). null이면 포인터를 따라본다
 *   ChainAgent.mountSettings(panelEl);                  // 설정 화면에 넣는 조작판(형태, 모양, 색상)
 *   ChainAgent.configure({ color: '#1f7cf2' });         // 코드로 설정을 바꾼다. 떠 있는 캐릭터가 모두 따라 바뀐다
 */
(function (root) {
  'use strict';

  var HERE = (root.document && root.document.currentScript && root.document.currentScript.src) || (root.location ? root.location.href : '');
  var NS = 'http://www.w3.org/2000/svg';
  var RAMP = ' .:-=+xX';        /* 옅은 글자 → 진한 글자. 홈 화면의 파도와 같은 차례 */
  var TOP = RAMP.length - 1;
  var ASPECT = 1.875;           /* 글자 칸의 세로 ÷ 가로 */
  var VX = -18, VW = 136;       /* 코드 글자 형태의 무대. Open Bot Avatar의 0~100 상자를 조금 넓혔다 */
  var K = 2.06;
  var KEY = 'pjh-chain.agent-character';   /* 설정을 이 기기에 저장하는 이름 */

  var core = null, dom = null, fluffy = null, glass = null, loading = null;

  /* ── 형태 ── */
  var FORMS = [
    { id: 'fluffy', ko: '털' },
    { id: 'flat', ko: '민무늬' },
    { id: 'glass', ko: '유리' },
    { id: 'glyph', ko: '코드 글자' }
  ];

  /* ── 모양: SVG 경로 하나와 눈의 자리. Open Bot Avatar의 정의 형식 그대로다.
        고양이와 PJH chain의 셋은 여기에 적어 두고, 나머지는 불러온 뒤 갤러리와 예제에서 채운다 ── */
  var SHAPES = [
    { id: 'cat', ko: '고양이', def: { version: 1, id: 'cat', name: 'Cat', body: { path: 'M50 23C68 23 82 30 82 45C82 58 68 65 50 65C32 65 18 58 18 45C18 30 32 23 50 23ZM24 42C21 32 20 22 22 15C23 11 26 10 29 12C34 16 39 21 44 28L36 42ZM64 42L56 28C61 21 66 16 71 12C74 10 77 11 78 15C80 22 79 32 76 42ZM38 56L62 56C70 56 74 66 74 76C74 83 70 86 63 86L37 86C30 86 26 83 26 76C26 66 30 56 38 56ZM70 72C77 74 81 70 80 64C79 60 81 57 84 58C87 59 88.5 63 88 68C87 77 80 83 70 81Z' }, eyes: { x: 50, y: 43, spacing: 17, scale: 1.1 } } },
    { id: 'loaf', ko: '덩어리', def: { version: 1, id: 'pjh-chain', name: 'PJH chain', body: { path: 'M20 47 A25 25 0 0 1 45 22 H55 A25 25 0 0 1 80 47 V72 A12 12 0 0 1 68 84 H32 A12 12 0 0 1 20 72 Z' }, eyes: { x: 50, y: 48, spacing: 16, scale: 1.15 } } },
    { id: 'drop', ko: '물방울', def: { version: 1, id: 'pjh-drop', name: 'PJH chain', body: { path: 'M50 18 C58 30 78 44 78 62 A28 24 0 0 1 22 62 C22 44 42 30 50 18 Z' }, eyes: { x: 50, y: 60, spacing: 16, scale: 1.1 } } },
    { id: 'pill', ko: '캡슐', def: { version: 1, id: 'pjh-pill', name: 'PJH chain', body: { path: 'M42 28 H58 A26 26 0 0 1 58 80 H42 A26 26 0 0 1 42 28 Z' }, eyes: { x: 50, y: 52, spacing: 17, scale: 1.1 } } }
  ];
  var KO = {
    book: '책', brain: '뇌', bull: '황소', bunny: '토끼', camera: '카메라', cloud: '구름', egg: '달걀', ghost: '유령', magnifier: '돋보기',
    'paint-brush': '붓', palette: '팔레트', rocket: '로켓', shield: '방패', star: '별', 'witch-hat': '마녀 모자',
    controller: '게임패드', barbell: '바벨', mug: '머그잔', lightbulb: '전구', chat: '말풍선', sprout: '새싹', 'watering-can': '물뿌리개'
  };
  function shapeOf(id) {
    for (var i = 0; i < SHAPES.length; i++) { if (SHAPES[i].id === id) { return SHAPES[i]; } }
    return SHAPES[0];
  }

  /* ── 색상 ── */
  var COLORS = [
    { hex: '#f8a01c', ko: '호박색' }, { hex: '#fa5d19', ko: 'PJH chain 주황' }, { hex: '#f2384b', ko: '빨강' }, { hex: '#ec4899', ko: '분홍' },
    { hex: '#8b5cf6', ko: '보라' }, { hex: '#1f7cf2', ko: '파랑' }, { hex: '#14b3a5', ko: '청록' }, { hex: '#1fbf68', ko: '초록' },
    { hex: '#a8693f', ko: '갈색' }, { hex: '#7a7a7a', ko: '회색' }, { hex: '#f4f4f4', ko: '흰색' }, { hex: '#23221f', ko: '먹색' }
  ];
  /* 몸이 어두우면 눈을 밝게 한다 */
  function eyeFor(color) {
    var m = /^#([0-9a-f]{6})$/i.exec(color || '');
    if (!m) { return '#151515'; }
    var n = parseInt(m[1], 16), lum = (0.2126 * (n >> 16 & 255) + 0.7152 * (n >> 8 & 255) + 0.0722 * (n & 255)) / 255;
    return lum < 0.22 ? '#f4f4f4' : '#151515';
  }

  /* ── 에이전트의 상태 → Open Bot Avatar의 상태. 움직임은 그쪽 것만 쓴다 ── */
  var STATES = {
    idle:      { ko: '대기',      oba: 'idle',     does: '숨 쉬고, 깜빡이고, 포인터를 따라 몸을 돌린다' },
    listening: { ko: '듣는 중',   oba: 'idle',     does: '입력 칸 쪽으로 몸을 돌려 내려다본다', look: { x: 0, y: 0.85 } },
    searching: { ko: '검색 중',   oba: 'thinking', does: '몸이 점 셋으로 바뀌어 물결친다' },
    answering: { ko: '답하는 중', oba: 'working',  does: '일하는 몸짓. 이따금 띠가 몸을 한 바퀴 돈다' },
    writing:   { ko: '쓰는 중',   oba: 'working',  does: '일하는 몸짓. 이따금 띠가 몸을 한 바퀴 돈다' },
    awaiting:  { ko: '승인 대기', oba: 'waiting',  does: '눈을 가늘게 뜨고 기다린다' },
    done:      { ko: '끝남',      oba: 'done',     does: '몇 바퀴 돌며 띠가 날리고 눈이 웃는다', mood: 'happy' },
    error:     { ko: '오류',      oba: 'blocked',  does: '몸이 느낌표로 바뀐다' }
  };
  var ORDER = ['idle', 'listening', 'searching', 'answering', 'writing', 'awaiting', 'done', 'error'];

  /* ── 설정: 형태, 모양, 색상. 이 기기에 저장하고, 떠 있는 캐릭터와 조작판에 알린다 ── */
  var BASE = { form: 'fluffy', shape: 'cat', color: '#f8a01c' };
  var config = { form: BASE.form, shape: BASE.shape, color: BASE.color };
  var agents = [], watchers = [];
  function validForm(v) { for (var i = 0; i < FORMS.length; i++) { if (FORMS[i].id === v) { return true; } } return false; }
  function validColor(v) { return typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v); }
  (function restore() {
    try {
      var saved = JSON.parse(root.localStorage.getItem(KEY) || 'null');
      if (saved && typeof saved === 'object') {
        if (validForm(saved.form)) { config.form = saved.form; }
        if (typeof saved.shape === 'string' && saved.shape.length < 40) { config.shape = saved.shape; }
        if (validColor(saved.color)) { config.color = saved.color.toLowerCase(); }
      }
    } catch (err) { /* 저장소를 못 쓰는 곳에서는 기본값으로 뜬다 */ }
  })();
  function configure(patch) {
    patch = patch || {};
    var changed = {};
    if (validForm(patch.form) && patch.form !== config.form) { config.form = changed.form = patch.form; }
    if (typeof patch.shape === 'string' && patch.shape !== config.shape) { config.shape = changed.shape = patch.shape; }
    if (validColor(patch.color) && patch.color.toLowerCase() !== config.color) { config.color = changed.color = patch.color.toLowerCase(); }
    var any = false, k;
    for (k in changed) { any = true; }
    if (!any) { return config; }
    try { root.localStorage.setItem(KEY, JSON.stringify(config)); } catch (err) { /* 저장하지 못해도 이번에는 바뀐다 */ }
    for (k = 0; k < agents.length; k++) { if (agents[k].follow) { agents[k].set(changed); } }
    for (k = 0; k < watchers.length; k++) { try { watchers[k](config, changed); } catch (err2) { if (root.console) { root.console.error(err2); } } }
    return config;
  }

  /* 코드 글자 형태: 몸 안을 흐르는 글자 줄 다섯 겹. 확인 모드에서는 홀수 겹의 물마루가 회색이 된다 */
  var BANDS = [
    { y: 14, a: 5.5, k: 0.058, w: 1.05, p: 0.3, dir: -1, cool: 0 },
    { y: 44, a: 6.5, k: 0.066, w: 1.25, p: 1.9, dir: 1, cool: 1 },
    { y: 74, a: 6, k: 0.054, w: 1, p: 3.4, dir: -1, cool: 0 },
    { y: 104, a: 6.5, k: 0.07, w: 1.3, p: 5, dir: 1, cool: 1 },
    { y: 134, a: 5.5, k: 0.06, w: 1.1, p: 0.9, dir: -1, cool: 0 }
  ];
  function hash(i, j) { var s = Math.sin(i * 127.1 + j * 311.7) * 43758.5453; return s - Math.floor(s); }
  function glyph(v) { return RAMP.charAt(Math.max(0, Math.min(TOP, Math.round(v * TOP)))); }
  function f2(n) { return (Math.round(n * 100) / 100).toString(); }
  function mat(m) { return 'matrix(' + m.map(function (v) { return (Math.round(v * 10000) / 10000).toString(); }).join(' ') + ')'; }

  var DEFAULTS = {
    size: 320,            /* 폭(px) */
    state: 'idle',
    mode: 'confirm',      /* 'confirm' 확인 모드 | 'auto' 자동 모드. 코드 글자 형태에서만 겉으로 드러난다 */
    form: null,           /* 비워 두면 설정을 따른다: 'fluffy' | 'flat' | 'glass' | 'glyph' */
    shape: null,          /* 비워 두면 설정을 따른다 */
    color: null,          /* 비워 두면 설정을 따른다 */
    depth: 6,             /* 몸의 두께 0~14 */
    cell: 2.6,            /* 코드 글자 한 칸의 폭(무대 단위) */
    fps: 30,
    settle: 4.6,          /* 끝남에서 대기로 저절로 돌아가는 초. 0이면 돌아가지 않는다 */
    onState: null         /* function (state, mode) */
  };

  var CSS =
    '.ca{position:relative;display:block;user-select:none;-webkit-user-select:none}' +
    '.ca-box{position:relative;width:100%;aspect-ratio:1}' +
    '.ca-gl{position:relative;overflow:hidden}' +
    '.ca-in{position:absolute;left:0;top:0;transform-origin:0 0}' +
    '.ca-l{position:absolute;left:0;top:0;margin:0;padding:0;border:0;background:none;white-space:pre;pointer-events:none;' +
    'font-family:var(--ca-font,var(--font-mono,"Geist Mono",ui-monospace,"SF Mono",Menlo,Consolas,monospace));font-size:10px;font-weight:400;letter-spacing:0;' +
    'font-variant-ligatures:none;font-feature-settings:"liga" 0,"calt" 0;font-kerning:none}' +
    '.ca-cool{color:var(--ca-cool,var(--ink-4,#a6a29a))}.ca-heat{color:var(--ca-color,#f8a01c)}' +
    '.ca-eyes{position:absolute;left:0;top:0;width:100%;height:100%;overflow:visible;pointer-events:none}' +
    '.ca-eyes .ef{fill:var(--ca-eye,#151515);stroke:var(--ca-bg,var(--bg,#faf9f7));stroke-width:var(--ca-halo,6px);vector-effect:non-scaling-stroke;paint-order:stroke fill;stroke-linejoin:round}' +
    '.ca-eyes .ea{fill:none;stroke:var(--ca-eye,#151515);stroke-linecap:round}' +
    '.ca-eyes .eh{fill:none;stroke:var(--ca-bg,var(--bg,#faf9f7));stroke-linecap:round}' +
    /* 설정 조작판. 색과 글꼴은 홈 화면의 토큰을 따른다 */
    '.cas{display:flex;flex-direction:column;gap:18px;font-family:var(--font-sans,system-ui,sans-serif);color:var(--ink,#23221f)}' +
    '.cas-g{display:flex;flex-direction:column;gap:8px;min-width:0}' +
    '.cas-h{display:flex;align-items:baseline;justify-content:space-between;gap:8px;font-size:12px;color:var(--ink-3,#6f6c65)}' +
    '.cas-h b{font-weight:500;color:var(--ink,#23221f);font-size:13px}' +
    '.cas button{font:inherit;color:inherit;padding:0;border:0;background:none;cursor:pointer}' +
    '.cas button:focus-visible,.cas-pick:focus-within{outline:2px solid var(--heat,#fa5d19);outline-offset:2px}' +
    '.cas-seg{display:flex;flex-wrap:wrap;gap:3px;padding:3px;border-radius:9px;background:var(--fill,#eeece8);align-self:flex-start}' +
    '.cas-seg button{min-height:30px;padding:0 12px;border-radius:6px;color:var(--ink-2,#55524c);font-size:13px;white-space:nowrap}' +
    '.cas-seg button[aria-pressed="true"]{background:var(--card,#fff);color:var(--ink,#23221f);box-shadow:0 0 0 1px var(--line,#e7e5e0),0 1px 2px rgba(35,34,31,.06)}' +
    '.cas-shapes{display:grid;grid-template-columns:repeat(auto-fill,minmax(48px,1fr));gap:6px}' +
    '.cas-shapes button{display:flex;align-items:center;justify-content:center;aspect-ratio:1;border-radius:10px;background:var(--card,#fff);box-shadow:0 0 0 1px var(--line,#e7e5e0);overflow:hidden}' +
    '.cas-shapes button svg{display:block;width:78%;height:78%;pointer-events:none}' +
    '.cas-shapes button:hover{box-shadow:0 0 0 1px var(--ink-4,#a6a29a)}' +
    '.cas-shapes button[aria-pressed="true"]{box-shadow:0 0 0 2px var(--heat,#fa5d19)}' +
    '.cas-colors{display:flex;flex-wrap:wrap;gap:8px;align-items:center}' +
    '.cas-colors button{width:28px;height:28px;border-radius:50%;box-shadow:inset 0 0 0 1px rgba(0,0,0,.14)}' +
    '.cas-colors button[aria-pressed="true"]{box-shadow:inset 0 0 0 1px rgba(0,0,0,.14),0 0 0 2px var(--card,#fff),0 0 0 4px var(--heat,#fa5d19)}' +
    '.cas-pick{display:inline-flex;align-items:center;gap:8px;min-height:28px;padding:0 10px 0 4px;border-radius:14px;background:var(--fill,#eeece8);font-size:12.5px;color:var(--ink-2,#55524c);cursor:pointer}' +
    '.cas-pick input{width:22px;height:22px;padding:0;border:0;border-radius:50%;background:none;cursor:pointer}' +
    '.cas-pick input::-webkit-color-swatch-wrapper{padding:0}.cas-pick input::-webkit-color-swatch{border:0;border-radius:50%;box-shadow:inset 0 0 0 1px rgba(0,0,0,.14)}' +
    '.cas-foot{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;font-size:12.5px;color:var(--ink-3,#6f6c65)}' +
    '.cas-foot button{min-height:30px;padding:0 12px;border-radius:8px;background:var(--fill,#eeece8);color:var(--ink-2,#55524c);font-size:13px}' +
    '.cas-foot button:hover{color:var(--ink,#23221f)}';
  function addCss(doc) {
    if (doc.getElementById('chain-agent-css')) { return; }
    var el = doc.createElement('style');
    el.id = 'chain-agent-css';
    el.textContent = CSS;
    doc.head.appendChild(el);
  }

  /* Open Bot Avatar를 불러온다(한 번). 핵심, 브라우저 마운트, 털·유리 재질, 갤러리의 모양 */
  function load(base) {
    if (!loading) {
      var at = function (p) { return new root.URL((base || 'vendor/open-bot-avatar/') + p, HERE).href; };
      loading = Promise.all([
        import(at('index.js')), import(at('dom/index.js')), import(at('dom/materials/fluffy.js')), import(at('dom/materials/glass.js')), import(at('gallery.js'))
      ]).then(function (m) {
        core = m[0];
        dom = m[1];
        fluffy = m[2].fluffy;
        glass = m[3].glass;
        /* 갤러리의 모양과 라이브러리에 든 예제를 모양 목록에 더한다. 규칙에 맞는 것만 */
        var more = m[4].gallery.map(function (g) { return g.def; }).concat(core.examples || []), have = {}, i;
        for (i = 0; i < SHAPES.length; i++) { have[SHAPES[i].id] = 1; }
        for (i = 0; i < more.length; i++) {
          var def = more[i];
          if (!def || have[def.id]) { continue; }
          var ok = core.validateAvatar(def);
          if (!ok.ok) { continue; }
          have[def.id] = 1;
          SHAPES.push({ id: def.id, ko: KO[def.id] || def.name, def: ok.value });
        }
        return core;
      });
    }
    return loading;
  }

  /* 코드 글자 형태는 프레임마다 다시 찍어야 해서 따로 시계를 돌린다. 나머지는 라이브러리가 돌린다 */
  var loop = { list: [], raf: 0, last: 0 }, pointer = null, tracking = false;
  function tick(now) {
    var dt = loop.last ? Math.min(0.1, Math.max(0, (now - loop.last) / 1000)) : 1 / 60;
    loop.last = now;
    for (var i = loop.list.length - 1; i >= 0; i--) {
      try { loop.list[i].tick(dt); } catch (err) { if (root.console) { root.console.error(err); } }
    }
    if (loop.list.length) { loop.raf = root.requestAnimationFrame(tick); } else { loop.raf = 0; loop.last = 0; }
  }
  function track() {
    if (tracking || !root.addEventListener) { return; }
    tracking = true;
    root.addEventListener('pointermove', function (e) { pointer = { x: e.clientX, y: e.clientY }; }, { passive: true });
    root.addEventListener('pointerdown', function (e) { pointer = { x: e.clientX, y: e.clientY }; }, { passive: true });
    root.addEventListener('pointerout', function (e) { if (!e.relatedTarget) { pointer = null; } });
    root.addEventListener('blur', function () { pointer = null; });
  }

  /* 모양의 바닥과 가운데: 경로를 작은 판에 그려서 잰다. 코드 글자 형태가 그림자와 줄을 맞추는 데 쓴다 */
  var boxes = {};
  function boxOf(shape, doc) {
    if (boxes[shape.id]) { return boxes[shape.id]; }
    var out = { base: 86, cx: 50, hw: 30 };
    try {
      var c = doc.createElement('canvas');
      c.width = 100; c.height = 100;
      var x = c.getContext('2d');
      x.fill(new root.Path2D(shape.def.body.path));
      var d = x.getImageData(0, 0, 100, 100).data, lo = 100, hi = 0, bottom = 0;
      for (var r = 0; r < 100; r++) { for (var q = 0; q < 100; q++) { if (d[(r * 100 + q) * 4 + 3] > 60) { if (q < lo) { lo = q; } if (q > hi) { hi = q; } bottom = r; } } }
      if (hi > lo) { out = { base: bottom + 1, cx: (lo + hi + 1) / 2, hw: (hi - lo + 1) / 2 }; }
    } catch (err) { /* 못 재면 어림값을 쓴다 */ }
    boxes[shape.id] = out;
    return out;
  }

  function Agent(host, opts) {
    var o = {}, k;
    for (k in DEFAULTS) { o[k] = DEFAULTS[k]; }
    for (k in opts || {}) { o[k] = opts[k]; }
    /* 형태·모양·색상을 따로 주지 않은 캐릭터는 설정을 따른다 */
    this.follow = o.form == null && o.shape == null && o.color == null;
    o.form = validForm(o.form) ? o.form : config.form;
    o.shape = o.shape || config.shape;
    o.color = validColor(o.color) ? o.color : config.color;
    this.o = o;
    this.host = host;
    addCss(host.ownerDocument);
    host.classList.add('ca');
    this.state = STATES[o.state] ? o.state : 'idle';
    this.mode = o.mode === 'auto' ? 'auto' : 'confirm';
    this.gaze = null;
    this.t = Math.random() * 20;
    this.flowT = Math.random() * 40;
    this.weave = this.mode === 'confirm' ? 1 : 0;
    this.visible = true;
    this.paintAt = -1;
    this.label();
    agents.push(this);
    var self = this;
    load().then(function () { if (self.host) { self.build(); } }, function (err) {
      if (root.console) { root.console.error('chain-agent.js: Open Bot Avatar를 불러오지 못했습니다', err); }
    });
  }

  Agent.prototype.label = function () {
    this.host.setAttribute('role', 'img');
    this.host.setAttribute('aria-label', 'PJH chain 에이전트: ' + STATES[this.state].ko);
  };

  Agent.prototype.look = function (x, y) {
    this.gaze = x == null ? null : { x: Math.max(-1, Math.min(1, x)), y: Math.max(-1, Math.min(1, y || 0)) };
    this.push();
    return this;
  };
  Agent.prototype.lookNow = function () { return this.gaze || STATES[this.state].look || null; };
  /* 지금 상태를 Open Bot Avatar의 옵션으로 옮긴다 */
  Agent.prototype.options = function () {
    var o = this.o, D = STATES[this.state];
    return {
      definition: shapeOf(o.shape).def,
      color: o.color,
      eyeColor: eyeFor(o.color),
      material: o.form === 'fluffy' ? fluffy : (o.form === 'glass' ? glass : 'flat'),
      depth: o.depth,
      state: D.oba,
      mood: D.mood || 'neutral',
      followPointer: true,
      lookAt: this.lookNow(),
      label: ''
    };
  };
  Agent.prototype.push = function () {
    if (this.avatar) { this.avatar.update(this.options()); }
    else if (this.glyphs) { this.paint(true); }
  };
  Agent.prototype.paintVars = function () {
    this.host.style.width = this.o.size + 'px';
    this.host.style.setProperty('--ca-color', this.o.color);
    this.host.style.setProperty('--ca-eye', eyeFor(this.o.color));
  };

  /* 형태를 짓는다. 털·민무늬·유리는 Open Bot Avatar의 mountAvatar가 그리고, 코드 글자는 아래 paint가 찍는다 */
  Agent.prototype.build = function () {
    var o = this.o, doc = this.host.ownerDocument, i;
    this.clear();
    this.paintVars();
    if (o.form !== 'glyph') {
      this.box = doc.createElement('div');
      this.box.className = 'ca-box';
      this.host.appendChild(this.box);
      this.avatar = dom.mountAvatar(this.box, this.options());
      return;
    }
    var g = this.glyphs = { root: doc.createElement('div'), inner: doc.createElement('div'), pre: {}, paths: {} };
    g.root.className = 'ca-gl';
    g.inner.className = 'ca-in';
    var names = ['cool', 'heat'];
    for (i = 0; i < names.length; i++) {
      var p = doc.createElement('pre');
      p.className = 'ca-l ca-' + names[i];
      p.setAttribute('aria-hidden', 'true');
      g.inner.appendChild(p);
      g.pre[names[i]] = p;
    }
    g.root.appendChild(g.inner);
    g.eyes = doc.createElementNS(NS, 'svg');
    g.eyes.setAttribute('class', 'ca-eyes');
    g.eyes.setAttribute('aria-hidden', 'true');
    g.eyes.setAttribute('preserveAspectRatio', 'none');
    g.root.appendChild(g.eyes);
    g.mask = doc.createElement('canvas');
    g.ctx = g.mask.getContext('2d', { willReadFrequently: true });
    g.animator = core.createAnimator();
    this.host.appendChild(g.root);
    this.layout();
    track();
    var self = this;
    if (root.IntersectionObserver) {
      try {
        g.io = new root.IntersectionObserver(function (es) { es.forEach(function (e) { self.visible = e.isIntersecting; }); });
        g.io.observe(this.host);
      } catch (err) { g.io = null; }
    }
    if (doc.fonts && doc.fonts.ready) { doc.fonts.ready.then(function () { if (self.glyphs === g) { self.layout(); self.paint(true); } }); }
    this.paint(true);
    if (root.requestAnimationFrame && loop.list.indexOf(this) < 0) {
      loop.list.push(this);
      if (!loop.raf) { loop.last = 0; loop.raf = root.requestAnimationFrame(tick); }
    }
  };

  Agent.prototype.clear = function () {
    var i = loop.list.indexOf(this);
    if (i >= 0) { loop.list.splice(i, 1); }
    if (this.avatar) { this.avatar.destroy(); this.avatar = null; }
    if (this.box && this.box.parentNode === this.host) { this.host.removeChild(this.box); }
    this.box = null;
    if (this.glyphs) {
      if (this.glyphs.io) { try { this.glyphs.io.disconnect(); } catch (err) {} }
      if (this.glyphs.root.parentNode === this.host) { this.host.removeChild(this.glyphs.root); }
      this.glyphs = null;
    }
  };

  /* ── 조작은 이 함수 하나다. 'searching' 같은 이름이나 { state, mode, form, shape, color, size, depth, cell }을 넘긴다 ── */
  Agent.prototype.set = function (patch) {
    if (typeof patch === 'string') { patch = { state: patch }; }
    patch = patch || {};
    var o = this.o, rebuild = false, changed = false;
    if ((patch.mode === 'auto' || patch.mode === 'confirm') && patch.mode !== this.mode) { this.mode = patch.mode; o.mode = patch.mode; changed = true; }
    if (validForm(patch.form) && patch.form !== o.form) { rebuild = rebuild || patch.form === 'glyph' || o.form === 'glyph'; o.form = patch.form; }
    if (typeof patch.shape === 'string' && patch.shape !== o.shape) { o.shape = patch.shape; rebuild = rebuild || o.form === 'glyph'; }
    if (validColor(patch.color)) { o.color = patch.color; }
    if (patch.depth != null) { o.depth = patch.depth; }
    if (patch.size && patch.size !== o.size) { o.size = patch.size; rebuild = rebuild || o.form === 'glyph'; }
    if (patch.cell && patch.cell !== o.cell) { o.cell = patch.cell; rebuild = rebuild || o.form === 'glyph'; }
    if (patch.state && STATES[patch.state] && patch.state !== this.state) { this.state = patch.state; changed = true; }
    if (changed) {
      this.label();
      if (o.onState) { o.onState(this.state, this.mode); }
    }
    if (core && this.host) {
      this.paintVars();
      if (rebuild) { this.build(); } else { this.push(); }
    }
    /* 끝남은 잠시 뒤 대기로 돌아간다 */
    root.clearTimeout(this.settleTimer);
    if (this.state === 'done' && o.settle > 0) {
      var self = this;
      this.settleTimer = root.setTimeout(function () { if (self.host && self.state === 'done') { self.set('idle'); } }, o.settle * 1000);
    }
    return this;
  };

  /* 백엔드가 흘려보내는 줄 하나(app/API.md 0절, 2절)를 상태로 바꾼다. 스트림의 onEvent에 그대로 물리면 된다.
       start            → 검색 중(쓰는 차례 chatWrite면 쓰는 중)
       tool read·find   → 검색 중            tool write·edit·code → 쓰는 중
       delta·say        → 답하는 중
       done + request   → 승인 대기          done ok:true → 끝남          done ok:false → 오류
     queued, turn, tool_done과 모르는 줄은 상태를 바꾸지 않는다.
     입력 칸에 글이 있는지는 백엔드가 모르므로 프런트엔드가 { type: 'input', empty: 참/거짓 }으로 넣는다. */
  Agent.prototype.feed = function (ev) {
    if (!ev || !ev.type) { return this; }
    var t = ev.type;
    if (t === 'input') { return this.set(ev.empty ? 'idle' : 'listening'); }
    if (t === 'start') { return this.set(ev.kind === 'chatWrite' ? 'writing' : 'searching'); }
    if (t === 'tool') { return this.set(ev.kind === 'read' || ev.kind === 'find' ? 'searching' : 'writing'); }
    if (t === 'delta' || t === 'say') { return this.set('answering'); }
    if (t === 'done') { return this.set(ev.ok === false ? 'error' : (ev.request ? 'awaiting' : 'done')); }
    return this;
  };

  /* ── 여기부터는 코드 글자 형태만의 일이다 ── */
  Agent.prototype.layout = function () {
    var o = this.o, g = this.glyphs, doc = this.host.ownerDocument, bx = boxOf(shapeOf(o.shape), doc);
    var cell = Math.max(1.4, Math.min(5, Number(o.cell) || 2.6));
    var cols = Math.round(VW / cell), cw = VW / cols, rh = cw * ASPECT;
    var above = Math.round((bx.base + 18) / rh), rows = above + 2, y0 = bx.base - above * rh;
    var probe = doc.createElement('pre');
    probe.className = 'ca-l';
    probe.style.visibility = 'hidden';
    probe.textContent = new Array(51).join('X');
    g.inner.appendChild(probe);
    var px = probe.offsetWidth / 50;
    g.inner.removeChild(probe);
    if (!(px > 1)) { px = 6; }
    var lh = px * ASPECT, k = o.size / (cols * px);
    g.inner.style.width = (cols * px).toFixed(2) + 'px';
    g.inner.style.height = (rows * lh).toFixed(2) + 'px';
    g.inner.style.transform = 'scale(' + k.toFixed(5) + ')';
    g.pre.cool.style.lineHeight = g.pre.heat.style.lineHeight = lh.toFixed(3) + 'px';
    g.root.style.width = o.size + 'px';
    g.root.style.height = (rows * lh * k).toFixed(2) + 'px';
    this.host.style.setProperty('--ca-halo', (o.size / VW * 3).toFixed(2) + 'px');
    g.eyes.setAttribute('viewBox', VX + ' ' + y0.toFixed(3) + ' ' + VW + ' ' + (rows * rh).toFixed(3));
    g.mask.width = cols;
    g.mask.height = rows;
    g.grid = { cols: cols, rows: rows, cw: cw, rh: rh, y0: y0, above: above, box: bx };
    g.shown = null;
    g.eyesShown = '';
  };

  Agent.prototype.tick = function (dt) {
    if (!this.glyphs || !this.visible || !this.host || this.host.ownerDocument.hidden) { return; }
    this.t += dt;
    this.flowT += dt * (this.mode === 'auto' ? 1.6 : 1);
    this.weave += ((this.mode === 'confirm' ? 1 : 0) - this.weave) * Math.min(1, dt * 3);
    if (this.t - this.paintAt >= 1 / Math.max(5, this.o.fps) - 0.004) { this.paint(); }
  };

  /* 한 프레임: Open Bot Avatar가 자세와 윤곽을 계산하고(avatarFrame), 여기서는 그 윤곽을 글자로 찍기만 한다 */
  Agent.prototype.paint = function (force) {
    var g = this.glyphs, o = this.o;
    if (!g || !g.grid) { return; }
    this.paintAt = this.t;
    var G = g.grid, shape = shapeOf(o.shape), D = STATES[this.state], bx = G.box, i;
    var rm = false;
    try { rm = !!(root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (err) { rm = false; }
    var target = this.lookNow();
    if (!target && pointer) {
      var box = this.host.getBoundingClientRect();
      if (box.width > 0) { target = core.pointerGaze(pointer, box, { x: (shape.def.eyes.x - VX) / VW, y: 0.45 }); }
    }
    var mood = D.mood || 'neutral';
    var stepped = g.animator.step({ now: this.t * 1000, state: D.oba, mood: mood, target: target, hold: false, reducedMotion: rm });
    var frame = core.avatarFrame(shape.def, { depth: o.depth, state: D.oba, mood: mood, stateAge: stepped.stateAge, motionBlend: stepped.motionBlend, time: this.t, gaze: stepped.gaze, reducedMotion: rm });

    var cols = G.cols, rows = G.rows, cw = G.cw, rh = G.rh, y0 = G.y0, ctx = g.ctx, R = frame.root;
    var sx = 1 / cw, sy = 1 / rh;
    /* 윤곽을 칸 하나가 한 점인 판에 그린다. 몸과 표시는 빨강, 띠는 초록. 점의 진하기가 그 칸이 덮인 정도다 */
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, cols, rows);
    var defs = {}, eyeMarkup = '';
    for (i = 0; i < frame.paths.length; i++) { defs[frame.paths[i].id] = frame.paths[i]; }
    for (i = 0; i < frame.shapes.length; i++) {
      var sh = frame.shapes[i];
      if (sh.kind === 'eye') { eyeMarkup += eyeSvg(sh, R); continue; }
      ctx.setTransform(sx, 0, 0, sy, -VX * sx, -y0 * sy);
      ctx.transform(R[0], R[1], R[2], R[3], R[4], R[5]);
      ctx.transform(sh.matrix[0], sh.matrix[1], sh.matrix[2], sh.matrix[3], sh.matrix[4], sh.matrix[5]);
      if (sh.kind === 'slice') {
        var def = defs[sh.path];
        if (!def) { continue; }
        var p2 = g.paths[def.id];
        if (!p2 || p2.d !== def.d) { p2 = g.paths[def.id] = { d: def.d, path: new root.Path2D(def.d) }; }
        ctx.fillStyle = '#ff0000';
        ctx.fill(p2.path, def.evenOdd ? 'evenodd' : 'nonzero');
      } else {
        ctx.fillStyle = '#00ff00';
        ctx.fill(new root.Path2D(sh.d));
      }
    }
    if (eyeMarkup !== g.eyesShown) { g.eyesShown = eyeMarkup; g.eyes.innerHTML = eyeMarkup; }
    var px = ctx.getImageData(0, 0, cols, rows).data;

    /* 몸 안의 글자 줄은 몸을 따라 움직인다: 칸의 자리를 몸의 움직임(root)만큼 되돌려서 읽는다 */
    var det = R[0] * R[3] - R[1] * R[2] || 1;
    var ia = R[3] / det, ib = -R[1] / det, ic = -R[2] / det, id = R[0] / det;
    var ie = -(ia * R[4] + ic * R[5]), jf = -(ib * R[4] + id * R[5]);
    var gone = 1 - Math.max(0, Math.min(1, frame.surface.scale));     /* 몸이 표시(점 셋, 느낌표)로 바뀐 정도 */
    var ft = this.flowT, weave = this.weave;
    var outCool = [], outHeat = [];
    for (var r = 0; r < rows; r++) {
      var Y = y0 + (r + 0.5) * rh, lc = '', lh = '';
      for (var c = 0; c < cols; c++) {
        var X = VX + (c + 0.5) * cw, at = (r * cols + c) * 4;
        var A = px[at + 3] / 255, red = px[at], green = px[at + 1], sum = red + green + 1;
        var body = A * red / sum, ribbon = A * green / sum, ch = ' ', cool = false;
        if (body > 0.04 && body >= ribbon) {
          var ux = ia * X + ic * Y + ie, uy = ib * X + id * Y + jf;
          var lx = (ux - bx.cx) * K, ly = (bx.base - uy) * K, best = 0, coolBand = 0;
          for (i = 0; i < BANDS.length; i++) {
            var L = BANDS[i], ph = L.k * lx - L.dir * L.w * ft + L.p;
            var d = L.y + L.a * (Math.cos(ph) + 0.3 * Math.cos(2 * ph)) - ly;
            if (d < -9 || d > 30) { continue; }
            var bv = Math.exp(-(d * d) / 22);
            if (d > 0) { bv = Math.max(bv, 0.6 * Math.exp(-d / 10)); }
            if (bv > best) { best = bv; coolBand = L.cool && d > -5 && d < 7; }
          }
          cool = coolBand && gone < 0.5 && weave > hash(c * 3 + 7, r * 5 + 1) * 0.98;
          ch = glyph((0.6 + 0.4 * best + (hash(c, r) - 0.5) * 0.14) * Math.min(1, body * 1.15));
        } else if (ribbon > 0.1) {
          /* 띠: 일하는 중과 끝남에서 몸을 도는 리본. 회색 글자로 찍는다 */
          ch = glyph((0.5 + 0.4 * hash(c, r)) * Math.min(1, ribbon * 1.3));
          cool = true;
        } else if (r >= G.above) {
          /* 발밑 그림자 */
          var q = (X - bx.cx) / (bx.hw * 0.95 * (1 - 0.45 * gone));
          ch = glyph(Math.exp(-q * q * 2.2) * 0.42 * (1 - 0.4 * gone) * (r === G.above ? 1 : 0.42) * (0.7 + 0.6 * hash(c, r + 50)));
          cool = true;
        }
        if (ch !== ' ' && cool) { lc += ch; lh += ' '; } else { lc += ' '; lh += ch; }
      }
      outCool.push(lc);
      outHeat.push(lh);
    }
    var a = outCool.join('\n'), b = outHeat.join('\n');
    if (!force && g.shown && g.shown[0] === a && g.shown[1] === b) { return; }
    g.shown = [a, b];
    g.pre.cool.textContent = a;
    g.pre.heat.textContent = b;
  };

  /* 눈은 글자 위에 도형으로 올린다. Open Bot Avatar가 준 모양(알약, 웃는 활, 가는 눈) 그대로다 */
  function eyeSvg(sh, R) {
    var m = sh.mark, inner;
    if (m.shape === 'pill') {
      inner = '<rect class="ef" x="' + f2(m.x) + '" y="' + f2(m.y) + '" width="' + f2(m.width) + '" height="' + f2(m.height) + '" rx="' + f2(m.radius) + '"></rect>';
    } else if (m.shape === 'arc') {
      inner = '<path class="eh" d="' + m.d + '" stroke-width="' + f2(m.strokeWidth + 3) + '"></path><path class="ea" d="' + m.d + '" stroke-width="' + f2(m.strokeWidth) + '"></path>';
    } else {
      inner = '<path class="ef" d="' + m.d + '"></path>';
    }
    return '<g transform="' + mat(R) + '"><g transform="' + mat(sh.matrix) + '">' + inner + '</g></g>';
  }

  Agent.prototype.destroy = function () {
    var i = agents.indexOf(this);
    if (i >= 0) { agents.splice(i, 1); }
    root.clearTimeout(this.settleTimer);
    this.clear();
    if (this.host) {
      this.host.classList.remove('ca');
      this.host.style.width = '';
    }
    this.host = null;
  };

  /* ── 설정 조작판: 형태, 모양, 색상. 설정 화면의 빈 요소에 넣는다 ── */
  function mountSettings(host) {
    var doc = host.ownerDocument, alive = true;
    addCss(doc);
    var el = doc.createElement('div');
    el.className = 'cas';
    el.innerHTML =
      '<div class="cas-g"><div class="cas-h"><span>형태</span><b data-v="form"></b></div><div class="cas-seg" role="group" aria-label="형태" data-g="form"></div></div>' +
      '<div class="cas-g"><div class="cas-h"><span>모양</span><b data-v="shape"></b></div><div class="cas-shapes" role="group" aria-label="모양" data-g="shape"></div></div>' +
      '<div class="cas-g"><div class="cas-h"><span>색상</span><b data-v="color"></b></div><div class="cas-colors" role="group" aria-label="색상" data-g="color"></div></div>' +
      '<div class="cas-foot"><span>고르면 바로 바뀌고 이 기기에 저장됩니다</span><button type="button" data-reset>기본값으로</button></div>';
    host.appendChild(el);
    var q = function (s) { return el.querySelector(s); };
    var formEl = q('[data-g="form"]'), shapeEl = q('[data-g="shape"]'), colorEl = q('[data-g="color"]');
    var pick = null;

    FORMS.forEach(function (f) {
      var b = doc.createElement('button');
      b.type = 'button';
      b.dataset.id = f.id;
      b.textContent = f.ko;
      b.addEventListener('click', function () { configure({ form: f.id }); });
      formEl.appendChild(b);
    });
    COLORS.forEach(function (c) {
      var b = doc.createElement('button');
      b.type = 'button';
      b.dataset.id = c.hex;
      b.title = c.ko;
      b.setAttribute('aria-label', c.ko);
      b.style.background = c.hex;
      b.addEventListener('click', function () { configure({ color: c.hex }); });
      colorEl.appendChild(b);
    });
    var lab = doc.createElement('label');
    lab.className = 'cas-pick';
    lab.innerHTML = '<input type="color" aria-label="색 직접 고르기"><span>직접 고르기</span>';
    colorEl.appendChild(lab);
    pick = lab.querySelector('input');
    pick.addEventListener('input', function () { configure({ color: pick.value }); });
    q('[data-reset]').addEventListener('click', function () { configure(BASE); });

    function thumbs() {
      if (!core) { return; }
      shapeEl.textContent = '';
      SHAPES.forEach(function (s) {
        var b = doc.createElement('button');
        b.type = 'button';
        b.dataset.id = s.id;
        b.title = s.ko;
        b.setAttribute('aria-label', s.ko);
        try { b.innerHTML = core.renderAvatarSvg(s.def, { color: config.color, eyeColor: eyeFor(config.color), reducedMotion: true }); } catch (err) { b.textContent = s.ko; }
        var svg = b.querySelector('svg');
        if (svg) { svg.removeAttribute('role'); svg.setAttribute('aria-hidden', 'true'); var t = svg.querySelector('title'); if (t) { svg.removeChild(t); } }
        b.addEventListener('click', function () { configure({ shape: s.id }); });
        shapeEl.appendChild(b);
      });
    }
    function sync(c, changed) {
      if (!alive) { return; }
      if (!changed || changed.color) { thumbs(); }
      var set = function (group, id) {
        Array.prototype.forEach.call(group.querySelectorAll('button'), function (b) { b.setAttribute('aria-pressed', b.dataset.id === id ? 'true' : 'false'); });
      };
      set(formEl, c.form);
      set(shapeEl, c.shape);
      set(colorEl, c.color);
      var f = FORMS.filter(function (x) { return x.id === c.form; })[0];
      var col = COLORS.filter(function (x) { return x.hex === c.color; })[0];
      q('[data-v="form"]').textContent = f ? f.ko : c.form;
      q('[data-v="shape"]').textContent = shapeOf(c.shape).ko;
      q('[data-v="color"]').textContent = (col ? col.ko + ' ' : '') + c.color;
      pick.value = c.color;
    }
    watchers.push(sync);
    sync(config, null);
    load().then(function () { sync(config, null); }, function () {});
    return {
      destroy: function () {
        alive = false;
        var i = watchers.indexOf(sync);
        if (i >= 0) { watchers.splice(i, 1); }
        if (el.parentNode === host) { host.removeChild(el); }
      }
    };
  }

  var ChainAgent = {
    load: load,
    mount: function (host, opts) { return new Agent(host, opts); },
    mountSettings: mountSettings,
    config: function () { return { form: config.form, shape: config.shape, color: config.color }; },
    configure: configure,
    onConfig: function (fn) { watchers.push(fn); return function () { var i = watchers.indexOf(fn); if (i >= 0) { watchers.splice(i, 1); } }; },
    shapes: function () { return SHAPES.map(function (s) { return { id: s.id, ko: s.ko }; }); },
    STATES: STATES,
    ORDER: ORDER,
    FORMS: FORMS,
    COLORS: COLORS
  };
  root.ChainAgent = ChainAgent;
})(typeof window !== 'undefined' ? window : globalThis);
