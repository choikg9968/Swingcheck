// 3D 스켈레톤 비교 뷰어 — 라이브러리 없이 2D canvas에 정사영으로 그린다(WebGL 불필요).
// 표준 3D(합성)와 내 스윙을 골반 중심·몸통길이 1로 정규화하고, 어드레스 어깨선 방향을 맞춘 뒤
// 국면(phase) 위치 u(0~6)에 맞춰 두 스켈레톤을 겹쳐 그린다.
import { IDX, mid, dist, yawDeg, rotYVec } from "./geom.js";

export const BONES = [
  [11, 12], [11, 23], [12, 24], [23, 24],
  [11, 13], [13, 15], [15, 17], [15, 19], [15, 21],
  [12, 14], [14, 16], [16, 18], [16, 20], [16, 22],
  [23, 25], [25, 27], [27, 29], [27, 31],
  [24, 26], [26, 28], [28, 30], [28, 32]
];
export const JOINTS = [11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32];

export function hipMidOf(wlm) {
  const a = wlm[23], b = wlm[24];
  if (!a || !b) return null;
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2 };
}
export function torsoLenOf(wlm) {
  const a = wlm[11], b = wlm[12], c = wlm[23], d = wlm[24];
  if (!a || !b || !c || !d) return NaN;
  const s = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2 };
  const h = hipMidOf(wlm);
  return Math.sqrt((s.x - h.x) * (s.x - h.x) + (s.y - h.y) * (s.y - h.y) + (s.z - h.z) * (s.z - h.z));
}

function prep(frames, phaseIdx) {
  const hips = new Array(frames.length);
  const tls = [];
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    if (!f || !f.wlm || f.wlm.length < 33) continue;
    hips[i] = hipMidOf(f.wlm);
    const tl = torsoLenOf(f.wlm);
    if (isFinite(tl) && tl > 0.05) tls.push(tl);
  }
  tls.sort((a, b) => a - b);
  const scale = tls.length ? tls[Math.floor(tls.length / 2)] : 0.5;
  // ready(국면 0)의 어깨선 방향을 표준의 +x 방향에 맞춘다
  const rf = frames[phaseIdx[0]];
  let delta = 0;
  if (rf && rf.wlm && rf.wlm.length >= 33) {
    const y = yawDeg(rf.wlm[11], rf.wlm[12]);
    if (isFinite(y)) delta = -y;
  }
  return { frames: frames, hips: hips, scale: scale, delta: delta };
}

// 같은 프레임 배열로 매 프레임 다시 계산하지 않도록 캐시한다.
// (국면 배열이 바뀌면 어드레스 어깨선 기준도 바뀌므로 서명에 함께 넣는다)
const PREP_CACHE = new WeakMap();
export function prepSequence(frames, phaseIdx) {
  const sig = (phaseIdx || []).join(",");
  const hit = PREP_CACHE.get(frames);
  if (hit && hit.sig === sig) return hit.prep;
  const prepared = prep(frames, phaseIdx || []);
  PREP_CACHE.set(frames, { sig: sig, prep: prepared });
  return prepared;
}

export function wlmAt(p, idxFloat) {
  const n = p.frames.length;
  const i0 = Math.max(0, Math.min(n - 1, Math.floor(idxFloat)));
  const i1 = Math.max(0, Math.min(n - 1, i0 + 1));
  const f = Math.max(0, Math.min(1, idxFloat - i0));
  const a = p.frames[i0] && p.frames[i0].wlm ? p.frames[i0].wlm : null;
  const b = p.frames[i1] && p.frames[i1].wlm ? p.frames[i1].wlm : null;
  if (!a && !b) return null;
  if (!a) return b;
  if (!b || f === 0) return a;
  const out = new Array(33);
  for (let i = 0; i < 33; i++) {
    const qa = a[i], qb = b[i];
    if (!qa || !qb) { out[i] = qa || qb || null; continue; }
    out[i] = { x: qa.x + (qb.x - qa.x) * f, y: qa.y + (qb.y - qa.y) * f, z: (qa.z || 0) + ((qb.z || 0) - (qa.z || 0)) * f };
  }
  return out;
}

export function mapPhase(u, phaseIdx) {
  const k = Math.max(0, Math.min(5, Math.floor(u)));
  const f = Math.max(0, Math.min(1, u - k));
  return phaseIdx[k] + (phaseIdx[Math.min(6, k + 1)] - phaseIdx[k]) * f;
}

