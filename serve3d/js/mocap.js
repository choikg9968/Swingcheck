// 서브 3D v3.5 — 실측 100Hz 광학 모캡(Tennis-MoCap, CC BY-SA 3.0) 리타게팅 (v3.3: HP 서브 cycle #3, 100Hz 원본 방향 보존 + 드랍 벨 블렌드·컨택트 142 프레임은 app.js bakeActual)
// ─────────────────────────────────────────────────────────────────────────────
// · data/serve_v3.json: OptiTrack Flex V100(100Hz) 실측 BVH에서 뽑은 프레임별 벡터
//   (골반·어깨 위치, 상/하완·손·허벅지·정강이·발 방향, 머리, 라켓 6DoF(shaft/face), 손 프레임(m/p)).
// · 이 파일은 그 벡터를 human.glb 53본 리그의 실제 뼈 길이(DIM)로 옮겨
//   33관절 pts(정규화 좌표, y 위)로 조립한다. 앱은 applyPose 후 실제 뼈 위치를 다시 읽어
//   라켓·공·오버레이를 맞춘다.
// · 좌표계: +X = 타겟(네트), +Y = 위, +Z = 듀스 사이드(서버 정면 기준 오른쪽) = 측면 0° 카메라 방향.
//   베이스라인은 x = 0, 센터마크는 z = 0 (실제 테니스 코트 규격 비율).
import * as THREE from "../../vendor/three.module.js";

export const DIM = {
  hipHalf: 0.2396, shoHalf: 0.4200,
  upperArm: 0.5505, foreArm: 0.5732, handLen: 0.3300, palmLen: 0.1300,
  thigh: 0.9306, shin: 0.9562, footLen: 0.3090,
  racketScale: 1.28, racketHeadY: 0.86, racketGripLocalY: 0.24,
};
export const RIG_UNIT_M = 0.44072;          // human.glb torsoLen (normalized unit = 1)
export const FLOOR_Y = -2.0375;             // GLB 메시 발바닥 최저점(정규화)
export const GROUND_ANKLE_Y = -1.8824;
// 라켓 그립: 손바닥 중심(handle center)은 버트캡에서 gripFromButt (정규화 단위) 위.
export const GRIP = {
  alongPalm: 0.09,     // 손목→중수골 방향으로 손바닥 중심까지
  across: 0.02,        // 약지(엄지 반대) 방향 미세 오프셋
  outPalm: 0.06,       // 손바닥 표면 + 핸들 반지름(≈0.034) 만큼 손바닥 바깥쪽
  fromButt: 0.105,     // 버트캡 → 손바닥 그립 중심 (약 4.6 cm)
};

function V(a) { return new THREE.Vector3(a[0], a[1], a[2]); }
function P3(v) { return { x: v.x, y: v.y, z: v.z }; }
function lerp(a, b, u) { return a + (b - a) * u; }

