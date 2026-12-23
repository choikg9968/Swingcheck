// 판정·지표·레슨의 단일 출처.
// - measure(): 3D world landmark 시계열 → 비교 지표 값
// - judge():   유일한 판정 함수 (표·요약·원포인트 레슨·드릴이 모두 이 결과만 사용)
// - evaluate(): 종목 스펙 + 측정값 → rows / top(가장 큰 이탈 1개) / score / grade
import { IDX, SIDES, pt, sub, add, mul, dot, len, norm, dist, mid, angleDeg, yawDeg, wrap180, yawDiff, isFiniteNum } from "./geom.js";
import { STANDARD, METRIC_INFO, STD_BADGE, bandOf, STROKE_BASE } from "./standard.js";

function P(f, i) {
  if (!f || !f.wlm) return null;
  const p = f.wlm[i];
  if (!p) return null;
  const v = p.visibility === undefined ? 1 : p.visibility;
  if (v < 0.2) return null;
  return { x: p.x, y: p.y, z: p.z === undefined ? 0 : p.z, v: v };
}
function PAny(f, i) { // visibility 무시(라인 방향 계산용 보조)
  if (!f || !f.wlm) return null;
  const p = f.wlm[i]; if (!p) return null;
  return { x: p.x, y: p.y, z: p.z === undefined ? 0 : p.z, v: 1 };
}
function shMid(f) {
  const a = PAny(f, IDX.lsh), b = PAny(f, IDX.rsh);
  return a && b ? mid(a, b) : null;
}
function hipMid(f) {
  const a = PAny(f, IDX.lhip), b = PAny(f, IDX.rhip);
  return a && b ? mid(a, b) : null;
}
function torsoLen(f) {
  const s = shMid(f), h = hipMid(f);
  if (!s || !h) return NaN;
  return dist(s, h);
}
function yawOfLine(a, b) { return yawDeg(a, b); }
function shoulderYaw(f) {
  const a = PAny(f, IDX.lsh), b = PAny(f, IDX.rsh);
  if (!a || !b) return NaN;
  return yawOfLine(a, b);
}
function hipYaw(f) {
  const a = PAny(f, IDX.lhip), b = PAny(f, IDX.rhip);
  if (!a || !b) return NaN;
  return yawOfLine(a, b);
}
function wrapAcute(d) { d = Math.abs(wrap180(d)); return d > 90 ? 180 - d : d; }

// 한 프레임의 지표 계산 함수들
function elbowAt(f, S) {
  const sh = P(f, S.sh), el = P(f, S.el), wr = P(f, S.wr);
  if (!sh || !el || !wr) return NaN;
  return angleDeg(sh, el, wr);
}
function kneeFlexAt(f) {
  const legs = [[IDX.lhip, IDX.lkn, IDX.lan], [IDX.rhip, IDX.rkn, IDX.ran]];
  let s = 0, c = 0;
  for (const L of legs) {
    const a = P(f, L[0]), b = P(f, L[1]), d = P(f, L[2]);
    if (!a || !b || !d) continue;
    const ang = angleDeg(a, b, d);
    if (isFinite(ang)) { s += (180 - ang); c++; }
  }
  return c ? s / c : NaN;
}
function trunkTiltAt(f) {
  const s = shMid(f), h = hipMid(f);
  if (!s || !h) return NaN;
  const u = sub(s, h); const l = len(u);
  if (l < 1e-9) return NaN;
  // MediaPipe world: y 아래 → 수직은 y축. 수직에서 기운 각.
  let c0 = Math.abs(u.y) / l; if (c0 > 1) c0 = 1;
  return Math.acos(c0) * 180 / Math.PI;
}
function wristHeightAt(f, S) {
  const wr = P(f, S.wr), h = hipMid(f);
  if (!wr || !h) return NaN;
  const tl = torsoLen(f);
  if (!(tl > 0)) return NaN;
  // y가 아래이므로 골반보다 손목이 위면 hip.y - wr.y > 0
  return (h.y - wr.y) / tl;
}
// 타점 어깨 거상: 몸통 축(골반 중심→어깨 중심)과 어깨→팔꿈치가 이루는 각(0°=팔을 몸통에 붙여 내림, 180°=위로 뻗음)
// 2026-12-23 수정 — 기준점을 '치는 쪽 어깨 관절(rsh)'이 아니라 '양 어깨 중심'으로 잡는다.
//  문헌의 '어깨 거상(shoulder elevation / upper arm–thorax elevation)'은 팔을 '몸통(척추) 축'과 비교한 각이다
//  (Reid et al. 2007: upper arm–thorax elevation at impact 108.9°, Fleisig: shoulder abduction 101°, 메타분석 110.7±16.9°).
//  옛 계산은 골반중심→오른어깨 벡터를 몸통 축으로 썼는데, 이 벡터는 서브 타점에서 어깨 거들(왼어깨가 들린 측굴)이
//  기울어진 만큼(+25~40°, Reid 2007: shoulder alignment left lateral flexion at impact 41.7°) 가산되어
//  실제 팔 거상보다 20~30° 크게 나왔다(페더러 실영상 149.6° vs 몸통 축 기준 118~121°).
//  양 어깨 중심을 기준축으로 쓰면 표준 모션·스톡·조코비치·페더러가 모두 같은 정의(몸통 축 대비 팔 거상)로 측정된다.
function shoulderElevAt(f, S) {
  const h = hipMid(f), a = PAny(f, IDX.lsh), b = PAny(f, IDX.rsh), el = P(f, S.el);
  if (!h || !a || !b || !el) return NaN;
  return angleDeg(h, mid(a, b), el);
}
function sepAt(f) {
  const sy = shoulderYaw(f), hy = hipYaw(f);
  if (!isFinite(sy) || !isFinite(hy)) return NaN;
  return wrapAcute(sy - hy);
}
// 수평 단위벡터(x,z). 길이가 0이면 null.
function unit2(x, z) {
  const l = Math.hypot(x, z);
  return l > 1e-6 ? { x: x / l, z: z / l } : null;
}
// 발끝 - 뒤꿈치 방향(두 발 평균) = 선수가 향한 앞쪽 후보(수평).
// 주의: MediaPipe world의 z(깊이)는 단안 추정이라 옆·뒷 카메라에서 부호가 뒤집히기 쉽다.
// 그래서 이 값 하나만 믿지 않고 이랪트 직전 손목의 수평 이동(스윙 방향)과 대조한다(measure 참고).
function toeHeelDir(f, S) {
  let vx = 0, vz = 0, c = 0;
  for (const pair of [[S.heel, S.foot], [S.otherHeel, S.otherFoot]]) {
    const h = PAny(f, pair[0]), t = PAny(f, pair[1]);
    if (!h || !t) continue;
    const u = unit2(t.x - h.x, t.z - h.z);
    if (u) { vx += u.x; vz += u.z; c++; }
  }
  return c ? unit2(vx, vz) : null;
}
// 어깨선(l→r)에 수직인 수평 방향 = 몸통이 향한 앞쪽. 부호는 코가 어깨선 중심보다 앞쪽에 있는지로 정한다.
function facingDir(f) {
  const a = PAny(f, IDX.lsh), b = PAny(f, IDX.rsh), n = PAny(f, IDX.nose);
  if (!a || !b || !n) return null;
  const u = unit2(b.z - a.z, -(b.x - a.x));
  if (!u) return null;
  const sx = (a.x + b.x) / 2, sz = (a.z + b.z) / 2;
  return ((n.x - sx) * u.x + (n.z - sz) * u.z) >= 0 ? u : { x: -u.x, z: -u.z };
}

