# 발표에서 코드까지

[프로젝트 소개](../README.md) · [실행 안내](run.md)

기말 발표에서 보여 준 기능을 입력, 저장, 활용 순서로 정리했습니다. 핵심 동작을 빠르게 확인하려면 16쪽의 근거 추적부터 읽으면 됩니다.

| 발표 PDF | 동작 | 먼저 볼 코드 |
| --- | --- | --- |
| 7~10쪽 | 문서와 원본 파일, 위키를 서로 다른 폴더에 둡니다. | [저장소 경로와 접근 범위](../app/lib/stores.js) |
| 13~14쪽 | URL이나 파일을 받아 텍스트와 원본의 위치를 기록합니다. | [수집](../app/lib/intake.js) · [미디어 처리](../app/lib/media.js) |
| 15쪽 | 문서를 선별하고 지식 문서와 목차를 갱신합니다. | [정리 단계](../app/lib/dream.js) · [위키 반영](../app/lib/promote.js) |
| 16~17쪽 | 문장에서 근거로, 원본에서 인용 문서로 이동합니다. | [chainOf와 usesOf](../app/lib/chain.js) · [그래프 구성](../app/lib/graph.js) |
| 18~20쪽 | 인사말과 후속 질문을 만들고 사용자가 남긴 기록을 다시 찾습니다. | [브리핑](../app/lib/briefing.js) · [기록](../app/lib/mine.js) |
| 21~22쪽 | 인터넷 자료를 탐색하고 사용자가 직접 확인할 수 있도록 브라우저 상태를 표시합니다. | [브라우저](../app/lib/browser.js) |
| 23~25쪽 | 지식 카드와 음성 대화, 캐릭터를 제공합니다. | [카드](../app/lib/cards.js) · [음성](../app/lib/live.js) · [캐릭터](../app/public/character/chain-agent.js) |
| 26~28쪽 | 외부 AI가 질의하고, 사용자는 실행 기록을 확인합니다. | [MCP](../app/mcp-server.mjs) · [실행 기록](../app/lib/activity.js) · [대화와 되돌리기](../app/lib/chat.js) |

## 파일을 중심에 둔 이유

Markdown에 요약과 출처를 함께 기록하면 별도 검색 서버가 없어도 같은 자료를 에디터와 프로그램에서 읽을 수 있습니다. 그 대신 파일을 직접 옮기면 상대 경로가 끊깁니다. [검사 코드](../app/scripts/brain_check.py)가 문서 안의 링크와 인용 번호를 점검하고, [예시 테스트](../app/test/demo.test.mjs)는 원본을 찾지 못한 경우를 확인합니다.

## 공개본의 범위

발표 때 사용한 개인 문서와 실행 이력은 예시로 대체했습니다. 앱 구현과 읽기 전용 외부 인터페이스를 포함하며 실제 운영 장비, 접속 설정, 개인 자동화 규칙은 분리했습니다. 기록을 로컬에 둘 수 있어도 외부 모델을 켜면 선택한 자료가 그 서비스로 전달될 수 있습니다.

## 외부 구성 요소

- [force-graph](../app/public/vendor/force-graph/SOURCE.md) — 그래프 시각화. [MIT 라이선스](../app/public/vendor/force-graph/LICENSE)와 [의존성 고지](../app/public/vendor/force-graph/THIRD-PARTY-LICENSES.txt)를 포함합니다.
- [Open Bot Avatar](../app/public/character/vendor/open-bot-avatar/SOURCE.md) — 캐릭터의 모양과 움직임. [MIT 라이선스](../app/public/character/vendor/open-bot-avatar/LICENSE)를 포함합니다.
