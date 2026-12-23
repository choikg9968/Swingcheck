// 임팩트(공을 맞히는 순간) 검출 — 다중 신호 가중합.
//
// 1.1까지는 손목 2D 속도 단일 피크 하나만 봤다. 그래서
//  - 한 클립에 스윙이 둘이면 큰 쪽 하나만 남고, 어느 것을 분석했는지 알 수 없었고,
//  - 서브처럼 손목이 가장 높은 지점이 타점인 동작에서는 '속도 피크'와 타점이 어긋났다.
// 여기서는 네 신호를 몸통길이·최댓값으로 정규화해 가중합하고, 그 점수의 지역 최고점을 모두 후보로 낸다.
//   ① 손목 2D 속도(몸통길이/초)   ② 팔꿈치 각속도(°/초)
//   ③ 팔 신전(어깨–손목 거리/몸통길이) ④ 손목 최고점 근접도(서브는 '최고점 직전'에 가중)
// 판정·점수 로직은 건드리지 않는다(검출 계층).
import { IDX } from "./geom.js";
import { STROKE_BASE } from "./standard.js";

export const HAND_IDX = {
  R: { sh: 12, el: 14, wr: 16 },
  L: { sh: 11, el: 13, wr: 15 }
};

// 종목별 가중치. 서브는 손목 최고점(④) 비중을 크게 두고, ①은 낮춘다.
export const WEIGHTS = {
  serve: { speed: 0.34, elbow: 0.16, ext: 0.16, high: 0.34 },
  smash: { speed: 0.34, elbow: 0.16, ext: 0.16, high: 0.34 },   // 3.4: 스매시 전용 스펙 분리(STROKE_BASE.sm='smash') 대비 — 서브와 같은 오버헤드 가중치
  forehand: { speed: 0.50, elbow: 0.24, ext: 0.16, high: 0.10 },
  backhand: { speed: 0.50, elbow: 0.24, ext: 0.16, high: 0.10 },
  volley: { speed: 0.46, elbow: 0.26, ext: 0.20, high: 0.08 }
};

// 후보 분리 기준: 스윙 두 개가 이보다 가까우면 한 스윙의 내부 피크로 본다.
export const MIN_SEP_S = 1.2;
// 2026-12-23: 10초+ 다중동작 자동 추출 — 피크 문턱 0.45→0.42, 후보 상한 4→8.
//  그리고 자동 분석 후보는 최고점수의 PEAK_KEEP(0.55) 이상만 남겨(최소 1개) 약한 잡음 피크를 걸러 낸다.
export const PEAK_FRAC = 0.42;
export const PEAK_KEEP = 0.55;
export const MAX_CANDIDATES = 8;

function p2d(lm, i, W, H) {
  const p = lm[i];
  if (!p) return null;
  return { x: p.x * W, y: p.y * H, v: p.visibility === undefined ? 1 : p.visibility };
}
function angle2(a, b, c) {
  const v1 = { x: a.x - b.x, y: a.y - b.y }, v2 = { x: c.x - b.x, y: c.y - b.y };
  const n = Math.hypot(v1.x, v1.y) * Math.hypot(v2.x, v2.y);
  if (n === 0) return NaN;
  return Math.acos(Math.max(-1, Math.min(1, (v1.x * v2.x + v1.y * v2.y) / n))) * 180 / Math.PI;
}
function mid2(a, b) { return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; }