function avgAround(frames, center, fn) {
  let s = 0, c = 0;
  for (let d = -1; d <= 1; d++) {
    const i = center + d;
    if (i < 0 || i >= frames.length) continue;
    const v = fn(frames[i]);
    if (isFiniteNum(v)) { s += v; c++; }
  }
  return c ? s / c : NaN;
}
// 3프레임 중앙값(±1) — 타점 전후처럼 자세 추적이 한 프레임 튀는 구간에서
// 평균(±1)은 진짜 움직임까지 섞여 뭉개지고, 단일 프레임은 튐에 그대로 당한다.
function medianAround(frames, center, fn) {
  const v = [];
  for (let d = -1; d <= 1; d++) {
    const i = center + d;
    if (i < 0 || i >= frames.length) continue;
    const x = fn(frames[i]);
    if (isFiniteNum(x)) v.push(x);
  }
  if (!v.length) return NaN;
  v.sort((a, b) => a - b);
  return v.length === 3 ? v[1] : (v.length === 2 ? (v[0] + v[1]) / 2 : v[0]);
}

// ── 2026-12-23: 카메라 각도 신뢰도 대조용 2D(화면) 기하 ─────────────────────
// 단안 world 랜드마크의 깊이(z)는 관절 굴곡·몸통 회전이 화면과 나란하지 않을 때(정면/후면 카메라)
// 신뢰할 수 없다 — 조코비치 정면 실영상에서 세계좌표 '어깨-골반 회전차'가 2°(기준 25~55°, 같은 장면의
// 화면 투영 단서로는 ~23°), '트로피 무릎 굴곡'이 37°(2D 화면 각도는 16°, 문헌 60° 안팎)로 나왔다.
// 그래서 같은 순간의 2D(화면) 각도·투영 길이와 대조해 크게 어긋나면 out.conf[k] = "low" 로 표시하고
// evaluate()가 '측정 참고(ref)'로 돌려 점수·이탈 목록에서 뺀다(거짓 감점 금지).
function pxOf(f, i, W, H, minV) {
  const p = f && f.lm ? f.lm[i] : null;
  if (!p) return null;
  const v = p.visibility === undefined ? 1 : p.visibility;
  if (v < (minV === undefined ? 0.3 : minV)) return null;
  return { x: p.x * W, y: p.y * H };
}
function angle2D(a, b, c) {
  const ux = a.x - b.x, uy = a.y - b.y, vx = c.x - b.x, vy = c.y - b.y;
  const n = Math.hypot(ux, uy) * Math.hypot(vx, vy);
  if (!(n > 1e-9)) return NaN;
  let c0 = (ux * vx + uy * vy) / n;
  if (c0 > 1) c0 = 1; if (c0 < -1) c0 = -1;
  return Math.acos(c0) * 180 / Math.PI;
}
function kneeFlex2DAt(f, W, H) {
  const legs = [[IDX.lhip, IDX.lkn, IDX.lan], [IDX.rhip, IDX.rkn, IDX.ran]];
  let s = 0, c = 0;
  for (const L of legs) {
    const a = pxOf(f, L[0], W, H), b = pxOf(f, L[1], W, H), d = pxOf(f, L[2], W, H);
    if (!a || !b || !d) continue;
    const ang = angle2D(a, b, d);
    if (isFinite(ang)) { s += (180 - ang); c++; }
  }
  return c ? s / c : NaN;
}
// 어깨선·골반선이 화면에서 얼마나 줄어 보이는지(2D 길이 / (3D 길이 × px-per-m) = cos)로 회전 분리각을 추정.
// 두 선의 화면과의 각 차이 = 어깨-골반 회전차. 세계좌표 요(yaw)와 크게 어긋나면 깊이 추정이 못 미덥다는 뜻.
function sep2DAt(f, W, H) {
  if (!f || !f.lm || !f.wlm) return null;
  const a2 = pxOf(f, IDX.lsh, W, H, 0.4), b2 = pxOf(f, IDX.rsh, W, H, 0.4), c2 = pxOf(f, IDX.lhip, W, H, 0.4), d2 = pxOf(f, IDX.rhip, W, H, 0.4);
  const a3 = PAny(f, IDX.lsh), b3 = PAny(f, IDX.rsh), c3 = PAny(f, IDX.lhip), d3 = PAny(f, IDX.rhip);
  if (!a2 || !b2 || !c2 || !d2 || !a3 || !b3 || !c3 || !d3) return null;
  const sm2x = (a2.x + b2.x) / 2, sm2y = (a2.y + b2.y) / 2, hm2x = (c2.x + d2.x) / 2, hm2y = (c2.y + d2.y) / 2;
  const torso2 = Math.hypot(sm2x - hm2x, sm2y - hm2y);
  const torso3 = dist(mid(a3, b3), mid(c3, d3));
  if (!(torso2 > 1) || !(torso3 > 0.05)) return null;
  const pxPerM = torso2 / torso3;
  const sh2 = Math.hypot(b2.x - a2.x, b2.y - a2.y), sh3 = dist(a3, b3);
  const hp2 = Math.hypot(d2.x - c2.x, d2.y - c2.y), hp3 = dist(c3, d3);
  if (!(sh3 > 0.05) || !(hp3 > 0.05)) return null;
  const cS = Math.max(0, Math.min(1, sh2 / (sh3 * pxPerM)));
  const cH = Math.max(0, Math.min(1, hp2 / (hp3 * pxPerM)));
  return { sep: Math.abs(Math.acos(cS) - Math.acos(cH)) * 180 / Math.PI, cS: cS, cH: cH };
}