export function buildServeV3(data) {
  const FPS = data.meta.fps, N = data.meta.N, duration = data.meta.duration;
  const raw = data.frames;
  const stagesRel = data.meta.stages;

  function buildNominal(fr) {
    const hips = V(fr.hips), hipR = V(fr.hipR).normalize();
    const shoL = V(fr.shoL), shoR = V(fr.shoR);
    const hipL = hips.clone().addScaledVector(hipR, -DIM.hipHalf);
    const hipRp = hips.clone().addScaledVector(hipR, DIM.hipHalf);
    const aL = fr.armL.map(V), aR = fr.armR.map(V);
    const lL = fr.legL.map(V), lR = fr.legR.map(V);
    const elL = shoL.clone().addScaledVector(aL[0], DIM.upperArm);
    const wrL = elL.clone().addScaledVector(aL[1], DIM.foreArm);
    const tipL = wrL.clone().addScaledVector(aL[2], DIM.handLen);
    const elR = shoR.clone().addScaledVector(aR[0], DIM.upperArm);
    const wrR = elR.clone().addScaledVector(aR[1], DIM.foreArm);
    const tipR = wrR.clone().addScaledVector(aR[2], DIM.handLen);
    const knL = hipL.clone().addScaledVector(lL[0], DIM.thigh);
    const anL = knL.clone().addScaledVector(lL[1], DIM.shin);
    const toeL = anL.clone().addScaledVector(lL[2], DIM.footLen);
    const knR = hipRp.clone().addScaledVector(lR[0], DIM.thigh);
    const anR = knR.clone().addScaledVector(lR[1], DIM.shin);
    const toeR = anR.clone().addScaledVector(lR[2], DIM.footLen);
    const heel = (an, d) => an.clone().addScaledVector(d, -0.10).add(new THREE.Vector3(0, 0.06, 0));
    // 손가락 근사(오버레이용): 손 방향 + 측면 벡터
    const handPts = (wr, dir, sideSign, up) => {
      let lat = new THREE.Vector3().crossVectors(dir, up);
      if (lat.lengthSq() < 1e-6) lat.set(sideSign, 0, 0);
      lat.normalize();
      return {
        index: wr.clone().addScaledVector(dir, DIM.handLen),
        pinky: wr.clone().addScaledVector(dir, DIM.handLen * 0.80).addScaledVector(lat, -0.10 * sideSign),
        thumb: wr.clone().addScaledVector(dir, 0.16).addScaledVector(lat, 0.16 * sideSign),
      };
    };
    const up0 = shoL.clone().add(shoR).multiplyScalar(0.5).sub(hips).normalize();
    const hl = handPts(wrL, aL[2], -1, up0), hr = handPts(wrR, aR[2], +1, up0);
    const midSho0 = shoL.clone().add(shoR).multiplyScalar(0.5);
    const shoDirL = shoL.clone().sub(midSho0).normalize();
    const shoDirR = shoR.clone().sub(midSho0).normalize();
    const shoRightV = shoR.clone().sub(shoL).normalize();
    const earL = V(fr.earL), earR = V(fr.earR), nose = V(fr.nose);
    const hc = earL.clone().add(earR).multiplyScalar(0.5);
    const fwd = nose.clone().sub(hc).normalize();
    const right = earR.clone().sub(earL).normalize();
    const upH = new THREE.Vector3().crossVectors(right, fwd).normalize();
    const pts = new Array(33);
    const set = (i, v) => { pts[i] = P3(v); };
    set(0, nose);
    for (let k = 0; k < 6; k++) {
      const sx = (k % 2 === 0) ? -0.06 : 0.06, sy = (k < 2) ? 0.08 : ((k < 4) ? 0.09 : -0.09), sz = (k < 2) ? 0.22 : ((k < 4) ? 0.25 : 0.23);
      set(1 + k, hc.clone().addScaledVector(fwd, sz).addScaledVector(right, sx).addScaledVector(upH, sy));
    }
    set(7, earL); set(8, earR);
    set(9, hc.clone().addScaledVector(fwd, 0.23).addScaledVector(right, -0.04).addScaledVector(upH, -0.09));
    set(10, hc.clone().addScaledVector(fwd, 0.23).addScaledVector(right, 0.04).addScaledVector(upH, -0.09));
    set(11, shoL); set(12, shoR); set(13, elL); set(14, elR); set(15, wrL); set(16, wrR);
    set(17, hl.pinky); set(18, hr.pinky); set(19, hl.index); set(20, hr.index); set(21, hl.thumb); set(22, hr.thumb);
    set(23, hipL); set(24, hipRp); set(25, knL); set(26, knR); set(27, anL); set(28, anR);
    set(29, heel(anL, lL[2])); set(30, heel(anR, lR[2])); set(31, toeL); set(32, toeR);
    return {
      pts,
      hand: { m: fr.handM.slice(), p: fr.handP.slice() },
      shaft: V(fr.shaft).normalize(), face: V(fr.face).normalize(),
      frame: { pelvisUp: fr.pelvisUp.slice(), chestUp: fr.chestUp.slice(), shoRight: [shoRightV.x, shoRightV.y, shoRightV.z] },
      shoDirL: [shoDirL.x, shoDirL.y, shoDirL.z], shoDirR: [shoDirR.x, shoDirR.y, shoDirR.z],
      armL: fr.armL.map(a => a.slice()), armR: fr.armR.map(a => a.slice()),
      footDirL: lL[2].clone(), footDirR: lR[2].clone(),
      toeMarkerL: toeL.clone(), toeMarkerR: toeR.clone(),
    };
  }

  // 1) 명목 스켈레톤(리그 뼈 길이 기반) 221프레임
  const frames = raw.map((fr, i) => {
    const nom = buildNominal(fr);
    return { idx: i, t: i / FPS, nominal: nom, hand: nom.hand, shaft: nom.shaft, face: nom.face };
  });

  const motion = {
    fps: FPS, N, duration, frames,
    meta: data.meta,
    stagesRel,
    keys: [
      { name: "TOSS", t: stagesRel.toss / FPS }, { name: "TROPHY", t: stagesRel.trophy / FPS },
      { name: "RACKET DROP", t: stagesRel.drop / FPS }, { name: "CONTACT", t: stagesRel.contact / FPS },
      { name: "FINISH", t: stagesRel.finish / FPS },
    ],
    sampleAtTime(t) {
      const x = Math.max(0, Math.min(N, t * FPS));
      const i = Math.min(N - 1, Math.floor(x)), u = x - i;
      const a = frames[i], b = frames[i + 1];
      const pts = new Array(33);
      for (let k = 0; k < 33; k++) {
        const pa = a.pts[k] || a.nominal.pts[k], pb = b.pts[k] || b.nominal.pts[k];
        pts[k] = { x: lerp(pa.x, pb.x, u), y: lerp(pa.y, pb.y, u), z: lerp(pa.z, pb.z, u) };
      }
      const npts = new Array(33);
      for (let k = 0; k < 33; k++) {
        const pa = a.nominal.pts[k], pb = b.nominal.pts[k];
        npts[k] = { x: lerp(pa.x, pb.x, u), y: lerp(pa.y, pb.y, u), z: lerp(pa.z, pb.z, u) };
      }
      const hm = new THREE.Vector3(lerp(a.hand.m[0], b.hand.m[0], u), lerp(a.hand.m[1], b.hand.m[1], u), lerp(a.hand.m[2], b.hand.m[2], u)).normalize();
      const hp = new THREE.Vector3(lerp(a.hand.p[0], b.hand.p[0], u), lerp(a.hand.p[1], b.hand.p[1], u), lerp(a.hand.p[2], b.hand.p[2], u)).normalize();
      const sh = new THREE.Vector3(lerp(a.shaft.x, b.shaft.x, u), lerp(a.shaft.y, b.shaft.y, u), lerp(a.shaft.z, b.shaft.z, u)).normalize();
      const fc = new THREE.Vector3(lerp(a.face.x, b.face.x, u), lerp(a.face.y, b.face.y, u), lerp(a.face.z, b.face.z, u)).normalize();
      const rkA = a.racket || null, rkB = b.racket || null;
      let rk = rkA;
      if (rkA && rkB) {
        const L = (arrA, arrB) => [lerp(arrA[0], arrB[0], u), lerp(arrA[1], arrB[1], u), lerp(arrA[2], arrB[2], u)];
        rk = { butt: L(rkA.butt, rkB.butt), grip: L(rkA.grip, rkB.grip), head: L(rkA.head, rkB.head),
               shaft: [sh.x, sh.y, sh.z], normal: [fc.x, fc.y, fc.z], scale: rkA.scale };
      }
      const frA = a.nominal.frame, frB = b.nominal.frame;
      const L3 = (p, q) => [lerp(p[0], q[0], u), lerp(p[1], q[1], u), lerp(p[2], q[2], u)];
      const frame = { pelvisUp: L3(frA.pelvisUp, frB.pelvisUp), chestUp: L3(frA.chestUp, frB.chestUp), shoRight: L3(frA.shoRight, frB.shoRight) };
      const ball = motion.ballAt ? motion.ballAt(t) : { pos: [0, 0, 0], visible: false };
      return { t, pts, nominalPts: npts, frame, hand: { m: [hm.x, hm.y, hm.z], p: [hp.x, hp.y, hp.z] }, shaft: sh, face: fc,
               racket: rk, ball: ball.pos, ballVisible: ball.visible, liftY: lerp(a.liftY || 0, b.liftY || 0, u) };
    },
    sampleFrame(f) { return motion.sampleAtTime(Math.max(0, Math.min(N, f)) / FPS); },
  };
  return motion;
}


