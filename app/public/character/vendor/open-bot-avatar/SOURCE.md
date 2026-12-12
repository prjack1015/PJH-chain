# open-bot-avatar (사본)

- 출처: https://github.com/DominikScholz/open-bot-avatar (`packages/core/src`), MIT License, Copyright (c) 2026 Dominik Scholz
- 판: 0.5.2, 커밋 e10afe49d46da8ffcc6545f5d6e8ba1de4ea8c5d (2026-11-26)
- 받은 날: 2026-12-01
- 바꾼 것: TypeScript의 타입 표기만 지우고(`node:module`의 `stripTypeScriptTypes`), 가져오기 경로의 `.ts`를 `.js`로 바꿨다. 로직은 고치지 않았다.
- `src/` 전부를 넣었다(핵심, 브라우저 마운트, 털·유리 재질).
- `gallery.js`는 저장소의 `gallery/*.json`과 `gallery/colors.json`을 모아 ES 모듈 하나로 쓴 것이다. 정의의 내용은 고치지 않았다.
