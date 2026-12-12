/* 그래프 뷰 (#/graph, #/graph/<문서 경로>, #/graph/company).
   본보기는 옵시디언의 그래프 뷰다: 문서가 점, 링크가 선, 선이 많은 문서일수록 크고, 링크 없는 문서는 둘레에 흩어진다.
   자료는 GET /api/graph(app/lib/graph.js)가 준다. 본문은 오지 않는다. 제목과 경로뿐이다.
   옵시디언과 다른 것은 근거 사슬이다. 위키 쪽을 누르면 그 쪽에서 원본, 작업 문서, 파일 원본으로 이어지는 사슬만 주황으로 남고
   그 선을 따라 점이 흐른다. 사슬의 선은 탐색 화면과 답의 출처에 나오는 것과 같다(chain.js가 따라간 그대로다).

   그리는 일은 force-graph(vendor/force-graph, MIT, Vasco Asturiano)가 한다: 캔버스, 힘 기반 배치, 확대와 끌기, 가리킨 점 알아내기.
   이 파일이 하는 일은 색과 모양(토큰에서 읽는다), 강조(가리킨 문서와 이웃, 근거 사슬), 이름표, 검색, 필터, 오른쪽 칸이다.
   범례이자 필터인 줄은 옆 칸의 둘째 칸에 나오고(side-menu.js), 옆 칸을 접었거나 좁은 화면이면 캔버스 위의 상자에 나온다. */
