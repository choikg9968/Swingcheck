// 서브 런타임 보정 LUT (3.14) — 매 프레임 반복 계산하던 보정/스플라인 함수를 로드 시 1회 200Hz Float32Array 로 베이크.
//   · srvSmoothArm   : 오른팔·손·라켓 채널의 국소 가우시안 시간평활 (σ(t) 벨 6개 구간)
//   · srvTossRollAt  : 서브 토스 왼손 손바닥 롤(410→1300 ms, 5 ms 스텝으로 누적 전파)
//   · leftGripWeightAt: 양손 백핸드 왼손 그립 가중치 (핸들~목 게이트 · σ 45 ms 제로위상 평활)
// 원본 수식(Ref)은 LUT 빌드와 수치 검증(tests/lut_error.mjs)에 그대로 쓰고, 렌더 루프는 LUT 조회 O(1)만 한다.
// 이 모듈은 DOM 없이 three.js + mocap/rig 수치 상수만 쓰므로 Node 에서도 그대로 import 된다.
import * as THREE from "../../vendor/three.module.js";
import { DIM, RIG_UNIT_M } from "./mocap.js";
import { leftGripWeight, RACKET_DIM } from "./rig.js";

const D2R = Math.PI / 180;
export const LUT_HZ = 200;                 // 200 Hz = 5 ms (virtual frame 1 ms 기준 5 프레임 격자)
export const LUT_STEP = 1000 / LUT_HZ;     // 5 (virtual frames)
export const LUT_STEP_T = 1 / LUT_HZ;      // 0.005 s

// ═══════════════════════════════════════════════════════════════════════════
// v4.3 서브 런타임 뷰 보정 상수 — 원본(3.13.1)과 동일
// ═══════════════════════════════════════════════════════════════════════════
export const SRV = {
  hold: { fA: 60, fB: 240, wrist: { along: 30.0, x: -10.0, z: -2.0 }, ball: { along: 37.5, x: -10.5, z: 1.5 } },
  smooth: { step: 0.0025, K: 12, bells: [
    { c: 0.238, s: 0.010, w: 0.016 },
    { c: 0.410, s: 0.010, w: 0.016 },
    { c: 0.700, s: 0.024, w: 0.030 },
    { c: 0.962, s: 0.016, w: 0.022 },
    { c: 1.095, s: 0.014, w: 0.022 },
    { c: 1.258, s: 0.010, w: 0.016 },
  ] },
  finish: { t0: 1.60, dur: 0.28, tS: 1.74 },
  CM: 1 / 44.072,
};
export const SRV_ARM_KEYS = ["el", "wr", "ix", "pk", "th", "m", "p", "butt", "head", "shaft", "normal"];
export const SRV_ARM_PTS = { el: 14, wr: 16, ix: 20, pk: 18, th: 22 };
const SMOOTH_PACK = SRV_ARM_KEYS.length * 3;     // 33 floats per knot

// 3.13.1: 서브 READY(f0) → TOSS(410) 왼손 손바닥 토스 레이어 상수 (원본과 동일)
export const SRV_TOSS = {
  fEnd: 410, fD0: 80, fD1: 250, fRoll0: 120, fRoll1: 300, fOut0: 410, fOut1: 470,
  K: 0.123, a0: 0.09, a1: 0.435, b0: 0.16, b1: 0.02, c0: 0.02,
  dS: 0.045, dX: 0.002, dN: 0.095,
  curl: { index: [12, 16, 10], middle: [14, 18, 12], ring: [16, 20, 14], pinky: [18, 22, 14], thumb: [10, 10, 10] },
};

export function smootherstep01(a, b, x) { if (a === b) return x >= b ? 1 : 0; const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * t * (t * (t * 6 - 15) + 10); }