const AZ = 0.46, PITCH = 0.20;
export function project(v, scalePx, cx, cy) {
  const ca = Math.cos(AZ), sa = Math.sin(AZ);
  const x1 = v.x * ca + v.z * sa;
  const z1 = -v.x * sa + v.z * ca;
  const y1 = v.y;
  const sx = x1;
  const sy = -(y1 * Math.cos(PITCH) - z1 * Math.sin(PITCH));
  return { x: cx + sx * scalePx, y: cy + sy * scalePx };
}

// 점 하나를 표준 좌표계(골반 중심·몸통길이 1·어드레스 어깨선 정렬)로 옮긴다.
// 라켓 헤드·공처럼 33관절 밖의 점도 같은 변환을 쓰기 위해 둔다.
export function xformPoint(q, p, idx) {
  if (!q) return null;
  const hip = (p.hips && p.hips[idx]) || (p.hips && p.hips.find(Boolean));
  if (!hip) return null;
  let v = { x: q.x - hip.x, y: q.y - hip.y, z: (q.z || 0) - (hip.z || 0) };
  if (p.delta) v = rotYVec(v, p.delta);
  return { x: v.x / p.scale, y: -v.y / p.scale, z: v.z / p.scale };
}

export function normPoints(wlm, p, idx) {
  const hip = p.hips[idx] || hipMidOf(wlm);
  if (!hip) return null;
  const out = new Array(33);
  for (let i = 0; i < 33; i++) {
    const q = wlm[i]; if (!q) { out[i] = null; continue; }
    let v = { x: q.x - hip.x, y: q.y - hip.y, z: (q.z || 0) - (hip.z || 0) };
    if (p.delta) v = rotYVec(v, p.delta);
    // y-down → y-up, 몸통길이 1
    out[i] = { x: v.x / p.scale, y: -v.y / p.scale, z: v.z / p.scale };
  }
  return out;
}

function drawSkeleton(ctx, pts, scalePx, cx, cy, color, width, jointR) {
  if (!pts) return;
  ctx.strokeStyle = color; ctx.fillStyle = color;
  ctx.lineWidth = width; ctx.lineCap = "round"; ctx.lineJoin = "round";
  for (const b of BONES) {
    const a = pts[b[0]], c = pts[b[1]];
    if (!a || !c) continue;
    const pa = project(a, scalePx, cx, cy), pc = project(c, scalePx, cx, cy);
    ctx.beginPath(); ctx.moveTo(pa.x, pa.y); ctx.lineTo(pc.x, pc.y); ctx.stroke();
  }
  // 머리
  const earL = pts[7], earR = pts[8], nose = pts[0];
  if (earL && earR) {
    const cen = { x: (earL.x + earR.x) / 2, y: (earL.y + earR.y) / 2, z: (earL.z + earR.z) / 2 };
    if (nose) { cen.x = cen.x * 0.5 + nose.x * 0.5; cen.y = cen.y * 0.5 + nose.y * 0.5; cen.z = cen.z * 0.5 + nose.z * 0.5; }
    const r = Math.max(0.05, Math.abs(earR.x - earL.x) * 0.62);
    const pc = project(cen, scalePx, cx, cy);
    ctx.beginPath(); ctx.arc(pc.x, pc.y, r * scalePx, 0, Math.PI * 2); ctx.stroke();
    const shM = pts[11] && pts[12] ? { x: (pts[11].x + pts[12].x) / 2, y: (pts[11].y + pts[12].y) / 2, z: (pts[11].z + pts[12].z) / 2 } : null;
    if (shM) { const p1 = project(shM, scalePx, cx, cy); ctx.beginPath(); ctx.moveTo(p1.x, p1.y); ctx.lineTo(pc.x, pc.y); ctx.stroke(); }
  }
  for (const j of JOINTS) {
    const q = pts[j]; if (!q) continue;
    const pq = project(q, scalePx, cx, cy);
    ctx.beginPath(); ctx.arc(pq.x, pq.y, jointR, 0, Math.PI * 2); ctx.fill();
  }
}