(function () {
'use strict';
var PJH = window.PJH;
if (!PJH || !PJH.pages) { return; }
var api = PJH.api, ui = PJH.ui, esc = ui.esc, num = ui.num, enc = ui.enc, IC = ui.IC;
var root = document.getElementById('v-page'), barR = document.getElementById('bar-r'), sideBox = document.getElementById('side-menu');

var LIB = '/vendor/force-graph/force-graph.min.js';
var TAU = Math.PI * 2, PAD = 56, LABEL_PX = 11.5;
var STORE_NAME = { PJHbrain: 'PJH 브레인', PJHmd: 'PJH md', PJHfile: 'PJH file' };
/* 필터의 줄: 저장소마다 [줄 id, 이름, 그 줄에 드는 종류들]. 줄 id는 범례 표시(gv-mk-…)의 이름이기도 하다 */
var ROWS = [
  ['PJHbrain', [['wiki', '위키', ['wiki']], ['raw', '원본', ['raw', 'card']], ['mine', '내 기록', ['mine']], ['brain', '목차와 그 밖의 문서', ['index', 'brain']]]],
  ['PJHmd', [['md', '작업 문서', ['md', 'attach']]]],
  ['PJHfile', [['file', '파일', ['file']]]]
];
var ROW_OF = { system: 'system' };
ROWS.forEach(function (g) { g[1].forEach(function (r) { r[2].forEach(function (k) { ROW_OF[k] = r[0]; }); }); });
/* 캔버스에 그리는 모양: 채우는 색, 테두리 색, 마름모인지. 색 이름은 palette()가 토큰에서 읽은 값이다 */
var STYLE = {
  wiki: ['heat', '', 0], raw: ['heatSoft', '', 0], card: ['card', 'heatSoft', 0], mine: ['heatInk', '', 0], index: ['heatTint', 'heatLine', 0], brain: ['heatTint', 'heatLine', 0],
  md: ['ink3', '', 0], attach: ['ink', '', 1], file: ['ink', '', 1], system: ['line2', '', 0]
};
var ICON = {
  search: '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5"></circle><path d="m20 20-4.200-4.200"></path></svg>',
  plus: '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5.500v13"></path><path d="M5.500 12h13"></path></svg>',
  minus: '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M5.500 12h13"></path></svg>',
  fit: '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M4.500 9V6A1.500 1.500 0 0 1 6 4.500h3"></path><path d="M15 4.500h3A1.500 1.500 0 0 1 19.500 6v3"></path><path d="M19.500 15v3a1.500 1.500 0 0 1-1.500 1.500h-3"></path><path d="M9 19.500H6A1.500 1.500 0 0 1 4.500 18v-3"></path></svg>'
};

var G = {
  data: null, company: false, error: '', loading: false, want: '',
  nodes: [], links: [], byId: {}, adj: {}, chainTypes: { cites: 1, card: 1, source: 1, file: 1, made_from: 1 },
  off: { system: true }, orphans: true, view: { nodes: [], links: [] }, vis: {},
  fg: null, ro: null, w: 0, h: 0, k: 1, fitted: false, touched: false, refocus: false,
  hover: null, sel: null, chainOn: false, chain: null, uses: null,
  q: '', all: [], hits: [], hitAt: 0, open: false, legendOpen: null, revealed: false,
  hlNodes: null, hlLinks: null, hlChain: false, fade: 0, fadeTo: 0, raf: 0
};
var C = null, F = { f: -1 };

function here() { return /^#\/graph(\/|$)/.test(location.hash); }
function calm() { return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); }
function norm(s) { return String(s || '').normalize('NFC').toLowerCase().trim(); }
function $(id) { return document.getElementById(id); }

// ── 색: 시안의 토큰에서 읽는다 ─────────────────────────────────────────
function css(name, fallback) { var v = getComputedStyle(document.documentElement).getPropertyValue(name).trim(); return v || fallback; }
function rgb(hex) {
  var h = String(hex).replace('#', '');
  if (h.length === 3) { h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2]; }
  var n = parseInt(h, 16);
  return isNaN(n) ? '35, 34, 31' : ((n >> 16) & 255) + ', ' + ((n >> 8) & 255) + ', ' + (n & 255);
}
function rgba(c, a) { return 'rgba(' + c + ', ' + a.toFixed(3) + ')'; }
function palette() {
  C = {
    bg: css('--bg', '#faf9f7'), card: css('--card', '#ffffff'), ink: css('--ink', '#23221f'), ink2: css('--ink-2', '#55524c'), ink3: css('--ink-3', '#6f6c65'), ink4: css('--ink-4', '#a6a29a'),
    line2: css('--line-2', '#d9d6d0'), heat: css('--heat', '#fa5d19'), heatInk: css('--heat-ink', '#c2410c'), heatSoft: css('--heat-soft', '#f0a47c'), heatLine: css('--heat-line', '#f5c4aa'), heatTint: css('--heat-tint', '#fdeee6'),
    font: css('--font-sans', 'sans-serif')
  };
  C.inkRgb = rgb(C.ink);
  C.heatRgb = rgb(C.heat);
  F.f = -1;
  G.nodes.forEach(paint);
}
/* 문서 하나의 모양을 정해 둔다. 링크가 많을수록 크다. 링크 없는 작업 문서는 한 단계 옅다 */
function paint(n) {
  var s = STYLE[n.kind] || STYLE.md;
  n.r = Math.min(17, (n.kind === 'wiki' ? 3.3 : 2.5) + 1.45 * Math.sqrt(n.degree));
  n.sq = s[2];
  if (C) { n.c = n.kind === 'md' && !n.degree ? C.ink4 : C[s[0]]; n.ring = s[1] ? C[s[1]] : ''; }
}

// ── 자료 ───────────────────────────────────────────────────────────────
var libLoading = null;
function loadLib() {
  if (window.ForceGraph) { return Promise.resolve(); }
  if (!libLoading) {
    libLoading = new Promise(function (ok, bad) {
      var s = document.createElement('script');
      s.src = LIB;
      s.onload = function () { ok(); };
      s.onerror = function () { libLoading = null; bad(new Error('그리는 라이브러리(force-graph)를 불러오지 못했습니다')); };
      document.head.appendChild(s);
    });
  }
  return libLoading;
}
/* 받은 자료를 화면의 것으로 만든다. 전에 잡아 둔 자리는 그대로 쓴다. 바뀐 것이 없으면 false */
function take(d) {
  if (G.data && G.data.builtAt === d.builtAt && G.data.company === d.company) { return false; }
  var old = G.byId, byId = {}, adj = {};
  d.nodes.forEach(function (n) {
    var o = old[n.id];
    if (o && o.x !== undefined) { n.x = o.x; n.y = o.y; }
    n.lt = norm(n.title);
    n.lb = norm(n.id.split('/').pop());
    n.lg = norm(n.group);
    byId[n.id] = n;
    adj[n.id] = [];
    paint(n);
  });
  d.links.forEach(function (l) {
    l.sid = l.source;
    l.tid = l.target;
    adj[l.sid].push({ n: byId[l.tid], l: l, out: true });
    adj[l.tid].push({ n: byId[l.sid], l: l, out: false });
  });
  /* 근거 사슬의 선을 뒤에 둔다. 그리는 차례가 이 차례라서 사슬이 다른 선 위에 온다 */
  var chain = {};
  (d.chainTypes || []).forEach(function (t) { chain[t] = 1; });
  G.chainTypes = chain;
  d.links.sort(function (a, b) { return (chain[a.type] ? 1 : 0) - (chain[b.type] ? 1 : 0); });
  G.data = d;
  G.nodes = d.nodes;
  G.links = d.links;
  G.byId = byId;
  G.adj = adj;
  G.hover = null;
  G.sel = G.sel && byId[G.sel.id] ? byId[G.sel.id] : null;
  return true;
}
function shown(n) { return !G.off[ROW_OF[n.kind] || 'md'] && (G.orphans || n.degree > 0); }
/* 필터에 맞는 문서와 링크만 추린다 */
function sift() {
  var vis = {};
  var nodes = G.nodes.filter(function (n) { if (shown(n)) { vis[n.id] = 1; return true; } return false; });
  var links = G.links.filter(function (l) { return vis[l.sid] && vis[l.tid]; });
  G.vis = vis;
  G.view = { nodes: nodes, links: links };
}

// ── 그리기: 문서, 선, 이름표 ───────────────────────────────────────────
function lerp(a, b, t) { return a + (b - a) * t; }
/* 한 장을 그리기 전에 그 장에서 쓸 선의 색을 정한다. 강조가 들어오고 나가는 동안 조금씩 바뀐다 */
function pre(ctx, k) {
  G.k = k;
  var f = G.hlNodes ? G.fade : 0;
  if (f === F.f) { return; }
  F.f = f;
  F.link = rgba(C.inkRgb, 0.15);
  F.chain = rgba(C.heatRgb, 0.55);
  F.linkDim = rgba(C.inkRgb, lerp(0.15, 0.035, f));
  F.linkHot = rgba(C.inkRgb, lerp(0.15, 0.62, f));
  F.chainDim = rgba(C.heatRgb, lerp(0.55, 0.07, f));
  F.chainHot = rgba(C.heatRgb, lerp(0.55, 1, f));
}
function isChain(l) { return G.chainTypes[l.type] === 1; }
function linkColor(l) {
  if (!G.hlLinks) { return isChain(l) ? F.chain : F.link; }
  if (G.hlLinks.has(l)) { return isChain(l) ? F.chainHot : F.linkHot; }
  return isChain(l) ? F.chainDim : F.linkDim;
}
function linkWidth(l) {
  if (G.hlLinks && G.hlLinks.has(l)) { return isChain(l) ? 1.9 : 1.25; }
  return isChain(l) ? 1.05 : 0.7;
}
/* 근거 사슬을 강조하는 동안: 사슬의 선에 화살촉을 달고, 쪽에서 원본 쪽으로 점이 흐른다 */
function flowing(l) { return G.hlChain && G.fadeTo === 1 && G.hlLinks && G.hlLinks.has(l) && isChain(l); }
function arrowLen(l) { return flowing(l) ? 6.5 / Math.sqrt(G.k || 1) : 0; }
function photons(l) { return flowing(l) && !calm() ? 2 : 0; }
function photonSpeed(l) {
  var dx = l.target.x - l.source.x, dy = l.target.y - l.source.y;
  return 0.42 / Math.max(14, Math.sqrt(dx * dx + dy * dy));
}
function alphaOf(n) { return G.hlNodes && !G.hlNodes.has(n) ? 1 - 0.91 * G.fade : 1; }
function radius(n, k) { var min = 1.7 / k; return n.r < min ? min : n.r; }
function shape(ctx, n, r) {
  ctx.beginPath();
  if (n.sq) { r *= 1.25; ctx.moveTo(n.x, n.y - r); ctx.lineTo(n.x + r, n.y); ctx.lineTo(n.x, n.y + r); ctx.lineTo(n.x - r, n.y); ctx.closePath(); }
  else { ctx.arc(n.x, n.y, r, 0, TAU); }
}
function drawNode(n, ctx, k) {
  var a = alphaOf(n);
  if (a < 1) { ctx.globalAlpha = a; }
  shape(ctx, n, radius(n, k));
  ctx.fillStyle = n.c;
  ctx.fill();
  /* 선과 겹쳐도 문서가 또렷하게: 바탕색의 가는 테두리. 카드와 목차는 제 색의 테두리 */
  ctx.lineWidth = (n.ring ? 1.3 : 1) / k;
  ctx.strokeStyle = n.ring || C.bg;
  ctx.stroke();
  if (a < 1) { ctx.globalAlpha = 1; }
}
/* 가리킬 수 있는 넓이. 작은 문서도 잡히게 화면에서 7px보다 작아지지 않는다 */
function paintHit(n, color, ctx, k) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(n.x, n.y, Math.max(n.r + 2 / k, 7 / k), 0, TAU);
  ctx.fill();
}
function ring(ctx, k, n, color, width, gap) {
  if (!n || !G.vis[n.id] || n.x === undefined) { return; }
  ctx.beginPath();
  ctx.arc(n.x, n.y, radius(n, k) * (n.sq ? 1.25 : 1) + gap / k, 0, TAU);
  ctx.lineWidth = width / k;
  ctx.strokeStyle = color;
  ctx.stroke();
}
function labelOf(n) { return n.label || (n.label = n.title.length > 28 ? n.title.slice(0, 27) + '…' : n.title); }
/* 이름표. 큰 문서일수록 먼저 보이고, 확대하면 작은 문서의 이름도 나온다. 겹치는 이름은 링크가 적은 쪽을 뺀다.
   가리킨 문서, 고른 문서, 강조된 문서(많지 않을 때)의 이름은 늘 보인다 */