// opts.W / opts.H: 2D 랜드마크 픽셀 종횡비 보정(카메라 각도 신뢰도 대조에만 쓴다). 없으면 3D 값만으로 측정한다.
// 합성/사용자 시계열 공통 측정. phaseIdx = [ready, start, load, drop, impact, follow, finish]
// stroke(선택): 오버헤드 종목(서브·스매시) 판별에만 쓴다 — 공중 동작에서 체중 이동은 측정 참고.
export function measure(frames, phaseIdx, hand, stroke, opts) {
  const S = SIDES[hand] || SIDES.R;
  const ready = phaseIdx[0], load = phaseIdx[2], imp = phaseIdx[4];
  const WW = (opts && opts.W > 0) ? opts.W : 0, HH = (opts && opts.H > 0) ? opts.H : 0;
  const has2D = WW > 0 && HH > 0;
  const out = {};
  // 2026-12-23: 타점(임팩트) 지표는 임팩트 ±1프레임의 '중앙값'을 쓴다.
  //  좌표는 이미 사비츠키-골레이(창 5)로 매끄럽게 만든 뒤다. 단일 프레임은 타구 순간의 자세 추적이 한 프레임
  //  튀면(조코비치 실영상: 타점 어깨 거상 115: 118° → 116: 137° → 117: 98°) 값이 그대로 오염되고,
  //  ±1 평균은 서브처럼 타점 전후로 팔이 빠르게 오르내리는 동작에서 전후 프레임이 섞여 과소평가된다
  //  (타점 손목 높이 1.53 ↔ 1.53·1.33·0.97 평균 1.28). 중앙값은 한 프레임 튐을 버리면서 타점 순간을 지킨다.
  const atImpact = fn => medianAround(frames, imp, fn);
  out.elbowImpact = atImpact(f => elbowAt(f, S));
  out.kneeImpact = atImpact(kneeFlexAt);
  out.kneeTrophy = avgAround(frames, load, kneeFlexAt);
  out.trunkTilt = atImpact(trunkTiltAt);
  out.trunkTrophy = avgAround(frames, load, trunkTiltAt);
  // 3.4: 스매시 전용 라벨용 별칭 — 같은 '턴(로딩)' 프레임 측정값(스매시에는 트로피 자세가 없다)
  out.smKneeLoad = out.kneeTrophy;
  out.smTrunkLoad = out.trunkTrophy;
  out.shoulderElev = atImpact(f => shoulderElevAt(f, S));
  out.wristHeight = atImpact(f => wristHeightAt(f, S));
  out.sepLoad = avgAround(frames, load, sepAt);

  // ── 카메라 각도 신뢰도: 2D(화면) 대조가 크게 어긋나면 '측정 참고' ──────────────────
  if (has2D) {
    // 무릎 굴곡: 3D는 크다고 하는데 화면 2D 각도는 그만큼 굽어 보이지 않으면 굴곡이 화면과 나란하지 않아
    // 깊이 추정으로 만든 값이다(정면 카메라에서 과소평가). 판정 근거로 쓰지 않는다.
    const kneeOut = (k3, k2) => isFiniteNum(k3) && isFiniteNum(k2) && (k3 - k2) > 12 && k2 < 0.6 * k3;
    const k2Load = avgAround(frames, load, f => kneeFlex2DAt(f, WW, HH));
    if (kneeOut(out.kneeTrophy, k2Load)) (out.conf || (out.conf = {})).kneeTrophy = "low";
    const k2Imp = avgAround(frames, imp, f => kneeFlex2DAt(f, WW, HH));
    if (kneeOut(out.kneeImpact, k2Imp)) (out.conf || (out.conf = {})).kneeImpact = "low";
    // 어깨-골반 회전차: 세계좌표 요(yaw) 분리와 화면 투영 단서(선이 줄어든 비율)로 본 분리가 크게 다르면
    // 깊이 추정이 회전을 못 푼 것이다. 두 선 모두 화면과의 각이 충분히 커(cos ≥ 0.35) 투영 단서를 믿을 수 있을 때만 대조한다.
    let sd = 0, sc = 0;
    for (let d = -1; d <= 1; d++) {
      const e = sep2DAt(frames[load + d], WW, HH);
      if (e && e.cS >= 0.35 && e.cH >= 0.35) { sd += e.sep; sc++; }
    }
    if (sc > 0 && isFiniteNum(out.sepLoad) && Math.abs(sd / sc - out.sepLoad) > 15) (out.conf || (out.conf = {})).sepLoad = "low";
  }

  // 어깨 회전: ready 구간 어깨선 방향 대비 load 구간 어깨선 방향의 회전각
  function yawWindow(center) {
    let sx = 0, sz = 0, c = 0;
    for (let d = -1; d <= 1; d++) {
      const f = frames[center + d]; if (!f) continue;
      const a = PAny(f, IDX.lsh), b = PAny(f, IDX.rsh);
      if (!a || !b) continue;
      const dx = b.x - a.x, dz = b.z - a.z, l = Math.hypot(dx, dz);
      if (l < 1e-6) continue;
      sx += dx / l; sz += dz / l; c++;
    }
    return c ? Math.atan2(sz, sx) * 180 / Math.PI : NaN;
  }
  const yReady = yawWindow(ready), yLoad = yawWindow(load);
  out.shoulderTurn = (isFinite(yReady) && isFinite(yLoad)) ? yawDiff(yReady, yLoad) : NaN;

  // ── 체중 이동(로딩→타점) ────────────────────────────────────────────────
  // MediaPipe world 좌표는 골반 중심이 원점이라 골반은 항상 0이다. 따라서 양 발목 중점이 골반 기준으로
  // 움직인 반대(=골반이 지면 기준으로 이동한 양)를 '선수가 향한 앞쪽'에 투영한다. 단위: 몸통길이.
  //
  // 2026-12-23 수정 — 점프 서브·옆/뒷 카메라에서 값이 뒤집히고(−0.55 등) 40점 바닥을 만들던 문제:
  //  1) 앞쪽(forward)을 타점 프레임(공중일 수 있음)의 발끝-뒤꿈치가 아니라 **지면에 발이 있는 로딩(load) 프레임**에서 구한다.
  //     (a) 두 발의 발끝-뒤꿈치(toeHeelDir) ±1프레임 창 + (b) 임팩트 직전 2프레임 손목의 수평 이동(스윙 방향)을 대조:
  //     둘이 같으면(코사인 ≥ 0.3) 평균, 반대면(코사인 < −0.3 = 발끝-뒤꿈치가 단안 z로 뒤집힘) 스윙 방향을 쓴다.
  //  2) 아래 경우는 측정 자체가 무의미하므로 out.conf.weightShift = "low"로 표시한다 → evaluate()가
  //     '측정 참고(ref)'로 처리해 점수·이탈 목록에서 뺀다(거짓 −20점 금지):
  //     · 발목 가시성 < 0.5 (발이 안 보임)
  //     · 한 발이 크게 들림 (|좌우 발목 높이차| > 0.12 m): 러닝 스트라이드 등
  //     · 공중 동작: 2D 랜드마크에서 발목 중점이 로딩 대비 타점에서 몸통길이(2D)의 0.35배 넘게 떠오름 (점프 서브/스매시)
  //     · 오버헤드 종목(서브·스매시)인데 2D 랜드마크가 없어 공중 여부를 확인할 수 없음
  //     · |값| > 0.6 몸통길이 (단안 z 뒤집힘)
  function ankMid(f) {
    const a = PAny(f, IDX.lan), b = PAny(f, IDX.ran);
    return a && b ? mid(a, b) : null;
  }
  function dirWindow(fn, center) {
    let vx = 0, vz = 0, c = 0;
    for (let d = -1; d <= 1; d++) {
      const f = frames[center + d]; if (!f || !f.wlm) continue;
      const u = fn(f); if (!u) continue;
      vx += u.x; vz += u.z; c++;
    }
    return c ? unit2(vx, vz) : null;
  }
  const loadF = frames[load] || null, impF = frames[imp] || null;
  const ankL = ankMid(loadF || {}), ankI = ankMid(impF || {});
  // 앞쪽(forward) 후보: (1) 지면에 발이 있는 로딩 프레임의 발끝-뒤꿈치(두 발 평균, ±1프레임 창)
  //   (2) 임팩트 직전 2프레임의 손목 수평 이동(스윙 방향). 둘을 대조해 뒤집힘을 보정한다.
  //   ※ 어깨선 정면(facingDir)은 로딩에서 몸통이 이미 돌아가 있어(포핸드·합성 모델) 기준으로 부적합 → 발·스윙이 없을 때만 씀.
  const toeL = dirWindow(f => toeHeelDir(f, S), load);
  const faceL = dirWindow(facingDir, load);
  let swingDir = null;
  {
    const w0 = imp >= 2 ? frames[imp - 2] : null;
    if (w0 && impF && w0.wlm && impF.wlm && isFinite(w0.t) && isFinite(impF.t) && impF.t - w0.t > 1e-4) {
      const dt = impF.t - w0.t, a = PAny(w0, S.wr), b = PAny(impF, S.wr);
      if (a && b) {
        const vx = (b.x - a.x) / dt, vz = (b.z - a.z) / dt;
        if (Math.hypot(vx, vz) > 0.5) swingDir = unit2(vx, vz);
      }
    }
  }
  let fwd = toeL || swingDir || faceL;
  if (toeL && swingDir) {
    const cosTS = toeL.x * swingDir.x + toeL.z * swingDir.z;
    if (cosTS < -0.3) fwd = swingDir;                                       // 발끝-뒤꿈치가 단안 z로 뒤집힘 → 스윙 방향
    else if (cosTS >= 0.3) fwd = unit2(toeL.x + swingDir.x, toeL.z + swingDir.z);   // 합의 → 평균
    else fwd = toeL;                                                        // 직각 → 발 방향 유지
  }
  const tl = torsoLen(loadF || {}) || torsoLen(impF || {});
  const baseStroke = STROKE_BASE[stroke] || stroke;
  const overhead = (baseStroke === "serve" || baseStroke === "smash");
  if (ankL && ankI && fwd && tl > 0) {
    const dx = -(ankI.x - ankL.x), dz = -(ankI.z - ankL.z);
    const ws = (dx * fwd.x + dz * fwd.z) / tl;
    let low = false;
    const visOf = (f, i) => { const q = f && f.wlm && f.wlm[i]; return q ? (q.visibility === undefined ? 1 : q.visibility) : 0; };
    if (Math.min(visOf(loadF, IDX.lan), visOf(loadF, IDX.ran), visOf(impF, IDX.lan), visOf(impF, IDX.ran)) < 0.5) low = true;
    const spanAt = f => { const a = PAny(f || {}, IDX.lan), b = PAny(f || {}, IDX.ran); return a && b ? Math.abs(a.y - b.y) : 0; };
    if (spanAt(loadF) > 0.12 || spanAt(impF) > 0.12) low = true;            // 한 발이 공중/크게 들림
    let did2D = false;
    const lf = loadF && loadF.lm, imf = impF && impF.lm;
    if (lf && imf && lf[27] && lf[28] && imf[27] && imf[28] && lf[11] && lf[12] && lf[23] && lf[24]) {
      did2D = true;
      const ankY = l => (l[27].y + l[28].y) / 2;
      const torso2D = Math.abs(((lf[23].y + lf[24].y) / 2) - ((lf[11].y + lf[12].y) / 2));
      if (torso2D > 1e-4 && (ankY(lf) - ankY(imf)) > 0.35 * torso2D) low = true;   // 점프: 몸 전체가 떠오름
    }
    // 오버헤드 종목(서브·스매시): 타점에서 발이 지면을 밀고 나가거나 이미 공중이라
    // 골반 중심 world 좌표로 계산한 '로딩→타점 체중 이동'이 의미를 잃는다(실측 표준 서브·스톡 서브 모두 참고 처리됨).
    // 2D로 공중 여부를 확인할 수 있든 없든, 서브·스매시의 weightShift 는 측정 참고로만 둔다.
    if (overhead) low = true;
    if (Math.abs(ws) > 0.6) low = true;
    out.weightShift = ws;
    if (low) (out.conf || (out.conf = {})).weightShift = "low";
  } else out.weightShift = NaN;

  return out;
}

