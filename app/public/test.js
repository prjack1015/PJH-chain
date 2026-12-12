// 시험 페이지. API를 부르고 돌아온 것을 그대로 보여 준다. 꾸미지 않는다.
const $ = (id) => document.getElementById(id);
const show = (id, value, add) => {
  const el = $(id);
  const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  el.textContent = add ? el.textContent + text + '\n' : text;
  el.scrollTop = el.scrollHeight;
};
const q = (path) => encodeURIComponent(path);

async function json(url, opts) {
  const res = await fetch(url, opts);
  const text = await res.text();
  try { return { status: res.status, body: JSON.parse(text) }; } catch { return { status: res.status, body: text }; }
}
const send = (method, url, body) => json(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const post = (url, body) => send('POST', url, body);

// 한 줄에 JSON 하나씩 흘러오는 응답을 읽는다
async function stream(url, opts, onEvent) {
  const res = await fetch(url, opts);
  if (!res.body || !(res.headers.get('content-type') || '').includes('ndjson')) { onEvent({ type: 'http', status: res.status, body: await res.text() }); return; }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      if (line.trim()) { try { onEvent(JSON.parse(line)); } catch { onEvent({ type: '읽지 못한 줄', line }); } }
    }
  }
}
const jsonPost = (body) => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const big = (e) => (['done', 'item_done'].includes(e.type) ? JSON.stringify(e, null, 2) : JSON.stringify(e));

// 대화에 말을 보내고 흘러오는 것을 보여 준다
async function chatSend(body) {
  const id = $('chat-id').value.trim();
  if (!id) { alert('먼저 새 대화를 만든다'); return; }
  show('out-chat-answer', '');
  show('out-chat', '');
  await stream('/api/chats/' + q(id) + '/messages', jsonPost(body), (e) => {
    if (e.type === 'delta') { $('out-chat-answer').textContent += e.text; return; }
    if (e.type === 'turn') { $('out-chat-answer').textContent = ''; return; }       // 새 차례가 시작되면 앞의 글은 답이 아니었다
    if (e.type === 'done') {
      if (e.ok) $('out-chat-answer').textContent = e.answer;                         // 끝의 JSON 블록을 뗀 답
      $('chat-pending').textContent = e.request ? `${e.request.id} · ${e.request.summary}` : '없음';
      $('chat-pending').dataset.id = e.request ? e.request.id : '';
      if (e.runId) $('run-id').value = e.runId;
    }
    show('out-chat', big(e), true);
  });
}