function labels(ctx, k) {
  var fg = G.fg, nodes = G.view.nodes, tl = fg.screen2GraphCoords(0, 0), br = fg.screen2GraphCoords(G.w, G.h), m = 60 / k;
  var hlOn = G.hlNodes && G.fade > 0.35, few = hlOn && G.hlNodes.size <= 48;
  var list = [], i, n, a, f;
  for (i = 0; i < nodes.length; i++) {
    n = nodes[i];
    if (n.x < tl.x - m || n.x > br.x + m || n.y < tl.y - m || n.y > br.y + m) { continue; }
    f = n === G.hover ? 3 : n === G.sel ? 2 : few && G.hlNodes.has(n) ? 1 : 0;
    if (f) { a = 1; }
    else {
      a = (n.r * k - 3.5) / 2.4;
      if (a > 1) { a = 1; }
      if (hlOn && !G.hlNodes.has(n)) { a *= 1 - 0.96 * G.fade; }      // 강조하는 동안 나머지 이름은 사라진다
      if (a < 0.06) { continue; }
    }
    list.push({ n: n, a: a, f: f });
  }
  list.sort(function (x, y) { return y.f - x.f || y.n.degree - x.n.degree; });
  if (list.length > 150) { list.length = 150; }
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.lineJoin = 'round';
  ctx.font = '500 ' + LABEL_PX + 'px ' + C.font;
  for (i = 0; i < list.length; i++) { n = list[i].n; if (n.tw === undefined) { n.tw = ctx.measureText(labelOf(n)).width; } }
  var px = LABEL_PX / k, boxes = [], x0, y0, x1, y1, j, b, hit, y, it;
  ctx.font = '500 ' + px + 'px ' + C.font;
  ctx.lineWidth = 3.4 / k;
  ctx.strokeStyle = C.bg;
  for (i = 0; i < list.length; i++) {
    it = list[i];
    n = it.n;
    y = n.y + radius(n, k) * (n.sq ? 1.25 : 1) + (it.f >= 2 ? 7.5 : 4.5) / k;
    x0 = (n.x - tl.x) * k - n.tw / 2 - 4;
    x1 = x0 + n.tw + 8;
    y0 = (y - tl.y) * k - 2;
    y1 = y0 + (it.f === 3 ? 32 : 17);
    hit = false;
    /* 가리킨 문서와 고른 문서의 이름만 겹쳐도 그린다. 강조된 이웃의 이름도 겹치면 뺀다(빽빽한 덩어리에서 글자가 뭉치지 않게) */
    if (it.f < 2) { for (j = 0; j < boxes.length; j++) { b = boxes[j]; if (x0 < b[2] && x1 > b[0] && y0 < b[3] && y1 > b[1]) { hit = true; break; } } }
    if (hit) { continue; }
    boxes.push([x0, y0, x1, y1]);
    ctx.globalAlpha = it.a;
    if (it.f === 3) { ctx.font = '600 ' + px + 'px ' + C.font; }
    ctx.strokeText(labelOf(n), n.x, y);
    ctx.fillStyle = it.f ? C.ink : C.ink2;
    ctx.fillText(labelOf(n), n.x, y);
    if (it.f === 3) {
      /* 가리킨 문서에는 종류와 묶음을 한 줄 더 적는다 */
      var sub = kindName(n) + (n.group ? ' · ' + n.group : '');
      ctx.font = '400 ' + (10.5 / k) + 'px ' + C.font;
      ctx.strokeText(sub, n.x, y + 15 / k);
      ctx.fillStyle = C.ink3;
      ctx.fillText(sub, n.x, y + 15 / k);
      ctx.font = '500 ' + px + 'px ' + C.font;
    }
  }
  ctx.globalAlpha = 1;
}
function post(ctx, k) {
  ctx.save();
  if (G.sel) { ring(ctx, k, G.sel, rgba(C.heatRgb, 0.2), 6.5, 4.6); ring(ctx, k, G.sel, C.heat, 1.8, 3); }
  if (G.hover && G.hover !== G.sel) { ring(ctx, k, G.hover, C.ink, 1.3, 2.8); }
  labels(ctx, k);
  ctx.restore();
  ctx.globalAlpha = 1;
}

// ── 강조: 가리킨 문서와 이웃, 근거 사슬, 검색 결과 ─────────────────────
function near(n) {
  var nodes = new Set([n]), links = new Set();
  (G.adj[n.id] || []).forEach(function (e) { if (G.vis[e.n.id]) { nodes.add(e.n); links.add(e.l); } });
  return [nodes, links];
}
/* 근거 사슬: 이 문서가 출처로 댄 쪽으로 끝까지(앞으로), 이 문서를 출처로 쓰는 쪽으로 끝까지(거꾸로) */
function chainSets(n) {
  var nodes = new Set([n]), links = new Set();
  [true, false].forEach(function (out) {
    var stack = [n], seen = {};
    seen[n.id] = 1;
    while (stack.length) {
      (G.adj[stack.pop().id] || []).forEach(function (e) {
        if (!isChain(e.l) || e.out !== out || !G.vis[e.n.id]) { return; }
        links.add(e.l);
        if (!seen[e.n.id]) { seen[e.n.id] = 1; nodes.add(e.n); stack.push(e.n); }
      });
    }
  });
  return [nodes, links];
}
function onChain(n) { return (G.adj[n.id] || []).some(function (e) { return isChain(e.l); }); }
function kick() { if (G.fg) { G.fg.nodeRelSize(1); } }      // 같은 값을 다시 넣으면 한 장을 다시 그린다
function hl() {
  var sets = null, chain = false;
  var sel = G.sel && G.vis[G.sel.id] ? G.sel : null, hover = G.hover && G.vis[G.hover.id] ? G.hover : null, found = G.q && G.all.length;
  if (sel && G.chainOn) { sets = chainSets(sel); chain = true; }     // 사슬을 보는 동안에는 다른 문서를 가리켜도 사슬이 남는다
  else if (found && G.open) { sets = [new Set(G.all), new Set()]; } // 검색 결과를 보는 동안에는 일치하는 문서가 남는다
  else if (hover) { sets = near(hover); }
  else if (sel) { sets = near(sel); }
  else if (found) { sets = [new Set(G.all), new Set()]; }
  if (sets) { G.hlNodes = sets[0]; G.hlLinks = sets[1]; G.hlChain = chain; G.fadeTo = 1; }
  else { G.fadeTo = 0; G.hlChain = false; }                          // 지금 것을 둔 채로 옅어진다
  if (G.fg) { G.fg.linkDirectionalParticles(photons); }
  run();
}
/* 강조가 들어오고 나가는 0.17초. 움직임을 줄이는 설정이면 바로 바뀐다 */
function run() {
  if (!G.fg) { return; }
  function done() { if (!G.fade && !G.fadeTo) { G.hlNodes = null; G.hlLinks = null; } }
  if (calm()) { G.fade = G.fadeTo; done(); kick(); return; }
  kick();
  if (G.raf || G.fade === G.fadeTo) { done(); return; }
  var last = performance.now();
  G.raf = requestAnimationFrame(function step(now) {
    var d = (now - last) / 170;
    last = now;
    G.fade = G.fadeTo > G.fade ? Math.min(G.fadeTo, G.fade + d) : Math.max(G.fadeTo, G.fade - d);
    done();
    kick();
    G.raf = G.fade !== G.fadeTo && G.fg ? requestAnimationFrame(step) : 0;
  });
}