// ---------------------------------------------------------------------------
// 단일 판정 함수
// ---------------------------------------------------------------------------
export const EDGE_TOL = 0.15;

export function judge(value, spec) {
  if (!isFiniteNum(value)) return { status: "na", flag: false, severity: 0, over: 0, dir: 0, half: (spec.hi - spec.lo) / 2 };
  const half = Math.max(1e-6, (spec.hi - spec.lo) / 2);
  let over = 0, dir = 0;
  if (value < spec.lo) { over = spec.lo - value; dir = 0; }
  else if (value > spec.hi) { over = value - spec.hi; dir = 1; }
  // 경계 허용치: 범위 밖이라도 범위 폭의 절반 대비 15% 안쪽(sev<=0.15)이면 '경계'로만 표시하고
  // 원포인트 레슨·점수 감점·벗어남 목록에서는 제외한다. 판정 임계값은 이 함수 한 곳에만 있다.
  const sev = over / half;
  const flag = sev > EDGE_TOL;
  const status = over <= 0 ? "ok" : (flag ? (dir === 0 ? "low" : "high") : "edge");
  return { status: status, flag: flag, severity: sev, over: over, dir: dir, half: half };
}

// 점수 곡선 상수 (2026-12-23 재보정)
//  d = |값 − 밴드 중앙| / (밴드 폭/2)   (0 = 정중앙, 1 = 밴드 경계)
//  q(d) = 1 / (1 + (d/Q_D1)^4),  Q_D1 = 3^(1/4)  →  q(0)=1, q(1)=0.75, q(2)=0.16, q(3)=0.04  (매끄러운 S자)
//  점수 = 100 × (0.5 × 평균 q + 0.5 × 최악 q)  — 밴드 안이라도 가장자리면 조금 깎이고,
//  치명적으로 벗어난 지표 하나가 점수를 크게 끌어내린다. 계단식 캡·40점 바닥 없음(자연 하한 20점).
export const SCORE_CURVE = { d1: Math.pow(3, 0.25), p: 4, wWorst: 0.5, floor: 20 };
export function qualityOfValue(value, bandMid, bandHalf) {
  if (!isFiniteNum(value) || !isFiniteNum(bandMid) || !(bandHalf > 0)) return null;
  const t = Math.abs(value - bandMid) / bandHalf / SCORE_CURVE.d1;
  return 1 / (1 + t * t * t * t);
}

