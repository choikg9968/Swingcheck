// 2026-12-23 — 분석 영상의 자세에서 "카메라 시점(방위각)"과 "좌우 방향"을 자동으로 판별한다.
//
// 아이디어(왜 이렇게 계산하는가):
//  · 표준 3D 모델은 +X(화면 오른쪽)·타겟 방향으로 공을 친다. 표준 뷰어의 카메라 방위각 az(도)에서
//    선수의 진행 방향(+X)은 화면 오른쪽 성분 cos(az), 카메라 쪽 성분 sin(az)을 갖는다.
//      az 0° = 우측면(선수가 화면 오른쪽을 향해 침) · 90° = 정면(카메라 쪽) · 180° = 좌측면(왼쪽을 향함) · 270° = 후면
//  · 영상 속 선수의 몸이 향하는 방향은 MediaPipe world landmark(미터, 카메라 기준)의 어깨 벡터로 읽는다.
//      rx = (Lsh.x − Rsh.x) / 몸통길이  → +면 왼어깨가 화면 오른쪽 = 카메라(정면) 쪽을 향함
//      rz = (Lsh.z − Rsh.z) / 몸통길이  → +면 왼어깨가 카메라에서 먼 쪽 = 화면 오른쪽을 향함
//    그러므로 az = atan2(rx, rz). (원본 ↔ 좌우 반전 영상이면 rz 부호가 뒤집혀 az → 180° − az 로 바뀐다.)
//  · 판정 구간은 스윙 시작(start)~마무리(finish) — 어깨가 타겟 쪽으로 돌아 있는 구간이다.
//  · world 신호가 약하거나(신뢰 낮음) 없으면 2D 폴백: 손목 수평 스윕(테이크백→임팩트/팔로우스루) 방향과
//    어깨너비/몸통 비율로 시점을 대충 정한다.
//  · 판정은 "제안"이다. 사용자는 좌우 반전·방향 재맞춤으로 언제든 덮어쓸 수 있다.
import { clamp01 } from "./sync.js";

const D2R = Math.PI / 180;
const R2D = 180 / Math.PI;

function visOf(p) { return p && typeof p.visibility === "number" ? p.visibility : 1; }
function q2(lm, i) { const p = lm && lm[i]; return (p && isFinite(p.x) && isFinite(p.y)) ? p : null; }
function q3(wlm, i) { const p = wlm && wlm[i]; return (p && isFinite(p.x) && isFinite(p.y) && isFinite(p.z)) ? p : null; }
function mid(a, b) { return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: ((a.z || 0) + (b.z || 0)) / 2 }; }
function dist3(a, b) { return Math.hypot(a.x - b.x, a.y - b.y, (a.z || 0) - (b.z || 0)); }
function angDiff(a, b) { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; }

export function azimuthToView(az) {
  az = ((az % 360) + 360) % 360;
  if (angDiff(az, 0) < 25) return { key: "right", label: "우측면" };
  if (angDiff(az, 180) < 25) return { key: "left", label: "좌측면" };
  if (angDiff(az, 90) < 25) return { key: "front", label: "정면" };
  if (angDiff(az, 270) < 25) return { key: "back", label: "후면" };
  return { key: "diag", label: "대각선" };
}

