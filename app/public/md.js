/* 마크다운을 HTML로 바꾼다. 에이전트의 답과 저장소의 문서를 그리는 데 쓴다.
   먼저 글자를 전부 이스케이프하고, 그다음에 아는 문법만 태그로 바꾼다. 문서 안의 HTML은 글자로 남는다.
   다루는 것: 제목, 문단, 목록(한 단계 들여쓰기까지), 인용, 코드 블록, 표, 굵게, 기울임, 코드, 링크, [[이름]].
   opts.link(대상, 글자)는 링크를 어떻게 그릴지 정한다. 돌려준 HTML을 그대로 쓴다. */
(function () {
'use strict';

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

/* 한 줄 안의 문법. 코드 조각은 먼저 떼어 두었다가 마지막에 되돌린다 */
function inline(text, opts) {
  var codes = [];
  var s = String(text).replace(/`([^`\n]+)`/g, function (m, c) { codes.push(c); return '\u0010' + (codes.length - 1) + '\u0011'; });
  s = esc(s);
  s = s.replace(/\[\[([^\]\n|]+)(?:\|([^\]\n]+))?\]\]/g, function (m, target, label) {
    return opts.link ? opts.link(unesc(target), label || target, true) : '<span class="code">' + (label || target) + '</span>';
  });
  s = s.replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, function (m, label, target) {
    return opts.link ? opts.link(unesc(target), label, false) : label;
  });
  s = s.replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>');
  s = s.replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,!?]|$)/g, '$1<em>$2</em>');
  s = s.replace(/\u0010(\d+)\u0011/g, function (m, i) {
    var c = codes[Number(i)];
    return opts.code ? opts.code(c) : '<span class="code">' + esc(c) + '</span>';
  });
  return s;
}
function unesc(s) { return String(s).replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'"); }

function render(src, options) {
  var opts = options || {};
  var lines = String(src == null ? '' : src).replace(/\r\n?/g, '\n').split('\n');
  var out = [], i = 0, para = [];

  function flush() {
    if (para.length) { out.push('<p>' + para.map(function (l) { return inline(l, opts); }).join('<br>') + '</p>'); para = []; }
  }
  function isList(l) { return /^\s*(?:[-*+]|\d+[.)])\s+/.test(l); }

  while (i < lines.length) {
    var line = lines[i];

    /* 코드 블록 */
    var fence = line.match(/^\s*(```|~~~)(.*)$/);
    if (fence) {
      flush();
      var buf = [];
      i += 1;
      while (i < lines.length && !/^\s*(```|~~~)\s*$/.test(lines[i])) { buf.push(lines[i]); i += 1; }
      i += 1;
      out.push('<pre class="codeblock">' + esc(buf.join('\n')) + '</pre>');
      continue;
    }
    if (!line.trim()) { flush(); i += 1; continue; }

    /* 제목 */
    var h = line.match(/^(#{1,6})\s+(.*)$/);
    if (h) {
      flush();
      var lv = Math.min(4, h[1].length + (opts.headingShift || 0));
      out.push('<h' + lv + '>' + inline(h[2].replace(/\s+#+\s*$/, ''), opts) + '</h' + lv + '>');
      i += 1;
      continue;
    }
    if (/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)) { flush(); out.push('<hr>'); i += 1; continue; }

    /* 인용 */
    if (/^\s*>/.test(line)) {
      flush();
      var q = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) { q.push(lines[i].replace(/^\s*>\s?/, '')); i += 1; }
      out.push('<blockquote>' + q.map(function (l) { return inline(l, opts); }).join('<br>') + '</blockquote>');
      continue;
    }

    /* 표: 둘째 줄이 구분 줄이어야 표로 본다 */
    if (/^\s*\|.*\|\s*$/.test(line) && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(lines[i + 1])) {
      flush();
      var cells = function (l) { return l.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(function (c) { return c.trim(); }); };
      var head = cells(line), rows = [];
      i += 2;
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) { rows.push(cells(lines[i])); i += 1; }
      out.push('<div class="tablewrap"><table><thead><tr>' + head.map(function (c) { return '<th>' + inline(c, opts) + '</th>'; }).join('') + '</tr></thead><tbody>' +
        rows.map(function (r) { return '<tr>' + r.map(function (c) { return '<td>' + inline(c, opts) + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table></div>');
      continue;
    }

    /* 목록. 들여 쓴 줄은 바로 앞 항목에 딸린 목록으로 본다 */
    if (isList(line)) {
      flush();
      var items = [], ordered = /^\s*\d+[.)]\s+/.test(line), base = line.match(/^\s*/)[0].length;
      while (i < lines.length && (isList(lines[i]) || (/^\s{2,}\S/.test(lines[i]) && items.length))) {
        var l = lines[i], ind = l.match(/^\s*/)[0].length;
        if (isList(l) && ind <= base + 1) { items.push({ text: l.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, ''), sub: [], more: [] }); }
        else if (isList(l)) { items[items.length - 1].sub.push(l.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '')); }
        else { items[items.length - 1].more.push(l.trim()); }
        i += 1;
      }
      var tag = ordered ? 'ol' : 'ul';
      out.push('<' + tag + '>' + items.map(function (it) {
        return '<li>' + inline(it.text, opts) + it.more.map(function (m) { return '<br>' + inline(m, opts); }).join('') +
          (it.sub.length ? '<ul>' + it.sub.map(function (s) { return '<li>' + inline(s, opts) + '</li>'; }).join('') + '</ul>' : '') + '</li>';
      }).join('') + '</' + tag + '>');
      continue;
    }

    para.push(line);
    i += 1;
  }
  flush();
  return out.join('\n');
}

window.PJHMd = { render: render, esc: esc, inline: function (t, o) { return inline(t, o || {}); } };
})();
