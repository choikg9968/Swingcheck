// 스윙 체크 웹 — '안 맞아요 · 제보' 1탭 피드백 버튼 (분석 › 표준 vs 내 스윙 화면)
// 서버 없이 GitHub Issue 미리 채우기 URL 을 만든다:
//   https://github.com/choikg9968/Swingcheck/issues/new?title=...&body=...
// 담기는 값: 선택한 스윙 · 현재 프레임(ms) · 단계 · 뷰포트 크기 · user-agent · 실행 환경
const REPO_ISSUE_NEW = "https://github.com/choikg9968/Swingcheck/issues/new";
const APP_LABEL_FALLBACK = "SwingCheck 3.12.1 (웹 PWA)";
// 버전 문구는 화면의 단일 출처(index.html #myVersion, 예: "SwingCheck 3.12.1 · Tennis-MoCap CC BY-SA 3.0")에서 읽는다 — 하드코딩 드리프트 방지
function appLabel() {
  try {
    const el = typeof document !== "undefined" ? document.getElementById("myVersion") : null;
    const txt = el ? String(el.textContent || "").trim() : "";
    const m = /^(SwingCheck\s+[0-9]+(?:\.[0-9]+)*)/.exec(txt);
    return (m ? m[1] : APP_LABEL_FALLBACK.replace(/\s*\(웹 PWA\)$/, "")) + " (웹 PWA)";
  } catch (e) { return APP_LABEL_FALLBACK; }
}
// 시각 표기: ISO(UTC) — 연도 4자리 고정 + 잘못된 기기 시계(예: 5자리 연도) 방어
function isoAt(d) {
  const t = d || new Date();
  const y = t.getUTCFullYear();
  if (!isFinite(t.getTime()) || y < 2020 || y > 2100) return new Date().toISOString();
  return t.toISOString();
}

function $(id) { return document.getElementById(id); }

function parseInt0(v) {
  const n = parseInt(String(v == null ? "" : v), 10);
  return isFinite(n) ? n : null;
}

function collectFields() {
  const st = (window.__swingTest && typeof window.__swingTest.state === "function") ? (window.__swingTest.state() || {}) : {};
  const cp = (window.__cmpPlayer && typeof window.__cmpPlayer.state === "function") ? (window.__cmpPlayer.state() || {}) : {};

  const strokeBadge = ($("strokeBadge") || {}).textContent || "";
  const strokeLabel = strokeBadge.replace(/\s*·\s*(왼손|오른손)\s*$/, "").trim() || ($("strokeNow") || {}).textContent || st.stroke || "";
  const hand = st.hand === "L" ? "왼손" : (st.hand === "R" ? "오른손" : "");
  const strokeId = st.stroke || "";

  // 현재 프레임(ms) — 비교 플레이어 타임라인 시각(tVideo, 초) 기준. 없으면 현재 포즈 프레임 시각.
  let curMs = null;
  let frameT = null;
  if (typeof cp.tVideo === "number" && isFinite(cp.tVideo)) { curMs = Math.round(cp.tVideo * 1000); frameT = cp.tVideo; }
  else if (typeof cp.myFrameT === "number" && isFinite(cp.myFrameT)) { curMs = Math.round(cp.myFrameT * 1000); frameT = cp.myFrameT; }
  const frameIdx = (typeof cp.myFrameIdx === "number" && cp.myFrameIdx >= 0) ? cp.myFrameIdx : null;
  const progressPct = (typeof cp.p === "number") ? Math.round(cp.p * 100) : parseInt0((($("cmpReadout") || {}).textContent || "").replace(/[^0-9]/g, ""));

  // 단계 — 비교 플레이어의 7단계 라벨(phaseK + 1 / 7) 또는 화면 문구에서 파싱
  let stage = cp.phaseLabel || "";
  let stageNo = (typeof cp.phaseK === "number") ? cp.phaseK + 1 : null;
  if (!stage) {
    const pn = (($("cmpPhaseName") || {}).textContent || "").trim();   // "3/7 · 테이크백 · 0.42초"
    const m = /^(\d+)\s*\/\s*7\s*·\s*([^·]+)/.exec(pn);
    if (m) { stageNo = parseInt0(m[1]); stage = m[2].trim(); }
  }
  const phaseLine = (($("cmpPhaseName") || {}).textContent || "").trim();

  const vp = {
    w: window.innerWidth || 0,
    h: window.innerHeight || 0,
    dpr: window.devicePixelRatio || 1,
    sw: document.documentElement ? document.documentElement.scrollWidth : 0
  };
  return {
    strokeLabel: strokeLabel,
    strokeId: strokeId,
    hand: hand,
    frameMs: curMs,
    frameT: frameT,
    frameIdx: frameIdx,
    stage: stage,
    stageNo: stageNo,
    phaseLine: phaseLine,
    progressPct: progressPct,
    viewport: vp.w + "×" + vp.h + " @" + vp.dpr + "x",
    vp: vp,
    ua: navigator.userAgent || "",
    url: location.href,
    at: isoAt(new Date())
  };
}