const DO = {
  async state() { show('out-state', await json('/api/state')); },
  async auth() { show('out-state', await json('/api/agent/status?fresh=1')); },
  async settings() { show('out-state', await json('/api/settings')); },
  async setsettings() { show('out-state', await send('PUT', '/api/settings', { mode: $('set-mode').value, autoMaxDocs: Number($('set-max').value), autoOnIntake: $('set-intake').checked })); },

  async setsettings2() {
    show('out-state', await send('PUT', '/api/settings', { dreamAt: $('set-dreamat').value.trim(), policy: { knowledge: $('set-knowledge').value, place: $('set-place').value }, nudges: $('set-nudges').checked }));
  },

  async chatnew() { const r = await post('/api/chats', {}); if (r.body.id) $('chat-id').value = r.body.id; show('out-chat', r); },
  async chatlist() { show('out-chat', await json('/api/chats')); },
  async chatget() { show('out-chat', await json('/api/chats/' + q($('chat-id').value.trim()))); },
  async chatsend() { await chatSend({ text: $('chat-text').value, mode: $('chat-mode').value, model: $('chat-model').value, effort: $('chat-effort').value, ...($('chat-web').value ? { web: $('chat-web').value === 'true' } : {}) }); },
  async modellist() { show('out-chat', await json('/api/models')); },
  async chatapprove() {
    const id = $('chat-pending').dataset.id;
    if (!id) { alert('승인을 기다리는 계획이 없다'); return; }
    await chatSend({ text: '', mode: $('chat-mode').value, approve: id, model: $('chat-model').value, effort: $('chat-effort').value });
  },
  async cancel() { const r = await post('/api/agent/cancel', {}); alert(r.body.ok ? '멈추라고 했다' : '돌고 있는 에이전트가 없다'); },

  async intake() {
    const form = new FormData();
    form.append('text', $('in-text').value);
    const files = [...$('in-files').files];
    form.append('names', JSON.stringify(files.map((f) => f.name)));
    for (const f of files) form.append('files', f);
    show('out-intake', '');
    await stream('/api/intake', { method: 'POST', body: form }, (e) => show('out-intake', JSON.stringify(e), true));
  },
  async intakelog() { show('out-intake', await json('/api/intake/log')); },

  async inbox() { show('out-inbox', await json('/api/inbox')); },
  queuepromote() { $('chat-text').value = '이 문서를 승격해 줘: ' + $('pick-path').value.trim(); $('chat-text').scrollIntoView(); },
  async pickadd() { show('out-inbox', await post('/api/picks', { path: $('pick-path').value })); },
  async pickdel() { show('out-inbox', await post('/api/picks/remove', { path: $('pick-path').value })); },

  async tree() { show('out-view', await json('/api/tree?path=' + q($('view-path').value))); },
  async file() { show('out-view', await json('/api/file?path=' + q($('view-path').value))); },
  async meta() { show('out-view', await json('/api/meta?path=' + q($('view-path').value))); },
  raw() { window.open('/raw?path=' + q($('view-path').value), '_blank', 'noopener'); },

  async chain() { show('out-chain', await json('/api/chain?path=' + q($('chain-path').value))); },
  async uses() { show('out-chain', await json('/api/chain/uses?path=' + q($('chain-path').value))); },
  async lineage() { show('out-chain', await json('/api/lineage')); },

  async runs() { show('out-runs', await json('/api/runs')); },
  async run() { show('out-runs', await json('/api/runs/' + q($('run-id').value.trim()))); },
  async revert() {
    if (!confirm('이 실행이 고친 브레인 파일을 실행 전의 모습으로 되돌린다. 새로 생긴 파일은 지우지 않는다.')) return;
    show('out-runs', await post('/api/runs/' + q($('run-id').value.trim()) + '/revert', {}));
  },

  async triage() {
    const paths = $('tri-paths').value.split('\n').map((s) => s.trim()).filter(Boolean);
    show('out-old', '');
    await stream('/api/triage', jsonPost(paths.length ? { paths } : {}), (e) => show('out-old', big(e), true));
  },
  async fill() {
    const { body } = await json('/api/inbox');
    const cards = [...(body.inbox || []), ...(body.extra || [])].filter((c) => c.plan && c.plan.promote && !c.plan.blocked);
    const items = cards.map((c) => ({ path: c.path, plan: { md_dest: c.plan.md_dest, type: c.plan.type, platform: c.plan.platform, published: c.plan.published, raw_path: c.plan.raw_path, topic: c.plan.topic, topic_title: c.plan.topic_title, tags: c.plan.tags, keys: c.plan.keys, pages: c.plan.pages, why: '' } }));
    $('pro-body').value = JSON.stringify({ items }, null, 2);
    show('out-old', items.length ? `올릴 만하다고 추린 글 ${items.length}건의 계획을 채웠다. type이 비어 있으면 적어야 한다.` : '올릴 만하다고 추린 글이 없다. 먼저 후보 추리기를 한다.');
  },
  async promote() {
    let body;
    try { body = JSON.parse($('pro-body').value); } catch { show('out-old', 'JSON이 아니다'); return; }
    show('out-old', '');
    await stream('/api/promote', jsonPost(body), (e) => show('out-old', big(e), true));
  },
  async place() { show('out-old', await post('/api/place', { path: $('place-path').value, md_dest: $('place-dest').value })); },
  async ask() {
    show('out-old', '');
    await stream('/api/ask', jsonPost({ question: $('ask-q').value }), (e) => { if (e.type !== 'delta') show('out-old', big(e), true); });
  },

  // ---------- 2차 ----------
  async dreamrun() { show('out-dream', await post('/api/dream', {})); },
  async dreamwait() { show('out-dream', '정리가 끝날 때까지 기다리는 중…'); show('out-dream', await post('/api/dream', { wait: true })); },
  async dreamstatus() { show('out-dream', await json('/api/dream')); },

  async candlist() {
    const r = await json('/api/candidates' + ($('cand-status').value ? '?status=' + $('cand-status').value : ''));
    if (r.body.items && r.body.items[0] && !$('cand-id').value.trim()) $('cand-id').value = r.body.items[0].id;
    show('out-cand', r);
  },
  async candget() { show('out-cand', await json('/api/candidates/' + q($('cand-id').value.trim()))); },
  async candconfirm() { await confirmCandidate({}); },
  async candconfirmedit() {
    let plan;
    try { plan = JSON.parse($('cand-plan').value); } catch { alert('고칠 칸을 JSON으로 적는다'); return; }
    await confirmCandidate({ plan });
  },
  async canddiscard() {
    if (!confirm('이 후보를 폐기한다. 저장소의 파일은 바뀌지 않는다.')) return;
    show('out-cand', await post('/api/candidates/' + q($('cand-id').value.trim()) + '/discard', { why: '시험 페이지에서 폐기' }));
  },

  async activity() {
    const since = $('act-since').value.trim();
    const r = await json('/api/activity' + (since ? '?since=' + q(since) : ''));
    if (r.body.now) $('act-since').dataset.now = r.body.now;
    show('out-act', r.body.items ? r.body.items.map(line).join('\n') + `\n\n${r.body.items.length}줄 · 종류별 ${JSON.stringify(r.body.counts)} · now ${r.body.now}` : r);
  },
  async activitynew() { $('act-since').value = $('act-since').dataset.now || ''; await DO.activity(); },
  async nudges() { show('out-act', await json('/api/nudges')); },

  // ---------- 3차 ----------
  async cards() { show('out-cards', await json('/api/cards')); },
  async cardmodels() { show('out-cards', await json('/api/cards/models')); },
  async cardpath() { await makeCard({ path: $('card-path').value.trim() }); },
  async cardchat() {
    const id = $('chat-id').value.trim();
    if (!id) { alert('먼저 2번에서 대화를 만들고 물어본다'); return; }
    await makeCard({ chatId: id });
  },
  async modellist2() { show('out-models', await json('/api/models?fresh=1')); },

  async briefing() { const r = await json('/api/briefing'); show('out-brief', r.body.text !== undefined ? `${r.body.text}\n\n-----\n약 ${r.body.tokens}토큰 / 상한 ${r.body.limit}토큰 (${Math.round(r.body.ratio * 100)}%)\n${r.body.note}\n재료: ${r.body.sources.map((x) => x.path).join(', ')}` : r); },
  async briefingrebuild() { show('out-brief', await post('/api/briefing/rebuild', {})); },
  async mcplog() { show('out-brief', await json('/api/mcp/log')); },
};

