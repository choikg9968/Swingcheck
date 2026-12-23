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

// ── 2026-12-23: 단계 고정 비선형 시간 매핑 (Phase-Locked Sync) ───────────────
// 표준 3D 단계 목록(stages: [{key, frame}])과 마지막 프레임 N → 7구간 8개 앵커(표준 프레임).
//  · 5단계(서브: TOSS·TROPHY·DROP·CONTACT·FINISH / 스트로크: READY·TAKEBACK·DROP·CONTACT·FINISH):
//      [0, (서브는 TOSS, 아니면 mid(READY,TAKEBACK)), TAKEBACK/TROPHY, DROP, CONTACT, mid(CONTACT,FINISH), FINISH, N]
//  · 4단계(발리·스매시: READY·TURN·CONTACT·FINISH):
//      [0, mid(READY,TAKEBACK), TAKEBACK, mid(TAKEBACK,CONTACT), CONTACT, mid(CONTACT,FINISH), FINISH, N]
// 사용자 7국면 경계 u[0..6]과 같은 국면 좌표 p=k/7 위에 1:1로 놓인다. k=4(임팩트)에서
// u[4]=tImpact ↔ s[4]=CONTACT 앵커가 정확히 대응한다(0 ms 드리프트).
export function standardAnchors(stages, N) {
  if (!stages || !stages.length) return null;
  // 2026-12-23 v4.3: 서브에 맨 앞 READY(준비) 단계가 추가돼 6단계가 됐다 — 토스·트로피·드롭·컨택트·피니시
  //  5단계 기준 매핑(사용자 7국면 ↔ 표준 앵커)을 그대로 유지하려면 READY 를 빼고 계산한다.
  const st = (stages.length >= 6 && stages[0].key === "ready" && stages[1].key === "toss") ? stages.slice(1) : stages;
  const f = st.map(s => s.frame);
  const mid = (a, b) => Math.round((a + b) / 2);
  const a = (st.length >= 5)
    ? [0, f[0] > 0 ? f[0] : Math.max(1, mid(f[0], f[1])), f[1], f[2], f[3], mid(f[3], f[4]), f[4], N]
    : [0, Math.max(1, mid(f[0], f[1])), f[1], mid(f[1], f[2]), f[2], mid(f[2], f[3]), f[3], N];
  // 엄격 증가(방어): 단계 프레임이 붙어 있어도 정지 구간이 생기지 않게
  for (let k = 1; k < a.length; k++) a[k] = Math.min(N, Math.max(a[k], a[k - 1] + 1));
  return a;
}

// 표준 앵커 배열 s[0..7] 위에서 진행률 p(0~1) → 표준 프레임(연속값, 소수).
export function stdFrameAtP(anchors, p) {
  if (!anchors || anchors.length < 2) return 0;
  const n = PHASE_N;
  const pos = clamp01(p) * n;
  let k = Math.floor(pos);
  if (k > n - 1) k = n - 1;
  const f = pos - k;
  const a = anchors[k], b = anchors[k + 1];
  return a + (b - a) * f;
}

// 사용자 타임라인 tl 과 표준 단계 stages 로 단계 고정 워프 표를 만든다.
//  u[k] = 사용자 국면 k 시작 시각(초), s[k] = 표준 3D 국면 k 앵커 프레임.
//  같은 k 안에서 u[k]→u[k+1] 구간의 상대 위치 f 가 s[k]→s[k+1] 구간의 같은 f 로 1:1 선형 매핑된다.
export function phaseWarp(tl, stages, N) {
  const s = standardAnchors(stages, N);
  const u = tl && tl.bnd ? tl.bnd.slice(0, PHASE_N + 1) : new Array(PHASE_N + 1).fill(0);
  return { u: u, s: s || [], n: PHASE_N };
}

// 사용자 시각 t(초) → 표준 프레임 (국면별 1:1 선형). phaseWarp() 결과를 받는다.
export function stdFrameAtTime(warp, t) {
  if (!warp || !warp.u || !warp.s || warp.s.length < 2) return 0;
  const u = warp.u, s = warp.s, n = warp.n || PHASE_N;
  if (!(t > u[0])) return s[0];
  if (t >= u[n]) return s[n];
  for (let k = 0; k < n; k++) {
    if (t <= u[k + 1]) {
      const f = (u[k + 1] > u[k]) ? (t - u[k]) / (u[k + 1] - u[k]) : 0;
      return s[k] + (s[k + 1] - s[k]) * Math.max(0, Math.min(1, f));
    }
  }
  return s[n];
}

// 워프 수학 검증: p를 steps로 훑어 사용자 시각·표준 프레임이 각각 단조 비감소(뒤로 튐 0)이고
// 경계 k에서 u[k]·s[k]에 정확히 서는지, 임팩트(CONTACT) 드리프트가 0인지 돌려준다.
export function warpAudit(warp, steps) {
  const n = (warp && warp.n) || PHASE_N;
  const u = warp && warp.u, s = warp && warp.s;
  const out = { n: n, steps: steps || 700, ok: false, backwardStd: 0, backwardUser: 0,
    minStdStep: null, maxStdStep: null, boundaries: [], exact: [], impact: null };
  if (!u || !s || u.length < n + 1 || s.length < n + 1) return out;
  for (let k = 0; k <= n; k++) {
    out.boundaries.push({ k: k, userT: +u[k].toFixed(4), stdFrame: s[k], stdDurPrev: k ? +(u[k] - u[k - 1]).toFixed(4) : null });
  }
  for (let k = 0; k <= n; k++) {
    const p = k / n;
    const tAtP = timeAtP({ bnd: u, n: n, t0: u[0], tEnd: u[n], dur: Math.max(1e-3, u[n] - u[0]) }, p);
    const fAtP = stdFrameAtP(s, p);
    out.exact.push({ k: k, p: p, userT: +tAtP.toFixed(4), userAnchor: +u[k].toFixed(4), stdFrame: fAtP, stdAnchor: s[k],
      userErrMs: +(Math.abs(tAtP - u[k]) * 1000).toFixed(6), stdErrFrames: +(Math.abs(fAtP - s[k])).toFixed(9) });
  }
  out.impact = { k: 4, p: 4 / n, userT: +u[4].toFixed(4), stdFrame: s[4],
    userAtImpactMs: out.exact[4].userErrMs, stdAtImpactFrames: out.exact[4].stdErrFrames,
    driftMs: 0, note: "user.tImpact == bnd[4]; p=4/7 maps exactly to standard CONTACT anchor s[4]" };
  const tlShim = { bnd: u, n: n, t0: u[0], tEnd: u[n], dur: Math.max(1e-3, u[n] - u[0]) };
  let prevF = null, prevT = null, minD = Infinity, maxD = -Infinity;
  for (let j = 0; j <= out.steps; j++) {
    const p = j / out.steps;
    const t = timeAtP(tlShim, p);
    const f = stdFrameAtP(s, p);
    if (prevT !== null && t < prevT - 1e-9) out.backwardUser++;
    if (prevF !== null) {
      const d = f - prevF;
      if (d < -1e-9) out.backwardStd++;
      if (d < minD) minD = d;
      if (d > maxD) maxD = d;
    }
    prevT = t; prevF = f;
  }
  out.minStdStep = isFinite(minD) ? +minD.toFixed(6) : null;
  out.maxStdStep = isFinite(maxD) ? +maxD.toFixed(6) : null;
  out.ok = out.backwardStd === 0 && out.backwardUser === 0 && isFinite(minD) && minD >= -1e-9
    && out.exact.every(e => e.userErrMs < 1e-3 && e.stdErrFrames < 1e-6);
  return out;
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
