// 체인의 브라우저에 닿는 얇은 길. 브라우저는 서버 프로세스의 lib/browser.js가 쥐고 있다.
// 이 파일은 그 브라우저를 부르는 쪽(수집의 주소 받기, chain 도구 서버)이 쓴다. 이 컴퓨터 안의 소켓 파일로 닿는다(같은 사용자만 쓸 수 있다).
//  - 서버 프로세스에서는 lib/browser.js가 소켓의 자리를 알려 준다(useSock).
//  - chain 도구 서버(scripts/chain-mcp.mjs)에서는 대화의 코드가 준 환경 변수 PJH_CHAIN_SOCK으로 받는다.
//  - 둘 다 없으면 브라우저가 없는 것이다. 부르는 쪽은 지금까지의 길로 내려간다.
// 바깥 MCP 문(mcp-server.mjs)에는 소켓의 자리를 주지 않는다. 그쪽에서는 늘 "없다"다.
import http from 'node:http';

let sock = '';
export const useSock = (file) => { sock = String(file || ''); };
const sockPath = () => sock || process.env.PJH_CHAIN_SOCK || '';
export const browserReachable = () => !!sockPath();

// 소켓으로 한 번 부른다. { status, body }를 돌려준다. 닿지 못하면 status가 0이다
export function browserCall(pathname, body = {}, timeoutMs = 90_000) {
  const socketPath = sockPath();
  if (!socketPath) return Promise.resolve({ status: 0, body: { error: '브라우저가 없다' } });
  return new Promise((resolve) => {
    const data = Buffer.from(JSON.stringify(body), 'utf8');
    const req = http.request({ socketPath, path: pathname, method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': data.length }, timeout: timeoutMs }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (d) => { text += d; });
      res.on('end', () => { let j = {}; try { j = JSON.parse(text || '{}'); } catch { /* 읽지 못한 답 */ } resolve({ status: res.statusCode || 0, body: j }); });
    });
    req.on('timeout', () => { req.destroy(); resolve({ status: 0, body: { error: '브라우저가 시간 안에 답하지 않았다' } }); });
    req.on('error', () => resolve({ status: 0, body: { error: '브라우저에 닿지 못했다' } }));
    req.end(data);
  });
}

// 이 대화의 이번 차례에 웹이나 브라우저에서 글을 읽었는가. 서버에 닿지 못하면 null(모름)
export async function turnHasRead(chatId) {
  if (!chatId || !browserReachable()) return null;
  const { status, body } = await browserCall('/turn', { chatId }, 10_000);
  return status === 200 ? body?.any === true : null;
}
// 유튜브 영상 페이지를 체인의 브라우저로 열어 제목, 채널, 길이, 설명, 스크립트(자막)를 읽는다. 안 되면 null
export async function youtubeViaBrowser(url) {
  if (!browserReachable()) return null;
  const { status, body: r } = await browserCall('/youtube', { url }, 120_000);
  return status === 200 && r && r.ok === true ? r : null;
}
// PDF 주소를 브라우저로 받는다(방금 읽은 것이면 서버의 기억에서, 아니면 브라우저의 세션으로 새로). 되면 { name, buffer, pages }, 안 되면 null
export async function pdfViaBrowser(url, { fetch = true } = {}) {
  if (!browserReachable()) return null;
  const { status, body: r } = await browserCall('/pdf', { url, fetch }, 120_000);
  if (status !== 200 || !r || r.ok !== true || !r.data) return null;
  return { name: String(r.name || 'document.pdf'), buffer: Buffer.from(String(r.data), 'base64'), pages: Number(r.pages) || 0 };
}

