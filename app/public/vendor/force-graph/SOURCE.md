# force-graph (그래프 뷰가 쓰는 그리는 라이브러리)

- 무엇: 캔버스에 힘 기반 그래프를 그린다. 확대, 끌기, 가리킨 점 알아내기가 들어 있다. 그래프 뷰(`app/public/graph.js`)가 쓴다.
- 만든 이: Vasco Asturiano. 저장소 https://github.com/vasturiano/force-graph
- 라이선스: MIT (`LICENSE`). 같이 묶인 라이브러리 30개(d3 계열, lodash-es, tween.js, preact 등)의 라이선스는 `THIRD-PARTY-LICENSES.txt`.
- 판: 1.52.0 (npm에 2026-09-28에 올라온 판). 2026-12-01에 받았다. 가장 나중 판 1.52.1은 올라온 지 나흘밖에 안 되어 쓰지 않았다.
- 받은 법: `npm pack force-graph@1.52.0`으로 받은 꾸러미의 `dist/force-graph.min.js`와 `LICENSE`를 고치지 않고 그대로 옮겼다.
  - 꾸러미의 무결성 값(npm 레지스트리와 같음): `sha512-0fpxrZzW6qwm9zM7wgh54d7GbxQfQSDV71I0apo+75PVYQPpPHGVPQFLsE9WAu+hOS4VdLd53g0Hua/bxDJKSg==`
  - `force-graph.min.js`의 sha256: `f59db59ba92ff5a76ed93d7a4d77a703b176260e5d9cd29f4f8eb4f6c369a629`
- 왜 여기에 두나: 서버의 CSP가 `script-src 'self'`라서 CDN에서 싣지 못한다.
- 받을 때 본 것: 묶음 안에 `eval`, `new Function`, `fetch`, `XMLHttpRequest`, `WebSocket`, 저장소(`localStorage` 등)를 쓰는 코드가 없다. 주소는 XML 이름공간과 저장소 주소뿐이다.
- 판을 올리려면: 새 판을 같은 법으로 받아 두 파일을 바꾸고 이 문서의 판과 값을 고친다.