// ═══════════════════════════════════════════════════════════════════════════════
// v4.0 — 1000Hz dense motion (2,201 frames · 1ms) loaded from the pre-baked float buffer.
//   data/serve_v40.json  → meta (stages, ball fit, toss/launch lines)
//   data/serve_v40.bin   → Float32Array, 247 floats/frame:
//     0..98    act pts 33×3 (rig baked, hand_l/feet/toes real)
//     99..197  nominal pts 33×3 (rig drive targets)
//     198..206 frame pelvisUp, chestUp, shoRight
//     207..212 hand m,p
//     213..215 shaft · 216..218 face normal
//     219..227 racket butt, grip, head
//     228..230 ballHeld · 231 liftY
//     232..237 soleStats L.min,toe,heel, R.min,toe,heel (height above ground)
//     238..240 tipL · 241..243 tipR · 244..246 handDirL
// ═══════════════════════════════════════════════════════════════════════════════
export function buildDenseMotion(meta, buf) {
  const F32 = new Float32Array(buf);
  const PACK = meta.buffer.floatsPerFrame, N = meta.N, FPS = meta.fps;
  const frames = new Array(N + 1);
  for (let i = 0; i <= N; i++) {
    const o = i * PACK;
    const pts = new Array(33), npts = new Array(33);
    for (let k = 0; k < 33; k++) {
      pts[k] = { x: F32[o + k * 3], y: F32[o + k * 3 + 1], z: F32[o + k * 3 + 2] };
      const b = o + 99 + k * 3;
      npts[k] = { x: F32[b], y: F32[b + 1], z: F32[b + 2] };
    }
    const frame = { pelvisUp: [F32[o + 198], F32[o + 199], F32[o + 200]], chestUp: [F32[o + 201], F32[o + 202], F32[o + 203]], shoRight: [F32[o + 204], F32[o + 205], F32[o + 206]] };
    const hand = { m: [F32[o + 207], F32[o + 208], F32[o + 209]], p: [F32[o + 210], F32[o + 211], F32[o + 212]] };
    const shaft = new THREE.Vector3(F32[o + 213], F32[o + 214], F32[o + 215]);
    const face = new THREE.Vector3(F32[o + 216], F32[o + 217], F32[o + 218]);
    const racket = { butt: [F32[o + 219], F32[o + 220], F32[o + 221]], grip: [F32[o + 222], F32[o + 223], F32[o + 224]], head: [F32[o + 225], F32[o + 226], F32[o + 227]],
      shaft: [shaft.x, shaft.y, shaft.z], normal: [face.x, face.y, face.z], scale: DIM.racketScale };
    const soleStats = { L: { min: F32[o + 232], toe: F32[o + 233], heel: F32[o + 234] }, R: { min: F32[o + 235], toe: F32[o + 236], heel: F32[o + 237] } };
    frames[i] = {
      idx: i, t: i / FPS, pts, nominal: { pts: npts, frame },
      frame, hand, shaft, face, racket,
      wristR: [pts[16].x, pts[16].y, pts[16].z],
      tipL: [F32[o + 238], F32[o + 239], F32[o + 240]], tipR: [F32[o + 241], F32[o + 242], F32[o + 243]],
      ballHeld: [F32[o + 228], F32[o + 229], F32[o + 230]], liftY: F32[o + 231],
      soleStats, soleMin: { L: soleStats.L.min, R: soleStats.R.min },
      handDirL: new THREE.Vector3(F32[o + 244], F32[o + 245], F32[o + 246]),
      socket: { shoL: npts[11], shoR: npts[12] }, deficit: 0,
    };
  }
  const S = meta.stages;
  const bm = meta.ball;
  const release = new THREE.Vector3(bm.release[0], bm.release[1], bm.release[2]);
  const contact = new THREE.Vector3(bm.contact[0], bm.contact[1], bm.contact[2]);
  const tRel = S.toss / FPS, tContact = S.contact / FPS, T = bm.T;
  function heldPos(t) {
    const x = Math.max(0, Math.min(N, t * FPS));
    const i = Math.min(N - 1, Math.floor(x)), u = x - i;
    const A = frames[i].ballHeld, B = frames[i + 1].ballHeld;
    return [A[0] + (B[0] - A[0]) * u, A[1] + (B[1] - A[1]) * u, A[2] + (B[2] - A[2]) * u];
  }
  const motion = {
    fps: FPS, N, duration: meta.duration, frames, meta, stagesRel: S,
    keys: [
      { name: "TOSS", t: S.toss / FPS }, { name: "TROPHY", t: S.trophy / FPS },
      { name: "RACKET DROP", t: S.drop / FPS }, { name: "CONTACT", t: S.contact / FPS },
      { name: "FINISH", t: S.finish / FPS },
    ],
    tossLine: meta.tossLine, launchLine: meta.launchLine,
    ballAt(t) {
      if (t <= tRel) return { pos: heldPos(t), visible: true };
      if (t <= tContact) {
        const tau = t - tRel, s = tau / T;
        return { pos: [release.x + (contact.x - release.x) * s, release.y + bm.vy * tau - 0.5 * bm.g * tau * tau, release.z + (contact.z - release.z) * s], visible: true };
      }
      const k = t - tContact;
      return { pos: [contact.x + 9.0 * k, contact.y - 2.0 * k - 0.5 * bm.g * k * k, contact.z], visible: k <= 0.22 };
    },
    sampleAtTime(t) {
      const x = Math.max(0, Math.min(N, t * FPS));
      const i = Math.min(N - 1, Math.floor(x)), u = x - i;
      const a = frames[i], b = frames[i + 1];
      const L = (p, q) => p + (q - p) * u;
      const pts = new Array(33), npts = new Array(33);
      for (let k = 0; k < 33; k++) {
        pts[k] = { x: L(a.pts[k].x, b.pts[k].x), y: L(a.pts[k].y, b.pts[k].y), z: L(a.pts[k].z, b.pts[k].z) };
        npts[k] = { x: L(a.nominal.pts[k].x, b.nominal.pts[k].x), y: L(a.nominal.pts[k].y, b.nominal.pts[k].y), z: L(a.nominal.pts[k].z, b.nominal.pts[k].z) };
      }
      const fa = a.nominal.frame, fb = b.nominal.frame;
      const L3 = (p, q) => [L(p[0], q[0]), L(p[1], q[1]), L(p[2], q[2])];
      const frame = { pelvisUp: L3(fa.pelvisUp, fb.pelvisUp), chestUp: L3(fa.chestUp, fb.chestUp), shoRight: L3(fa.shoRight, fb.shoRight) };
      const sA = new THREE.Vector3(L(a.shaft.x, b.shaft.x), L(a.shaft.y, b.shaft.y), L(a.shaft.z, b.shaft.z)).normalize();
      const fA = new THREE.Vector3(L(a.face.x, b.face.x), L(a.face.y, b.face.y), L(a.face.z, b.face.z)).normalize();
      const hm = new THREE.Vector3(L(a.hand.m[0], b.hand.m[0]), L(a.hand.m[1], b.hand.m[1]), L(a.hand.m[2], b.hand.m[2])).normalize();
      const hp = new THREE.Vector3(L(a.hand.p[0], b.hand.p[0]), L(a.hand.p[1], b.hand.p[1]), L(a.hand.p[2], b.hand.p[2])).normalize();
      const rk = {
        butt: L3(a.racket.butt, b.racket.butt), grip: L3(a.racket.grip, b.racket.grip), head: L3(a.racket.head, b.racket.head),
        shaft: [sA.x, sA.y, sA.z], normal: [fA.x, fA.y, fA.z], scale: DIM.racketScale,
      };
      const ball = motion.ballAt(t);
      return { t, pts, nominalPts: npts, frame, hand: { m: [hm.x, hm.y, hm.z], p: [hp.x, hp.y, hp.z] }, shaft: sA, face: fA,
        racket: rk, ball: ball.pos, ballVisible: ball.visible, liftY: L(a.liftY, b.liftY) };
    },
    sampleFrame(f) { return motion.sampleAtTime(Math.max(0, Math.min(N, f)) / FPS); },
  };
  return motion;
}