// 프레임별 특징. rows[i] = null(자세 없음) 또는 {t, wx, wy, wv, tl, speed, elbow, elv, ext}
export function features(frames, hand, W, H) {
  const ix = HAND_IDX[hand] || HAND_IDX.R;
  const rows = new Array(frames.length).fill(null);
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    if (!f || !f.lm) continue;
    const wr = p2d(f.lm, ix.wr, W, H), el = p2d(f.lm, ix.el, W, H), sh = p2d(f.lm, ix.sh, W, H);
    const lsh = p2d(f.lm, IDX.lsh, W, H), rsh = p2d(f.lm, IDX.rsh, W, H);
    const lhip = p2d(f.lm, IDX.lhip, W, H), rhip = p2d(f.lm, IDX.rhip, W, H);
    if (!wr || !el || !sh || !lsh || !rsh || !lhip || !rhip) continue;
    const tl = Math.hypot(mid2(lsh, rsh).x - mid2(lhip, rhip).x, mid2(lsh, rsh).y - mid2(lhip, rhip).y);
    if (!(tl > 0)) continue;
    rows[i] = {
      t: f.t, wx: wr.x, wy: wr.y, wv: wr.v, tl: tl,
      elbow: angle2(sh, el, wr),
      ext: Math.hypot(sh.x - wr.x, sh.y - wr.y) / tl,
      speed: 0, elv: 0
    };
  }
  const ok = [];
  for (let i = 0; i < rows.length; i++) if (rows[i]) ok.push(i);
  // 손목 속도: 중심차분 + 3점 평균(1.1과 같은 정의)
  const sp = new Array(rows.length).fill(0);
  for (let k = 1; k < ok.length - 1; k++) {
    const a = rows[ok[k - 1]], b = rows[ok[k + 1]], c = rows[ok[k]];
    const dt = b.t - a.t;
    if (!(dt > 0)) continue;
    sp[ok[k]] = Math.hypot(b.wx - a.wx, b.wy - a.wy) / dt / c.tl;
  }
  for (let k = 0; k < ok.length; k++) {
    const i = ok[k];
    let s = 0, n = 0;
    for (const j of [i - 1, i, i + 1]) if (j >= 0 && j < rows.length && rows[j]) { s += sp[j]; n++; }
    rows[i].speed = n ? s / n : 0;
  }
  // 팔꿈치 각속도(°/초): 중심차분
  for (let k = 1; k < ok.length - 1; k++) {
    const a = rows[ok[k - 1]], b = rows[ok[k + 1]], c = rows[ok[k]];
    const dt = b.t - a.t;
    if (!(dt > 0) || !isFinite(a.elbow) || !isFinite(b.elbow)) continue;
    c.elv = Math.abs(b.elbow - a.elbow) / dt;
  }
  const fps = ok.length > 1 ? 1 / Math.max(1e-6, (rows[ok[ok.length - 1]].t - rows[ok[0]].t) / (ok.length - 1)) : 15;
  return { rows: rows, ok: ok, fps: fps };
}

function maxOf(rows, ok, fn) {
  let m = 0;
  for (const i of ok) { const v = fn(rows[i]); if (isFinite(v) && v > m) m = v; }
  return m;
}
function minOf(rows, ok, fn) {
  let m = Infinity;
  for (const i of ok) { const v = fn(rows[i]); if (isFinite(v) && v < m) m = v; }
  return isFinite(m) ? m : 0;
}

// 정규화된 신호와 가중합 점수. 반환 {score:{i:s}, parts:{i:{speed,elbow,ext,high}}, max}
export function scoreSeries(feat, stroke) {
  const rows = feat.rows, ok = feat.ok;
  const w = WEIGHTS[stroke] || WEIGHTS[STROKE_BASE[stroke]] || WEIGHTS.forehand;
  const spMax = Math.max(1e-6, maxOf(rows, ok, r => r.speed));
  const elvMax = Math.max(1e-6, maxOf(rows, ok, r => r.elv));
  const extMax = maxOf(rows, ok, r => r.ext), extMin = minOf(rows, ok, r => r.ext);
  const extSpan = Math.max(1e-6, extMax - extMin);
  const yMin = minOf(rows, ok, r => r.wy);          // 가장 높은(작은 y) 손목
  const yMax = maxOf(rows, ok, r => r.wy);          // 가장 낮은(큰 y) 손목
  const ySpan = Math.max(1e-6, yMax - yMin);
  const parts = {}, score = {};
  for (let k = 0; k < ok.length; k++) {
    const i = ok[k], r = rows[i];
    const prev = k > 0 ? rows[ok[k - 1]] : null;
    const rel = (r.wy - yMin) / ySpan;             // 0 = 손목이 가장 높은 프레임
    const rising = prev && r.wy < prev.wy;          // 위로 올라가는 중(서브 '최고점 직전')
    const high = (1 - Math.min(1, Math.max(0, rel))) * (rising ? 1 : 0.72);
    parts[i] = {
      speed: r.speed / spMax,
      elbow: r.elv / elvMax,
      ext: Math.max(0, Math.min(1, (r.ext - extMin) / extSpan)),
      high: high
    };
    score[i] = w.speed * parts[i].speed + w.elbow * parts[i].elbow + w.ext * parts[i].ext + w.high * parts[i].high;
  }
  // 3점 평균으로 점수 곡선을 다듬는다(피크 하나가 두 칸으로 갈라지는 것 방지)
  const sm = {};
  for (let k = 0; k < ok.length; k++) {
    const i = ok[k];
    let s = score[i], n = 1;
    for (const j of [ok[k - 1], ok[k + 1]]) if (j !== undefined) { s += 0.5 * score[j]; n += 0.5; }
    sm[i] = s / n;
  }
  let max = 0;
  for (const i of ok) if (sm[i] > max) max = sm[i];
  return { score: sm, raw: score, parts: parts, max: max, weights: w };
}

