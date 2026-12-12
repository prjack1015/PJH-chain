import path from 'node:path';
import { APP_DIR, init } from '../lib/stores.js';
import { chainOf } from '../lib/chain.js';
process.env.PJH_POS = path.resolve(APP_DIR, '../sample');
await init();
const trace = await chainOf('PJHbrain/10_knowledge/wiki/travel/airport.md');
console.log('질문  |  왜 느린 듣기를 넣었나요?');
console.log('위키  | ', trace.start.title);
for (const branch of trace.branches) {
  console.log('인용  | ', branch.cited.join(', '));
  for (const step of branch.steps) console.log(step.exists ? '  ✓ ' : '  × ', step.path);
  if (branch.end !== 'file') process.exitCode = 1;
}
if (!trace.branches.length) process.exitCode = 1;