// phases: analyzePhases()의 7국면 [{key,label,idx,t}] · frames: 분석 프레임 [{t,lm,wlm}]
export function detectDirection(frames, phases, W, H, hand, stroke) {
  const n = frames ? frames.length : 0;
  const P = Array.isArray(phases) && phases.length >= 7 ? phases : null;
  const fallback = {
    ok: false, azDeg: 90, viewKey: "front", viewLabel: "정면", mirror: false, dir: "L2R", dirLabel: "왼→오",
    conf: "low", signals: { n: 0, rx: 0, rz: 0, mag: 0, sweep: 0, ratioMed: 0, faceVis: 0 }
  };
  if (!n || !P) return fallback;

  const iStart = clampInt(P[1] && P[1].idx, 0, n - 1);
  const iFinish = clampInt(P[6] && P[6].idx, iStart, n - 1);
  const iLoad = clampInt(P[2] && P[2].idx, 0, n - 1);
  const iDrop = clampInt(P[3] && P[3].idx, iLoad, n - 1);
  const iImp = clampInt(P[4] && P[4].idx, 0, n - 1);
  const iFollow = clampInt(P[5] && P[5].idx, iImp, n - 1);

  // ── 1) world 어깨 벡터로 몸이 향하는 방향(스윙 구간 전체 평균) ─────────────
  let sw = 0, sx = 0, sz = 0, cntW = 0;
  const ratios = [];
  let faceSum = 0, faceN = 0;
  for (let i = iStart; i <= iFinish; i++) {
    const f = frames[i];
    if (!f || !f.lm) continue;
    const lm = f.lm;
    const nose = q2(lm, 0), eL = q2(lm, 7), eR = q2(lm, 8), eyeL = q2(lm, 2), eyeR = q2(lm, 5);
    if (nose && eL && eR) { faceSum += (visOf(nose) + visOf(eL) + visOf(eR) + (eyeL ? visOf(eyeL) : 0) + (eyeR ? visOf(eyeR) : 0)) / 5; faceN++; }
    const shL2 = q2(lm, 11), shR2 = q2(lm, 12), hpL2 = q2(lm, 23), hpR2 = q2(lm, 24);
    if (shL2 && shR2 && hpL2 && hpR2 && W > 0 && H > 0) {
      const sm = { x: (shL2.x + shR2.x) / 2, y: (shL2.y + shR2.y) / 2 };
      const hm = { x: (hpL2.x + hpR2.x) / 2, y: (hpL2.y + hpR2.y) / 2 };
      const torsoPx = Math.hypot((sm.x - hm.x) * W, (sm.y - hm.y) * H);
      const shPx = Math.abs(shL2.x - shR2.x) * W;
      if (torsoPx > 2) ratios.push(shPx / torsoPx);
    }
    const w = f.wlm;
    if (!w) continue;
    const wL = q3(w, 11), wR = q3(w, 12), hL = q3(w, 23), hR = q3(w, 24);
    if (!wL || !wR || !hL || !hR) continue;
    const shM = mid(wL, wR), hpM = mid(hL, hR);
    const tl = dist3(shM, hpM);
    if (!(tl > 0.05)) continue;
    const rxz = Math.hypot(wL.x - wR.x, wL.z - wR.z);
    if (rxz / tl > 1.6) continue;           // 어깨 벡터가 몸통보다 과도하게 긴 비정상 프레임 제외
    const wgt = Math.max(0.2, Math.min(1, Math.min(visOf(lm[11]), visOf(lm[12]))));
    sx += wgt * ((wL.x - wR.x) / tl);
    sz += wgt * ((wL.z - wR.z) / tl);
    sw += wgt; cntW++;
  }
  const rx = sw > 0 ? sx / sw : 0;
  const rz = sw > 0 ? sz / sw : 0;
  const mag = Math.hypot(rx, rz);
  const faceVis = faceN ? faceSum / faceN : 0;

  // ── 2) 손목 수평 스윕(테이크백/드롭 → 임팩트/팔로우스루) — 2D, 좌우 반전에 반드시 부호가 뒤집힌다 ─
  const dirSig = wristSweep(frames, iLoad, iDrop, iImp, iFollow);
  const sweep = dirSig.sweep;

  // ── 3) 시점(az) 결정 ──────────────────────────────────────────────────────
  let azDeg, conf = "high", basis = "world";
  if (cntW >= 3 && mag >= 0.12) {
    azDeg = ((Math.atan2(rx, rz) * R2D) % 360 + 360) % 360;
    if (mag < 0.22) conf = "mid";
    // world 신호가 시점과 어긋나 보이는 보정: 손목 스윕이 뚜렷하고(≥0.10) world의 좌우 부호와 반대면
    //  좌우 부호만 스윕 쪽으로 맞춘다(어깨 벡터가 좌우를 잘못 읽는 프레임이 많은 경우).
    if (Math.abs(sweep) >= 0.10 && Math.abs(rz) < 0.25) {
      const wantRight = sweep > 0;
      const hasRight = rz > 0;
      if (wantRight !== hasRight) {
        azDeg = 180 - azDeg;   // 좌우 성분(rz)의 부호 반전 = 거울상
        basis = "world+sweep";
      }
    }
  } else if (Math.abs(sweep) >= 0.03) {
    // world 신호 없음 → 손목 스윕만: 오른쪽으로 스윕이면 오른쪽을 향하는 대각(30°), 왼쪽이면 150°.
    azDeg = sweep > 0 ? 30 : 150;
    conf = "low"; basis = "sweep";
  } else {
    azDeg = 90; conf = "low"; basis = "default";
  }
  azDeg = Math.round(azDeg * 10) / 10;
  const view = azimuthToView(azDeg);
  const leftFacing = Math.cos(azDeg * D2R) < 0;   // 화면 왼쪽을 향함(기본 우측면 기준 좌우 반전이 필요한 쪽)
  const dir = leftFacing ? "R2L" : "L2R";
  const dirLabel = dir === "L2R" ? "왼→오" : "오→왼";

  // 어깨너비 비율(참고): 정면·후면에 가까울수록 크고(≈0.7~0.9), 측면일수록 작다(≈0.1~0.4).
  ratios.sort((a, b) => a - b);
  const ratioMed = ratios.length ? ratios[ratios.length >> 1] : 0;
  const ratioP80 = ratios.length ? ratios[Math.min(ratios.length - 1, Math.floor(ratios.length * 0.8))] : 0;

  // 신뢰도: world 표본 수·벡터 크기·손목 스윕 일치 여부를 함께 본다.
  if (conf !== "low") {
    if (cntW < 5 || mag < 0.18) conf = "mid";
    if (Math.abs(sweep) >= 0.06) {
      const sweepRight = sweep > 0;
      if (sweepRight !== !leftFacing) conf = (conf === "high") ? "mid" : "low";
    }
  }

  return {
    ok: true, azDeg: azDeg, viewKey: view.key, viewLabel: view.label,
    mirror: leftFacing, dir: dir, dirLabel: dirLabel, conf: conf, basis: basis,
    signals: {
      n: cntW, rx: round3(rx), rz: round3(rz), mag: round3(mag),
      ratioMed: round3(ratioMed), ratioP80: round3(ratioP80), faceVis: round3(faceVis),
      sweep: round3(sweep), sweepWrist: dirSig.wrist, sweepR: round3(dirSig.dR), sweepL: round3(dirSig.dL),
      iStart: iStart, iFinish: iFinish
    }
  };
}