// ── 2026-12-23: 서브 자동 임팩트 '정점' 보정 ────────────────────────────────
// 서브는 손목 속도의 '가속 스파이크'(레그 드라이브·라켓 드랍 채찍 시작)가
// 타점(팔을 위로 끝까지 뻗어 공을 맞히는 순간)보다 0.1~0.2초 먼저 온다.
// 점수 피크만 쓰면 내 영상은 라켓이 아직 등 뒤에 있을 때 임팩트로 찍히고
// 표준 3D는 이미 CONTACT에 서서 자세가 어긋난다(사용자 실기기 캡처 2026-12-23).
// 후보 스윙 구간 안에서 '치는 손(dominant wrist)'이 가장 높이 올라간 정점(y 최소)을 찾고,
// 그 정점에서 어깨–손목 신전(ext)·팔꿈치 폄(elbow)이 큰 쪽으로 동점을 가른다.
// 지상격·발리는 건드리지 않는다 — analyzePhases가 stroke==='serve'일 때만 부른다.
export function refineServeImpact(feat, impIdx, seg, opts) {
  const o = opts || {};
  const rows = feat && feat.rows ? feat.rows : null;
  const ok = feat && feat.ok ? feat.ok : null;
  if (!rows || !ok || !ok.length || !rows[impIdx]) return impIdx;
  const r0 = rows[impIdx];
  const t0 = r0.t;
  const segLo = seg && isFinite(seg.lo) ? Math.max(0, seg.lo) : 0;
  const segHi = seg && isFinite(seg.hi) ? Math.min(rows.length - 1, seg.hi) : rows.length - 1;
  // 후보(점수 피크) 기준 −0.15초 ~ +0.55초. 속도 스파이크가 먼저 찍혀도 그 뒤에 올라온
  // 정점을 포함하고, 구간 경계 밖(다른 스윙)으로는 넘지 않는다.
  const BACK = o.back === undefined ? 0.15 : o.back;
  const FWD = o.fwd === undefined ? 0.55 : o.fwd;
  const minVis = o.minVis === undefined ? 0.4 : o.minVis;
  const win = [];
  for (const i of ok) {
    if (i < segLo || i > segHi) continue;
    const r = rows[i];
    if (!r || !(r.wv >= minVis)) continue;
    if (r.t < t0 - BACK - 1e-9 || r.t > t0 + FWD + 1e-9) continue;
    win.push(i);
  }
  if (win.length < 3) return impIdx;
  // 1) 정점: 치는 손목 y 최소(화면 위쪽 = 가장 높은 지점). 3점 중앙값으로 단일 프레임 튐을 누른다.
  //    2026-12-23 (2차 수정): 창 전체(y 최소)가 아니라 **점수 피크(impIdx)에서 이어진 상승 구간 안에서만** 찾는다.
  //    창 전체를 보면, 타구 뒤 팔로우스루에서 자세 추적이 라켓 잔상·팔을 손목으로 잘못 잡은
  //    '가짜 고점'으로 0.2초 넘게 건너뛴다(실영상: 진짜 타점 3.83초 → 4.07초로 밀려 임팩트 지표가 전부 어긋남).
  //    손목이 위로 올라가는 흐름이 끊기는 순간(중간에 아래로 꺾이는 프레임)에서 멈춘다.
  const tol = 0.03 * Math.max(1, r0.tl || 1);
  let wPos = -1;
  for (let k = 0; k < win.length; k++) if (win[k] === impIdx) { wPos = k; break; }
  let loW = wPos, hiW = wPos;
  if (wPos >= 0) {
    while (hiW + 1 < win.length && rows[win[hiW + 1]].wy <= rows[win[hiW]].wy + tol) hiW++;
    while (loW - 1 >= 0 && rows[win[loW - 1]].wy <= rows[win[loW]].wy + tol) loW--;
  }
  let apexI = -1, apexY = Infinity;
  for (let k = (wPos >= 0 ? loW : 0); k <= (wPos >= 0 ? hiW : win.length - 1); k++) {
    const i = win[k];
    const vals = [rows[i].wy];
    const a = rows[i - 1], b = rows[i + 1];
    if (a && a.wv >= 0.25) vals.push(a.wy);
    if (b && b.wv >= 0.25) vals.push(b.wy);
    vals.sort((x, y) => x - y);
    const med = vals[vals.length >> 1];
    if (med < apexY) { apexY = med; apexI = i; }
  }
  if (apexI < 0) return impIdx;
  const apexRow = rows[apexI];
  // 2) 명확한 상승 정점인지: 후보 이전에 있던 낮은 손목보다 몸통길이의 12% 이상 높아야 한다.
  let baseY = r0.wy;
  for (const i of win) if (rows[i].t <= t0 && rows[i].wy > baseY) baseY = rows[i].wy;
  const tlPx = Math.max(1, apexRow.tl || r0.tl || 1);
  const rise = baseY - apexRow.wy;                // 양수 = 정점이 더 높음
  if (!(rise >= (o.minRise === undefined ? 0.12 : o.minRise) * tlPx)) return impIdx;
  // 3) 정점이 평평하면(체고 차 ≤ 8% 몸통길이 · ±0.12초) 팔 신전(ext)·팔꿈치 폄(elbow)으로 동점을 가른다.
  const span = win.filter(i => rows[i].wy <= apexRow.wy + 0.08 * tlPx && Math.abs(rows[i].t - apexRow.t) <= 0.12);
  const pool = span.length ? span : [apexI];
  let extMax = -Infinity, extMin = Infinity, elMax = -Infinity, elMin = Infinity;
  for (const i of pool) {
    const r = rows[i];
    if (isFinite(r.ext)) { extMax = Math.max(extMax, r.ext); extMin = Math.min(extMin, r.ext); }
    if (isFinite(r.elbow)) { elMax = Math.max(elMax, r.elbow); elMin = Math.min(elMin, r.elbow); }
  }
  const extSpan = Math.max(1e-6, extMax - extMin), elSpan = Math.max(1e-6, elMax - elMin);
  let best = apexI, bs = -Infinity;
  for (const i of pool) {
    const r = rows[i];
    const hn = 1 - Math.min(1, Math.max(0, (r.wy - apexRow.wy) / Math.max(1e-6, 0.08 * tlPx)));
    const en = isFinite(r.ext) ? (r.ext - extMin) / extSpan : 0;
    const ln = isFinite(r.elbow) ? (r.elbow - elMin) / elSpan : 0;
    const s = 0.60 * hn + 0.25 * en + 0.15 * ln;
    if (s > bs + 1e-9) { bs = s; best = i; }
  }
  return best;
}

