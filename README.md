# 추억의 만화방 zipfree — 공식 홈페이지

`zipfree 추억의 만화방`(유튜브)의 홈페이지입니다. 7080 만화 주제가와 50~80년대 희귀만화 시대 해설을 한 화면에 모았습니다.

- 주소: https://manhwa.zipfree.net/
- 구성: `index.html` 한 장 + `data/`(편 목록) + `assets/`(이미지·공유 카드·공통 상단 메뉴) + `favicon.svg`
- 화면: 상단 메뉴 8개(홈 / 상영작 라인업 / 만화방 가수 / 원본 아카이브 / 원칙 / 성인 만화방 / 게임방 / 방명록)로 전환되는 멀티 뷰. 주소 해시(`#home`, `#lineup`, `#people`, `#archive`, `#about`, `#adult`, `#guestbook`)로 바로 열 수 있고 뒤로가기도 동작합니다.
- 상단 메뉴는 홈페이지에서 `position: fixed`, 하위 페이지(`game/index.html`, `guestbook-admin.html`)에서는 `assets/site-nav.css`의 `position: sticky`로 **스크롤해도 화면 위에 붙어 있습니다.** 하위 페이지의 메뉴는 같은 파일 하나만 불러오면 되고, 게임 플레이 화면 5종은 한 화면 맞춤을 위해 각자 상단바(`← 게임방`)를 그대로 씁니다.
- 원작 인용 원칙: 한 편에 3~4컷, 해설 80% 이상, 출처 표기.

## 편 목록과 유튜브 자동 연동

편 목록은 `data/episodes.json` 하나가 원본입니다. 사이트는 이 파일을 그대로 담은 `data/episodes.js`를 읽어 그립니다.

- `.github/workflows/sync-youtube.yml` 이 **30분마다** 유튜브 공개 RSS(API 키 불필요)를 확인합니다.
  (같은 내용의 사본이 `scripts/sync-youtube.workflow.yml` 에 있습니다. GitHub 웹에서 직접 올릴 때 이 파일을 열어 복사하면 됩니다.)
- 채널(`UCzeNqnL3yfcC_aLL22JwQkw`) 피드 + 재생목록 3개(주제가 `PLfmESz-vyNE4` · 해설 `PLeDBJYcfOM8E` · 쇼츠 `PLaZfE3ETOxh0`)를 함께 읽어,
  - 가로 영상은 **7080 만화 주제가 / 희귀만화 시대 해설 / 성인 만화방**으로 나누어 편 목록에 더하고,
  - 세로·`#shorts` 영상은 라인업 아래 **한 컷 쇼츠** 줄에 더합니다.
- 새 영상은 `thumb`(유튜브 썸네일)만 붙여 자동 등록됩니다. 전용 스틸컷을 쓰려면 `assets/images/`에 그림을 넣고 `img`에 파일명을 적으면 그쪽이 우선합니다.
- **홈 메인창(히어로)도 같은 데이터에서 그립니다.** `index.html`은 손대지 않아도, `data`의 공개된 편 중 최신 5편이 첫 화면에 나타나 7초마다 부드럽게 넘어갑니다(마우스를 올리거나 키보드 포커스가 들어오면 멈춤). 배경은 그 편의 유튜브 고화질 썸네일(`maxresdefault` → `hq720` → `hqdefault` → 로컬 `img` 순), 제목·설명·메타·재생 버튼도 모두 그 편의 값입니다. 새 영상이 등록되면 첫 슬라이드가 자동으로 그 영상이 됩니다. (성인 만화방 연재는 히어로에 올리지 않습니다.)
- **손으로 쓴 항목은 덮어쓰지 않습니다.** `source: "manual"` 항목의 제목·설명·번호·분류는 그대로 둡니다.
- **공개된 영상만 싣습니다.** 공개 예정·제작 중 카드는 두지 않고, 유튜브에 실제 올라온 영상만 목록에 남깁니다.
- **모든 목록은 최신 공개순입니다.** 주제가·해설 라인업, 성인 만화방, 쇼츠 모두 가장 최근 공개된 편이 맨 앞/맨 위에 옵니다.
- 새로 자동 등록된 편은 `no`가 비어 있습니다. 편 번호는 사람이 정하는 값이라 자동으로 매기지 않습니다.

### 손으로 고칠 때

```bash
# data/episodes.json 수정 후
node scripts/sync-youtube.mjs --build      # → data/episodes.js 재생성
node scripts/sync-youtube.mjs --dry-run    # RSS 확인만 (파일 안 씀)
node scripts/sync-youtube.mjs              # 실제 동기화
```

`data/episodes.js`는 자동 생성 파일이라 직접 고치지 마세요.

## 성인 만화방

`#adult` 화면은 만 19세 확인창을 먼저 띄웁니다. 확인은 `sessionStorage`의 `mh_adult_ok`에 저장되어 브라우저 탭을 닫을 때까지 유지됩니다. 연재는 `data/episodes.json`의 `adultEps`에 들어가고, 유튜브 ID(`yt`)가 있으면 카드 배지가 `공개 중`으로 바뀌어 기존 상영관과 같은 모달에서 바로 재생됩니다. 제목에 `303호`·`성인`·`고시방`이 들어간 새 영상은 자동 연동이 이곳으로 넣습니다.
