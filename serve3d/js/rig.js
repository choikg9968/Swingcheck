// CC0 53본 휴머노이드 GLB(human.glb)를 33관절(정규화 좌표: 골반 원점·몸통길이 1·y 위)로 구동하는 리그와
// v3.11 방송용 매트 슬레이트 PBR(MeshStandardMaterial) + Fresnel 림. (build/android/swing3d/page/js/gl3d.js 의 리그 로직을 이식)
import * as THREE from "../../vendor/three.module.js";
import { GLTFLoader } from "../../vendor/GLTFLoader.js";
import { clone as cloneSkinned } from "../../vendor/SkeletonUtils.js";

const BONES = ["pelvis", "spine_01", "spine_02", "spine_03", "neck_01", "head",
  "clavicle_l", "upperarm_l", "lowerarm_l", "hand_l",
  "clavicle_r", "upperarm_r", "lowerarm_r", "hand_r",
  "thigh_l", "calf_l", "foot_l", "ball_l", "thigh_r", "calf_r", "foot_r", "ball_r"];
// v3: 오른손 손가락 15본(검지·중지·약지·소지·엄지 × 3관절) — 컨티넨탈 그립 주먹 감기용
const FINGERS_R = ["index_01_r", "index_02_r", "index_03_r", "middle_01_r", "middle_02_r", "middle_03_r",
  "ring_01_r", "ring_02_r", "ring_03_r", "pinky_01_r", "pinky_02_r", "pinky_03_r",
  "thumb_01_r", "thumb_02_r", "thumb_03_r"];
// 주먹 그립 기본 굴곡각(도): [01 MCP, 02 PIP, 03 DIP] — handGrip 옵션으로 조절
const DEFAULT_GRIP_CURL = {
  index: [52, 62, 34], middle: [68, 80, 44], ring: [92, 100, 58], pinky: [96, 100, 58], thumb: [70, 60, 70]
};
// v2.1: 왼손 5손가락 15본 — 양손 백핸드 왼손 그립을 오른손과 같은 원-접선 솔버로 핸들 둘레에 감는다
const FINGERS_L = ["index_01_l", "index_02_l", "index_03_l", "middle_01_l", "middle_02_l", "middle_03_l",
  "ring_01_l", "ring_02_l", "ring_03_l", "pinky_01_l", "pinky_02_l", "pinky_03_l", "thumb_01_l", "thumb_02_l", "thumb_03_l"];
const ALL_BONES = BONES.concat(FINGERS_R, FINGERS_L);
const COS41 = Math.cos(41 * Math.PI / 180), SIN41 = Math.sin(41 * Math.PI / 180);   // 라켓 샤프트 ↔ 손바닥 프레임 41° (bake·extract와 동일)

function v3(x, y, z) { return new THREE.Vector3(x || 0, y || 0, z || 0); }
function midW(a, b) { return v3((a.x + b.x) / 2, (a.y + b.y) / 2, ((a.z || 0) + (b.z || 0)) / 2); }

// ── v2.1: 2-bone IK(어깨 → 팔꿈치 → 손목) + 왼손 그립 가중치 ─────────────────────
// solveTwoBoneIK: shoulder 고정, target(이미 reach 안으로 clamp된 점)까지 L1(위팔)·L2(전완)로 풀고
// 팔꿈치 위치를 돌려준다. pole 은 팔꿈치가 향할 방향(축에 수직인 성분만 사용).
//   cos(어깨각) = (L1² + d² − L2²) / (2·L1·d)  →  elbow = sho + dir·(L1·cosA) + pole⊥·(L1·sinA)
export function solveTwoBoneIK(sho, target, L1, L2, pole) {
  const delta = target.clone().sub(sho);
  const d = Math.max(1e-9, delta.length());
  const dir = delta.clone().divideScalar(d);
  const cosA = Math.max(-1, Math.min(1, (L1 * L1 + d * d - L2 * L2) / (2 * L1 * d)));
  const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
  const p = pole.clone().addScaledVector(dir, -pole.dot(dir));
  if (p.lengthSq() < 1e-10) {
    p.set(0, -1, 0).addScaledVector(dir, dir.y);
    if (p.lengthSq() < 1e-10) { p.set(1, 0, 0); p.addScaledVector(dir, -dir.x); }
  }
  p.normalize();
  return { elbow: sho.clone().addScaledVector(dir, L1 * cosA).addScaledVector(p, L1 * sinA), dir, d };
}

// 왼손 그립 가중치(2-bone IK용): 손목 ↔ 핸들 축 수직거리 d(정규화 단위 0.44072 m/unit).
// 손이 핸들에 붙어 있으면(<= 4.6 cm) 1, 떨어지면(>= 7.0 cm) 0으로 C² 감소 → 늦은 피니시의 자연스러운 릴리스.
function smootherstep01(a, b, x) { if (a === b) return x >= b ? 1 : 0; const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * t * (t * (t * 6 - 15) + 10); }
export function leftGripWeight(d) { return 1 - smootherstep01(0.104, 0.158, d); }

let gltfCache = null, gltfLoading = null;
export function loadHuman(url) {
  if (gltfCache) return Promise.resolve(gltfCache);
  if (gltfLoading) return gltfLoading;
  gltfLoading = new Promise((resolve, reject) => {
    const loader = new GLTFLoader();
    loader.load(url, g => { gltfCache = g; resolve(g); },
      undefined, err => { gltfLoading = null; reject(err); });
  });
  return gltfLoading;
}

// ── 리그 준비(바인드 자세 기준값) ─────────────────────────────────────────────
const _m4 = new THREE.Matrix4();
const _r = new THREE.Vector3(), _u = new THREE.Vector3(), _f = new THREE.Vector3();
function frameQuat(right, up) {
  _r.copy(right);
  if (_r.lengthSq() < 1e-12) _r.set(1, 0, 0);
  _r.normalize();
  _u.copy(up);
  _u.addScaledVector(_r, -_u.dot(_r));
  if (_u.lengthSq() < 1e-12) _u.set(0, 1, 0);
  _u.normalize();
  _f.crossVectors(_r, _u).normalize();
  _m4.makeBasis(_r, _u, _f);
  return new THREE.Quaternion().setFromRotationMatrix(_m4);
}
function deltaQuat(bindQ, targetQ) { return targetQ.clone().multiply(bindQ.clone().invert()); }

