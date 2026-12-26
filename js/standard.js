// 표준 3D 모델 — 두 출처가 있다.
//  1) 실측(measured): **사람 몸에서 실제로 나온 데이터**. Pexels 무료 스톡(Pexels License) 영상을
//     MediaPipe Pose(3D world)로 읽어 그 플레이어의 관절 궤적을 그대로 쓴다(1.4: 서브).
//     standard_motion.json → loadMeasuredMotion() → buildFromMeasured().
//     합성·생성한 자세가 아니고, 특정 유명 선수의 데이터도 아니다. 좌표는 골반 중심·몸통길이 1.
//  2) 합성(synthetic): 교재·문헌의 일반 코칭 기준값에서 우리가 만든 33관절 키프레임 + 2본 IK 모델
//     (1.4: 포핸드·백핸드·발리). 실측 클립을 확보하면 같은 방식으로 교체한다.
//
// 구조:
//   STANDARD[stroke].specs  : 종목별 판정 지표와 교재 기준 범위(lo, hi) + 근거(src)
//   buildStandard(stroke, hand) : 7국면 키프레임을 30fps로 보간한 합성 스켈레톤 프레임 배열
//                                 [{t, wlm:[33×{x,y,z,visibility}]}, ...] 와 phaseIdx[7] 반환
//
// 주의(정직성):
//  - 범위는 "교재·문헌에서 인용한 일반 코칭 기준"이며 개인 신체 조건을 반영하지 않는다.
//  - 엘리트 선수 측정 연구값(예: 무릎 굴곡 32°)과 교재의 권장값(예: 15~30°)이 다를 수 있어
//    둘을 아우르는 폭넓은 범위로 잡은 항목이 있다. 각 src 주석에 그대로 적었다.
//  - wristHeight·weightShift 처럼 문헌에 보편 수치가 없는 항목은
//    "교재의 서술 기준을 우리 스켈레톤의 몸통길이 단위로 근사한 값"이라고 명시했다.

// 1.4: 표준 모델의 두 가지 출처
//  - 실측(measured): Pexels 무료 스톡(Pexels License) 영상을 우리 포즈 엔진(MediaPipe 3D world)으로
//    읽어 그 사람의 실제 관절 궤적을 그대로 쓴다. **합성 자세가 아니라 사람 몸에서 나온 데이터**다.
//  - 합성(synthetic): 1.3까지 쓰던 교재·문헌 기반 키프레임 + IK 모델. 실측 클립이 없는 종목에 남긴다.
export const STD_BADGE_MEASURED = "표준 3D · 실제 영상 모션 캡처";
export const STD_BADGE_SYNTH = "표준 3D (교재 기반 합성)";
export const STD_BADGE = STD_BADGE_SYNTH; // 1.3 호환(합성 배지)
export const STD_LIMIT_SYNTH = "합성 표준 모델이라 개인 신체 조건 차이는 반영하지 않습니다. 선수 평균값은 편차가 큽니다(예: 임팩트 어깨 거상 ±16.9°, 라켓 로우 어깨 외회전 ±26.5°).";
export const STD_LIMIT_MEASURED = "표준 모델은 Pexels 무료 스톡 영상에서 추출한 익명 플레이어의 실제 동작입니다. 한 사람의 동작이라 개인차·촬영 각도에 따른 오차가 있고, 선수 평균값이 아닙니다.";
export const STD_LIMIT = STD_LIMIT_SYNTH;
export const STD_CREDIT = "표준 모델은 Pexels 무료 스톡 영상에서 추출한 익명 선수의 동작입니다";

// ── 실측 모션 로딩 ──────────────────────────────────────────────────────────
// standard_motion.json: {motions:{serve:{frames[{t,wlm[33][3],racket[3]}],times[7],phaseIdx[7],fps,source}}}
// 좌표는 골반 중심·몸통길이 1·y 아래(MediaPipe world 규약). 앱의 정규화 경로가 이 규약을 그대로 받는다.
let MEASURED = null;
export async function loadMeasuredMotion(url) {
  try {
    const res = await fetch(url || "./standard_motion.json", { cache: "no-store" });
    if (!res.ok) return false;
    const doc = await res.json();
    const out = {};
    for (const stroke of Object.keys(doc.motions || {})) {
      const m = doc.motions[stroke];
      if (!m || !m.frames || !m.frames.length) continue;
      out[stroke] = {
        frames: m.frames.map(f => ({
          t: f.t,
          wlm: (f.wlm || []).map(q => ({ x: q[0], y: q[1], z: q[2], visibility: 1 })),
          racket: f.racket ? { x: f.racket[0], y: f.racket[1], z: f.racket[2] } : null,
          face: null, ball: null
        })),
        times: m.times, phaseIdx: m.phaseIdx, fps: m.fps || 25, source: m.source || null
      };
    }
    MEASURED = Object.keys(out).length ? out : null;
    return !!MEASURED;
  } catch (e) {
    MEASURED = null;
    return false;
  }
}
export function measuredLoaded() { return !!MEASURED; }
export function motionSourceOf(stroke) { return (MEASURED && MEASURED[stroke]) ? "measured" : "synthetic"; }
export function motionMeta(stroke) { return (MEASURED && MEASURED[stroke]) ? MEASURED[stroke].source : null; }
export function badgeOf(stroke) { return motionSourceOf(stroke) === "measured" ? STD_BADGE_MEASURED : STD_BADGE_SYNTH; }
export function limitOf(stroke) { return motionSourceOf(stroke) === "measured" ? STD_LIMIT_MEASURED : STD_LIMIT_SYNTH; }
export function attributionOf(stroke) {
  const s = motionMeta(stroke);
  if (!s) return "";
  return "영상: Pexels · " + s.title + " · " + s.author + " (" + s.license + ")";
}

export const METRIC_INFO = {
  elbowImpact: { label: "타점 팔꿈치 각도", short: "팔꿈치 각도", unit: "°", dec: 0 },
  kneeImpact: { label: "타점 무릎 굴곡", short: "무릎 굴곡", unit: "°", dec: 0 },
  kneeTrophy: { label: "트로피 자세 무릎 굴곡", short: "트로피 무릎 굴곡", unit: "°", dec: 0 },
  sepLoad: { label: "백스윙 어깨-골반 회전차", short: "어깨-골반 회전차", unit: "°", dec: 0 },
  shoulderTurn: { label: "백스윙 어깨 회전", short: "어깨 회전", unit: "°", dec: 0 },
  trunkTilt: { label: "타점 몸통 기울기", short: "몸통 기울기", unit: "°", dec: 0 },
  wristHeight: { label: "타점 손목 높이(골반 기준)", short: "손목 높이", unit: "몸통길이", dec: 2 },
  weightShift: { label: "체중 이동(로딩→타점)", short: "체중 이동", unit: "몸통길이", dec: 2 },
  trunkTrophy: { label: "트로피 자세 몸통 기울기", short: "트로피 몸통", unit: "°", dec: 0 },
  shoulderElev: { label: "타점 어깨 거상", short: "어깨 거상", unit: "°", dec: 0 },
  // 3.4: 스매시 전용 라벨 — 스매시에는 '트로피 자세'가 없다(턴/로딩 자세로 부른다)
  smKneeLoad: { label: "스매시 턴 무릎 굴곡", short: "턴 무릎 굴곡", unit: "°", dec: 0 },
  smTrunkLoad: { label: "스매시 턴 몸통 기울기", short: "턴 몸통 기울기", unit: "°", dec: 0 }
};