export function evaluate(stroke, values) {
  const st = STANDARD[stroke] || STANDARD.forehand;
  const v = values || {};
  // 2026-12-23: 일부 지표는 측정이 불안정할 수 있다(예: 점프 서브의 체중 이동). measure()가
  //  v.conf[k] = "low"로 표시하면 판정은 참고('ref')로만 남기고 점수·이탈 목록에서 제외한다.
  const confMap = (v && typeof v.conf === "object" && v.conf) ? v.conf : null;
  const rows = st.specs.map(sp => {
    const info = METRIC_INFO[sp.k] || { label: sp.k, unit: "", dec: 1 };
    const band = bandOf(sp);
    const j = judge(v[sp.k], band);
    const lowConf = !!(confMap && confMap[sp.k] === "low" && isFiniteNum(v[sp.k]));
    const mid = (band.lo + band.hi) / 2;
    const status = lowConf ? "ref" : j.status;
    const flag = lowConf ? false : j.flag;
    const q = (status === "na" || status === "ref") ? null : qualityOfValue(v[sp.k], mid, j.half);
    return {
      k: sp.k, label: info.label, short: info.short || info.label, unit: info.unit, dec: info.dec,
      value: v[sp.k], lo: band.lo, hi: band.hi, mid: mid, src: sp.src,
      bandFrom: band.from, mean: band.mean, sd: band.sd,
      status: status, flag: flag, severity: j.severity, over: j.over, dir: j.dir, half: j.half,
      conf: lowConf ? "low" : null, q: q
    };
  });
  const flagged = rows.filter(r => r.flag).slice().sort((a, b) => b.severity - a.severity);
  const top = flagged.length ? flagged[0] : null;
  const qs = rows.map(r => r.q).filter(q => q !== null && isFiniteNum(q));
  let score = 0, qMean = null, qWorst = null;
  if (qs.length) {
    qMean = qs.reduce((a, b) => a + b, 0) / qs.length;
    qWorst = Math.min.apply(null, qs);
    const raw = 100 * ((1 - SCORE_CURVE.wWorst) * qMean + SCORE_CURVE.wWorst * qWorst);
    score = Math.max(SCORE_CURVE.floor, Math.round(raw));
  }
  const grade = !qs.length ? "측정 불가" : score >= 90 ? "아주 좋아요" : score >= 75 ? "좋아요" : score >= 60 ? "보완 필요" : "기준과 차이 큼";
  return { rows: rows, top: top, flagged: flagged, score: score, grade: grade, badge: STD_BADGE, strokeLabel: st.label,
    quality: qs.length ? { mean: qMean, worst: qWorst, n: qs.length } : null };
}

export function fmtVal(v, dec) {
  if (!isFiniteNum(v)) return "–";
  const s = Number(v).toFixed(dec);
  return s === "-0" || s === "-0.0" || s === "-0.00" ? s.slice(1) : s;
}
export function fmtRange(r) {
  return fmtVal(r.lo, r.dec) + "~" + fmtVal(r.hi, r.dec) + (r.unit === "°" ? "°" : " 몸통길이");
}
export function fmtValue(r) {
  return fmtVal(r.value, r.dec) + (r.unit === "°" ? "°" : " 몸통길이");
}

// ---------------------------------------------------------------------------
// 원포인트 레슨 · 연습 드릴 문구 (모두 evaluate()의 row 하나를 받아 만든다)
// ---------------------------------------------------------------------------
const WHY = {
  elbowImpact: {
    low: r => ["임팩트에서 팔꿈치가 덜 펴지면 라켓 헤드가 공보다 늦게 따라와 타점이 몸 가까이로 밀리고, 공에 힘이 제대로 전달되지 않습니다. 기준은 " + fmtRange(r) + "입니다.",
      "팔을 억지로 펴려 하기보다 몸통 회전으로 라켓을 앞으로 보내며, 임팩트 순간 팔꿈치가 자연스럽게 펴지도록 하세요."],
    high: r => ["임팩트 때 팔이 뻣뻣하게 끝까지 펴지면 어깨 회전 에너지를 팔로만 전달하려다 손목과 팔꿈치에 부담이 갑니다. 기준은 " + fmtRange(r) + "입니다.",
      "팔꿈치에 약간의 여유를 남기고, 손목은 힘을 뺀 채 몸통 회전으로 라켓을 밀어내세요."]
  },
  kneeImpact: {
    low: r => ["무릎을 거의 펴고 치면 하체 반동 대신 팔 힘에 의존하게 되어 공이 약하고 어깨·팔꿈치 부담이 커집니다. 기준은 " + fmtRange(r) + "입니다.",
      "임팩트 순간까지 무릎을 살짝 굽힌 채로 두고, 임팩트를 향해 앞으로 밀어내며 펴세요."],
    high: r => ["무릎이 너무 굽어 있으면 골반이 낮아져 타점이 내려가고 상체가 위로 솟는 동작이 커집니다. 기준은 " + fmtRange(r) + "입니다.",
      "임팩트를 향해 다리를 펴 올라가며 공을 위에서 누르듯 치세요."]
  },
  kneeTrophy: {
    low: r => ["트로피 자세에서 무릎 굽힘이 작으면 다리 반동(레그 드라이브)을 쓰기 어려워 서브 속도가 떨어집니다. 기준은 " + fmtRange(r) + "입니다.",
      " 토스와 함께 무릎을 더 깊게 굽혔다가, 임팩트를 향해 다리를 펴 올리세요."],
    high: r => ["무릎을 너무 깊게 굽히면 균형이 무너지고 상체가 늦게 올라와 임팩트가 밀립니다. 기준은 " + fmtRange(r) + "입니다.",
      "굽힘을 조금 줄이고, 굽힌 다음 곧바로 펴 올리는 리듬에 집중하세요."]
  },
  sepLoad: {
    low: r => ["백스윙에서 어깨와 골반의 회전차가 작으면 몸통의 스프링 에너지를 쓰지 못하고 팔 스윙만으로 공을 칩니다. 기준은 " + fmtRange(r) + "입니다.",
      "골반 회전을 조금 늦추고 어깨를 한 번 더 감아 회전차를 만드세요."],
    high: r => ["어깨와 골반이 너무 크게 어긋나면 허리 부담이 커지고 임팩트 때 몸통이 늦게 풀릴 수 있습니다. 기준은 " + fmtRange(r) + "입니다.",
      "골반을 먼저 살짝 돌려 회전차를 줄이고, 임팩트로 갈 때 골반이 먼저 풀리게 하세요."]
  },
  shoulderTurn: {
    low: r => ["백스윙에서 어깨 회전이 작으면 라켓을 옆으로만 빼게 되어 가속 거리가 짧아집니다. 기준은 " + fmtRange(r) + "입니다.",
      "유닛턴으로 어깨를 옆면까지 돌려 라켓이 몸 뒤쪽까지 가게 하세요."],
    high: r => ["어깨를 과하게 돌리면 시선이 공에서 떨어지고 임팩트가 늦어집니다. 기준은 " + fmtRange(r) + "입니다.",
      "턱이 앞어깨 위에 오는 정도로 회전을 줄이고 공을 계속 보세요."]
  },
  // 3.4: 스매시 전용 레슨 문구(트로피·서브 표현 없이)
  smKneeLoad: {
    low: r => ["스매시 턴(로딩) 때 무릎 굽힘이 작으면 다리 반동을 못 써서 머리 위로 칠 때 팔 힘에만 의존하게 됩니다. 기준은 " + fmtRange(r) + "입니다.",
      "라켓을 등 뒤로 넘기는 턴과 함께 무릎을 더 굽혔다가, 임팩트를 향해 다리를 펴 올리세요."],
    high: r => ["턴에서 무릎을 너무 깊게 굽히면 균형이 무너지고 상체가 늦게 올라와 임팩트가 밀립니다. 기준은 " + fmtRange(r) + "입니다.",
      "굽힘을 조금 줄이고, 굽힌 다음 곧바로 펴 올리는 리듬에 집중하세요."]
  },
  smTrunkLoad: {
    low: r => ["스매시 턴(로딩) 때 몸통이 너무 곧게 서면 공을 위로 칠 준비(뒤로 젖히는 아치)가 작아져 타점이 내려갑니다. 기준은 " + fmtRange(r) + "입니다.",
      "라켓을 뒤로 넘기며 가슴을 살짝 열고 몸통을 뒤·옆으로 기울여 공 위로 올라가는 자세를 만드세요."],
    high: r => ["턴에서 몸통이 너무 많이 젖혀지면 중심이 무너지고 임팩트 때 몸이 앞으로 쏠립니다. 기준은 " + fmtRange(r) + "입니다.",
      "복부에 힘을 주고 기울기를 조금 줄여 균형을 잡으세요."]
  },
  trunkTilt: {
    low: r => ["임팩트 때 몸통이 너무 곧게 서면 무게중심이 뒤에 남아 공이 뜨고 힘이 실리지 않습니다. 기준은 " + fmtRange(r) + "입니다.",
      "복부를 살짝 숙여 몸통을 공 위로 덮으며 치세요."],
    high: r => ["몸통이 너무 앞으로 기울면 균형이 무너지고 타점이 낮아집니다. 기준은 " + fmtRange(r) + "입니다.",
      "상체를 세우고 골반에서 앞으로 이동하며 치세요."]
  },
  wristHeight: {
    low: r => ["타점이 낮으면 공을 위로 띄우거나 네트에 걸리기 쉽고 파워도 줄어듭니다. 기준은 " + fmtRange(r) + "입니다.",
      "앞발을 공 쪽으로 밀고, 손목을 기준 높이까지 올린 지점에서 임팩트하세요."],
    high: r => ["타점이 지나치게 높거나 몸에서 멀면 컨트롤이 흔들립니다. 기준은 " + fmtRange(r) + "입니다.",
      "팔이 편안하게 닿는 높이로 타점을 조금 낮춰 보세요."]
  },
  weightShift: {
    low: r => ["체중이 뒷발에 남으면 공에 체중이 실리지 않고 어깨만으로 휘두르게 됩니다. 기준은 " + fmtRange(r) + "입니다.",
      "로딩 뒤 앞발로 몸을 옮겨 싣는 스텝을 먼저 익히세요."],
    high: r => ["앞으로 너무 쏠리면 임팩트 뒤 균형이 무너지고 팔로스루가 흔들립니다. 기준은 " + fmtRange(r) + "입니다.",
      "스텝 폭을 줄이고 몸을 옮기는 시점을 한 템포 늦추세요."]
  }
};

