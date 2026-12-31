// 3.15: 마이 탭 — 최근 기록 점수 추세 그래프 · 약점 구간 드릴 처방
//  · 외부 차트 라이브러리·CDN 없이 SVG 를 직접 만든다(가볍고 오프라인 동작, 외부 요청 0).
//  · 데이터: store.js listRecords() 의 swing3d.rec.* — 3.15 기록(v>=3)은 metrics·phases·weak 스냅샷을 함께 저장한다.
//    예전 기록(v<3)은 종합 점수(score)만 있어도 추세선에 포함하고, 지표 그래프는 값이 있는 기록만 잇는다.
//  · 약점 구간 드릴 처방: 가장 낮은 품질(q) 지표 → 단계 라벨·한 줄 해석·기존 lessonFor() 드릴 →
//    3D 프리셋 바로가기(동작·시점·배속 연결: data-drill-3d, v30.js 가 3D 뷰어를 연다) + REF_YT 참고 영상 링크.
import { listRecords } from "./store.js";
import { STANDARD, specOf, bandOf, METRIC_INFO } from "./standard.js";
import { phaseOfMetric, sayFor } from "./metricphase.js";
import { lessonFor, fmtVal, fmtRange } from "./core.js";
import { phaseLabel } from "./phases.js";
import { REF_YT } from "./refs.js";

const MAX_POINTS = 10;
const PALETTE = ["#1f6f4a", "#2563eb", "#d97706", "#dc2626", "#7c3aed", "#0891b2"];

const esc = (s) => String(s == null ? "" : s)
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function fmtMD(ts) {
  const d = new Date(ts || Date.now());
  return (d.getMonth() + 1) + "." + (d.getDate() < 10 ? "0" : "") + d.getDate();
}
function shortPhase(k, stroke) {
  return String(phaseLabel(k, stroke) || "").replace(/\(.*?\)/g, "").trim();
}
function unitTxt(unit) { return unit === "°" ? "°" : " 몸통길이"; }
function statusText(st) {
  return st === "ok" ? "기준 안" : st === "edge" ? "경계" : st === "low" ? "낮음" : st === "high" ? "높음" : st === "ref" ? "참고" : "측정 불가";
}
function statusCls(st) {
  return st === "ok" ? "ok" : st === "edge" ? "edge" : (st === "low" || st === "high") ? "bad" : "na";
}

// ── 데이터 모델 ──────────────────────────────────────────────────────────────
export function trendModel(records, sel) {
  const s = sel || {};
  const recs = (records || []).filter((r) => r && typeof r === "object" && r.ts);
  const counts = {};
  for (const r of recs) { const k = r.stroke || "fh"; counts[k] = (counts[k] || 0) + 1; }
  const strokes = Object.keys(counts).sort((a, b) => counts[b] - counts[a]);
  if (!recs.length) return { empty: true, counts: counts, strokes: [] };
  const stroke = (s.stroke && counts[s.stroke]) ? s.stroke : (recs[0].stroke || "fh");
  const sameAsc = recs.filter((r) => (r.stroke || "fh") === stroke).slice(0, MAX_POINTS).reverse();
  const n = sameAsc.length;
  const xLabels = sameAsc.map((r) => fmtMD(r.ts));
  const latest = sameAsc[n - 1];

  // 점수 시리즈: 종합 + 지표가 있는 단계별 점수(0~100)
  const phaseKeys = [];
  for (let k = 0; k < 7; k++) {
    if (sameAsc.some((r) => Array.isArray(r.phases) && r.phases[k] !== null && r.phases[k] !== undefined)) phaseKeys.push(k);
  }
  const scoreSeries = [{
    key: "score", label: "종합", full: "종합 점수",
    values: sameAsc.map((r) => (typeof r.score === "number" && isFinite(r.score)) ? r.score : null)
  }];
  for (const k of phaseKeys) {
    scoreSeries.push({
      key: "p" + k, label: shortPhase(k, stroke), full: (k + 1) + "단계 " + phaseLabel(k, stroke) + " 점수",
      values: sameAsc.map((r) => (Array.isArray(r.phases) && r.phases[k] !== null && r.phases[k] !== undefined) ? r.phases[k] : null)
    });
  }
  const scoreKey = scoreSeries.some((x) => x.key === s.scoreKey) ? s.scoreKey : "score";

  // 지표 시리즈: 실제 기록되는 지표(어깨 회전·어깨 거상·임팩트 각도 …) — 표준 스펙 순서
  const specs = (STANDARD[stroke] && STANDARD[stroke].specs) || [];
  const metricKeys = [];
  for (const sp of specs) {
    if (sameAsc.some((r) => r.metrics && r.metrics[sp.k] && typeof r.metrics[sp.k].v === "number" && isFinite(r.metrics[sp.k].v))) metricKeys.push(sp.k);
  }
  const weak = weakRowOf(latest);
  let metricKey = (s.metricKey && metricKeys.indexOf(s.metricKey) >= 0) ? s.metricKey
    : (weak && metricKeys.indexOf(weak.k) >= 0 ? weak.k : (metricKeys[0] || null));

  return {
    empty: false, counts: counts, strokes: strokes, stroke: stroke,
    strokeLabel: (STANDARD[stroke] && STANDARD[stroke].label) || stroke,
    n: n, recs: sameAsc, xLabels: xLabels, latest: latest,
    scoreSeries: scoreSeries, scoreKey: scoreKey,
    metricKeys: metricKeys, metricKey: metricKey,
    weak: weak, plan: weak ? drillPlan(stroke, weak) : null,
    drills: weak ? lessonFor(weak, stroke) : null
  };
}

