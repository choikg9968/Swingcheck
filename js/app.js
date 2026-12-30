// 스윙 체크 — 화면 조립과 흐름
import { STANDARD, METRIC_INFO, STD_BADGE, STD_LIMIT,
  loadMeasuredMotion, measuredLoaded, motionSourceOf, motionMeta, badgeOf, limitOf, attributionOf, STD_CREDIT } from "./standard.js";
import { measure, evaluate, lessonFor, fmtVal, fmtValue, fmtRange } from "./core.js";
import { analyzePhases, phaseIdxOf, phaseLabel } from "./phases.js";
import { nearestFrameIndex } from "./sync.js";
import { loadModel, extractFrames, probeVideo, adaptiveFpsFor, MAX_ANALYSIS_DUR } from "./pose.js";
import { createPlayer } from "./player.js";
import { readPref, writePref, readSess, writeSess, listRecords, saveRecord, updateRecord, clearRecords, saveLastError } from "./store.js";
import { smoothFrames } from "./smooth.js";
import { phaseOfMetric, rowsByPhase, flagCount, sayFor, signNote, valueLine } from "./metricphase.js";
import { REF_YT } from "./refs.js";   // 3.15: 참고 영상 표 — js/refs.js 단일 출처(마이 탭 드릴 바로가기와 공유)

const $ = id => document.getElementById(id);
const MAX_DUR = MAX_ANALYSIS_DUR;   // 2026-12-23: 10초 상한 제거 — 4분까지(길이에 따라 적응 fps + 다중동작 자동 추출)
const DETECT_OK = 0.7;   // 이 아래면 촬영 안내를 띄운다
const DETECT_MIN = 0.5;  // 이 아래면 분석을 멈춘다(자세를 만들어 내지 않는다)
let player = null;

const state = {
  stroke: "fh", hand: "R",
  file: null, video: null,
  frames: null, rawFrames: null, W: 0, H: 0, fps: 15, duration: 0, model: "full",
  analysis: null, report: null, values: null,
  impactOverride: null, recordKey: null,
  detection: null, candidates: [], candidate: 0, candScores: {}, candWins: {},
  coarseFps: 0, refined: null, autoAnalyzed: 0,
  precise: true, busy: false,   // 2026-12-23: 정밀(full) 단일화 — 항상 정밀 모델
  runToken: null,
  stdCache: {}
};

// 2026-12-23: 다중동작 자동 분석 — 모든 후보의 점수·구간(시작~임팩트~끝)을 한 번에 계산한다.
function autoAnalyzeEach() {
  const out = {}, wins = {};
  const list = state.candidates || [];
  for (let k = 0; k < list.length; k++) {
    const s = scoreCandidate(k);
    if (s) { out[k] = s; if (s.win) wins[k] = s.win; }
  }
  state.candScores = out;
  state.candWins = wins;
  state.autoAnalyzed = Object.keys(out).length;
  return { scores: out, wins: wins };
}

// ---- 정밀(full) 모델·적응 fps 예상 소요 (2026-12-23: 기본 모드 제거로 항상 정밀) ----
function preciseEstimate(dur) {
  const d = dur > 0 ? dur : 10;
  const fullFps = adaptiveFpsFor(d);
  const frames = Math.max(2, Math.floor(d * fullFps));
  const base = frames * 0.34; // 프레임당 대략 0.34초(풀 모델, 실측 0.31 + 모델 로드)
  const lo = Math.max(10, base * 0.6), hi = Math.max(20, base * 1.6);
  const fmt = s => s >= 90 ? Math.round(s / 60) + "분" : Math.max(5, Math.round(s / 5) * 5) + "초";
  return { frames: frames, fullFps: fullFps, lo: lo, hi: hi,
    text: "정밀(full) 분석: " + fullFps + "fps로 " + frames + "프레임 · 예상 " + fmt(lo) + "~" + fmt(hi) };
}