// ── 배치하는 힘 ────────────────────────────────────────────────────────
/* 가운데로 끄는 힘. 링크 없는 문서는 약하게 끌어 덩어리의 둘레에 머물게 한다(옵시디언의 모습) */
function gravity(alpha) {
  var ns = gravity.nodes || [], i, d, s;
  for (i = 0; i < ns.length; i++) { d = ns[i]; s = (d.degree ? 0.075 : 0.034) * alpha; d.vx -= d.x * s; d.vy -= d.y * s; }
}
gravity.initialize = function (ns) { gravity.nodes = ns; };
function forces(fg) {
  fg.d3Force('charge').strength(function (d) { return -30 - 11 * Math.sqrt(d.degree); }).distanceMax(420);
  fg.d3Force('link').distance(function (l) { return 24 + 3.4 * Math.sqrt(Math.min(l.source.degree, l.target.degree) || 1); });
  fg.d3Force('center', null);
  fg.d3Force('gravity', gravity);
}
/* 캔버스에서 실제로 보이는 곳. 위의 검색 칸과, 좁은 면에서 캔버스 위에 겹쳐 놓인 오른쪽 칸을 뺀다 */
function visibleBox() {
  var top = 64, bottom = 16, side = 16, panel = $('gv-panel'), stage = $('gv-stage');
  if (panel && !panel.hidden && stage) {
    var pr = panel.getBoundingClientRect(), sr = stage.getBoundingClientRect();
    if (pr.left < sr.right - 1 && pr.top > sr.top) { bottom = Math.max(bottom, sr.bottom - pr.top + 8); }
  }
  if (G.h - top - bottom < 160) { top = 8; }
  return { x0: side, y0: top, x1: G.w - side, y1: Math.max(top + 120, G.h - bottom) };
}
/* 문서들이 보이는 곳에 다 들어오게 옮기고 확대한다. maxK: 이보다 크게 확대하지 않는다. minK: 이보다 작게 줄이지 않는다 */
function frame(list, ms, maxK, minK) {
  if (!G.fg) { return; }
  size();
  var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  list.forEach(function (n) {
    if (n.x === undefined) { return; }
    x0 = Math.min(x0, n.x - n.r); x1 = Math.max(x1, n.x + n.r);
    y0 = Math.min(y0, n.y - n.r); y1 = Math.max(y1, n.y + n.r + 16);      // 아래에 이름표 자리
  });
  if (!isFinite(x0) || !G.w || !G.h) { return; }
  var v = visibleBox(), pad = list.length > 1 ? PAD : 0;
  var k = Math.min((v.x1 - v.x0 - pad * 2) / Math.max(1, x1 - x0), (v.y1 - v.y0 - pad * 2) / Math.max(1, y1 - y0));
  k = Math.max(minK || 0.05, Math.min(maxK || 9, k));
  var cx = (x0 + x1) / 2 - ((v.x0 + v.x1) / 2 - G.w / 2) / k, cy = (y0 + y1) / 2 - ((v.y0 + v.y1) / 2 - G.h / 2) / k;
  ms = calm() ? 0 : ms;
  G.fg.centerAt(cx, cy, ms);
  G.fg.zoom(k, ms);
}
function fitView(ms) { if (G.view.nodes.length) { frame(G.view.nodes, ms, 2.4); } }
function reveal() {
  var c = $('gv-canvas');
  if (c && !c.classList.contains('is-ready')) { c.classList.add('is-ready'); G.revealed = true; drawState(); }
}
function settled() {
  if (!G.fg) { return; }
  G.fg.cooldownTicks(Infinity);          // 문서를 끌 때 다시 움직일 수 있게
  if (!G.touched) { fitView(G.fitted ? 520 : 0); }
  G.fitted = true;
  reveal();
  if (G.refocus && G.sel) { G.refocus = false; focus(G.sel); }
}
/* 추린 것을 그래프에 넘긴다. how: first(처음, 자리를 잡는 움직임 2.6초까지), restore(자리를 기억한 채 다시 들어옴, 움직임 없음), filter(필터를 바꿈, 짧게 다시 가라앉음) */
function apply(how) {
  G.how = how;
  sift();
  drawBar();
  drawLegend();
  drawState();
  var fg = G.fg, n = G.view.nodes.length, still = calm();
  if (!fg) { return; }
  if (how === 'restore') { fg.warmupTicks(0).cooldownTicks(0); }
  else if (how === 'first') { fg.warmupTicks(still ? 300 : n > 1200 ? 90 : n > 400 ? 64 : 40).d3AlphaDecay(0.034).cooldownTime(2600).cooldownTicks(still ? 0 : Infinity); }
  else { fg.warmupTicks(still ? 80 : 0).d3AlphaDecay(0.07).cooldownTime(1400).cooldownTicks(still ? 0 : Infinity); }
  /* 보이는 문서가 바뀌면 화면을 다시 맞춘다. 거른 뒤에는 남은 문서로 먼저 맞추고, 자리가 가라앉으면 한 번 더 맞춘다.
     고른 문서가 있으면 그 문서를 보고 있으니 맞추지 않는다 */
  if (how !== 'filter') { G.fitted = false; G.touched = false; }
  else if (!G.sel) { G.touched = false; }
  fg.graphData({ nodes: G.view.nodes, links: G.view.links });
  if (how === 'filter' && !G.sel) { fitView(480); }
  hl();
}
function make() {
  var el = $('gv-canvas');
  if (!el || !window.ForceGraph) { return; }
  palette();
  var fg = new window.ForceGraph(el);
  G.fg = fg;
  fg.backgroundColor('rgba(0, 0, 0, 0)').nodeId('id').nodeRelSize(1).nodeVal(function (n) { return n.r * n.r; }).nodeLabel(function () { return null; })
    .nodeCanvasObject(drawNode).nodeCanvasObjectMode(function () { return 'replace'; }).nodePointerAreaPaint(paintHit)
    .linkColor(linkColor).linkWidth(linkWidth).linkPointerAreaPaint(function () { /* 선은 가리키지 않는다 */ })
    .linkDirectionalArrowLength(arrowLen).linkDirectionalArrowRelPos(1).linkDirectionalArrowColor(function () { return F.chainHot; })
    .linkDirectionalParticles(photons).linkDirectionalParticleWidth(3.6).linkDirectionalParticleSpeed(photonSpeed).linkDirectionalParticleColor(function () { return C.heat; })
    .onRenderFramePre(pre).onRenderFramePost(post)
    /* 누른 문서는 라이브러리가 색으로 찾은 것 대신 이 파일이 좌표로 찾은 것을 쓴다(아래 nodeAt). 빽빽한 곳에서도 맞게 잡힌다 */
    .onNodeClick(function (n, ev) { clickAt(ev); })
    .onBackgroundClick(function (ev) { clickAt(ev); })
    .showPointerCursor(false)          // 손가락 모양은 이 파일이 문서 위에서만 보인다(aim)
    .onNodeDrag(function () { G.touched = true; })
    .onEngineTick(function () { if (!G.fitted) { G.fitted = true; fitView(0); reveal(); } })
    .onEngineStop(settled)
    .minZoom(0.05).maxZoom(9).d3VelocityDecay(0.38);
  forces(fg);
  /* 손으로 확대하거나 옮긴 뒤에는 화면을 저절로 맞추지 않는다 */
  ['wheel', 'pointerdown', 'touchstart'].forEach(function (t) { el.addEventListener(t, function () { G.touched = true; }, { passive: true }); });
  /* 가리키기. 라이브러리는 숨은 캔버스의 색으로 가리킨 문서를 찾는데, 점이 빽빽하면 겹친 가장자리의 섞인 색 때문에 못 찾는 때가 있다.
     그래서 포인터 자리에서 가장 가까운 문서를 좌표로 찾는다(점 2,000개도 한 번에 0.1ms 안쪽) */
  el.addEventListener('pointermove', function (ev) { ptr.x = ev.clientX; ptr.y = ev.clientY; ptr.on = !ev.buttons; aim(); }, { passive: true });
  el.addEventListener('pointerleave', function () { ptr.on = false; aim(); }, { passive: true });
  el.addEventListener('wheel', function () { requestAnimationFrame(aim); }, { passive: true });
  size();
  if (window.ResizeObserver) { G.ro = new ResizeObserver(size); G.ro.observe($('gv-stage')); }
  window.addEventListener('resize', size);
  setTimeout(reveal, 1200);
}
/* 캔버스의 크기를 면에 맞춘다. 높이는 머리 줄 아래부터 화면 끝까지다 */
function size() {
  var gv = $('gv'), stage = $('gv-stage');
  if (!gv || !stage) { return; }
  var hgt = Math.max(320, Math.round(window.innerHeight - (gv.getBoundingClientRect().top + window.scrollY)));
  gv.style.setProperty('--gv-h', hgt + 'px');
  var w = stage.clientWidth, h = stage.clientHeight;
  if (G.fg && w > 0 && h > 0 && (w !== G.w || h !== G.h)) { G.w = w; G.h = h; G.fg.width(w).height(h); }
  if (G.legendOpen === null) { legendOpen(); }
}
function leave() {
  if (G.fg) { try { G.fg._destructor(); } catch (err) { /* 이미 내려간 그래프 */ } G.fg = null; }
  if (G.ro) { G.ro.disconnect(); G.ro = null; }
  window.removeEventListener('resize', size);
  cancelAnimationFrame(G.raf);
  G.raf = 0;
  G.hover = null;
  G.hlNodes = null;
  G.hlLinks = null;
  G.hlChain = false;
  G.fade = 0;
  G.fadeTo = 0;
  G.open = false;
  G.revealed = false;
}