// 기록 하나에서 가장 약한 지표(품질 q 최소)를 복원한다. v3 기록은 weak 스냅샷이 있고,
// 없으면 metrics(값·q·상태)와 STANDARD 스펙으로 같은 행을 만든다.
export function weakRowOf(rec) {
  if (!rec) return null;
  if (rec.weak && rec.weak.k) return Object.assign({}, rec.weak, { phase: typeof rec.weak.phase === "number" ? rec.weak.phase : phaseOfMetric(rec.weak.k) });
  const m = rec.metrics;
  if (!m || typeof m !== "object") return null;
  let best = null;
  for (const k of Object.keys(m)) {
    const x = m[k];
    if (x && typeof x.q === "number" && isFinite(x.q) && (best === null || x.q < best.q)) best = { k: k, q: x.q, v: x.v, st: x.st };
  }
  if (!best) return null;
  const sp = specOf(rec.stroke, best.k);
  if (!sp) return null;
  const band = bandOf(sp);
  const info = METRIC_INFO[best.k] || { label: best.k, unit: "", dec: 1 };
  const st = best.st || "na";
  return {
    k: best.k, label: info.label, short: info.short || info.label, unit: info.unit, dec: info.dec,
    value: best.v, lo: band.lo, hi: band.hi, mid: (band.lo + band.hi) / 2, half: (band.hi - band.lo) / 2,
    status: st, flag: st === "low" || st === "high", dir: st === "high" ? 1 : 0, severity: 0, q: best.q,
    phase: phaseOfMetric(best.k)
  };
}

