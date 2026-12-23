// 지표 ↔ 7단계 대응표 (표시 전용, 단일 출처).
//
// 판정은 core.js의 judge()/evaluate() 하나만 쓴다. 이 파일은 "그 지표가 어느 단계의 문제인가"만 정하고,
// 단계 카드·칩 배지·한 줄 해석 문구를 만든다. 값이나 기준은 바꾸지 않는다.
// 인덱스는 phases.js의 0~6단계(1~7단계 표시)와 같다.
import { fmtValue, fmtRange } from "./core.js";

export const METRIC_PHASE = {
  elbowImpact: 4,   // 5단계 임팩트 — 타점 팔꿈치 각
  kneeImpact: 4,    // 5단계 임팩트 — 타점 무릎 굴곡
  trunkTilt: 4,     // 5단계 임팩트 — 타점 몸통 기울기
  wristHeight: 4,   // 5단계 임팩트 — 타점 손목 높이
  shoulderElev: 4,  // 3.4: 5단계 임팩트 — 타점 어깨 거상(core.js measure가 imp 프레임에서 잰다 · 누락 키 기본값 의존 제거)
  kneeTrophy: 2,    // 3단계 — 트로피 자세(서브) 무릎 굴곡
  trunkTrophy: 2,   // 3.4: 3단계 — 트로피 자세 몸통 기울기(load 프레임 측정, 누락 키 기본값 4를 벗어남)
  smKneeLoad: 2,    // 3.4: 3단계 — 스매시 턴(로딩) 무릎 굴곡
  smTrunkLoad: 2,   // 3.4: 3단계 — 스매시 턴(로딩) 몸통 기울기
  sepLoad: 2,       // 3단계 — 백스윙 어깨-골반 회전차
  shoulderTurn: 1,  // 2단계 — 어깨 회전(어드레스 대비)
  weightShift: 3    // 4단계 — 체중 이동(로딩→타점)
};

export const DEFAULT_PHASE = 4; // 대응이 없는 지표는 임팩트(5단계)에 붙인다

export function phaseOfMetric(k) {
  const v = METRIC_PHASE[k];
  return (typeof v === "number" && v >= 0 && v <= 6) ? v : DEFAULT_PHASE;
}

// 한 줄 해석(판정 방향별). 긴 레슨 문구(core.js)와 달리 단계 카드용 짧은 문장이다.
const SAY = {
  elbowImpact: {
    low: "임팩트에서 팔이 덜 펴져 타점이 몸 가까이로 밀립니다.",
    high: "팔이 뻣뻣하게 펴져 어깨·팔꿈치에 부담이 갑니다."
  },
  kneeImpact: {
    low: "무릎을 편 채 쳐서 팔 힘에 의존합니다.",
    high: "무릎이 너무 굽어 타점이 내려갑니다."
  },
  kneeTrophy: {
    low: "트로피 자세에서 무릎 굽힘이 작아 다리 반동을 못 씁니다.",
    high: "무릎이 너무 깊어 상체가 늦게 올라옵니다."
  },
  sepLoad: {
    low: "어깨-골반 회전차가 작아 몸통 힘을 못 씁니다.",
    high: "회전차가 너무 커 허리 부담이 큽니다."
  },
  shoulderTurn: {
    low: "어깨 회전이 작아 가속 거리가 짧습니다.",
    high: "어깨를 과하게 돌려 임팩트가 늦어집니다."
  },
  trunkTilt: {
    low: "몸통이 서 있어 무게중심이 뒤에 남습니다.",
    high: "몸통이 너무 숙여져 타점이 낮습니다."
  },
  wristHeight: {
    low: "타점이 낮아 공이 뜨기 쉽습니다.",
    high: "타점이 높아 컨트롤이 흔들립니다."
  },
  weightShift: {
    low: "체중이 뒷발에 남아 공에 실리지 않습니다.",
    high: "앞으로 너무 쏠려 임팩트 뒤 균형이 무너집니다."
  },
  // 3.4: 트로피 자세(서브) · 스매시 턴 전용 한 줄 해석
  trunkTrophy: {
    low: "트로피 자세에서 몸통이 덜 젖혀져 공 위로 올라가는 힘이 약합니다.",
    high: "트로피 자세에서 몸통이 너무 젖혀져 중심이 무너집니다."
  },
  shoulderElev: {
    low: "타점에서 어깨가 덜 올라가 팔을 끝까지 못 뻗습니다.",
    high: "어깨를 과하게 올려 임팩트 뒤 어깨에 부담이 갑니다."
  },
  smKneeLoad: {
    low: "스매시 턴에서 무릎 굽힘이 작아 다리 반동을 못 씁니다.",
    high: "스매시 턴에서 무릎이 너무 깊어 상체가 늦게 올라옵니다."
  },
  smTrunkLoad: {
    low: "스매시 턴에서 몸통 아치가 작아 타점이 내려갑니다.",
    high: "스매시 턴에서 몸통이 너무 젖혀져 균형이 흔들립니다."
  }
};

export function sayFor(row) {
  if (!row) return "";
  if (row.status === "ref") return "촬영 각도·점프 동작·가려짐으로 값이 불안정해 점수에서 빼고 참고로만 표시했습니다.";
  if (row.status === "na") return "이 프레임에서 측정하지 못했습니다.";
  if (!row.flag && row.status !== "low" && row.status !== "high") {
    return "기준 범위 안의 값입니다.";
  }
  const dir = row.status === "high" ? "high" : "low";
  const t = SAY[row.k];
  return (t && t[dir]) || "기준 범위에서 벗어났습니다.";
}

// 몸통길이 단위 지표의 부호 해석. 값은 그대로 두고 뜻만 붙인다.
export function signNote(row) {
  if (!row || row.k !== "weightShift" || typeof row.value !== "number" || !isFinite(row.value)) return "";
  if (row.status === "ref" || row.status === "na") return "";
  if (row.value < -0.005) return "뒤쪽으로 이동(반대 방향)";
  if (row.value > 0.005) return "앞쪽으로 이동";
  return "거의 이동 없음";
}

export function valueLine(row) {
  if (!row) return "";
  const note = signNote(row);
  return "나 " + fmtValue(row) + (note ? " · " + note : "") + " · 기준 " + fmtRange(row);
}

// 단계별로 묶인 지표 목록. report.rows(단일 판정 결과)만 받아 쓴다.
export function rowsByPhase(rows) {
  const out = [[], [], [], [], [], [], []];
  for (const r of (rows || [])) out[phaseOfMetric(r.k)].push(r);
  return out;
}

export function flagCount(rows) {
  return (rows || []).filter(r => r && r.flag).length;
}