// ── 가리키기와 누르기: 좌표로 문서를 찾는다 ────────────────────────────
var ptr = { x: 0, y: 0, on: false };
/* 화면의 한 점(창 기준 좌표)에서 가장 가까운 문서. 문서의 모양보다 4px 넓게 잡는다 */
function nodeAt(cx, cy) {
  var c = $('gv-canvas');
  if (!G.fg || !c) { return null; }
  var r = c.getBoundingClientRect(), p = G.fg.screen2GraphCoords(cx - r.left, cy - r.top), k = G.fg.zoom() || 1;
  var list = G.view.nodes, best = null, bd = Infinity, i, n, dx, dy, d, rr;
  for (i = 0; i < list.length; i++) {
    n = list[i];
    if (n.x === undefined) { continue; }
    dx = n.x - p.x; dy = n.y - p.y; d = dx * dx + dy * dy;
    rr = radius(n, k) * (n.sq ? 1.25 : 1) + 4 / k;
    if (d <= rr * rr && d < bd) { bd = d; best = n; }
  }
  return best;
}
function aim() {
  var n = ptr.on ? nodeAt(ptr.x, ptr.y) : null, c = $('gv-canvas');
  if (n === G.hover) { return; }
  G.hover = n;
  if (c) { c.style.cursor = n ? 'pointer' : ''; }
  hl();
}
function clickAt(ev) {
  var n = ev ? nodeAt(ev.clientX, ev.clientY) : null;
  if (n) { select(n); } else if (G.sel) { clearSel(); }
}

// ── 고르기, 옮겨 가기 ──────────────────────────────────────────────────
function hashFor() { return '#/graph' + (G.company ? '/company' : '') + (G.sel ? '/' + enc(G.sel.id) : ''); }
function syncHash() { var h = hashFor(); if (here() && location.hash !== h) { history.replaceState(null, '', h); } }
/* 그 문서로 간다. 근거 사슬을 보는 중이면 사슬 전체가 들어오게 잡는다 */
function focus(n) {
  if (!G.fg || n.x === undefined) { return; }
  G.touched = true;
  if (G.chainOn && G.hlChain && G.hlNodes && G.hlNodes.size > 1) { frame(Array.from(G.hlNodes), 700, 2.6, 0.35); return; }
  var k = G.fg.zoom();
  frame([n], 620, Math.max(k, 2.2), Math.max(k, 2.2));
}
/* 누른 문서가 보이는 곳 밖에 있으면(좁은 면에서 오른쪽 칸 밑에 가렸을 때 등) 확대는 그대로 두고 옮겨 온다 */
function reach(n) {
  if (!G.fg || n.x === undefined) { return; }
  size();
  var p = G.fg.graph2ScreenCoords(n.x, n.y), v = visibleBox(), m = 24;
  if (p.x < v.x0 + m || p.x > v.x1 - m || p.y < v.y0 + m || p.y > v.y1 - m) { var k = G.fg.zoom(); frame([n], 520, k, k); }
}
/* 필터로 감춘 문서를 고르면 그 줄을 켠다 */
function unhide(n) {
  if (G.vis[n.id]) { return; }
  var row = ROW_OF[n.kind] || 'md';
  if (G.off[row]) { delete G.off[row]; }
  if (!n.degree) { G.orphans = true; }
  apply('filter');
}
function select(n, o) {
  if (!n) { return; }
  o = o || {};
  var same = G.sel === n;
  G.sel = n;
  unhide(n);
  if (!same) { G.chainOn = n.kind === 'wiki' && onChain(n); G.chain = null; G.uses = null; }
  if (o.chain !== undefined) { G.chainOn = o.chain; }
  if (G.chainOn && !G.chain) { loadChain(n); }
  var gv = $('gv');
  if (gv) { gv.classList.add('has-sel'); }
  hl();
  drawPanel();
  syncHash();
  /* 찾아서 고르거나 사슬을 켜면 그리로 간다. 그래프에서 누른 것은 가려졌을 때만 옮겨 온다 */
  if (o.focus || (G.chainOn && (!same || o.chain))) { focus(n); G.refocus = !G.fitted; }
  else if (!same) { reach(n); }
}
function clearSel() {
  G.sel = null;
  G.chainOn = false;
  G.chain = null;
  G.uses = null;
  var gv = $('gv');
  if (gv) { gv.classList.remove('has-sel'); }
  hl();
  drawPanel();
  syncHash();
}
function loadChain(n) {
  var id = n.id;
  api.get('/api/chain?path=' + enc(id)).then(function (c) { if (G.sel && G.sel.id === id) { G.chain = c; drawPanel(); } }, function () { if (G.sel && G.sel.id === id) { G.chain = { failed: true }; drawPanel(); } });
  api.get('/api/chain/uses?path=' + enc(id)).then(function (u) { if (G.sel && G.sel.id === id) { G.uses = u; drawPanel(); } }, function () { if (G.sel && G.sel.id === id) { G.uses = { failed: true }; drawPanel(); } });
}