export function makeRig(group) {
  const bones = {};
  group.traverse(o => { if (o.isBone) bones[o.name] = o; });
  group.updateMatrixWorld(true);
  const wp = b => b.getWorldPosition(new THREE.Vector3());
  const rest = {};
  for (const name of ALL_BONES) {
    const b = bones[name];
    if (!b) continue;
    rest[name] = { local: b.quaternion.clone(), worldQ: b.getWorldQuaternion(new THREE.Quaternion()), worldP: wp(b) };
  }
  const axis = {};
  for (const name of BONES) {
    const b = bones[name];
    if (!b) continue;
    const child = (b.children || []).find(c => c.isBone
      && !/_0[123]_[lr]$/.test(c.name) && !/^(index|middle|ring|pinky|thumb)_/.test(c.name));
    let dirLocal = v3(0, 1, 0);
    if (child) {
      const d = wp(child).sub(wp(b));
      if (d.lengthSq() > 1e-10) dirLocal = d.normalize().applyQuaternion(rest[name].worldQ.clone().invert());
    }
    axis[name] = dirLocal;
  }
  // ── v3: 오른손 정지 프레임(중수골 m0 · 손가락줄 a0 · 손바닥 법선 p0) + 손가락 굴곡축 ──
  let handRest = null;
  if (bones.hand_r && bones.middle_01_r && bones.index_01_r && bones.pinky_01_r) {
    const m0 = wp(bones.middle_01_r).sub(wp(bones.hand_r)).normalize();
    const a0 = wp(bones.pinky_01_r).sub(wp(bones.index_01_r));
    a0.addScaledVector(m0, -a0.dot(m0)).normalize();
    const p0 = new THREE.Vector3().crossVectors(m0, a0).normalize();
    const z0 = new THREE.Vector3().crossVectors(m0, p0).normalize();
    const fingerAxis = {};
    for (const f of ["index", "middle", "ring", "pinky", "thumb"]) {
      const b1 = bones[f + "_01_r"], b2 = bones[f + "_02_r"], b3 = bones[f + "_03_r"];
      if (!b1 || !b2 || !b3) continue;
      const d = wp(b3).sub(wp(b2)).normalize();
      const axW = new THREE.Vector3().crossVectors(d, p0).normalize();
      for (const [nm, bb] of [[f + "_01_r", b1], [f + "_02_r", b2], [f + "_03_r", b3]]) {
        const axL = axW.clone().applyQuaternion(rest[nm].worldQ.clone().invert()).normalize();
        fingerAxis[nm] = axL;
      }
    }
    // 손바닥 치수(정규화 단위): 손목→중수골 끝, 손목→약지/검지 관절 폭, 손 두께
    handRest = {
      m0, a0, p0, z0, fingerAxis,
      metacarpal: wp(bones.middle_01_r).distanceTo(wp(bones.hand_r)),
      width: wp(bones.pinky_01_r).distanceTo(wp(bones.index_01_r)),
      thumbBase: wp(bones.thumb_01_r).sub(wp(bones.hand_r)),
    };
  }
  const bPel = bones.pelvis, bS3 = bones.spine_03, bH = bones.head, bN = bones.neck_01;
  const tL = bones.thigh_l, tR = bones.thigh_r, sL = bones.upperarm_l, sR = bones.upperarm_r;
  const bindFrame = {};
  if (bPel && tL && tR && bS3) bindFrame.pelvis = frameQuat(wp(tR).sub(wp(tL)), wp(bS3).sub(wp(bPel)));
  if (sL && sR && bS3 && bPel) bindFrame.chest = frameQuat(wp(sR).sub(wp(sL)), wp(bS3).sub(wp(bPel)));
  if (bH && bN && sL && sR) bindFrame.head = frameQuat(wp(sR).sub(wp(sL)), wp(bH).sub(wp(bN)));
  const torsoLen = (sL && sR && bPel) ? midW(wp(sL), wp(sR)).sub(wp(bPel)).length() : 0.52;

  // ── v3.1: 손가락 5개 체인(관절→다음 관절 방향 로컬 축 · 마디 길이 · 패드 반지름) ──
  //   핸들 축 둘레를 감싸도록 각 마디를 직접 조준(applyGripWrap)하는 데 쓴다.
  const FINGER_RF = { index: 0.021, middle: 0.021, ring: 0.021, pinky: 0.017, thumb: 0.027 };
  const FINGER_L3 = { index: 0.060, middle: 0.058, ring: 0.058, pinky: 0.048, thumb: 0.062 };
  const fingers = {};
  const fingerAim = {};
  const fv = (a, b) => wp(b).sub(wp(a));
  for (const f of ["index", "middle", "ring", "pinky", "thumb"]) {
    const n1 = f + "_01_r", n2 = f + "_02_r", n3 = f + "_03_r";
    if (!bones[n1] || !bones[n2] || !bones[n3]) continue;
    const d1 = fv(bones[n1], bones[n2]); const L1 = d1.length(); d1.normalize();
    const d2 = fv(bones[n2], bones[n3]); const L2 = d2.length(); d2.normalize();
    const ax1 = d1.clone().applyQuaternion(rest[n1].worldQ.clone().invert()).normalize();
    const ax2 = d2.clone().applyQuaternion(rest[n2].worldQ.clone().invert()).normalize();
    const ax3 = d2.clone().applyQuaternion(rest[n3].worldQ.clone().invert()).normalize();
    fingerAim[n1] = ax1; fingerAim[n2] = ax2; fingerAim[n3] = ax3;
    const inv = 1 / torsoLen;   // gltf 단위 → 정규화 단위(리그 스케일)
    fingers[f] = { names: [n1, n2, n3], L: [L1 * inv, L2 * inv, FINGER_L3[f] || L2 * inv * 0.8], rf: FINGER_RF[f] || 0.02 };
  }
  // 머리 정면 로컬 축(rest 자세에서 mesh는 +Z를 바라본다) — 시선 look-at용
  const headFwdLocal = rest.head ? new THREE.Vector3(0, 0, 1).applyQuaternion(rest.head.worldQ.clone().invert()).normalize() : new THREE.Vector3(0, 0, 1);
  // ── v2.1: 왼손 정지 프레임 + 왼손 손가락 5개 체인(15본) — 양손 백핸드 왼손 그립(오른손의 x-거울) ──
  let handRestL = null, fingersL = {}, fingerAimL = {}, fingerAxisL = {};
  if (handRest && bones.hand_l) {
    const m0L = new THREE.Vector3(-handRest.m0.x, handRest.m0.y, handRest.m0.z);
    const p0L = new THREE.Vector3(-handRest.p0.x, handRest.p0.y, handRest.p0.z);
    const z0L = new THREE.Vector3().crossVectors(m0L, p0L).normalize();
    handRestL = { m0: m0L, p0: p0L, z0: z0L, fingerAxisL };
    for (const f of ["index", "middle", "ring", "pinky", "thumb"]) {
      const n1 = f + "_01_l", n2 = f + "_02_l", n3 = f + "_03_l";
      if (!bones[n1] || !bones[n2] || !bones[n3]) continue;
      const d1 = fv(bones[n1], bones[n2]); const L1 = d1.length(); d1.normalize();
      const d2 = fv(bones[n2], bones[n3]); const L2 = d2.length(); d2.normalize();
      fingerAimL[n1] = d1.clone().applyQuaternion(rest[n1].worldQ.clone().invert()).normalize();
      fingerAimL[n2] = d2.clone().applyQuaternion(rest[n2].worldQ.clone().invert()).normalize();
      fingerAimL[n3] = d2.clone().applyQuaternion(rest[n3].worldQ.clone().invert()).normalize();
      // v3.13.1: 왼손 손가락 굽힘 축 (손바닥 쪽 + 각도 = 손바닥으로 굽힘)
      const axW = new THREE.Vector3().crossVectors(d2, p0L).normalize();
      for (const nm of [n1, n2, n3]) fingerAxisL[nm] = axW.clone().applyQuaternion(rest[nm].worldQ.clone().invert()).normalize();
      const inv = 1 / torsoLen;
      fingersL[f] = { names: [n1, n2, n3], L: [L1 * inv, L2 * inv, FINGER_L3[f] || L2 * inv * 0.8], rf: FINGER_RF[f] || 0.02 };
    }
  }
  return { group, bones, rest, axis, bindFrame, torsoLen, handRest, fingers, fingerAim, handRestL, fingersL, fingerAimL, headFwdLocal };
}

