// 실습에서는 기존 셸의 경로나 AI 설정을 상속하지 않는다.
Object.assign(process.env, {
  PJH_POS: 'data/sandbox/pos',
  PJH_SANDBOX: 'data/sandbox/pos',
  PJH_HOST: '127.0.0.1',
  PJH_ENABLE_AI: '0',
  PJH_SCHEDULE: '0',
});
process.argv.length = 2;
await import('./make-sandbox.mjs');
await import('../server.js');