const SRC = {
  // ---- 서브 (2024 메타분석 우선, 2003 연구는 연도를 밝혀 보조로만) ----
  sElbow: "임팩트 팔꿈치 굴곡 30.1±15.9°(이질성 큰 연구 제외 29.2±9.9°) = 관절각 149.9° — Jacquier-Bret & Gorce 2024, Front Sports Act Living, 27편 메타분석",
  sKneeTrophy: "트로피 앞무릎 64.5±9.7°, 뒷무릎 67.4±16.4° — Jacquier-Bret & Gorce 2024 (보조: Lambrich & Muehlbauer 2023)",
  sKneeImpact: "임팩트 앞무릎 굴곡 24±14° — Kovacs & Ellenbecker 2011; Jacquier-Bret & Gorce 2024",
  sSep: "상체-골반 회전 분리 30~50° — Jacquier-Bret & Gorce 2024; Lambrich & Muehlbauer 2023",
  sTrunkTrophy: "트로피 자세 몸통 기울기 25.0±7.1° — Jacquier-Bret & Gorce 2024",
  sTrunk: "임팩트 몸통 기울기: 메타분석 24±10°(Jacquier-Bret & Gorce 2024) · 보조로 Fleisig et al. 2003은 수평 위 48°(2003년 값)",
  sShoulderElev: "임팩트 어깨 거상 110.7±16.9°(제외 시 104.6±6.1°) — Jacquier-Bret & Gorce 2024 · 보조: Fleisig et al. 2003 팔 외전 101°",
  sWrist: "교재: 팔을 끝까지 뻗어 머리 위 높은 지점에서 타점 — 수치 범위는 합성 스켈레톤 기준 근사",
  sShift: "교재: 트로피 자세에서 앞발로 체중을 밀어 올림 — 수치 범위는 합성 모델 기준 근사(문헌 직접값 아님)",
  // ---- 포핸드 ----
  fElbow: "교재: 임팩트 때 팔을 거의 펴되 살짝 굽힘(관절각 140~160°) · 엘리트 측정 굴곡 60~70°(관절각 110~120°) — Pedro 2023; Landlinger 2010 (둘을 아우르는 범위)",
  fKnee: "임팩트 무릎 굴곡 약 32~33°(엘리트) — Seeley 2011; Pedro 2023 · 교재 권장 15~30°",
  fSep: "백스윙 끝 어깨-골반 회전차 20~30° — Landlinger 2010; Seeley 2011; Pedro 2023",
  fTurn: "백스윙 끝 어깨 정렬이 베이스라인과 거의 수직(약 90~110°) — Pedro 2023; Elliott 2006 리뷰",
  fTrunk: "교재: 임팩트로 갈수록 몸통을 살짝 숙여 공 위로 덮음 — 일반 코칭 기준(수치 근사)",
  fWrist: "교재: 타점은 골반~가슴 높이 사이 — 수치 범위는 합성 모델 기준 근사(골반 0, 어깨 1 몸통길이)",
  fShift: "교재: 로딩 뒤 앞발로 체중을 이동 — 수치 범위는 합성 모델 기준 근사",
  // ---- 백핸드 ----
  bElbow: "교재: 양손 백핸드 임팩트 시 양팔을 앞으로 뻗어 팔꿈치를 거의 폄 — 일반 코칭 기준",
  bKnee: "교재: 백스윙에서 무릎을 굽혔다가 임팩트에서 살짝 덜 굽은 채 앞으로 밀며 침 — 포핸드 문헌값 준용",
  bSep: "교재: 유닛턴으로 어깨를 돌려 골반과 20~30° 회전차를 만듦 — 포핸드 문헌값 준용(Landlinger 2010)",
  bTurn: "교재: 백스윙에서 어깨가 옆면을 가리킬 만큼 회전(약 90~110°) — Elliott 2006 리뷰; Pedro 2023 준용",
  bTrunk: "교재: 임팩트 때 상체를 살짝 숙여 공 위로 덮음 — 일반 코칭 기준(수치 근사)",
  bWrist: "교재: 타점은 골반~가슴 높이 — 수치 범위는 합성 모델 기준 근사(골반 0, 어깨 1 몸통길이)",
  bShift: "교재: 앞발로 체중을 실으며 공을 밀어침 — 수치 범위는 합성 모델 기준 근사",
  // ---- 발리 ----
  vElbow: "발리 임팩트 팔꿈치 관절각 132~160°(접촉 위치별 평균) — Chao et al. ISBS · 교재: 팔꿈치는 살짝 굽히고 단단하게",
  vKnee: "교재: 무릎을 굽힌 낮은 자세(아틀레틱 스탠스) 유지 — 일반 코칭 기준(수치 근사)",
  vTurn: "교재: 발리는 큰 백스윙 없이 어깨를 15~45°만 돌림 — 일반 코칭 기준",
  vSep: "발리 연구: 숙련자 백핸드 발리 어깨-골반 비틀림 약 19° — Katsumi et al. · 교재: 몸통 회전을 작게",
  vTrunk: "교재: 임팩트 때 상체를 살짝 숙여 공을 앞에서 받음 — 일반 코칭 기준(수치 근사)",
  vWrist: "교재: 타점은 가슴~어깨 높이 — 수치 범위는 합성 모델 기준 근사(골반 0, 어깨 1 몸통길이)",
  vShift: "교재: 스텝을 앞으로 밀며 체중을 싣는다 — 수치 범위는 합성 모델 기준 근사",
  // ---- 스매시 (3.4: 서브 스펙 재사용 중단 — 스매시 전용 라벨·설명. 수치 밴드는 머리 위 오버헤드 동작 연구(서브) 준용이며 스매시 단독 연구값은 아님을 명시) ----
  mShoulderElev: "스매시 타점 어깨 거상 — 머리 위 오버헤드 타점 기준. 서브 안정성 연구값(임팩트 어깨 거상 110.7±16.9°, Jacquier-Bret & Gorce 2024) 준용 · 스매시 단독 연구값 아님",
  mElbow: "스매시 타점 팔꿈치 굴곡 — 오버헤드 동작 연구값(서브 임팩트 굴곡 30.1±15.9° = 관절각 149.9°) 준용 · 스매시 단독 연구값 아님 (Jacquier-Bret & Gorce 2024)",
  mKneeLoad: "스매시 턴(로딩) 무릎 굴곡 — 머리 위로 넘기며 무릎을 굽혀 반동을 만드는 자세. 서브 트로피 무릎 굴곡 연구값(64.5±9.7°) 준용 · 스매시 단독 연구값 아님 (Jacquier-Bret & Gorce 2024)",
  mKneeImpact: "스매시 타점 무릎 굴곡 — 오버헤드 임팩트 앞무릎 굴곡 연구값(24±14°) 준용 (Kovacs & Ellenbecker 2011; Jacquier-Bret & Gorce 2024)",
  mSep: "스매시 백스윙 어깨-골반 회전차 — 상체-골반 회전 분리 25~55° (Jacquier-Bret & Gorce 2024; Lambrich & Muehlbauer 2023) 준용",
  mTrunkLoad: "스매시 턴(로딩) 몸통 기울기 — 뒤로 젖히며 공을 올려다보는 턴 자세. 오버헤드 트로피 몸통 기울기 연구값(25.0±7.1°) 준용 · 스매시 단독 연구값 아님 (Jacquier-Bret & Gorce 2024)",
  mTrunkTilt: "스매시 타점 몸통 기울기 — 임팩트 몸통 기울기 메타분석 24±10° (Jacquier-Bret & Gorce 2024) 준용",
  mWrist: "교재: 머리 위 가장 높은 지점에서 팔을 뻗어 내려찍는 타점 — 수치 범위는 오버헤드 타점 기준 근사",
  mShift: "교재: 턴에서 앞발로 체중을 실으며 내려찍는다 — 수치 범위는 합성 모델 기준 근사(문헌 직접값 아님)"
};

