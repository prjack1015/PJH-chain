// 받는 코드. 에이전트가 아니다. 들어온 것을 파일과 글로 가른다.
//   파일 원본은 PJH file의 인박스로, 글은 PJH md의 인박스로.
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { INBOX, nfc, stateDir, topFolder, writeNew, extOf, Refused } from './stores.js';
import { build, split, setFields } from './frontmatter.js';
import { pdfViaBrowser, viaBrowser, youtubeViaBrowser } from './browser-client.js';
import { MEDIA_MS, socialMedia, youtubeDoc } from './media.js';

const logFile = () => path.join(stateDir(), 'intake.jsonl');
const URL_LIMIT = 30_000;
const PDF_LIMIT = 20_000;
const PDF_PAGES = 30;
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
// 화면에서 그려지는 페이지(스레드 등)는 브라우저의 이름표로 받으면 빈 틀만 온다. 브라우저가 아닌 이름표로 받으면
// 서버가 미리 보기용 요약 정보(og:title, og:description, og:url)를 채워 준다. 그때 쓰는 이름표다. 남의 이름을 대지 않는다
const PLAIN_UA = 'PJHchain/1.0 (personal link preview)';

export function today() {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}
export function clock() {
  return new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date());
}

// 줄이 http(s)://로 시작하면 주소다. 나머지 줄은 같이 적은 말이다
export function readInput(text) {
  const urls = [];
  const rest = [];
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const t = line.trim();
    if (/^https?:\/\/\S+$/i.test(t)) { if (!urls.includes(t)) urls.push(t); } else rest.push(line);
  }
  return { urls, memo: rest.join('\n').trim() };
}

// 파일 이름으로 쓸 수 없는 글자를 빼고 길이를 줄인다
export function safeTitle(s, max = 60) {
  let t = nfc(String(s ?? ''))
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/[\\/:*?"<>|#^[\]`]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[.\s]+|[.\s]+$/g, '');
  if ([...t].length > max) t = [...t].slice(0, max).join('').trim();
  return t || '제목 없음';
}

const human = (n) => (n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');
const count = (n) => Number(n).toLocaleString('ko-KR');

// ---------- 주소 ----------

function blockedHost(host) {
  const h = host.toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal')) return true;
  if (/^(127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(h)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(h)) return true;
  if (h === '::1' || h.startsWith('fe80:') || h.startsWith('fc') || h.startsWith('fd')) return true;
  return false;
}

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', middot: '·', hellip: '…', ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', copy: '©', reg: '®', trade: '™', bull: '•', laquo: '«', raquo: '»', times: '×', rarr: '→', larr: '←' };
function decode(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (m, e) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      try { return code > 0 && code < 0x110000 ? String.fromCodePoint(code) : ''; } catch { return ''; }
    }
    return ENT[e.toLowerCase()] ?? m;
  });
}
const strip = (html) => decode(html.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();

function metaOf(html, key) {
  const re = new RegExp(`<meta[^>]+(?:property|name)=["']${key}["'][^>]*>`, 'i');
  const tag = re.exec(html)?.[0];
  if (!tag) return '';
  const c = /content=("([^"]*)"|'([^']*)')/i.exec(tag);
  return c ? decode(c[2] ?? c[3] ?? '').trim() : '';
}