// 스윙 후보 목록. 시간 오름차순. 각 후보 {idx, t, score, parts}
export function findSwingCandidates(frames, hand, W, H, stroke, opts) {
  const o = opts || {};
  const feat = features(frames, hand, W, H);
  if (!feat.ok.length) return { list: [], fps: feat.fps, max: 0, feat: feat };
  const sig = scoreSeries(feat, stroke);
  const rows = feat.rows, ok = feat.ok, idxOfK = ok;
  const peaks = [];
  for (let k = 0; k < idxOfK.length; k++) {
    const i = idxOfK[k];
    if (rows[i].wv < 0.5) continue;
    if (sig.score[i] < PEAK_FRAC * sig.max) continue;
    if (sig.parts[i].speed < 0.2 && sig.parts[i].high < 0.5) continue;
    const lo = k > 0 ? sig.score[idxOfK[k - 1]] : -1;
    const hi = k + 1 < idxOfK.length ? sig.score[idxOfK[k + 1]] : -1;
    if (sig.score[i] < lo || sig.score[i] < hi) continue;
    peaks.push(i);
  }
  // 점수 높은 것부터, 시간상 너무 가까운 것은 한 스윙으로 합친다.
  peaks.sort((a, b) => sig.score[b] - sig.score[a]);
  const keep = [];
  const sep = o.minSep || MIN_SEP_S;
  for (const i of peaks) {
    if (keep.some(j => Math.abs(rows[j].t - rows[i].t) < sep)) continue;
    keep.push(i);
    if (keep.length >= (o.max || MAX_CANDIDATES)) break;
  }
  keep.sort((a, b) => rows[a].t - rows[b].t);
  // 약한 잡음 피크 정리: 최고점 후보의 PEAK_KEEP 이상만 유지(최소 1개 — 최고점은 항상 남긴다)
  let topScore = 0, topIdx = -1;
  for (const i of keep) { if (sig.score[i] > topScore) { topScore = sig.score[i]; topIdx = i; } }
  const filtered = keep.filter(i => i === topIdx || sig.score[i] >= PEAK_KEEP * topScore);
  return {
    list: filtered.map(i => ({ idx: i, t: rows[i].t, score: sig.score[i], parts: sig.parts[i] })),
    fps: feat.fps, max: sig.max, feat: feat, signals: sig
  };
}