// ── v3.13.1: 왼손 손바닥 프레임 직접 지정 (m: 손목→중수골, p: 손바닥 법선) — 오른손 applyRightHand 의 왼손 대응 ──
// w(0..1) 가 있으면 현재 손 자세에서 slerp (해제·블렌드용).
export function applyLeftHand(rig, hand, w) {
  const hb = rig.bones.hand_l;
  if (!hb || !rig.handRestL || !hand) return;
  const hr = rig.handRestL;
  const m = new THREE.Vector3(hand.m[0], hand.m[1], hand.m[2]).normalize();
  const p = new THREE.Vector3(hand.p[0], hand.p[1], hand.p[2]);
  p.addScaledVector(m, -p.dot(m));
  if (p.lengthSq() < 1e-8) p.copy(hr.p0);
  p.normalize();
  const z = new THREE.Vector3().crossVectors(m, p).normalize();
  const B0 = new THREE.Matrix4().makeBasis(hr.m0, hr.p0, hr.z0);
  const B1 = new THREE.Matrix4().makeBasis(m, p, z);
  const dq = new THREE.Quaternion().setFromRotationMatrix(B1.multiply(B0.transpose()));
  const worldQ = dq.multiply(rig.rest.hand_l.worldQ.clone());
  const parentQ = hb.parent.getWorldQuaternion(new THREE.Quaternion());
  const qT = parentQ.clone().invert().multiply(worldQ);
  if (w === undefined || w >= 0.999) hb.quaternion.copy(qT);
  else if (w > 1e-4) hb.quaternion.slerp(qT, w);
  hb.updateMatrixWorld(true);
}

// ── v3.13.1: 왼손 손가락 굽힘 (curl = {index:[a,b,c], ...} 도) — 손바닥 쪽으로 말린다 ──
export function applyLeftCurl(rig, curl, w) {
  if (!curl || !rig.handRestL || !rig.handRestL.fingerAxisL) return;
  const ww = (w === undefined) ? 1 : Math.max(0, Math.min(1, w));
  if (ww <= 1e-4) return;
  for (const f of Object.keys(curl)) {
    const ang = curl[f];
    for (let k = 0; k < 3; k++) {
      const nm = f + "_0" + (k + 1) + "_l";
      const b = rig.bones[nm];
      const ax = rig.handRestL.fingerAxisL[nm];
      if (!b || !ax) continue;
      const qx = new THREE.Quaternion().setFromAxisAngle(ax, ang[k] * Math.PI / 180 * ww);
      b.quaternion.copy(rig.rest[nm].local).multiply(qx);
    }
  }
  rig.group.updateMatrixWorld(true);
}

// ── v3: 오른손 방향(중수골 m · 손바닥 법선 p)을 실측 프레임에서 직접 지정 + 주먹 감긴 ──
// hand: { m:[x,y,z], p:[x,y,z] } (월드 방향, 정규화 단위 좌표계). curl: {index:[a,b,c],...} 생략 시 기본값.
export function applyRightHand(rig, hand, curl) {
  const hb = rig.bones.hand_r;
  if (!hb || !rig.handRest || !hand) return;
  const hr = rig.handRest;
  const m = new THREE.Vector3(hand.m[0], hand.m[1], hand.m[2]).normalize();
  const p = new THREE.Vector3(hand.p[0], hand.p[1], hand.p[2]);
  p.addScaledVector(m, -p.dot(m));
  if (p.lengthSq() < 1e-8) p.copy(hr.p0);
  p.normalize();
  const z = new THREE.Vector3().crossVectors(m, p).normalize();
  const B0 = new THREE.Matrix4().makeBasis(hr.m0, hr.p0, hr.z0);
  const B1 = new THREE.Matrix4().makeBasis(m, p, z);
  const dq = new THREE.Quaternion().setFromRotationMatrix(B1.multiply(B0.transpose()));
  const worldQ = dq.multiply(rig.rest.hand_r.worldQ.clone());
  const parentQ = hb.parent.getWorldQuaternion(new THREE.Quaternion());
  hb.quaternion.copy(parentQ.clone().invert().multiply(worldQ));
  hb.updateMatrixWorld(true);
  if (curl !== null) {
    const c = curl || DEFAULT_GRIP_CURL;
    for (const f of Object.keys(c)) {
      const ang = c[f];
      for (let k = 0; k < 3; k++) {
        const nm = f + "_0" + (k + 1) + "_r";
        const b = rig.bones[nm];
        if (!b || !hr.fingerAxis[nm]) continue;
        const qx = new THREE.Quaternion().setFromAxisAngle(hr.fingerAxis[nm], ang[k] * Math.PI / 180);
        b.quaternion.copy(rig.rest[nm].local).multiply(qx);
      }
    }
    rig.group.updateMatrixWorld(true);
  }
}