// ── ① 오른팔·손·라켓 국소 가우시안 시간평활 ───────────────────────────────
export function srvSmoothSigma(t) {
  let s = 0;
  for (const b of SRV.smooth.bells) { const d = (t - b.c) / b.w; s += b.s * Math.exp(-0.5 * d * d); }
  return s;
}
// 오른팔·손·라켓 채널을 월드(리프트 포함) 좌표로 읽는다 (원본)
export function srvArmWorldAt(motion, t) {
  const fr = motion.sampleAtTime(t);
  const lift = fr.liftY || 0;
  const G = i => new THREE.Vector3(fr.nominalPts[i].x, fr.nominalPts[i].y + lift, fr.nominalPts[i].z);
  return {
    el: G(14), wr: G(16), ix: G(20), pk: G(18), th: G(22),
    m: new THREE.Vector3(fr.hand.m[0], fr.hand.m[1], fr.hand.m[2]).normalize(),
    p: new THREE.Vector3(fr.hand.p[0], fr.hand.p[1], fr.hand.p[2]).normalize(),
    butt: new THREE.Vector3(fr.racket.butt[0], fr.racket.butt[1], fr.racket.butt[2]),
    head: new THREE.Vector3(fr.racket.head[0], fr.racket.head[1], fr.racket.head[2]),
    shaft: new THREE.Vector3(fr.racket.shaft[0], fr.racket.shaft[1], fr.racket.shaft[2]).normalize(),
    normal: new THREE.Vector3(fr.racket.normal[0], fr.racket.normal[1], fr.racket.normal[2]).normalize(),
  };
}
// 원본 srvSmoothArm — fr 의 오른팔·손·라켓 채널을 제자리에서 바꾼다 (LUT 빌드·검증용 참조 구현)
export function srvSmoothArmRef(motion, fr, t) {
  const sig = srvSmoothSigma(t);
  if (!(sig > 0.0012)) return;
  const dt = SRV.smooth.step, K = SRV.smooth.K, dur = motion.duration;
  const acc = {};
  for (const k of SRV_ARM_KEYS) acc[k] = new THREE.Vector3();
  let ws = 0;
  for (let i = -K; i <= K; i++) {
    const tk = Math.min(dur, Math.max(0, t + i * dt));
    const wk = Math.exp(-0.5 * Math.pow(i * dt / sig, 2));
    const a = srvArmWorldAt(motion, tk);
    for (const k of SRV_ARM_KEYS) acc[k].addScaledVector(a[k], wk);
    ws += wk;
  }
  const lift = fr.liftY || 0;
  for (const k of SRV_ARM_KEYS) acc[k].divideScalar(ws);
  const setW = (i, v) => { fr.nominalPts[i] = { x: v.x, y: v.y - lift, z: v.z }; if (i === 14 || i === 16) fr.pts[i] = { x: v.x, y: v.y, z: v.z }; };
  for (const k in SRV_ARM_PTS) setW(SRV_ARM_PTS[k], acc[k]);
  const m = acc.m.normalize(), p = acc.p.addScaledVector(m, -acc.p.dot(m)).normalize();
  fr.hand = { m: [m.x, m.y, m.z], p: [p.x, p.y, p.z] };
  const sh = acc.shaft.normalize(), nm = acc.normal.addScaledVector(sh, -acc.normal.dot(sh)).normalize();
  fr.racket.butt = acc.butt.toArray(); fr.racket.head = acc.head.toArray();
  fr.racket.shaft = [sh.x, sh.y, sh.z]; fr.racket.normal = [nm.x, nm.y, nm.z];
  fr.shaft = sh.clone(); fr.face = nm.clone();
}

