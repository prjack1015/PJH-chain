// 브레인에 쓰는 일은 한 번에 하나만 한다.
// 쓰기 전과 뒤의 브레인을 견주어 "이 실행이 바꾼 파일"을 가리고 실행 전 사본을 남기는데,
// 두 쓰기가 겹치면 서로의 변화가 섞여 기록과 되돌리기가 틀어진다. 그래서 쓰는 일(대화의 쓰는 차례,
// 승인 큐의 확정, 정리의 자동 반영)은 여기서 줄을 선다. 읽기만 하는 실행은 줄을 서지 않는다.
let tail = Promise.resolve();

// 차례가 오면 풀어 줄 함수를 준다. 꼭 finally에서 부른다
export function writeLock() {
  let release;
  const mine = new Promise((resolve) => { release = resolve; });
  const ready = tail.then(() => release);
  tail = tail.then(() => mine);
  return ready;
}
export async function withWriteLock(fn) {
  const release = await writeLock();
  try { return await fn(); } finally { release(); }
}