// ── v3.1: 핸들 축 둘레를 감싸는 5손가락 솔버 ─────────────────────────────────────
// 라켓 핸들(버트캡→헤드, S)의 표면을 손가락 패드가 정확히 감싸도록, 각 손가락의
// 3마디를 핸들 축에 수직인 평면에서 원(Rc = 핸들 반지름 + 손가락 패드 반지름)에
// 접하는 폴리라인 방향으로 직접 조준한다. 관통(중심선 < 핸들 반지름) 없음.
//   S: 월드 핸들 축(버트캡→헤드 단위벡터), butt: 버트캡 월드 좌표, G: 그립 중심 월드
//   opts.flip: {thumb:true} 처럼 손가락별 감기 방향 반전
const _gw = { c: new THREE.Vector3(), r: new THREE.Vector3(), er: new THREE.Vector3(), et: new THREE.Vector3(), T: new THREE.Vector3(), end: new THREE.Vector3(), d: new THREE.Vector3() };
export function applyGripWrap(rig, S, butt, G, opts) {
  const o = opts || {};
  const scale = o.racketScale || 1.28;
  const flip = o.flip || {};
  const Sx = S.clone().normalize();
  const Bp = new THREE.Vector3(butt[0], butt[1], butt[2]);
  const Gp = new THREE.Vector3(G[0], G[1], G[2]);
  const wp = new THREE.Vector3();
  // 핸들 표면 반지름(버트캡에서 거리 along) — v3.12: 화이트 오버그립 원통(0.02→0.337 로컬)과 같은 프로파일
  const handleR = (along) => racketRadiusAt(along, scale, false);
  for (const f of Object.keys(rig.fingers || {})) {
    const F = rig.fingers[f];
    const b1 = rig.bones[F.names[0]];
    if (!b1) continue;
    const sgn = flip[f] ? -1 : 1;
    const p0 = b1.getWorldPosition(new THREE.Vector3());
    let p = p0.clone();
    let parentQ = b1.parent.getWorldQuaternion(new THREE.Quaternion());
    for (let k = 0; k < 3; k++) {
      const L = F.L[k];
      // 현재 점에서 핸들 축까지 수직 평면의 원(중심 c, 반지름 Rc)
      const rel = _gw.r.copy(p).sub(Bp);
      const along = rel.dot(Sx);
      const Rc = handleR(along) + F.rf;
      _gw.c.copy(Bp).addScaledVector(Sx, along);
      _gw.r.copy(p).sub(_gw.c);
      const D = Math.max(1e-6, _gw.r.length());
      _gw.er.copy(_gw.r).divideScalar(D);
      _gw.et.crossVectors(Sx, _gw.er).normalize().multiplyScalar(sgn);
      const dir = _gw.d;
      if (D > Rc + 1e-4) {
        const distT = Math.sqrt(Math.max(0, D * D - Rc * Rc));
        const beta = Math.acos(Math.min(1, Rc / D));
        _gw.T.copy(_gw.c).addScaledVector(_gw.er, Rc * Math.cos(beta)).addScaledVector(_gw.et, Rc * Math.sin(beta));
        if (L <= distT) {
          dir.copy(_gw.T).sub(p).normalize();
        } else {
          const ang = (L - distT) / Rc;
          const erT = _gw.T.clone().sub(_gw.c).normalize();
          const etT = new THREE.Vector3().crossVectors(Sx, erT).normalize().multiplyScalar(sgn);
          _gw.end.copy(_gw.c).addScaledVector(erT, Rc * Math.cos(ang)).addScaledVector(etT, Rc * Math.sin(ang));
          dir.copy(_gw.end).sub(p).normalize();
        }
      } else {
        // 원 위(또는 안쪽): 현(chord) 방향으로 다음 관절을 원 위에 놓는다
        //   현 벡터 ∝ −sin(Δ/2)·er + cos(Δ/2)·et  (Δ = 2·asin(L/2Rc))
        const ang = 2 * Math.asin(Math.max(-0.98, Math.min(0.98, L / (2 * Rc))));
        dir.copy(_gw.et).multiplyScalar(Math.cos(ang / 2)).addScaledVector(_gw.er, -Math.sin(ang / 2)).normalize();
      }
      // 본 조준(부모 월드 쿼터니언 기준 최소 회전)
      const nm = F.names[k];
      const bone = rig.bones[nm];
      if (bone && rig.fingerAim[nm]) {
        const restW = parentQ.clone().multiply(rig.rest[nm].local);
        const axisW = rig.fingerAim[nm].clone().applyQuaternion(restW).normalize();
        const worldQ = new THREE.Quaternion().setFromUnitVectors(axisW, dir.clone()).multiply(restW);
        bone.quaternion.copy(parentQ.clone().invert().multiply(worldQ));
        parentQ = worldQ;
        bone.updateMatrixWorld(true);
      }
      p.addScaledVector(dir, L);
    }
  }
  rig.group.updateMatrixWorld(true);
}

// ── v2.1: 양손 백핸드 왼손 그립 정렬 ────────────────────────────────────────────
// 왼손목이 핸들 축 근처에 있을 때 왼손 프레임을 오른손 그립과 같은 롤로 만들고(손바닥 법선 p 는
// 라디얼에서 51° 기울어짐 — 오른손 실측 프레임에서 p·(−e)=cos51=0.6291 상수), 왼손 5손가락을
// applyGripWrap 와 같은 원-접선 솔버로 핸들에 감는다. 손가락 베이스 01 위치가 오른손처럼 축 가까이에 온다.
// 멀 때(늦은 피니시 릴리스)는 weight 0 → 실측 손 자세 유지. o.weight ∈ [0,1] 로 slerp.
// ── v3.12: 라켓 프로파일 — 오픈 V자 목(요크)·브릿지·화이트 오버그립 (메시 로컬 단위) ──────────
//   로컬 1 = rig 정규화 단위 1.28(racketScale) × 0.44072 m = 0.56412 m.  app.js makeNeonRacket 이
//   이 수치 그대로 지오메트리를 만들고, 아래 racketRadiusAt 이 같은 단면을 손가락 랩 반지름으로 쓴다.
//   · 버트캡(0~0.024) → 화이트 오버그립(0.024~0.3368 = 19.0 cm) → 다크 마감 테이프(0.3368~0.3620)
//   · V자 목 팔: 칼라(0.362)에서 갈라져 후프 아래 양옆(t=33°, 0.1112, 0.6749)으로 합류
//   · 후프: 25.0 cm × 34.0 cm 타원(중심 0.9129) · 전체 길이 0.685 m (1.21428 로컬)
export const RACKET_DIM = Object.freeze({
  m2l: 1 / (0.44072 * 1.28),   // 1 m = 1.772667 로컬
  total: 0.685 * (1 / (0.44072 * 1.28)),     // 1.214277
  hoopW: 0.250 * (1 / (0.44072 * 1.28)),     // 0.443167 (외곽 폭)
  hoopL: 0.340 * (1 / (0.44072 * 1.28)),     // 0.602707 (외곽 길이)
  tube: 0.0175,                               // 후프·목 빔 반지름
  // 후프 타원(TorusGeometry 를 scale.y=hoopSY 로 늘림) — 튜브 단면의 y 반지름( tube×hoopSY )까지 보상해
  // 외곽 폭 0.25 m · 외곽 길이 0.34 m · 전체 길이 0.685 m 가 정확히 맞는다.
  hoopRX: 0.2040834, hoopRY: 0.2775535, hoopSY: 1.36, hoopCY: 0.9129237,
  gripR0: 0.0315, gripR1: 0.0295,            // 오버그립 아래→위 반지름
  buttH: 0.024, buttR: 0.0345,
  gripTop: 0.336807,                          // 0.190 m — 오버그립 끝(다크 칼라 시작)
  collarEnd: 0.3620, collarR1: 0.0285,
  bridgeY: 0.692, bridgeBow: 0.010, bridgeHalf: 0.138, bridgeR: 0.0145,
  // V자 목 팔 중심선 [x(±), y] 와이어프레임 — app.js CatmullRom 곡선 제어점과 같은 순서
  armPts: [[0.0145, 0.3620], [0.0358, 0.4827], [0.0590, 0.5759], [0.0842, 0.6418], [0.1112, 0.6801]],
  armY0: 0.3620, armY1: 0.6801, armX0: 0.0145, armR0: 0.0190, armR1: 0.0175,
  armJoin: [0.1337, 0.7000]                    // 곡선 끝(후프 튜브 안쪽, 합류점 접선 방향) — 합류점은 armPts 마지막
});