function round3(v) { return isFinite(v) ? Math.round(v * 1000) / 1000 : 0; }
function clampInt(v, lo, hi) { v = Math.round(Number(v)); if (!isFinite(v)) v = lo; return Math.max(lo, Math.min(hi, v)); }

// 손목 수평 이동: [load..drop] 평균 x → [impact..follow] 평균 x (양손 각각, 더 크게 움직인 손을 채택)
function wristSweep(frames, iLoad, iDrop, iImp, iFollow) {
  const avgX = (i0, i1, idx) => {
    let s = 0, n = 0;
    for (let i = Math.max(0, i0 - 1); i <= Math.min(frames.length - 1, i1 + 1); i++) {
      const f = frames[i]; if (!f || !f.lm) continue;
      const p = q2(f.lm, idx); if (!p) continue;
      s += p.x; n++;
    }
    return n ? s / n : null;
  };
  const aR = avgX(iLoad, iDrop, 16), bR = avgX(iImp, iFollow, 16);
  const aL = avgX(iLoad, iDrop, 15), bL = avgX(iImp, iFollow, 15);
  const dR = (aR != null && bR != null) ? (bR - aR) : 0;
  const dL = (aL != null && bL != null) ? (bL - aL) : 0;
  const useR = Math.abs(dR) >= Math.abs(dL);
  return { dR: dR, dL: dL, sweep: useR ? dR : dL, wrist: useR ? "R" : "L" };
}

// 사람이 읽는 진단 문장 (검증·제보용)
export function describeDirection(d) {
  if (!d || !d.ok) return "방향 판정 없음";
  return "방위각 " + Math.round(d.azDeg) + "° · " + d.viewLabel + " · " + d.dirLabel + " · 신뢰 " + d.conf +
    " (" + d.basis + ")";
}
