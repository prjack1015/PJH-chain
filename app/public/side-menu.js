/* 옆 칸의 둘째 칸: 지금 고른 화면의 메뉴.
   아이콘 줄에서 화면을 고르면 그 옆의 목록이 그 화면의 것으로 바뀐다(사용자 12-01: "홈 화면과 저장 화면을 각각 눌렀을때
   메뉴가 바뀌어야하는데 그대로야"). 새 대화와 세션에서는 대화 목록(index.html에 있는 것)이 그대로 나오고,
   다른 화면에서는 이 파일이 #side-menu에 그 화면의 메뉴를 그린다.

   메뉴의 내용은 화면이 가진 것을 그대로 옮긴다.
   - 탭이 있는 화면(저장, 검토·승격, 에이전트 모니터링): 화면 안의 탭(.vbar .seg)을 줄로 옮긴다. 누르면 화면의 탭을 누른 것과 같다.
   - 탐색: 화면 안의 폴더 트리를 옮긴다.
   - 제 메뉴를 가진 화면(설정): PJH.sideMenu[화면 이름]이 돌려주는 것을 그린다.
   화면 안의 원래 것에는 in-side를 붙여 감춘다(side-menu.css). 옆 칸의 목록을 접었거나 좁은 화면이면 원래 것이 그대로 보인다.
   pages.js를 고치지 않고 화면이 다시 그려질 때마다 따라 그린다. */
(function () {
'use strict';
var PJH = window.PJH;
var panel = document.getElementById('side-panel'), box = document.getElementById('side-menu'), page = document.getElementById('v-page'), bar = document.getElementById('bar-t');
if (!PJH || !panel || !box || !page) { return; }
var esc = PJH.ui.esc;
PJH.sideMenu = PJH.sideMenu || {};

function section() {
  var m = /^#\/(intake|review|explore|monitor|settings|graph)(\/|$)/.exec(location.hash);
  return m ? m[1] : '';
}
function each(list, fn) { Array.prototype.forEach.call(list, fn); }
function row(kind, id, name, n, on) {
  return '<button type="button" class="row' + (on ? ' is-on' : '') + '" aria-current="' + (on ? 'page' : 'false') + '" data-m="' + kind + '" data-id="' + esc(id) + '"><span class="clip">' + esc(name) + '</span>' +
    (n ? '<span class="row-n">' + esc(n) + '</span>' : '') + '</button>';
}
/* 화면 안의 탭을 줄로 옮긴다 */
function tabsHtml() {
  var h = '';
  each(page.querySelectorAll('.vbar .seg'), function (seg) {
    var tabs = seg.querySelectorAll('[data-p="tab"]');
    if (!tabs.length) { return; }
    each(tabs, function (b) {
      var count = b.querySelector('.seg-n'), name = '';
      each(b.childNodes, function (node) { if (node !== count) { name += node.textContent; } });
      h += row('tab', b.getAttribute('data-id'), name.trim(), count ? count.textContent.trim() : '', b.classList.contains('is-on'));
    });
    seg.classList.add('in-side');
    /* 탭만 든 줄이면 줄째 감춘다. 빈 줄이 자리를 차지하지 않게 */
    var bar2 = seg.parentNode;
    if (bar2 && bar2.classList.contains('vbar') && bar2.children.length === 1) { bar2.classList.add('in-side'); }
  });
  return h;
}
/* 탐색의 폴더 트리를 옮긴다 */
function treeHtml() {
  var tree = page.querySelector('nav.tree');
  if (!tree) { return ''; }
  tree.classList.add('in-side');
  var h = '';
  each(tree.querySelectorAll('.tnode'), function (b) {
    var copy = b.cloneNode(true);
    copy.removeAttribute('data-p');
    copy.setAttribute('data-m', 'dir');
    h += copy.outerHTML;
  });
  return '<nav class="side-tree" aria-label="저장소 트리">' + h + '</nav>';
}
var last = null;
function draw() {
  var sec = section();
  panel.classList.toggle('is-menu', !!sec);
  box.hidden = !sec;
  var h = '';
  if (sec) {
    var own = PJH.sideMenu[sec];
    /* 화면의 이름은 칸의 머리에 큰 글씨로 적는다(사용자 12-01: "스페이스 예약 맞춤 설정 처럼 큰 글씨로 변경해봐"). 모양은 side-menu.css의 .side-title */
    h = '<h2 class="side-title">' + esc((bar && bar.textContent || '').trim()) + '</h2>' + (own ? own() : sec === 'explore' ? treeHtml() : tabsHtml());
  }
  if (h === last) { return; }
  var y = box.scrollTop;
  box.innerHTML = h;
  box.scrollTop = y;
  last = h;
}
var queued = false;
function schedule() {
  if (queued) { return; }
  queued = true;
  setTimeout(function () { queued = false; draw(); }, 0);
}
PJH.sideMenu.draw = schedule;

/* 메뉴의 줄을 누르면 화면 안의 원래 것을 누른다 */
box.addEventListener('click', function (ev) {
  var t = ev.target.closest('[data-m]');
  if (!t) { return; }
  var kind = t.getAttribute('data-m'), want = kind === 'dir' ? t.getAttribute('data-path') : t.getAttribute('data-id'), hit = null;
  each(page.querySelectorAll(kind === 'dir' ? 'nav.tree [data-p="dir"]' : '.vbar .seg [data-p="tab"]'), function (b) {
    if (!hit && (kind === 'dir' ? b.getAttribute('data-path') : b.getAttribute('data-id')) === want) { hit = b; }
  });
  if (hit) { hit.click(); }
});

/* 화면이 다시 그려질 때마다, 주소가 바뀔 때마다 따라 그린다 */
if (window.MutationObserver) { new MutationObserver(schedule).observe(page, { childList: true, subtree: true }); }
window.addEventListener('hashchange', schedule);
draw();
})();
