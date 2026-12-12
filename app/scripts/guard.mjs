#!/usr/bin/env node
// 지키는 코드(PreToolUse 훅). 대화 에이전트가 파일 도구를 부를 때마다 claude가 이 파일을 먼저 돌린다.
// 프롬프트의 당부가 아니라 코드로 막는 곳이다. 막을 때는 까닭을 돌려주고, 통과시킬 때는 아무 말도 하지 않는다
// (통과는 허락이 아니다. 그 뒤에 claude의 권한 설정이 한 번 더 본다).
//
//  읽기  - 브레인의 30_private는 본인과의 대화(PJH_GUARD_PRIVATE=1)에서만 읽는다. 정리, 승격, 외부 AI용 질의에서는 읽지 못한다.
//        - PJH md: 인프라 문서와 비밀값이 보이는 글은 읽지 못한다. 회사 칸은 쓰는 차례에만 읽지 못한다(회사 글이 브레인으로 넘어가지 않게).
//          현재 상태, 결정 기록, 작업 기록은 읽는다(프로젝트 브리핑). "승격에서 빠지는 문서"와 "읽지 못하는 문서"를 나눴다(2차의 끝).
//          1차는 회사 칸, 작업 기록, 현재 상태, 결정 기록도 읽지 못하게 했다. 승격에서는 지금도 빠진다(chain 도구가 막는다).
//        - PJH file: 회사 칸은 읽지 못한다.
//        - PJH md와 PJH file에서는 내장 Grep을 쓰지 못한다(결과의 비밀값을 가릴 수 없다). PJH md의 내용은 chain 도구 search_md로 찾는다.
//        - PJH_GUARD_BRAIN_ONLY=1이면 브레인만 읽는다(2차: 정리 에이전트와 외부 AI용 질의 에이전트).
//  쓰기  - 쓰기가 허락된 차례(PJH_GUARD_WRITE=1)에만, 브레인의 위키 쪽과 목차, 책과 강의의 원본 카드, 답변 보관소,
//          그리고 본인이 대화에서 한 말을 받아 적는 자리(20_mine/notes/이름.md, 20_mine/daily/YYYY-MM-DD.md)에만 쓴다.
//        - PJH md, PJH file, 01_me, 20_mine/decisions, 30_private, 입구, 원본 방의 글, log.md, 규칙 문서에는 쓰지 못한다.
import fs from 'node:fs/promises';
import path from 'node:path';
import { init, toLogical, nfc } from '../lib/stores.js';
import { readBlocked } from '../lib/brain.js';
import { scan } from '../lib/secrets.js';

function out(reason) {
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } }));
  process.exit(0);
}
const pass = () => process.exit(0);

async function readStdin() {
  let s = '';
  process.stdin.setEncoding('utf8');
  for await (const chunk of process.stdin) s += chunk;
  return s;
}

// 아직 없는 파일도 실제 자리로 푼다(있는 조상까지 실제 경로로, 나머지는 그대로)
async function realOf(abs) {
  const rest = [];
  let cur = path.resolve(abs);
  for (;;) {
    try { return path.join(await fs.realpath(cur), ...rest.reverse()); } catch { /* 한 칸 위로 */ }
    const up = path.dirname(cur);
    if (up === cur) return path.resolve(abs);
    rest.push(path.basename(cur));
    cur = up;
  }
}

const WRITE_OK = [
  /^PJHbrain\/10_knowledge\/wiki\/[a-z0-9-]+\/[a-z0-9-]+\.md$/,          // 위키 쪽과 주제 목차(INDEX.md는 아래에서 따로 받는다)
  /^PJHbrain\/10_knowledge\/wiki\/[a-z0-9-]+\/INDEX\.md$/,
  /^PJHbrain\/10_knowledge\/INDEX\.md$/,
  /^PJHbrain\/10_knowledge\/raw\/(books|lectures)\/[a-z0-9-]+\/_source\.md$/, // 책과 강의의 원본 카드
  /^PJHbrain\/10_knowledge\/answers\/\d{4}-\d{2}-\d{2}-[a-z0-9-]+\.md$/,     // 답변 보관소
  /^PJHbrain\/20_mine\/notes\/[a-z0-9][a-z0-9-]*\.md$/,                    // 본인의 말을 받아 적은 글(보통은 chain 도구 save_note가 쓴다)
  /^PJHbrain\/20_mine\/daily\/\d{4}-\d{2}-\d{2}\.md$/,                    // 저녁 문답
];
// 개인 기록 방에 받아 적는 글. 본인과의 대화에서만 연다
const PRIVATE_OK = process.env.PJH_GUARD_PRIVATE === '1';
if (PRIVATE_OK) WRITE_OK.push(/^PJHbrain\/30_private\/notes\/[a-z0-9][a-z0-9-]*\.md$/);