export const STANDARD = {
  // 2026-12-23 밴드 재보정 — 실측 기준 모션·실사 영상의 MediaPipe 측정과 대조해 확인된 불일치만 수정:
  //  · serve/smash elbowImpact lo 134→125        : 실측 기준 모션(standard_motion.json 서브) 132.2°가 하한 134° 밖(경계)이었음
  //  · serve/smash trunkTrophy·smTrunkLoad lo 17.9→5 : 실측 기준 모션의 트로피 몸통 기울기 6.9°가 문헌 밴드 17.9~32.1° 밖
  //  · forehand/backhand weightShift hi 0.25→0.45 : 실측 포핸드 영상(world_forehand, DILX 데모) 0.41이 상한 밖.
  //    원래 밴드는 합성 모델 기준 근사(0.15~0.19)여서 실사 측정과 안 맞았음(문헌 직접값 아님).
  //  (sepLoad·wristHeight의 포핸드 경계값은 국면(임팩트) 오검출 가능성이 커서 밴드를 바꾸지 않고 그대로 둠)
  forehand: {
    label: "포핸드",
    specs: [
      { k: "elbowImpact", lo: 120, hi: 160, src: SRC.fElbow },
      { k: "kneeImpact", lo: 15, hi: 40, src: SRC.fKnee },
      { k: "sepLoad", lo: 20, hi: 40, src: SRC.fSep },
      { k: "shoulderTurn", lo: 80, hi: 115, src: SRC.fTurn },
      { k: "trunkTilt", lo: 3, hi: 25, src: SRC.fTrunk },
      { k: "wristHeight", lo: 0.10, hi: 0.75, src: SRC.fWrist },
      { k: "weightShift", lo: 0.04, hi: 0.45, src: SRC.fShift }
    ]
  },
  backhand: {
    label: "백핸드",
    specs: [
      { k: "elbowImpact", lo: 135, hi: 170, src: SRC.bElbow },
      { k: "kneeImpact", lo: 15, hi: 40, src: SRC.bKnee },
      { k: "sepLoad", lo: 20, hi: 40, src: SRC.bSep },
      { k: "shoulderTurn", lo: 80, hi: 115, src: SRC.bTurn },
      { k: "trunkTilt", lo: 3, hi: 25, src: SRC.bTrunk },
      { k: "wristHeight", lo: 0.10, hi: 0.70, src: SRC.bWrist },
      { k: "weightShift", lo: 0.04, hi: 0.45, src: SRC.bShift }
    ]
  },
  serve: {
    label: "서브",
    specs: [
      { k: "shoulderElev", lo: 93.8, hi: 127.6, mean: 110.7, sd: 16.9, src: SRC.sShoulderElev },
      { k: "elbowImpact", lo: 125, hi: 170, mean: 149.9, sd: 15.9, src: SRC.sElbow },
      { k: "kneeTrophy", lo: 45, hi: 80, mean: 64.5, sd: 9.7, src: SRC.sKneeTrophy },
      { k: "kneeImpact", lo: 8, hi: 40, mean: 24, sd: 14, src: SRC.sKneeImpact },
      { k: "sepLoad", lo: 25, hi: 55, src: SRC.sSep },
      { k: "trunkTrophy", lo: 5, hi: 32.1, mean: 25.0, sd: 7.1, src: SRC.sTrunkTrophy },
      { k: "trunkTilt", lo: 20, hi: 45, mean: 24, sd: 10, src: SRC.sTrunk },
      { k: "wristHeight", lo: 1.35, hi: 2.05, src: SRC.sWrist },
      { k: "weightShift", lo: 0.04, hi: 0.25, src: SRC.sShift }
    ]
  },
  volley: {
    label: "발리",
    specs: [
      { k: "elbowImpact", lo: 130, hi: 160, src: SRC.vElbow },
      { k: "kneeImpact", lo: 20, hi: 45, src: SRC.vKnee },
      { k: "shoulderTurn", lo: 15, hi: 50, src: SRC.vTurn },
      { k: "sepLoad", lo: 5, hi: 30, src: SRC.vSep },
      { k: "trunkTilt", lo: 3, hi: 25, src: SRC.vTrunk },
      { k: "wristHeight", lo: 0.45, hi: 1.05, src: SRC.vWrist },
      { k: "weightShift", lo: 0.04, hi: 0.25, src: SRC.vShift }
    ]
  }
};

// 3.2: 7종 1:1 스윙 선택 — 판정 키도 7종 id(서브 v4.2 · 스윙 v2.3과 같은 id)를 쓴다.
//  · fh = 포핸드 · bh2/bh1 = 투핸드/원핸드 백(백핸드 교재 기준) · serve = 서브 ·
//    fhv/bhv = 포핸드/백핸드 발리(발리 교재 기준) · sm = 스매시(3.4: 스매시 전용 스펙·라벨 — '트로피 자세' 라벨 제거)
export const STROKE_BASE = { fh: "forehand", bh2: "backhand", bh1: "backhand", serve: "serve", fhv: "volley", bhv: "volley", sm: "smash", fhs: "forehand", bhs: "backhand" };
STANDARD.fh = { label: "포핸드", base: "forehand", specs: STANDARD.forehand.specs };
STANDARD.bh2 = { label: "투핸드 백", base: "backhand", specs: STANDARD.backhand.specs };
STANDARD.bh1 = { label: "원핸드 백", base: "backhand", specs: STANDARD.backhand.specs };
STANDARD.fhv = { label: "포핸드 발리", base: "volley", specs: STANDARD.volley.specs };
STANDARD.bhv = { label: "백핸드 발리", base: "volley", specs: STANDARD.volley.specs };
// 3.4: 스매시 전용 스펙 — 서브의 '트로피 자세 무릎/몸통' 라벨을 쓰지 않는다.
//  · smKneeLoad / smTrunkLoad = 턴(로딩) 프레임에서 잰 스매시 전용 지표(라벨 '스매시 턴 …')
//  · 수치 밴드는 머리 위 오버헤드 동작 연구(서브) 준용 — 스매시 단독 연구값은 없음을 근거에 명시
STANDARD.smash = {
  label: "스매시",
  specs: [
    { k: "shoulderElev", lo: 93.8, hi: 127.6, mean: 110.7, sd: 16.9, src: SRC.mShoulderElev },
    { k: "elbowImpact", lo: 125, hi: 170, mean: 149.9, sd: 15.9, src: SRC.mElbow },
    { k: "smKneeLoad", lo: 45, hi: 80, mean: 64.5, sd: 9.7, src: SRC.mKneeLoad },
    { k: "kneeImpact", lo: 8, hi: 40, mean: 24, sd: 14, src: SRC.mKneeImpact },
    { k: "sepLoad", lo: 25, hi: 55, src: SRC.mSep },
    { k: "smTrunkLoad", lo: 5, hi: 32.1, mean: 25.0, sd: 7.1, src: SRC.mTrunkLoad },
    { k: "trunkTilt", lo: 20, hi: 45, mean: 24, sd: 10, src: SRC.mTrunkTilt },
    { k: "wristHeight", lo: 1.35, hi: 2.05, src: SRC.mWrist },
    { k: "weightShift", lo: 0.04, hi: 0.25, src: SRC.mShift }
  ]
};
STANDARD.sm = { label: "스매시", base: "smash", specs: STANDARD.smash.specs };
// 3.13: 슬라이스 2종 — 3D 표준(합성)은 따로 있고, 점수 기준·단계 이름은 포핸드/백핸드 가족을 그대로 쓴다.
//   실제 슬라이스 모캡이 없는 합성 표준이라 지표 한계는 뷰어의 크레딧·정보 문구에 명시한다.
STANDARD.fhs = { label: "포핸드 슬라이스", base: "forehand", specs: STANDARD.forehand.specs, slice: true, synthetic: true };
STANDARD.bhs = { label: "백핸드 슬라이스", base: "backhand", specs: STANDARD.backhand.specs, slice: true, synthetic: true };

export function specOf(stroke, key) {
  const s = STANDARD[stroke]; if (!s) return null;
  for (const x of s.specs) if (x.k === key) return x;
  return null;
}
export function specMid(sp) { return (sp.lo + sp.hi) / 2; }

// 판정 밴드: 문헌 평균±SD가 있으면 **기존 교재 범위와 넓은 쪽(합집합)**을 쓴다.
// (좁아져서 점수가 갑자기 떨어지는 회귀를 막고, 어느 쪽을 썼는지 표에 표시한다)
export function bandOf(sp) {
  if (!sp || !isFinite(sp.mean) || !isFinite(sp.sd)) {
    return { lo: sp.lo, hi: sp.hi, from: "교재 기준" };
  }
  const a = sp.mean - sp.sd, b = sp.mean + sp.sd;
  const lo = Math.min(sp.lo, a), hi = Math.max(sp.hi, b);
  const eps = 1e-6;
  const from = (Math.abs(lo - a) < eps && Math.abs(hi - b) < eps) ? "선수 평균±SD"
    : (Math.abs(lo - sp.lo) < eps && Math.abs(hi - sp.hi) < eps) ? "교재 기준" : "둘 합침";
  return { lo: lo, hi: hi, from: from, mean: sp.mean, sd: sp.sd };
}

