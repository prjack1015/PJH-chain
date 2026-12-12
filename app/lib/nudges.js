// 먼저 챙기기. 에이전트 없이 계산으로 내는 알림 목록이다.
//  - 승인을 기다리는 후보 수
//  - 일주일 넘게 인박스에 있는 문서
//  - 기계 점검에서 걸린 것
//  - 확인하지 않은 초안(draft) 쪽 수
// 조용히 한 곳(이 목록)에만 모은다. 설정(nudges)으로 끌 수 있다. 무엇을 하라고 시키지 않고 알리기만 한다.
import { INBOX, list, readText, topFolder } from './stores.js';
import * as brain from './brain.js';
import { split, titleOf } from './frontmatter.js';
import { getSettings } from './chat.js';
import { listCandidates } from './queue.js';
import { current } from './agent.js';

const DAY = 24 * 60 * 60 * 1000;
export const STALE_DAYS = 7;

// 기계 점검은 파이썬을 돌리는 일이라 잠깐 기억한다. 앱이 브레인에 쓰면 바로 다시 돌린다
let checked = { at: 0, version: -1, value: null };
async function lastCheck() {
  // 에이전트가 브레인에 쓰는 동안에는 점검을 돌리지 않는다. 쓰다 만 모습이 문제로 잡히기 때문이다. 앞에 본 값을 주고, 없으면 건너뛴다
  if (['promote', 'fix', 'chatWrite'].includes(current().running?.kind)) return checked.value;
  if (checked.value && checked.version === brain.changes() && Date.now() - checked.at < 5 * 60_000) return checked.value;
  const value = await brain.check();
  checked = { at: Date.now(), version: brain.changes(), value };
  return value;
}

// 받은 날: 머리말의 date, 없으면 파일을 고친 때
function receivedAt(fm, mtime) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(fm.date || ''));
  return m ? Date.parse(`${m[1]}-${m[2]}-${m[3]}T00:00:00+09:00`) : mtime;
}

export async function nudges() {
  const st = await getSettings();
  const at = Date.now();
  if (!st.nudges) return { enabled: false, at, items: [], total: 0, note: '먼저 챙기기가 꺼져 있다(설정 nudges)' };
  const items = [];

  // 1. 승인을 기다리는 후보
  const { items: waiting } = await listCandidates({ status: 'candidate', limit: 500 });
  if (waiting.length) {
    const oldest = Math.min(...waiting.map((c) => c.createdAt));
    const mine = waiting.filter((c) => c.kind === 'mine').length;
    const asked = waiting.filter((c) => c.source === 'chat').length;
    const stuck = waiting.filter((c) => c.blocked).length;
    items.push({
      id: 'pending', level: 'todo', title: '승인을 기다리는 후보', count: waiting.length,
      text: `승인을 기다리는 후보가 ${waiting.length}건 있다${mine ? ` (본인의 결정·판단 ${mine}건)` : ''}${asked ? ` (대화의 승인 요청 ${asked}건)` : ''}${stuck ? ` (올릴 수 없어 표시만 한 것 ${stuck}건. 글을 고치거나 폐기한다)` : ''}. 가장 오래된 것은 ${Math.max(0, Math.floor((at - oldest) / DAY))}일 전에 올라왔다`,
      items: waiting.slice(0, 10).map((c) => ({ candidateId: c.id, path: c.doc?.path || '', title: c.summary || c.doc?.title || '', kind: c.kind, blocked: !!c.blocked, at: c.createdAt })),
      api: '/api/candidates?status=candidate',
    });
  }

  // 2. 일주일 넘게 인박스에 있는 문서
  const inboxPath = await topFolder('PJHmd', INBOX);
  const stale = [];
  if (inboxPath) {
    for (const e of (await list(inboxPath)).entries) {
      if (e.dir || e.ext !== 'md') continue;
      try {
        const { text } = await readText(e.path);
        const days = Math.floor((at - receivedAt(split(text).data, e.mtime)) / DAY);
        if (days > STALE_DAYS) stale.push({ path: e.path, title: titleOf(text, e.name.replace(/\.md$/, '')), days });
      } catch { /* 못 읽은 문서 */ }
    }
  }
  if (stale.length) {
    stale.sort((a, b) => b.days - a.days);
    items.push({
      id: 'staleInbox', level: 'warn', title: '인박스에 오래 있는 문서', count: stale.length,
      text: `PJH md 인박스에 ${STALE_DAYS}일 넘게 있는 문서가 ${stale.length}건 있다. 가장 오래된 것은 ${stale[0].days}일 됐다`,
      items: stale.slice(0, 10), api: '/api/inbox',
    });
  }

  // 3. 기계 점검에서 걸린 것
  const chk = await lastCheck();
  if (chk && !chk.ok) {
    items.push({
      id: 'check', level: 'warn', title: '기계 점검에서 걸린 것', count: chk.problems.length,
      text: chk.ran ? `브레인의 기계 점검에서 ${chk.problems.length}건이 걸렸다` : '기계 점검이 돌지 않았다',
      items: chk.problems.slice(0, 10).map((p) => ({ path: '', title: p })), summary: chk.summary, api: '',
    });
  }

  // 4. 확인하지 않은 초안
  const drafts = (await brain.wikiInfo()).flatMap((t) => t.pages.filter((p) => p.status !== 'reviewed').map((p) => ({ path: p.path, title: p.title, topic: t.name, mtime: p.mtime })));
  if (drafts.length) {
    drafts.sort((a, b) => b.mtime - a.mtime);
    items.push({
      id: 'drafts', level: 'info', title: '확인하지 않은 초안', count: drafts.length,
      text: `본인이 확인하지 않은 위키 쪽(draft)이 ${drafts.length}쪽 있다. 확인한 쪽만 브리핑에 들어간다`,
      items: drafts.slice(0, 10), api: '/api/state',
    });
  }
  return { enabled: true, at, items, total: items.reduce((n, i) => n + i.count, 0), note: items.length ? '' : '챙길 것이 없다' };
}
