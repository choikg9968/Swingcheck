# SwingCheck — 테니스 3D·코트 (웹 PWA)

**SwingCheck 3.15.3**을 GitHub Pages에서 바로 실행하는 모바일 웹 앱(PWA)입니다.
스마트폰 브라우저에서 열고 "홈 화면에 추가"하면 앱처럼 전체 화면으로 동작합니다.

- **라이브 URL**: <https://choikg9968.github.io/Swingcheck/>
- **저장소**: <https://github.com/choikg9968/Swingcheck>
- **피드백(안 맞아요 · 제보)**: 앱 안 `분석 › 스윙` 결과 화면의 `안 맞아요 · 제보` 버튼 → GitHub Issue 작성 화면이 자동으로 채워집니다. (<https://github.com/choikg9968/Swingcheck/issues/new>)

---

## 기능 요약

| 탭 | 내용 |
|---|---|
| **홈** | `샘플로 먼저 보기 ▶` → 표준 3D 9종 뷰어(서브 v4.3 + 스윙 6종 v2.4.1 + 슬라이스 2종 v1.0 · 전부 스플릿스텝 착지 시작 · 공 전/후 궤적 · 라켓 궤적 리본 · 📺 참고 영상 아웃링크) · 최근 분석 요약 · 이번 주 코트/코치 카드 |
| **분석 › 스윙** | 9종 스윙 선택(포핸드·투핸드 백·원핸드 백·서브·포핸드 발리·백핸드 발리·스매시 + 포핸드/백핸드 슬라이스) → 영상 1개 업로드 → 기기 안에서 자세 추출(MediaPipe PoseLandmarker) → 점수·원포인트 레슨·7단계 점검·전체 비교표 · `표준 vs 내 스윙` 나란히/겹쳐 보기(3D 표준 동기 재생) · **`🔒 시점 잠금`**(촬영 각도 프리셋 45° 간격 자동 정렬·잠금, 끄면 3D 수동 회전) · 겹쳐 보기의 **불투명도(겹침 농도) 슬라이더** · **`안 맞아요 · 제보`** 버튼 |
| **분석 › 경기** | 경기 영상 세그먼트·자동 해설·전술 |
| **코트·예약** | 수원·화성(동탄)·용인 **코트 57곳** 검색·필터·지도 · 예약 바(날짜/시간/날씨) · 상세 시트(요금·운영·오픈일·규정·길안내·공유) · 내 예약 저장 |
| **코트·예약 › 레슨·코치** | 공개 자료 기준 코치·아카데미 목록 |
| **코트·예약 › 샵·스트링** | 용품·스트링 샵 22곳 목록·지도 |
| **마이** | 분석 기록 · **점수 추세 그래프(최근 10회 · 종합/단계별 · 어깨·임팩트 각도 지표 추이 SVG)** · **약점 드릴 처방(3D 프리셋 바로가기 · 📺 참고 영상)** · 즐겨찾기 · 예약 카드 · 설정(저장 데이터 초기화) |

### 3.15.3 왼손 요크 감싸 쥐기 — 레퍼런스 동영상 반영 (2026-12-31)

- 세오님이 주신 레퍼런스 동영상(2026-12-31 · 54 s · 720×1280 · 29.84 fps · “그립체인지 포/백”)을 프레임 단위로 뜯어 **준비 자세 왼손 요크 그립**을 다시 맞췄습니다(3.15.1 2차의 편 손 ‘받침’ → 칼라를 감싸 쥐는 손).
  - 왼손은 라켓 목 칼라(그립 상단 19.0 cm ~ V자 갈라짐 20.4 cm)를 왼쪽에서 감쌉니다 — 손목 21.2 cm · 목 축 왼쪽 6.0 cm · 손목 굽힘 46° · 팔꿈치 96°(몸 앞·왼쪽).
  - 손바닥은 목 너머에서 몸 쪽을 향하고, 손가락(중수골)은 전완을 따르지 않고 목을 가로질러 오른쪽(+R) 수평으로 (`YOKE.mMix` → `[0, 0.707, 0, 0.707]`).
  - 검지~소지 네 손가락이 칼라 오른쪽을 감아 돌고(`curl` MCP 46~50° · PIP 55~59° · DIP 31~34°), 엄지는 앞면을 가로질러 오른쪽으로 눕는다(`adduct.thumb −45°`, 엄지 curl 25/20/15°) — 영상 0.5·1.2·1.5·15.5·22.0 s 공통.
  - 대상은 그대로: 목 그립 7동작 + 투핸드 백핸드 `bh2` 준비 구간(`bh2` 는 영상 50.6 → 51.6 s 처럼 목에서 손을 떼어 오른손 위 핸들로 내려가 함께 쥡니다). `serve` 토스만 불변.
  - 구현은 `serve3d/js/app.js` `YOKE` 설정값만 바꿈(레이어·API·블렌드 구조 무변경) · 버전 3.15.3 · 캐시 버스팅 `?v=3.15.3` · `tests/ci_check.mjs` 3.15.3 표지 추가.

### 3.15.2 캐시 버스팅 — 정적 자산 `?v=3.15.2` (2026-12-31)

- 3.15.1(PR #5 머지)을 이미 캐시한 브라우저가 PR #6의 새 `serve3d/js/app.js`·`serve3d/js/rig.js`(왼손 요크 받침 재조정 + `bh2` 테이크백 핸들 이동)를 받도록, `index.html`·`serve3d/index.html`의 캐시 버스팅 쿼리(`?v=3.15.2`), `js/v30.js`·`js/trend.js`의 iframe `v=3.15.2`, `js/feedback.js`·`index.html`의 버전 표기를 **3.15.2**로 일관되게 올렸습니다. 3D 동작·수치·채점은 바뀌지 않습니다.
- `serve3d/js/app.js` 주석 오타 `미치는듯` → `비치는 듯`만 다듬었습니다(동작 코드 무변경).

### 3.15.1 왼손 요크 받침 · 포핸드 왼팔 균형 · 마이 탭 추세 빈 상태 (2026-12-31) — 왼손 요크 그립은 3.15.3에서 레퍼런스 동영상 기준 '감싸 쥐기'로 대체됨

- **왼손 요크 받침(9동작 준비 공통)** — 준비·유닛턴 구간에서 왼손이 라켓 목을 감싸 쥐거나 V자 안쪽에 박히지 않고, 페더러 참조 사진(8327)처럼 **목(요크)의 그립 상단 테이프 바로 위~목 하단을 가볍게 받치게** 다시 놓았습니다.
  - 손목은 목 왼쪽 옆(버트 22.5 cm · 목 축에서 6.3 cm 왼쪽 · 면 법선 −2.1 cm), **손목은 전완과 거의 일직선(굽힘 7.9°)**, 팔꿈치 95°(몸 앞·왼쪽).
  - 전완 방향을 이어 목 앞을 가로지르는 중수골 방향(`YOKE.mMix`) 위에 손바닥 법선을 목 팔 쪽으로 자동 조준하고 1회 밀착 보정(손바닥 clear **+0.2 cm**).
  - 검지~소지 4손가락은 손바닥 법선 둘레로 모아(`adduct`) 부드러운 반굽힘 C자(`curl`, MCP 14~16°·PIP 20~24°·DIP 10~11°)로 목 앞~옆을 감싸 받칩니다. 엄지는 목을 따라 가볍게 폅니다(clear +0.4 cm · 관통 −0.04 cm 이내).
  - 컷 스텝 홉(`liftY`) 동안에도 렌더된 손이 목에 닿도록 IK 목표에서 liftY를 보정합니다.
  - 대상: 9동작 준비 구간. **투핸드 백핸드 `bh2`** 도 준비(READY)는 같은 요크 받침으로 시작하고, **테이크백 시작(f300~360)에 왼손이 요크에서 오른손 옆 핸들 그립으로 연속 블렌드(그립 가중치 `wl·(1−yw)`)로 미끄러지듯 이동**한 뒤 임팩트·팔로스루까지 양손 그립으로 끝까지 함께 움직입니다. `serve`(토스)만 불변.
  - 발리 `fhv`·`bhv`의 낮은 준비 자세 등 랙면이 반대로 돌아간 구간은 랙 +X 가 몸 왼쪽을 향하는지(`−X·R_chest`)로 목 팔 쪽을 자동 판정해 거울 적용합니다.
  - 구현: `serve3d/js/app.js` `buildYokeWeights()`(준비 구간 가중치, σ 35 ms) → `yokePose()`(로컬 흉추 프레임 2본 IK + 전완 기반 중수골 방향 + 손바닥 자동 조준·밀착 보정) → `applyLeftHand`(손 프레임) + `applyLeftCurl(rig, YOKE.curl, yw, YOKE.adduct)`(반굽힘·모음). `serve3d/js/rig.js` `applyLeftCurl` 에 `adduct`(01 관절 모음축 `addAxisL`) 인자 추가(기존 호출·그립 경로 무변경). 요크가 끝나면 손가락을 rest 로 되돌립니다. 검증 API `__pro.setYoke(on)` · `__pro.yokeInfo(f)` · `__pro.setYokeCfg(o)`.
- **포핸드 `fh` 테이크백~드롭 왼팔** — 모캡 채널이 f400~1500에서 왼팔을 몸 왼쪽 뒤로 50 cm 가까이 뻗어 팔꿈치를 165°까지 펴던 것을, **가슴 앞~왼쪽 어깨 옆 균형 위치(팔꿈치 75~87°)**로 유지하다가 드롭~임팩트에서 **접히도록(팔꿈치 62~64°)** 흉추 프레임 키프레임(`LEFTBAL.fh`)으로 다시 놓았습니다. 손은 전완을 곧게 잇고(굽힘 0°) 손바닥은 아래·안쪽. f1620~1790에 베이크 모캡으로 연속 복귀합니다.
- **마이 탭 점수 추세 빈 상태** — 기록 0건이면 "아직 기록이 없어요 — **분석 1회만 저장하면 추세 그래프가 열려요**" + 3단계 순서(분석 → 자동 저장 → 그래프)를, 1건이면 "**첫 기록이에요** — 점이 1개라 아직 선이 없어요" 안내 + `한 번 더 분석하기` 버튼을 보여 줍니다. 기록 형식이 예상 밖이어도 카드가 비지 않게 `trendError` 안내로 방어합니다.

### 3.15.1 자산 경량화 · 채점 회귀 테스트 (2026-12-31)

- **`models/human.glb` 경량화 — 4,994,820 → 2,588,044 B (−48.2 %)**. 렌더·리그는 그대로입니다.
  - 쓰이지 않는 `TEXCOORD_0` 제거(재질에 텍스처 맵이 없음) · UV 이음매 중복 정점 17,471개 용접(70,985 → 53,514) · 인덱스 u32→u16(321,072개) · `NORMAL` 정규화 int8(`KHR_mesh_quantization`, 최대 0.39°, 화면 픽셀 차 최대 5/255) · `WEIGHTS_0`·`POSITION` 은 float32 그대로(스키닝 비트 동일).
  - 53본 스켈레톤 노드(이름·회전·이동·스케일·계층)와 `inverseBindMatrices` 는 바이트 단위로 같습니다(SHA-256 지문 `2070cd9f…`, CI 검사).
  - 재생성(외부 도구·네트워크 불필요): `python3 tools/optimize_human_glb.py models/human.glb -o models/human.glb --level quant-n` · `--level lossless`(3,016,032 B, 비트 동일) · `--level quant`(1,945,892 B, −61 %)
- **채점 회귀 테스트 `tests/score_regression.mjs`** (실행 `node tests/score_regression.mjs` · CI `node tests/ci_check.mjs` 단계에서 자동 실행, 205건)
  - `js/core.js` 채점 수식(judge 경계 15 % · q 곡선 1/0.75/0.158/0.036 · 점수 바닥 20 · 측정 참고 제외 · 등급) 단위 검사 + 9종 이상값 100점.
  - 실영상 픽스처 `tests/fixtures/serve_front_pro_30fps.json.gz`(정면 촬영 프로 서브 — 이슈 #1 재현: 2D 대조 없는 39점 → 측정 참고 처리 후 78점 좋아요·거짓 이탈 0) · `serve_side_stock_30fps.json.gz`(92점) · `standard_motion.json`(89점).
  - 합성 변형 순위: 표준 포핸드 정상 98 → 경직 34 → 어깨 회전 부족 40 → 임팩트 오류 45/43 / 스톡 서브 92 → 경직 38 → 임팩트 오류 36.

### 3.15 주요 변경

- **시점 자동 잠금 비교** — 분석 영상의 촬영 각도(방향 자동 판정 `az`)를 45° 프리셋(우측면 0° · 대각 45° · 정면 90° · 좌측면 180° · 후면 270° …)에 맞춰 표준 3D 카메라를 자동 정렬·잠금합니다. `🔒 시점 잠금` 토글(기본 켜짐)을 끄면 3D 화면을 끌어 자유롭게 회전하고, 다시 켜면 프리셋 각으로 복귀합니다. 임팩트 시점 보정(`sync.js` 7국면 워프) 뒤에도 잠금을 다시 적용합니다.
- **반투명 오버레이 비교** — 겹쳐 보기에서 `겹침 농도` 슬라이더(15~100%)로 표준 3D 불투명도를 조절하고 나란히/겹쳐 보기를 전환합니다(모바일 390×844 확인).
- **마이 탭 점수 추세 · 약점 드릴** — 최근 10회 점수 추이(종합 + 단계별 점수), 실제 기록되는 지표(어깨 거상 · 임팩트 팔꿈치 각도 등) 추이 + 기준 범위 밴드, 가장 낮은 지표의 드릴 처방과 `3D 프리셋 바로가기(동작·시점·단계·배속)` · `📺 참고 영상(REF_YT)` 링크. 기록 0건/1건일 때의 빈 상태 안내 포함. 그래프는 외부 라이브러리 없이 자체 SVG입니다.
- **기록 v3** — localStorage 분석 기록에 `metrics`(지표별 값·품질·판정) · `phases`(7단계 점수 0~100) · `weak`(최약 지표 행 스냅샷)을 함께 저장합니다. 3.14 이하 기록은 종합 점수 추이만 표시합니다.

### 지도 — 카카오맵 단독 + 전국 실시간 검색 · 내 위치

- **코트·예약** 탭을 열면 **카카오맵 JS SDK**(`autoload=false&libraries=services`)를 읽어 **카카오맵만** 표시합니다. (SVG 약도·OSM·`간편/실제` 전환은 2026-12-22 제거)
  - 확인된 코트 57곳 / 샵 22곳은 **연두 테두리 핀**(`verified`) — 공공 초록 · 민간 파랑 · 예약불가 회색 · 샵 주황.
  - 핀을 누르면 → 아래 목록의 카드가 선택·스크롤되고, 핀 위에 **안내 오버레이(이름 · 구분 · 거리 · `카카오맵 길찾기 ›` · `상세·예약`)** 가 뜹니다.
  - 길찾기 링크: `https://map.kakao.com/link/to/{이름},{lat},{lng}`
- **전국 실시간 검색** — `kakao.maps.services.Places()`로 현재 지도 화면(`useMapBounds: true`, `size: 15`, `DISTANCE`)을 검색합니다.
  - 코트 탭 = `테니스장`(최대 2페이지, 30곳) · 샵 탭 = `테니스용품` + `테니스 스트링`.
  - 지도를 움직이면(`idle`) 0.9초 디바운스로 자동 검색(반복 호출 방지 2.2초 간격), 좌상단 **`🔍 이 지역 검색`** 버튼으로 즉시 재검색.
  - 확인 DB와 **정규화 이름이 같거나 80m 이내**면 중복 핀을 그리지 않습니다. 새 결과는 **틸(코트)/주황(샵) 둥근 네모 핀**으로 표시하고, 카드·오버레이에 상호명 · 주소 · 거리 · 전화(`tel:`) · 카카오맵 길찾기 · 카카오 장소 상세(`place_url`)와 함께 `예약 오픈일 정보 없음 · 장소 상세/전화 확인`을 정직하게 표기합니다.
- **내 위치** — 우하단 **`◎ 내 위치`** 플로팅 버튼(또는 예약 바의 `내 주변(GPS)`).
  - `navigator.geolocation.getCurrentPosition` → 흰 링 + 파란 점 + `@keyframes myLocPulse` 펄스 헤일로(최상위 zIndex 30) + `kakao.maps.Circle` 정확도 원, 지도를 부드럽게 이동(`panTo`+`animate`)하고 주변을 자동 검색.
  - 권한 거부·위치 사용 불가 시 조용한 토스트: `위치 권한을 허용하면 내 주변 코트를 보여 드려요`
  - 기준 위치(수원·동탄·용인)는 같은 자리에 중립 회색 점으로 표시합니다.
- **SDK 로드 실패(오프라인·차단) 시**: 지도 위 최소 안내(`카카오맵을 불러오지 못했어요 · 인터넷 연결 후 다시 시도`)와 `다시 시도` 버튼만 표시합니다. 다른 지도 모드는 없습니다.

#### 카카오 Developers 도메인 등록 (필수 1회)

카카오맵을 활성화하려면 아래 도메인을 등록하세요.

1. <https://developers.kakao.com/console/app> → 앱 **`스윙체크`** (앱 ID **1706519**)
2. 왼쪽 **앱 → 플랫폼 → Web** (또는 **플랫폼 키 → JavaScript 키 → JavaScript SDK 도메인**)
3. **사이트 도메인**에 아래 한 줄을 그대로 추가:

```text
https://choikg9968.github.io
```

- JavaScript 키(공개용): `c69d361f5f5e76519c75f9a795a235e0`
- 등록 후 `https://choikg9968.github.io/Swingcheck/` 를 새로고침하면 카카오맵과 실시간 검색이 켜집니다. (전파에 수 분 걸릴 수 있습니다.)
- 로컬 테스트(`http://127.0.0.1:…`)는 도메인 미등록 시 SDK가 401을 돌려주므로 최소 오류 안내가 표시됩니다.
- 검증: `verify/web-deploy/e2e_web_kakao_v2.py` (mock `kakao.maps` + `kakao.maps.services.Places`, 390×844, 26/26 PASS) → `report/04_kakao_only_myloc_v2.png`, `report/05_kakao_live_search_nationwide_v2.png`

### `안 맞아요 · 제보` 1탭 피드백 (백엔드 없음)

`분석 › 스윙` 결과 화면의 **표준 vs 내 스윙** 카드 머리 오른쪽에 있는 `안 맞아요 · 제보` 버튼을 누르면,
GitHub Issue 작성 화면이 아래 형식의 제목·본문으로 미리 채워진 새 탭으로 열립니다.

```text
https://github.com/choikg9968/Swingcheck/issues/new?title=...[안 맞아요]...&body=...
```

| 미리 채워지는 값 | 예 |
|---|---|
| 선택한 스윙 | `서브 (serve · 오른손)` |
| 현재 프레임 (ms) | `1234 ms (t=1.23s, 프레임 #31)` |
| 단계 | `4/7 임팩트` |
| 진행률 | `56%` |
| 뷰포트 크기 | `390×844 @2x` |
| User-Agent | 브라우저 UA 문자열 |
| 앱 · URL · 시각 | `SwingCheck 3.15.3 (웹 PWA)` · 현재 주소 · ISO 시각 |

- 본문 맨 위에 **무엇이 안 맞나요?** 한 줄 적는 칸이 있습니다. (GitHub 로그인이 필요합니다 — 별도 서버·토큰 없음)
- 검증용 훅: `window.__fbTest.buildIssueUrl()` → `{ url, title, body, fields }`

### PWA

- `manifest.json` — `name: "SwingCheck — 테니스 3D·코트"`, `short_name: "SwingCheck"`, `display: "standalone"`, `start_url: "./"`, `theme_color`/`background_color: "#0b0f14"`
- 아이콘: `icons/icon-192.png`, `icons/icon-512.png`, `icons/icon-maskable-512.png`, `icons/apple-touch-icon.png` (로컬 Pillow 생성, `verify/web-deploy/make_icons.py`)
- `index.html`: `<link rel="manifest">`, `theme-color`, `apple-mobile-web-app-capable`, `apple-mobile-web-app-title`, `apple-touch-icon`
- `.nojekyll` — GitHub Pages(Jekyll)가 `_`·확장자 파일을 그대로 서빙하도록 함

---

## 로컬 실행

```bash
cd swingcheck-web
python3 -m http.server 8080
# 브라우저 → http://127.0.0.1:8080/
```

정적 파일만으로 동작합니다. 영상 분석은 서버 업로드 없이 **모두 브라우저 안에서** 처리됩니다
(`vendor/vision_bundle.mjs` + `vendor/vision_wasm_internal.wasm` + `models/pose_landmarker_*.task` 로컬 내장).

## 디렉터리 구조

```text
swingcheck-web/
├── index.html                 메인 앱 (4탭 · 분석 · 코트)
├── style.css
├── manifest.json  .nojekyll  README.md
├── icons/                     PWA 아이콘 (192·512·maskable·apple-touch)
├── courts.json                코트 57곳 + 샵 22곳 + 예약 규정(2026-12-19 기준)
├── standard_motion.json       실측 서브 표준 모션 (Pexels 4902146)
├── js/                        app.js · courts.js(+카카오맵) · feedback.js(제보 버튼) · player.js · pose.js · standard.js · v30.js …
├── serve3d/                   표준 3D 9종 뷰어 (three.js · 내장 모션 데이터 · 공 전/후 궤적 · 라켓 궤적 리본 · 참고 영상 아웃링크)
│   ├── data/                  serve_v42 · fh · bh1 · bh2 · fhv · bhv · sm (.bin/.json)
│   └── js/  style.css  index.html
├── models/                    human.glb (CC0) · pose_landmarker_full.task (정밀 단일 모델)
├── textures/                  body_std.jpg · body_me.jpg (자체 생성)
├── tests/                     ci_check.mjs(구조·문구·민감정보·human.glb 지문) · score_regression.mjs(채점 회귀) · lut_error.mjs · fixtures/(실영상 랜드마크 픽스처 2)
├── tools/optimize_human_glb.py  human.glb 경량화 도구(순수 Python·numpy)
└── vendor/                    three.module.js r164 · GLTFLoader · SkeletonUtils · BufferGeometryUtils · vision_* (MediaPipe)
```

> 웹 빌드에는 개발·검증용 HTML(`axis.html`, `capture_std.html`, `head.html`, `preview.html`, `probe.html`, `sheet.html`)과
> `videos/`(참고 영상 클립)는 넣지 않았습니다. `models/pose_landmarker_*.task`·`vendor/vision_*` 는
> `분석` 탭이 브라우저에서 영상 자세를 뽑기 위해 APK `assets`와 같은 파일을 포함한 것입니다.

## 배포 (GitHub Pages)

- 브랜치 `main` / 루트 `/` → <https://choikg9968.github.io/Swingcheck/>
- 수동 배포: `git add -A && git commit -m "…" && git push origin main` → Pages 자동 빌드(보통 30~90초)
- 상태 확인: `gh api repos/choikg9968/Swingcheck/pages/builds/latest --jq .status`

---

## 라이선스 · 출처 (Attribution)

### Tennis-MoCap — **CC BY-SA 3.0** (표준 3D 9종 모션)

앱의 `serve3d/` 뷰어(홈 `샘플로 먼저 보기 ▶`, 분석 `표준 vs 내 스윙`, `분석 › 스윙` 3D 뷰어)의 9종 모션 중 7종(서브·포핸드·투핸드 백·원핸드 백·포핸드/백핸드 발리·스매시)은 실측 광학 모캡 그대로이고, 슬라이스 2종(포핸드·백핸드 슬라이스 v1.0)은 실제 슬라이스 모캡이 없어 같은 모캡의 몸통·발디딤·스플릿스텝 위에 투어 프로 표준 생체역학(컨티넨탈 그립·높은 백스윙·하이-투-로우 컷·열린 면 +20°) 기반 키프레임으로 오른팔·라켓을 합성한 모션입니다
(서브 v4.3 · 포핸드 · 투핸드 백 · 원핸드 백 · 포핸드 발리 · 백핸드 발리 · 스매시 v2.4.1)은
**Tennis-MoCap** 의 OptiTrack Flex V100 적외선 광학 모캡 100 Hz BVH 데이터를
CC0 인체 리그(53본)로 리타게팅한 파생물입니다.

- 원 데이터: **Tennis-MoCap** — jdpulgarin/Tennis-MoCap · Universidad Autónoma de Occidente · Universidad de Caldas
- 저작자: Pulgarin-Giraldo J.D., Alvarez-Meza A.M., Melo-Betancourt L.G., Ramos-Bermudez S., Castellanos-Dominguez G.
- 라이선스: **Creative Commons Attribution-ShareAlike 3.0 Unported (CC BY-SA 3.0)**
  <https://creativecommons.org/licenses/by-sa/3.0/>
- 인용: Pulgarin-Giraldo J.D. et al. *A Similarity Indicator for Differentiating Kinematic Performance Between Qualified Tennis Players.* LNCS 10125, pp. 309–317 (2017). doi:10.1007/978-3-319-52277-7_38
- 파생물인 `serve3d/data/*.bin`·`*.json` 및 뷰어(`serve3d/index.html`, `serve3d/js/*`)도 같은 **CC BY-SA 3.0** 조건을 따릅니다.
- 원 데이터셋에 포함된 선수 실명은 앱·문서 어디에도 표기하지 않았습니다(익명 파일 ID만 사용).

### 3D 인체 모델 `models/human.glb` — **CC0 1.0**

- *Human base mesh with editable 53-bone rig* (`human-base-rigged.glb`) — Innerscene 3D Parts Library
  <https://www.innerscene.com/tools/library/3d-parts/human-base-mesh-with-editable-53-bone-rig-8e7c8ab1>
- 라이선스: **CC0 1.0 Universal (퍼블릭 도메인)** — 출처 표기 의무 없음, 투명성을 위해 표기.
- 3.15.1 경량화 파생본도 같은 CC0 — `tools/optimize_human_glb.py`(정점 용접·UV 제거·u16 인덱스·법선 int8)로 재인코딩만 했고 리그·좌표계는 원본 그대로입니다.

### 그 밖

| 자산 | 출처 | 라이선스 |
|---|---|---|
| `vendor/three.module.js` · `GLTFLoader.js` · `BufferGeometryUtils.js` · `SkeletonUtils.js` | three.js **r164** | MIT |
| `vendor/vision_bundle.mjs` · `vision_wasm_internal.*` · `models/pose_landmarker_*.task` | MediaPipe Tasks Vision (PoseLandmarker) | Apache 2.0 |
| `textures/body_std.jpg` · `body_me.jpg` | 이 앱을 위해 AI 생성 + 직접 그린 텍스처 | 자체 생성물 |
| `standard_motion.json` (실측 서브 표준 자세) | Pexels 영상 4902146 “A Tennis Player Serving From The Baseline” (Antoni Shkraba)에서 추출 | Pexels License |
| 코트·샵·코치·예약 규정 (`courts.json`) | 수원시 통합예약, 경기공유서비스·공유누리, 화성특례시·용인특례시 통합예약, 네이버 플레이스·업체 공개 페이지, 테니스픽·뵐클·요넥스 공개 목록 (2026-12-19 조회) | 공개 정보 |
| 지도 폴백 타일 | © OpenStreetMap contributors · HOT (OpenStreetMap France 타일 서버) | ODbL 1.0 / HOT |
| 카카오맵 JS SDK | © Kakao Corp. | [Kakao 지도 API 약관](https://apis.map.kakao.com/web/) |

- 앱 화면 하단과 `마이 › 설정` 에도 같은 출처 표기를 상시 표시합니다.
- 영상·자세 좌표는 서버로 전송되지 않으며, 기록·즐겨찾기·예약 카드는 브라우저 `localStorage`에만 저장됩니다.