// ── 검색 ───────────────────────────────────────────────────────────────
function score(n, s) { return n.lt === s ? 100 : n.lt.indexOf(s) === 0 ? 80 : n.lt.indexOf(s) > 0 ? 60 : n.lb.indexOf(s) >= 0 ? 40 : n.lg.indexOf(s) >= 0 ? 20 : 0; }
function search(q) {
  G.q = q;
  var s = norm(q), scored = [];
  if (s) {
    G.view.nodes.forEach(function (n) { var sc = score(n, s); if (sc) { scored.push([sc, n]); } });
    scored.sort(function (a, b) { return b[0] - a[0] || b[1].degree - a[1].degree || (a[1].title < b[1].title ? -1 : 1); });
  }
  G.all = scored.map(function (x) { return x[1]; });
  G.hits = G.all.slice(0, 8);
  G.hitAt = 0;
  G.open = !!s;
  drawHits();
  hl();
}
function pick(n) {
  G.open = false;
  drawHits();
  select(n, { focus: true });
}

// ── 화면의 조각 ────────────────────────────────────────────────────────
function kindName(n) { return (G.data && G.data.kinds && G.data.kinds[n.kind]) || ''; }
function mark(n) { return '<span class="gv-mk gv-mk-' + (ROW_OF[n.kind] || 'md') + '"></span>'; }
function shell() {
  root.innerHTML = '<div class="gv" id="gv"><section class="gv-stage" id="gv-stage" aria-label="문서 그래프">' +
    '<div class="gv-canvas" id="gv-canvas" role="img" aria-label="세 저장소의 문서를 점으로, 링크를 선으로 그린 그래프입니다. 문서는 검색 칸에서 찾아 고를 수 있습니다"></div>' +
    '<div class="gv-top"><label class="find gv-find">' + ICON.search + '<span class="sr-only">문서 검색</span>' +
    '<input id="gv-q" type="text" role="combobox" aria-controls="gv-hits" aria-expanded="false" aria-autocomplete="list" placeholder="문서 제목으로 검색" autocomplete="off" spellcheck="false">' +
    '<button type="button" class="btn-ic" id="gv-qx" data-g="qclear" aria-label="검색어 지우기" hidden>' + IC.xs + '</button></label>' +
    '<div class="gv-hits" id="gv-hits" role="listbox" aria-label="검색 결과" hidden></div></div>' +
    '<div class="gv-legend in-side" id="gv-legend" role="group" aria-label="범례와 필터" hidden>' +
    '<button type="button" class="gv-leg-h" id="gv-leg-h" data-g="legend" aria-expanded="false" aria-controls="gv-leg-b"><span class="gv-leg-dots" aria-hidden="true"><i class="gv-mk gv-mk-wiki"></i><i class="gv-mk gv-mk-md"></i><i class="gv-mk gv-mk-file"></i></span><span>범례와 필터</span>' + IC.chevD + '</button>' +
    '<div class="gv-leg-b" id="gv-leg-b" hidden></div></div>' +
    '<div class="gv-zoom" role="group" aria-label="확대와 축소">' +
    '<button type="button" class="btn-ic" data-g="zoom" data-id="in" aria-label="확대" title="확대">' + ICON.plus + '</button>' +
    '<button type="button" class="btn-ic" data-g="zoom" data-id="out" aria-label="축소" title="축소">' + ICON.minus + '</button>' +
    '<button type="button" class="btn-ic" data-g="zoom" data-id="fit" aria-label="전체 보기" title="전체 보기">' + ICON.fit + '</button></div>' +
    '<div class="gv-state" id="gv-state" role="status" hidden></div></section>' +
    '<aside class="panel is-wide gv-panel" id="gv-panel" aria-label="선택한 문서" hidden><div class="panel-in" id="gv-panel-in"></div></aside></div>';
}
function drawState() {
  var box = $('gv-state'), h = '';
  if (!box) { return; }
  if (G.error) { h = '<b>그래프를 불러오지 못했습니다</b><span>' + esc(G.error) + '</span><button type="button" class="btn-s" data-g="retry">다시 시도</button>'; }
  else if ((G.loading && !G.data) || (G.data && G.view.nodes.length && !G.revealed)) { h = '<span class="gv-busy">' + ui.DML + '<span>' + (G.data ? '문서 ' + num(G.view.nodes.length) + '건의 자리를 잡는 중입니다' : '그래프를 만드는 중입니다') + '</span></span>'; }
  else if (G.data && !G.view.nodes.length) { h = '<b>표시할 문서가 없습니다</b><span>' + (G.nodes.length ? '필터에서 종류를 켜면 문서가 나옵니다.' : '저장소에 문서가 없습니다.') + '</span>'; }
  box.innerHTML = h;
  box.hidden = !h;
}
function drawBar() {
  if (!barR || !here()) { return; }
  barR.innerHTML = G.data ? '<span class="t" title="' + esc('그래프를 만드는 데 ' + num(G.data.ms) + 'ms') + '">문서 ' + num(G.view.nodes.length) + ' · 링크 ' + num(G.view.links.length) + '</span>' : '';
}
function rowHtml(id, name, n, on) {
  return '<button type="button" class="row gv-row" aria-pressed="' + !!on + '" data-g="kind" data-id="' + id + '"' + (n ? '' : ' disabled') + '><span class="gv-mk gv-mk-' + id + '"></span><span class="clip">' + esc(name) + '</span><span class="row-n">' + num(n) + '</span></button>';
}
/* 범례이자 필터. 옆 칸의 둘째 칸과 캔버스 위의 상자가 같은 것을 쓴다 */
function legendHtml() {
  var d = G.data;
  if (!d) { return ''; }
  var cnt = {}, orphans = 0, chain = 0;
  d.nodes.forEach(function (n) { var r = ROW_OF[n.kind] || 'md'; cnt[r] = (cnt[r] || 0) + 1; if (!n.degree && !G.off[r]) { orphans += 1; } });
  G.view.links.forEach(function (l) { if (isChain(l)) { chain += 1; } });
  var h = '';
  ROWS.forEach(function (g) {
    h += '<p class="sec">' + esc(STORE_NAME[g[0]]) + '</p>';
    g[1].forEach(function (r) { h += rowHtml(r[0], r[1], cnt[r[0]] || 0, !G.off[r[0]]); });
  });
  h += '<p class="sec">표시</p>' + rowHtml('orphan', '링크 없는 문서', orphans, G.orphans) + rowHtml('system', '규칙·양식 문서', cnt.system || 0, !G.off.system);
  h += '<p class="sec">링크</p><div class="gv-key"><span class="gv-ln gv-ln-chain"></span><span class="clip">근거 사슬</span><span class="row-n">' + num(chain) + '</span></div>' +
    '<div class="gv-key"><span class="gv-ln"></span><span class="clip">문서 링크</span><span class="row-n">' + num(G.view.links.length - chain) + '</span></div>';
  var hd = d.counts && d.counts.hidden || {}, parts = [];
  [['private', '비공개 폴더'], ['infra', '인프라 문서'], ['secret', '비밀값이 보이는 문서'], ['company', '회사 문서']].forEach(function (x) { if (hd[x[0]]) { parts.push(x[1] + ' ' + num(hd[x[0]]) + '건'); } });
  if (parts.length) { h += '<p class="gv-note">' + esc(parts.join(', ') + '은 그래프에 넣지 않습니다.') + '</p>'; }
  return h;
}
/* 캔버스 위의 범례 상자(옆 칸의 목록을 접었거나 좁은 화면일 때 보인다). 넓은 화면에서는 펴고 좁은 화면에서는 접어 둔 채 시작한다 */
function legendOpen() {
  var box = $('gv-legend'), body = $('gv-leg-b'), head = $('gv-leg-h');
  if (!box || !body || !head) { return; }
  var open = G.legendOpen === null ? window.innerWidth >= 820 : G.legendOpen;
  body.hidden = !open;
  box.classList.toggle('is-open', open);
  head.setAttribute('aria-expanded', open);
}
function drawLegend() {
  var box = $('gv-legend'), body = $('gv-leg-b');
  if (box && body) {
    var h = legendHtml();
    if (body.innerHTML !== h) { body.innerHTML = h; }
    box.hidden = !h;
    legendOpen();
  }
  if (PJH.sideMenu && PJH.sideMenu.draw) { PJH.sideMenu.draw(); }
}
function drawHits() {
  var box = $('gv-hits'), input = $('gv-q'), x = $('gv-qx');
  if (!box || !input) { return; }
  var openNow = G.open && !!norm(G.q), h = '';
  if (openNow) {
    h = G.hits.map(function (n, i) {
      return '<button type="button" class="gv-hit' + (i === G.hitAt ? ' is-on' : '') + '" role="option" id="gv-hit-' + i + '" aria-selected="' + (i === G.hitAt) + '" data-g="hit" data-id="' + esc(n.id) + '">' + mark(n) +
        '<span class="gv-hit-l"><span class="gv-hit-t clip">' + esc(n.title) + '</span><span class="gv-hit-s clip">' + esc([kindName(n), n.group].filter(Boolean).join(' · ')) + '</span></span></button>';
    }).join('');
    if (!G.hits.length) { h = '<p class="gv-hit-none">일치하는 문서가 없습니다.</p>'; }
    else if (G.all.length > G.hits.length) { h += '<p class="gv-more">외 ' + num(G.all.length - G.hits.length) + '건. 일치하는 문서는 그래프에서 진하게 보입니다.</p>'; }
  }
  box.innerHTML = h;
  box.hidden = !openNow;
  input.setAttribute('aria-expanded', openNow);
  if (openNow && G.hits.length) { input.setAttribute('aria-activedescendant', 'gv-hit-' + G.hitAt); } else { input.removeAttribute('aria-activedescendant'); }
  if (x) { x.hidden = !G.q; }
}
function kv(k, html) { return html ? '<div><h3 class="m-h">' + esc(k) + '</h3>' + html + '</div>' : ''; }
/* 이웃의 목록. 근거 사슬의 선이 먼저, 그다음은 제목 차례 */
function nbHtml(list) {
  var rank = {}, i = 0;
  Object.keys(G.data.types || {}).forEach(function (t) { rank[t] = i++; });
  list = list.slice().sort(function (a, b) { return (rank[a.l.type] || 0) - (rank[b.l.type] || 0) || (a.n.title < b.n.title ? -1 : 1); });
  var more = list.length - 40;
  return '<div class="gv-list">' + list.slice(0, 40).map(function (e) {
    return '<button type="button" class="gv-nb" data-g="go" data-id="' + esc(e.n.id) + '" title="' + esc(e.n.id) + '">' + mark(e.n) + '<span class="clip">' + esc(e.n.title) + '</span><span class="bk' + (isChain(e.l) ? ' bk-heat' : '') + '">[ <span class="ko">' + esc((G.data.types || {})[e.l.type] || '링크') + '</span> ]</span></button>';
  }).join('') + '</div>' + (more > 0 ? '<p class="gv-sub">외 ' + num(more) + '건</p>' : '');
}
function drawPanel() {
  var box = $('gv-panel'), inner = $('gv-panel-in'), n = G.sel;
  if (!box || !inner) { return; }
  if (!n) { box.hidden = true; inner.innerHTML = ''; return; }
  var stt = n.status === 'draft' ? '미검증' : n.status === 'reviewed' ? '검증됨' : '';
  var adj = G.adj[n.id] || [], outs = adj.filter(function (e) { return e.out; }), ins = adj.filter(function (e) { return !e.out; });
  var can = onChain(n);
  var h = '<div class="panel-h"><span class="bk">[ <span class="ko">' + esc(kindName(n)) + '</span> ]</span>' + (stt ? '<span class="bk' + (n.status === 'draft' ? ' bk-heat' : '') + '">[ <span class="ko">' + stt + '</span> ]</span>' : '') +
    '<button type="button" class="btn-ic" aria-label="닫기" data-g="close" style="margin-left: auto">' + IC.x + '</button></div><div class="detail">';
  h += '<div class="gv-head"><h2 class="detail-h">' + esc(n.title) + '</h2><p class="gv-meta"><span>' + esc(STORE_NAME[n.store] || n.store) + '</span>' +
    (n.group ? '<span aria-hidden="true">·</span><button type="button" class="lk" data-act="open" data-path="' + esc(n.groupPath) + '" title="탐색에서 이 폴더 열기">' + esc(n.group) + '</button>' : '') +
    '<span aria-hidden="true">·</span><span>링크 ' + num(n.degree) + '개</span></p></div>';
  h += '<div class="gv-acts"><a class="btn-s btn-s-ink" href="#/explore/' + enc(n.id) + '">탐색에서 열기</a>' +
    (can ? '<button type="button" class="btn-s" data-g="chain" aria-pressed="' + G.chainOn + '">' + (G.chainOn ? '근거 사슬 보는 중' : '근거 사슬 보기') + '</button>' : '') + '</div>';
  h += kv('경로', '<p class="path">' + esc(n.id) + '</p>');
  if (G.chainOn) {
    var chain = !G.chain ? '<p class="pane-note">근거 사슬을 따라가는 중입니다.</p>' : G.chain.failed ? '<p class="pane-note">근거 사슬을 불러오지 못했습니다.</p>' : ui.chainHtml(G.chain, stt);
    var uses = '<p class="pane-note">찾는 중입니다.</p>';
    if (G.uses && G.uses.failed) { uses = '<p class="pane-note">불러오지 못했습니다.</p>'; }
    else if (G.uses) {
      var flat = [];
      (function walk(list, depth) { (list || []).forEach(function (u) { flat.push([u, depth]); walk(u.usedBy, depth + 1); }); })(G.uses.usedBy, 0);
      uses = flat.length ? '<div class="chain">' + flat.map(function (x, i) { return ui.nodeHtml(x[0], 'cn' + (x[1] > 0 ? ' is-d2' : '') + (i === flat.length - 1 ? ' is-last' : ''), x[0].via || ''); }).join('') + '</div>'
        : '<p class="pane-note">' + esc(G.uses.note || '이 문서를 출처로 쓰는 문서를 찾지 못했습니다.') + '</p>';
    }
    h += kv('근거 사슬 (이 문서의 출처)', chain) + kv('이 문서를 출처로 쓰는 곳', uses);
  } else if (!can && /^(wiki|raw|card|mine)$/.test(n.kind)) {
    h += '<p class="gv-sub">이 문서는 근거 사슬에 이어져 있지 않습니다. 출처로 댄 문서도, 이 문서를 출처로 쓰는 문서도 그래프에 없습니다.</p>';
  }
  h += kv('이 문서가 가리키는 문서 ' + num(outs.length) + '건', outs.length ? nbHtml(outs) : '') + kv('이 문서를 가리키는 문서 ' + num(ins.length) + '건', ins.length ? nbHtml(ins) : '');
  if (!adj.length) { h += '<p class="gv-sub">다른 문서와 이어진 링크가 없습니다.</p>'; }
  h += '</div>';
  var y = inner.scrollTop, fresh = box.hidden || inner.getAttribute('data-id') !== n.id;
  inner.innerHTML = h;
  inner.setAttribute('data-id', n.id);
  inner.scrollTop = fresh ? 0 : y;
  box.hidden = false;
}

