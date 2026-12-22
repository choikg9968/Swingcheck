// 3.3 — 내 영상 자세 타당성 검사 + 선수 안정 박스(겹쳐 보기 자동 정렬용)
//
//  · MediaPipe Pose는 어두운 배경·역광에서 상체(머리·어깨·팔)를 실제보다 위로 튀게/길게 잘못 찍는다.
//    (예: 어두운 펜스 앞 검은 옷 선수 → 노란 막대 팔이 펜스 위로 솟는 환각)
//  · 여기서는 해부학적 비율(몸통/다리, 머리–어깨, 어깨–팔꿈치–손목), 손목·머리 가시성, 이웃 프레임 대비
//    수직 급등(spike)을 검사해 그 프레임에서 그릴 수 있는 뼈 영역(하체·몸통·머리·팔)을 정한다.
//  · 동시에 영상 전체의 '안정적인 선수 박스'(발 y, 엉덩이 중심 x, 머리꼭대기~발 높이)를 중앙값으로 구해
//    겹쳐 보기에서 표준 3D의 크기·위치를 맞추는 데 쓴다.
//
// 좌표는 모두 영상 정규화 좌표(0~1, y는 아래로 증가). 길이는 W·H로 픽셀 환산해 비율을 잰다.

const TORSO_MIN = 0.30, TORSO_MAX = 1.35;   // 몸통 길이 / 다리 길이 (정상 0.55~0.85, 깊은 굽힘 포함 ~1.28)
const HEAD_MIN = 0.12, HEAD_MAX = 0.80;      // 머리중심~어깨중심 / 몸통
const ARM_MAX = 1.35;                         // 어깨–팔꿈치, 팔꿈치–손목 / 몸통
const REACH_MAX = 2.3;                        // 어깨–손목 / 몸통
const FOOT_IDX = [27, 28, 29, 30, 31, 32];
const HEAD_IDX = [0, 7, 8];

const CLIP_CACHE = new WeakMap();

function q(lm, i) { const p = lm && lm[i]; return p && isFinite(p.x) && isFinite(p.y) ? p : null; }
function vis(p) { return p && typeof p.visibility === "number" ? p.visibility : 1; }
function distP(a, b, W, H) { return Math.hypot((a.x - b.x) * W, (a.y - b.y) * H); }
function midOf(a, b) { return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; }
function median(arr) {
  if (!arr.length) return NaN;
  const a = arr.slice().sort((x, y) => x - y);
  const m = a.length >> 1;
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}
function inside(p, m) { return p.x > -m && p.x < 1 + m && p.y > -m && p.y < 1 + m; }