// 드릴: 목표 수치는 evaluate()의 row에서 채운다.
const DRILLS = {
  elbowImpact: {
    low: [
      { name: "벽 앞 절반 스윙 3세트 × 10회", how: "벽에서 팔 길이만큼 떨어져 서서, 임팩트 지점에서 팔꿈치가 펴지는 느낌을 확인하며 천천히 휘두릅니다.", target: r => "임팩트 팔꿈치 " + fmtRange(r), check: "10회 중 3회를 10초 이내로 찍어 다시 분석했을 때 기준 범위에 들어오는지 확인." },
      { name: "손바닥 밀기 3세트 × 10회", how: "벽을 두 손바닥으로 밀며 팔을 끝까지 펴는 동작을 2초간 유지해 임팩트 시 팔 신전 감각을 익힙니다.", target: r => "팔꿈치 " + fmtRange(r), check: "벽 밀기 마지막 자세의 팔꿈치 각도를 거울이나 영상으로 확인." }
    ],
    high: [
      { name: "부드러운 그림자 스윙 3세트 × 10회", how: "힘을 뺀 채 팔꿈치를 살짝 굽힌 상태로 라켓을 몸통 회전으로 밀어냅니다.", target: r => "임팩트 팔꿈치 " + fmtRange(r), check: "스윙 후 팔꿈치·어깨에 힘이 남지 않으면 좋은 신호." },
      { name: "'팔은 끌려온다' 드릴 3세트 × 8회", how: "어깨 회전으로 시작해 라켓이 뒤에서 따라 나오게 하며, 임팩트 직후 팔꿈치가 살짝 굽은 채 팔로스루되게 합니다.", target: r => "임팩트 팔꿈치 " + fmtRange(r), check: "영상으로 다시 분석해 범위 안에 드는지 확인." }
    ]
  },
  kneeImpact: {
    low: [
      { name: "의자 터치 드릴 3세트 × 10회", how: "무릎을 굽혀 엉덩이를 의자에 살짝 닿게 했다가 일어서며, 임팩트 순간에도 무릎이 펴지지 않게 유지합니다.", target: r => "타점 무릎 굴곡 " + fmtRange(r), check: "정면 거울로 임팩트 때 무릎이 굽어 있는지 확인." },
      { name: "스쿼트-스윙 연계 3세트 × 10회", how: "스쿼트에서 올라오는 힘으로 스윙을 시작해, 다리가 먼저 펴지고 팔이 따라오게 합니다.", target: r => "타점 무릎 굴곡 " + fmtRange(r), check: "영상 분석에서 타점 무릎 굴곡이 기준 범위에 드는지 확인." }
    ],
    high: [
      { name: "스플릿 스텝 스윙 3세트 × 10회", how: "가볍게 스플릿 스텝을 밟고 착지와 동시에 스윙을 시작해, 임팩트 때 다리를 펴 올리며 칩니다.", target: r => "타점 무릎 굴곡 " + fmtRange(r), check: "임팩트 프레임에서 골반이 로딩보다 높아졌는지 확인." },
      { name: "타점 앞 벽 터치 3세트 × 10회", how: "공을 치는 손을 목표 지점까지 뻗어 점점 높은 곳에서 임팩트하도록 합니다.", target: r => "타점 무릎 굴곡 " + fmtRange(r), check: "10회 중 3회 촬영해 다시 분석." }
    ]
  },
  kneeTrophy: {
    low: [
      { name: "토스-스쿼트 드릴 3세트 × 10회", how: "손바닥이 아니라 손가락 위에 공을 얹고, 손목을 튕기지 말고 어깨에서 팔 전체를 들어 올리며 토스합니다. 토스와 동시에 무릎을 깊게 굽혔다가 공을 향해 펴 올리며 스윙합니다.", target: r => "트로피 무릎 굴곡 " + fmtRange(r), check: "트로피 자세에서 무릎이 충분히 굽었는지 영상으로 확인. 또 앞발 앞에 마커를 두고 스윙 없이 토스 10개 — 정점에서 공이 머리 오른쪽·앞쪽에 있는지 보고, 어긋나면 잡고 다시. 뒤에서 찍어 정점의 좌우 위치를 비교." },
      { name: "벤치 터치 로딩 3세트 × 8회", how: "엉덩이가 벤치에 가볍게 닿을 만큼 앉았다가 점프하듯 펴 올리며 서브 동작을 만듭니다.", target: r => "트로피 무릎 굴곡 " + fmtRange(r), check: "무릎 굽힘 뒤 상체가 바로 올라오는지 확인." }
    ],
    high: [
      { name: "리듬 서브 3세트 × 8회", how: "굽힘을 조금 줄이고 '굽히고-바로 펴기'를 한 리듬으로 연결합니다.", target: r => "트로피 무릎 굴곡 " + fmtRange(r), check: "트로피에서 멈추는 느낌이 줄었는지 확인." },
      { name: "미니 스쿼트 토스 3세트 × 10회", how: "가벼운 미니 스쿼트로 토스와 동시에 반동을 만들고 곧바로 임팩트로 올라갑니다.", target: r => "트로피 무릎 굴곡 " + fmtRange(r), check: "영상 분석에서 트로피 무릎 굴곡이 범위 안인지 확인." }
    ]
  },
  sepLoad: {
    low: [
      { name: "유닛턴 벽 터치 3세트 × 10회", how: "백스윙에서 어깨를 돌려 라켓 손이 벽을 가볍게 터치한 뒤, 골반은 덜 돌린 상태에서 스윙합니다.", target: r => "어깨-골반 회전차 " + fmtRange(r), check: "백스윙 톱에서 어깨선과 골반선의 방향 차를 영상으로 확인." },
      { name: "골반 고정 어깨 회전 3세트 × 10회", how: "무릎 사이에 공을 끼우고 골반을 고정한 채 어깨만 돌렸다가 스윙합니다.", target: r => "어깨-골반 회전차 " + fmtRange(r), check: "10회 중 3회를 촬영해 다시 분석." }
    ],
    high: [
      { name: "골반 먼저 돌리기 3세트 × 10회", how: "백스윙에서 골반을 먼저 살짝 돌려 회전차를 줄이고, 임팩트 때 골반이 앞서 풀리게 합니다.", target: r => "어깨-골반 회전차 " + fmtRange(r), check: "허리 통증이 없고 임팩트가 앞에서 맞는지 확인." },
      { name: "짧은 백스윙 3세트 × 10회", how: "어깨 회전량을 줄이고 라켓을 몸 옆에 가깝게 둔 채 스윙합니다.", target: r => "어깨-골반 회전차 " + fmtRange(r), check: "영상 분석에서 회전차가 기준 범위 안인지 확인." }
    ]
  },
  shoulderTurn: {
    low: [
      { name: "유닛턴 그림자 3세트 × 10회", how: "어깨를 옆면까지 돌리고 라켓 손이 몸 뒤쪽에 오게 한 뒤, 정지 없이 스윙합니다.", target: r => "어깨 회전 " + fmtRange(r), check: "백스윙 톱 프레임에서 어깨선이 옆을 향하는지 확인." },
      { name: "라켓 등 뒤 터치 3세트 × 10회", how: "백스윙에서 라켓 헤드가 등 뒤쪽까지 가도록 어깨를 돌립니다.", target: r => "어깨 회전 " + fmtRange(r), check: "영상으로 다시 분석." }
    ],
    high: [
      { name: "턱-어깨 정렬 스윙 3세트 × 10회", how: "백스윙 때 턱이 앞어깨 위에 오는 지점에서 멈추고 앞을 보며 스윙합니다.", target: r => "어깨 회전 " + fmtRange(r), check: "백스윙에서 시선이 볼에 남아 있는지 확인." },
      { name: "짧은 테이크백 3세트 × 10회", how: "라켓을 옆으로만 빼고 공을 일찍 잡는 연습을 합니다.", target: r => "어깨 회전 " + fmtRange(r), check: "영상 분석에서 어깨 회전이 범위 안인지 확인." }
    ]
  },
  // 3.4: 스매시 전용 드릴
  smKneeLoad: {
    low: [
      { name: "턴-스쿼트 스매시 3세트 × 10회", how: "라켓을 등 뒤로 넘기며 무릎을 깊게 굽혔다가, 공을 향해 다리를 펴 올리며 머리 위에서 내려찍습니다.", target: r => "스매시 턴 무릎 굴곡 " + fmtRange(r), check: "턴 자세에서 무릎이 충분히 굽었는지 영상으로 확인." },
      { name: "벤치 터치 로딩 3세트 × 8회", how: "엉덩이가 벤치에 가볍게 닿을 만큼 앉았다가 일어서며 스매시 턴 동작을 만듭니다.", target: r => "스매시 턴 무릎 굴곡 " + fmtRange(r), check: "무릎 굽힘 뒤 상체가 바로 올라오는지 확인." }
    ],
    high: [
      { name: "리듬 스매시 3세트 × 8회", how: "굽힘을 조금 줄이고 '굽히고-바로 펴기'를 한 리듬으로 연결합니다.", target: r => "스매시 턴 무릎 굴곡 " + fmtRange(r), check: "턴에서 멈추는 느낌이 줄었는지 확인." },
      { name: "미니 스쿼트 턴 3세트 × 10회", how: "가벼운 미니 스쿼트로 턴과 동시에 반동을 만들고 곧바로 임팩트로 올라갑니다.", target: r => "스매시 턴 무릎 굴곡 " + fmtRange(r), check: "영상 분석에서 턴 무릎 굴곡이 범위 안인지 확인." }
    ]
  },
  smTrunkLoad: {
    low: [
      { name: "오버헤드 아치 턴 3세트 × 10회", how: "라켓을 등 뒤로 넘기며 가슴을 열고 몸통을 뒤로 젖혀 공을 올려다보는 자세를 2초 유지합니다.", target: r => "스매시 턴 몸통 기울기 " + fmtRange(r), check: "영상에서 턴 자세의 몸통 기울기를 확인." },
      { name: "벽 등 기대기 턴 3세트 × 10회", how: "벽을 등지고 서서 턴 때 어깨·등이 벽 쪽으로 기울도록 몸통을 만들어 봅니다.", target: r => "스매시 턴 몸통 기울기 " + fmtRange(r), check: "10회 중 3회를 촬영해 다시 분석." }
    ],
    high: [
      { name: "복부 긴장 턴 3세트 × 10회", how: "복부에 힘을 주고 몸통 기울기를 조금 줄여 턴에서 균형을 잡습니다.", target: r => "스매시 턴 몸통 기울기 " + fmtRange(r), check: "턴 뒤 흔들리지 않으면 좋은 신호." },
      { name: "밸런스 스매시 3세트 × 10회", how: "임팩트 뒤 한 발로 2초 버티며 균형을 잡는 연습으로 기울기를 다스립니다.", target: r => "스매시 턴 몸통 기울기 " + fmtRange(r), check: "영상으로 다시 분석." }
    ]
  },
  trunkTilt: {
    low: [
      { name: "공 위로 덮기 3세트 × 10회", how: "임팩트 때 복부에 힘을 주고 몸통을 살짝 숙여 공 위로 덮으세요.", target: r => "타점 몸통 기울기 " + fmtRange(r), check: "측면 영상에서 상체가 살짝 앞으로 기울었는지 확인." },
      { name: "앞으로 이동하며 스윙 3세트 × 10회", how: "앞발로 이동하는 느낌과 함께 상체를 살짝 숙이며 칩니다.", target: r => "타점 몸통 기울기 " + fmtRange(r), check: "영상으로 다시 분석." }
    ],
    high: [
      { name: "상체 세우기 3세트 × 10회", how: "임팩트 때 가슴을 들어 상체를 세우고 골반 이동으로 힘을 전달합니다.", target: r => "타점 몸통 기울기 " + fmtRange(r), check: "측면 영상에서 귀가 골반 위에 있는지 확인." },
      { name: "밸런스 스윙 3세트 × 10회", how: "임팩트 뒤 한 발로 2초 버티는 연습으로 균형을 잡습니다.", target: r => "타점 몸통 기울기 " + fmtRange(r), check: "팔로스루 후 흔들리지 않으면 좋은 신호." }
    ]
  },
  wristHeight: {
    low: [
      { name: "목표 지점 터치 3세트 × 10회", how: "머리 위나 가슴 높이에 표적을 두고, 임팩트 때 손목이 그 지점을 지나도록 스윙합니다.", target: r => "타점 손목 높이 " + fmtRange(r), check: "임팩트 프레임에서 손목 높이를 영상으로 확인." },
      { name: "앞발 밀기 스윙 3세트 × 10회", how: "앞발을 공 쪽으로 밀며 몸을 이동시켜 타점을 앞·위로 가져갑니다.", target: r => "타점 손목 높이 " + fmtRange(r), check: "영상 분석에서 기준 범위에 드는지 확인." }
    ],
    high: [
      { name: "편안한 높이 찾기 3세트 × 10회", how: "팔이 편하게 닿는 높이에서 임팩트하도록 타점을 조금 낮춰 봅니다.", target: r => "타점 손목 높이 " + fmtRange(r), check: "어깨가 으쓱하지 않고 공이 컨트롤되는지 확인." },
      { name: "타점 거리 조절 3세트 × 10회", how: "몸에서 공을 조금 가까이 두고 치며 타점을 안정시킵니다.", target: r => "타점 손목 높이 " + fmtRange(r), check: "영상으로 다시 분석." }
    ]
  },
  weightShift: {
    low: [
      { name: "앞발 스텝 스윙 3세트 × 10회", how: "로딩 뒤 앞발로 한 걸음 옮기며 체중을 실어 치는 연습을 합니다.", target: r => "체중 이동 " + fmtRange(r), check: "임팩트 뒤 앞발에 무게가 실리는지 느껴 보세요." },
      { name: "공 던지기 드릴 3세트 × 10회", how: "스윙과 같은 스텝으로 공을 앞으로 던지며 몸이 앞으로 이동하는 감각을 익힙니다.", target: r => "체중 이동 " + fmtRange(r), check: "던진 뒤 뒷발이 끌려오는지 확인." }
    ],
    high: [
      { name: "제자리 밸런스 스윙 3세트 × 10회", how: "스텝 폭을 좁히고 몸이 앞으로 쏠리지 않게 임팩트 후 2초 버팁니다.", target: r => "체중 이동 " + fmtRange(r), check: "팔로스루 후 균형이 유지되는지 확인." },
      { name: "리듬 세기 3세트 × 10회", how: "'로딩(하나)-이동(둘)-임팩트(셋)'을 세며 이동 시점을 늦춥니다.", target: r => "체중 이동 " + fmtRange(r), check: "영상 분석에서 기준 범위 안인지 확인." }
    ]
  }
};