// 200 Hz LUT 빌드 — 각 노트에서 원본 수식을 그대로 1회 평가해 저장.
export function buildSmoothLut(motion) {
  const dur = motion.duration;
  const K = Math.floor(dur * LUT_HZ + 1e-6) + 1;
  const data = new Float32Array(K * SMOOTH_PACK);
  const dt = SRV.smooth.step, KS = SRV.smooth.K;
  const acc = {};
  for (const key of SRV_ARM_KEYS) acc[key] = new THREE.Vector3();
  for (let k = 0; k < K; k++) {
    const t = k / LUT_HZ;
    const sig = srvSmoothSigma(t);
    let src;
    if (sig > 0.0012) {
      for (const key of SRV_ARM_KEYS) acc[key].set(0, 0, 0);
      let ws = 0;
      for (let i = -KS; i <= KS; i++) {
        const tk = Math.min(dur, Math.max(0, t + i * dt));
        const wk = Math.exp(-0.5 * Math.pow(i * dt / sig, 2));
        const aw = srvArmWorldAt(motion, tk);
        for (const key of SRV_ARM_KEYS) acc[key].addScaledVector(aw[key], wk);
        ws += wk;
      }
      for (const key of SRV_ARM_KEYS) acc[key].divideScalar(ws);
      acc.m.normalize(); acc.p.addScaledVector(acc.m, -acc.p.dot(acc.m)).normalize();
      acc.shaft.normalize(); acc.normal.addScaledVector(acc.shaft, -acc.normal.dot(acc.shaft)).normalize();
      src = acc;
    } else {
      src = srvArmWorldAt(motion, t);
    }
    const o = k * SMOOTH_PACK;
    let j = 0;
    for (const key of SRV_ARM_KEYS) { const v = src[key]; data[o + j] = v.x; data[o + j + 1] = v.y; data[o + j + 2] = v.z; j += 3; }
  }
  return { K, data, dur };
}

// LUT 조회(O(1)) — 원본 srvSmoothArm 과 같은 결과를 fr 에 적용.
// 200Hz 노트 사이는 Catmull-Rom 3차 보간(4노트) — 선형(1차) 대비 O(h⁴) 오차로 원본 함수와 거의 같다.
const _lsM = new THREE.Vector3(), _lsP = new THREE.Vector3(), _lsSh = new THREE.Vector3(), _lsNm = new THREE.Vector3();
export function srvSmoothArmLut(lut, fr, t) {
  const sig = srvSmoothSigma(t);
  if (!(sig > 0.0012)) return;
  const L = lut && lut.smooth;
  if (!L) return;
  let x = t * LUT_HZ; if (!(x > 0)) x = 0; else if (x > L.K - 1) x = L.K - 1;
  let i = Math.floor(x); if (i > L.K - 2) i = L.K - 2;
  const u = x - i, u2 = u * u, u3 = u2 * u;
  const d = L.data;
  const wm1 = -0.5 * u3 + u2 - 0.5 * u, w0 = 1.5 * u3 - 2.5 * u2 + 1, w1 = -1.5 * u3 + 2 * u2 + 0.5 * u, w2 = 0.5 * u3 - 0.5 * u2;
  const r0 = i * SMOOTH_PACK, r1 = (i + 1) * SMOOTH_PACK;
  const rm = (i > 0 ? i - 1 : 0) * SMOOTH_PACK, r2 = (i + 2 < L.K ? i + 2 : L.K - 1) * SMOOTH_PACK;
  const lift = fr.liftY || 0;
  const setW = (idx, x3, y3, z3) => { fr.nominalPts[idx] = { x: x3, y: y3 - lift, z: z3 }; if (idx === 14 || idx === 16) fr.pts[idx] = { x: x3, y: y3, z: z3 }; };
  // 키 순서: el, wr, ix, pk, th, m, p, butt, head, shaft, normal (각 3)
  const C3 = (c) => wm1 * d[rm + c] + w0 * d[r0 + c] + w1 * d[r1 + c] + w2 * d[r2 + c];
  const P = (idx, c) => setW(idx, C3(c), C3(c + 1), C3(c + 2));
  P(14, 0); P(16, 3); P(20, 6); P(18, 9); P(22, 12);
  _lsM.set(C3(15), C3(16), C3(17)).normalize();
  _lsP.set(C3(18), C3(19), C3(20)); _lsP.addScaledVector(_lsM, -_lsP.dot(_lsM)).normalize();
  fr.hand = { m: [_lsM.x, _lsM.y, _lsM.z], p: [_lsP.x, _lsP.y, _lsP.z] };
  fr.racket.butt = [C3(21), C3(22), C3(23)]; fr.racket.head = [C3(24), C3(25), C3(26)];
  _lsSh.set(C3(27), C3(28), C3(29)).normalize();
  _lsNm.set(C3(30), C3(31), C3(32)); _lsNm.addScaledVector(_lsSh, -_lsNm.dot(_lsSh)).normalize();
  fr.racket.shaft = [_lsSh.x, _lsSh.y, _lsSh.z]; fr.racket.normal = [_lsNm.x, _lsNm.y, _lsNm.z];
  fr.shaft = _lsSh.clone(); fr.face = _lsNm.clone();
}