// 프레임 하나의 기하 검사(시간 정보 없이)
function rawFrame(frame, W, H) {
  const lm = frame && frame.lm;
  if (!lm || lm.length < 33) return null;
  const shL = q(lm, 11), shR = q(lm, 12), hpL = q(lm, 23), hpR = q(lm, 24);
  const knL = q(lm, 25), knR = q(lm, 26), anL = q(lm, 27), anR = q(lm, 28);
  const elL = q(lm, 13), elR = q(lm, 14), wrL = q(lm, 15), wrR = q(lm, 16);
  const nose = q(lm, 0), earL = q(lm, 7), earR = q(lm, 8);
  const out = {
    has: true, lower: false, torso: false, head: false, armL: false, armR: false,
    geo: false, spike: false, ratio: NaN,
    hipMid: null, shMid: null, earMid: null,
    footY: NaN, hipX: NaN, headTopY: NaN
  };

  // ── 하체: 엉덩이·무릎·발목 ────────────────────────────────────────────
  if (hpL && hpR && anL && anR) {
    const hipMid = midOf(hpL, hpR), anMid = midOf(anL, anR);
    const leg = distP(hipMid, anMid, W, H);
    const lowerVis = Math.min(vis(hpL), vis(hpR), vis(anL), vis(anR));
    out.lower = lowerVis >= 0.35 && anMid.y > hipMid.y + 0.02 && leg >= 0.035 * H && leg <= 1.3 * H;
    out.hipMid = hipMid; out.hpMid = hipMid; out.leg = leg;
    // 발 끝(발목·뒤꿈치·발끝) 중 가장 아래
    let fy = -1;
    for (const i of FOOT_IDX) { const p = q(lm, i); if (p && vis(p) >= 0.25) fy = Math.max(fy, p.y); }
    if (fy < 0) fy = Math.max(anL.y, anR.y);
    out.footY = fy;
    out.hipX = hipMid.x;
  }

  // ── 몸통: 어깨–엉덩이 ─────────────────────────────────────────────────
  if (shL && shR && hpL && hpR) {
    const shMid = midOf(shL, shR), hipMid = midOf(hpL, hpR);
    const torso = distP(shMid, hipMid, W, H);
    const ratio = out.leg > 0 ? torso / out.leg : NaN;
    const shVis = Math.min(vis(shL), vis(shR));
    const above = shMid.y < hipMid.y + 0.05 * ((out.leg || H * 0.1) / H);
    const ratioOk = isFinite(ratio) ? (ratio >= TORSO_MIN && ratio <= TORSO_MAX) : true;
    out.shMid = shMid; out.torsoLen = torso; out.ratio = ratio;
    out.torso = out.lower && shVis >= 0.45 && torso >= 0.03 * H && above && ratioOk && inside(shMid, 0.03);
    out.geo = out.lower && isFinite(ratio) && (!ratioOk || !above || !inside(shMid, 0.03));
  }

  // ── 머리: 귀·코 ──────────────────────────────────────────────────────
  if (nose && earL && earR && out.shMid && out.torsoLen > 0) {
    const earMid = midOf(earL, earR);
    const dh = distP(earMid, out.shMid, W, H) / out.torsoLen;
    const hVis = Math.min(vis(nose), vis(earL), vis(earR));
    const aboveOk = (out.shMid.y - earMid.y) > -0.18 * out.torsoLen / Math.max(1e-6, H) - 0.02; // 머리가 어깨보다 아래로 처지지 않음
    const distOk = dh >= HEAD_MIN && dh <= HEAD_MAX;
    out.earMid = earMid;
    out.head = out.torso && hVis >= 0.35 && distOk && aboveOk && inside(earMid, 0.03);
    if (out.torso && (!distOk || !inside(earMid, 0.03))) out.geo = true;
    // 머리 꼭대기 추정: 코·귀 중 가장 위에서 머리 반지름(몸 높이의 ~7%)만큼 위
    const topMin = Math.min(nose.y, earL.y, earR.y);
    out.headTopY = topMin;
  }

  // ── 팔: 어깨–팔꿈치–손목 (좌/우 각각) ────────────────────────────────
  const armOk = (sh, el, wr) => {
    if (!sh || !el || !wr || !out.torso || !(out.torsoLen > 0)) return false;
    if (vis(el) < 0.20 || vis(wr) < 0.20) return false;
    if (!inside(el, 0.06) || !inside(wr, 0.06)) return false;
    const a = distP(sh, el, W, H), b = distP(el, wr, W, H), c = distP(sh, wr, W, H);
    return a <= ARM_MAX * out.torsoLen && b <= ARM_MAX * out.torsoLen && c <= REACH_MAX * out.torsoLen;
  };
  out.armL = armOk(shL, elL, wrL);
  out.armR = armOk(shR, elR, wrR);
  if (out.torso && ((elL && wrL && vis(elL) >= 0.20 && vis(wrL) >= 0.20 && !out.armL) ||
                    (elR && wrR && vis(elR) >= 0.20 && vis(wrR) >= 0.20 && !out.armR))) {
    out.armGeoBad = true;
    out.geo = true;
  }
  return out;
}