// v3.12: 라켓 표면 반지름 프로파일 (along: 버트캡→헤드 rig 정규화 거리, scale: racketScale)
//  · throat=false: 버트캡 + 화이트 오버그립 원통
//  · throat=true : 그립 → 칼라 → V자 목 두 팔의 외곽 엔벨로프(축→팔 바깥면) → 후프 하단 타원
//    (원핸드 백 왼손은 applyLeftGrip 이 o.axisX 와 함께 racketArmAt 으로 왼쪽 팔 하나를 직접 감는다 —
//     이 엔벨로프는 gripCheck 진단·범용 랩용)
export function racketRadiusAt(along, scale, throat) {
  const R = RACKET_DIM;
  const y = along / scale;
  if (y < R.buttH + 0.002) return R.buttR * scale;                       // 버트캡
  if (y <= R.gripTop) {                                                   // 화이트 오버그립
    const u = Math.max(0, Math.min(1, (y - R.buttH) / (R.gripTop - R.buttH)));
    return (R.gripR0 + (R.gripR1 - R.gripR0) * u) * scale;
  }
  if (!throat) return R.gripR1 * scale;
  if (y <= R.collarEnd) {                                                 // 다크 칼라 테이퍼
    const u = (y - R.gripTop) / (R.collarEnd - R.gripTop);
    return (R.gripR1 + (R.collarR1 - R.gripR1) * u) * scale;
  }
  if (y <= R.armY1) {                                                     // V자 목 팔 엔벨로프
    const a = racketArmAt(y);
    return (a.x + a.r) * scale;
  }
  // 요크 위(브릿지·후프 하단): 타원 후프 엔벨로프
  const dy = (y - R.hoopCY) / R.hoopRY;
  const k = Math.max(0, 1 - dy * dy);
  return (R.hoopRX * Math.sqrt(k) + R.tube) * scale;
}

// v3.12: V자 목 팔 하나의 중심선 반지름 x(y) 와 빔 반지름 r(y) (랙 로컬 y).
//   app.js 의 CatmullRom 팔 곡선과 같은 제어점·같은 반지름 함수를 쓴다 —
//   원핸드 백 왼손(throat 랩)이 축 주변 원통이 아니라 실제 왼쪽 팔 둘레를 감싸도록.
export function racketArmAt(y) {
  const R = RACKET_DIM, pts = R.armPts;
  const y1 = pts[pts.length - 1][1];
  const u = Math.max(0, Math.min(1, (y - R.armY0) / (R.armY1 - R.armY0)));
  const r = R.armR0 + (R.armR1 - R.armR0) * u;
  if (y <= R.armY0) return { x: R.armX0, r: r };
  if (y >= y1) return { x: pts[pts.length - 1][0], r: r };
  let i = 0;
  while (i < pts.length - 2 && y > pts[i + 1][1]) i++;
  const a = pts[i], b = pts[i + 1];
  const t = Math.max(0, Math.min(1, (y - a[1]) / (b[1] - a[1])));
  return { x: a[0] + (b[0] - a[0]) * t, r: r };
}