// ── ② 서브 토스 롤 (410→1300 ms) ───────────────────────────────────────────
// srvTossRollAt 의 출발 m410: 릴리스(fEnd) 시점 어깨→공 방향 (원본 _svT.m1).
export function srvTossM1(motion) {
  const a1 = motion.sampleAtTime(SRV_TOSS.fEnd / motion.fps);
  const lift1 = a1.liftY || 0;
  const sh1 = new THREE.Vector3(a1.nominalPts[11].x, a1.nominalPts[11].y + lift1, a1.nominalPts[11].z);
  return new THREE.Vector3(a1.ball[0] - sh1.x, a1.ball[1] - sh1.y, a1.ball[2] - sh1.z).normalize();
}
const _trQ1 = new THREE.Quaternion(), _upV = new THREE.Vector3(0, 1, 0);
// 원본 srvTossRollAt — 매 호출 415..min(f,1300) 을 5 ms 스텝으로 다시 전파 (LUT 빌드·검증 참조)
export function srvTossRollRef(motion, f) {
  const m410 = srvTossM1(motion);
  const p = _upV.clone().addScaledVector(m410, -_upV.dot(m410)).normalize();
  const mPrev = m410.clone();
  const hi = Math.min(f, 1300);
  for (let g = 415; g <= hi; g += 5) {
    const fr = motion.sampleAtTime(g / motion.fps);
    const a = fr.nominalPts[15], b = fr.nominalPts[19];
    const m = new THREE.Vector3(b.x - a.x, b.y - a.y, b.z - a.z);
    if (m.lengthSq() < 1e-8) continue;
    m.normalize();
    _trQ1.setFromUnitVectors(mPrev, m);
    p.applyQuaternion(_trQ1);
    p.addScaledVector(m, -p.dot(m));
    if (p.lengthSq() < 1e-8) p.copy(_upV).addScaledVector(m, -m.y);
    p.normalize();
    mPrev.copy(m);
  }
  return { m: mPrev, p };
}
export function buildTossRollLut(motion) {
  const K = Math.floor(1300 / LUT_STEP) + 1;      // 261 knots: f = 0,5,…,1300
  const data = new Float32Array(K * 6);
  const m410 = srvTossM1(motion);
  const p = _upV.clone().addScaledVector(m410, -_upV.dot(m410)).normalize();
  const mPrev = m410.clone();
  const store = (k) => { const o = k * 6; data[o] = mPrev.x; data[o + 1] = mPrev.y; data[o + 2] = mPrev.z; data[o + 3] = p.x; data[o + 4] = p.y; data[o + 5] = p.z; };
  for (let k = 0; k <= 82; k++) store(k);         // f < 415 → 초기 상태(원본 루프 0회)
  let k = 83;
  for (let g = 415; g <= 1300; g += 5, k++) {     // knot 83 = f 415
    const fr = motion.sampleAtTime(g / motion.fps);
    const a = fr.nominalPts[15], b = fr.nominalPts[19];
    const m = new THREE.Vector3(b.x - a.x, b.y - a.y, b.z - a.z);
    if (m.lengthSq() >= 1e-8) {
      m.normalize();
      _trQ1.setFromUnitVectors(mPrev, m);
      p.applyQuaternion(_trQ1);
      p.addScaledVector(m, -p.dot(m));
      if (p.lengthSq() < 1e-8) p.copy(_upV).addScaledVector(m, -m.y);
      p.normalize();
      mPrev.copy(m);
    }
    store(k);
  }
  return { K, data };
}
// LUT 조회 — 인접 노트 두 프레임(m,p 직교 기저)을 쿼터니언 SLERP 로 보간(5 ms 구간에서도 위상 전환이 매끄럽다).
const _trMa = new THREE.Matrix4(), _trMb = new THREE.Matrix4();
const _trQa = new THREE.Quaternion(), _trQb = new THREE.Quaternion();
const _trVa = new THREE.Vector3(), _trVb = new THREE.Vector3(), _trVc = new THREE.Vector3();
const _trOutM = new THREE.Vector3(), _trOutP = new THREE.Vector3();
const _trRes = { m: _trOutM, p: _trOutP };
function frameQuatFromMP(d, o, q) {
  const mx = d[o], my = d[o + 1], mz = d[o + 2], px = d[o + 3], py = d[o + 4], pz = d[o + 5];
  _trVa.set(mx, my, mz);
  _trVb.set(px, py, pz);
  _trVc.crossVectors(_trVa, _trVb);
  _trMa.makeBasis(_trVa, _trVb, _trVc);
  q.setFromRotationMatrix(_trMa);
}
export function srvTossRollLut(lut, f) {
  const L = lut && lut.tossRoll;
  if (!L) return { m: _trOutM.set(0, 0, 1), p: _trOutP.set(0, 1, 0) };
  const d = L.data;
  let x = f / LUT_STEP; if (!(x > 0)) x = 0; else if (x > L.K - 1) x = L.K - 1;
  let i = Math.floor(x); if (i > L.K - 2) i = L.K - 2;
  const u = x - i;
  const o0 = i * 6, o1 = (i + 1) * 6;
  if (u <= 1e-9) {
    _trOutM.set(d[o0], d[o0 + 1], d[o0 + 2]); _trOutP.set(d[o0 + 3], d[o0 + 4], d[o0 + 5]);
    return _trRes;
  }
  frameQuatFromMP(d, o0, _trQa);
  frameQuatFromMP(d, o1, _trQb);
  _trQa.slerp(_trQb, u);                         // 쿼터니언 SLERP (최단호 — three 가 부호 반전 처리)
  _trOutM.set(1, 0, 0).applyQuaternion(_trQa);
  _trOutP.set(0, 1, 0).applyQuaternion(_trQa);
  return _trRes;
}