// ═══════════════════════════════════════════════════════════════════════════════
// v4.2 — C² CONTINUOUS · SHUTTER BLUR (v4.1 C² spline engine unchanged)
//   data/serve_v42.json → meta (knots = 441 @ 200 Hz = 5 ms, virtual N = 2200 @ 1000 Hz, stages, ball fit)
//   data/serve_v42.bin  → Float32Array, 441 knots × 247 channels (0.44 MB — 5× smaller than v4.0's 2.17 MB)
//   The 247 channels are the v4.0 baked rig channels sampled on the 5 ms knot grid.  At load we solve the
//   natural cubic spline moments M (second derivatives) per channel (uniform h = 1, Thomas, float64) —
//   identical recurrence to tools/v42_spline.py — and from then on the render loop evaluates
//       S_i(u) = y_i·(1-u) + y_{i+1}·u + [(M_i·((1-u)³-(1-u)) + M_{i+1}·(u³-u))]/6 ,  u = t·200 - i
//   at the EXACT floating-point time t ∈ [0, 2.20].  S''(u) = M_i(1-u) + M_{i+1}u is continuous at every
//   knot ⇒ position is C² everywhere (no 1 ms kinks, no 100 Hz acceleration jumps, effectively ∞ sub-frames;
//   the 0.01 ms virtual grid = 100,000 Hz is just a special case of t).
//   Unit-vector channels (frame vectors, hand m/p, shaft, face) are splined componentwise and re-normalised
//   (hand p orthogonalised against m) on every evaluation — a smooth map, so the rotation curves stay C²
//   and hemisphere-continuous (m·p ≥ 0 by construction, no quaternion sign flips).
// ═══════════════════════════════════════════════════════════════════════════════
export function buildSplineMotion(meta, buf) {
  const PACK = meta.buffer.floatsPerFrame;                 // 247
  const K = meta.buffer.knots;                             // 441 (5 ms knots)
  const KFPS = meta.buffer.knotFps;                        // 200
  const N = meta.N;                                        // 2200 virtual 1 ms frames
  const FPS = meta.fps;                                    // 1000 virtual fps → t = frame / 1000
  const Y = new Float32Array(buf);                         // K × PACK float32 knots
  if (Y.length !== K * PACK) throw new Error("serve_v42.bin size " + Y.length + " != " + (K * PACK));

  // ── natural cubic spline moments M (K × PACK) — uniform knots h=1, M[0]=M[K-1]=0, float64 ──
  const M = new Float64Array(K * PACK);
  {
    const n = K - 2;                                       // unknowns M[1..K-2]
    const cp = new Float64Array(n);
    cp[0] = 0.25;
    for (let c = 0; c < PACK; c++) M[1 * PACK + c] = (6 * (Y[2 * PACK + c] - 2 * Y[1 * PACK + c] + Y[0 * PACK + c])) / 4;
    for (let i = 1; i < n; i++) {
      const den = 4 - cp[i - 1];
      cp[i] = 1 / den;
      const r2 = (i + 2) * PACK, r1 = (i + 1) * PACK, r0 = i * PACK, pr = i * PACK;   // dp row (i-1) stored at knot row i
      const w = (i + 1) * PACK;
      for (let c = 0; c < PACK; c++) M[w + c] = (6 * (Y[r2 + c] - 2 * Y[r1 + c] + Y[r0 + c]) - M[pr + c]) / den;
    }
    for (let i = n - 2; i >= 0; i--) {
      const k = cp[i], w = (i + 1) * PACK, wn = (i + 2) * PACK;
      for (let c = 0; c < PACK; c++) M[w + c] -= k * M[wn + c];
    }
  }

  // ── exact floating-point evaluation: write the 247 channels at time t into out (Float64Array(PACK)) ──
  const _pk = new Float64Array(PACK);
  function evalPack(t, out) {
    const o = out || _pk;
    let x = t * KFPS; if (!(x > 0)) x = 0; else if (x > K - 1) x = K - 1;
    let i = Math.floor(x); if (i > K - 2) i = K - 2;
    const u = x - i, u1 = 1 - u;
    const w0 = u1, w1 = u;
    const k0 = (u1 * u1 * u1 - u1) / 6, k1 = (u * u * u - u) / 6;
    const r0 = i * PACK, r1 = (i + 1) * PACK;
    for (let c = 0; c < PACK; c++) o[c] = w0 * Y[r0 + c] + w1 * Y[r1 + c] + k0 * M[r0 + c] + k1 * M[r1 + c];
    return o;
  }
  function evalChannel(t, c) {
    let x = t * KFPS; if (!(x > 0)) x = 0; else if (x > K - 1) x = K - 1;
    let i = Math.floor(x); if (i > K - 2) i = K - 2;
    const u = x - i, u1 = 1 - u;
    return u1 * Y[i * PACK + c] + u * Y[(i + 1) * PACK + c] + ((u1 * u1 * u1 - u1) * M[i * PACK + c] + (u * u * u - u) * M[(i + 1) * PACK + c]) / 6;
  }

  function frameFromPack(v, t, idx) {
    const pts = new Array(33), npts = new Array(33);
    for (let k = 0; k < 33; k++) {
      pts[k] = { x: v[k * 3], y: v[k * 3 + 1], z: v[k * 3 + 2] };
      const b = 99 + k * 3;
      npts[k] = { x: v[b], y: v[b + 1], z: v[b + 2] };
    }
    const n3 = (b) => { const l = Math.hypot(v[b], v[b + 1], v[b + 2]) || 1; return [v[b] / l, v[b + 1] / l, v[b + 2] / l]; };
    const frame = { pelvisUp: n3(198), chestUp: n3(201), shoRight: n3(204) };
    let hm = n3(207);
    // hand p: orthogonalise against m then normalise (smooth Gram–Schmidt → C² rotation curve)
    let hp0 = [v[210], v[211], v[212]];
    const dmp = hp0[0] * hm[0] + hp0[1] * hm[1] + hp0[2] * hm[2];
    let hp = [hp0[0] - hm[0] * dmp, hp0[1] - hm[1] * dmp, hp0[2] - hm[2] * dmp];
    let hl = Math.hypot(hp[0], hp[1], hp[2]); if (hl < 1e-9) { hp = [0, 1, 0]; hl = 1; }
    hp = [hp[0] / hl, hp[1] / hl, hp[2] / hl];
    const sh = n3(213), fc = n3(216);
    const shaft = new THREE.Vector3(sh[0], sh[1], sh[2]);
    const face = new THREE.Vector3(fc[0], fc[1], fc[2]);
    const butt = [v[219], v[220], v[221]], grip = [v[222], v[223], v[224]], head = [v[225], v[226], v[227]];
    const racket = { butt, grip, head, shaft: [sh[0], sh[1], sh[2]], normal: [fc[0], fc[1], fc[2]], scale: DIM.racketScale };
    const soleStats = { L: { min: v[232], toe: v[233], heel: v[234] }, R: { min: v[235], toe: v[236], heel: v[237] } };
    const fr = {
      idx: idx === undefined ? t * FPS : idx, t, pts, nominalPts: npts, nominal: { pts: npts, frame }, frame,
      hand: { m: hm, p: hp }, shaft, face, racket,
      wristR: [pts[16].x, pts[16].y, pts[16].z],
      tipL: [v[238], v[239], v[240]], tipR: [v[241], v[242], v[243]],
      ballHeld: [v[228], v[229], v[230]], liftY: v[231],
      soleStats, soleMin: { L: soleStats.L.min, R: soleStats.R.min },
      handDirL: new THREE.Vector3(v[244], v[245], v[246]),
      socket: { shoL: npts[11], shoR: npts[12] }, deficit: 0,
    };
    return fr;
  }

  function sampleAtTime(t) {
    const v = evalPack(t);
    const fr = frameFromPack(v, t);
    const ball = motion.ballAt(t);
    fr.ball = ball.pos; fr.ballVisible = ball.visible;
    return fr;
  }

  // ── 통합 뷰어(3.1): 서브 v4.2(토스·트로피·드랍·컨택트·피니시 + 실측 토스 포물선) / 6개 스윙 v2.2(4~5단계 + 합성 입·출구 공 궤적) ──
  const S = meta.stages;                                   // 1000 Hz virtual frames
  const isServe = !!(meta.ball && Array.isArray(meta.ball.release) && Array.isArray(meta.ball.contact) && S.toss !== undefined);
  let keys, inLine = null, outLine = null, tossLine = null, launchLine = null, speedNorm, ballAt;

  if (isServe) {
    // 서브 v4.2 — serve-3d-pro-v42/js/mocap.js 와 동일: READY(공을 든 손) → TOSS 포물선 → CONTACT → +X 발사
    const bm = meta.ball;
    const release = new THREE.Vector3(bm.release[0], bm.release[1], bm.release[2]);
    const contact = new THREE.Vector3(bm.contact[0], bm.contact[1], bm.contact[2]);
    const tRel = S.toss / FPS, tContact = S.contact / FPS, T = bm.T;
    const heldPos = (t) => [evalChannel(t, 228), evalChannel(t, 229), evalChannel(t, 230)];
    ballAt = function (t) {
      if (t <= tRel) return { pos: heldPos(t), visible: true };
      if (t <= tContact) {
        const tau = t - tRel, s = tau / T;
        return { pos: [release.x + (contact.x - release.x) * s, release.y + bm.vy * tau - 0.5 * bm.g * tau * tau, release.z + (contact.z - release.z) * s], visible: true };
      }
      const k = t - tContact;
      return { pos: [contact.x + 9.0 * k, contact.y - 2.0 * k - 0.5 * bm.g * k * k, contact.z], visible: k <= 0.22 };
    };
    keys = [
      { name: "TOSS", t: S.toss / FPS }, { name: "TROPHY", t: S.trophy / FPS },
      { name: "RACKET DROP", t: S.drop / FPS }, { name: "CONTACT", t: S.contact / FPS },
      { name: "FINISH", t: S.finish / FPS },
    ];
    tossLine = meta.tossLine; launchLine = meta.launchLine;
    speedNorm = 26.0;                                      // v4.2 리본 속도 정규화(최고 31.9 m/s → 1.0)
  } else {
    // 6개 스윙 v2.2: 합성 입·출구 공 경로 + 4단계(발리·스매시) / 5단계(포핸드·투핸드 백·원핸드 백)
    const tHit = S.contact / FPS;
    const cpt = meta.contactPoint || [0, 1.2, 0];
    const G_RIG = 9.81 / RIG_UNIT_M;
    const bIn = (meta.ball && meta.ball.in) || { v: [-15, -4, 0], lead: 0.6 };
    const bOut = (meta.ball && meta.ball.out) || { v: [30, 8, 0], tail: 0.28 };
    const ballPosAt = (tau, b) => [cpt[0] + b.v[0] * tau, cpt[1] + b.v[1] * tau - 0.5 * G_RIG * tau * tau, cpt[2] + b.v[2] * tau];
    ballAt = function (t) {
      const tau = t - tHit;
      if (tau <= 0) {
        if (-tau > (bIn.lead || 0.6)) return { pos: cpt, visible: false };
        return { pos: ballPosAt(tau, bIn), visible: true };
      }
      if (tau > (bOut.tail || 0.28)) return { pos: cpt, visible: false };
      return { pos: ballPosAt(tau, bOut), visible: true };
    };
    inLine = []; outLine = [];
    {
      const n = 36, lead = bIn.lead || 0.6;
      for (let i = 0; i <= n; i++) { const tau = -lead * (1 - i / n); const p = ballPosAt(tau, bIn); inLine.push({ x: p[0], y: p[1], z: p[2] }); }
      const m = 14, tail = bOut.tail || 0.28;
      for (let i = 0; i <= m; i++) { const tau = tail * (i / m); const p = ballPosAt(tau, bOut); outLine.push({ x: p[0], y: p[1], z: p[2] }); }
    }
    keys = [
      { name: "READY", t: S.ready / FPS }, { name: "TAKEBACK", t: S.takeback / FPS },
      { name: "CONTACT", t: S.contact / FPS }, { name: "FINISH", t: S.finish / FPS },
    ];
    speedNorm = Math.max(10, ((meta.measured && meta.measured.peak && meta.measured.peak.speed100) || 20) * 1.25);
  }

  // ── 3.13: 공 궤적(임팩트 전·후) — meta.ball.path 가 있으면 9종 전부 이것을 쓴다 ──
  //   path.in / path.out: [[t_rel_s, x, y, z], ...] (임팩트 기준 상대시간 · rig 단위) · bounce: [t_rel, x, y, z]
  //   3.14: 노트 사이 보간을 선형 → 비균일 Catmull-Rom 3차(Hermite) 로 교체 — 0.08× 슬로모션에서 공 궤적의 방향 꺾임 제거.
  //         제어점(노트)은 그대로 지나므로 노트 위치·타이밍은 동일하고 노트 사이만 C¹ 로 매끄럽다.
  let bouncePt = null, ballPathInfo = null;
  if (meta.ball && meta.ball.path && Array.isArray(meta.ball.path.out)) {
    const bp = meta.ball.path;
    const tC = S.contact / FPS;
    const mkSampler = (arr) => {
      if (!arr || arr.length < 2) return null;
      const ts = arr.map(q => q[0]);
      const n = arr.length;
      const at = (t) => {
        if (t < ts[0] || t > ts[ts.length - 1]) return null;
        let lo = 0, hi = ts.length - 1;
        while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (ts[mid] <= t) lo = mid; else hi = mid; }
        const t0 = ts[lo], t1 = ts[hi], h = (t1 - t0) || 1e-9, u = (t - t0) / h;
        const u2 = u * u, u3 = u2 * u;
        const h00 = 2 * u3 - 3 * u2 + 1, h10 = u3 - 2 * u2 + u, h01 = -2 * u3 + 3 * u2, h11 = u3 - u2;
        // Catmull-Rom 접선 m_i = (P_{i+1} − P_{i−1}) / (t_{i+1} − t_{i−1}); 양 끝은 한쪽 차분.
        const hasM = lo > 0, hasN = hi < n - 1;
        const dtM = hasM ? (ts[lo + 1] - ts[lo - 1]) : h;
        const dtN = hasN ? (ts[hi + 1] - ts[hi - 1]) : h;
        const out = [0, 0, 0];
        for (let c = 1; c <= 3; c++) {
          const p0 = arr[lo][c], p1 = arr[hi][c];
          const m0 = hasM ? (arr[lo + 1][c] - arr[lo - 1][c]) / dtM : (p1 - p0) / h;
          const m1 = hasN ? (arr[hi + 1][c] - arr[hi - 1][c]) / dtN : (p1 - p0) / h;
          out[c - 1] = h00 * p0 + h10 * h * m0 + h01 * p1 + h11 * h * m1;
        }
        return out;
      };
      return { at, t0: ts[0], t1: ts[ts.length - 1], first: arr[0].slice(1), last: arr[arr.length - 1].slice(1) };
    };
    const sIn = mkSampler(bp.in), sOut = mkSampler(bp.out);
    const baseAt = ballAt;
    ballAt = function (t) {
      const tau = t - tC;
      if (tau < 0 && sIn) {
        const p = sIn.at(tau);
        if (p) return { pos: p, visible: true };
        return { pos: tau < sIn.t0 ? sIn.first : sIn.last, visible: false };
      }
      if (tau > 0 && sOut) {
        const p = sOut.at(tau);
        if (p) return { pos: p, visible: true };
        return { pos: sOut.last, visible: false };
      }
      return baseAt(t);
    };
    if (sIn) inLine = bp.in.map(q => ({ x: q[1], y: q[2], z: q[3] }));
    if (sOut) outLine = bp.out.map(q => ({ x: q[1], y: q[2], z: q[3] }));
    if (bp.bounce && bp.bounce.length === 4) bouncePt = { t: bp.bounce[0] + tC, pos: [bp.bounce[1], bp.bounce[2], bp.bounce[3]] };
    ballPathInfo = { kind: bp.kind || "", launchDeg: bp.launchDeg, entryDeg: bp.entryDeg, speedOut: bp.speedOut, speedIn: bp.speedIn,
      landing: bp.landing || null, netClearM: bp.netClearM, bounceT: bp.bounce ? bp.bounce[0] + tC : null, nIn: bp.in ? bp.in.length : 0, nOut: bp.out ? bp.out.length : 0 };
  }

  const motion = {
    fps: FPS, N, duration: meta.duration, meta, stagesRel: S,
    knots: K, knotFps: KFPS, knotStepMs: 1000 / KFPS, order: 3, continuous: true,
    Y, M,
    keys,
    inLine, outLine, tossLine, launchLine,
    speedNorm,
    ballAt,
    bouncePoint: bouncePt,
    ballPath: ballPathInfo,
    sampleAtTime,
    evalPack, evalChannel,
    sampleFrame(f) { return sampleAtTime(Math.max(0, Math.min(N, f)) / FPS); },
    // virtual 1 ms dense frames, materialised on demand (spline evaluation at i/1000) — keeps every v4.x
    // helper (measure, pickContactV33, ribbon, __pro) working without a 2 MB baked table.
    get frames() { return denseProxy; },
  };

  // v4.1: racket-head path at the 5 ms knots + speed (m/s) — precomputed once for the swing ribbon
  motion.headAtKnot = new Float64Array(K * 3);
  motion.speedAtKnot = new Float64Array(K);
  for (let k = 0; k < K; k++) {
    motion.headAtKnot[k * 3] = Y[k * PACK + 225]; motion.headAtKnot[k * 3 + 1] = Y[k * PACK + 226]; motion.headAtKnot[k * 3 + 2] = Y[k * PACK + 227];
  }
  for (let k = 0; k < K; k++) {
    const a = Math.max(0, k - 1), b = Math.min(K - 1, k + 1), dt = (b - a) / KFPS;
    motion.speedAtKnot[k] = Math.hypot(
      Y[b * PACK + 225] - Y[a * PACK + 225], Y[b * PACK + 226] - Y[a * PACK + 226], Y[b * PACK + 227] - Y[a * PACK + 227]) / dt * RIG_UNIT_M;
  }
  motion.headAt = (f) => [evalChannel(f / FPS, 225), evalChannel(f / FPS, 226), evalChannel(f / FPS, 227)];

  const denseTarget = new Array(N + 1);
  const denseProxy = new Proxy(denseTarget, {
    get(tgt, prop, recv) {
      if (prop === "length") return N + 1;
      if (typeof prop === "string" && prop.length > 0) {
        const i = +prop;
        if (Number.isInteger(i) && i >= 0 && i <= N) return motion.sampleFrame(i);
      }
      return Reflect.get(tgt, prop, recv);
    },
    has(tgt, prop) {
      if (prop === "length") return true;
      if (typeof prop === "string" && prop.length > 0) {
        const i = +prop;
        if (Number.isInteger(i) && i >= 0 && i <= N) return true;
      }
      return Reflect.has(tgt, prop);
    },
  });
  return motion;
}
