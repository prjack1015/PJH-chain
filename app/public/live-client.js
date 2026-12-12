/* PJH chain 실시간 음성의 클라이언트 모듈. 화면 요소에 기대지 않는다. 쓰는 법은 app/LIVE.md에 있다.
   <script src="/live-client.js"></script>로 실으면 window.PJHLive가 생긴다.

     var live = PJHLive.create({ onState: fn, onTranscript: fn, onAnswer: fn, onError: fn });
     live.start();          // 마이크를 잡고 GPT-Live에 붙는다. 사람이 누른 자리(click)에서 부른다
     live.stop();           // 끊는다
     live.ask('글로 묻기');  // 붙어 있지 않아도 된다. 붙어 있으면 답을 소리로도 전한다

   두 겹이다.
   - createCore: 음성 세션에서 온 이벤트를 받아 받아쓴 글을 모으고, 맡긴 일(session.delegation.created)이 오면 질문을 만들어
     우리 서버(POST /api/live/delegate)에 묻고, 답을 session.commentary.append로 돌려준다. 브라우저의 것을 쓰지 않아 Node에서도 돈다
     (scripts/live-roundtrip.mjs가 같은 코드를 쓴다).
   - create: 브라우저에서 마이크와 WebRTC를 붙여 createCore에 이벤트를 넘긴다. SDP는 우리 서버(POST /api/live/session)를 거친다.
     브라우저는 OpenAI의 키도 토큰도 받지 않는다. */
