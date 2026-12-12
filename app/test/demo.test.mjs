import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdtemp, cp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { APP_DIR, init, readText } from '../lib/stores.js';
import { chainOf, usesOf } from '../lib/chain.js';
import { graph } from '../lib/graph.js';
import { scan, MASK } from '../lib/secrets.js';
import { readKey } from '../lib/live.js';
import { codexStatus, authStatus, runAgent } from '../lib/agent.js';

const temp = await mkdtemp(path.join(tmpdir(), 'chain-demo-'));
test.after(() => rm(temp, { recursive: true, force: true }));
const root = path.join(temp, 'pos');
await cp(path.join(APP_DIR, '../sample'), root, {recursive: true});
process.env.PJH_POS = root;
delete process.env.PJH_ENABLE_AI;
await init();
const wiki = 'PJHbrain/10_knowledge/wiki/travel/airport.md';
const file = 'PJHfile/01. 개발/airport.txt';

test('문장 근거의 절 번호와 원본 경로를 보존한다', async () => {
  const {branches} = await chainOf(wiki);
  assert.equal(branches.length, 1);
  assert.deepEqual(branches[0].cited, ['§1', '§2']);
  assert.deepEqual(branches[0].steps.map(s => s.kind), ['raw', 'md', 'file']);
  assert.equal(branches[0].steps.at(-1).path, file);
  assert.equal(branches[0].end, 'file');
  assert.match((await readText(file)).text, /0\.7배/);
});
test('원본을 고르면 그 자료를 인용한 위키 쪽을 찾는다', async () => {
  assert.ok(JSON.stringify(await usesOf(file)).includes(wiki));
});
test('그래프는 근거 사슬의 세 관계를 구분한다', async () => {
  const {links} = await graph({fresh:true});
  for (const type of ['file','source','cites']) assert.ok(links.some(l=>l.type === type));
});
test('개인 문서와 회사 자료는 기본 그래프에 섞이지 않는다', async () => {
  for (const name of ['PJHbrain/30_private','PJHmd/02. 회사']) {
    await mkdir(path.join(root,name), {recursive:true});
    await writeFile(path.join(root,name,'omit.md'), '# omit');
  }
  const view = await graph({fresh:true});
  assert.ok(!JSON.stringify(view).includes('omit.md'));
});
test('자격 증명 모양의 가상 문자열을 가린다', () => {
  const token = ['sk','x'.repeat(28)].join('-');
  const result = scan('memo ' + token);
  assert.equal(result.text, 'memo ' + MASK);
  assert.equal(result.count,1);
});
test('기본 실행에서 대화 실행기와 유료 API를 호출하지 않는다', async () => {
  assert.equal((await codexStatus()).loggedIn,false);
  assert.equal((await authStatus()).loggedIn,false);
  assert.equal((await readKey()).key,'');
  await assert.rejects(runAgent({}), /예시 모드/);
});
test('원본이 지워지면 마지막 연결이 끊겼다고 표시한다', async () => {
  await rm(path.join(root,file));
  assert.equal((await chainOf(wiki)).branches[0].end,'broken');
});