// ---------------------------------------------------------------------------
// 표준 인체 리그 + 2본 IK 자세 생성기 (2026-12-17, 1.2에서 다시 씀)
//
// 1.1까지는 "관절 각도"를 키프레임에 직접 적고 좌표를 역산해 이었다. 그래서
//   - 세그먼트 길이가 자세마다 달라지고(팔이 몸에 붙거나 어깨가 벌어짐)
//   - 몸통 회전·비틀림이 한 덩어리로만 표현되어 서브가 어색했다.
// 1.2는 사람 골격 리그(세그먼트 길이·어깨/골반 폭·관절 가동 범위)를 세우고,
// 각 단계의 목표를 **손목·라켓 헤드·발·골반의 목표 위치 + 몸통 방향**으로 두고
// 2본 IK(어깨–팔꿈치–손목, 골반–무릎–발목)로 자세를 푼다.
// 해가 없으면(목표가 닿지 않거나 관절 한계 밖) 관절 제약 안의 최근접 자세로 폴백하고
// 잔차(residual)를 반환해 검증에서 확인한다.
//
// 좌표 규약
//  - 리그 내부: y-위, 미터, 원점 = 골반 중심(y=0.93 부근에서 시작)
//  - 내보낼 때 MediaPipe world 규약으로 변환: 원점=골반 중심, y 뒤집기(아래 +)
// ---------------------------------------------------------------------------
import { IDX, sub, add, mul, dot, len, norm, angleDeg } from "./geom.js";

const D2R = Math.PI / 180;

// ── 리그 정의 (175cm 성인 비율, 미터) ─────────────────────────────────────
export const RIG = {
  height: 1.75,
  hipW: 0.28,          // 골반 폭
  shW: 0.40,           // 어깨 폭
  pelvisH: 0.20,       // 골반 중심 → 요추
  chestH: 0.25,        // 요추 → 흉추(어깨 높이)
  clavicle: 0.05,      // 흉추 → 어깨 중심
  neckH: 0.10,
  headR: 0.105,
  upper: 0.30, fore: 0.26, hand: 0.09,
  thigh: 0.45, shin: 0.43, ankleH: 0.08,
  racketLen: 0.68
};

// ── 관절 가동 범위(관절각, 180° = 완전 신전) ──────────────────────────────
export const JOINT_LIMITS = {
  elbow: [15, 178],   // 팔꿈치: 15°(완전 굽힘) ~ 178°(거의 폄)
  knee: [25, 180],    // 무릎
  hip: [-25, 130],
  lumbarTwist: 45,    // 요추 비틀림 한계(도)
  chestTwist: 60      // 흉추 비틀림 한계(도)
};

const UP = { x: 0, y: 1, z: 0 };

// 관절각 θ(도)에 해당하는 두 뼈 끝 사이 거리
function distForAngle(a, b, deg) {
  const c = Math.cos(Math.max(0.1, Math.min(179.9, deg)) * D2R);
  return Math.sqrt(Math.max(1e-9, a * a + b * b - 2 * a * b * c));
}
// 거리 d에 해당하는 관절각(도)
export function angleForDist(a, b, d) {
  const c = (a * a + b * b - d * d) / (2 * a * b);
  return Math.acos(Math.max(-1, Math.min(1, c))) / D2R;
}

// 2본 IK. root에서 target으로. joint는 pole 방향으로 굽는다.
// 반환 {joint, end, residual, clamped, angle}
export function ik2(root, target, a, b, pole, limits) {
  const v = sub(target, root);
  const d0 = len(v);
  const dir = d0 > 1e-6 ? mul(v, 1 / d0) : { x: 0, y: 1, z: 0 };
  const lim = limits || [0, 180];
  const dByMaxAngle = distForAngle(a, b, lim[1]); // 가장 편 때 → 가장 먼 거리
  const dByMinAngle = distForAngle(a, b, lim[0]); // 가장 굽었을 때 → 가장 가까운 거리
  let d = d0, clamped = false;
  const maxD = Math.min((a + b) * 0.9995, dByMaxAngle);
  const minD = Math.max(Math.abs(a - b) + 1e-4, dByMinAngle);
  if (d > maxD) { d = maxD; clamped = true; }
  if (d < minD) { d = minD; clamped = true; }
  const x = (a * a - b * b + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, a * a - x * x));
  let p = sub(pole, mul(dir, dot(pole, dir)));
  if (len(p) < 1e-6) p = { x: 0, y: 0, z: 1 };
  p = norm(p);
  const joint = add(root, add(mul(dir, x), mul(p, h)));
  const end = add(root, mul(dir, d));
  return { joint: joint, end: end, residual: len(sub(target, end)), clamped: clamped, angle: angleForDist(a, b, d) };
}

// 몸통 좌표계(골반 yaw, 흉추 twist, 앞숙임 lean, 옆굽힘 side)
function torsoAxes(pelvisYawDeg, twistDeg, leanDeg, sideDeg) {
  const yawP = pelvisYawDeg * D2R;
  const yawC = (pelvisYawDeg + twistDeg) * D2R;
  const Fp = { x: Math.cos(yawP), y: 0, z: Math.sin(yawP) };
  const Rp = { x: -Math.sin(yawP), y: 0, z: Math.cos(yawP) };
  const Fc0 = { x: Math.cos(yawC), y: 0, z: Math.sin(yawC) };
  const Rc0 = { x: -Math.sin(yawC), y: 0, z: Math.cos(yawC) };
  const lean = leanDeg * D2R, side = sideDeg * D2R;
  let Up = norm(add(mul(UP, Math.cos(lean)), mul(Fc0, Math.sin(lean))));
  const Fc = norm(sub(mul(Fc0, Math.cos(lean)), mul(UP, Math.sin(lean))));
  if (side) Up = norm(add(mul(Up, Math.cos(side)), mul(Rc0, Math.sin(side))));
  return { Fp: Fp, Rp: Rp, UpP: UP, Fc: Fc, Rc: Rc0, Up: Up };
}
// 흉추 좌표계의 지역 벡터 [R, Up, F] → 월드
function localToWorld(v, ax) {
  return add(add(mul(ax.Rc, v[0]), mul(ax.Up, v[1])), mul(ax.Fc, v[2]));
}
// 벡터를 축 둘레로 deg만큼 돌린다(로드리게스 공식)
function cross(a, b) {
  return { x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x };
}
function rotateAxis(v, axis, deg) {
  const a = deg * D2R, c = Math.cos(a), s = Math.sin(a);
  const k = norm(axis);
  return add(add(mul(v, c), mul(cross(k, v), s)), mul(k, dot(k, v) * (1 - c)));
}