(function (root) {
'use strict';

var LABEL = { idle: '대기', connecting: '연결하는 중', listening: '듣는 중', thinking: '생각하는 중', speaking: '말하는 중', closing: '닫는 중' };

// ── 받아쓴 글 조각으로 질문 만들기 ─────────────────────────────────────────
// 맡긴 일의 이벤트에는 질문의 글이 없다. 그 시각(offsetMs)에서 거슬러 올라가며 사용자의 말을 모은다.
//  - floorMs 앞에서 시작한 말은 앞의 질문에 이미 썼다.
//  - 그 사이에 음성 모델이 제대로 답한 적이 있으면(12자 이상) 그 앞의 말은 지난 이야기다. 짧은 맞장구는 넘긴다.
//  - 맡긴 뒤에 음성 모델이 한 말("찾아보고 있어요")은 가르는 금으로 치지 않는다.
function buildQuestion(frags, opt) {
  var offsetMs = opt && typeof opt.offsetMs === 'number' ? opt.offsetMs : Infinity;
  var floorMs = opt && typeof opt.floorMs === 'number' ? opt.floorMs : -1;
  var maxChars = (opt && opt.maxChars) || 600;
  var maxAgeMs = (opt && opt.maxAgeMs) || 120000;
  var list = frags.slice().sort(function (a, b) { return (a.startMs - b.startMs) || (a.seq - b.seq); });
  var picked = [];
  var assistantRun = 0;
  var i = list.length - 1;
  for (; i >= 0; i -= 1) {
    var f = list[i];
    if (f.who === 'assistant') {
      if (f.startMs >= offsetMs - 300) continue;
      assistantRun += f.text.replace(/\s/g, '').length;
      continue;
    }
    if (f.startMs < floorMs) break;
    if (offsetMs !== Infinity && offsetMs - f.startMs > maxAgeMs) break;
    if (picked.length && assistantRun >= 12) break;
    picked.unshift(f);
    assistantRun = 0;
  }
  var text = '';
  var prevEnd = 0;
  picked.forEach(function (p) {
    if (text && !/\s$/.test(text) && !/^\s/.test(p.text) && p.startMs - prevEnd > 700) text += ' ';
    text += p.text;
    prevEnd = p.endMs;
  });
  text = text.replace(/\s+/g, ' ').trim();
  if (text.length > maxChars) text = text.slice(-maxChars);
  return { question: text, context: picked.length ? contextBefore(list, picked[0].startMs) : [], count: picked.length, fromMs: picked.length ? picked[0].startMs : -1, toMs: picked.length ? picked[picked.length - 1].endMs : -1 };
}
// 질문 앞에 오간 말(대화 에이전트가 앞뒤를 알게). 같은 사람의 조각을 이어 붙여 마지막 여섯 덩이만 준다
function contextBefore(frags, beforeMs) {
  var out = [];
  frags.slice().sort(function (a, b) { return (a.startMs - b.startMs) || (a.seq - b.seq); }).forEach(function (x) {
    if (x.startMs >= beforeMs) return;
    var last = out[out.length - 1];
    if (last && last.who === x.who) last.text += x.text;
    else out.push({ who: x.who, text: x.text });
  });
  return out.slice(-6).map(function (c) { return { who: c.who, text: c.text.replace(/\s+/g, ' ').trim().slice(-300) }; }).filter(function (c) { return c.text; });
}

// ── 속: 이벤트를 받아 상태와 위임을 다룬다 ──────────────────────────────────
function createCore(options) {
  var o = Object.assign({
    baseUrl: '',               // 우리 서버. 브라우저에서는 비워 둔다(같은 주소)
    delegateUrl: '/api/live/delegate',
    send: null,                // (event) => 보냈으면 true. 음성 세션으로 보내는 길
    chatId: '',                // 음성의 질문을 이어 갈 대화. 비우면 서버가 음성 대화용 대화를 하나 만들어 이어 간다
    newChat: false,            // 첫 질문에서 대화를 새로 만든다
    model: '',                 // 대화 에이전트의 모델. 비우면 기본값
    settleMs: 500,             // 맡긴 일이 온 뒤, 받아쓴 글이 이만큼 조용해지면 질문을 만든다
    settleMaxMs: 2500,         // 질문이 있는데도 글이 계속 오면 여기서 끊는다
    emptyWaitMs: 4000,         // 받아쓴 글이 하나도 없으면 여기까지 기다린다
    stillAfterMs: 25000,       // 이만큼 지나도 답이 없으면 아직 찾고 있다고 한 번 말하게 한다. 0이면 끈다
    delegateTimeoutMs: 180000, // 이만큼 지나도 답이 없으면 멈춘다
    speakHoldMs: 900,          // 음성 모델의 받아쓴 글이 오고 이만큼은 말하는 중으로 본다
    levelHoldMs: 350,          // 소리가 나고 이만큼은 말하는 중으로 본다
    fetch: null, now: null, setTimeout: null, clearTimeout: null,   // 시험에서 바꿔 끼운다
  }, options || {});
  var cb = {};
  ['onState', 'onTranscript', 'onQuestion', 'onProgress', 'onAnswer', 'onError', 'onEvent', 'onSend', 'onUsage', 'onSession'].forEach(function (k) {
    cb[k] = function () { var fn = o[k]; if (typeof fn !== 'function') return; try { fn.apply(null, arguments); } catch (err) { if (root.console) root.console.error('[PJHLive] ' + k, err); } };
  });
  var now = o.now || function () { return Date.now(); };
  var setT = o.setTimeout || function (fn, ms) { return root.setTimeout(fn, ms); };
  var clearT = o.clearTimeout || function (id) { root.clearTimeout(id); };
  var doFetch = o.fetch || function (url, init) { return root.fetch(url, init); };

  var phase = 'idle';          // idle | connecting | open | closing
  var state = 'idle';
  var sessionId = '';
  var frags = [];              // 받아쓴 글 조각 { seq, who, text, startMs, endMs }
  var seq = 0;
  var floorMs = -1;
  var bubbles = [];            // 화면에 그릴 덩이 { id, who, text, startMs, endMs }
  var bubbleN = 0;
  var breakAssistant = false;  // 다음에 오는 음성 모델의 말은 새 덩이로 시작한다
  var pending = {};            // 맡아서 돌고 있는 일
  var pendingN = 0;
  var jobN = 0;
  var lastUserFragAt = 0;
  var lastOutputAt = -1e12;
  var lastAudibleAt = -1e12;
  var stateTimer = null;
  var chatId = o.chatId || '';
  var fresh = !!o.newChat;
  var settleChain = Promise.resolve();
  var backendChain = Promise.resolve();
  var usage = { seconds: 0, ratio: null };

  function computeState() {
    if (phase === 'connecting') return 'connecting';
    if (phase === 'closing') return 'closing';
    var t = now();
    if (phase === 'open' && (t - lastOutputAt < o.speakHoldMs || t - lastAudibleAt < o.levelHoldMs)) return 'speaking';
    if (pendingN > 0) return 'thinking';
    return phase === 'open' ? 'listening' : 'idle';
  }
  function refresh() {
    var next = computeState();
    if (stateTimer !== null) { clearT(stateTimer); stateTimer = null; }
    if (next === 'speaking') {
      var t = now();
      var left = Math.max(o.speakHoldMs - (t - lastOutputAt), o.levelHoldMs - (t - lastAudibleAt), 0);
      stateTimer = setT(function () { stateTimer = null; refresh(); }, left + 30);
    }
    if (next === state) return;
    var prev = state;
    state = next;
    cb.onState(state, prev, LABEL[state]);
  }

  function addFrag(who, e) {
    var delta = typeof e.delta === 'string' ? e.delta : '';
    if (!delta) return;
    var lastEnd = frags.length ? frags[frags.length - 1].endMs : 0;
    var startMs = typeof e.start_ms === 'number' ? e.start_ms : lastEnd;
    var endMs = typeof e.end_ms === 'number' ? e.end_ms : startMs;
    seq += 1;
    frags.push({ seq: seq, who: who, text: delta, startMs: startMs, endMs: endMs });
    if (frags.length > 2000) frags.splice(0, 500);
    if (who === 'user') lastUserFragAt = now();
    // 화면용 덩이. 같은 사람이 이어 말하면(2.5초 안) 같은 덩이에 붙인다. 상대의 맞장구가 끼어도(1.2초 안) 같은 덩이다.
    // 답을 돌려준 뒤에 음성 모델이 하는 말은 새 덩이로 시작한다("찾아보고 있어요"와 답이 한 덩이로 붙지 않게)
    var b = null;
    var last = bubbles[bubbles.length - 1];
    if (last && last.who === who && startMs - last.endMs <= 2500) b = last;
    else {
      for (var i = bubbles.length - 1; i >= 0; i -= 1) { if (bubbles[i].who === who) { if (startMs - bubbles[i].endMs <= 1200) b = bubbles[i]; break; } }
    }
    if (who === 'assistant' && breakAssistant) { b = null; breakAssistant = false; }
    var isNew = !b;
    if (!b) { bubbleN += 1; b = { id: 'b' + bubbleN, who: who, text: '', startMs: startMs, endMs: endMs }; bubbles.push(b); if (bubbles.length > 400) bubbles.splice(0, 100); }
    b.text += delta;
    b.endMs = Math.max(b.endMs, endMs);
    cb.onTranscript({ id: b.id, who: who, text: b.text, delta: delta, startMs: b.startMs, endMs: b.endMs, isNew: isNew });
  }

  function send(event) {
    if (typeof o.send !== 'function') return false;
    var ok = false;
    try { ok = o.send(event) !== false; } catch (err) { ok = false; }
    if (ok) cb.onSend(event);
    return ok;
  }
  // 음성 모델이 소리 내어 전할 글을 보낸다. 한 번에 500토큰까지라 서버가 나눠 준 덩이를 하나씩 보낸다
  function say(job, chunks, tag) {
    var sent = 0;
    (chunks || []).forEach(function (text, i) {
      if (!text) return;
      if (send({ type: 'session.commentary.append', event_id: 'pjh_' + job.n + '_' + tag + i, delegation_id: job.typed ? null : job.id, content: String(text) })) sent += 1;
    });
    if (sent) breakAssistant = true;
    return sent;
  }

  function settle(job) {
    return new Promise(function (resolve) {
      var t0 = now();
      function check() {
        if (job.canceled) { resolve({ question: '', context: [], count: 0 }); return; }
        var q = buildQuestion(frags, { offsetMs: job.offsetMs, floorMs: floorMs });
        var waited = now() - t0;
        var quiet = now() - lastUserFragAt >= o.settleMs;
        if ((q.question && quiet) || waited >= (q.question ? o.settleMaxMs : o.emptyWaitMs)) {
          if (q.count) floorMs = Math.max(floorMs, q.toMs);
          resolve(q);
          return;
        }
        setT(check, 200);
      }
      setT(check, o.settleMs);
    });
  }

  function readStream(res, onLine) {
    var reader = res.body.getReader();
    var dec = new root.TextDecoder();
    var buf = '';
    function pump() {
      return reader.read().then(function (r) {
        if (r.done) { if (buf.trim()) { try { onLine(JSON.parse(buf)); } catch (e) { /* 깨진 줄 */ } } return undefined; }
        buf += dec.decode(r.value, { stream: true });
        var at;
        while ((at = buf.indexOf('\n')) >= 0) {
          var line = buf.slice(0, at);
          buf = buf.slice(at + 1);
          if (line.trim()) { try { onLine(JSON.parse(line)); } catch (e) { /* 깨진 줄 */ } }
        }
        return pump();
      });
    }
    return pump();
  }

  function callDelegate(job, q) {
    var body = { question: q.question, context: q.context || [], typed: !!job.typed, delegationId: job.id };
    if (chatId) body.chatId = chatId;
    if (fresh) body.fresh = true;
    if (o.model) body.model = o.model;
    var init = { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
    if (job.ctrl) init.signal = job.ctrl.signal;
    return new Promise(function (resolve) { resolve(doFetch(o.baseUrl + o.delegateUrl, init)); }).then(function (res) {
      var type = (res.headers && res.headers.get && res.headers.get('content-type')) || '';
      if (type.indexOf('ndjson') < 0) {
        return res.json().catch(function () { return {}; }).then(function (j) {
          if (j && j.type === 'done') return j;
          if (res.ok && j && typeof j.speech === 'string') return j;      // stream: false로 받은 답
          throw new Error((j && j.error) || '브레인에 묻지 못했습니다');
        });
      }
      var done = null;
      var toldQueued = false;
      return readStream(res, function (line) {
        if (line.type === 'done') { done = line; return; }
        if (line.type === 'chat') { chatId = line.chatId || chatId; fresh = false; }
        if (line.type === 'queued' && !toldQueued) { toldQueued = true; say(job, ['지금 다른 일이 돌고 있어서, 그 일이 끝나는 대로 찾아볼게요.'], 'q'); }
        // 줄에 든 id는 도구의 것이다(tool, tool_done). 맡은 일의 id와 섞이지 않게 toolId로 옮긴다
        var p = Object.assign({}, line, { id: job.key, delegationId: job.id });
        if (line.id !== undefined) p.toolId = line.id;
        cb.onProgress(p);
      }).then(function () {
        if (!done) throw new Error('답이 오다가 끊겼습니다');
        return done;
      });
    });
  }

  function finish(job) {
    if (pending[job.key]) { delete pending[job.key]; pendingN -= 1; }
    refresh();
  }

  function run(job) {
    return job.q.then(function (q) {
      if (job.canceled) return null;
      if (!q.question) {
        say(job, ['방금 하신 말을 받아쓰지 못했어요. 다시 한번 말씀해 주세요.'], 'e');
        var miss = { id: job.key, delegationId: job.id, ok: false, code: 'no_transcript', error: '받아쓴 글이 없어 질문을 만들지 못했습니다', question: '', typed: !!job.typed, answer: '', speech: '', chunks: [], sources: [], tags: [], waitedMs: now() - job.createdAt };
        cb.onAnswer(miss);
        return miss;
      }
      job.question = q.question;
      cb.onQuestion({ id: job.key, delegationId: job.id, question: q.question, context: q.context || [], typed: !!job.typed, offsetMs: job.offsetMs });
      var still = o.stillAfterMs > 0 ? setT(function () { still = null; if (!job.canceled) say(job, ['아직 브레인을 찾고 있어요. 조금만 더 기다려 주세요.'], 's'); }, o.stillAfterMs) : null;
      var timer = setT(function () { timer = null; job.timedOut = true; if (job.ctrl) job.ctrl.abort(); }, o.delegateTimeoutMs);
      var clear = function () { if (still !== null) clearT(still); if (timer !== null) clearT(timer); };
      return callDelegate(job, q).then(function (r) {
        clear();
        if (job.canceled) return null;
        if (r.chatId) { chatId = r.chatId; fresh = false; }
        var spoken = say(job, r.chunks && r.chunks.length ? r.chunks : (r.speech ? [r.speech] : []), 'a');
        var ans = Object.assign({}, r, { id: job.key, delegationId: job.id, typed: !!job.typed, question: r.question || q.question, spoken: spoken, waitedMs: now() - job.createdAt });
        delete ans.type;
        cb.onAnswer(ans);
        return ans;
      }, function (err) {
        clear();
        if (job.canceled && !job.timedOut) return null;
        var message = job.timedOut ? '답이 너무 오래 걸려 멈췄습니다' : ((err && err.message) || '브레인에 묻지 못했습니다');
        say(job, ['브레인에서 답을 가져오지 못했어요. 잠시 뒤에 다시 물어봐 주세요.'], 'e');
        var bad = { id: job.key, delegationId: job.id, ok: false, code: job.timedOut ? 'timeout' : 'delegate', error: message, question: q.question, typed: !!job.typed, answer: '', speech: '', chunks: [], sources: [], tags: [], waitedMs: now() - job.createdAt };
        cb.onAnswer(bad);
        cb.onError({ code: bad.code, message: message, fatal: false });
        return bad;
      });
    }).then(function (v) { finish(job); return v; }, function () { finish(job); return null; });
  }

  function newJob(extra) {
    jobN += 1;
    var job = Object.assign({ n: jobN, key: 'q' + jobN, id: null, typed: false, offsetMs: Infinity, createdAt: now(), canceled: false, timedOut: false, ctrl: root.AbortController ? new root.AbortController() : null }, extra);
    pending[job.key] = job;
    pendingN += 1;
    refresh();
    return job;
  }
  function queue(job) {
    var p = backendChain.then(function () { return run(job); });
    backendChain = p.then(function () {}, function () {});
    return p;
  }

  function onDelegation(e) {
    var d = e.delegation || {};
    if (d.target && d.target !== 'client') return;      // 우리가 맡은 일이 아니다
    if (!d.id) return;
    var lastEnd = frags.length ? frags[frags.length - 1].endMs : 0;
    var job = newJob({ id: d.id, offsetMs: typeof e.offset_ms === 'number' ? e.offset_ms : lastEnd + 1 });
    cb.onProgress({ id: job.key, delegationId: job.id, type: 'delegated', offsetMs: job.offsetMs });
    job.q = settleChain = settleChain.then(function () { return settle(job); });
    queue(job);
  }

  // 음성 세션에서 온 이벤트 하나를 받는다
  function handle(e) {
    if (!e || typeof e.type !== 'string') return;
    cb.onEvent(e);
    switch (e.type) {
      case 'session.started':
        sessionId = (e.session && e.session.id) || sessionId;
        phase = 'open';
        cb.onSession({ sessionId: sessionId, session: e.session || null });
        refresh();
        break;
      case 'session.input_transcript.delta': addFrag('user', e); break;
      case 'session.output_transcript.delta': addFrag('assistant', e); lastOutputAt = now(); refresh(); break;
      case 'session.delegation.created': onDelegation(e); break;
      case 'session.usage.updated':
        usage = { seconds: (e.usage && e.usage.seconds) || 0, ratio: e.context_window && typeof e.context_window.usage_ratio === 'number' ? e.context_window.usage_ratio : null };
        cb.onUsage(usage);
        break;
      case 'session.closed':
        if (e.usage && typeof e.usage.seconds === 'number') { usage = { seconds: e.usage.seconds, ratio: usage.ratio }; cb.onUsage(usage); }
        closed(e.reason || 'closed');
        break;
      case 'error': {
        var er = e.error || {};
        cb.onError({ code: er.code || er.type || 'live_error', message: er.message || '음성 세션에서 오류가 왔습니다', clientEventId: er.client_event_id || e.client_event_id || '', fatal: false });
        break;
      }
      default: break;
    }
  }

  function cancelAll() {
    Object.keys(pending).forEach(function (k) { var j = pending[k]; j.canceled = true; if (j.ctrl) { try { j.ctrl.abort(); } catch (err) { /* 이미 끝남 */ } } });
    pending = {};
    pendingN = 0;
    refresh();
  }
  function connecting() { phase = 'connecting'; refresh(); }
  function closing() { phase = 'closing'; refresh(); }
  function closed(reason) {
    var was = phase;
    phase = 'idle';
    sessionId = '';
    lastOutputAt = -1e12;
    lastAudibleAt = -1e12;
    refresh();
    return { was: was, reason: reason || '' };
  }
  // 붙어 있지 않아도 글로 물을 수 있다. 붙어 있으면 답을 소리로도 전한다(delegation_id: null)
  function ask(text) {
    var question = String(text == null ? '' : text).replace(/\s+/g, ' ').trim().slice(0, 2000);
    if (!question) return Promise.resolve(null);
    var job = newJob({ typed: true });
    job.q = Promise.resolve({ question: question, context: contextBefore(frags, Infinity), count: 0 });
    return queue(job);
  }

  return {
    handle: handle, ask: ask, connecting: connecting, closing: closing, closed: closed, cancelAll: cancelAll,
    outputLevel: function (level) { if (level > 0.015) { lastAudibleAt = now(); refresh(); } },
    isOpen: function () { return phase === 'open'; },
    get state() { return state; },
    get phase() { return phase; },
    get sessionId() { return sessionId; },
    get chatId() { return chatId; },
    get usage() { return usage; },
    get pending() { return pendingN; },
    transcript: function () { return bubbles.map(function (b) { return { id: b.id, who: b.who, text: b.text, startMs: b.startMs, endMs: b.endMs }; }); },
    // 시험과 진단에 쓴다
    _frags: frags,
  };
}

// ── 겉: 브라우저에서 마이크와 WebRTC를 붙인다 ───────────────────────────────
function micProblem(err) {
  var name = (err && err.name) || '';
  if (name === 'NotAllowedError' || name === 'SecurityError') return { code: 'mic_denied', message: '마이크를 쓸 수 없습니다. 주소창의 자물쇠나 마이크 표시를 눌러 이 사이트에 마이크를 허용해 주세요' };
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return { code: 'mic_missing', message: '마이크를 찾지 못했습니다. 마이크가 꽂혀 있는지 봐 주세요' };
  if (name === 'NotReadableError' || name === 'AbortError') return { code: 'mic_busy', message: '마이크를 열지 못했습니다. 다른 프로그램이 쓰고 있지 않은지 봐 주세요' };
  return { code: 'mic', message: '마이크를 열지 못했습니다' };
}

function create(options) {
  var opt = Object.assign({
    baseUrl: '',
    sessionUrl: '/api/live/session',
    audio: null,              // 소리를 낼 <audio>. 주지 않으면 하나 만든다(화면에 붙이지 않는다)
    mic: true,                // false면 마이크 없이 듣기만 한다(시험용)
    micConstraints: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    iceTimeoutMs: 8000,
    startTimeoutMs: 20000,    // 이만큼 지나도 session.started가 없으면 끊는다
    closeWaitMs: 4000,        // 끊을 때 session.closed를 이만큼 기다린다
  }, options || {});
  var pc = null;
  var dc = null;
  var micStream = null;
  var audioEl = opt.audio || null;
  var levelTimer = null;
  var startTimer = null;
  var gen = 0;
  var muted = false;
  var onStarted = null;
  var onClosed = null;
  var report = function (e) { if (typeof opt.onError === 'function') { try { opt.onError(e); } catch (err) { /* 화면 쪽의 오류 */ } } };

  function sendEvent(event) {
    if (!dc || dc.readyState !== 'open') return false;
    try { dc.send(JSON.stringify(event)); return true; } catch (err) { return false; }
  }
  var core = createCore(Object.assign({}, opt, { send: sendEvent }));

  function cleanup() {
    if (levelTimer !== null) { root.clearInterval(levelTimer); levelTimer = null; }
    if (startTimer !== null) { root.clearTimeout(startTimer); startTimer = null; }
    if (micStream) { micStream.getTracks().forEach(function (t) { try { t.stop(); } catch (err) { /* 이미 멈춤 */ } }); micStream = null; }
    var d = dc; dc = null;
    if (d) { try { d.close(); } catch (err) { /* 이미 닫힘 */ } }
    var p = pc; pc = null;
    if (p) { try { p.close(); } catch (err) { /* 이미 닫힘 */ } }
    if (audioEl) { try { audioEl.srcObject = null; } catch (err) { /* 무시 */ } }
  }
  // 끊겼을 때(우리가 끊지 않았는데)
  function dropped(code, message) {
    if (!pc) return;
    cleanup();
    core.cancelAll();
    core.closed(code);
    if (onStarted) { var f = onStarted; onStarted = null; f({ ok: false, code: code, error: message }); }
    report({ code: code, message: message, fatal: true });
  }

  function iceDone(conn, ms) {
    if (conn.iceGatheringState === 'complete') return Promise.resolve();
    return new Promise(function (resolve, reject) {
      var timer = root.setTimeout(function () {
        conn.removeEventListener('icegatheringstatechange', onState);
        // 다 모이지 않았어도 후보가 하나라도 있으면 그대로 간다
        if (conn.localDescription && /a=candidate/.test(conn.localDescription.sdp)) resolve(); else reject(new Error('연결 후보를 모으지 못했습니다. 네트워크를 확인해 주세요'));
      }, ms);
      function onState() {
        if (conn.iceGatheringState !== 'complete') return;
        root.clearTimeout(timer);
        conn.removeEventListener('icegatheringstatechange', onState);
        resolve();
      }
      conn.addEventListener('icegatheringstatechange', onState);
    });
  }

  function start(startOptions) {
    if (pc) return Promise.resolve({ ok: false, code: 'already', error: '이미 붙어 있습니다' });
    var so = startOptions || {};
    var useMic = so.mic === false ? false : opt.mic !== false;
    gen += 1;
    var mine = gen;
    var stale = function () { return mine !== gen; };
    var failed = function (code, message, extra) {
      cleanup();
      core.closed(code);
      var e = Object.assign({ ok: false, code: code, error: message }, extra || {});
      report({ code: code, message: message, fatal: true, upstream: (extra && extra.upstream) || null });
      return e;
    };
    core.connecting();
    if (!root.RTCPeerConnection) return Promise.resolve(failed('no_webrtc', '이 브라우저에서는 실시간 음성(WebRTC)을 쓸 수 없습니다'));
    var conn;
    try { conn = new root.RTCPeerConnection(); } catch (err) { return Promise.resolve(failed('no_webrtc', '연결을 만들지 못했습니다')); }
    pc = conn;
    conn.addEventListener('track', function (ev) {
      if (conn !== pc) return;
      if (!audioEl) { audioEl = new root.Audio(); }
      audioEl.autoplay = true;
      audioEl.srcObject = (ev.streams && ev.streams[0]) || new root.MediaStream([ev.track]);
      var played = audioEl.play();
      if (played && played.catch) played.catch(function () {
        report({ code: 'autoplay', message: '브라우저가 소리를 막았습니다. 화면을 한 번 누르면 들립니다', fatal: false });
        // 다음에 화면을 누르거나 글쇠를 칠 때 다시 튼다
        var doc = root.document;
        if (!doc || !doc.addEventListener) return;
        var again = function () {
          doc.removeEventListener('click', again, true);
          doc.removeEventListener('keydown', again, true);
          if (audioEl && audioEl.srcObject) { var p = audioEl.play(); if (p && p.catch) p.catch(function () { /* 그래도 막히면 둔다 */ }); }
        };
        doc.addEventListener('click', again, true);
        doc.addEventListener('keydown', again, true);
      });
    });
    conn.addEventListener('connectionstatechange', function () {
      if (conn !== pc) return;
      if (conn.connectionState === 'failed') dropped('connection_failed', '음성 연결이 끊겼습니다. 네트워크를 확인하고 다시 시작해 주세요');
    });

    var getMic = Promise.resolve(null);
    if (useMic) {
      if (!root.navigator || !root.navigator.mediaDevices || !root.navigator.mediaDevices.getUserMedia) return Promise.resolve(failed('mic_unavailable', '이 주소에서는 마이크를 쓸 수 없습니다. http://127.0.0.1 이나 https 주소로 열어 주세요'));
      getMic = root.navigator.mediaDevices.getUserMedia({ audio: opt.micConstraints });
    }
    return getMic.then(function (stream) {
      if (stale()) { if (stream) stream.getTracks().forEach(function (t) { t.stop(); }); return { ok: false, code: 'stopped', error: '시작하다가 멈췄습니다' }; }
      if (stream) {
        micStream = stream;
        stream.getAudioTracks().forEach(function (t) { t.enabled = !muted; conn.addTrack(t, stream); });
      } else conn.addTransceiver('audio', { direction: 'recvonly' });
      // 이벤트가 오가는 길. SDP 제안을 만들기 전에 만든다
      var ch = conn.createDataChannel('oai-events');
      dc = ch;
      ch.addEventListener('message', function (m) {
        if (ch !== dc) return;
        var e;
        try { e = JSON.parse(m.data); } catch (err) { return; }
        if (e.type === 'session.started') {
          if (startTimer !== null) { root.clearTimeout(startTimer); startTimer = null; }
          core.handle(e);
          if (onStarted) { var f = onStarted; onStarted = null; f({ ok: true, sessionId: core.sessionId }); }
          return;
        }
        if (e.type === 'session.closed') {
          var wasOurs = !!onClosed;
          cleanup();
          core.cancelAll();
          core.handle(e);
          if (onClosed) { var g = onClosed; onClosed = null; g(e); }
          if (onStarted) { var s = onStarted; onStarted = null; s({ ok: false, code: 'closed', error: '세션이 닫혔습니다' }); }
          if (!wasOurs && e.reason !== 'close_requested') report({ code: 'closed', message: '음성 세션이 닫혔습니다 (' + (e.reason || '까닭 모름') + ')', fatal: true });
          return;
        }
        core.handle(e);
      });
      ch.addEventListener('close', function () { if (ch === dc) dropped('channel_closed', '음성 연결이 닫혔습니다'); });
      return conn.createOffer().then(function (offer) { return conn.setLocalDescription(offer); }).then(function () { return iceDone(conn, opt.iceTimeoutMs); }).then(function () {
        if (stale()) return { ok: false, code: 'stopped', error: '시작하다가 멈췄습니다' };
        var sdp = conn.localDescription && conn.localDescription.sdp;
        if (!sdp) throw new Error('연결 제안(SDP)을 만들지 못했습니다');
        return root.fetch(opt.baseUrl + opt.sessionUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sdp: sdp }) }).then(function (res) {
          return res.json().catch(function () { return {}; }).then(function (j) {
            if (stale()) return { ok: false, code: 'stopped', error: '시작하다가 멈췄습니다' };
            if (!res.ok || !j.sdp) return failed(j.code || 'session', j.error || '음성 세션을 열지 못했습니다', { upstream: j.upstream || null, status: res.status });
            return conn.setRemoteDescription({ type: 'answer', sdp: j.sdp }).then(function () {
              if (stale()) return { ok: false, code: 'stopped', error: '시작하다가 멈췄습니다' };
              // 소리가 나는지 본다(말하는 중을 가리려고)
              levelTimer = root.setInterval(function () {
                try {
                  var rcv = conn.getReceivers().filter(function (r) { return r.track && r.track.kind === 'audio'; })[0];
                  var src = rcv && rcv.getSynchronizationSources ? rcv.getSynchronizationSources()[0] : null;
                  if (src && typeof src.audioLevel === 'number') core.outputLevel(src.audioLevel);
                } catch (err) { /* 못 읽으면 받아쓴 글만으로 가린다 */ }
              }, 150);
              return new Promise(function (resolve) {
                if (core.isOpen()) { resolve({ ok: true, sessionId: core.sessionId }); return; }
                onStarted = resolve;
                startTimer = root.setTimeout(function () { startTimer = null; if (onStarted === resolve) { onStarted = null; resolve(failed('no_start', '세션이 시작되지 않았습니다. 다시 시작해 주세요')); } }, opt.startTimeoutMs);
              });
            });
          });
        });
      });
    }).catch(function (err) {
      if (stale()) return { ok: false, code: 'stopped', error: '시작하다가 멈췄습니다' };
      if (useMic && !micStream) { var m = micProblem(err); return failed(m.code, m.message); }
      return failed('connect', (err && err.message) || '음성에 붙지 못했습니다');
    });
  }

  function stop() {
    gen += 1;
    if (startTimer !== null) { root.clearTimeout(startTimer); startTimer = null; }
    if (onStarted) { var f = onStarted; onStarted = null; f({ ok: false, code: 'stopped', error: '시작하다가 멈췄습니다' }); }
    core.cancelAll();
    if (!pc) { core.closed('stopped'); return Promise.resolve(); }
    core.closing();
    // 닫겠다고 알리고 마지막 이벤트(session.closed)를 잠깐 기다린다. 쓴 시간이 거기에 실려 온다
    var waited = Promise.resolve();
    if (core.phase === 'closing' && dc && dc.readyState === 'open') {
      waited = new Promise(function (resolve) {
        var timer = root.setTimeout(function () { onClosed = null; resolve(); }, opt.closeWaitMs);
        onClosed = function () { root.clearTimeout(timer); resolve(); };
        if (!sendEvent({ type: 'session.close', event_id: 'pjh_close' })) { root.clearTimeout(timer); onClosed = null; resolve(); }
      });
    }
    return waited.then(function () { cleanup(); core.closed('stopped'); });
  }

  return {
    start: start,
    stop: stop,
    ask: function (text) { return core.ask(text); },
    // 마이크를 잠깐 끈다(세션은 그대로다). 인자가 없으면 뒤집는다
    mute: function (on) {
      muted = on === undefined ? !muted : !!on;
      if (micStream) micStream.getAudioTracks().forEach(function (t) { t.enabled = !muted; });
      return muted;
    },
    get muted() { return muted; },
    get state() { return core.state; },
    get label() { return LABEL[core.state]; },
    get sessionId() { return core.sessionId; },
    get chatId() { return core.chatId; },
    get usage() { return core.usage; },
    get connected() { return core.isOpen(); },
    transcript: function () { return core.transcript(); },
    audio: function () { return audioEl; },
  };
}

root.PJHLive = { create: create, createCore: createCore, buildQuestion: buildQuestion, LABEL: LABEL };
})(typeof globalThis !== 'undefined' ? globalThis : this);
