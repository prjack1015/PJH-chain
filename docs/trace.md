# 한 파일을 양방향으로 추적하기

[프로젝트 소개](../README.md) · [웹 앱 실행](run.md) · [구현 안내](guide.md)

목표는 두 가지입니다. 위키에서 인용한 원본을 찾고, 원본을 수정할 때 다시 읽어야 할 문서를 확인합니다. 이 실습은 저장소의 `app` 디렉터리에서 Node.js 22 이상으로 실행합니다. 네트워크와 AI 실행기는 사용하지 않습니다.

## 1. 출처 번호 풀기

[위키](../sample/PJHbrain/10_knowledge/wiki/travel/airport.md)의 서로 다른 두 문장이 같은 회의록을 가리킵니다.

| 위키에 적힌 표시 | 출처 목록에서 찾은 문서 | 대조할 내용 |
| --- | --- | --- |
| `[01 §1]` | [설계 회의 1절](../sample/PJHbrain/10_knowledge/raw/talks/airport.md#1-학습-순서) | 먼저 읽고, 눌러서 뜻을 확인한다. |
| `[01 §2]` | [설계 회의 2절](../sample/PJHbrain/10_knowledge/raw/talks/airport.md#2-소리를-다시-듣는-방법) | 일반 속도와 느린 속도를 선택할 수 있다. |

`01`은 이 위키 페이지 안에서만 쓰는 번호입니다. [인용 해석 함수](../app/lib/chain.js)가 페이지 하단의 출처 목록에서 번호를 찾아 두 절을 한 경로로 묶습니다. 이후 [회의록](../sample/PJHbrain/10_knowledge/raw/talks/airport.md)과 [작업 메모](../sample/PJHmd/01.%20개발/airport.md)의 `source`를 따라 [원본](../sample/PJHfile/01.%20개발/airport.txt)에 도착합니다.

## 2. 같은 경로를 양쪽에서 확인하기

터미널에서 다음 명령을 실행합니다. macOS와 Linux 셸 기준입니다. `PJH_POS`는 이 명령에서만 공개 예시 폴더를 가리킵니다.

```bash
PJH_POS="$PWD/../sample" node --input-type=module <<'JS'
import { init } from './lib/stores.js'
import { chainOf, usesOf } from './lib/chain.js'

await init()
const page = 'PJHbrain/10_knowledge/wiki/travel/airport.md'
const { branches } = await chainOf(page)
const branch = branches[0]
console.log(branch.cited.join(', '), branch.end)
for (const step of branch.steps) console.log(step.kind, step.title)

const file = branch.steps.at(-1)
const result = await usesOf(file.path)
console.log('원본을 참조하는 문서 수', result.total)
function visit(nodes, depth = 0) {
  for (const node of nodes) {
    console.log('  '.repeat(depth) + node.title)
    visit(node.usedBy ?? [], depth + 1)
  }
}
visit(result.usedBy)
JS
```

**예상 출력**

```text
§1, §2 file
raw 여행 안내 앱 설계 회의
md 공항 편 사용성 메모
file airport.txt
원본을 참조하는 문서 수 3
공항 편 사용성 메모
  여행 안내 앱 설계 회의
    공항에서 간판 읽기
```

정방향의 `file`은 마지막으로 도달한 자료의 종류입니다. 역방향의 `3`은 간접 인용까지 합한 수입니다. 원본을 직접 가리키는 문서는 작업 메모 한 건입니다.

## 3. 연결이 끊기면 어떻게 될까?

```bash
node --test --test-name-pattern="원본이 지워지면" test/demo.test.mjs
```

[테스트](../app/test/demo.test.mjs)는 임시 디렉터리에 예시를 복제합니다. 그 복사본에서 원본 파일만 지우고 위키를 다시 조회해 마지막 연결이 끊겼다고 표시되는지 확인합니다. 저장소의 `sample`은 그대로 유지됩니다.

| 결과 | 해석 |
| --- | --- |
| `file` | 로컬 원본 파일이 해당 경로에 있습니다. |
| `url` | 외부 주소가 적혀 있습니다. 추적 과정에서 주소에 접속하지 않습니다. |
| `broken` | 지정된 경로를 확인할 수 없습니다. 이전 문서의 출처를 점검해야 합니다. |

파일을 같은 이름으로 덮어쓴 경우 경로가 계속 유효할 수 있습니다. 내용 변경을 검토할 때는 역추적한 문서의 해당 절과 원본을 함께 비교하세요.