// 키프레임 1개 → 33점 자세(MediaPipe world) + 라켓 헤드 + 공
// k: {hip:[x,y,z], yaw, twist, lean, side, wristR, poleR, wristL, poleL, racket:[dx,dy,dz],
//     face:[nx,ny,nz], footL:[x,z], footR:[x,z], footYaw:[degL,degR], stanceY}
function buildPose(k, info) {
  const ax = torsoAxes(k.yaw, k.twist, k.lean, k.side || 0);
  const hipC = { x: k.hip[0], y: k.hip[1], z: k.hip[2] };
  // 골반(요추)도 앞숙임의 45%만큼 기울인다 — 서브 임팩트처럼 몸통을 크게 숙일 때
  // 골반만 수직으로 두면 몸통 기울기가 실제보다 작게 나온다.
  const pelvisLean = (k.lean || 0) * 0.45 * D2R;
  const UpPelvis = norm(add(mul(ax.UpP, Math.cos(pelvisLean)), mul(ax.Fc, Math.sin(pelvisLean))));
  const lumbar = add(hipC, mul(UpPelvis, RIG.pelvisH));
  const chestTop = add(lumbar, mul(ax.Up, RIG.chestH));
  const shC = add(chestTop, mul(ax.Up, RIG.clavicle));
  const shL = sub(shC, mul(ax.Rc, RIG.shW / 2));
  const shR = add(shC, mul(ax.Rc, RIG.shW / 2));
  const hipL = sub(hipC, mul(ax.Rp, RIG.hipW / 2));
  const hipR = add(hipC, mul(ax.Rp, RIG.hipW / 2));

  let maxResidual = 0, clamped = 0;
  const p = new Array(33);

  // ── 팔: 손목 목표 위치(흉추 좌표계) → IK ──
  function arm(sh, wristLocal, poleLocal) {
    const target = add(sh, localToWorld(wristLocal, ax));
    const pole = norm(localToWorld(poleLocal, ax));
    const r = ik2(sh, target, RIG.upper, RIG.fore, pole, JOINT_LIMITS.elbow);
    if (r.residual > maxResidual) maxResidual = r.residual;
    if (r.clamped) clamped++;
    return r;
  }
  const aR = arm(shR, k.wristR, k.poleR);
  const aL = arm(shL, k.wristL, k.poleL);

  // 손 랜드마크: 손목 → 라켓/손 방향으로 조금
  function handPts(wrist, elbow) {
    const d = norm(sub(wrist, elbow));
    const side = norm(sub(wrist, { x: wrist.x, y: wrist.y + 1, z: wrist.z }));
    return {
      idx: add(wrist, mul(d, RIG.hand)),
      pinky: add(add(wrist, mul(d, RIG.hand * 0.8)), mul(side, 0.02)),
      thumb: add(add(wrist, mul(d, RIG.hand * 0.45)), mul(side, -0.025))
    };
  }
  const hR = handPts(aR.end, aR.joint), hL = handPts(aL.end, aL.joint);

  // ── 다리: 발목 고정, 무릎은 앞으로 ──
  function leg(hip, footXZ, footYawDeg) {
    const ank = { x: footXZ[0], y: RIG.ankleH, z: footXZ[1] };
    const pole = localToWorld([0, 0.1, 1], ax);
    const r = ik2(hip, ank, RIG.thigh, RIG.shin, pole, JOINT_LIMITS.knee);
    if (r.residual > maxResidual) maxResidual = r.residual;
    if (r.clamped) clamped++;
    const fy = footYawDeg * D2R;
    const fd = { x: Math.cos(fy), y: 0, z: Math.sin(fy) };
    return {
      knee: r.joint, ankle: r.end,
      heel: { x: ank.x - fd.x * 0.07, y: 0.025, z: ank.z - fd.z * 0.07 },
      toe: { x: ank.x + fd.x * 0.15, y: 0.025, z: ank.z + fd.z * 0.15 }
    };
  }
  const facingDeg = k.yaw;
  const legL = leg(hipL, k.footL, (k.footYaw ? k.footYaw[0] : facingDeg + 12));
  const legR = leg(hipR, k.footR, (k.footYaw ? k.footYaw[1] : facingDeg - 12));

  // ── 머리: 흉추 좌표계 기준 ──
  const neckTop = add(shC, mul(ax.Up, RIG.neckH));
  const headC = add(neckTop, mul(ax.Up, RIG.headR * 1.35));
  // 머리는 흉추 좌표계 위에서 고개 돌림(yaw)·끄덕임(pitch)을 따로 준다
  const hYaw = (k.head ? k.head[0] : 0) * D2R, hPitch = (k.head ? k.head[1] : 0) * D2R;
  const hx = v => {
    let w = localToWorld(v, ax);
    if (hYaw) w = rotateAxis(w, ax.Up, hYaw / D2R);
    if (hPitch) w = rotateAxis(w, ax.Rc, hPitch / D2R);
    return add(headC, w);
  };

  p[IDX.nose] = hx([0, -0.01, 0.095]);
  p[IDX.leyeI] = hx([-0.018, 0.035, 0.075]);
  p[IDX.leye] = hx([-0.032, 0.035, 0.07]);
  p[IDX.leyeO] = hx([-0.045, 0.033, 0.055]);
  p[IDX.reyeI] = hx([0.018, 0.035, 0.075]);
  p[IDX.reye] = hx([0.032, 0.035, 0.07]);
  p[IDX.reyeO] = hx([0.045, 0.033, 0.055]);
  p[IDX.lear] = hx([-0.078, 0.01, 0]);
  p[IDX.rear] = hx([0.078, 0.01, 0]);
  p[IDX.mouthL] = hx([-0.02, -0.05, 0.085]);
  p[IDX.mouthR] = hx([0.02, -0.05, 0.085]);

  p[IDX.lsh] = shL; p[IDX.rsh] = shR;
  p[IDX.lhip] = hipL; p[IDX.rhip] = hipR;
  p[IDX.lel] = aL.joint; p[IDX.lwr] = aL.end; p[IDX.lidx] = hL.idx; p[IDX.lpinky] = hL.pinky; p[IDX.lthumb] = hL.thumb;
  p[IDX.rel] = aR.joint; p[IDX.rwr] = aR.end; p[IDX.ridx] = hR.idx; p[IDX.rpinky] = hR.pinky; p[IDX.rthumb] = hR.thumb;
  p[IDX.lkn] = legL.knee; p[IDX.lan] = legL.ankle; p[IDX.lheel] = legL.heel; p[IDX.lfoot] = legL.toe;
  p[IDX.rkn] = legR.knee; p[IDX.ran] = legR.ankle; p[IDX.rheel] = legR.heel; p[IDX.rfoot] = legR.toe;

  // 라켓: 손목에서 뻗는다. 방향은 **전완 축**을 기본으로 하고 키프레임 방향을 35%만 섞는다
  // (키프레임 방향만 쓰면 라켓이 몸과 따로 노는 것처럼 보였다).
  const grip = (k.grip === "L") ? aL.end : aR.end;
  const foreDir = norm(sub(grip, (k.grip === "L") ? aL.joint : aR.joint));
  const kfDir = norm(localToWorld(k.racket, ax));
  let racketDirW = norm(add(mul(foreDir, 0.30), mul(kfDir, 0.70)));
  if (len(racketDirW) < 0.5) racketDirW = kfDir;
  const racketHead = add(grip, mul(racketDirW, RIG.racketLen));
  const racketFace = norm(localToWorld(k.face || [0, 0, 1], ax));

  // MediaPipe world 규약으로: 골반 중심, y 뒤집기
  const out = new Array(33);
  for (let i = 0; i < 33; i++) {
    const q = p[i] || { x: 0, y: 0, z: 0 };
    out[i] = { x: q.x - hipC.x, y: -(q.y - hipC.y), z: q.z - hipC.z, visibility: 1 };
  }
  const conv = q => ({ x: q.x - hipC.x, y: -(q.y - hipC.y), z: q.z - hipC.z });
  const res = { wlm: out, racket: conv(racketHead), face: racketFace, ball: null,
                residual: maxResidual, clamped: clamped };
  if (info && info.ball) res.ball = conv(info.ball);
  return res;
}

// 키프레임 섞기(모든 목표가 위치·각도이므로 성분별 선형 보간 + 최소저크)
function lerp(a, b, f) { return a + (b - a) * f; }
function lerpArr3(a, b, f) { return [lerp(a[0], b[0], f), lerp(a[1], b[1], f), lerp(a[2], b[2], f)]; }
// 목표 "위치"는 어깨 기준 벡터이므로, 방향은 구면보간하고 거리만 선형보간한다.
// (성분별 선형보간은 어깨 가까이를 지나가 팔꿈치가 순간적으로 접히는 원인이 된다)
function slerpArr3(a, b, f) {
  const A = { x: a[0], y: a[1], z: a[2] }, B = { x: b[0], y: b[1], z: b[2] };
  const la = len(A), lb = len(B);
  if (la < 1e-6 || lb < 1e-6) return lerpArr3(a, b, f);
  const ua = mul(A, 1 / la), ub = mul(B, 1 / lb);
  const d = Math.max(-1, Math.min(1, dot(ua, ub)));
  const ang = Math.acos(d);
  let dir;
  if (ang < 1e-4) dir = norm(add(mul(ua, 1 - f), mul(ub, f)));
  else {
    const sn = Math.sin(ang);
    dir = add(mul(ua, Math.sin((1 - f) * ang) / sn), mul(ub, Math.sin(f * ang) / sn));
  }
  const r = lerp(la, lb, f);
  return [dir.x * r, dir.y * r, dir.z * r];
}
function lerpKF(a, b, f) {
  return {
    hip: lerpArr3(a.hip, b.hip, f),
    yaw: lerp(a.yaw, b.yaw, f), twist: lerp(a.twist, b.twist, f),
    lean: lerp(a.lean, b.lean, f), side: lerp(a.side || 0, b.side || 0, f),
    wristR: slerpArr3(a.wristR, b.wristR, f), wristL: slerpArr3(a.wristL, b.wristL, f),
    poleR: lerpArr3(a.poleR, b.poleR, f), poleL: lerpArr3(a.poleL, b.poleL, f),
    racket: slerpArr3(a.racket, b.racket, f),
    face: lerpArr3(a.face || [0, 0, 1], b.face || [0, 0, 1], f),
    footL: [lerp(a.footL[0], b.footL[0], f), lerp(a.footL[1], b.footL[1], f)],
    footR: [lerp(a.footR[0], b.footR[0], f), lerp(a.footR[1], b.footR[1], f)],
    footYaw: [lerp((a.footYaw || [0, 0])[0], (b.footYaw || [0, 0])[0], f),
              lerp((a.footYaw || [0, 0])[1], (b.footYaw || [0, 0])[1], f)],
    head: [lerp((a.head || [0, 0])[0], (b.head || [0, 0])[0], f),
           lerp((a.head || [0, 0])[1], (b.head || [0, 0])[1], f)],
    grip: a.grip || b.grip || "R"
  };
}
// 최소저크(quintic): 위치·각도 목표를 부드럽게 잇는다(가속도가 양 끝에서 0)
function quintic(f) { const t = Math.max(0, Math.min(1, f)); return t * t * t * (10 - 15 * t + 6 * t * t); }