const count = (n) => Number(n).toLocaleString('ko-KR');
const when = (iso) => {
  const d = new Date(iso);
  if (!iso || Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
};
const who = (p) => [p?.name, p?.by].filter(Boolean).filter((v, i, all) => all.indexOf(v) === i).join(' ').trim();
const LIMIT = 30_000;

// 수집의 주소 받기가 부른다. 스레드, 인스타그램, X의 글이고 체인의 브라우저가 그 사이트에 로그인돼 있으면, 브라우저로 열어 그려진 글을 읽어 온다.
// 되면 { title, body, got }(문서의 제목, 본문, 화면에 흘릴 한 줄)를, 안 되면 null을 돌려준다. null이면 부르는 쪽이 지금까지의 길(HTTP)로 간다.
export async function viaBrowser(url, { date = '', memo = '' } = {}) {
  let host = '';
  try { host = new URL(url).hostname.toLowerCase(); } catch { return null; }
  if (!/(^|\.)(threads\.com|threads\.net|instagram\.com|x\.com|twitter\.com)$/.test(host) || !browserReachable()) return null;
  const { status, body: r } = await browserCall('/grab', { url });
  if (status !== 200 || !r || r.ok !== true || !r.main || !String(r.main.text || '').trim()) return null;
  const main = String(r.main.text).trim();
  const thread = (Array.isArray(r.thread) ? r.thread : []).map((t) => String(t || '').trim()).filter(Boolean).slice(0, 30);
  const parents = (Array.isArray(r.parents) ? r.parents : []).filter((p) => p && String(p.text || '').trim()).slice(0, 5);
  const replies = (Array.isArray(r.replies) ? r.replies : []).filter((p) => p && String(p.text || '').trim()).slice(0, 8);
  const by = who(r.main);
  const at = when(r.main.at) || String(r.main.atText || '').replace(/\s+/g, ' ').slice(0, 60);
  const first = main.split('\n').map((l) => l.trim()).filter(Boolean)[0] || '';
  const title = first.replace(/\s+/g, ' ').slice(0, 60) || `${r.siteName || '글'} ${by}`.trim();
  const state = r.loggedIn ? '로그인한 상태' : '로그인하지 않은 상태';
  const parts = [];
  if (parents.length) parts.push(`## 앞의 글 (이 글이 답한 글)\n\n${parents.map((p) => `- ${who(p) || '모름'}: ${String(p.text).trim().replace(/\n+/g, ' / ')}`).join('\n')}`);
  parts.push(`## 본문\n\n${main}`);
  if (thread.length) parts.push(`## 이어 쓴 글\n\n${thread.map((t, i) => `${i + 1}. ${t.replace(/\n+/g, '\n   ')}`).join('\n\n')}`);
  if (replies.length) parts.push(`## 보이는 댓글 (화면에 보인 것 ${replies.length}개. 전부가 아니다)\n\n${replies.map((p) => `- ${who(p) || '모름'}: ${String(p.text).trim().replace(/\n+/g, ' / ')}`).join('\n')}`);
  let text = parts.join('\n\n');
  const full = text.length;
  if (full > LIMIT) text = text.slice(0, LIMIT);
  const real = r.url && r.url !== url ? `- 원래 주소: <${r.url}>\n` : '';
  const head = `- 주소: <${url}>\n${real}${by ? `- 쓴 사람: ${by}\n` : ''}${at ? `- 쓴 때: ${at}\n` : ''}- 받은 날: ${date}\n`
    + `- 가져온 곳: 체인의 브라우저, ${state}. ${r.siteName || '그 사이트'}의 페이지를 브라우저로 열어 화면에 그려진 글을 읽었다.\n`
    + `- 가져온 본문: ${count(main.length)}자${thread.length ? `, 이어 쓴 글 ${thread.length}개` : ''}${replies.length ? `, 보이는 댓글 ${replies.length}개` : ''}.${full > LIMIT ? ` 전체 ${count(full)}자 가운데 앞의 ${count(LIMIT)}자만 넣었다.` : ''}\n`;
  return {
    title,
    media: r.media || null,
    stem: `${r.site || 'post'}-${String(r.main.by || '').replace(/^@/, '').replace(/[^\w.-]/g, '') || 'post'}`,
    body: `${head}${memo ? `\n## 같이 적은 말\n\n${memo}\n` : ''}\n${text}\n`,
    got: `브라우저(${state})로 본문 ${count(main.length)}자를 가져옴${thread.length ? ` · 이어 쓴 글 ${thread.length}개` : ''}${replies.length ? ` · 댓글 ${replies.length}개` : ''}${by ? ' · ' + by : ''}`,
  };
}
