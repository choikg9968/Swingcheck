// 표준 3D 애니메이션과 내 영상을 하나의 진행률 p(0~1)로 묶는 순수 계산 모듈.
//
// 규칙(한 곳에서만 정의한다):
//  - p = 0 은 7국면 중 국면0(준비)의 시작, p = 1 은 국면6(마무리)의 끝.
//  - 7개 국면이 p 위에서 같은 길이(각 1/7)를 차지한다. 즉 p가 같으면 두 화면은
//    "같은 국면의 같은 상대 위치"에 있다. 국면 길이가 서로 다른 영상과 표준 모델을
//    나란히 놓을 때 시간(초)을 그대로 쓰면 국면이 어긋나므로, 국면을 기준으로 묶는다.
//  - 내 영상: 국면 k의 [시작시각, 다음 국면 시작시각] 사이를 선형으로 매핑한다.
//  - 표준: 국면 k를 표준 키프레임 시각 times[k]~times[k+1] 사이로 매핑하고,
//    마지막 국면(마무리)은 표준 자세를 그대로 유지한다(표준 모델에 그 뒤 동작이 없다).
export const PHASE_N = 7;

export function clamp01(v) {
  return v < 0 ? 0 : (v > 1 ? 1 : (isFinite(v) ? v : 0));
}

// phases: analyzePhases()의 7국면 [{key,label,idx,t}], frames: 분석 프레임 [{t,lm,wlm}]
// 반환 {bnd, t0, tEnd, dur, n}: bnd[k]=국면 k 시작 시각(초), bnd[7]=국면6 끝 시각
export function makeTimeline(phases, frames) {
  const n = PHASE_N;
  const b = new Array(n);
  for (let k = 0; k < n; k++) {
    const ph = phases && phases[k];
    b[k] = ph && isFinite(ph.t) ? ph.t : 0;
  }
  // 국면6의 끝 = 자세를 읽은 마지막 프레임 시각
  let lastT = b[n - 1];
  if (frames) {
    for (let i = frames.length - 1; i >= 0; i--) {
      const f = frames[i];
      if (f && f.lm) { lastT = f.t; break; }
    }
  }
  const EPS = 1e-3;
  for (let k = 1; k < n; k++) if (b[k] <= b[k - 1]) b[k] = b[k - 1] + EPS;
  if (!(lastT > b[n - 1])) lastT = b[n - 1] + 0.1;
  const bnd = b.concat([lastT]);
  return { bnd: bnd, t0: bnd[0], tEnd: lastT, dur: Math.max(1e-3, lastT - bnd[0]), n: n };
}

export function timeAtP(tl, p) {
  if (!tl) return 0;
  const pos = clamp01(p) * tl.n;
  let k = Math.floor(pos);
  if (k > tl.n - 1) k = tl.n - 1;
  const f = pos - k;
  const a = tl.bnd[k], b = tl.bnd[k + 1];
  return a + (b - a) * f;
}

export function pAtTime(tl, t) {
  if (!tl) return 0;
  if (!(t > tl.bnd[0])) return 0;
  if (t >= tl.tEnd) return 1;
  for (let k = 0; k < tl.n; k++) {
    const a = tl.bnd[k], b = tl.bnd[k + 1];
    if (t <= b) {
      const f = b > a ? (t - a) / (b - a) : 1;
      return (k + Math.max(0, Math.min(1, f))) / tl.n;
    }
  }
  return 1;
}

export function phaseIndexAtP(tl, p) {
  const n = tl ? tl.n : PHASE_N;
  if (p >= 1) return n - 1;
  let k = Math.floor(clamp01(p) * n);
  if (k > n - 1) k = n - 1;
  if (k < 0) k = 0;
  return k;
}

// 국면 k의 시작 지점(칩·눈금이 쓰는 값)
export function phaseP(k, tl) {
  const n = tl ? tl.n : PHASE_N;
  return Math.max(0, Math.min(1, k / n));
}

// 표준 시퀀스의 프레임 위치(소수). std: buildStandard() 반환값 {frames, phaseIdx, fps, times}
// 국면 경계에서는 정확히 phaseIdx[k]에 서도록 프레임 인덱스 공간에서 보간한다
// (times[k]*fps가 정수라는 보장이 없어, 시간으로 보간하면 경계가 반 프레임씩 어긋난다).
export function stdIndexAtP(tl, std, p) {
  const n = (tl ? tl.n : PHASE_N);
  const times = (std && std.times) ? std.times : null;
  const phaseIdx = (std && std.phaseIdx) ? std.phaseIdx : null;
  if (!times || !phaseIdx) return 0;
  const pos = clamp01(p) * n;
  let k = Math.floor(pos);
  if (k > n - 1) k = n - 1;
  const f = pos - k;
  const lastK = Math.min(phaseIdx.length - 1, n - 1);
  if (k >= lastK) return phaseIdx[lastK];
  const a = phaseIdx[k], b = phaseIdx[k + 1];
  const idx = a + (b - a) * f;
  return Math.max(0, Math.min(std.frames.length - 1, idx));
}

// p 지점의 국면 안 상대 위치(0~1). 화면 문구·검증용.
export function phaseFracAtP(tl, p) {
  const n = tl ? tl.n : PHASE_N;
  const pos = clamp01(p) * n;
  return Math.max(0, Math.min(1, pos - Math.floor(pos)));
}

export function nearestFrameIndex(frames, t) {
  if (!frames || !frames.length) return -1;
  let best = -1, bd = Infinity;
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    if (!f || !f.lm) continue;
    const d = Math.abs(f.t - t);
    if (d < bd) { bd = d; best = i; }
  }
  if (best < 0) { // 자세가 하나도 없으면 시간만으로 가장 가까운 프레임
    for (let i = 0; i < frames.length; i++) {
      const d = Math.abs(frames[i].t - t);
      if (d < bd) { bd = d; best = i; }
    }
  }
  return best;
}