// ---- 7국면 키프레임: [ready, start, load, drop, impact, follow, finish] ----
// 손목 목표는 "어깨 기준 흉추 좌표계 [오른쪽, 위, 앞]" 위치다(각속도가 아니라 위치로 지정 → IK가 관절각을 푼다).
const FOOT_FH = [[0.10, -0.13], [-0.10, 0.13]];   // [x(앞), z(옆)] — 왼발 앞, 오른발 뒤
const FOOT_SV = [[0.14, -0.14], [-0.04, 0.14]];   // 서브: 왼발 앞, 오른발 뒤(플랫폼)
const FOOT_VL = [[0.06, -0.14], [0.06, 0.14]];    // 발리: 나란히

const KF = {
  forehand: [
    { hip: [0, 0.930, 0], yaw: 0, twist: 0, lean: 8,
      wristR: [0.10, -0.30, 0.30], poleR: [0.3, -0.7, 0.1], wristL: [-0.10, -0.30, 0.30], poleL: [-0.3, -0.7, 0.1],
      racket: [0.15, 0.75, 0.64], face: [1, 0, 0], footL: FOOT_FH[0], footR: FOOT_FH[1], footYaw: [12, -12] },
    { hip: [-0.02, 0.922, 0], yaw: 30, twist: 30, lean: 10,
      wristR: [0.02, -0.18, -0.16], poleR: [0.4, -0.6, -0.1], wristL: [-0.05, -0.28, 0.24], poleL: [-0.4, -0.6, 0.1],
      racket: [0.35, 0.70, 0.60], face: [0.6, 0, 0.8], footL: FOOT_FH[0], footR: FOOT_FH[1], footYaw: [12, -12] },
    { hip: [-0.035, 0.900, -0.01], yaw: 60, twist: 30, lean: 13,
      wristR: [0.05, -0.02, -0.30], poleR: [0.4, -0.7, -0.2], wristL: [-0.12, -0.20, 0.26], poleL: [-0.5, -0.6, 0.1],
      racket: [0.55, 0.55, -0.63], face: [0.5, 0.2, 0.8], footL: FOOT_FH[0], footR: FOOT_FH[1], footYaw: [12, -12] },
    { hip: [0.005, 0.906, 0], yaw: 42, twist: 16, lean: 14,
      wristR: [0.10, -0.24, 0.02], poleR: [0.5, -0.8, 0.0], wristL: [-0.16, -0.26, 0.22], poleL: [-0.5, -0.6, 0.1],
      racket: [0.30, 0.18, 0.94], face: [0, 1, 0], footL: FOOT_FH[0], footR: FOOT_FH[1], footYaw: [12, -12] },
    { hip: [0.060, 0.918, 0], yaw: 10, twist: -26, lean: 13,
      wristR: [0.19, -0.09, 0.46], poleR: [0.5, -0.85, 0.0], wristL: [-0.22, -0.34, 0.24], poleL: [-0.6, -0.6, 0.1],
      racket: [0.02, 0.72, 0.69], face: [0, -0.25, 1], footL: FOOT_FH[0], footR: FOOT_FH[1], footYaw: [12, -12] },
    { hip: [0.090, 0.920, 0], yaw: -6, twist: -20, lean: 10,
      wristR: [-0.10, 0.12, 0.34], poleR: [0.3, -0.3, -0.2], wristL: [-0.30, -0.20, 0.18], poleL: [-0.6, -0.6, 0.1],
      racket: [-0.55, 0.72, 0.42], face: [0.3, 0, 1], footL: FOOT_FH[0], footR: FOOT_FH[1], footYaw: [12, -12] },
    { hip: [0.090, 0.925, 0], yaw: -22, twist: -22, lean: 8,
      wristR: [-0.26, 0.20, 0.10], poleR: [0.2, -0.2, -0.3], wristL: [-0.30, -0.26, 0.10], poleL: [-0.6, -0.6, 0.1],
      racket: [-0.80, 0.55, 0.22], face: [0, 0, 1], footL: FOOT_FH[0], footR: FOOT_FH[1], footYaw: [12, -12] }
  ],
  backhand: [
    { hip: [0, 0.930, 0], yaw: 0, twist: 0, lean: 8,
      wristR: [0.10, -0.30, 0.30], poleR: [0.3, -0.7, 0.1], wristL: [-0.10, -0.30, 0.30], poleL: [-0.3, -0.7, 0.1],
      racket: [0.15, 0.75, 0.64], face: [1, 0, 0], footL: FOOT_FH[0], footR: FOOT_FH[1], footYaw: [12, -12] },
    { hip: [-0.01, 0.922, 0], yaw: 30, twist: 25, lean: 10,
      wristR: [-0.16, -0.12, 0.10], poleR: [0.4, -0.6, 0.0], wristL: [-0.26, -0.16, 0.16], poleL: [-0.5, -0.6, 0.0],
      racket: [-0.32, 0.80, 0.30], face: [0, 0, 1], footL: FOOT_FH[0], footR: FOOT_FH[1], footYaw: [12, -12] },
    { hip: [-0.035, 0.900, -0.01], yaw: 60, twist: 30, lean: 13,
      wristR: [-0.26, -0.06, 0.10], poleR: [0.3, -0.7, 0.0], wristL: [-0.30, -0.10, 0.22], poleL: [-0.6, -0.5, 0.1],
      racket: [-0.36, 0.82, -0.24], face: [0, 0.3, 1], footL: FOOT_FH[0], footR: FOOT_FH[1], footYaw: [12, -12] },
    { hip: [0.0, 0.906, 0], yaw: 40, twist: 20, lean: 14,
      wristR: [-0.20, -0.22, 0.26], poleR: [0.4, -0.7, 0.0], wristL: [-0.30, -0.22, 0.28], poleL: [-0.6, -0.5, 0.1],
      racket: [-0.42, -0.46, 0.34], face: [0, 0.5, 1], footL: FOOT_FH[0], footR: FOOT_FH[1], footYaw: [12, -12] },
    { hip: [0.055, 0.912, 0], yaw: -2, twist: 12, lean: 15,
      wristR: [-0.12, -0.20, 0.47], poleR: [0.3, -0.8, 0.0], wristL: [-0.30, -0.30, 0.30], poleL: [-0.6, -0.6, 0.1],
      racket: [-0.20, 0.55, 0.81], face: [0, -0.3, 1], footL: FOOT_FH[0], footR: FOOT_FH[1], footYaw: [12, -12] },
    { hip: [0.080, 0.918, 0], yaw: -16, twist: 18, lean: 10,
      wristR: [0.02, -0.02, 0.40], poleR: [0.4, -0.6, 0.0], wristL: [-0.26, -0.30, 0.24], poleL: [-0.6, -0.6, 0.1],
      racket: [0.30, 0.72, 0.62], face: [0.4, 0, 1], footL: FOOT_FH[0], footR: FOOT_FH[1], footYaw: [12, -12] },
    { hip: [0.080, 0.922, 0], yaw: -28, twist: 22, lean: 8,
      wristR: [0.18, 0.10, 0.30], poleR: [0.5, -0.5, 0.0], wristL: [-0.18, -0.26, 0.16], poleL: [-0.6, -0.6, 0.1],
      racket: [0.62, 0.72, 0.30], face: [0.5, 0, 1], footL: FOOT_FH[0], footR: FOOT_FH[1], footYaw: [12, -12] }
  ],
  serve: [
    // ready — 토스 전, 라켓은 앞 아래
    { hip: [0, 0.940, 0], yaw: 0, twist: 0, lean: 6,
      wristR: [0.16, -0.20, 0.30], poleR: [0.4, -0.7, 0.1], wristL: [0.10, -0.22, 0.30], poleL: [-0.3, -0.7, 0.1],
      racket: [0.10, 0.88, 0.42], face: [1, 0, 0], head: [8, -4],
      footL: FOOT_SV[1], footR: FOOT_SV[0], footYaw: [10, -10] },
    // start — 토스 손이 올라가고 라켓팔이 뒤로 감긴다
    { hip: [-0.01, 0.918, 0], yaw: 22, twist: 12, lean: 9,
      wristR: [0.16, 0.02, -0.30], poleR: [0.55, -0.35, -0.60], wristL: [0.12, 0.40, 0.14], poleL: [-0.35, -0.1, 0.25],
      racket: [0.35, 0.70, -0.62], face: [0.8, 0, 0.6], head: [24, -8],
      footL: FOOT_SV[1], footR: FOOT_SV[0], footYaw: [10, -10] },
    // load(트로피) — 앞무릎 64.5°·뒷무릎 67.4°·몸통 25°(Jacquier-Bret & Gorce 2024).
    // 라켓 어깨는 외회전해 헤드가 등 뒤 위로, 토스 손은 정점에서 공을 놓는다.
    { hip: [-0.02, 0.792, -0.02], yaw: 62, twist: 32, lean: 25,
      wristR: [0.02, 0.30, -0.24], poleR: [0.85, 0.10, -0.30], wristL: [0.06, 0.52, 0.06], poleL: [-0.30, 0.20, 0.40],
      racket: [0.16, 0.80, -0.58], face: [0.55, 0.25, 0.7], head: [46, -12],
      footL: FOOT_SV[1], footR: FOOT_SV[0], footYaw: [10, -10] },
    // drop(라켓 로우 포인트) — 어깨 외회전 130°(같은 메타분석), 헤드는 등 뒤 아래로
    { hip: [-0.015, 0.786, -0.01], yaw: 50, twist: 18, lean: 20,
      wristR: [0.04, 0.38, -0.26], poleR: [0.90, 0.35, -0.25], wristL: [0.10, 0.44, 0.16], poleL: [-0.40, 0.10, 0.30],
      racket: [0.10, -0.72, -0.68], face: [0.6, 0.2, 0.7], head: [40, -10],
      footL: FOOT_SV[1], footR: FOOT_SV[0], footYaw: [10, -10] },
    // ball impact — 어깨 거상 110.7°·팔꿈치 굴곡 30.1°(같은 메타분석).
    // 토스한 팔은 **접혀 몸 쪽으로 내려온다**(옆으로 뻗지 않는다).
    { hip: [0.055, 0.906, 0], yaw: 26, twist: -16, lean: 28,
      wristR: [0.02, 0.50, 0.20], poleR: [0.50, 0.20, -0.50], wristL: [-0.16, -0.34, 0.30], poleL: [-0.15, -0.85, -0.15],
      racket: [0.04, 0.97, 0.22], face: [0, 0.15, 1], head: [30, -6],
      footL: FOOT_SV[1], footR: FOOT_SV[0], footYaw: [10, -10] },
    { hip: [0.055, 0.918, 0], yaw: 28, twist: -18, lean: 30,
      wristR: [0.05, 0.52, 0.18], poleR: [0.4, 0.3, -0.6], wristL: [0.02, 0.22, 0.30], poleL: [-0.5, 0.1, 0.3],
      racket: [0.05, 0.98, 0.16], face: [0, 0.2, 1], footL: FOOT_SV[1], footR: FOOT_SV[0], footYaw: [10, -10] },
    { hip: [0.075, 0.912, 0], yaw: -2, twist: -20, lean: 22,
      wristR: [-0.16, 0.10, 0.34], poleR: [0.30, -0.20, -0.40], wristL: [-0.24, -0.44, 0.10], poleL: [-0.10, -0.90, 0.00],
      racket: [-0.70, 0.60, 0.38], face: [0.4, 0, 1], head: [6, 0],
      footL: FOOT_SV[1], footR: FOOT_SV[0], footYaw: [10, -10] },
    { hip: [0.085, 0.908, 0], yaw: -22, twist: -20, lean: 16,
      wristR: [-0.30, -0.12, 0.20], poleR: [0.20, -0.30, -0.30], wristL: [-0.26, -0.48, 0.04], poleL: [-0.10, -0.90, 0.00],
      racket: [-0.85, 0.30, 0.42], face: [0.3, 0, 1], head: [-4, 0],
      footL: FOOT_SV[1], footR: FOOT_SV[0], footYaw: [10, -10] }
  ],
  volley: [
    { hip: [0, 0.900, 0], yaw: 0, twist: 0, lean: 12,
      wristR: [0.20, -0.14, 0.34], poleR: [0.4, -0.7, 0.0], wristL: [-0.20, -0.14, 0.34], poleL: [-0.4, -0.7, 0.0],
      racket: [0.10, 0.72, 0.68], face: [1, 0, 0], footL: FOOT_VL[0], footR: FOOT_VL[1], footYaw: [6, -6] },
    { hip: [0, 0.898, 0], yaw: 12, twist: 8, lean: 11,
      wristR: [0.22, -0.10, 0.20], poleR: [0.4, -0.7, 0.0], wristL: [-0.14, -0.12, 0.32], poleL: [-0.4, -0.7, 0.0],
      racket: [0.55, 0.60, 0.58], face: [0.6, 0, 0.8], footL: FOOT_VL[0], footR: FOOT_VL[1], footYaw: [6, -6] },
    { hip: [0, 0.895, 0], yaw: 20, twist: 12, lean: 10,
      wristR: [0.24, -0.06, 0.10], poleR: [0.4, -0.7, 0.0], wristL: [-0.10, -0.10, 0.32], poleL: [-0.4, -0.7, 0.0],
      racket: [0.80, 0.40, 0.45], face: [0.5, 0.2, 0.8], footL: FOOT_VL[0], footR: FOOT_VL[1], footYaw: [6, -6] },
    { hip: [0.02, 0.898, 0], yaw: 10, twist: 4, lean: 11,
      wristR: [0.16, -0.06, 0.36], poleR: [0.4, -0.7, 0.0], wristL: [-0.18, -0.12, 0.32], poleL: [-0.4, -0.7, 0.0],
      racket: [0.20, 0.55, 0.80], face: [0.3, 0.2, 0.9], footL: FOOT_VL[0], footR: FOOT_VL[1], footYaw: [6, -6] },
    { hip: [0.04, 0.900, 0], yaw: 2, twist: -6, lean: 12,
      wristR: [0.14, -0.02, 0.50], poleR: [0.4, -0.8, 0.0], wristL: [-0.24, -0.16, 0.30], poleL: [-0.5, -0.6, 0.0],
      racket: [0.02, 0.62, 0.78], face: [0, 0, 1], footL: FOOT_VL[0], footR: FOOT_VL[1], footYaw: [6, -6] },
    { hip: [0.05, 0.902, 0], yaw: -2, twist: -10, lean: 11,
      wristR: [0.02, -0.08, 0.46], poleR: [0.4, -0.7, 0.0], wristL: [-0.26, -0.18, 0.26], poleL: [-0.5, -0.6, 0.0],
      racket: [-0.30, 0.65, 0.70], face: [0.2, 0, 1], footL: FOOT_VL[0], footR: FOOT_VL[1], footYaw: [6, -6] },
    { hip: [0.03, 0.900, 0], yaw: 0, twist: -4, lean: 12,
      wristR: [0.16, -0.12, 0.34], poleR: [0.4, -0.7, 0.0], wristL: [-0.22, -0.14, 0.32], poleL: [-0.4, -0.7, 0.0],
      racket: [0.05, 0.70, 0.70], face: [1, 0, 0], footL: FOOT_VL[0], footR: FOOT_VL[1], footYaw: [6, -6] }
  ]
};

