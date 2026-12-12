// 저장소에 포함된 sample만 복사한다. 이전 실습 내용은 시각을 붙여 보존한다.
// 기본 위치는 app/data/sandbox/pos이고, 원하는 경우 app/data/<이름>/pos를 지정할 수 있다.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = path.join(appDir, '..', 'sample');
const asked = (process.argv[2] || process.env.PJH_SANDBOX || '').trim();
const dataDir = path.join(appDir, 'data');
const target = asked ? path.resolve(appDir, asked) : path.join(dataDir, 'sandbox', 'pos');
if (!target.startsWith(dataDir + path.sep) || path.basename(target) !== 'pos' || path.dirname(target) === dataDir) {
  throw new Error(`모래상자의 자리는 app/data/<이름>/pos 꼴이어야 한다: ${target}`);
}

if (path.resolve(target).startsWith(path.resolve(source))) throw new Error('모래상자가 원본 안에 있다. 멈춘다.');

async function preserve(dir, stamp) {
  try {
    await fs.rename(dir, dir + '.old-' + stamp);
    console.log('이전 내용 보존:', path.relative(appDir, dir) + '.old-' + stamp);
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
}

const stamp = Date.now();
await fs.access(path.join(source, 'PJHbrain', '10_knowledge'));
await preserve(target, stamp);
await preserve(path.join(path.dirname(target), 'state'), stamp);
await fs.mkdir(path.dirname(target), { recursive: true });
await fs.cp(source, target, {
  recursive: true, force: false, errorOnExist: true,
  filter: async (file) => {
    if ((await fs.lstat(file)).isSymbolicLink()) throw new Error('예시에는 심볼릭 링크를 넣을 수 없습니다.');
    return path.basename(file) !== '.DS_Store';
  },
});
console.log('예시 문서 준비 완료:', path.relative(appDir, target));