export function applyLeftGrip(rig, S, butt, opts) {
  const o = opts || {};
  const w = Math.max(0, Math.min(1, o.weight === undefined ? 1 : o.weight));
  const hr = rig.handRestL, hb = rig.bones.hand_l;
  if (!hr || !hb || w <= 1e-4) return 0;
  const scale = o.racketScale || 1.28;
  const Sx = S.clone().normalize();
  const Bp = new THREE.Vector3(butt[0], butt[1], butt[2]);
  const wr = hb.getWorldPosition(new THREE.Vector3());
  const rel = wr.clone().sub(Bp);
  const alongW = rel.dot(Sx);
  const q = Bp.clone().addScaledVector(Sx, alongW);
  const toQ = q.clone().sub(wr);
  const perp = toQ.clone().addScaledVector(Sx, -toQ.dot(Sx));
  if (perp.lengthSq() < 1e-8) return 0;
  const p0 = perp.clone().normalize();                          // 라디얼: 손목 → 핸들 축
  const tilt = (o.palmTilt === undefined) ? Math.acos(0.6291) : o.palmTilt;   // 51.0°
  const pL = p0.clone().multiplyScalar(Math.cos(tilt)).addScaledVector(new THREE.Vector3().crossVectors(Sx, p0), Math.sin(tilt));
  pL.addScaledVector(Sx, -pL.dot(Sx)).normalize();             // 손바닥 법선(축에 수직)
  const m = Sx.clone().multiplyScalar(COS41).addScaledVector(new THREE.Vector3().crossVectors(Sx, pL), -SIN41).normalize();
  const z = new THREE.Vector3().crossVectors(m, pL).normalize();
  const B0 = new THREE.Matrix4().makeBasis(hr.m0, hr.p0, hr.z0);
  const B1 = new THREE.Matrix4().makeBasis(m, pL, z);
  const dq = new THREE.Quaternion().setFromRotationMatrix(B1.multiply(B0.transpose()));
  const worldQ = dq.multiply(rig.rest.hand_l.worldQ.clone());
  const parentQ0 = hb.parent.getWorldQuaternion(new THREE.Quaternion());
  hb.quaternion.slerp(parentQ0.clone().invert().multiply(worldQ), w);
  hb.updateMatrixWorld(true);
  // ── 왼손 검지·엄지 감기 ──
  const flip = o.flip || {};
  const handleR = (along) => racketRadiusAt(along, scale, !!o.throat);
  for (const f of Object.keys(rig.fingersL || {})) {
    const F = rig.fingersL[f];
    const b1 = rig.bones[F.names[0]];
    if (!b1) continue;
    const sgn = flip[f] ? -1 : 1;
    let p = b1.getWorldPosition(new THREE.Vector3()).clone();
    let parentQ = b1.parent.getWorldQuaternion(new THREE.Quaternion());
    for (let k = 0; k < 3; k++) {
      const L = F.L[k];
      const relp = p.clone().sub(Bp);
      const along = relp.dot(Sx);
      let Rc, c;
      // 3.12.1: ik(양손 백핸드) 그립이라도 손가락이 V자 목 구간(칼라 끝 ~ 목 팔 끝)에 있으면 목 팔을 감는다 —
      //        스플릿스텝 착지처럼 손이 목(20.4~38.4 cm)에 있을 때 핸들 축 반지름으로 감으면 목팔 안으로 파고든다.
      const localY = along / scale;
      const inThroatSpan = localY >= RACKET_DIM.collarEnd && localY <= RACKET_DIM.armY1;
      if ((o.throat || inThroatSpan) && o.axisX) {
        // v3.12: 오픈 V자 목 — 손가락이 속한 쪽(side)의 목 팔 중심선 둘레를 감는다.
        // v3.13.1: V목 하단(좁은 목)에서는 팔 중심이 축에 가까워 손가락 원이 반대 팔을 파고들므로,
        //   armOff/RcArm 비율에 따라 단일 팔 랩 ↔ 축 중심 목 외곽(엔벨롭) 원통으로 연속 혼합한다.
        const arm = racketArmAt(along / scale);
        const side = relp.dot(o.axisX) >= 0 ? 1 : -1;
        const armOff = arm.x * scale;
        const RcArm = (arm.r + F.rf) * scale;
        const ratio = armOff / Math.max(1e-6, RcArm);
        const tArm = smootherstep01(0.98, 1.16, ratio);
        const RcEnv = racketRadiusAt(along, scale, true) + F.rf * scale;
        c = Bp.clone().addScaledVector(Sx, along).addScaledVector(o.axisX, side * armOff * tArm);
        Rc = RcEnv * (1 - tArm) + RcArm * tArm;
      } else {
        Rc = handleR(along) + F.rf;
        c = Bp.clone().addScaledVector(Sx, along);
      }
      const rvec = p.clone().sub(c);
      const D = Math.max(1e-6, rvec.length());
      const er = rvec.clone().divideScalar(D);
      const et = new THREE.Vector3().crossVectors(Sx, er).normalize().multiplyScalar(sgn);
      const dir = new THREE.Vector3();
      if (D > Rc + 1e-4) {
        const distT = Math.sqrt(Math.max(0, D * D - Rc * Rc));
        const beta = Math.acos(Math.min(1, Rc / D));
        const T = c.clone().addScaledVector(er, Rc * Math.cos(beta)).addScaledVector(et, Rc * Math.sin(beta));
        if (L <= distT) dir.copy(T).sub(p).normalize();
        else {
          const ang = (L - distT) / Rc;
          const erT = T.clone().sub(c).normalize();
          const etT = new THREE.Vector3().crossVectors(Sx, erT).normalize().multiplyScalar(sgn);
          dir.copy(c).addScaledVector(erT, Rc * Math.cos(ang)).addScaledVector(etT, Rc * Math.sin(ang)).sub(p).normalize();
        }
      } else {
        const ang = 2 * Math.asin(Math.max(-0.98, Math.min(0.98, L / (2 * Rc))));
        dir.copy(et).multiplyScalar(Math.cos(ang / 2)).addScaledVector(er, -Math.sin(ang / 2)).normalize();
      }
      const nm = F.names[k];
      const bone = rig.bones[nm];
      if (bone && rig.fingerAimL[nm]) {
        const restW = parentQ.clone().multiply(rig.rest[nm].local);
        const axisW = rig.fingerAimL[nm].clone().applyQuaternion(restW).normalize();
        const wq = new THREE.Quaternion().setFromUnitVectors(axisW, dir.clone()).multiply(restW);
        const qT = parentQ.clone().invert().multiply(wq);
        bone.quaternion.slerp(qT, w);
        parentQ = wq;
        bone.updateMatrixWorld(true);
      }
      p.addScaledVector(dir, L);
    }
  }
  rig.group.updateMatrixWorld(true);
  return w;
}

// ── v3.1: 목·머리 시선 look-at (목 관절 한계 클램프 · 블렌딩) ───────────────────
// applyPose가 세운 실측 머리 자세를 기준으로, target 방향을 chest 프레임에서
// yaw/pitch 한계로 클램프한 뒤 weight만큼 회전을 더한다(neck 40% · head 60%).
export function applyHeadLook(rig, target, weight, limits) {
  const w = Math.max(0, Math.min(1, weight));
  if (!rig || !rig.bones.head || !rig.bones.neck_01 || w <= 1e-4) return;
  const head = rig.bones.head, neck = rig.bones.neck_01;
  const hp = head.getWorldPosition(new THREE.Vector3());
  const fCur = rig.headFwdLocal.clone().applyQuaternion(head.getWorldQuaternion(new THREE.Quaternion())).normalize();
  const dRaw = target.clone().sub(hp);
  if (dRaw.lengthSq() < 1e-8) return;
  dRaw.normalize();
  // chest 프레임(neck 부모 = spine_03 월드 쿼터니언 기준, 상방은 월드 +Y 기준으로 직교화)
  const spineQ = neck.parent ? neck.parent.getWorldQuaternion(new THREE.Quaternion()) : new THREE.Quaternion();
  // chest 축: 상방 = torso up, 정면 = spine +Z ... 실측 흉추 기준으로 클램프하기 위해
  // applyPose의 chest 프레임과 같은 정의(어깨 오른쪽·흉추 위)를 rig.bones에서 직접 얻는다.
  const shL = rig.bones.upperarm_l ? rig.bones.upperarm_l.getWorldPosition(new THREE.Vector3()) : null;
  const shR = rig.bones.upperarm_r ? rig.bones.upperarm_r.getWorldPosition(new THREE.Vector3()) : null;
  const sp = rig.bones.spine_02 ? rig.bones.spine_02.getWorldPosition(new THREE.Vector3()) : hp.clone().add(new THREE.Vector3(0, -0.5, 0));
  const upRef = hp.clone().sub(sp).normalize();
  let rightRef;
  if (shL && shR) rightRef = shR.clone().sub(shL).normalize(); else rightRef = new THREE.Vector3(1, 0, 0);
  rightRef.addScaledVector(upRef, -rightRef.dot(upRef)).normalize();
  const fwdRef = new THREE.Vector3().crossVectors(upRef, rightRef).normalize();
  const yaw = Math.atan2(dRaw.dot(rightRef), dRaw.dot(fwdRef));
  const pitch = Math.asin(Math.max(-1, Math.min(1, dRaw.dot(upRef))));
  const lim = limits || {};
  const maxYaw = (lim.yaw === undefined ? 75 : lim.yaw) * Math.PI / 180;
  const maxUp = (lim.up === undefined ? 58 : lim.up) * Math.PI / 180;
  const maxDown = (lim.down === undefined ? 42 : lim.down) * Math.PI / 180;
  const yc = Math.max(-maxYaw, Math.min(maxYaw, yaw));
  const pc = Math.max(-maxDown, Math.min(maxUp, pitch));
  const fDes = new THREE.Vector3()
    .addScaledVector(rightRef, Math.sin(yc) * Math.cos(pc))
    .addScaledVector(upRef, Math.sin(pc))
    .addScaledVector(fwdRef, Math.cos(yc) * Math.cos(pc)).normalize();
  // 현재 머리 정면 → 클램프된 목표 방향 회전(최소 회전)을 weight만큼
  const qFull = new THREE.Quaternion().setFromUnitVectors(fCur, fDes);
  const id = new THREE.Quaternion();
  const qHead = new THREE.Quaternion().slerpQuaternions(id, qFull, w);
  const qNeck = new THREE.Quaternion().slerpQuaternions(id, qFull, w * 0.40);
  const neckW0 = neck.getWorldQuaternion(new THREE.Quaternion());
  const headW0 = head.getWorldQuaternion(new THREE.Quaternion());
  const spineW = neck.parent.getWorldQuaternion(new THREE.Quaternion());
  const neckW1 = qNeck.clone().multiply(neckW0).normalize();
  const headW1 = qHead.clone().multiply(headW0).normalize();
  neck.quaternion.copy(spineW.clone().invert().multiply(neckW1));
  head.quaternion.copy(neckW1.clone().invert().multiply(headW1));
  rig.group.updateMatrixWorld(true);
}