// 국면 시각(초): [ready, start, load, drop, impact, follow, finish]
const TIMES = {
  forehand: [0, 0.25, 0.55, 0.72, 1.00, 1.28, 1.70],
  backhand: [0, 0.25, 0.55, 0.72, 1.00, 1.28, 1.70],
  serve: [0, 0.45, 0.82, 0.94, 1.14, 1.38, 1.80],
  volley: [0, 0.15, 0.30, 0.42, 0.55, 0.75, 1.00]
};

// 키프레임의 손·발 파라미터를 손에 맞춰 좌우 반전할 때 쓰는 인덱스 짝
const MIRROR = [0, 3, 2, 1, 6, 5, 4, 8, 7, 10, 9, 12, 11, 14, 13, 16, 15, 18, 17, 20, 19, 22, 21, 24, 23, 26, 25, 28, 27, 30, 29, 32, 31];
export function mirrorWlm(lm) {
  const out = new Array(33);
  for (let i = 0; i < 33; i++) {
    const q = lm[MIRROR[i]];
    out[i] = { x: -q.x, y: q.y, z: q.z, visibility: q.visibility === undefined ? 1 : q.visibility };
  }
  return out;
}

export function getKeyframes(stroke) { return KF[stroke] || KF.forehand; }
export const STD_TIMES = TIMES;