// 영상 전체 분석(캐시): 프레임별 검사 + 시간 급등 + 안정 박스 + 상체 불안정 여부
export function analyzeClip(frames, W, H) {
  if (!frames || !frames.length) return { W: W, H: H, box: { ok: false }, list: [] };
  const key = (W || 0) + "x" + (H || 0);
  const hit = CLIP_CACHE.get(frames);
  if (hit && hit.key === key) return hit.clip;

  const w = W > 0 ? W : 960, h = H > 0 ? H : 540;
  const n = frames.length;
  const list = new Array(n);
  for (let i = 0; i < n; i++) list[i] = rawFrame(frames[i], w, h);

  // 시간 정보: 이웃(±2) 중앙값 대비 어깨 중심 y 급등(수직 튐) 검출
  const shYs = [];
  const ratios = [];
  for (let i = 0; i < n; i++) {
    const r = list[i];
    if (!r) { shYs.push(NaN); continue; }
    shYs.push(r.shMid ? r.shMid.y : NaN);
    if (r.lower && r.shMid && isFinite(r.ratio)) ratios.push(r.ratio);
  }
  const ratioMed = ratios.length ? median(ratios) : 0.72;
  const ratioCap = Math.max(TORSO_MAX, ratioMed * 1.55);
  for (let i = 0; i < n; i++) {
    const r = list[i];
    if (!r) continue;
    if (r.torso && isFinite(r.ratio) && r.ratio > ratioCap) { r.geo = true; r.torso = false; r.head = false; r.armL = false; r.armR = false; }
    if (r.shMid) {
      const nb = [];
      for (let k = -2; k <= 2; k++) { if (k === 0) continue; const j = i + k; if (j >= 0 && j < n && list[j] && isFinite(shYs[j])) nb.push(shYs[j]); }
      if (nb.length >= 2) {
        const m = median(nb);
        if (Math.abs(r.shMid.y - m) > 0.10) {
          r.spike = true;
          // 상체가 튀었다: 몸통·머리·팔을 모두 억제(하체만 남김)
          if (r.shMid.y < m) { r.torso = false; r.head = false; r.armL = false; r.armR = false; r.geo = true; }
        }
      }
    }
  }

  // 안정 박스: 발 y · 엉덩이 중심 x · 머리꼭대기~발 높이 (중앙값)
  const footYs = [], hipXs = [], tops = [], heights = [];
  let nLower = 0, nUpper = 0, nFrames = 0, geoBad = 0, headLow = 0, shLow = 0, wristLow = 0;
  for (let i = 0; i < n; i++) {
    const r = list[i]; if (!r) continue;
    nFrames++;
    if (r.lower && isFinite(r.footY) && isFinite(r.hipX)) { nLower++; footYs.push(r.footY); hipXs.push(r.hipX); }
    if (r.lower && r.torso && r.head && isFinite(r.footY) && isFinite(r.headTopY)) {
      const span = r.footY - r.headTopY;
      if (span > 0.05) { nUpper++; heights.push(span * 1.07); tops.push(r.footY - span * 1.07); }
    }
    if (r.geo) geoBad++;
    const lm = frames[i] && frames[i].lm;
    if (!lm) continue;
    const hv = Math.min(vis(lm[0]), vis(lm[7]), vis(lm[8]));
    if (!q(lm, 0) || !q(lm, 7) || !q(lm, 8) || hv < 0.30) headLow++;
    if (!q(lm, 11) || !q(lm, 12) || Math.min(vis(lm[11]), vis(lm[12])) < 0.40) shLow++;
    if (!q(lm, 15) || !q(lm, 16) || Math.max(vis(lm[15]), vis(lm[16])) < 0.22) wristLow++;
  }

  const footY = footYs.length ? median(footYs) : NaN;
  const hipX = hipXs.length ? median(hipXs) : NaN;
  let topY = tops.length ? median(tops) : NaN;
  let height = (footYs.length && tops.length) ? (footY - topY) : NaN;
  const ok = nLower >= 3 && footYs.length >= 3 && tops.length >= 2 && isFinite(footY) && isFinite(hipX) && isFinite(height) &&
    footY > 0.12 && footY <= 1.06 && height >= 0.06 && height <= 0.98 && hipX > 0.02 && hipX < 0.98;
  if (!isFinite(topY) && isFinite(footY) && isFinite(height)) topY = footY - height;

  const geoBadFrac = nFrames ? geoBad / nFrames : 0;
  const upperLow = geoBadFrac > 0.12 || (nFrames && headLow / nFrames > 0.25) ||
    (nFrames && shLow / nFrames > 0.25) || (nFrames && wristLow / nFrames > 0.60) || nUpper < 3;

  const box = {
    ok: ok, footY: footY, hipX: hipX, topY: topY, height: height,
    nFrames: nFrames, nLower: nLower, nUpper: nUpper,
    geoBad: geoBad, geoBadFrac: geoBadFrac,
    headLow: headLow, shLow: shLow, wristLow: wristLow, upperLow: !!upperLow
  };
  const clip = { key: key, W: w, H: h, box: box, list: list, ratioMed: ratioMed, ratioCap: ratioCap };
  CLIP_CACHE.set(frames, { key: key, clip: clip });
  return clip;
}

// 프레임의 시간 보정된 판정. clip.list에 없으면(다른 배열) 단건 기하 검사로 대체.
export function frameSanity(clip, frame) {
  if (!clip) return null;
  let idx = clip.list ? clip.list.indexOf(frame) : -1;
  if (idx >= 0) return clip.list[idx];
  const r = rawFrame(frame, clip.W, clip.H);
  if (r && r.torso && isFinite(r.ratio) && r.ratio > clip.ratioCap) { r.geo = true; r.torso = false; r.head = false; r.armL = false; r.armR = false; }
  return r;
}

// 내 영상 보조선이 그릴 수 있는 영역 판정(뼈 분류용) — anim.js가 쓴다
export function boneAllowed(bone, gs) {
  if (!gs) return true;
  const a = bone[0], b = bone[1];
  const inLower = j => j >= 23 && j <= 32;
  const isArmL = j => j === 11 ? false : (j === 13 || j === 15 || j >= 17 && j <= 21);
  const isArmR = j => (j === 14 || j === 16 || j >= 18 && j <= 22);
  // 양손(15,16)은 아래 BONES에 [15,17..] 등이 있으므로 손으로 분류
  if (inLower(a) && inLower(b)) return !!gs.lower;
  if (a === 11 && b === 12) return !!gs.torso;
  if ((a === 11 && b === 23) || (a === 12 && b === 24)) return !!gs.torso;
  if (a === 11 || b === 11 || isArmL(a) || isArmL(b)) return !!gs.torso && !!gs.armL;
  if (a === 12 || b === 12 || isArmR(a) || isArmR(b)) return !!gs.torso && !!gs.armR;
  return !!gs.lower;
}
export function jointAllowed(j, gs) {
  if (!gs) return true;
  if (j >= 23) return !!gs.lower;
  if (j === 11 || j === 12) return !!gs.torso;
  if (j === 7 || j === 8 || j === 0) return !!gs.torso && !!gs.head;
  if (j === 13 || j === 15 || (j >= 17 && j <= 21)) return !!gs.torso && !!gs.armL;
  if (j === 14 || j === 16 || (j >= 18 && j <= 22)) return !!gs.torso && !!gs.armR;
  return false;
}