// 왼손은 열린 손(토스) 유지: 정지 자세 그대로 (별도 처리 없음)


function aimBone(rig, name, parentWorldQ, targetDir) {
  const b = rig.bones[name];
  if (!b) return parentWorldQ;
  const r = rig.rest[name];
  const restWorld = parentWorldQ.clone().multiply(r.local);
  const axisW = rig.axis[name].clone().applyQuaternion(restWorld).normalize();
  let dir = targetDir.clone();
  if (dir.lengthSq() < 1e-10) dir = axisW.clone();
  dir.normalize();
  const worldQ = new THREE.Quaternion().setFromUnitVectors(axisW, dir).multiply(restWorld);
  b.quaternion.copy(parentWorldQ.clone().invert().multiply(worldQ));
  return worldQ;
}

// pts: 33개 {x,y,z} (정규화 좌표, y 위). 없으면 null.
// frame(선택): { pelvisUp:[x,y,z], chestUp:[x,y,z] } — 실측 척추 방향(어깨선 기울기와 직교하도록).
export function applyPose(rig, pts, frame) {
  if (!pts) return;
  const P = i => {
    const q = pts[i];
    return (q && isFinite(q.x) && isFinite(q.y)) ? v3(q.x, q.y, q.z || 0) : null;
  };
  const hips = (P(23) && P(24)) ? midW(P(23), P(24)) : v3(0, 0, 0);
  rig.group.position.copy(hips).add(rig.rootOffsetComp || v3(0, 0, 0));

  const sho = (P(11) && P(12)) ? midW(P(11), P(12)) : v3(0, 1, 0);
  const hipRight = (P(23) && P(24)) ? P(24).clone().sub(P(23)) : v3(-1, 0, 0);
  const shoRight = (frame && frame.shoRight && frame.shoRight.length === 3)
    ? v3(frame.shoRight[0], frame.shoRight[1], frame.shoRight[2]).normalize()
    : ((P(11) && P(12)) ? P(12).clone().sub(P(11)) : hipRight.clone());
  const up = sho.clone().sub(hips);
  if (up.lengthSq() < 1e-8) up.set(0, 1, 0);
  up.normalize();
  const upPel = (frame && frame.pelvisUp && frame.pelvisUp.length === 3) ? v3(frame.pelvisUp[0], frame.pelvisUp[1], frame.pelvisUp[2]).normalize() : up.clone();
  const upChe = (frame && frame.chestUp && frame.chestUp.length === 3) ? v3(frame.chestUp[0], frame.chestUp[1], frame.chestUp[2]).normalize() : up.clone();
  const dPelvis = rig.bindFrame.pelvis
    ? deltaQuat(rig.bindFrame.pelvis, frameQuat(hipRight, upPel)) : new THREE.Quaternion();
  const dChest = rig.bindFrame.chest
    ? deltaQuat(rig.bindFrame.chest, frameQuat(shoRight, upChe)) : dPelvis.clone();

  const rootQ = rig.bones.pelvis ? rig.bones.pelvis.parent.getWorldQuaternion(new THREE.Quaternion()) : new THREE.Quaternion();
  let pelvisQ = rootQ;
  if (rig.bones.pelvis) {
    pelvisQ = dPelvis.clone().multiply(rig.rest.pelvis.worldQ);
    rig.bones.pelvis.quaternion.copy(rootQ.clone().invert().multiply(pelvisQ));
  }
  let pq = pelvisQ;
  const spine = ["spine_01", "spine_02", "spine_03"];
  for (let i = 0; i < spine.length; i++) {
    const name = spine[i];
    if (!rig.bones[name]) continue;
    const d = dPelvis.clone().slerp(dChest, (i + 1) / spine.length);
    const wq = d.clone().multiply(rig.rest[name].worldQ);
    rig.bones[name].quaternion.copy(pq.clone().invert().multiply(wq));
    pq = wq;
  }
  const spineTopQ = pq;

  let neckQ = spineTopQ;
  if (rig.bindFrame.head && P(7) && P(8)) {
    const earRight = P(8).clone().sub(P(7));
    const earMid = midW(P(7), P(8));
    let fwd = P(0) ? P(0).clone().sub(earMid) : v3(0, 0, 1);
    if (fwd.lengthSq() < 1e-8) fwd = v3(0, 0, 1);
    const headUp = new THREE.Vector3().crossVectors(earRight, fwd);
    if (headUp.lengthSq() < 1e-8) headUp.copy(up);
    const dHead = deltaQuat(rig.bindFrame.head, frameQuat(earRight, headUp));
    const dNeck = dChest.clone().slerp(dHead, 0.45);
    if (rig.bones.neck_01) {
      neckQ = dNeck.clone().multiply(rig.rest.neck_01.worldQ);
      rig.bones.neck_01.quaternion.copy(spineTopQ.clone().invert().multiply(neckQ));
    }
    if (rig.bones.head) {
      const hq = dHead.clone().multiply(rig.rest.head.worldQ);
      rig.bones.head.quaternion.copy(neckQ.clone().invert().multiply(hq));
    }
  } else if (rig.bones.neck_01) {
    neckQ = dChest.clone().multiply(rig.rest.neck_01.worldQ);
    rig.bones.neck_01.quaternion.copy(spineTopQ.clone().invert().multiply(neckQ));
    if (rig.bones.head) {
      const hq = dChest.clone().multiply(rig.rest.head.worldQ);
      rig.bones.head.quaternion.copy(neckQ.clone().invert().multiply(hq));
    }
  }

  function arm(side, sh, el, wr, tip) {
    const c = rig.bones["clavicle_" + side], u = rig.bones["upperarm_" + side];
    const l = rig.bones["lowerarm_" + side], h = rig.bones["hand_" + side];
    let q = spineTopQ;
    if (c && sh) q = aimBone(rig, "clavicle_" + side, q, sh.clone().sub(c.getWorldPosition(new THREE.Vector3())));
    if (!u) return;
    if (el) q = aimBone(rig, "upperarm_" + side, q, el.clone().sub(u.getWorldPosition(new THREE.Vector3())));
    if (l && wr) q = aimBone(rig, "lowerarm_" + side, q, wr.clone().sub(l.getWorldPosition(new THREE.Vector3())));
    if (h) {
      const dir = tip ? tip.clone().sub(h.getWorldPosition(new THREE.Vector3())) : v3(0, -1, 0);
      aimBone(rig, "hand_" + side, q, dir);
    }
  }
  arm("l", P(11), P(13), P(15), P(19));
  arm("r", P(12), P(14), P(16), P(20));

  function leg(side, kn, an, toe) {
    const t = rig.bones["thigh_" + side], c = rig.bones["calf_" + side], f = rig.bones["foot_" + side];
    if (!t) return;
    let q = pelvisQ;
    if (kn) q = aimBone(rig, "thigh_" + side, q, kn.clone().sub(t.getWorldPosition(new THREE.Vector3())));
    if (c && an) q = aimBone(rig, "calf_" + side, q, an.clone().sub(c.getWorldPosition(new THREE.Vector3())));
    if (f) {
      const dir = toe ? toe.clone().sub(f.getWorldPosition(new THREE.Vector3())) : v3(0, 0, 1);
      aimBone(rig, "foot_" + side, q, dir);
    }
  }
  leg("l", P(25), P(27), P(31));
  leg("r", P(26), P(28), P(32));
  rig.group.updateMatrixWorld(true);
}