// 페이지에서 제목과 본문 글자를 뽑는다
export function extract(html) {
  const title = metaOf(html, 'og:title') || strip(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? '') || strip(/<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(html)?.[1] ?? '');
  let h = html.replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|template|iframe|head|select|button|form)\b[\s\S]*?<\/\1\s*>/gi, ' ');
  const pick = (tag) => {
    const all = [...h.matchAll(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}\\s*>`, 'gi'))].map((m) => m[1]);
    return all.sort((a, b) => b.length - a.length)[0] || '';
  };
  let region = pick('article');
  if (strip(region).length < 400) region = pick('main');
  if (strip(region).length < 400) region = /<body\b[^>]*>([\s\S]*)<\/body\s*>/i.exec(h)?.[1] ?? h;
  region = region.replace(/<(nav|footer|aside|header)\b[\s\S]*?<\/\1\s*>/gi, ' ');
  const text = decode(region
    .replace(/<h([1-6])\b[^>]*>/gi, (m, n) => `\n\n${'#'.repeat(Math.min(4, Math.max(2, Number(n))))} `)
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|section|article|li|ul|ol|h[1-6]|tr|table|blockquote|pre|figure|figcaption|dd|dt)\s*>/gi, '\n\n')
    .replace(/<[^>]*>/g, ' '))
    .replace(/[ \t ]+/g, ' ')
    .split('\n').map((l) => l.trim()).join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/^(#{2,4}|-)\s*$/gm, '')
    .replace(/^\[\s*(편집|edit)\s*\]$/gim, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  const og = {
    title: metaOf(html, 'og:title') || metaOf(html, 'twitter:title'),
    description: (metaOf(html, 'og:description') || metaOf(html, 'twitter:description') || metaOf(html, 'description')).replace(/\r/g, '').trim(),
    url: metaOf(html, 'og:url'),
    site: metaOf(html, 'og:site_name'),
  };
  return { title: title.replace(/\s+/g, ' ').trim(), text, og };
}

async function readCapped(res, cap) {
  const reader = res.body?.getReader?.();
  if (!reader) return new Uint8Array(await res.arrayBuffer()).slice(0, cap);
  const chunks = [];
  let size = 0;
  while (size < cap) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.length;
  }
  try { await reader.cancel(); } catch { /* 이미 끝남 */ }
  return Buffer.concat(chunks).subarray(0, cap);
}

function charsetOf(res, bytes) {
  const fromHeader = /charset=([^;\s]+)/i.exec(res.headers.get('content-type') || '')?.[1];
  const head = Buffer.from(bytes.subarray(0, 4096)).toString('latin1');
  const fromMeta = /<meta[^>]+charset=["']?\s*([a-z0-9_-]+)/i.exec(head)?.[1];
  return (fromHeader || fromMeta || 'utf-8').replace(/["']/g, '').toLowerCase();
}

async function fetchPage(url, ua = UA) {
  const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(15_000), headers: { 'user-agent': ua, accept: 'text/html,application/xhtml+xml;q=0.9,text/plain;q=0.8,*/*;q=0.5', 'accept-language': 'ko,en;q=0.8' } });
  if (!res.ok) throw new Error(`서버가 ${res.status}로 답함`);
  const type = (res.headers.get('content-type') || '').toLowerCase();
  if (type && !/text\/html|xhtml|text\/plain/.test(type)) throw new Error(`글이 아닌 것(${type.split(';')[0]})`);
  const bytes = await readCapped(res, 3_000_000);
  let html;
  try { html = new TextDecoder(charsetOf(res, bytes)).decode(bytes); } catch { html = new TextDecoder('utf-8').decode(bytes); }
  if (/text\/plain/.test(type)) return { title: '', text: html.trim(), og: { title: '', description: '', url: '', site: '' } };
  return extract(html);
}

const isYoutube = (host) => /(^|\.)youtube\.com$|(^|\.)youtu\.be$|(^|\.)youtube-nocookie\.com$/.test(host);

async function fetchYoutube(url) {
  const res = await fetch('https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent(url), { signal: AbortSignal.timeout(12_000), headers: { 'user-agent': UA } });
  if (!res.ok) throw new Error(`유튜브가 ${res.status}로 답함`);
  const j = await res.json();
  return { title: String(j.title || '').trim(), channel: String(j.author_name || '').trim() };
}

function why(err) {
  const m = String(err?.cause?.code || err?.name || '');
  if (m === 'TimeoutError' || m === 'AbortError') return '15초 안에 답이 오지 않음';
  if (/ENOTFOUND|EAI_AGAIN/.test(m)) return '주소를 찾지 못함';
  if (/ECONNREFUSED|ECONNRESET|UND_ERR/.test(m)) return '연결하지 못함';
  return String(err?.message || '알 수 없는 까닭').replace(/\s+/g, ' ').slice(0, 120);
}

const memoBlock = (memo) => (memo ? `\n## 같이 적은 말\n\n${memo}\n` : '');

// 주소가 PDF면 받는다(저장은 본인이 시켰을 때다: 주소를 넣었거나 대화에서 collect_url로).
// 체인의 브라우저가 방금 읽은 PDF(서버의 기억) → 주소가 .pdf면 HTTP로 → 안 되면 체인의 브라우저(로그인해 둔 세션)로. 아니면 null
const PDF_URL_MAX = 25 * 1024 * 1024;
async function pdfOf(url, known = false) {
  const kept = await pdfViaBrowser(url, { fetch: false }).catch(() => null);
  if (kept) return { ...kept, via: '체인의 브라우저가 읽은 것' };
  let path0 = '';
  try { path0 = new URL(url).pathname; } catch { return null; }
  if (!known && !/\.pdf$/i.test(path0)) return null;
  const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(30_000), headers: { 'user-agent': UA, accept: 'application/pdf,*/*;q=0.5' } }).catch(() => null);
  if (res && res.ok && /pdf/i.test(res.headers.get('content-type') || '')) {
    const buffer = Buffer.from(await readCapped(res, PDF_URL_MAX + 1));
    if (buffer.length > PDF_URL_MAX) throw new Error('PDF가 25MB를 넘음');
    let name = '';
    try { name = decodeURIComponent(path0.split('/').pop() || ''); } catch { name = path0.split('/').pop() || ''; }
    name = name.replace(/["/\\\0]/g, ' ').trim().replace(/\.pdf$/i, '').slice(0, 80) || 'document';
    name = `${name}.pdf`;
    return { name, buffer, via: '' };
  }
  try { await res?.body?.cancel(); } catch { /* 이미 끝남 */ }
  // 로그인해야 받는 곳일 수 있다
  const fresh = await pdfViaBrowser(url, { fetch: true }).catch(() => null);
  return fresh ? { ...fresh, via: '체인의 브라우저(세션)로 받음' } : null;
}

async function takeUrl(url, memo, emit, key) {
  const date = today();
  let u;
  try { u = new URL(url); } catch { u = null; }
  const fallbackTitle = u ? safeTitle((u.hostname + u.pathname).replace(/\/+$/, '').replace(/\//g, ' ')) : '주소';
  let title = fallbackTitle;
  let status = '받음';
  let body = '';
  let got = '';
  let failed = '';
  let seen = null;
  let pdf = null;
  let media = null;          // 사진·동영상·자막을 읽은 것(화면에 준다)
  let digest = '';           // 대화의 collect_url이 답에 쓸 짧은 내용(유튜브 요약, 사진 속 글자 등)
  emit({ type: 'step', key: key + ':get', tag: '가져오기', text: '페이지를 가져오는 중', state: 'now', path: '', right: u ? u.hostname : '' });
  try {
    if (!u || !/^https?:$/.test(u.protocol)) throw new Error('http나 https 주소가 아님');
    if (blockedHost(u.hostname)) throw new Error('이 컴퓨터나 집 안 네트워크의 주소는 가져오지 않음');
    if (isYoutube(u.hostname)) {
      // 체인의 브라우저로 영상 페이지를 열어 스크립트(자막)를 읽고 요약한다. 안 되면 지금처럼 제목과 채널만 둔다(페이지의 꼬리말 글은 넣지 않는다)
      emit({ type: 'step', key: key + ':yt', tag: '자막', text: '유튜브 자막을 읽는 중', state: 'now' });
      const yt = await youtubeViaBrowser(url).catch(() => null);
      if (yt?.title) {
        const doc = await youtubeDoc(yt, { deadline: Date.now() + MEDIA_MS }).catch(() => ({ summary: '', model: '', error: '요약하지 못함', full: '' }));
        const n = yt.captions?.lines?.length || 0;
        title = yt.title;
        const mm = (sec) => `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, '0')}`;
        body = `- 주소: <${url}>\n- 채널: ${yt.channel || '모름'}\n${yt.seconds ? `- 길이: ${mm(yt.seconds)}\n` : ''}- 받은 날: ${date}\n`
          + `- 가져온 곳: 체인의 브라우저로 영상 페이지를 열어 스크립트를 읽었다. ${n ? `자막 ${n}줄${yt.captions.lang ? `(${yt.captions.lang})` : ''}.` : `자막 없음: ${yt.why || '스크립트를 받지 못했다'}.`}${doc.model ? ` 요약 모델 ${doc.model}.` : doc.error ? ` 요약하지 못함: ${doc.error}.` : ''}\n${memoBlock(memo)}`
          + (doc.summary ? `\n## 요약\n\n${doc.summary}\n` : '')
          + (yt.description ? `\n## 올린 사람이 쓴 설명\n\n${String(yt.description).slice(0, 3000)}\n` : '')
          + (doc.full ? `\n## 자막 전문\n\n<details>\n<summary>자막 ${n}줄 펼치기</summary>\n\n${doc.full.slice(0, URL_LIMIT)}\n\n</details>\n` : '');
        got = `${n ? `자막 ${n}줄을 읽음${doc.summary ? ' · 요약함' : ''}` : '자막 없음 · 제목과 설명만'} · ${yt.channel || '채널 모름'}`;
        media = { images: [], videos: [], transcript: '', captions: { lang: yt.captions?.lang || '', lines: n, summary: !!doc.summary, model: doc.model || '', why: n ? '' : yt.why || '' } };
        digest = doc.summary || (yt.description ? String(yt.description).slice(0, 1500) : '');
        emit({ type: 'step', key: key + ':yt', tag: '자막', text: n ? `자막 ${n}줄${doc.summary ? '을 읽고 요약함' : '을 읽음'}` : `자막 없음(${yt.why || '스크립트 없음'})`, state: n ? 'ok' : 'fail' });
      } else {
        emit({ type: 'step', key: key + ':yt', tag: '자막', text: '브라우저로 읽지 못해 제목과 채널만 가져옴', state: 'fail' });
        const y = await fetchYoutube(url);
        if (!y.title) throw new Error('영상 정보를 받지 못함');
        title = y.title;
        body = `- 주소: <${url}>\n- 채널: ${y.channel || '모름'}\n- 받은 날: ${date}\n\n유튜브 영상이다. 제목과 채널만 가져왔다. 자막과 영상의 내용은 가져오지 않았다.\n${memoBlock(memo)}`;
        got = `제목과 채널을 가져옴 · ${y.channel || '채널 모름'}`;
      }
    } else if ((seen = await viaBrowser(url, { date, memo }).catch(() => null))) {
      // 스레드, 인스타그램, X의 글이고 체인의 브라우저가 그 사이트에 로그인돼 있으면, 브라우저로 열어 화면에 그려진 글을 읽어 온다(lib/browser-client.js).
      // 본문, 이어 쓴 글, 보이는 댓글, 쓴 사람, 쓴 때가 든다. 안 되면(로그인해 두지 않음, 브라우저 없음, 글을 못 찾음) 아래의 지금까지의 길로 간다
      title = seen.title;
      body = seen.body;
      got = seen.got;
      // 사진과 동영상: 받아서 PJH file 인박스에 두고, 글자를 옮겨 적고 설명하고 받아 적는다. 안 되거나 시간을 넘기면 글만 남는다
      if (seen.media && ((seen.media.images || []).length || (seen.media.videos || []).length)) {
        try {
          const m = await socialMedia(seen.media, { stem: seen.stem || 'post', emit, key: key + ':m', deadline: Date.now() + MEDIA_MS });
          if (m.md) {
            body += `\n${m.md}\n`;
            if (m.got) got += ` · ${m.got}`;
            media = m.media;
            digest = [...(m.media?.images || []).map((im) => `사진 ${im.n}: ${im.desc}${im.text ? ` / 글자: ${im.text.replace(/\s+/g, ' ').slice(0, 300)}` : ''}`), ...(m.media?.videos || []).map((v) => `동영상 ${v.n}: ${v.scenes.map((x) => x.text).join(' / ').slice(0, 400)}${v.transcript ? ` / 받아쓴 말: ${v.transcript.slice(0, 600)}` : ''}`)].join('\n');
          }
        } catch { /* 사진과 동영상은 건너뛴다 */ }
      }
    } else if ((pdf = await pdfOf(url).catch(() => null))) {
      // PDF: 파일로 PJH file의 인박스에 두고, 글자를 뽑아 PJH md에 글로 둔다(파일을 붙여 넣은 것과 같다)
      emit({ type: 'step', key: key + ':get', tag: '가져오기', text: `PDF를 받음 · ${human(pdf.buffer.length)}${pdf.via ? ` · ${pdf.via}` : ''}`, state: 'ok', right: u.hostname });
      return await takeFile({ name: pdf.name, buffer: pdf.buffer, size: pdf.buffer.length }, memo, emit, key, url);
    } else {
      let page;
      try { page = await fetchPage(url); } catch (err) {
        // 주소가 .pdf로 끝나지 않는 PDF
        if (/application\/(x-)?pdf/.test(String(err?.message || '')) && (pdf = await pdfOf(url, true).catch(() => null))) {
          emit({ type: 'step', key: key + ':get', tag: '가져오기', text: `PDF를 받음 · ${human(pdf.buffer.length)}${pdf.via ? ` · ${pdf.via}` : ''}`, state: 'ok', right: u.hostname });
          return await takeFile({ name: pdf.name, buffer: pdf.buffer, size: pdf.buffer.length }, memo, emit, key, url);
        }
        throw err;
      }
      const full = page.text.length;
      if (full >= 40) {
        if (page.title) title = page.title;
        const text = full > URL_LIMIT ? page.text.slice(0, URL_LIMIT) : page.text;
        const cut = full > URL_LIMIT ? ` 전체 ${count(full)}자 가운데 앞의 ${count(URL_LIMIT)}자만 넣었다.` : '';
        body = `- 주소: <${url}>\n- 받은 날: ${date}\n- 가져온 본문: ${count(text.length)}자.${cut}\n${memoBlock(memo)}\n## 본문\n\n${text}\n`;
        got = `제목과 본문 ${count(text.length)}자를 가져옴${full > URL_LIMIT ? ' (3만 자에서 자름)' : ''}`;
      } else {
        // 화면에서 그려지는 페이지다(스레드, 인스타그램 등). 미리 보기용 요약 정보에 글이 있으면 그것을 본문으로 쓴다
        const plain = await fetchPage(url, PLAIN_UA).catch(() => null);
        const og = [plain, page].filter(Boolean).map((x) => x.og).sort((x, y) => y.description.length - x.description.length)[0];
        if (!og || og.description.length < 20) throw new Error('본문 글자가 거의 없음(화면에서 그려지는 페이지일 수 있음)');
        const sns = / on (Threads|Instagram|X)$/i.test(og.title) || /^(Threads|Instagram|X)의 /i.test(og.title) || /\(@[\w.]+\)/.test(og.title);
        // 제목이 "이름 (@계정) on Threads"나 "Threads의 이름(@계정)님" 꼴로 온다. 이름과 계정만 남긴다
        const who = og.title.replace(/ on (Threads|Instagram|X)$/i, '').replace(/^(Threads|Instagram|X)의\s*(.+?)님$/i, '$2').replace(/\s+/g, ' ').trim();
        const first = og.description.split('\n').map((l) => l.trim()).filter(Boolean)[0] || '';
        title = (sns ? first : og.title || first).replace(/\s+/g, ' ').slice(0, 60) || title;
        const text = og.description.slice(0, URL_LIMIT);
        const real = og.url && og.url !== url ? `- 원래 주소: <${og.url}>\n` : '';
        const by = sns && who ? `- 쓴 사람: ${who}\n` : '';
        body = `- 주소: <${url}>\n${real}${by}- 받은 날: ${date}\n- 가져온 본문: ${count(text.length)}자. 화면에서 그려지는 페이지라서 미리 보기용 요약 정보에서 가져왔다. 긴 글은 앞부분만일 수 있고, 댓글과 이어 쓴 글은 들어 있지 않다.\n${memoBlock(memo)}\n## 본문\n\n${text}\n`;
        got = `미리 보기 정보에서 본문 ${count(text.length)}자를 가져옴${by ? ' · ' + who : ''}`;
      }
    }
    emit({ type: 'step', key: key + ':get', tag: '가져오기', text: got, state: 'ok', right: u.hostname });
  } catch (err) {
    failed = why(err);
    status = '본문 없음';
    body = `- 주소: <${url}>\n- 받은 날: ${date}\n\n본문을 가져오지 못함: ${failed}. 이 글에는 주소만 있다.\n${memoBlock(memo)}`;
    emit({ type: 'step', key: key + ':get', tag: '가져오기', text: `본문을 가져오지 못함: ${failed}`, state: 'fail', right: u ? u.hostname : '' });
  }
  const text = build({ source: url, date, kind: '주소', status }) + `\n# ${title.replace(/\s+/g, ' ')}\n\n` + body;
  const note = await putNote(`${date}-${safeTitle(title)}.md`, text);
  emit({ type: 'step', key: key + ':note', tag: '글', text: failed ? '주소만 든 글을 PJH md에 둠' : '글로 옮겨 PJH md에 둠', state: 'ok', path: note.logical });
  return { kind: '주소', title, note: note.logical, file: '', source: url, status, failed, ...(media ? { media } : {}), ...(digest ? { digest: digest.slice(0, 4000) } : {}) };
}

// ---------- 글 ----------

async function takeMemo(memo, emit, key) {
  const date = today();
  const first = memo.split(/\r?\n/).find((l) => l.trim()) || '메모';
  const title = safeTitle(first.replace(/^[#>*\-\s]+/, ''), 40);
  const text = build({ source: 'PJH chain 화면에서 직접 씀', date, kind: '글', status: '받음' }) + '\n' + memo + '\n';
  const note = await putNote(`${date}-${title}.md`, text);
  emit({ type: 'step', key: key + ':note', tag: '글', text: '쓴 그대로 PJH md에 둠', state: 'ok', path: note.logical, right: `${count(memo.length)}자` });
  return { kind: '글', title, note: note.logical, file: '', source: '직접 씀', status: '받음', failed: '' };
}

// ---------- 파일 ----------

const PDFTOTEXT = ['/opt/homebrew/bin/pdftotext', '/usr/local/bin/pdftotext', '/usr/bin/pdftotext'].find((p) => existsSync(p)) || 'pdftotext';
function pdfText(abs) {
  return new Promise((resolve) => {
    execFile(PDFTOTEXT, ['-q', '-enc', 'UTF-8', '-l', String(PDF_PAGES), abs, '-'], { timeout: 40_000, maxBuffer: 24 * 1024 * 1024 }, (err, stdout) => {
      if (err && !stdout) { resolve({ text: '', error: err.code === 'ENOENT' ? 'pdftotext가 없음' : '글자를 뽑지 못함' }); return; }
      resolve({ text: String(stdout).replace(/\f/g, '\n\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim(), error: '' });
    });
  });
}
const fence = (text) => { let f = '```'; while (text.includes(f)) f += '`'; return f; };

async function takeFile(file, memo, emit, key, origin = '') {
  const date = today();
  const name = nfc(file.name).replace(/[/\\\0]/g, ' ').trim() || '이름 없는 파일';
  const ext = extOf(name);
  const stem = ext ? name.slice(0, -(ext.length + 1)) : name;

  // 마크다운은 그 자체가 글이다. PJH md로만 간다
  if (ext === 'md' || ext === 'markdown') {
    const raw = file.buffer.toString('utf8');
    // 이미 머리말이 있으면 있는 칸은 그대로 두고 없는 칸만 더한다
    const mine = { source: `붙인 파일 ${name}`, date, kind: '글', status: '받음' };
    const had = split(raw);
    const missing = Object.fromEntries(Object.entries(mine).filter(([k]) => !(k in had.data)));
    const text = had.has ? setFields(raw, missing) : build(mine) + '\n' + raw;
    const note = await putNote(`${date}-${safeTitle(stem)}.md`, text);
    emit({ type: 'step', key: key + ':note', tag: '글', text: '마크다운은 그 자체가 글이라 PJH md로만 감', state: 'ok', path: note.logical, right: human(file.size) });
    return { kind: '글', title: stem, note: note.logical, file: '', source: `붙인 파일 ${name}`, status: '받음', failed: '' };
  }

  const fileInbox = await topFolder('PJHfile', INBOX);
  if (!fileInbox) throw new Refused(500, 'PJH file에 인박스가 없습니다');
  const kept = await writeNew(fileInbox, name, file.buffer);
  emit({ type: 'step', key: key + ':file', tag: '원본', text: '원본을 PJH file에 둠', state: 'ok', path: kept.logical, right: human(file.size) });

  let extra = '';
  if (ext === 'pdf') {
    emit({ type: 'step', key: key + ':text', tag: '글자', text: '파일에서 글을 읽어 내는 중', state: 'now' });
    const got = await pdfText(kept.abs);
    if (got.text) {
      const cut = got.text.length > PDF_LIMIT;
      const text = cut ? got.text.slice(0, PDF_LIMIT) : got.text;
      const f = fence(text);
      extra = `\n## 뽑은 글자 (앞부분)\n\nPDF의 앞 ${PDF_PAGES}쪽까지에서 뽑은 글자다. ${cut ? `전체 ${count(got.text.length)}자 가운데 앞의 ${count(PDF_LIMIT)}자만 넣었다. ` : ''}정확한 내용은 원본 파일을 본다.\n\n${f}text\n${text}\n${f}\n`;
      emit({ type: 'step', key: key + ':text', tag: '글자', text: `글자 ${count(text.length)}자를 뽑음${cut ? ' (2만 자에서 자름)' : ''}`, state: 'ok' });
    } else {
      extra = `\n글자를 뽑지 못함: ${got.error || '글자가 없는 PDF(스캔본)로 보인다'}. 이 글에는 파일의 자리만 있다.\n`;
      emit({ type: 'step', key: key + ':text', tag: '글자', text: `글자를 뽑지 못함${got.error ? '' : ' (스캔본으로 보임)'}`, state: 'fail' });
    }
  } else if (['txt', 'csv', 'tsv', 'json', 'log', 'yaml', 'yml'].includes(ext) && file.size <= 2_000_000) {
    const raw = file.buffer.toString('utf8');
    const cut = raw.length > PDF_LIMIT;
    const text = cut ? raw.slice(0, PDF_LIMIT) : raw;
    const f = fence(text);
    extra = `\n## 파일의 글자 (앞부분)\n\n${cut ? `전체 ${count(raw.length)}자 가운데 앞의 ${count(PDF_LIMIT)}자만 넣었다.\n\n` : ''}${f}text\n${text}\n${f}\n`;
    emit({ type: 'step', key: key + ':text', tag: '글자', text: `글자 ${count(text.length)}자를 옮김`, state: 'ok' });
  }

  const kindLabel = /^(png|jpe?g|gif|webp|heic|bmp|svg)$/.test(ext) ? '이미지' : ext ? ext.toUpperCase() : '파일';
  const text = build({ source: kept.logical, date, kind: '파일', status: '받음' })
    + `\n# ${stem}\n\n- 원본 파일: \`${kept.logical}\` (${kindLabel} · ${human(file.size)})\n${origin ? `- 받은 주소: <${origin}>\n` : ''}- 받은 날: ${date}\n${memoBlock(memo)}${extra}`;
  const note = await putNote(`${date}-${safeTitle(stem)}.md`, text);
  emit({ type: 'step', key: key + ':note', tag: '글', text: '파일을 가리키는 글을 PJH md에 둠', state: 'ok', path: note.logical });
  return { kind: '파일', title: stem, note: note.logical, file: kept.logical, source: kept.logical, status: '받음', failed: '' };
}

async function putNote(name, text) {
  const inbox = await topFolder('PJHmd', INBOX);
  if (!inbox) throw new Refused(500, 'PJH md에 인박스가 없습니다');
  return writeNew(inbox, name, text);
}

// 들어온 것 한 묶음을 받는다
export async function intake({ text = '', files = [] }, emit = () => {}) {
  const { urls, memo } = readInput(text);
  const items = [];
  const parts = [];
  if (urls.length) parts.push(`주소 ${urls.length}`);
  if (files.length) parts.push(`파일 ${files.length}`);
  const memoIsNote = !urls.length && !files.length && memo;
  if (memoIsNote) parts.push('글 1');
  if (!parts.length) throw new Refused(400, '넣을 것이 없습니다');
  emit({ type: 'step', key: 'take', tag: '받기', text: `${urls.length + files.length + (memoIsNote ? 1 : 0)}건을 받음`, state: 'ok', right: parts.join(' · ') });

  const jobs = [
    ...urls.map((u, i) => ({ key: `u${i}`, run: (k) => takeUrl(u, memo, emit, k), label: u })),
    ...files.map((f, i) => ({ key: `f${i}`, run: (k) => takeFile(f, memo, emit, k), label: f.name })),
    ...(memoIsNote ? [{ key: 'm0', run: (k) => takeMemo(memo, emit, k), label: '글' }] : []),
  ];
  for (const job of jobs) {
    try {
      const item = await job.run(job.key);
      items.push(item);
      await remember(item);
    } catch (err) {
      const message = err instanceof Refused ? err.message : '넣지 못했습니다';
      emit({ type: 'step', key: job.key + ':err', tag: '실패', text: `${nfc(job.label).slice(0, 60)}: ${message}`, state: 'fail' });
      items.push({ kind: '실패', title: nfc(job.label), note: '', file: '', source: '', status: '실패', failed: message });
    }
  }
  return { items };
}

async function remember(item) {
  try {
    await fs.mkdir(stateDir(), { recursive: true });
    await fs.appendFile(logFile(), JSON.stringify({ at: Date.now(), ...item }) + '\n', 'utf8');
  } catch { /* 기록을 못 남겨도 넣기는 끝났다 */ }
}

export async function intakeLog(limit = 100) {
  let raw = '';
  try { raw = await fs.readFile(logFile(), 'utf8'); } catch { return []; }
  const out = [];
  for (const l of raw.split('\n')) { if (!l.trim()) continue; try { out.push(JSON.parse(l)); } catch { /* 깨진 줄 */ } }
  return out.reverse().slice(0, limit);
}
