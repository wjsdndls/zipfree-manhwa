# 추억의 만화방 zipfree — 공식 홈페이지

`zipfree 추억의 만화방`(유튜브)의 홈페이지입니다. 7080 만화 주제가와 50~80년대 희귀만화 시대 해설을 한 화면에 모았습니다.

- 주소: https://wjsdndls.github.io/zipfree-manhwa/
- 구성: `index.html` 한 장 + `assets/`(이미지·공유 카드) + `favicon.svg`
- 화면: 상단 메뉴 5개(홈 / 상영작 라인업 / 만화방 가수 / 원본 아카이브 / 원칙)로 전환되는 멀티 뷰. 주소 해시(`#home`, `#lineup`, `#people`, `#archive`, `#about`)로 바로 열 수 있고 뒤로가기도 동작합니다.
- 수정 방법: `index.html`의 `EPS` 배열에 편을 추가하고 `assets/images/`에 같은 이름의 스틸컷을 넣은 뒤 커밋하면 됩니다. 공개된 편은 `yt`에 유튜브 영상 ID를, 공개 전 편은 `null`을 둡니다.
- 원작 인용 원칙: 한 편에 3~4컷, 해설 80% 이상, 출처 표기.