// 약점 지표 → 3D 프리셋 계획(동작 · 시점 · 단계 · 배속). v30.js 가 이 값을 3D 뷰어에 적용한다.
export function drillPlan(stroke, weak) {
  const phase = (weak && typeof weak.phase === "number") ? weak.phase : 4;
  const k = weak ? weak.k : "";
  let preset = "side", presetLabel = "측면 0°";
  if (k === "shoulderTurn" || k === "sepLoad" || k === "shoulderElev") { preset = "front"; presetLabel = "정면 90°"; }
  else if (k === "smKneeLoad" || k === "smTrunkLoad") { preset = "diag"; presetLabel = "대각 45°"; }
  let stageKey = "contact";
  if (phase === 1) stageKey = "takeback";
  else if (phase === 2) stageKey = (stroke === "serve" || stroke === "sm") ? "trophy" : "drop";
  else if (phase === 3) stageKey = "drop";
  else if (phase >= 5) stageKey = "finish";
  const stageKo = { takeback: "테이크백", trophy: (stroke === "serve" ? "트로피" : "턴"), drop: "라켓 드롭", contact: "임팩트", finish: "마무리" }[stageKey];
  let speed = "0.25", slowmo = false, speedLabel = "0.25×";
  if (phase === 4) { speed = "0.15"; slowmo = true; speedLabel = "0.08× 슬로모"; }
  else if (phase >= 5) { speed = "0.5"; speedLabel = "0.5×"; }
  const strokeLabel = (STANDARD[stroke] && STANDARD[stroke].label) || stroke;
  const phrase = (phase + 1) + "단계 " + phaseLabel(phase, stroke);
  const query = "?inapp=1&v=3.15.2&stroke=" + encodeURIComponent(stroke) + "&preset=" + preset + "&stage=" + stageKey +
    "&speed=" + speed + (slowmo ? "&slowmo=1" : "") + "&play=1";
  return {
    stroke: stroke, strokeLabel: strokeLabel, preset: preset, presetLabel: presetLabel,
    stageKey: stageKey, stageKo: stageKo, speed: speed, slowmo: slowmo, speedLabel: speedLabel,
    phase: phase, phaseLabel: phrase,
    label: strokeLabel + " · " + stageKo + " · " + presetLabel + " · " + speedLabel,
    query: query
  };
}