// 활동 피드의 한 줄: 때, 누가, 무엇을, 결과, 문서, 이어지는 실행 기록
const line = (a) => `${new Date(a.at).toLocaleTimeString('ko-KR', { hour12: false })}  [${a.actorName}${a.who ? ' · ' + a.who : ''}] ${a.typeName}${a.resultName ? '(' + a.resultName + ')' : ''}: ${a.text}${a.detail ? ' — ' + a.detail : ''}${a.doc ? '\n          문서 ' + a.doc : ''}${a.runId ? '\n          실행 ' + a.runId : ''}${a.candidateId ? ' · 후보 ' + a.candidateId : ''}`;

// 지식 카드를 만든다. 돈이 드는 일이라 한 번 더 묻는다. 만든 이미지를 아래에 띄운다
async function makeCard(body) {
  if (!confirm('OpenAI 이미지 API를 부른다. 돈이 든다. 가장 작은 크기(1024x1024, low)로 한 장 만든다.')) return;
  show('out-cards', '만드는 중…');
  const r = await post('/api/cards', { ...body, size: '1024x1024', quality: 'low' });
  show('out-cards', r);
  const box = $('card-image');
  box.textContent = '';
  if (r.body.card && r.body.card.image) {
    const img = document.createElement('img');
    img.src = '/raw?path=' + q(r.body.card.image);
    img.alt = r.body.card.title;
    img.style.maxWidth = '420px';
    box.appendChild(img);
  }
}

// 후보를 확정한다. 쓰는 차례라 끝날 때까지 줄이 흘러온다
async function confirmCandidate(body) {
  const id = $('cand-id').value.trim();
  if (!id) { alert('후보 id를 적는다'); return; }
  const model = $('cand-model') ? $('cand-model').value.trim() : '';
  if (model) body = { ...body, model };
  show('out-cand', '');
  await stream('/api/candidates/' + q(id) + '/confirm', jsonPost(body), (e) => {
    if (e.type === 'done' && e.result && e.result.runId) $('run-id').value = e.result.runId;
    show('out-cand', big(e), true);
  });
}

document.addEventListener('click', async (ev) => {
  const btn = ev.target.closest('button[data-do]');
  if (!btn) return;
  btn.disabled = true;
  try { await DO[btn.dataset.do](); } catch (err) { alert('실패: ' + err.message); }
  btn.disabled = false;
});

json('/api/models').then((r) => {
  if (r.status !== 200) return;
  for (const m of r.body.models) { const o = document.createElement('option'); o.value = m.id; o.textContent = `${m.name} (${m.id})`; $('chat-model').appendChild(o); }
  $('chat-model').options[0].textContent = `기본값 (질의 ${r.body.defaults.query}, 승격 ${r.body.defaults.promote})`;
  // 추론 강도: effortLevels가 올 때만 고르게 한다. 안 오면 기본값만 보인다
  const eff = r.body.effort || {};
  $('chat-effort').options[0].textContent = `기본값 (질의 ${eff.query || '-'}, 승격 ${eff.promote || '-'})`;
  for (const e of r.body.effortLevels || []) { const o = document.createElement('option'); o.value = e; o.textContent = `${(r.body.effortNames || {})[e] || e} (${e})`; $('chat-effort').appendChild(o); }
  $('chat-effort').disabled = !(r.body.effortLevels || []).length;
});

json('/api/state').then((r) => {
  if (r.status !== 200) return;
  const s = r.body;
  $('where').textContent = `저장소 뿌리: ${s.pos.label}${s.pos.sandbox ? ' (모래상자)' : ' (실제 저장소다. 수집과 승격은 실제 파일을 만든다)'} · 에이전트 로그인: ${s.agent.loggedIn ? '됨' : '안 됨. ' + s.agent.hint} · 모드: ${s.settings.mode}`;
  $('set-mode').value = s.settings.mode;
  $('chat-mode').value = s.settings.mode;
  $('set-max').value = s.settings.autoMaxDocs;
  $('set-intake').checked = s.settings.autoOnIntake;
  $('set-dreamat').value = s.settings.dreamAt || '';
  $('set-knowledge').value = s.settings.policy.knowledge;
  $('set-place').value = s.settings.policy.place;
  $('set-nudges').checked = s.settings.nudges;
});