// 엘리트 경향 코멘트 — 판정·점수에는 쓰지 않고 레슨 설명에 한 줄만 덧붙인다.
// 근거: Gao, Hu, Liu, Chen, Wan 2026 (Front Sports Act Living, 경기 중 WTA 상위권 n=7 vs 하위권 n=10)
export const ELITE_NOTE = {
  elbowImpact: "상위권은 라켓 최저점에서 팔꿈치를 더 접습니다(51.6° vs 67.1°, Gao 2026). 임팩트에서 팔을 뻗는 것과는 다른 구간이라 함께 보세요.",
  kneeTrophy: "상위권은 최대 무릎 굽힘 때도 팔꿈치를 덜 펴 둡니다(69.4° vs 97.1°, Gao 2026).",
  shoulderElev: "임팩트 어깨 거상은 선수 평균 110.7±16.9°입니다(Jacquier-Bret & Gorce 2024).",
  trunkTrophy: "트로피 자세 몸통 기울기는 선수 평균 25.0±7.1°입니다(Jacquier-Bret & Gorce 2024)."
};

// 1.5: 서브 2단계(토스) 코칭 큐 한 줄 — 레슨 본문(why 문단)에만 덧붙인다. 판정·점수·밴드와 무관.
export const SERVE_TOSS_CUE = "서브 2단계(토스)에서는 양팔을 함께 떨어뜨리기 — 어깨 힘을 뺀 채 두 팔이 같이 내려가야 토스와 백스윙이 한 리듬으로 이어집니다.";

