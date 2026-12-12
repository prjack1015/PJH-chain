/* 실시간 음성 시험 페이지(live-test.html)의 스크립트. 이 서버는 인라인 스크립트를 막아서 파일로 따로 둔다.
   화면을 그리는 일만 한다. 음성에 붙고 위임을 다루는 일은 live-client.js(PJHLive)가 한다. */
(function () {
'use strict';
var $ = function (id) { return document.getElementById(id); };
var el = function (tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
var secs = function (ms) { return (Math.max(0, ms) / 1000).toFixed(1) + '초'; };
var clock = function () { var d = new Date(); return d.toTimeString().slice(0, 8) + '.' + String(d.getMilliseconds()).padStart(3, '0'); };

// ── 오간 이벤트 ──
var logLines = [];
function log(dir, e) {
  var body = '';
  try { body = JSON.stringify(e); } catch (err) { body = String(e); }
  if (body.length > 360) body = body.slice(0, 360) + '…';
  logLines.push(clock() + ' ' + dir + ' ' + body);
  if (logLines.length > 400) logLines.splice(0, 100);
  var pre = $('log');
  var stick = pre.scrollTop + pre.clientHeight >= pre.scrollHeight - 30;
  pre.textContent = logLines.join('\n');
  if (stick) pre.scrollTop = pre.scrollHeight;
}
$('log-clear').addEventListener('click', function () { logLines = []; $('log').textContent = ''; });

function showError(text) {
  var p = $('error');
  p.hidden = !text;
  p.textContent = text || '';
}

// ── 키 상태 ──
function checkKey() {
  var box = $('key');
  box.className = 'key';
  box.textContent = '키 상태를 확인하는 중…';
  fetch('/api/live/status').then(function (r) { return r.json(); }).then(function (j) {
    box.className = 'key ' + (j.ok ? 'ok' : 'bad');
    box.textContent = j.ok
      ? '키가 받아들여졌다. 모델 ' + j.model + ', 목소리 ' + j.voice + '.'
      : '지금은 음성에 붙을 수 없다: ' + (j.error || '까닭 모름') + ' 글로 묻기는 된다.';
  }).catch(function () { box.className = 'key bad'; box.textContent = '서버에 닿지 못했다.'; });
}

// ── 받아쓴 글 ──
var bubbleEls = {};
function onTranscript(t) {
  var box = $('transcript');
  var node = bubbleEls[t.id];
  if (!node) {
    var empty = box.querySelector('.empty');
    if (empty) empty.remove();
    node = el('div', 'bubble ' + t.who);
    node.appendChild(el('span', 'who', t.who === 'user' ? '사용자' : '음성 모델'));
    node.appendChild(el('span', 'text', ''));
    box.appendChild(node);
    bubbleEls[t.id] = node;
  }
  node.querySelector('.text').textContent = t.text;
  box.scrollTop = box.scrollHeight;
}

// ── 맡긴 일 ──
var jobs = {};
var ticker = null;
function jobRow(id) {
  var j = jobs[id];
  if (j) return j;
  var body = $('jobs');
  var empty = body.querySelector('.empty');
  if (empty) empty.parentNode.remove();
  var tr = el('tr');
  var cells = ['n', 'q', 'st', 'ms', 'read', 'run'].map(function (k) { var td = el('td', k === 'ms' || k === 'n' ? 'num' : ''); tr.appendChild(td); return td; });
  body.appendChild(tr);
  j = jobs[id] = { id: id, startedAt: Date.now(), done: false, reads: [], cells: { n: cells[0], q: cells[1], st: cells[2], ms: cells[3], read: cells[4], run: cells[5] } };
  j.cells.n.textContent = String(Object.keys(jobs).length);
  j.cells.st.textContent = '질문을 만드는 중';
  if (!ticker) ticker = setInterval(tick, 100);
  return j;
}
function tick() {
  var running = 0;
  Object.keys(jobs).forEach(function (k) { var j = jobs[k]; if (j.done) return; running += 1; j.cells.ms.textContent = secs(Date.now() - j.startedAt); });
  if (!running && ticker) { clearInterval(ticker); ticker = null; }
}
function onQuestion(q) {
  var j = jobRow(q.id);
  j.cells.q.textContent = (q.typed ? '(글) ' : '(말) ') + q.question;
  j.cells.st.textContent = '대화 에이전트에게 물음';
}
function onProgress(p) {
  var j = jobRow(p.id);
  if (p.type === 'delegated') j.cells.st.textContent = '음성 모델이 맡김 · 질문을 만드는 중';
  else if (p.type === 'queued') j.cells.st.textContent = '앞의 일을 기다리는 중 (' + p.waiting + ')';
  else if (p.type === 'start') { j.cells.st.textContent = '대화 에이전트가 도는 중'; j.cells.run.textContent = p.runId || ''; }
  else if (p.type === 'tool') { j.reads.push((p.tag || p.kind || '') + ' ' + (p.path || p.text || '')); j.cells.read.textContent = j.reads.join('\n'); j.cells.read.style.whiteSpace = 'pre-wrap'; }
}

// ── 답 ──
function onAnswer(a) {
  var j = jobRow(a.id);
  j.done = true;
  var took = Date.now() - j.startedAt;
  j.cells.ms.textContent = secs(a.waitedMs || took) + (a.durationMs ? ' (에이전트 ' + secs(a.durationMs) + ')' : '');
  j.cells.st.textContent = a.ok ? '답함' + (a.spoken ? ' · 소리로 ' + a.spoken + '덩이 보냄' : ' · 소리로는 보내지 않음') : '실패: ' + (a.error || '');
  if (a.runId) j.cells.run.textContent = a.runId + (a.model ? '\n' + a.model : '');
  j.cells.run.style.whiteSpace = 'pre-wrap';
  if (!j.cells.q.textContent) j.cells.q.textContent = a.question || '(질문 없음)';

  var box = $('answers');
  var empty = box.querySelector('.empty');
  if (empty) empty.remove();
  var card = el('div', 'answer' + (a.ok ? '' : ' bad'));
  card.appendChild(el('div', 'q', (a.typed ? '글로 물음: ' : '말로 물음: ') + (a.question || '(질문 없음)')));
  if (!a.ok) card.appendChild(el('div', 'text', '답하지 못했다: ' + (a.error || '까닭 모름')));
  if (a.speech) { card.appendChild(el('div', 'label', '말로 전한 글 (' + a.speech.length + '자' + (a.chunks && a.chunks.length > 1 ? ', ' + a.chunks.length + '덩이' : '') + ')')); card.appendChild(el('div', 'text speech', a.speech)); }
  if (a.answer) { card.appendChild(el('div', 'label', '원래 답')); card.appendChild(el('div', 'text', a.answer)); }
  if (a.sources && a.sources.length) {
    card.appendChild(el('div', 'label', '출처'));
    var ol = el('ol');
    a.sources.forEach(function (s) {
      ol.appendChild(el('li', '', (s.kind || '') + ' · ' + (s.title || s.ref || '') + (s.status ? ' (' + s.status + ')' : '') + (s.exists === false ? ' · 찾지 못한 경로' : '') + (s.path ? ' — ' + s.path : '')));
    });
    card.appendChild(ol);
  }
  if (a.request) card.appendChild(el('div', 'label', '에이전트가 승인을 청했다(음성으로는 승인하지 못한다): ' + a.request.summary));
  card.appendChild(el('div', 'label', '걸린 시간 ' + secs(a.waitedMs || took) + (a.durationMs ? ' · 에이전트 ' + secs(a.durationMs) : '') + (a.readChars ? ' · ' + a.readChars.toLocaleString('ko-KR') + '자를 읽음' : '') + (a.chatId ? ' · 대화 ' + a.chatId.slice(0, 8) : '')));
  box.appendChild(card);
  box.scrollTop = box.scrollHeight;
}

// ── 상태와 단추 ──
var sessionMeta = '';
function onState(state, prev, label) {
  var s = $('state');
  s.className = 'state ' + state;
  s.textContent = label;
  var busy = state !== 'idle';
  var voice = live.connected || state === 'connecting' || state === 'closing';
  $('start').disabled = voice;
  $('stop').disabled = !voice;
  $('mute').disabled = !live.connected;
  $('nomic').disabled = voice;
  if (!busy) { $('mute').textContent = '마이크 끄기'; }
}
function meta() {
  var u = live.usage || { seconds: 0 };
  $('meta').textContent = [sessionMeta, u.seconds ? '쓴 시간 ' + u.seconds + '초 (약 ' + (u.seconds / 60 * 0.05).toFixed(3) + '달러)' : ''].filter(Boolean).join(' · ');
}

var live = window.PJHLive.create({
  onState: onState,
  onTranscript: onTranscript,
  onQuestion: onQuestion,
  onProgress: onProgress,
  onAnswer: onAnswer,
  onError: function (e) { showError((e.message || '오류') + (e.code ? ' [' + e.code + ']' : '')); log('!!', e); },
  onEvent: function (e) { log('←', e); },
  onSend: function (e) { log('→', e); },
  onUsage: meta,
  onSession: function (s) { sessionMeta = '세션 ' + s.sessionId; meta(); },
});

$('start').addEventListener('click', function () {
  showError('');
  live.start({ mic: !$('nomic').checked }).then(function (r) {
    log('··', { start: r });
    if (r.ok) showError('');
  });
});
$('stop').addEventListener('click', function () { live.stop().then(function () { log('··', { stop: true }); sessionMeta = ''; meta(); }); });
$('mute').addEventListener('click', function () { $('mute').textContent = live.mute() ? '마이크 켜기' : '마이크 끄기'; });
$('ask-form').addEventListener('submit', function (ev) {
  ev.preventDefault();
  var text = $('ask-text').value.trim();
  if (!text) return;
  showError('');
  live.ask(text);
});
$('key').addEventListener('click', checkKey);
checkKey();
})();
