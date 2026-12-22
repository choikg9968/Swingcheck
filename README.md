# SwingCheck — 테니스 3D·코트 (웹 PWA)

**SwingCheck 3.9**를 GitHub Pages에서 바로 실행하는 모바일 웹 앱(PWA)입니다.
스마트폰 브라우저에서 열고 "홈 화면에 추가"하면 앱처럼 전체 화면으로 동작합니다.

- **라이브 URL**: <https://choikg9968.github.io/Swingcheck/>
- **저장소**: <https://github.com/choikg9968/Swingcheck>
- **피드백(안 맞아요 · 제보)**: 앱 안 `분석 › 스윙` 결과 화면의 `안 맞아요 · 제보` 버튼 → GitHub Issue 작성 화면이 자동으로 채워집니다. (<https://github.com/choikg9968/Swingcheck/issues/new>)

---

## 기능 요약

| 탭 | 내용 |
|---|---|
| **홈** | `샘플로 먼저 보기 ▶` → 표준 3D 7종 뷰어(서브 v4.2 + 스윙 6종 v2.3) · 최근 분석 요약 · 이번 주 코트/코치 카드 |
| **분석 › 스윙** | 7종 스윙 선택 → 영상 1개 업로드 → 기기 안에서 자세 추출(MediaPipe PoseLandmarker) → 점수·원포인트 레슨·7단계 점검·전체 비교표 · `표준 vs 내 스윙` 나란히/겹쳐 보기(3D 표준 동기 재생) · **`안 맞아요 · 제보`** 버튼 |
| **분석 › 경기** | 경기 영상 세그먼트·자동 해설·전술 |
| **코트·예약** | 수원·화성(동탄)·용인 **코트 57곳** 검색·필터·지도 · 예약 바(날짜/시간/날씨) · 상세 시트(요금·운영·오픈일·규정·길안내·공유) · 내 예약 저장 |
| **코트·예약 › 레슨·코치** | 공개 자료 기준 코치·아카데미 목록 |
| **코트·예약 › 샵·스트링** | 용품·스트링 샵 22곳 목록·지도 |
| **마이** | 분석 기록 · 즐겨찾기 · 예약 카드 · 설정(저장 데이터 초기화) |

### 지도 — 카카오맵 JS API + 자동 폴백

- **코트·예약** 탭을 열면 **카카오맵 JS SDK**(`autoload=false`)를 읽어 코트 57곳(샵 탭은 22곳)을 카카오맵 마커(커스텀 오버레이)로 표시합니다.
  - 핀을 누르면 → 아래 목록의 해당 코트 카드가 선택·스크롤되고, 핀 위에 **안내 오버레이(코트명 · 구분 · 거리 · `카카오맵 길찾기 ›` · `상세·예약`)** 가 뜹니다.
  - 길찾기 링크: `https://map.kakao.com/link/to/{코트명},{lat},{lng}`
  - 우하단 `전체` 버튼으로 전체 코트 보기(`fitBounds`), 기준 위치(내 주변 GPS / 수원·화성·동탄·용인) 선택 시 그 주변으로 이동합니다.
- **도메인 미등록(401) · 오프라인 · 차단 시**: 절대 빈 화면이 되지 않습니다.
  - 지도 위에 조용한 1줄 배너: `카카오맵 도메인 등록 후 활성화됩니다 · 현재 기본 지도 표시`
  - 기존 **OpenStreetMap 파스텔(HOT) 지도**로 자동 폴백(핀·내 위치·선택 라벨·`간편 지도/실제 지도` 전환 그대로 동작).

#### 카카오 Developers 도메인 등록 (필수 1회)

카카오맵을 활성화하려면 아래 도메인을 등록하세요.

1. <https://developers.kakao.com/console/app> → 앱 **`스윙체크`** (앱 ID **1706519**)
2. 왼쪽 **앱 → 플랫폼 → Web** (또는 **플랫폼 키 → JavaScript 키 → JavaScript SDK 도메인**)
3. **사이트 도메인**에 아래 한 줄을 그대로 추가:

```text
https://choikg9968.github.io
```

- JavaScript 키(공개용): `c69d361f5f5e76519c75f9a795a235e0`
- 등록 후 `https://choikg9968.github.io/Swingcheck/` 를 새로고침하면 배너가 사라지고 카카오맵이 표시됩니다. (전파에 수 분 걸릴 수 있습니다.)
- 로컬 테스트(`http://127.0.0.1:…`)는 도메인에 등록하지 않았으므로 폴백(OSM)으로 동작합니다.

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
| 앱 · URL · 시각 | `SwingCheck 3.9 (웹 PWA)` · 현재 주소 · ISO 시각 |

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
├── serve3d/                   표준 3D 7종 뷰어 (three.js · 오프라인)
│   ├── data/                  serve_v42 · fh · bh1 · bh2 · fhv · bhv · sm (.bin/.json)
│   └── js/  style.css  index.html
├── models/                    human.glb (CC0) · pose_landmarker_lite/full.task
├── textures/                  body_std.jpg · body_me.jpg (자체 생성)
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

### Tennis-MoCap — **CC BY-SA 3.0** (표준 3D 7종 모션)

앱의 `serve3d/` 뷰어(홈 `샘플로 먼저 보기 ▶`, 분석 `표준 vs 내 스윙`, `분석 › 스윙` 3D 뷰어)의 7종 모션
(서브 v4.2 · 포핸드 · 투핸드 백 · 원핸드 백 · 포핸드 발리 · 백핸드 발리 · 스매시 v2.3)은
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