// 서브 토스 궤적(포물선). 토스 손을 떠나 임팩트에서 라켓 헤드 위치로 떨어진다.
// 히팅 사이드(오른손 기준 +z)로 약간, 앞쪽(+x)으로 약간, 높이는 신전한 손끝 위.
function tossAt(t, impactT, endPoint) {
  const t0 = TIMES.serve[1];              // 토스 손을 떠나는 시각
  if (t < t0 - 0.02 || t > impactT + 0.02) return null;
  const start = { x: 0.16, y: 1.42, z: 0.16 };
  const end = endPoint || { x: 0.34, y: 2.36, z: 0.26 };
  const dt = Math.max(0.2, impactT - t0);
  // 시작·끝을 지나는 포물선(중력 9.8). 정점은 두 점보다 위에 생긴다.
  const v0 = (end.y - start.y + 4.9 * dt * dt) / dt;
  const s = Math.max(0, t - t0);
  const f = Math.max(0, Math.min(1, s / dt));
  const y = start.y + v0 * s - 4.9 * s * s;
  return { x: start.x + (end.x - start.x) * f, y: y, z: start.z + (end.z - start.z) * f };
}

// 합성 표준 시계열 생성. hand: 'R' | 'L'
// (단위 시험에서 변형 키프레임을 넣을 수 있게 kfOverride, timesOverride 를 받는다)
// 반환: {frames:[{t, wlm, racket, face, ball, residual, clamped}], phaseIdx, fps, times, racketDirs, racketFaces, stats}
export function buildStandard(stroke, hand, kfOverride, timesOverride) {
  // 1.4: 실측 모션이 있으면 그것을 우선 쓴다(키프레임 오버라이드는 단위 시험용이므로 합성 경로).
  const mm = (MEASURED && !kfOverride && !timesOverride) ? MEASURED[stroke] : null;
  if (mm) return buildFromMeasured(mm, stroke, hand);
  const kf = kfOverride || KF[stroke] || KF.forehand;
  const times = timesOverride || TIMES[stroke] || TIMES.forehand;
  // 1.5: 합성 표준도 실측 표준과 같은 밀도(7단계 전체 121프레임)로 샘플한다.
  //  발전된 엔진을 그대로 더 촘촘히 부를 뿐 추가 보간을 겹치지 않는다(재생 보간은 wlmAt 선형만).
  const NF = 120;                        // 구간 수 → 121프레임
  const total = times[times.length - 1];
  const dt = total / NF;
  const fps = 1 / dt;
  const n = NF + 1;                    // 0 .. total
  const frames = [];
  let maxResidual = 0, clampedFrames = 0;
  // 임팩트 순간의 라켓 헤드 = 토스 공이 떨어질 지점
  let ballEnd = null;
  if (stroke === "serve") {
    const ip = buildPose(kf[4], {});
    const hip = kf[4].hip;
    ballEnd = { x: ip.racket.x + hip[0], y: -ip.racket.y + hip[1], z: ip.racket.z + hip[2] };
  }
  for (let i = 0; i < n; i++) {
    const t = i * dt;
    let seg = 0;
    while (seg < times.length - 2 && t > times[seg + 1]) seg++;
    const span = times[seg + 1] - times[seg];
    let f = span > 1e-9 ? (t - times[seg]) / span : 0;
    f = quintic(f);
    const mix = lerpKF(kf[seg], kf[seg + 1], f);
    const info = { ball: stroke === "serve" ? tossAt(t, times[4], ballEnd) : null };
    const pose = buildPose(mix, info);
    if (pose.residual > maxResidual) maxResidual = pose.residual;
    if (pose.clamped) clampedFrames++;
    const wlm = (hand === "L") ? mirrorWlm(pose.wlm) : pose.wlm;
    const conv = q => q ? { x: (hand === "L" ? -q.x : q.x), y: q.y, z: q.z } : null;
    frames.push({
      t: t, wlm: wlm,
      racket: conv(pose.racket), face: pose.face, ball: conv(pose.ball),
      residual: pose.residual, clamped: pose.clamped
    });
  }
  const phaseIdx = times.map(tt => Math.max(0, Math.min(n - 1, Math.round(tt / dt))));
  return {
    frames: frames, phaseIdx: phaseIdx, fps: fps, times: times,
    racketDirs: kf.map(k => k.racket), racketFaces: kf.map(k => k.face || [0, 0, 1]),
    stats: { maxResidual: maxResidual, clampedFrames: clampedFrames, frames: n }
  };
}

// 실측 시퀀스 → 표준 객체. 저장된 프레임(1.5: 25fps 원본 사이클을 121프레임·0.025초 간격으로
// cubic 보간해 저장한 것, 골반 중심·몸통길이 1)을 그대로 쓴다.
// 손을 바꾸면 좌우를 뒤집는다(합성 모델과 같은 mirrorWlm 사용).
function buildFromMeasured(mm, stroke, hand) {
  const flip = (hand === "L");
  const frames = mm.frames.map(f => ({
    t: f.t,
    wlm: flip ? mirrorWlm(f.wlm) : f.wlm,
    racket: f.racket ? { x: flip ? -f.racket.x : f.racket.x, y: f.racket.y, z: f.racket.z } : null,
    face: null, ball: null, residual: 0, clamped: 0
  }));
  return {
    frames: frames, phaseIdx: mm.phaseIdx.slice(), fps: mm.fps || 25,
    times: mm.times.slice(), racketDirs: [], racketFaces: [],
    motion: "measured", source: mm.source || null,
    stats: { frames: frames.length, cycle: frames[frames.length - 1].t, residual: 0, clampedFrames: 0 }
  };
}

// 프레임 사이 값(라켓 헤드·공) 보간 — view3d/animation이 같은 indexFloat로 쓴다
export function extrasAt(frames, idxFloat) {
  if (!frames || !frames.length) return { racket: null, ball: null };
  const n = frames.length;
  const i0 = Math.max(0, Math.min(n - 1, Math.floor(idxFloat)));
  const i1 = Math.max(0, Math.min(n - 1, i0 + 1));
  const f = Math.max(0, Math.min(1, idxFloat - i0));
  const a = frames[i0], b = frames[i1];
  const mix = (p, q) => (p && q) ? { x: p.x + (q.x - p.x) * f, y: p.y + (q.y - p.y) * f, z: (p.z || 0) + ((q.z || 0) - (p.z || 0)) * f } : (p || q || null);
  return { racket: mix(a && a.racket, b && b.racket), ball: mix(a && a.ball, b && b.ball) };
}
