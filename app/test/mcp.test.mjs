import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdtemp, cp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { APP_DIR } from '../lib/stores.js';

test('실제 MCP 프로세스에서 문서와 근거를 읽고 개인 문서 및 쓰기 요청은 거절한다', async t => {
  const temp = await mkdtemp(path.join(tmpdir(), 'chain-mcp-'));
  t.after(() => rm(temp, {recursive:true, force:true}));
  const pos = path.join(temp, 'pos');
  await cp(path.join(APP_DIR,'../sample'),pos,{recursive:true});
  const wiki = 'PJHbrain/10_knowledge/wiki/travel/airport.md';
  const requests = [
    ['initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'local-test',version:'1'}}],
    ['tools/list',{}],
    ['tools/call',{name:'read_doc',arguments:{path:wiki}}],
    ['tools/call',{name:'show_chain',arguments:{path:wiki}}],
    ['tools/call',{name:'read_doc',arguments:{path:'PJHbrain/30_private/notes.md'}}],
    ['tools/call',{name:'write_doc',arguments:{path:wiki,text:'unavailable'}}],
  ];
  const input = requests.map(([method,params],i)=>JSON.stringify({jsonrpc:'2.0',id:i+1,method,params})).join('\n')+'\n';
  const proc=spawnSync(process.execPath,['mcp-server.mjs'],{cwd:APP_DIR,input,encoding:'utf8',timeout:15000,
    env:{...process.env,PJH_POS:pos,PJH_ENABLE_AI:'0'}});
  assert.equal(proc.status,0,proc.stderr);
  const results=new Map(proc.stdout.trim().split('\n').map(s=>{const obj=JSON.parse(s);return [obj.id,obj.result]}));
  assert.deepEqual(results.get(2).tools.map(t=>t.name).sort(),['ask_brain','read_doc','show_chain']);
  assert.match(results.get(3).content[0].text,/0\.7배/);
  assert.match(results.get(4).content[0].text,/airport\.txt/);
  assert.equal(results.get(5).isError,true);
  assert.equal(results.get(6).isError,true);
});
