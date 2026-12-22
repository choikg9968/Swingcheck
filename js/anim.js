// 내 영상 pane(투명 캔버스) — 3.2 + 3.3
//  · 기본: 아무것도 그리지 않는다 → 사용자의 깨끗한 원본 영상만 보인다(옛 주황 목각인형/캡슐/머리 없음).
//  · 보조선(보조선 토글) ON: 얇은 관절 선 + 작은 관절 점만 얹는다. 불투명 몸통·캡슐·머리 채움은 그리지 않는다.
//  · 3.3: 어두운 배경에서 상체가 환각으로 튀는 프레임(해부학 비율 이탈·수직 급등·가시성 낮음)은
//         posecheck의 판정대로 그 뼈/점을 그리지 않는다(하체만 남김). 상체 불안정 배지용 upperWarn 반환.
import { BONES, JOINTS } from "./view3d.js";
import { analyzeClip, frameSanity, boneAllowed, jointAllowed } from "./posecheck.js";

function fitCanvas(canvas) {
  const rect = canvas.getBoundingClientRect();
  const cw = Math.max(1, Math.round(rect.width || canvas.clientWidth || 320));
  const ch = Math.max(1, Math.round(rect.height || canvas.clientHeight || 300));
  const dpr = Math.min(3, window.devicePixelRatio || 1);
  if (canvas.width !== Math.round(cw * dpr) || canvas.height !== Math.round(ch * dpr)) {
    canvas.width = Math.round(cw * dpr);
    canvas.height = Math.round(ch * dpr);
  }
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cw, ch);
  return { ctx: ctx, cw: cw, ch: ch };
}

function ok(p) { return !!(p && isFinite(p.x) && isFinite(p.y)); }
function mid2(a, b) { return ok(a) && ok(b) ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } : null; }
function d2(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }

// 영상 pane(투명 캔버스)
// opts: {frame, W, H, hand, guides, frames, clip}
export function drawVideoPane(canvas, opts) {
  const { ctx, cw, ch } = fitCanvas(canvas);
  const o = opts || {};
  const frame = o.frame;
  // 영상은 object-fit:contain 으로 상자를 채우므로 레터박스를 계산해 픽셀 위치를 맞춘다.
  const vw = o.W > 0 ? o.W : 16, vh = o.H > 0 ? o.H : 9;
  const ar = vw / vh;
  let bw = cw, bh = cw / ar;
  if (bh > ch) { bh = ch; bw = ch * ar; }
  const ox = (cw - bw) / 2, oy = (ch - bh) / 2;
  const out = { mode: "clean", bones: 0, dots: 0, suppressed: 0, upperWarn: false, box: { x: ox, y: oy, w: bw, h: bh } };
  if (!o.guides) return out;                 // 기본 = 깨끗한 원본 영상(그리는 것 없음)
  out.mode = "guides";
  if (!frame || !frame.lm) return out;
  const lm = frame.lm;
  const clip = o.clip || (o.frames ? analyzeClip(o.frames, o.W, o.H) : null);
  const gs = clip ? frameSanity(clip, frame) : null;
  const box = clip && clip.box && clip.box.ok ? clip.box : null;

  // 정규화 좌표 → 캔버스 픽셀. 화면 밖으로 크게 벗어난 점(환각)은 버린다.
  const pts = new Array(lm.length);
  for (let i = 0; i < lm.length; i++) {
    const q = lm[i];
    if (!q) { pts[i] = null; continue; }
    if (q.x < -0.06 || q.x > 1.06 || q.y < -0.06 || q.y > 1.06) { pts[i] = null; continue; }
    // 안정 박스보다 크게 위/아래로 튄 점은 그리지 않는다(환각 가드)
    if (box && (q.y < box.topY - 0.10 || q.y > box.footY + 0.14)) { pts[i] = null; continue; }
    pts[i] = { x: ox + q.x * bw, y: oy + q.y * bh };
  }
  const canJoint = (j) => ok(pts[j]) && jointAllowed(j, gs);
  const canBone = (b) => boneAllowed(b, gs) && canJoint(b[0]) && canJoint(b[1]);

  // 얇은 관절 선 — 먼저 어두운 얇은 테두리(밝은 배경에서도 보이게) → 그 위에 얇은 호박색 선
  const line = "#ffd27a";
  ctx.save();
  ctx.lineCap = "round"; ctx.lineJoin = "round";
  let drawnBones = 0;
  const drawBones = (w, color) => {
    ctx.strokeStyle = color; ctx.lineWidth = w;
    ctx.beginPath();
    for (const b of BONES) {
      if (!canBone(b)) continue;
      const a = pts[b[0]], c = pts[b[1]];
      ctx.moveTo(a.x, a.y); ctx.lineTo(c.x, c.y);
      if (w < 2) drawnBones++;
    }
    // 머리 윤곽(가는 원) + 어깨 중점→머리 중심 연결선 — 머리·몸통이 모두 타당할 때만
    if (!gs || (gs.torso && gs.head)) {
      const ears = mid2(pts[7], pts[8]);
      if (ears) {
        const nose = pts[0];
        const cen = ok(nose) ? { x: ears.x * 0.5 + nose.x * 0.5, y: ears.y * 0.5 + nose.y * 0.5 } : ears;
        const r = Math.max(5, d2(pts[7], pts[8]) * 0.55);
        ctx.moveTo(cen.x + r, cen.y);
        ctx.arc(cen.x, cen.y, r, 0, Math.PI * 2);
        const shM = mid2(pts[11], pts[12]);
        if (shM) { ctx.moveTo(shM.x, shM.y); ctx.lineTo(cen.x, cen.y); }
      }
    }
    ctx.stroke();
  };
  drawBones(3.2, "rgba(8,22,14,.42)");
  drawBones(1.5, line);
  // 작은 관절 점(반지름 1.8) — 몸통·캡슐 채움 없음
  for (const j of JOINTS) {
    if (!canJoint(j)) continue;
    const q = pts[j];
    ctx.beginPath(); ctx.arc(q.x, q.y, 2.6, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(8,22,14,.5)"; ctx.fill();
    ctx.beginPath(); ctx.arc(q.x, q.y, 1.8, 0, Math.PI * 2);
    ctx.fillStyle = line; ctx.fill();
    out.dots++;
  }
  ctx.restore();
  out.bones = drawnBones;
  out.suppressed = Math.max(0, BONES.length - drawnBones);
  // 이 프레임의 상체(몸통·머리·팔 중 하나라도)를 믿을 수 없으면 true
  out.upperWarn = !!gs && !(gs.torso && gs.head && (gs.armL || gs.armR));
  out.frameGeo = !!gs && !!gs.geo;
  out.clipUpperLow = !!(clip && clip.box && clip.box.upperLow);
  return out;
}