// ── 불러오기와 화면에 붙이기 ───────────────────────────────────────────
var seq = 0;
async function load() {
  var mine = ++seq, want = G.company;
  G.loading = true;
  G.error = '';
  drawState();
  var d = null;
  try { d = (await Promise.all([api.get('/api/graph' + (want ? '?company=1' : '')), loadLib()]))[0]; }
  catch (err) { if (mine === seq) { G.error = err.message || '알 수 없는 까닭'; } }
  if (mine !== seq) { return; }
  G.loading = false;
  if (!here() || !$('gv')) { return; }
  if (!d) { drawState(); return; }
  var changed = take(d);
  /* 전에 자리를 잡아 둔 문서가 거의 다면(이 화면에 다시 들어왔을 때) 움직이지 않고 그 자리에 놓는다 */
  var showing = G.nodes.filter(shown), placed = showing.filter(function (n) { return n.x !== undefined; }).length / Math.max(1, showing.length);
  if (!G.fg) { make(); apply(placed > 0.9 ? 'restore' : 'first'); }
  else if (changed) { apply(placed > 0.9 ? 'filter' : 'first'); }
  else { drawState(); }
  if (G.want) { var n = G.byId[G.want]; G.want = ''; if (n) { select(n, { focus: true }); } else { ui.toast('그래프에 없는 문서입니다. 필터에서 빠졌거나 넣지 않는 문서일 수 있습니다'); syncHash(); } }
  else if (G.sel) { drawPanel(); hl(); }
}
PJH.sideMenu = PJH.sideMenu || {};
PJH.sideMenu.graph = function () { return legendHtml(); };
PJH.pages.graph = function (el, args) {
  args = (args || []).slice();
  var company = args[0] === 'company';
  if (company) { args.shift(); }
  var want = args.join('/');
  var mounted = !!$('gv') && !!G.fg && G.company === company;
  if (G.company !== company) { G.company = company; G.data = null; G.sel = null; }
  if (!mounted) {
    leave();
    shell();
    window.scrollTo(0, 0);
    G.want = want;
    drawBar();
    drawLegend();
    drawPanel();
    load();
    return;
  }
  /* 이미 떠 있으면 주소가 가리키는 문서만 맞춘다 */
  drawBar();
  if (want && (!G.sel || G.sel.id !== want)) { var n = G.byId[want]; if (n) { select(n, { focus: true }); } }
  else if (!want && G.sel) { clearSel(); }
};

