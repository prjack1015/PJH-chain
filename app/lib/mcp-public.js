// 바깥(ChatGPT 등)에서 붙는 MCP 문. 본 서버와 다른 포트에서, 비밀 토큰이 든 주소 하나만 받는다.
//
//   왜 따로 두나: 본 서버(4310)는 화면과 쓰는 API가 다 있고 로그인이 없다. 터널을 본 서버에 이으면 전부가 인터넷에 열린다.
//   이 문은 MCP의 읽기 전용 도구 셋(ask_brain, read_doc, show_chain)만 내준다. 터널은 이 포트에만 잇는다.
//   터널의 설정이 틀려도 이 포트에는 화면도 다른 API도 없다.
//
//   지키는 것
//     - 127.0.0.1에서만 듣는다(터널 프로그램이 같은 컴퓨터에서 붙는다).
//     - 주소는 /mcp/<토큰> 하나다. 토큰이 틀리면 404다. 토큰은 32자 넘는 무작위 글자여야 한다.
//     - 부른 이름(Host)이 적어 둔 이름이 아니면 403이다.
//     - 한 시간에 받는 횟수에 상한이 있다(질의는 기본 40번, 전체는 600번).
//     - 내주지 않는 자리(개인 기록 방, 인프라 문서, 비밀값이 보이는 글, 회사 칸)는 mcp-server.mjs의 규칙 그대로다.
//
//   켜는 법 (둘 다 있어야 뜬다)
//     PJH_MCP_PUBLIC_PORT   듣는 포트. 없으면 이 문은 뜨지 않는다
//     PJH_MCP_PUBLIC_ENV    토큰과 이름이 든 파일. 기본 ~/.config/pjh-chain/pjhchain-mcp.env
//                           MCP_PUBLIC_TOKEN=<32자 넘는 무작위 글자>, MCP_PUBLIC_HOST=<바깥 이름. 쉼표로 여럿>
//   토큰은 로그와 응답에 찍지 않는다.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { mountMcpHttp } from './mcp-http.js';

const LOCAL = new Set(['127.0.0.1', 'localhost', '[::1]']);
const HOUR = 60 * 60_000;

function envFile() {
  const given = (process.env.PJH_MCP_PUBLIC_ENV || '').trim();
  if (!given) return path.join(os.homedir(), '.config', 'pjh-chain', 'pjhchain-mcp.env');
  return given.startsWith('~/') ? path.join(os.homedir(), given.slice(2)) : path.resolve(given);
}
async function readEnv() {
  const out = {};
  let raw = '';
  try { raw = await fs.readFile(envFile(), 'utf8'); } catch { return out; }
  for (const line of raw.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    const v = m[2].trim();
    const q = /^(["'])(.*)\1$/.exec(v);
    out[m[1]] = q ? q[2] : v.replace(/\s+#.*$/, '').trim();
  }
  return out;
}
const nameOf = (value) => (/^(\[[^\]]+\]|[^:]+)(?::\d+)?$/.exec(String(value || '').toLowerCase()) || [])[1] || '';
const same = (a, b) => { const x = Buffer.from(String(a)); const y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };

export async function startPublicMcp() {
  const port = Number(process.env.PJH_MCP_PUBLIC_PORT) || 0;
  if (!port) return null;
  const env = await readEnv();
  const token = String(env.MCP_PUBLIC_TOKEN || '');
  if (!/^[A-Za-z0-9_-]{32,128}$/.test(token)) {
    console.error('[바깥 MCP] 띄우지 않았습니다. 토큰 파일에 MCP_PUBLIC_TOKEN(32자 넘는 무작위 글자)이 없습니다.');
    return null;
  }
  const hosts = new Set([...LOCAL, ...String(env.MCP_PUBLIC_HOST || '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean)]);
  const askMax = Number(process.env.PJH_MCP_PUBLIC_ASK_PER_HOUR) || 40;
  const allMax = Number(process.env.PJH_MCP_PUBLIC_PER_HOUR) || 600;
  const seen = { all: [], ask: [] };
  const over = (list, max) => { const now = Date.now(); while (list.length && now - list[0] > HOUR) list.shift(); if (list.length >= max) return true; list.push(now); return false; };

  const pub = express();
  pub.disable('x-powered-by');
  pub.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    res.set('X-Content-Type-Options', 'nosniff');
    if (!hosts.has(nameOf(req.headers.host))) { res.status(403).json({ error: '이 이름으로는 열 수 없습니다' }); return; }
    // 주소는 /mcp/<토큰> 하나다. 토큰을 견줄 때 걸리는 시간으로 글자를 맞히지 못하게 한다
    const m = /^\/mcp\/([A-Za-z0-9_-]{1,160})\/?$/.exec(req.path);
    if (!m || !same(m[1], token)) { res.status(404).json({ error: '없는 주소입니다' }); return; }
    if (over(seen.all, allMax)) { res.set('Retry-After', '600'); res.status(429).json({ jsonrpc: '2.0', id: null, error: { code: -32000, message: '한 시간에 받는 횟수를 넘었다. 잠시 뒤에 다시 한다' } }); return; }
    next();
  });
  // 질의(ask_brain)는 부를 때마다 에이전트가 돈다. 횟수를 따로 센다
  pub.use(express.json({ limit: '1mb' }), (req, res, next) => {
    const b = req.body;
    if (req.method === 'POST' && b && b.method === 'tools/call' && b.params?.name === 'ask_brain' && over(seen.ask, askMax)) {
      res.set('Retry-After', '600');
      res.status(200).json({ jsonrpc: '2.0', id: b.id ?? null, error: { code: -32000, message: `질의는 한 시간에 ${askMax}번까지 받는다. 잠시 뒤에 다시 한다` } });
      return;
    }
    next();
  });
  const mounted = mountMcpHttp(pub, { route: '/mcp/' + token, maxChildren: 2 });
  pub.use((req, res) => { res.status(404).json({ error: '없는 주소입니다' }); });
  // eslint-disable-next-line no-unused-vars
  pub.use((err, req, res, next) => { res.status(err?.type === 'entity.too.large' ? 413 : 400).json({ jsonrpc: '2.0', id: null, error: { code: -32600, message: '요청을 읽지 못했다' } }); });

  await new Promise((resolve, reject) => { const s = pub.listen(port, '127.0.0.1', resolve); s.on('error', reject); });
  console.log(`[바깥 MCP] 127.0.0.1:${port}에서 듣습니다. 받는 이름: ${[...hosts].filter((h) => !LOCAL.has(h)).join(', ') || '(이 컴퓨터의 이름만)'} · 질의 한 시간 ${askMax}번까지`);
  return { port, hosts: [...hosts], stats: mounted.stats };
}