// opts: {userFrames, userPhaseIdx, stdFrames, stdPhaseIdx, hand, u, phaseLabel}
export function drawCompare(canvas, opts) {
  const ctx = canvas.getContext("2d");
  const rect = canvas.getBoundingClientRect();
  const cw = Math.max(200, Math.round(rect.width || 320));
  const ch = Math.max(200, Math.round(rect.height || 300));
  const dpr = Math.min(3, window.devicePixelRatio || 1);
  if (canvas.width !== Math.round(cw * dpr) || canvas.height !== Math.round(ch * dpr)) {
    canvas.width = Math.round(cw * dpr); canvas.height = Math.round(ch * dpr);
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cw, ch);

  // 배경 코트 라인 (장식)
  const css = getComputedStyle(canvas);
  const lineCol = css.getPropertyValue("--view-line").trim() || "rgba(120,160,140,0.25)";
  const stdCol = css.getPropertyValue("--view-std").trim() || "#2dd4bf";
  const meCol = css.getPropertyValue("--view-me").trim() || "#fb923c";
  const groundCol = css.getPropertyValue("--view-ground").trim() || "rgba(120,160,140,0.18)";

  const pStd = prepSequence(opts.stdFrames, opts.stdPhaseIdx);
  const pMe = prepSequence(opts.userFrames, opts.userPhaseIdx);
  const scalePx = Math.min(cw / 3.3, ch / 3.9);
  const cx = cw / 2, cy = ch * 0.52;

  const idxS = mapPhase(opts.u, opts.stdPhaseIdx);
  const idxM = mapPhase(opts.u, opts.userPhaseIdx);
  const wS = wlmAt(pStd, idxS);
  const wM = wlmAt(pMe, idxM);
  const ptsS = wS ? normPoints(wS, pStd, Math.round(idxS)) : null;
  const ptsM = wM ? normPoints(wM, pMe, Math.round(idxM)) : null;

  // 바닥 타원: 두 스켈레톤 발목 높이에 맞춰 그린다
  let gy = -1.78, gx = 0, gc = 0;
  for (const pts of [ptsS, ptsM]) {
    if (!pts) continue;
    for (const ai of [27, 28]) {
      const q = pts[ai]; if (!q) continue;
      gx += q.x; gy += 0; gc++;
      gy = gc === 1 ? q.y : (gy * (gc - 1) + q.y) / gc;
    }
  }
  if (!gc) gy = -1.78;
  ctx.strokeStyle = groundCol; ctx.lineWidth = 1.5;
  for (let k = 0; k < 3; k++) {
    const gp = { x: (gc ? gx / gc : 0), y: gy - k * 0.01, z: 0 };
    const pc = project(gp, scalePx, cx, cy);
    ctx.beginPath(); ctx.ellipse(pc.x, pc.y + k * 4, scalePx * (0.55 + k * 0.28), scalePx * (0.15 + k * 0.075), 0, 0, Math.PI * 2); ctx.stroke();
  }

  // 표준 먼저, 내 스윙을 위에
  drawSkeleton(ctx, ptsS, scalePx, cx, cy, stdCol, Math.max(2.2, cw / 110), Math.max(2.4, cw / 95));
  drawSkeleton(ctx, ptsM, scalePx, cx, cy, meCol, Math.max(3.2, cw / 80), Math.max(3.2, cw / 75));

  // 잡는 손 손목 강조
  const wrIdx = opts.hand === "L" ? 15 : 16;
  if (ptsM && ptsM[wrIdx]) {
    const pw = project(ptsM[wrIdx], scalePx, cx, cy);
    ctx.strokeStyle = meCol; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(pw.x, pw.y, Math.max(6, cw / 45), 0, Math.PI * 2); ctx.stroke();
  }
  if (ptsS && ptsS[wrIdx]) {
    const pw = project(ptsS[wrIdx], scalePx, cx, cy);
    ctx.strokeStyle = stdCol; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(pw.x, pw.y, Math.max(5, cw / 55), 0, Math.PI * 2); ctx.stroke();
  }
  // 상태 문구
  ctx.fillStyle = css.getPropertyValue("--view-text").trim() || "#6b7280";
  ctx.font = "600 12px Pretendard, system-ui, sans-serif";
  ctx.textAlign = "left";
  ctx.fillText(opts.phaseLabel || "", 12, 20);
  ctx.textAlign = "right";
  ctx.fillText("몸통길이 = 1", cw - 12, ch - 10);
}