// ── ③ 양손 백핸드 왼손 그립 가중치 ─────────────────────────────────────────
export function leftGripWeightGeom(fr) {
  const rk = fr.racket;
  if (!rk || !fr.nominalPts) return 0;
  const B = new THREE.Vector3(rk.butt[0], rk.butt[1], rk.butt[2]);
  const S = new THREE.Vector3(rk.shaft[0], rk.shaft[1], rk.shaft[2]).normalize();
  const q = fr.nominalPts[15];
  const W = new THREE.Vector3(q.x, q.y + (fr.liftY || 0), q.z);
  const rel = W.clone().sub(B);
  const along = rel.dot(S);
  const perp = rel.addScaledVector(S, -along).length();
  const wBase = leftGripWeight(perp);
  const hi = RACKET_DIM.armY1 * DIM.racketScale + 0.02;
  const gate = smootherstep01(-0.06, 0.02, along) * (1 - smootherstep01(hi, hi + 0.10, along));
  return wBase * gate;
}
// 원본 leftGripWeightAt — 매 호출 17개 시점(σ 45 ms)을 다시 샘플 (LUT 빌드·검증 참조)
export function leftGripWeightRef(motion, f) {
  const step = 15, K = 8, sig = 45;
  let acc = 0, ws = 0;
  for (let k = -K; k <= K; k++) {
    const ff = Math.max(0, Math.min(motion.N, f + k * step));
    const frs = motion.sampleAtTime(ff / motion.fps);
    const wk = Math.exp(-0.5 * Math.pow(k * step / sig, 2));
    acc += wk * leftGripWeightGeom(frs); ws += wk;
  }
  return acc / ws;
}
export function buildLeftGripLut(motion) {
  // 1 ms 격자(가상 프레임 정수) — 원본처럼 매 1 ms 시점의 기하값에 σ 45 ms 가우시안 가중합.
  //   ff = f + k'·15 ms 가 정수이므로 가상 프레임 f 에서는 원본과 정확히 일치(오차 0).
  //   저장은 2351 float = 9.4 KB 뿐이고, 빌드는 스트로크 전환 때 1회만 돈다.
  const N = motion.N;
  const G = new Float32Array(N + 1);
  for (let f = 0; f <= N; f++) G[f] = leftGripWeightGeom(motion.sampleAtTime(f / motion.fps));
  const KS = 8, sig = 45, step = 15;
  const wk = [];
  for (let k = -KS; k <= KS; k++) wk.push(Math.exp(-0.5 * Math.pow(k * step / sig, 2)));
  const ws = wk.reduce((a, b) => a + b, 0);
  const data = new Float32Array(N + 1);
  for (let f = 0; f <= N; f++) {
    let acc = 0;
    for (let j = 0; j <= 2 * KS; j++) {
      let ff = f + (j - KS) * step;
      if (ff < 0) ff = 0; else if (ff > N) ff = N;
      acc += wk[j] * G[ff];
    }
    data[f] = acc / ws;
  }
  return { K: N + 1, data, N };
}
export function leftGripWeightLut(lut, f) {
  const L = lut && lut.leftGrip;
  if (!L) return 0;
  let x = f; if (!(x > 0)) x = 0; else if (x > L.K - 1) x = L.K - 1;
  const i = Math.floor(x); if (i > L.K - 2) return L.data[L.K - 1];
  const u = x - i;
  return L.data[i] * (1 - u) + L.data[i + 1] * u;
}