// ── v3.11: 방송용 매트 슬레이트 PBR + 은은한 프레넬 림 ───────────────────────────
// 3.10까지의 다크 와이어프레임 그리드 셰이더(디버그 느낌)를 걷어내고, 휴먼 메시를
// 매트 슬레이트 MeshStandardMaterial(roughness 0.72 · metalness 0.08)로 칠한다.
//  · onBeforeCompile 로 뷰 의존 프레넬 림(Fresnel rim)을 totalEmissiveRadiance 에 더해
//    어느 각도에서도 어깨·몸통·근육 실루엣이 배경과 분리된다(시각적 노이즈 0).
//  · 기본은 wireframe OFF(매트 PBR). 디버그가 필요할 때만 createBodyMaterial({ wireframe: true }).
export const BODY_LOOK = Object.freeze({
  color: 0x46566d,        // 쿨 슬레이트 — 어두운 배경에서 몸통 회전이 또렷하게 읽히는 톤
  roughness: 0.72,
  metalness: 0.08,
  emissive: 0x080d15,     // 그림자 속 최소한의 톤 유지
  rimColor: 0xa8d0ff,     // 쿨 화이트-블루 림
  rimStrength: 0.85,
  rimPower: 2.4,
  wireframe: false
});

export function createBodyMaterial(opts = {}) {
  const look = Object.assign({}, BODY_LOOK, opts || {});
  const mat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(look.color),
    roughness: look.roughness,
    metalness: look.metalness,
    emissive: new THREE.Color(look.emissive),
    emissiveIntensity: 1.0,
    side: THREE.FrontSide,
    transparent: false,
    depthWrite: true,
    wireframe: look.wireframe === true
  });
  const rim = {
    uRimColor: { value: new THREE.Color(look.rimColor) },
    uRimStrength: { value: look.rimStrength },
    uRimPower: { value: look.rimPower }
  };
  mat.userData.look = { color: look.color, roughness: look.roughness, metalness: look.metalness,
    rimColor: look.rimColor, rimStrength: look.rimStrength, rimPower: look.rimPower, wireframe: look.wireframe === true };
  mat.userData.rim = rim;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uRimColor = rim.uRimColor;
    shader.uniforms.uRimStrength = rim.uRimStrength;
    shader.uniforms.uRimPower = rim.uRimPower;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vRimWPos;\nvarying vec3 vRimWNormal;')
      .replace('#include <skinning_vertex>', `#include <skinning_vertex>
        vRimWPos = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;
        vRimWNormal = normalize( mat3( modelMatrix ) * objectNormal );`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform vec3 uRimColor;
        uniform float uRimStrength;
        uniform float uRimPower;
        varying vec3 vRimWPos;
        varying vec3 vRimWNormal;`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        {
          vec3 rimV = normalize( cameraPosition - vRimWPos );
          float rimF = pow( 1.0 - clamp( dot( normalize( vRimWNormal ), rimV ), 0.0, 1.0 ), uRimPower );
          totalEmissiveRadiance += uRimColor * ( uRimStrength * rimF );
        }`);
  };
  mat.customProgramCacheKey = () => 'sc-body-slate-pbr-v311';
  return mat;
}

// GLB 복제 → 리그 → 스케일/오프셋 → 씬에 추가
export function createBodyInstance(gltf, material, scene) {
  const group = cloneSkinned(gltf.scene);
  const rig = makeRig(group);
  group.traverse(m => {
    if (!m.isMesh) return;
    m.frustumCulled = false;
    m.castShadow = false; m.receiveShadow = false;
    m.material = material;
  });
  const s = 1 / rig.torsoLen;
  group.scale.setScalar(s);
  rig.scale = s;
  rig.rootOffsetComp = rig.rest.pelvis ? rig.rest.pelvis.worldP.clone().multiplyScalar(-s) : v3(0, 0, 0);
  rig.footY = rig.rest.foot_l ? rig.rest.foot_l.worldP.y * s + rig.rootOffsetComp.y : -1.74;
  group.position.copy(rig.rootOffsetComp);
  group.updateMatrixWorld(true);
  // 바닥 높이는 발목 뼈(rig.footY)가 아니라 실제 메시 발바닥 최저점에 맞춘다.
  try {
    const box = new THREE.Box3().setFromObject(group);
    rig.soleY = isFinite(box.min.y) ? box.min.y : (rig.footY - 0.155);
  } catch (e) {
    rig.soleY = rig.footY - 0.155;
  }
  scene.add(group);
  return rig;
}