function escapeHtml(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

// ---- 넓은 화면 표시 ----
const mqWide = window.matchMedia ? window.matchMedia("(min-width: 760px)") : null;
function syncWide() {
  if (mqWide && mqWide.matches) document.documentElement.setAttribute("data-wide", "");
  else document.documentElement.removeAttribute("data-wide");
}

// ---- 초기 상태: 저장된 선택만 읽는다(쓰지 않음) ----
// 이전 버전 저장값(4종) → 3.2 7종 id
const STROKE_MIGRATE = { forehand: "fh", backhand: "bh2", volley: "fhv", serve: "serve" };
const SUB_OPTS = {
  backhand: { label: "백핸드 종류", opts: [{ id: "bh2", label: "투핸드" }, { id: "bh1", label: "원핸드" }] },
  volley: { label: "발리 종류", opts: [{ id: "fhv", label: "포 발리" }, { id: "bhv", label: "백 발리" }] }
};
function strokeGroupOf(id) {
  if (id === "bh2" || id === "bh1") return "backhand";
  if (id === "fhv" || id === "bhv") return "volley";
  return null;
}
function initPrefs() {
  let st = readPref("stroke");
  if (STROKE_MIGRATE[st]) st = STROKE_MIGRATE[st];
  if (st && STANDARD[st]) state.stroke = st;
  const hd = readPref("hand"); if (hd === "L" || hd === "R") state.hand = hd;
  syncStrokeUI(); syncHandUI();
}
// 3.2: 메인 5개(포핸드·백핸드·서브·발리·스매시) + 백핸드/발리 세부 알약(투핸드|원핸드, 포 발리|백 발리) = 7종 1:1
function syncStrokeUI() {
  const g = strokeGroupOf(state.stroke);
  document.querySelectorAll("#strokeButtons .stroke-btn").forEach(b => {
    const ds = b.getAttribute("data-stroke");
    const grp = b.getAttribute("data-group");
    const on = ds === state.stroke || (!!grp && grp === g);
    b.classList.toggle("on", on); b.setAttribute("aria-pressed", on ? "true" : "false");
  });
  const sub = $("strokeSub");
  if (sub) {
    if (g) {
      const def = SUB_OPTS[g];
      sub.innerHTML = "<span class=\"sub-label\">" + def.label + "</span>" + def.opts.map(o =>
        "<button type=\"button\" class=\"sub-pill" + (o.id === state.stroke ? " on" : "") +
        "\" data-stroke=\"" + o.id + "\" aria-pressed=\"" + (o.id === state.stroke ? "true" : "false") + "\">" + o.label + "</button>").join("");
      sub.hidden = false;
    } else {
      sub.innerHTML = "";
      sub.hidden = true;
    }
  }
  const now = $("strokeNow");
  if (now) now.textContent = (STANDARD[state.stroke] || {}).label || "";
  if (typeof syncYtLinks === "function") syncYtLinks();
}
function syncHandUI() {
  document.querySelectorAll("#handSeg button").forEach(b => {
    const on = b.getAttribute("data-hand") === state.hand;
    b.classList.toggle("on", on); b.setAttribute("aria-pressed", on ? "true" : "false");
  });
}

// ---- 이전 영상의 결과·파일 정보를 남기지 않는다 ----
// (1.1에서 8.0초 영상을 고른 뒤 화면에 이전 9.82초 영상의 임팩트 9.73초가 남아 있었다)
function invalidateAnalysis() {
  state.frames = null; state.rawFrames = null;
  state.analysis = null; state.report = null; state.values = null;
  state.impactOverride = null; state.recordKey = null; state.detection = null;
  state.candidates = []; state.candidate = 0; state.candScores = {}; state.candWins = {};
  state.coarseFps = 0; state.refined = null; state.autoAnalyzed = 0;
  state.duration = 0; state.fps = 15; state.model = "full";
  if (player) player.reset();
  // 2026-12-23: 새 분석은 접힘 기본 — 전체 비교 표·한계 문헌은 사용자가 펼칠 때만 연다.
  if ($("detailBox")) $("detailBox").open = false;
  if ($("limitsBox")) $("limitsBox").open = false;
  $("resultSection").hidden = true;
  $("detectBlock").hidden = true;
  $("errorCard").hidden = true;
  $("impactTime").textContent = "–";
  $("impactAutoNote").textContent = "";
  $("detectPill").textContent = "자세 검출 –";
  $("detectWarn").hidden = true;
  $("pickCard").hidden = true;
  $("pickList").innerHTML = "";
  if ($("phaseCard")) $("phaseCard").hidden = true;
}

// ---- 스윙 선택(7종 1:1) ----
function selectStroke(s) {
  if (!STANDARD[s]) return;
  if (s === state.stroke) { syncStrokeUI(); return; }
  if (state.busy) return;
  state.stroke = s; writePref("stroke", s); syncStrokeUI();
  syncRefVideo();
  if (state.frames) {
    state.impactOverride = null;
    state.candScores = {};
    if (recomputeAll({ candidate: null })) {
      if ((state.candidates || []).length > 1) autoAnalyzeEach();
      state.recordKey = saveRecord(makeRecord());
      $("resultSection").hidden = false;
      renderAll(false); renderHistory();
    }
  }
}

// ---- 파일 선택 ----
let probeSeq = 0;
async function onFilePicked() {
  const inp = $("fileInput");
  const file = inp.files && inp.files[0];
  $("fileMsg").textContent = ""; $("fileMsg").className = "msg";
  $("runBtn").disabled = true;
  // 이전 영상의 분석 결과는 새 파일을 고른 순간 내린다.
  state.file = null; state.video = null;
  invalidateAnalysis();
  if (!file) { $("fileText").textContent = "영상 선택"; $("fileSub").textContent = "휴대폰 갤러리에서 고르기"; return; }
  $("fileText").textContent = "확인 중…";
  $("fileSub").textContent = "길이·해상도 확인 중…";
  const seq = ++probeSeq;
  try {
    const info = await probeVideo(file);
    if (seq !== probeSeq) { try { URL.revokeObjectURL(info.url); } catch (e) {} return; }
    if (info.duration > MAX_DUR) {
      $("fileMsg").textContent = "영상이 " + info.duration.toFixed(0) + "초예요. " + Math.round(MAX_DUR / 60) + "분 이내 영상만 분석할 수 있어요. 나눠서 올려 주세요.";
      $("fileMsg").className = "msg bad";
      $("fileText").textContent = "영상 선택"; $("fileSub").textContent = Math.round(MAX_DUR / 60) + "분 이내 영상으로 다시 골라 주세요";
      state.file = null; state.video = null; $("runBtn").disabled = true;
      return;
    }
    if (!(info.duration > 0.3)) {
      $("fileMsg").textContent = "영상이 너무 짧아요. 스윙이 들어간 영상(0.5초 이상)을 올려 주세요.";
      $("fileMsg").className = "msg bad";
      $("fileText").textContent = "영상 선택"; $("fileSub").textContent = "다시 골라 주세요";
      return;
    }
    state.file = file; state.video = info;
    const fullFps = adaptiveFpsFor(info.duration);
    $("fileText").textContent = file.name && file.name.length > 26 ? file.name.slice(0, 24) + "…" : (file.name || "선택한 영상");
    $("fileSub").textContent = info.duration.toFixed(1) + "초 · " + (info.width || "?") + "×" + (info.height || "?") + " · 정밀 " + fullFps + "fps" + (info.duration > 10 ? " · 다중 동작 자동 추출" : "");
    $("runBtn").disabled = false;
  } catch (e) {
    if (seq !== probeSeq) return;
    $("fileMsg").textContent = (e && e.message) ? e.message : "영상을 열지 못했어요.";
    $("fileMsg").className = "msg bad";
    $("fileText").textContent = "영상 선택"; $("fileSub").textContent = "다시 골라 주세요";
  }
}

// ---- 분석 실행 ----
function setProgress(frac, text) {
  $("progressWrap").hidden = false;
  $("progressBar").style.width = Math.round(Math.max(0, Math.min(1, frac)) * 100) + "%";
  $("progressText").textContent = text;
}
function clearProgress() {
  $("progressWrap").hidden = true; $("progressBar").style.width = "0%"; $("progressText").textContent = "";
  const c = $("runCancel"); if (c) c.hidden = true;
}
const CANCEL_MSG = "분석을 취소했어요. 다른 영상이나 구간으로 다시 시작할 수 있어요.";
// 2026-12-23: 분석 취소 — 진행 중인 프레임 루프·모델 받기를 즉시 중단하고 UI를 바로 되돌린다.
function cancelAnalysis() {
  const token = state.runToken;
  if (!state.busy || !token) return;
  token.cancelled = true;
  try { if (token.ac) token.ac.abort(); } catch (e) { /* ignore */ }
  state.runToken = null;   // 이전 실행의 catch/finally 가 UI·새 실행을 건드리지 못하게
  state.busy = false;
  clearProgress();
  $("runBtn").disabled = !state.file;
  $("fileMsg").textContent = CANCEL_MSG;
  $("fileMsg").className = "msg cancel-note";
}
function cancelledErr() { const e = new Error("사용자가 분석을 취소했습니다."); e.code = "cancelled"; return e; }

function showError(stage, err) {
  const msg = (err && err.message) ? err.message : String(err);
  $("errorCard").hidden = false;
  $("errorTitle").textContent = stage === "model" ? "분석 모델을 불러오지 못했어요" : "영상 분석에 실패했어요";
  $("errorText").textContent = msg;
  const kind = stage === "model" ? "모델 로드" : "영상 분석";
  const body = "스윙 체크에서 " + kind + "가 실패했어. 사유: " + msg.replace(/\s+/g, " ").slice(0, 400);
  $("errorPrompt").setAttribute("href", "prompt:" + body);
  saveLastError(stage, msg);
  try { $("errorCard").scrollIntoView({ behavior: "smooth", block: "center" }); } catch (e) { /* ignore */ }
}

// 자세가 거의 안 잡힌 영상: 모델 탓으로 돌리지 않고 촬영 원인을 그대로 알린다.
function showDetectBlock(det) {
  const d = det || { found: 0, total: 0, ratio: 0 };
  const pct = Math.round((d.ratio || 0) * 100);
  $("errorCard").hidden = true;
  $("resultSection").hidden = true;
  $("detectBlock").hidden = false;
  $("blockPct").textContent = "자세 검출 " + pct + "% (" + d.found + "/" + d.total + " 프레임)";
  $("blockLead").textContent = pct < 20
    ? "사람이 화면에 거의 없어요. 카메라가 코트 바닥을 비추고 있거나, 선수가 프레임 밖으로 나간 것 같아요."
    : "사람을 찾은 프레임이 " + d.found + "개뿐이라 자세를 읽을 수 없어요. 촬영 상태를 고치면 바로 좋아져요.";
  $("blockList").innerHTML = DETECT_TIPS.map(t => "<li>" + escapeHtml(t) + "</li>").join("");
  try { $("detectBlock").scrollIntoView({ behavior: "smooth", block: "center" }); } catch (e) { /* ignore */ }
}

const DETECT_TIPS = [
  "몸이 화면 세로의 40% 이상 차게 — 폰을 3~5m 앞에 두고 가슴 높이에 고정",
  "전신과 라켓이 프레임 안에 — 머리나 발이 잘리면 검출이 끊겨요",
  "측면 45°에서 — 정면이나 등 뒤에서 찍으면 팔이 몸에 가려요",
  "밝게, 역광 피하기 — 창문을 등지고 찍으면 사람이 뭉개져요"
];

async function runAnalysis() {
  if (state.busy || !state.file) return;
  // 2026-12-23: 실행마다 취소 토큰 — 분석 취소 버튼이 프레임 루프·모델 받기·재샘플링을 매 단계에서 중단시킨다.
  const token = { cancelled: false, ac: (typeof AbortController !== "undefined") ? new AbortController() : null };
  state.runToken = token;
  state.busy = true;
  $("runBtn").disabled = true; $("errorCard").hidden = true; $("resultSection").hidden = true;
  $("detectBlock").hidden = true;
  $("fileMsg").textContent = ""; $("fileMsg").className = "msg";
  if ($("detailBox")) $("detailBox").open = false;
  if ($("limitsBox")) $("limitsBox").open = false;
  const cancelBtn = $("runCancel"); if (cancelBtn) cancelBtn.hidden = false;
  // 2026-12-23: 정밀(full) 모델 단일화 — 선택 없이 항상 풀 모델로 분석한다.
  const tag = "정밀(full) 분석 · ";
  const isCancelled = () => token.cancelled;
  const signal = token.ac ? token.ac.signal : undefined;
  setProgress(0.02, tag + "정밀 AI 모델 받는 중… (약 11MB · 처음 1회)");
  let stage = "model";
  try {
    await loadModel((t, frac) => {
      if (state.runToken !== token || !t) return;
      setProgress(0.02 + 0.03 * (Number(frac) || 0), tag + t);
    }, { isCancelled: isCancelled, signal: signal });
    if (isCancelled()) throw cancelledErr();
    stage = "extract";
    setProgress(0.05, tag + "영상 프레임을 분석하는 중…");
    const res = await extractFrames(state.file, null, (i, n) => {
      if (state.runToken !== token) return;
      setProgress(0.05 + 0.95 * i / n, tag + "프레임 분석 중 " + Math.round(i / n * 100) + "% (" + i + "/" + n + ") · 기기에 따라 30초~몇 분 걸릴 수 있어요");
    }, null, { hand: state.hand, stroke: state.stroke, refine: true, isCancelled: isCancelled, signal: signal });
    if (isCancelled()) throw cancelledErr();
    // 좌표 지터를 줄인 프레임으로 검출·측정한다(원본은 보관: 지터 비교·진단용)
    state.rawFrames = res.frames;
    state.frames = smoothFrames(res.frames);
    state.W = res.W; state.H = res.H; state.fps = res.fps; state.duration = res.duration; state.model = res.model;
    state.coarseFps = res.coarseFps || res.fps; state.refined = res.refined || null;
    state.impactOverride = null; state.candidate = 0; state.candScores = {}; state.candWins = {}; state.autoAnalyzed = 0;
    clearProgress();
    $("errorCard").hidden = true;
    const ok = recomputeAll({ candidate: null });
    if (ok) {
      // 2026-12-23: 동작이 여러 개면 전부 자동으로 점수·구간(시작~임팩트~끝)을 계산해 번호 전환 바에 채운다.
      if ((state.candidates || []).length > 1) autoAnalyzeEach();
      state.recordKey = saveRecord(makeRecord());
      $("resultSection").hidden = false;
      renderAll(false);
      renderHistory();
      try { $("resultSection").scrollIntoView({ behavior: "smooth", block: "start" }); } catch (e) { /* ignore */ }
    }
  } catch (e) {
    if (state.runToken !== token) return;                              // 취소됐거나 새 실행으로 대체됨
    if (isCancelled() || (e && e.code === "cancelled")) return;        // cancelAnalysis 가 UI·문구 처리
    clearProgress();
    showError(stage === "model" ? "model" : "extract", e);
  } finally {
    if (state.runToken === token) {
      state.busy = false; $("runBtn").disabled = !state.file;
      const c = $("runCancel"); if (c) c.hidden = true;
      state.runToken = null;
    }
  }
}

// ---- 계산: 단일 경로 ----
// opts.candidate: 분석할 스윙 번호(없으면 점수 최고 후보) · opts.impOverride: 수동 임팩트 프레임
function recomputeAll(opts) {
  const o = opts || {};
  if (!state.frames) return false;
  const a = analyzePhases(state.frames, state.W, state.H, state.hand, state.stroke,
    (o.impOverride === undefined ? null : o.impOverride),
    { candidate: (o.candidate === undefined ? state.candidate : o.candidate) });
  if (a.blocked) {
    state.analysis = null; state.report = null; state.values = null;
    state.detection = a.detection; state.candidates = []; state.candidate = 0; state.candScores = {};
    $("pickCard").hidden = true;
    showDetectBlock(a.detection);
    return false;
  }
  if (a.error) {
    showError("extract", new Error(a.error));
    return false;
  }
  state.analysis = a;
  state.candidates = a.candidates || [];
  state.candidate = a.candidateIndex || 0;
  state.detection = a.detection || null;
  const idx = phaseIdxOf(a.phases);
  const values = measure(state.frames, idx, state.hand, state.stroke, { W: state.W, H: state.H });
  const report = evaluate(state.stroke, values);
  state.values = values; state.report = report;
  state.impactOverride = (o.impOverride === undefined || o.impOverride === null) ? null : a.imp;
  return true;
}

// ── 2026-12-23: 📍 지금이 임팩트 1탭 고정 — 시각(초)으로 임팩트 프레임을 지정한다 ─────────────
//  impOverride는 프레임 인덱스다. 사용자가 영상에서 멈춘 시각 curT를 가장 가까운 분석 프레임으로
//  바꿔 analyzePhases에 넘기면, 7국면 타임라인·지표·3D 단계 고정 워프가 전부 그 프레임 기준으로
//  다시 잠긴다(tImpact → p=4/7 → 표준 CONTACT 정확히 매핑). 다중동작 영상에서는 현재 고른
//  동작(state.candidate)의 앵커만 바꾸고 다른 동작 후보들은 그대로 둔다.
function syncCandidateSummary() {
  const k = state.candidate, a = state.analysis, r = state.report;
  if (!a || !r || !state.candScores || state.candScores[k] === undefined) return;
  state.candScores[k] = Object.assign({}, state.candScores[k], { score: r.score, grade: r.grade, t: a.tImpact, imp: a.imp });
  if (state.candWins && state.candWins[k]) {
    state.candWins[k] = Object.assign({}, state.candWins[k], { tImpact: a.tImpact, imp: a.imp });
  }
}
function applyImpactTime(tSec) {
  if (!state.frames || !state.analysis) return null;
  const i = nearestFrameIndex(state.frames, tSec);
  if (i < 0) return null;
  const auto = state.analysis.impAuto;
  const ov = (i === auto) ? null : i;
  if (!recomputeAll({ impOverride: ov })) return null;
  const a = state.analysis;
  syncCandidateSummary();
  renderAll(true, { keepDir: true });
  if (state.recordKey) updateRecord(state.recordKey, makeRecord());
  return { ok: true, tImpact: a.tImpact, autoT: state.frames[a.impAuto] ? state.frames[a.impAuto].t : null,
    manual: state.impactOverride !== null, imp: a.imp, impAuto: a.impAuto };
}
function resetImpactAuto() {
  if (!state.frames || !state.analysis) return null;
  if (!recomputeAll({ impOverride: null })) return null;
  const a = state.analysis;
  syncCandidateSummary();
  renderAll(true, { keepDir: true });
  if (state.recordKey) updateRecord(state.recordKey, makeRecord());
  return { ok: true, tImpact: a.tImpact, autoT: a.tImpact, manual: false, imp: a.imp, impAuto: a.impAuto };
}

// 후보 하나의 점수만 따로 계산한다("각각 분석"·자동 전체 분석)
function scoreCandidate(k) {
  const a = analyzePhases(state.frames, state.W, state.H, state.hand, state.stroke, null, { candidate: k });
  if (!a || a.error || a.blocked || !a.phases) return null;
  const rep = evaluate(state.stroke, measure(state.frames, phaseIdxOf(a.phases), state.hand, state.stroke, { W: state.W, H: state.H }));
  return { score: rep.score, grade: rep.grade, t: a.tImpact, imp: a.imp,
    win: { t0: a.phases[0].t, tImpact: a.tImpact, t1: a.phases[6].t, imp: a.imp, impAuto: a.impAuto } };
}

function makeRecord() {
  const r = state.report, a = state.analysis;
  const top = r.top ? {
    k: r.top.k, label: r.top.label, short: r.top.short,
    value: isFinite(r.top.value) ? Math.round(r.top.value * 100) / 100 : null,
    unit: r.top.unit, status: r.top.status, lo: r.top.lo, hi: r.top.hi, dec: r.top.dec
  } : null;
  const det = state.detection || { found: a.found, total: a.total, ratio: (a.found / a.total) };
  const tr = recordTrend(r);
  return {
    ts: Date.now(), v: 3, stroke: state.stroke, strokeLabel: r.strokeLabel, hand: state.hand,
    score: r.score, grade: r.grade, top: top,
    tImpact: Math.round(a.tImpact * 100) / 100,
    adjusted: state.impactOverride !== null, conf: a.confidence.level,
    detectPct: Math.round(det.ratio * 100), detectN: det.found, detectTotal: det.total,
    swingCount: (a.candidates || []).length, swingPick: (a.candidateIndex || 0) + 1,
    model: state.model, fps: state.fps,
    metrics: tr.metrics, phases: tr.phases, weak: tr.weak
  };
}

// ── 3.15: 마이 탭 추세 그래프·약점 드릴용 스냅샷 ─────────────────────────────
// 기존 기록 필드는 그대로 두고(v:3), 지표별 값·품질(q)·단계별 점수·최약 지표를 더한다.
//  · metrics: { k: { v, q, st } } — 실제로 기록되는 지표(어깨 회전·어깨 거상·임팩트 각도 …)
//  · phases:  [7] 단계 점수 0~100 (그 단계 지표 품질 q 평균 · 지표 없는 단계는 null)
//  · weak:    가장 낮은 품질(q) 지표 행 스냅샷 — 드릴 처방(lessonFor)에 그대로 넣는다
function recordTrend(r) {
  const rows = (r && r.rows) || [];
  const metrics = {};
  const phaseQ = [[], [], [], [], [], [], []];
  let weak = null;
  const r3 = x => Math.round(x * 1000) / 1000;
  for (const x of rows) {
    const hasV = typeof x.value === "number" && isFinite(x.value);
    const hasQ = typeof x.q === "number" && isFinite(x.q);
    if (hasV) metrics[x.k] = { v: r3(x.value), q: hasQ ? r3(x.q) : null, st: x.status };
    if (hasQ) {
      phaseQ[phaseOfMetric(x.k)].push(x.q);
      if (!weak || x.q < weak.q) weak = x;
    }
  }
  const phases = phaseQ.map(list => list.length ? Math.round(100 * list.reduce((a, b) => a + b, 0) / list.length) : null);
  const weakRow = weak ? {
    k: weak.k, label: weak.label, short: weak.short || weak.label, unit: weak.unit, dec: weak.dec,
    value: r3(weak.value), lo: weak.lo, hi: weak.hi, mid: weak.mid, half: weak.half,
    status: weak.status, flag: !!weak.flag, dir: weak.dir, severity: r3(weak.severity), q: r3(weak.q),
    phase: phaseOfMetric(weak.k)
  } : null;
  return { metrics: metrics, phases: phases, weak: weakRow };
}

// ---- 그리기 ----
function renderAll(keepP, renderOpts) {
  const r = state.report, a = state.analysis;
  if (!r || !a) return;
  const keepDir = !!(renderOpts && renderOpts.keepDir);
  const cands = state.candidates || [];
  const multi = cands.length > 1;
  // 스코어카드
  $("strokeBadge").textContent = r.strokeLabel + (state.hand === "L" ? " · 왼손" : " · 오른손");
  $("stdBadge").textContent = badgeOf(state.stroke);
  $("stdBadge").classList.toggle("synth", motionSourceOf(state.stroke) !== "measured");
  $("scoreNum").textContent = r.score;
  $("scoreGrade").textContent = r.grade;
  const refN0 = r.rows.filter(x => x.status === "ref").length;
  const okN0 = r.rows.filter(x => x.status === "ok" || x.status === "edge").length;
  $("scoreSub").textContent = (r.flagged.length ? "기준 이탈 " + r.flagged.length + "개"
      : (refN0 ? "기준 범위 안 " + okN0 + "개" : "모든 지표 기준 범위 안")) +
    (refN0 ? " · 측정 참고 " + refN0 + "개" : "") +
    " · 임팩트 " + a.tImpact.toFixed(2) + "초" +
    (multi ? " · " + (state.candidate + 1) + "번째 스윙" : "");

  // 자세 검출률: 숫자를 그대로 보여 주고, 70% 아래면 촬영 안내를 띄운다
  const det = state.detection || { found: a.found, total: a.total, ratio: a.found / a.total };
  const pct = Math.round(det.ratio * 100);
  const dp = $("detectPill");
  dp.textContent = "자세 검출 " + pct + "% (" + det.found + "/" + det.total + ")";
  dp.classList.toggle("low", det.ratio < DETECT_OK);
  if (det.ratio < DETECT_OK) {
    $("detectWarn").hidden = false;
    $("detectWarnTitle").textContent = "자세 검출 " + pct + "% — 다시 찍는 게 좋아요";
    $("detectWarnLead").textContent = "사람을 찾은 프레임이 " + det.found + "/" + det.total + "개예요. 점수보다 촬영을 먼저 고치면 검출이 100%까지 올라가요.";
    $("detectWarnList").innerHTML = DETECT_TIPS.map(t => "<li>" + escapeHtml(t) + "</li>").join("");
  } else {
    $("detectWarn").hidden = true;
  }

  // 스윙 후보 목록(어느 것을 분석했는지 화면에 명시)
  renderPicks();

  // 단계별 점검: 지표 ↔ 단계 대응표로 묶어 칩 배지와 단계 카드에 쓴다(판정은 report 하나만)
  const pr = phaseRowsData(r);
  state.phaseRows = pr;


  // 원포인트 레슨 (1.5: 서브일 때 토스 코칭 큐 한 줄이 본문에 붙는다 — 판정·점수는 그대로)
  const les = lessonFor(r.top, state.stroke, r);
  $("lessonHeadline").textContent = les.headline;
  $("lessonValue").textContent = les.valueLine || "";
  $("lessonValue").hidden = !les.valueLine;
  $("lessonWhy").innerHTML = les.why.map(w => "<p>" + escapeHtml(w) + "</p>").join("");
  $("drillList").innerHTML = les.drills.map(d =>
    "<li><div class=\"drill-name\">" + escapeHtml(d.name) + "</div>" +
    "<div class=\"drill-how\">" + escapeHtml(d.how) + "</div>" +
    "<div class=\"drill-meta\"><span class=\"drill-target\">목표 · " + escapeHtml(d.target) + "</span>" +
    "<span class=\"drill-check\">확인 · " + escapeHtml(d.check) + "</span></div></li>"
  ).join("");

  // 임팩트 조정
  const slider = $("impactSlider");
  slider.max = String(Math.max(1, state.frames.length - 1));
  slider.value = String(a.imp);
  $("impactTime").textContent = a.tImpact.toFixed(2) + "초";
  $("impactAutoNote").textContent = state.impactOverride === null
    ? "자동 검출" + (cands.length > 1 ? " · " + (state.candidate + 1) + "번째 스윙" : "")
    : "자동 검출 " + state.frames[a.impAuto].t.toFixed(2) + "초 → 보정됨";
  const conf = a.confidence;
  const confEl = $("confBadge");
  if (conf.level === "high") {
    confEl.className = "conf high";
    confEl.innerHTML = "<b>자동 검출 신뢰 높음</b>" + (conf.reasons.length ? "" : "");
    $("impactHint").textContent = "임팩트 시점이 어긋나 보이면 아래 슬라이더로 직접 맞춰 주세요.";
  } else {
    confEl.className = "conf low";
    confEl.innerHTML = "<b>자동 검출이 애매합니다 — 직접 맞춰 주세요</b><span>" + escapeHtml(conf.reasons.join(" · ")) + "</span>";
    $("impactHint").textContent = "슬라이더를 움직여 실제로 라켓이 공에 닿는 순간에 맞추면 결과가 다시 계산됩니다.";
  }
  $("resetImpact").hidden = state.impactOverride === null;

  // 표준 vs 내 영상: 동기 비교 플레이어
  // (같은 p를 유지한 채 다시 그리게 keepP를 넘긴다. 새 분석·종목 변경은 처음(1단계)부터)
  if (player) {
    try {
      player.setData({
        videoUrl: state.video ? state.video.url : "",
        frames: state.frames, phases: a.phases, hand: state.hand,
        W: state.W, H: state.H,
        phaseRows: pr, stroke: state.stroke,
        impact: {
          tImpact: a.tImpact, autoT: state.frames[a.impAuto] ? state.frames[a.impAuto].t : null,
          manual: state.impactOverride !== null, imp: a.imp, impAuto: a.impAuto
        }
      }, { keepP: !!keepP, keepDir: keepDir });
      player.setConfidence(a.confidence);
      const k = (player.currentPhase && player.currentPhase() !== null) ? player.currentPhase() : 0;
      renderPhaseCard(k, true);
    } catch (e) {
      // 비교 화면이 깨져도 분석 결과(점수·레슨)는 그대로 보여 준다
      try { console.warn("비교 플레이어:", e); } catch (e2) { /* ignore */ }
    }
  }

  // 전체 비교 표 — 3.4: 지표 | 나 | 표준 | 차이(Δ) | 판정  (표준값 = 기준 범위 중앙값 · Δ = 나 − 표준) · 기본 펼침
  const rows = r.rows;
  const statusText = st => st === "ok" ? "기준 안" : st === "edge" ? "경계" : st === "low" ? "낮음" : st === "high" ? "높음" : st === "ref" ? "측정 참고" : "측정 불가";
  const cls = st => st === "ok" ? "ok" : st === "edge" ? "edge" : st === "low" || st === "high" ? "bad" : "na";
  const isNum = v => typeof v === "number" && isFinite(v);
  const unitHtml = row => row.unit === "°" ? "°" : "<span class=\"u\">몸통길이</span>";
  const deltaOf = row => {
    if (!isNum(row.value) || !isNum(row.mid)) return { txt: "–", cls: "na" };
    if (row.status === "ref") return { txt: "–", cls: "na" };
    const d = row.value - row.mid;
    const x = Math.abs(d).toFixed(row.dec);
    const s = (d > 0 ? "+" : (d < 0 ? "−" : "±")) + x;
    const c = row.flag ? "bad" : (row.status === "edge" ? "edge" : "ok");
    return { txt: s + (row.unit === "°" ? "°" : ""), cls: c };
  };
  $("metricsTable").innerHTML =
    "<thead><tr><th>지표</th><th>나</th><th>표준</th><th>차이(Δ)</th><th>판정</th></tr></thead><tbody>" +
    rows.map(row => {
      const dl = deltaOf(row);
      return "<tr class=\"m-row\"><td><b>" + escapeHtml(row.label) + "</b></td>" +
        "<td class=\"num\">" + escapeHtml(fmtVal(row.value, row.dec)) + unitHtml(row) + "</td>" +
        "<td class=\"num\">" + escapeHtml(isNum(row.mid) ? fmtVal(row.mid, row.dec) : "–") + unitHtml(row) +
        "<em class=\"band-src\">" + escapeHtml(isNum(row.lo) && isNum(row.hi) ? (fmtVal(row.lo, row.dec) + "~" + fmtVal(row.hi, row.dec)) : "") + "</em></td>" +
        "<td class=\"num delta " + dl.cls + "\">" + escapeHtml(dl.txt) + "</td>" +
        "<td><span class=\"tag " + cls(row.status) + "\">" + statusText(row.status) + "</span></td></tr>" +
        "<tr class=\"src-row\"><td colspan=\"5\">근거: " + escapeHtml(row.src) + "</td></tr>";
    }).join("") + "</tbody>";
  const refN = rows.filter(x => x.status === "ref").length;
  $("detailCount").textContent = "(" + (r.flagged.length ? r.flagged.length + "개 범위 밖" : "모두 범위 안") +
    (refN ? " · 측정 참고 " + refN + "개" : "") + " · " + rows.length + "개 지표)";
  $("detailBox").open = false;
  // 2026-12-23: 전체 비교 표는 접힘 기본.
  //  (새 분석은 invalidateAnalysis/runAnalysis 가 접고, 임팩트 미세 조정 때는 사용자가 펼친 상태를 유지한다.)

  // 저장 버튼 문구
  $("saveBtn").textContent = state.impactOverride === null ? "이 결과 기록에 저장" : "조정한 결과 저장";
  $("saveNote").textContent = "";

  // 한계 문구(표준 출처별) + 실측 표준 출처 표기
  $("limitSynth").textContent = limitOf(state.stroke);
  const credit = attributionOf(state.stroke);
  $("creditLine").hidden = !credit;
  $("creditText").textContent = credit ? STD_CREDIT + " — " + credit : "";
  $("stdBadgeTop").textContent = badgeOf(state.stroke);
  $("stdBadgeTop").classList.toggle("synth", motionSourceOf(state.stroke) !== "measured");
  syncRefVideo();
}

// ── 표준 모션(우리 것) + 참고 영상(Pexels) 패널 ──────────────────────────────
// 1.5: 실측 서브 시퀀스를 우리 3D 마네킹으로 그대로 렌더한 MP4(글자·자막 없음)를 번들한다.
// 참고 영상 파일과 출처는 standard_motion.json의 source에 함께 적혀 있다(단일 출처).
const STD_MOTION_VIDEO = { serve: "videos/standard_serve_motion.mp4" };
// 웹 PWA 경량 빌드: 참고 영상 클립(videos/, 약 1MB)은 저장소에 넣지 않는다 → 파일 요청 없이 안내만 표시
const WEB_NO_LOCAL_VIDEOS = true;
let refStroke = "";
let refTab = "std";
function setRefTab(which) {
  const w = which === "pexels" ? "pexels" : "std";
  const bStd = $("refTabStd"), bPex = $("refTabPexels"), pStd = $("refPaneStd"), pPex = $("refPanePexels");
  if (!bStd || !bPex || !pStd || !pPex) return;
  const isStd = w === "std";
  refTab = w;
  bStd.classList.toggle("on", isStd); bStd.setAttribute("aria-selected", isStd ? "true" : "false");
  bPex.classList.toggle("on", !isStd); bPex.setAttribute("aria-selected", !isStd ? "true" : "false");
  pStd.hidden = !isStd; pPex.hidden = isStd;
  const stdV = $("stdVideo"), refV = $("refVideo");
  if (stdV) { try { isStd ? stdV.load() : stdV.pause(); } catch (e) { /* ignore */ } }
  if (refV) { try { isStd ? refV.pause() : refV.load(); } catch (e) { /* ignore */ } }
}
// ── 3.13: 스윙별 참고 영상 아웃링크(YouTube · Essential Tennis) — 영상은 앱에 복제·임베드하지 않는다 ──
// 3.15: REF_YT 표는 js/refs.js 로 분리(마이 탭 약점 드릴 바로가기와 같은 표를 공유).
function syncYtLinks() {
  const r = REF_YT[state.stroke];
  ["refYtStd", "refYtInline"].forEach((id) => {
    const el = $(id);
    if (!el) return;
    if (!r) { el.hidden = true; el.removeAttribute("href"); return; }
    el.hidden = false; el.href = r.url; el.title = r.title;
    el.target = "_blank"; el.rel = "noopener noreferrer";
    el.textContent = "📺 참고 영상 보기";
  });
}
function syncRefVideo() {
  const card = $("refCard"), video = $("refVideo"), stdVideo = $("stdVideo");
  if (!card || !video) return;
  const meta = motionMeta(state.stroke);
  const ref = meta && meta.reference ? meta.reference : null;
  if (!ref || !ref.file) {
    card.hidden = true;
    if (refStroke) { try { video.pause(); } catch (e) { /* ignore */ } if (stdVideo) { try { stdVideo.pause(); } catch (e) { /* ignore */ } } }
    refStroke = "";
    return;
  }
  card.hidden = false;
  $("refTitle").textContent = (STANDARD[state.stroke] ? STANDARD[state.stroke].label + " · " : "") + "Pexels";
  $("refCredit").textContent = "영상: Pexels · " + meta.title + " · " + meta.author + " (" + meta.license + ")";
  if (WEB_NO_LOCAL_VIDEOS) {
    [stdVideo, video].forEach((v) => { if (!v) return; try { v.pause(); } catch (e) { /* ignore */ } v.removeAttribute("src"); v.style.display = "none"; });
    const sn = $("stdVideoNote"), rc = $("refCredit");
    if (sn) sn.textContent = "웹 빌드에는 3D 표준 모션을 렌더한 영상 클립을 넣지 않았어요 — 3D 표준은 홈의 3D 뷰어와 분석 화면의 3D 패널에서 그대로 볼 수 있습니다.";
    if (rc) rc.textContent = "참고 영상 클립은 웹 빌드 용량을 줄이기 위해 포함하지 않았습니다. 원본: Pexels · " + (meta.title || "") + " · " + (meta.author || "") + " (" + (meta.license || "") + ")";
    refStroke = state.stroke;
    return;
  }
  const stdFile = STD_MOTION_VIDEO[state.stroke] || null;
  if (stdVideo && stdFile) {
    const want = "./" + stdFile;
    if (stdVideo.getAttribute("src") !== want) { stdVideo.setAttribute("src", want); }
  }
  if (refStroke !== state.stroke) {
    refStroke = state.stroke;
    try { video.pause(); } catch (e) { /* ignore */ }
    video.src = "./" + ref.file.replace(/^\.\//, "");
    try { video.load(); } catch (e) { /* ignore */ }
    // 종목이 바뀌면 기본 탭은 우리 표준 모션
    setRefTab("std");
  }
}

// ---- 스윙 후보 / 번호 붙은 동작 전환 바 ----
// 2026-12-23: 10초+ 다중동작 — 영상에서 찾은 모든 동작을 자동 분석하고, 번호를 누르면 그 동작으로
//  영상 구간(타임라인)·지표·3D 동기 비교가 즉시 바뀐다. 예: “1. 0:02~0:04”, “2. 0:06~0:08”.
function fmtMMSS(t) {
  const s = Math.max(0, Number(t) || 0);
  const m = Math.floor(s / 60), r = Math.floor(s % 60);
  return m + ":" + (r < 10 ? "0" : "") + r;
}
function renderPicks() {
  const list = state.candidates || [];
  const card = $("pickCard"), box = $("pickList");
  if (!card || !box) return;
  // 3.4: 후보가 1개면 카드를 숨긴다(원포인트 레슨이 첫 화면 맨 위로 올라오게 — 1개뿐인 후보는 점수판 문구로 충분)
  card.hidden = list.length <= 1;
  if (list.length <= 1) return;
  const done = Object.keys(state.candScores || {}).length;
  const countEl = $("pickCount");
  if (countEl) countEl.textContent = "검출 " + list.length + "개 동작";
  const stEl = $("pickStatus");
  if (stEl) stEl.textContent = done >= list.length ? "자동 분석 완료" : "자동 분석 중…";
  $("pickAllBtn").hidden = list.length < 2;
  box.innerHTML = list.map((c, k) => {
    const on = k === state.candidate;
    const sc = state.candScores[k];
    const win = state.candWins && state.candWins[k];
    const range = win ? (fmtMMSS(win.t0) + "~" + fmtMMSS(win.t1)) : (c.t.toFixed(2) + "초");
    return "<button type=\"button\" class=\"pick-item" + (on ? " on" : "") + "\" data-k=\"" + k + "\" aria-pressed=\"" + (on ? "true" : "false") + "\" aria-label=\"" + (k + 1) + "번 동작 " + range + (sc ? " 점수 " + sc.score : "") + "\">" +
      "<span class=\"pick-no\">" + (k + 1) + "</span>" +
      "<span class=\"pick-t\">" + range + "</span>" +
      (on ? "<span class=\"pick-badge\">분석 중</span>" : "") +
      "<span class=\"pick-score\">" + (sc ? "점수 " + sc.score : "분석 중…") + "</span></button>";
  }).join("");
  Array.from(box.querySelectorAll("button")).forEach(b => {
    b.addEventListener("click", () => selectCandidate(parseInt(b.getAttribute("data-k"), 10)));
  });
  const note = $("pickNote");
  if (note) {
    note.textContent = "영상에서 동작 " + list.length + "개를 자동으로 찾아 모두 분석했어요. 번호를 누르면 그 동작으로 영상 구간·타임라인·지표·3D 비교가 바로 바뀌어요. 필요하면 임팩트 시점이나 스윙 종류를 바꿔 다시 분석할 수 있어요.";
  }
}

function selectCandidate(k) {
  if (state.busy || !state.frames) return;
  if (k === state.candidate) return;
  if (recomputeAll({ candidate: k })) {
    if ((state.candidates || []).length > 1 && Object.keys(state.candScores || {}).length < (state.candidates || []).length) autoAnalyzeEach();
    renderAll(true);
    if (state.recordKey) updateRecord(state.recordKey, makeRecord());
    renderHistory();
  }
}

function analyzeEach() {
  if (state.busy || !state.frames) return;
  autoAnalyzeEach();
  renderPicks();
}

// ---- 단계별 점검 카드 (플레이어와 같은 p를 따라간다) ----
function phaseRowsData(report) {
  const by = rowsByPhase(report.rows);
  return by.map(list => list.map(r => ({
    k: r.k, label: r.label, flag: !!r.flag, status: r.status, value: r.value,
    unit: r.unit, valueText: fmtValue(r), rangeText: fmtRange(r),
    say: sayFor(r), sign: signNote(r)
  })));
}

function phaseRowHtml(r, bad) {
  const st = r.status;
  const cls = st === "ok" ? "ok" : st === "edge" ? "edge" : (st === "low" || st === "high") ? "bad" : "na";
  const txt = st === "ok" ? "기준 안" : st === "edge" ? "경계" : st === "low" ? "낮음" : st === "high" ? "높음" : st === "ref" ? "측정 참고" : "측정 불가";
  const vl = valueLine({ k: r.k, value: r.value, unit: r.unit, dec: r.dec, lo: r.lo, hi: r.hi, status: r.status });
  return "<div class=\"phase-row" + (bad ? " bad" : "") + "\">" +
    "<div class=\"phase-row-top\"><b>" + escapeHtml(r.label) + "</b><span class=\"tag " + cls + "\">" + txt + "</span></div>" +
    "<div class=\"phase-vals\">" + escapeHtml(vl) + "</div>" +
    "<div class=\"phase-say\">" + escapeHtml(sayFor(r)) + "</div></div>";
}

let shownPhaseSig = "";
function renderPhaseCard(k, force) {
  const card = $("phaseCard"), body = $("phaseBody");
  if (!card || !body || !state.report) return;
  const ph = Math.max(0, Math.min(6, k | 0));
  const by = rowsByPhase(state.report.rows);
  const list = by[ph] || [];
  const flags = flagCount(list);
  const sig = [ph, state.stroke, state.candidate, list.map(r => r.k + ":" + (r.flag ? 1 : 0) + ":" + Math.round((r.status === "na" || r.status === "ref" ? -99 : r.value) * 100)).join(",")].join("|");
  if (!force && sig === shownPhaseSig) return;
  shownPhaseSig = sig;
  $("phaseNow").textContent = (ph + 1) + "/7 · " + phaseLabel(ph, state.stroke);
  const pf = $("phaseFlag");
  // 2026-12-23: 지표가 없는 단계(준비 단계 등)는 빈 '지표 없음' 카드를 띄우지 않고 통째로 숨긴다.
  if (!list.length) {
    card.hidden = true;
    pf.textContent = "";
    pf.classList.remove("bad");
    body.innerHTML = "";
    return;
  }
  pf.textContent = flags ? "문제 " + flags + "개" : "기준 안";
  pf.classList.toggle("bad", flags > 0);
  card.hidden = false;
  const det = $("phaseDetails");
  if (flags > 0 && det) det.open = true; // 문제 있는 단계로 오면 그대로 펼친다
  body.innerHTML = (flags ? "" : "<div class=\"phase-ok\">이 단계는 기준 안입니다</div>") +
    list.map(r => phaseRowHtml(r, !!r.flag)).join("");
}

function drawView() {
  if (player) player.render();
}

// ---- 기록 ----
function fmtDate(ts) {
  const d = new Date(ts);
  const p = n => (n < 10 ? "0" : "") + n;
  return (d.getMonth() + 1) + "." + p(d.getDate()) + " " + p(d.getHours()) + ":" + p(d.getMinutes());
}
function renderHistory() {
  const list = listRecords();
  const el = $("historyList");
  if (!list.length) {
    el.innerHTML = "<p class=\"empty\">아직 기록이 없어요. 첫 영상을 분석해 보세요.</p>";
    $("clearHist").hidden = true;
    return;
  }
  $("clearHist").hidden = false;
  el.innerHTML = list.slice(0, 20).map(rec => {
    let topTxt;
    if (rec.top) {
      const dec = rec.top.dec === undefined ? (rec.top.unit === "°" ? 0 : 2) : rec.top.dec;
      const u = rec.top.unit === "°" ? "°" : " 몸통길이";
      topTxt = "원포인트: " + escapeHtml(rec.top.label) + " (" + fmtVal(rec.top.value, dec) + u + ")";
    } else topTxt = "원포인트: 기준 범위 안";
    return "<div class=\"hist-item\">" +
      "<div class=\"hist-left\"><div class=\"hist-date\">" + fmtDate(rec.ts) + "</div>" +
      "<div class=\"hist-main\"><b>" + escapeHtml(rec.strokeLabel || rec.stroke) + "</b> · " + (rec.hand === "L" ? "왼손" : "오른손") + "</div>" +
      "<div class=\"hist-top\">" + topTxt + (rec.adjusted ? " · 보정" : "") +
      (rec.swingCount > 1 ? " · 스윙 " + rec.swingPick + "/" + rec.swingCount : "") +
      (rec.detectPct !== undefined && rec.detectPct < 70 ? " · 검출 " + rec.detectPct + "%" : "") + "</div></div>" +
      "<div class=\"hist-score\">" + rec.score + "</div></div>";
  }).join("");
}

function doSave() {
  if (!state.report) return;
  const rec = makeRecord();
  if (state.recordKey) {
    rec.ts = (function () { try { const old = JSON.parse(localStorage.getItem(state.recordKey)); return old && old.ts ? old.ts : rec.ts; } catch (e) { return rec.ts; } })();
    updateRecord(state.recordKey, rec);
  } else {
    state.recordKey = saveRecord(rec);
  }
  $("saveNote").textContent = "저장됨 ✓";
  renderHistory();
}

// ---- 이벤트 ----
function bind() {
  document.querySelectorAll("#strokeButtons .stroke-btn").forEach(b => {
    b.addEventListener("click", () => {
      if (state.busy) return;
      const s = b.getAttribute("data-stroke");
      const grp = b.getAttribute("data-group");
      // 백핸드/발리는 세부 알약을 펼친다(이미 그 그룹이면 고른 세부를 유지)
      if (grp && strokeGroupOf(state.stroke) === grp) { syncStrokeUI(); return; }
      selectStroke(s);
    });
  });
  const subBox = $("strokeSub");
  if (subBox) subBox.addEventListener("click", e => {
    const b = e.target && e.target.closest ? e.target.closest("button[data-stroke]") : null;
    if (!b) return;
    selectStroke(b.getAttribute("data-stroke"));
  });
  document.querySelectorAll("#handSeg button").forEach(b => {
    b.addEventListener("click", () => {
      if (state.busy) return;
      const h = b.getAttribute("data-hand");
      if (h === state.hand) return;
      state.hand = h; writePref("hand", h); syncHandUI();
      if (state.frames) {
        state.impactOverride = null;
        state.candScores = {};
        if (recomputeAll({ candidate: null })) {
          if ((state.candidates || []).length > 1) autoAnalyzeEach();
          state.recordKey = saveRecord(makeRecord());
          $("resultSection").hidden = false;
          renderAll(false); renderHistory();
        }
      }
    });
  });
  $("fileInput").addEventListener("change", onFilePicked);
  $("runBtn").addEventListener("click", runAnalysis);
  if ($("runCancel")) $("runCancel").addEventListener("click", cancelAnalysis);
  $("blockPickBtn").addEventListener("click", () => {
    try { $("fileInput").click(); } catch (e) { /* ignore */ }
  });
  $("pickAllBtn").addEventListener("click", analyzeEach);
  if ($("refTabStd")) $("refTabStd").addEventListener("click", () => setRefTab("std"));
  if ($("refTabPexels")) $("refTabPexels").addEventListener("click", () => setRefTab("pexels"));

  const impEl = $("impactSlider");
  impEl.addEventListener("input", () => {
    const i = parseInt(impEl.value, 10);
    if (state.frames && state.frames[i]) $("impactTime").textContent = state.frames[i].t.toFixed(2) + "초";
  });
  impEl.addEventListener("change", () => {
    if (!state.frames) return;
    const i = parseInt(impEl.value, 10);
    if (recomputeAll({ impOverride: i === state.analysis.impAuto ? null : i })) {
      syncCandidateSummary();
      renderAll(true, { keepDir: true });
    }
  });
  $("resetImpact").addEventListener("click", () => {
    const res = resetImpactAuto();
    if (res && player && player.goPhase) player.goPhase(4);
  });
  $("saveBtn").addEventListener("click", doSave);
  $("clearHist").addEventListener("click", () => {
    clearRecords(); renderHistory();
  });
  $("newBtn").addEventListener("click", () => {
    invalidateAnalysis();
    state.file = null; state.video = null;
    $("fileInput").value = ""; $("fileText").textContent = "영상 선택"; $("fileSub").textContent = "휴대폰 갤러리에서 고르기";
    $("fileMsg").textContent = ""; $("runBtn").disabled = true;
    $("resultSection").hidden = true;
    try { window.scrollTo({ top: 0, behavior: "smooth" }); } catch (e) { window.scrollTo(0, 0); }
  });
  window.addEventListener("resize", () => {
    if (state.analysis && !$("resultSection").hidden) drawView();
  });
  if (mqWide) {
    if (mqWide.addEventListener) mqWide.addEventListener("change", syncWide);
    else if (mqWide.addListener) mqWide.addListener(syncWide);
  }
}

async function boot() {
  syncWide();
  initPrefs();
  // 1.4: 실측 표준 모션(사람 몸에서 추출) 로드 — 실패하면 합성 표준으로 물러난다(배지가 합성으로 표시됨)
  try { await loadMeasuredMotion("./standard_motion.json"); } catch (e) { /* 합성 폴백 */ }
  player = createPlayer();
  if (player && player.setPhaseListener) player.setPhaseListener(k => renderPhaseCard(k, false));
  if (player && player.setAnchorHandler) player.setAnchorHandler(t => applyImpactTime(t));
  if (player && player.setAnchorResetHandler) player.setAnchorResetHandler(() => resetImpactAuto());
  bind();
  renderHistory();
  $("stdBadgeTop").textContent = badgeOf(state.stroke);
  $("stdBadgeTop").classList.toggle("synth", motionSourceOf(state.stroke) !== "measured");
  $("limitSynth").textContent = limitOf(state.stroke);
}

// 자동 검증용 창(화면에는 보이지 않는다). 검증 스크립트가 미리 뽑은 포즈 시계열을 넣어
// 미디어파이프 없이도 후보·검출률·지터 경로를 확인할 수 있게 한다. 개인 영상·좌표는 앱 자산에 넣지 않는다.
window.__swingTest = {
  loadFrames(frames, W, H, opts) {
    const o = opts || {};
    const dt = frames.length > 1 ? (frames[1].t - frames[0].t) : 1 / 15;
    const dur = frames.length ? frames[frames.length - 1].t + dt : 0;
    state.rawFrames = frames;
    state.frames = smoothFrames(frames);
    state.W = W; state.H = H; state.fps = o.fps || Math.round(1 / Math.max(1e-6, dt));
    state.duration = dur; state.model = "full";
    if (o.stroke && STANDARD[o.stroke]) { state.stroke = o.stroke; syncStrokeUI(); }
    if (o.hand === "L" || o.hand === "R") { state.hand = o.hand; syncHandUI(); }
    state.file = { name: o.name || "test.mp4" };
    state.video = { url: o.videoUrl || "", duration: dur, width: W, height: H };
    state.impactOverride = null; state.candidate = 0; state.candScores = {}; state.candWins = {}; state.autoAnalyzed = 0;
    state.coarseFps = state.fps; state.refined = o.refined || null;
    const ok = recomputeAll({ candidate: null });
    if (ok) {
      if ((state.candidates || []).length > 1) autoAnalyzeEach();
      state.recordKey = null;
      $("resultSection").hidden = false;
      renderAll(false);
    }
    return this.state();
  },
  state() {
    const a = state.analysis;
    return {
      stroke: state.stroke, hand: state.hand, model: state.model, fps: state.fps, duration: state.duration,
      W: state.W, H: state.H, blocked: $("detectBlock").hidden === false,
      fileDur: state.video ? state.video.duration : null, fileW: state.video ? state.video.width : null,
      fileH: state.video ? state.video.height : null, precise: true,
      detection: state.detection, candidates: state.candidates, candidate: state.candidate,
      candScores: state.candScores, candWins: state.candWins, autoAnalyzed: state.autoAnalyzed,
      coarseFps: state.coarseFps, refined: state.refined, multi: (state.candidates || []).length > 1,
      imp: a ? a.imp : null, impAuto: a ? a.impAuto : null, tImpact: a ? a.tImpact : null,
      confidence: a ? a.confidence : null, score: state.report ? state.report.score : null,
      frames: state.frames ? state.frames.length : 0, rawFrames: state.rawFrames ? state.rawFrames.length : 0
    };
  },
  pickBar: () => {
    const card = $("pickCard");
    return {
      hidden: card ? card.hidden : null,
      count: $("pickCount") ? $("pickCount").textContent : "",
      status: $("pickStatus") ? $("pickStatus").textContent : "",
      note: $("pickNote") ? $("pickNote").textContent : "",
      chips: Array.from(document.querySelectorAll("#pickList .pick-item")).map(b => ({
        k: parseInt(b.getAttribute("data-k"), 10), text: b.textContent.replace(/\s+/g, " ").trim(),
        t: b.querySelector(".pick-t") ? b.querySelector(".pick-t").textContent : "",
        on: b.classList.contains("on"), pressed: b.getAttribute("aria-pressed")
      }))
    };
  },
  pickBarRect: () => { const c = $("pickCard"); if (!c) return null; const r = c.getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), h: Math.round(r.height), w: Math.round(r.width) }; },
  values: () => state.values,
  report: () => state.report,
  framesData: () => state.frames,
  specs: (stroke) => (STANDARD[stroke] || {}).specs,
  smoothFrames: (frames) => smoothFrames(frames),
  preciseEstimate: (dur) => preciseEstimate(dur),
  analyzeEach: () => analyzeEach(),
  selectCandidate: (k) => selectCandidate(k),
  applyImpactTime: (t) => applyImpactTime(t),
  resetImpactAuto: () => resetImpactAuto(),
  impactInfo: () => {
    const a = state.analysis;
    return a ? { imp: a.imp, impAuto: a.impAuto, impScorePeak: a.impScorePeak, tImpact: a.tImpact,
      autoT: state.frames[a.impAuto] ? state.frames[a.impAuto].t : null,
      manual: state.impactOverride !== null, candidate: state.candidate } : null;
  },
  warp: () => (player && player.warp ? player.warp() : null),
  warpAudit: (steps) => (player && player.warpAudit ? player.warpAudit(steps) : null),
  metricPhase: (k) => phaseOfMetric(k),
  phaseState: () => {
    const q = sel => document.querySelector(sel);
    const rows = state.report ? state.report.rows : [];
    const by = rowsByPhase(rows);
    return {
      now: q("#phaseNow") ? q("#phaseNow").textContent : "",
      flag: q("#phaseFlag") ? q("#phaseFlag").textContent : "",
      open: q("#phaseDetails") ? q("#phaseDetails").open : null,
      okLine: q("#phaseBody .phase-ok") ? q("#phaseBody .phase-ok").textContent : "",
      rows: Array.from(document.querySelectorAll("#phaseBody .phase-row")).map(d => ({
        label: d.querySelector("b") ? d.querySelector("b").textContent : "",
        tag: d.querySelector(".tag") ? d.querySelector(".tag").textContent : "",
        vals: d.querySelector(".phase-vals") ? d.querySelector(".phase-vals").textContent : "",
        say: d.querySelector(".phase-say") ? d.querySelector(".phase-say").textContent : "",
        bad: d.classList.contains("bad")
      })),
      badges: Array.from(document.querySelectorAll("#phaseChips .cmp-chip")).map(b => ({
        k: parseInt(b.getAttribute("data-k"), 10),
        n: b.querySelector(".chip-flag") ? parseInt(b.querySelector(".chip-flag").textContent, 10) : 0,
        ok: !!b.querySelector(".chip-ok"),
        title: b.getAttribute("title") || ""
      })),
      perPhase: by.map((list, k) => ({ k: k, keys: list.map(r => r.k), labels: list.map(r => r.label), flags: list.filter(r => r.flag).length })),
      totalFlags: rows.filter(r => r.flag).length
    };
  }
};

function bootFailed(e) {
  // 부팅 실패도 조용히 죽지 않는다
  const el = document.getElementById("bootError");
  if (el) { el.hidden = false; el.querySelector("pre").textContent = String(e && e.stack ? e.stack : e); }
}
try {
  const r = boot();
  if (r && typeof r.catch === "function") r.catch(bootFailed);
} catch (e) { bootFailed(e); throw e; }