// ── 로드 시 1회 베이크 ─────────────────────────────────────────────────────
export function buildRuntimeLuts(motion) {
  const lut = { motion: motion, smooth: null, tossRoll: null, leftGrip: null, ms: 0 };
  const t0 = (typeof performance !== "undefined" && performance.now) ? performance.now() : 0;
  const meta = motion.meta || {};
  if (meta.stages && meta.stages.toss !== undefined) {
    lut.smooth = buildSmoothLut(motion);
    lut.tossRoll = buildTossRollLut(motion);
  }
  if (meta.leftGrip) lut.leftGrip = buildLeftGripLut(motion);
  if (t0) lut.ms = +(performance.now() - t0).toFixed(2);
  return lut;
}
export function lutInfo(lut) {
  if (!lut) return null;
  return {
    hz: LUT_HZ, stepMs: LUT_STEP_T * 1000,
    smooth: lut.smooth ? { knots: lut.smooth.K, floats: lut.smooth.data.length, bytes: lut.smooth.data.byteLength } : null,
    tossRoll: lut.tossRoll ? { knots: lut.tossRoll.K, floats: lut.tossRoll.data.length, bytes: lut.tossRoll.data.byteLength } : null,
    leftGrip: lut.leftGrip ? { knots: lut.leftGrip.K, floats: lut.leftGrip.data.length, bytes: lut.leftGrip.data.byteLength } : null,
    buildMs: lut.ms,
  };
}