export function lessonFor(row, stroke, report) {
  const addCue = (why) => {
    if (stroke === "serve") why.push(SERVE_TOSS_CUE);
    return why;
  };
  if (!row) {
    const rows = (report && report.rows) || [];
    const okN = rows.filter(r => r.status === "ok" || r.status === "edge").length;
    const refN = rows.filter(r => r.status === "ref").length;
    const lead = okN
      ? "기준 범위에서 크게 벗어난 지표가 없습니다"
      : "기준 범위 안으로 들어온 지표가 없습니다";
    const why = [];
    if (okN) why.push(okN + "개 지표가 교재 기준 범위 안에 있습니다. 지금 자세를 반복해 일관성을 높이세요.");
    if (refN) why.push(refN + "개 지표는 촬영 각도·점프 동작으로 값이 불안정해 측정 참고로 표시했고 점수에는 넣지 않았습니다.");
    why.push("범위 경계에 가까운 지표는 아래 상세 표에서 확인할 수 있습니다.");
    return {
      title: "원포인트 레슨",
      headline: lead,
      valueLine: "",
      why: addCue(why),
      drills: [{ name: "일관성 반복 3세트 × 10회", how: "같은 리듬으로 10회 스윙하고 3회를 촬영해 다시 분석해 보세요.", target: "모든 지표 기준 범위 유지", check: "다음 분석 점수가 비슷하거나 높은지 확인." }]
    };
  }
  const w = (WHY[row.k] || {})[row.flag ? row.status : row.dir === 0 ? "low" : "high"];
  const why = (w ? w(row) : ["기준 범위(" + fmtRange(row) + ")에서 벗어났습니다."]).slice();
  if (ELITE_NOTE[row.k]) why.push(ELITE_NOTE[row.k]);
  addCue(why);
  const catalog = DRILLS[row.k] || {};
  const list = (catalog[row.dir === 0 ? "low" : "high"] || []).map(d => ({
    name: d.name, how: d.how,
    target: typeof d.target === "function" ? d.target(row) : d.target,
    check: d.check
  }));
  return {
    title: "원포인트 레슨",
    headline: row.label + (row.status === "low" ? " — 기준보다 작아요" : " — 기준보다 커요"),
    valueLine: "나 " + fmtValue(row) + " · 표준 범위 " + fmtRange(row) + " (표준값 " + fmtVal(row.mid, row.dec) + (row.unit === "°" ? "°" : "") + ")",
    why: why,
    drills: list
  };
}