// ── 누르는 것, 치는 것 ─────────────────────────────────────────────────
function onClick(ev) {
  var a = ev.target.closest('[data-g]');
  if (!a || !here()) { return; }
  var act = a.getAttribute('data-g'), id = a.getAttribute('data-id');
  if (act === 'kind') {
    if (id === 'orphan') { G.orphans = !G.orphans; }
    else if (G.off[id]) { delete G.off[id]; }
    else { G.off[id] = true; }
    if (G.sel && !shown(G.sel)) { clearSel(); }
    apply('filter');
    if (G.q) { search(G.q); G.open = false; drawHits(); }
  }
  else if (act === 'zoom' && G.fg) {
    var ms = calm() ? 0 : 260;
    if (id === 'fit') { G.touched = false; fitView(460); }
    else { G.touched = true; G.fg.zoom(G.fg.zoom() * (id === 'in' ? 1.6 : 1 / 1.6), ms); }
  }
  else if (act === 'hit' || act === 'go') { var n = G.byId[id]; if (n) { if (act === 'hit') { pick(n); } else { select(n, { focus: true }); } } }
  else if (act === 'close') { clearSel(); }
  else if (act === 'chain' && G.sel) { select(G.sel, { chain: !G.chainOn }); }
  else if (act === 'qclear') { var q = $('gv-q'); if (q) { q.value = ''; q.focus(); } search(''); }
  else if (act === 'legend') { var box = $('gv-legend'); G.legendOpen = !(box && box.classList.contains('is-open')); drawLegend(); }
  else if (act === 'retry') { load(); }
}
root.addEventListener('click', onClick);
if (sideBox) { sideBox.addEventListener('click', onClick); }
root.addEventListener('input', function (ev) { if (ev.target.id === 'gv-q' && here()) { search(ev.target.value); } });
root.addEventListener('focusin', function (ev) { if (ev.target.id === 'gv-q' && here() && G.q && !G.open) { G.open = true; drawHits(); } });
root.addEventListener('keydown', function (ev) {
  if (ev.target.id !== 'gv-q' || !here() || ev.isComposing || ev.keyCode === 229) { return; }
  if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
    if (!G.hits.length) { return; }
    ev.preventDefault();
    G.open = true;
    G.hitAt = (G.hitAt + (ev.key === 'ArrowDown' ? 1 : G.hits.length - 1)) % G.hits.length;
    drawHits();
  }
  else if (ev.key === 'Enter') { if (G.hits[G.hitAt]) { ev.preventDefault(); pick(G.hits[G.hitAt]); } }
  else if (ev.key === 'Escape') { ev.preventDefault(); if (G.open) { G.open = false; drawHits(); } else { ev.target.value = ''; search(''); } }
});
document.addEventListener('click', function (ev) {
  /* 검색 칸 밖을 누르면 결과 목록을 접는다 */
  if (G.open && here() && !ev.target.closest('.gv-top')) { G.open = false; drawHits(); }
});
document.addEventListener('keydown', function (ev) {
  if (!here() || ev.metaKey || ev.ctrlKey || ev.altKey) { return; }
  var typing = /^(INPUT|TEXTAREA|SELECT)$/.test(ev.target.tagName || '') || ev.target.isContentEditable;
  if (ev.key === '/' && !typing) { var q = $('gv-q'); if (q) { ev.preventDefault(); q.focus(); q.select(); } }
  else if (ev.key === 'Escape' && !typing && G.sel) { clearSel(); }
});
/* 이 화면을 떠나면 그래프를 내린다. 문서의 자리는 기억해 두었다가 다시 들어오면 그대로 놓는다 */
window.addEventListener('hashchange', function () { if (!here()) { leave(); } });
/* 화면이 뜬 뒤에 이 파일이 실렸으면(주소가 이미 그래프면) 여기서 그린다 */
if (here()) { PJH.pages.graph(root, location.hash.replace(/^#\/graph\/?/, '').split('/').filter(Boolean).map(decodeURIComponent)); }

/* 시험할 때 쓴다: 지어 준 자료로 그리기, 지금 상태 보기 */
PJH.graph = { state: G, show: function (d) { if (take(d)) { if (!G.fg) { make(); } apply('first'); } } };
})();