try {
  const input = JSON.parse(await readStdin());
  const tool = String(input.tool_name || '');
  const ti = input.tool_input || {};
  const reading = tool === 'Read' || tool === 'Grep' || tool === 'Glob';
  const writing = tool === 'Write' || tool === 'Edit' || tool === 'MultiEdit' || tool === 'NotebookEdit';
  if (!reading && !writing) pass();          // 앱의 도구(mcp__chain__…)는 그 코드가 스스로 본다

  await init();
  const cwd = input.cwd || process.cwd();
  const given = tool === 'Read' || writing ? ti.file_path || ti.notebook_path : ti.path || cwd;
  if (typeof given !== 'string' || !given) out('경로가 없어 막았다');
  const abs = await realOf(path.isAbsolute(given) ? given : path.resolve(cwd, given));
  const logical = toLogical(abs);
  if (!logical) out('세 저장소(PJH md, PJH file, PJH 브레인) 밖은 읽지도 쓰지도 못한다');
  const segs = nfc(logical).split('/');
  const store = segs[0];

  if (writing) {
    if (process.env.PJH_GUARD_WRITE !== '1') out('이번 차례에는 쓰기가 허락되지 않았다. 확인 모드에서는 계획을 말하고 본인의 승인을 받은 다음 차례에 쓴다');
    if (store !== 'PJHbrain') out('PJH md와 PJH file에는 쓰지 못한다. 쓰기는 PJH 브레인 안에서만 된다');
    if (!WRITE_OK.some((re) => re.test(logical)) || segs[segs.length - 1] === 'CLAUDE.md') {
      out('여기에는 직접 쓰지 못한다. 직접 쓸 수 있는 곳은 위키의 쪽과 목차(10_knowledge/wiki/주제/, 10_knowledge/INDEX.md), 책과 강의의 원본 카드(_source.md), 답변 보관소, 본인의 말을 받아 적는 자리(20_mine/notes/이름.md, 20_mine/daily/YYYY-MM-DD.md)뿐이다. 입구에 놓기, 원본 방으로 옮기기, log.md에 한 줄 붙이기는 chain 도구로 한다. 본인의 말을 받아 적는 일은 chain 도구 save_note로 한다. 이름은 영문 소문자, 숫자, 하이픈으로 쓴다');
    }
    pass();
  }

  // 읽기
  // 브레인만 읽는 실행(정리 에이전트, 외부 AI용 질의 에이전트)은 PJH md와 PJH file을 읽지 못한다
  if (process.env.PJH_GUARD_BRAIN_ONLY === '1' && store !== 'PJHbrain') out('이 실행은 PJH 브레인만 읽는다. PJH md와 PJH file은 읽지 못한다');
  if (store === 'PJHbrain') {
    if (segs[1] === '30_private' && !PRIVATE_OK) out('30_private는 이 실행에서 읽지 못한다. 본인과의 대화에서만 읽는다');
    pass();
  }
  if (tool === 'Grep') out('PJH md와 PJH file에서는 Grep을 쓰지 못한다. PJH md의 내용은 chain 도구 search_md로 찾는다(막는 문서를 빼고 찾고, 비밀값으로 보이는 곳은 가려 준다). 파일 이름은 Glob으로 본다');
  if (store === 'PJHfile') {
    if (segs[1] && /^02\./.test(segs[1])) out('PJH file의 회사 칸은 읽지 못한다');
    pass();
  }
  // PJH md
  if (tool === 'Glob') pass();
  const why = readBlocked(logical, { writing: process.env.PJH_GUARD_WRITE === '1' });
  if (why) out(why);
  let st = null;
  try { st = await fs.stat(abs); } catch { pass(); }
  if (st.isFile() && st.size <= 2_000_000 && /\.(md|markdown|txt|json|ya?ml|csv|tsv|env|log)$/i.test(abs)) {
    const found = scan(await fs.readFile(abs, 'utf8')).count;
    if (found > 0) out(`비밀값으로 보이는 곳이 ${found}군데 있어 읽지 않는다. 값을 1Password로 옮기고 글에서 지운 뒤에 다시 한다`);
  }
  pass();
} catch {
  out('지키는 코드가 판단하지 못해 막았다');
}