// ── SVG 차트(외부 라이브러리 없음) ──────────────────────────────────────────
function axisNum(v, dec) {
  const d = dec === undefined ? 0 : dec;
  const s = Number(v).toFixed(d);
  return s.replace(/\.0+$/, "").replace(/(\.\d*?)0+$/, "$1");
}
function ticksFor(lo, hi, count) {
  const c = count || 3, out = [];
  for (let i = 0; i <= c; i++) out.push(lo + (hi - lo) * i / c);
  return out;
}
// 점수 축은 깔끔한 눈금(10·20·25·50 간격)으로
function niceTicks(lo, hi, maxN) {
  const span = hi - lo;
  if (!(span > 0)) return [lo];
  const raw = span / (maxN || 4);
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const n = raw / mag;
  const step = (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * mag;
  const out = [];
  const start = Math.ceil(lo / step - 1e-9) * step;
  for (let v = start; v <= hi + 1e-9; v += step) out.push(Math.round(v * 1e6) / 1e6);
  return out.length >= 2 ? out : [lo, hi];
}
function chartSvg(o) {
  const W = o.W || 334, H = o.H || 172;
  const padL = 36, padR = 12, padT = 16, padB = 24;
  const iw = W - padL - padR, ih = H - padT - padB;
  const n = o.n, yMin = o.yMin, yMax = o.yMax;
  const X = (i) => n <= 1 ? padL + iw / 2 : padL + iw * (i / (n - 1));
  const Y = (v) => padT + ih * (1 - (v - yMin) / Math.max(1e-9, yMax - yMin));
  let s = '<svg class="trend-svg" viewBox="0 0 ' + W + " " + H + '" width="' + W + '" height="' + H + '" role="img" aria-label="' + esc(o.aria || "추이 그래프") + '">';
  for (const t of o.yTicks) {
    const y = Y(t);
    s += '<line x1="' + padL + '" y1="' + y.toFixed(1) + '" x2="' + (W - padR) + '" y2="' + y.toFixed(1) + '" class="tr-grid"/>';
    s += '<text x="' + (padL - 5) + '" y="' + (y + 3.5).toFixed(1) + '" text-anchor="end" class="tr-ytick">' + esc(axisNum(t, o.yDec)) + "</text>";
  }
  if (o.band && isFinite(o.band.lo) && isFinite(o.band.hi)) {
    const hi = Math.min(yMax, o.band.hi), lo = Math.max(yMin, o.band.lo);
    if (hi > lo) {
      const y1 = Y(hi), y2 = Y(lo);
      s += '<rect x="' + padL + '" y="' + y1.toFixed(1) + '" width="' + iw + '" height="' + Math.max(1, y2 - y1).toFixed(1) + '" class="tr-band"/>';
      if (o.bandLabel) s += '<text x="' + (W - padR - 3) + '" y="' + (y1 + 10).toFixed(1) + '" text-anchor="end" class="tr-band-lbl">' + esc(o.bandLabel) + "</text>";
    }
  }
  const step = n > 7 ? 2 : 1;
  for (let i = 0; i < n; i++) {
    if (i % step !== 0 && i !== n - 1) continue;
    s += '<text x="' + X(i).toFixed(1) + '" y="' + (H - 8) + '" text-anchor="middle" class="tr-xtick">' + esc(o.xLabels[i]) + "</text>";
  }
  for (const se of o.series) {
    let d = "", pen = false;
    se.points.forEach((pt, i) => {
      if (pt === null || pt === undefined || !isFinite(pt.v)) { pen = false; return; }
      d += (pen ? " L" : " M") + X(i).toFixed(1) + " " + Y(pt.v).toFixed(1);
      pen = true;
    });
    if (d) s += '<path d="' + d.trim() + '" class="tr-line" stroke="' + se.color + '"' + (se.dash ? ' stroke-dasharray="4 3"' : "") + "/>";
    se.points.forEach((pt, i) => {
      if (pt === null || pt === undefined || !isFinite(pt.v)) return;
      const x = X(i).toFixed(1), y = Y(pt.v).toFixed(1);
      s += '<circle cx="' + x + '" cy="' + y + '" r="' + (se.r || 3.8) + '" class="tr-dot" fill="' + (pt.fill || se.color) + '"/>';
      if (se.labels) {
        // 첫·마지막 점의 값 라벨은 축 넘침을 피해 안쪽으로 정렬한다.
        const edge = n > 1 && i === 0 ? "start" : (n > 1 && i === n - 1 ? "end" : "middle");
        const lx = n > 1 && i === 0 ? X(i) + 4 : (n > 1 && i === n - 1 ? X(i) - 2 : X(i));
        s += '<text x="' + lx.toFixed(1) + '" y="' + (Y(pt.v) - 8).toFixed(1) + '" text-anchor="' + edge + '" class="tr-val">' + esc(pt.label) + "</text>";
      }
    });
  }
  s += "</svg>";
  return s;
}

// ── 렌더 ─────────────────────────────────────────────────────────────────────
const sel = { stroke: null, scoreKey: "score", metricKey: null };
let renderedW = 0;

function chartW() {
  const host = document.getElementById("myTrend");
  const w = host ? host.clientWidth : 0;
  return Math.max(280, Math.min(520, Math.round(w || 334)));
}

function scoreChartHtml(m) {
  const series = m.scoreSeries.find((x) => x.key === m.scoreKey) || m.scoreSeries[0];
  const vals = series.values.filter((v) => typeof v === "number" && isFinite(v));
  if (!vals.length) return '<p class="trend-note">이 단계는 아직 기록이 없어요.</p>';
  let mn = Math.min.apply(null, vals), mx = Math.max.apply(null, vals);
  if (mx - mn < 12) { const mid = (mx + mn) / 2; mn = mid - 6; mx = mid + 6; }
  const yMin = Math.max(0, Math.floor((mn - 6) / 10) * 10), yMax = Math.min(100, Math.ceil((mx + 6) / 10) * 10);
  const top = Math.max(yMax, yMin + 10);
  const pts = series.values.map((v) => (typeof v === "number" && isFinite(v)) ? { v: v, label: String(Math.round(v)) } : null);
  return chartSvg({
    W: chartW(), n: m.n, xLabels: m.xLabels, yMin: yMin, yMax: top,
    yTicks: niceTicks(yMin, top, 4), yDec: 0,
    series: [{ color: PALETTE[0], points: pts, labels: true, r: m.n === 1 ? 6.2 : 3.8 }],
    aria: series.full + " 최근 " + m.n + "회 추이"
  });
}

function metricChartHtml(m) {
  const k = m.metricKey;
  if (!k) return '';
  const info = METRIC_INFO[k] || { label: k, unit: "", dec: 1 };
  const sp = specOf(m.stroke, k);
  const band = sp ? bandOf(sp) : null;
  const pts = m.recs.map((r) => {
    const x = r.metrics && r.metrics[k];
    if (!x || typeof x.v !== "number" || !isFinite(x.v)) return null;
    const st = x.st || "ok";
    return { v: x.v, st: st, fill: st === "ok" ? "#1f6f4a" : st === "edge" ? "#d97706" : (st === "low" || st === "high") ? "#dc2626" : "#6b7280" };
  });
  const vals = [];
  for (const p of pts) if (p) vals.push(p.v);
  if (band) { vals.push(band.lo, band.hi); }
  if (!vals.length) return '<p class="trend-note">이 지표는 아직 값이 없어요.</p>';
  let mn = Math.min.apply(null, vals), mx = Math.max.apply(null, vals);
  const span = Math.max(1e-6, mx - mn);
  const pad = Math.max(span * 0.14, info.unit === "°" ? 2 : 0.02);
  const yMin = mn - pad, yMax = mx + pad;
  let best = null;
  const lowSt = (p) => p && (p.st === "low" || p.st === "high");
  pts.forEach((p, i) => { if (lowSt(p) && (best === null || p.v < best.v)) best = { i: i, v: p.v }; });
  const last = m.n - 1;
  const shown = pts.map((p, i) => p && (lowSt(p) || i === last) ? Object.assign({ label: fmtVal(p.v, info.dec) }, p) : p);
  return chartSvg({
    W: chartW(), n: m.n, xLabels: m.xLabels, yMin: yMin, yMax: yMax,
    yTicks: ticksFor(yMin, yMax, 3), yDec: info.unit === "°" ? 0 : info.dec,
    band: band, bandLabel: band ? ("기준 " + fmtVal(band.lo, info.dec) + "~" + fmtVal(band.hi, info.dec) + unitTxt(info.unit)) : "",
    series: [{ color: PALETTE[1], points: shown, labels: true, r: 3.6 }],
    aria: info.label + " 추이 · 기준 범위 밴드"
  });
}

function drillHtml(m) {
  if (!m.weak) {
    return '<div class="trend-drill" id="trendDrill"><div class="trend-drill-kicker">🎯 약점 드릴 처방</div>' +
      '<p class="trend-note">이 기록에는 지표 스냅샷이 없어요(3.15 이전 형식). 새로 분석하면 어깨·임팩트 각도 기준으로 약점 드릴이 나와요.</p></div>';
  }
  const w = m.weak, plan = m.plan;
  const out = !!(w.flag || w.status === "low" || w.status === "high");
  const drills = out && m.drills && m.drills.drills ? m.drills.drills : [{
    name: "일관성 반복 3세트 × 10회",
    how: "같은 리듬으로 10회 스윙하고 3회를 촬영해 다시 분석해 보세요.",
    target: "모든 지표 기준 범위 유지",
    check: "다음 분석 점수가 비슷하거나 높은지 확인."
  }];
  const ref = REF_YT[m.stroke];
  const phaseTxt = (w.phase + 1) + "단계 " + phaseLabel(w.phase, m.stroke);
  const valTxt = fmtVal(w.value, w.dec) + unitTxt(w.unit);
  const rangeTxt = fmtRange(w);
  let h = '<div class="trend-drill" id="trendDrill">';
  h += '<div class="trend-drill-head"><span class="trend-drill-kicker">🎯 약점 드릴 처방</span>' +
    '<span class="trend-drill-phase">' + esc(phaseTxt) + " · " + esc(w.label) + "</span></div>";
  h += '<div class="trend-drill-val">' + (out ? "나 " : "가장 경계에 가까운 지표 · 나 ") + "<b>" + esc(valTxt) + "</b> · 기준 " + esc(rangeTxt) +
    ' <span class="tag ' + statusCls(w.status) + '">' + esc(statusText(w.status)) + "</span>" +
    (m.n > 1 ? ' <span class="trend-drill-of">최근 ' + m.n + "회 중 최저</span>" : "") + "</div>";
  const say = out ? sayFor(w) : "기준 범위에서 크게 벗어난 지표가 없어요. 아래 지표가 경계에 가장 가까워요 — 3D 프리셋과 참고 영상으로 감각을 확인해 보세요.";
  if (say) h += '<p class="trend-drill-say">' + esc(say) + "</p>";
  if (drills.length) {
    h += '<ol class="trend-drills">' + drills.map((d) =>
      '<li><div class="drill-name">' + esc(d.name) + '</div><div class="drill-how">' + esc(d.how) + "</div>" +
      '<div class="drill-meta"><span class="drill-target">목표 · ' + esc(d.target) + '</span><span class="drill-check">확인 · ' + esc(d.check) + "</span></div></li>"
    ).join("") + "</ol>";
  }
  h += '<div class="trend-drill-actions">' +
    '<button type="button" class="primary trend-3d-btn" data-drill-3d data-stroke="' + esc(plan.stroke) + '" data-preset="' + esc(plan.preset) +
    '" data-stage="' + esc(plan.stageKey) + '" data-speed="' + esc(plan.speed) + '" data-slowmo="' + (plan.slowmo ? "1" : "0") +
    '" data-query="' + esc(plan.query) + '" aria-label="' + esc(plan.label + " 3D 프리셋으로 보기") + '">▶ 3D 프리셋 — ' + esc(plan.label) + "</button>";
  if (ref) {
    h += '<a class="ghost trend-yt-btn" data-drill-yt href="' + esc(ref.url) + '" target="_blank" rel="noopener noreferrer" title="' + esc(ref.title) + '">📺 참고 영상 보기 · ' + esc(m.strokeLabel) + "</a>";
  }
  h += "</div>";
  h += '<p class="trend-drill-note">3D 프리셋은 표준 3D 9종 뷰어를 이 동작·시점·배속으로 바로 엽니다 · 참고 영상은 새 탭에서 열려요.</p>';
  h += "</div>";
  return h;
}

function phaseBarsHtml(m) {
  const r = m.latest;
  if (!r || !Array.isArray(r.phases)) return "";
  const items = [];
  for (let k = 0; k < 7; k++) {
    const v = r.phases[k];
    if (v === null || v === undefined || !isFinite(v)) continue;
    items.push({ k: k, v: v });
  }
  if (items.length < 2) return "";
  const weakK = m.weak ? m.weak.phase : -1;
  return '<div class="trend-phases" aria-label="최신 기록 단계별 점수">' + items.map((it) =>
    '<div class="trend-phase' + (it.k === weakK ? " weak" : "") + '"><span class="tp-name">' + esc((it.k + 1) + " " + shortPhase(it.k, m.stroke)) + "</span>" +
    '<span class="tp-bar"><i style="width:' + Math.max(0, Math.min(100, it.v)) + '%"></i></span><b class="tp-val">' + esc(it.v) + "</b></div>"
  ).join("") + "</div>";
}

export function trendHtml(m) {
  // 3.15.1: 기록 0건 — "없다"로 끝내지 않고, 분석 1회만 저장하면 그래프가 열린다는 것과 그 순서를 보여 준다.
  if (m.empty) {
    return '<div class="trend-empty" id="trendEmpty">' +
      '<div class="trend-empty-ico" aria-hidden="true">📈</div>' +
      "<b>아직 기록이 없어요 — 분석 1회만 저장하면 추세 그래프가 열려요</b>" +
      "<p>스윙 분석이 끝나면 결과가 이 기기에 자동 저장되고, 점수 추이 그래프·단계별 점수·약점 드릴 처방이 여기에 바로 쌓여요.</p>" +
      '<ol class="trend-howto" aria-label="추세 그래프가 열리기까지">' +
      '<li><i>1</i><span><b>분석 › 스윙</b>에서 영상 고르기</span></li>' +
      '<li><i>2</i><span>결과가 나오면 <b>기록 자동 저장</b></span></li>' +
      '<li><i>3</i><span>이 카드에 <b>점수 추세·약점 드릴</b> 표시</span></li>' +
      "</ol>" +
      '<div class="trend-empty-actions">' +
      '<button type="button" class="primary" data-trend-go="analyze">내 영상 분석하기</button>' +
      '<button type="button" class="ghost" data-trend-sample>샘플 3D 먼저 보기 ▶</button>' +
      "</div></div>";
  }
  const mSel = m;
  let h = "";
  if (mSel.strokes.length > 1) {
    h += '<div class="trend-chips trend-strokes" role="group" aria-label="동작 선택">' + mSel.strokes.map((st) => {
      const lb = (STANDARD[st] && STANDARD[st].label) || st;
      const on = st === mSel.stroke;
      return '<button type="button" class="trend-chip' + (on ? " on" : "") + '" data-trend-stroke="' + esc(st) + '" aria-pressed="' + (on ? "true" : "false") + '">' + esc(lb) + " " + (mSel.counts[st] || 0) + "회</button>";
    }).join("") + "</div>";
  }
  h += '<div class="trend-block" id="trendScoreBlock">';
  h += '<div class="trend-head"><b>점수 추이</b><span class="trend-sub">최근 ' + mSel.n + "회 · " + esc(mSel.strokeLabel) + "</span></div>";
  h += '<div class="trend-chips" role="group" aria-label="점수 추이 선택">' + mSel.scoreSeries.map((s) => {
    const on = s.key === mSel.scoreKey;
    return '<button type="button" class="trend-chip' + (on ? " on" : "") + '" data-trend-series="' + esc(s.key) + '" aria-pressed="' + (on ? "true" : "false") + '" title="' + esc(s.full) + '">' + esc(s.label) + "</button>";
  }).join("") + "</div>";
  h += '<div class="trend-chart" id="trendScoreChart">' + scoreChartHtml(mSel) + "</div>";
  if (mSel.n === 1) {
    // 3.15.1: 1건 — 점 1개짜리 그래프라도 "첫 기록"임을 분명히 하고 다음 한 번을 안내한다
    h += '<div class="trend-one" id="trendOneNote"><b>첫 기록이에요</b> — 점이 1개라 아직 선이 없어요. 분석을 한 번 더 저장하면 추세선이 이어지고 점수 변화가 보여요.' +
      '<button type="button" class="ghost trend-one-go" data-trend-go="analyze">한 번 더 분석하기</button></div>';
  }
  h += phaseBarsHtml(mSel);
  h += "</div>";

  // 지표 추이(실제 기록되는 어깨·임팩트 각도 등)
  if (mSel.metricKeys.length) {
    h += '<div class="trend-block" id="trendMetricBlock">';
    h += '<div class="trend-head"><b>지표 추이</b><span class="trend-sub">실제 측정값 · 초록 밴드 = 기준 범위</span></div>';
    h += '<div class="trend-chips" role="group" aria-label="지표 선택">' + mSel.metricKeys.map((k) => {
      const info = METRIC_INFO[k] || { label: k };
      const on = k === mSel.metricKey;
      return '<button type="button" class="trend-chip' + (on ? " on" : "") + '" data-trend-metric="' + esc(k) + '" aria-pressed="' + (on ? "true" : "false") + '" title="' + esc(info.label) + '">' + esc(info.short || info.label) + "</button>";
    }).join("") + "</div>";
    h += '<div class="trend-chart" id="trendMetricChart">' + metricChartHtml(mSel) + "</div>";
    if (mSel.n === 1) h += '<p class="trend-note trend-one-metric">이 지표도 점이 1개예요 — 다음 분석부터 변화가 선으로 이어져요.</p>';
    h += "</div>";
  } else {
    h += '<div class="trend-block" id="trendMetricBlock"><div class="trend-head"><b>지표 추이</b></div>' +
      '<p class="trend-note">예전 형식 기록이라 지표 스냅샷이 없어요 — 다음 분석부터 어깨·임팩트 각도 추이가 쌓여요.</p></div>';
  }
  h += drillHtml(mSel);
  return h;
}

export function renderMyTrend() {
  const host = document.getElementById("myTrend");
  if (!host) return;
  let m = null;
  try {
    const recs = listRecords();
    sel.stroke = sel.stroke || null;
    m = trendModel(recs, sel);
    const cnt = document.getElementById("myTrendCount");
    if (cnt) cnt.textContent = m.empty ? "기록 없음" : (m.n === 1 ? ("첫 기록 1회 · " + m.strokeLabel) : ("최근 " + m.n + "회 · " + m.strokeLabel));
    if (m.empty) sel.stroke = null;
    else {
      sel.stroke = m.stroke; sel.scoreKey = m.scoreKey; sel.metricKey = m.metricKey;
    }
    renderedW = chartW();
    host.innerHTML = trendHtml(m);
  } catch (e) {
    // 3.15.1: 기록 하나가 예상 밖 형식이어도 카드가 통째로 비지 않게 — 원인 안내를 남긴다.
    if (typeof console !== "undefined") console.warn("trend render failed", e);
    host.innerHTML = '<div class="trend-empty" id="trendError"><div class="trend-empty-ico" aria-hidden="true">📈</div>' +
      "<b>추세를 그리다 문제가 났어요</b><p>기록은 그대로 있어요. 기록을 새로 분석하거나 화면을 새로고침해 보세요.</p></div>";
    const cnt = document.getElementById("myTrendCount");
    if (cnt) cnt.textContent = "표시 오류";
    return;
  }
  // 칩 조작(같은 카드 안에서 다시 그린다)
  host.querySelectorAll("[data-trend-stroke]").forEach((b) => b.addEventListener("click", () => {
    sel.stroke = b.getAttribute("data-trend-stroke"); sel.metricKey = null; renderMyTrend();
  }));
  host.querySelectorAll("[data-trend-series]").forEach((b) => b.addEventListener("click", () => {
    sel.scoreKey = b.getAttribute("data-trend-series"); renderMyTrend();
  }));
  host.querySelectorAll("[data-trend-metric]").forEach((b) => b.addEventListener("click", () => {
    sel.metricKey = b.getAttribute("data-trend-metric"); renderMyTrend();
  }));
  if (typeof window !== "undefined") {
    window.__trendTest = {
      model: () => {
        const mm = trendModel(listRecords(), sel);
        return {
          empty: !!mm.empty, n: mm.n || 0, stroke: mm.stroke || null, strokeLabel: mm.strokeLabel || "",
          strokes: mm.strokes || [], scoreKey: mm.scoreKey || null,
          scoreSeries: (mm.scoreSeries || []).map((s) => ({ key: s.key, label: s.label, values: s.values })),
          metricKeys: mm.metricKeys || [], metricKey: mm.metricKey || null,
          weak: mm.weak ? { k: mm.weak.k, label: mm.weak.label, phase: mm.weak.phase, value: mm.weak.value, status: mm.weak.status } : null,
          plan: mm.plan || null,
          drills: (mm.drills && mm.drills.drills) ? mm.drills.drills.map((d) => d.name) : []
        };
      },
      sel: () => Object.assign({}, sel),
      render: () => renderMyTrend(),
      drillPlan: (stroke, weak) => drillPlan(stroke, weak)
    };
  }
}

// 창 크기가 바뀌면 차트 폭에 맞춰 다시 그린다(마이 탭이 보일 때만).
if (typeof window !== "undefined") {
  let rzT = 0;
  window.addEventListener("resize", () => {
    const v = document.getElementById("myView");
    if (!v || v.hidden) return;
    clearTimeout(rzT);
    rzT = setTimeout(() => { if (Math.abs(chartW() - renderedW) > 8) renderMyTrend(); }, 140);
  });
}