function buildTitle(f) {
  const st = f.strokeLabel || f.strokeId || "스윙";
  const ph = f.stage ? (f.stageNo ? f.stageNo + "/7 " + f.stage : f.stage) : "단계 –";
  const ms = f.frameMs != null ? f.frameMs + "ms" : "–";
  return "[안 맞아요] " + st + " · " + ph + " · " + ms;
}

function buildBody(f) {
  return [
    "### 무엇이 안 맞나요?",
    "<!-- 어떤 수치·동작이 실제와 다른지 한 줄로 적어 주세요 (예: 라켓 헤드가 위로 꺾여 보임) -->",
    "",
    "",
    "### 자동 기록",
    "- 선택한 스윙: " + (f.strokeLabel || "–") + (f.strokeId ? " (" + f.strokeId + (f.hand ? " · " + f.hand : "") + ")" : ""),
    "- 현재 프레임: " + (f.frameMs != null ? f.frameMs + " ms" + (f.frameT != null ? " (t=" + f.frameT.toFixed(2) + "s" + (f.frameIdx != null ? ", 프레임 #" + f.frameIdx : "") + ")" : "") : "–"),
    "- 단계: " + (f.stage || "–") + (f.stageNo ? " (" + f.stageNo + "/7)" : "") + (f.phaseLine ? " · 화면: " + f.phaseLine : ""),
    "- 진행률: " + (f.progressPct != null ? f.progressPct + "%" : "–"),
    "- 뷰포트: " + f.viewport + " (scrollWidth " + f.vp.sw + ")",
    "- User-Agent: " + f.ua,
    "- 앱: " + appLabel() + " · " + f.url,
    "- 시각: " + f.at
  ].join("\n");
}

function buildIssueUrl() {
  const f = collectFields();
  const u = new URL(REPO_ISSUE_NEW);
  u.searchParams.set("title", buildTitle(f));
  u.searchParams.set("body", buildBody(f));
  return { url: u.href, title: buildTitle(f), body: buildBody(f), fields: f };
}

function refreshHref() {
  const a = $("fbReportBtn");
  if (!a) return;
  try { a.setAttribute("href", buildIssueUrl().url); } catch (e) { /* URL 생성 실패 시 기본 링크 유지 */ }
}

function init() {
  const a = $("fbReportBtn");
  if (!a) return;
  // 클릭 직전에 현재 프레임·단계로 URL을 갱신해 새 탭으로 GitHub 이슈 작성 화면을 연다
  a.addEventListener("click", () => { refreshHref(); });
  a.addEventListener("pointerdown", refreshHref);
  a.addEventListener("focus", refreshHref);
  a.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") refreshHref(); });
  // 결과가 새로 그려질 때마다 href를 미리 맞춰 둔다(길게 눌러 링크 확인해도 최신)
  const sec = $("resultSection");
  if (sec && window.MutationObserver) {
    try {
      const mo = new MutationObserver(() => { if (!sec.hidden) refreshHref(); });
      mo.observe(sec, { attributes: true, attributeFilter: ["hidden"] });
    } catch (e) { /* ignore */ }
  }
  refreshHref();
}

window.__fbTest = {
  collectFields: collectFields,
  buildTitle: buildTitle,
  buildBody: buildBody,
  buildIssueUrl: buildIssueUrl,
  refreshHref: refreshHref,
  repoIssueNew: REPO_ISSUE_NEW
};

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
else init();
