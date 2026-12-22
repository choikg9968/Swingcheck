// 스윙 체크 2.2 — 경기 분석 화면(UI 글루).
//  1단계: 긴 영상을 작은 해상도·저fps로 훑어 움직임 에너지 → 랠리 후보 구간
//  2단계: 고른 구간만 MediaPipe Pose로 10fps 정밀 분석 → 발 위치 → 홈그래피 → 지표·태그·조언
//  2.4: 후보 칩 탭/‘선택 구간 바로 분석’ → 코트 4점 없이 즉시 화면 상대 좌표(%)로 2단계 실행 → 결과 직행.
//       코트 4점 캘리브레이션(실제 m 변환)은 접힌 아코디언(선택)으로 내리고, 원할 때 ‘미터(m)로 재계산’.
//       후보는 긴 랠리 TOP 10 그리드 + ‘전체 N개 보기’ 토글, 자동 선택은 4초 이상 최고 점수 랠리.
//       모델 기본(빠름)/정밀(풀) 토글 + 발 검출 실패 시 원클릭 재시도 버튼.
// 2.5: 1단계 스캔 600초 초과 영상 0.5fps(최대 500샘플) · seek 1개 실패는 건너뛰고 계속(연속 5회일 때만 중단, 요약에 '건너뜀 N개')
// 2.6: 결과 최상단 '코치 총평'(✅ 좋은 점 / ⚠️ 나쁜 점 / 🎯 다음 연습 포인트) + '분석 대상: 가까운 선수 1명' + 발 검출률 <40% 경고·정밀 재분석 버튼,
//       기존 숫자 타일은 '상세 수치 보기' 토글로 접기(기본 접힘).
// 2.7: '상황별 코칭' — 집중 보기(영상 바로 아래)와 결과 화면에 가로 스크롤 상황 칩 8종 + 득점/실점 토글.
//       칩을 탭하면 '측정된 내 발 데이터 + 전술 정석(tactics_data.js)'을 합친 코칭 카드 표시 · 이 순간 메모 저장(타임라인 핀·요약과 함께 localStorage)
//       + 영상 없이도 8종을 펼쳐 보는 '전술 가이드' 시트. 공·상대 자동 인식은 하지 않는다(사용자가 순간을 보고 탭).
// 2.8: '자동 해설 스토리' — 분석이 끝나면 버튼 없이 바로 '🎙 자동 해설'(헤드라인 · 시간순 장면 · 결론/드릴) +
//       집중 보기 자동 시작 시각 = 첫 번째 이동 태그 시각 · '‹ 이전 장면 / 다음 장면 ›' · 결과 코치 총평 안 '장면별 타임라인 해설'.
//       1단계 스캔 후보는 앞쪽 3초 여유(서브 준비 구간) 포함 · 최대 30초 유지. 상단 정체성 한 줄 압축.
// 단일 카메라라 공·상대는 판정하지 않는다(화면 배지에 항상 표시).
import {
  COURT, courtWidth, courtCorners, computeHomography, makeTopView, courtLines, singlesLines,
  buildTrack, smoothTrack, computeMetrics, tagMovement, coachAdvice, coachSummary, adviceForTag, TAG_META,
  buildCommentary,
  rgbaToGray, frameDiff, segmentsFromEnergy, homeLabel, refNote, homePosition
} from "./match_analysis.js";
import { SITUATIONS, SITUATION_IDS, situationById, buildLiveLine, verdictLabel, TACTICS_PRINCIPLE } from "./tactics.js";
import { probeVideo, extractRange, seekVideo } from "./pose.js";
import { listMatchRecords, saveMatchRecord, removeMatchRecord, clearMatchRecords, updateRecord } from "./store.js";

const $ = id => document.getElementById(id);
const MAX_DUR = 1200;   // 2.3: 20분 (600 → 1200, 9~20분 경기 영상 대응)
const MIN_DUR = 1.5;
const MAX_SEG = 30;    // 정밀 분석 구간 상한(초)
const SCAN_WIDTH = 320; // 1단계 스캔 캔버스 최대 변(px)
const RUN_FPS = 10;     // 2단계 샘플링(발열 고려 15fps 상한 안)

const S = {
  file: null, info: null, url: "", work: null,
  name: "", sizeBytes: 0, mime: "", native: false,
  scan: null, scanFps: 2,
  sel: { t0: 0, t1: 0 }, calibDirty: false,
  calib: { pts: [], mode: "doubles", side: "deuce", t: 0, drag: -1 },
  result: null, track: null,
  busy: false, scanCancel: false, runCancel: false,
  playing: false, curT: 0, raf: 0,
  savedOnly: false, recordKey: null, tagSel: -1,
  model: "lite", candExpanded: false, focusOpen: false,   // 2.4: 기본(빠름) 모델 · 전체 후보 펼침 · 집중 보기 전체 화면
  seekTimeoutMs: 0,  // 2.5: 0 이면 pose.js 기본 12000ms — 자동 검증에서만 짧게 조절
  focusTouched: false,   // 2.8: 집중 보기에서 사용자가 시각을 옮겼는지(로드 직후 자동 시작 시각 재고정용)
  metricsOpen: false, coachResult: null,  // 2.6: 상세 수치 펼침(기본 접힘) · 마지막 코치 총평
  // 2.7: 상황별 코칭 상태 — 선택한 상황, 득점/실점, 카드 열림, 순간 메모, 출처 펼침, 가이드 시트
  tac: { sel: null, verdict: "win", cardOpen: false, memos: [], srcOpen: false, guideOpen: false },
  // 2.8: 자동 해설 상태 — 분석 결과에서 만든 해설 스토리(S.commentary), 펼침(기본 열림), 현재 장면 인덱스
  commentary: null, auto: { open: true, sel: -1 }, focusSceneSel: -1
};
const FRONT_PAD = 3.0;   // 2.8: 1단계 스캔 후보 앞쪽 여유(초) — 서브 준비 구간 포함
// 2.8: 상단 한 줄 정체성 — 가까운 선수 1명 · 발 움직임 N장면 해설 (공 추적 미포함)
function identityLine(n) { return "가까운 선수 1명 · 발 움직임 " + (Number(n) || 0) + "장면 해설 (공 추적 미포함)"; }
// 2.8: 집중 보기 자동 시작 시각 = 첫 번째 이동 태그 시각(태그가 0개일 때만 t0)
function autoStartTime(r) {
  if (!r) return 0;
  const segs = (r.tags && r.tags.segments) || [];
  const t = segs.length ? segs[0].t0 : r.t0;
  return Math.max(r.t0, Math.min(r.t1, t));
}
let courtStatic = null; // 탑뷰 정적 레이어(코트·히트맵·궤적) 캐시

function esc(s) {
  return String(s === undefined || s === null ? "" : s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
function r1(v) { return Math.round(v * 10) / 10; }
function fmtLen(v, cal) { return r1(v).toFixed(1) + (cal ? " m" : " %"); }
function fmtSpd(v, cal) { return r1(v).toFixed(1) + (cal ? " m/s" : " %/s"); }
function rm(a, b) { return Math.round(a / b * 10) / 10; }

// ── 파일 선택 ───────────────────────────────────────────────────────────────
let probeSeq = 0;
function setFileMsg(t, bad) {
  $("mtFileMsg").textContent = t || "";
  $("mtFileMsg").className = "msg" + (bad ? " bad" : "");
}
function badFileMsg(t) {
  setFileMsg(t, true);
  $("mtFileText").textContent = "영상 선택";
  $("mtFileSub").textContent = "다른 영상을 골라 주세요";
  $("mtScanBtn").disabled = true;
}
// 2.3: 실패 원인을 캡처해서 그대로 보낼 수 있도록 한 줄 진단(files · MB · MIME · 경로 · error.code)
function fmtMb(bytes) {
  return bytes > 0 ? (Math.round(bytes / 1048576) + " MB") : "용량 미상";
}
function showDiag(text, which) {
  const ids = which === "run" ? ["mtRunDiag"] : ["mtDiag"];
  ids.forEach(id => {
    const el = $(id);
    if (!el) return;
    el.textContent = text || "";
    el.hidden = !text;
  });
}
function hideDiagAll() {
  ["mtDiag", "mtRunDiag"].forEach(id => { const el = $(id); if (el) { el.textContent = ""; el.hidden = true; } });
}
const VIDEO_ERR_LABEL = { 1: "ABORTED 중단", 2: "NETWORK 네트워크/읽기 오류", 3: "DECODE 디코드 오류", 4: "SRC_NOT_SUPPORTED 미지원 형식/코덱" };
const CODEC_HINT = "이 기기 WebView가 영상 코덱(예: HEVC/H.265 · HDR10+ · MOV 등)을 못 읽는 경우일 수 있어요. 갤러리 편집기에서 '해상도 줄이기/호환 mp4(H.264)'로 저장해 다시 올려 보세요.";
function diagLine(step, name, bytes, mime, native, e) {
  const code = (e && typeof e.videoCode === "number" && e.videoCode > 0) ? e.videoCode : null;
  return "진단 · " + step + " · 파일 " + (name || "이름 미상") + " (" + fmtMb(bytes) + ")" +
    " · MIME " + (mime || "비어 있음") +
    " · 경로 " + (native ? "native 206" : "blob") +
    " · error.code " + (code !== null ? code + " " + (VIDEO_ERR_LABEL[code] || "") : "없음");
}
function diagBlock(step, name, bytes, mime, native, e) {
  const code = e && e.videoCode;
  return diagLine(step, name, bytes, mime, native, e) + ((code === 3 || code === 4) ? "\n" + CODEC_HINT : "");
}
// 2.3: 안드로이드 앱의 window.SwingVideo — 네이티브 206 스트리밍 URL
function nativeVideoInfo() {
  try {
    if (!window.SwingVideo || typeof window.SwingVideo.getPickedVideoInfo !== "function") return null;
    const raw = window.SwingVideo.getPickedVideoInfo();
    if (!raw) return null;
    const o = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (!o || !o.ok || !o.url) return null;
    return o;
  } catch (e) { return null; }
}
function clearNativeVideo() {
  try { if (window.SwingVideo && typeof window.SwingVideo.clearPickedVideo === "function") window.SwingVideo.clearPickedVideo(); } catch (e) { /* ignore */ }
}
function revokeIfBlob(url) {
  if (url && typeof url === "string" && url.indexOf("blob:") === 0) {
    try { URL.revokeObjectURL(url); } catch (e) { /* ignore */ }
  }
}
// 2.5: 600초(10분) 초과 영상은 0.5fps·최대 500샘플(간격을 전체 길이에 균등 배분)
//      → 1000초 영상의 HTTP 206 seek 가 1000회 → 500회로 절반(2배 빠름)
function scanFpsFor(d) {
  if (d > 600) {
    const n = Math.max(3, Math.min(500, Math.floor(d * 0.5)));
    return n / Math.max(1, d);
  }
  return Math.max(1, Math.min(3, 450 / Math.max(1, d)));
}
function scanEstimate(d, fps) {
  const n = Math.max(3, Math.floor(d * fps));
  const s = Math.max(2, Math.round(n * 0.09));
  return s >= 60 ? "약 " + Math.round(s / 60) + "분" : "약 " + s + "초";
}
function resetAll() {
  pausePlay();
  S.scanCancel = true; S.runCancel = true;
  revokeIfBlob(S.url);
  if (S.work) { try { S.work.removeAttribute("src"); S.work.load(); } catch (e) { /* ignore */ } }
  const v = $("mtVideo");
  if (v) { try { v.pause(); } catch (e) { /* ignore */ } try { v.removeAttribute("src"); v.load(); } catch (e) { /* ignore */ } }
  S.file = null; S.info = null; S.url = ""; S.scan = null; S.sel = { t0: 0, t1: 0 };
  S.name = ""; S.sizeBytes = 0; S.mime = ""; S.native = false;
  S.calib = { pts: [], mode: S.calib.mode || "doubles", side: S.calib.side || "deuce", t: 0, drag: -1 };
  S.result = null; S.track = null; courtStatic = null; S.busy = false; S.curT = 0;
  S.savedOnly = false; S.recordKey = null; S.tagSel = -1;
  S.metricsOpen = false; S.coachResult = null;
  S.tac.sel = null; S.tac.cardOpen = false; S.tac.verdict = "win"; S.tac.memos = []; S.tac.srcOpen = false;
  S.commentary = null; S.auto.open = true; S.auto.sel = -1;
  $("mtScanProg").hidden = true; $("mtRunProg").hidden = true;
  $("mtSegmentCard").hidden = true; $("mtResult").hidden = true;
  const accR = $("mtCalibAcc"); if (accR) accR.open = false;
  S.candExpanded = false; S.lastFail = null;
  if (S.focusOpen) closeFocus(true);
  hideFailHelp(); setModel("lite");
  $("mtScanBtn").disabled = true; $("mtScanEst").textContent = "–";
  $("mtRunMsg").textContent = ""; $("mtRunMsg").className = "msg";
  $("mtFileMsg").textContent = ""; $("mtFileMsg").className = "msg";
  hideDiagAll();
  $("mtVideo").hidden = false; $("mtSavedNote").hidden = true;
  $("mtSaveNote").textContent = "";
}

async function onFilePicked() {
  const inp = $("mtFileInput");
  const file = inp.files && inp.files[0];
  resetAll();
  // 2.3: 안드로이드 앱 안이면 window.SwingVideo.getPickedVideoInfo() 의 네이티브 206 스트리밍 URL 을 우선 사용
  const nv = nativeVideoInfo();
  if (!file && !nv) return;
  const seq = ++probeSeq;
  const nativeFirst = !!nv;
  const name = (nv && nv.name) || (file && file.name) || "선택한 영상";
  const sizeBytes = (nv && Number(nv.sizeBytes) > 0) ? Number(nv.sizeBytes) : ((file && file.size) ? file.size : 0);
  const mime = (nv && nv.mime) || (file && file.type) || "";
  S.name = name; S.sizeBytes = sizeBytes; S.mime = mime; S.native = nativeFirst;
  const big = sizeBytes >= 500 * 1048576;
  $("mtFileText").textContent = "확인 중…";
  $("mtFileSub").textContent = big ? ("대용량 영상(" + Math.round(sizeBytes / 1048576) + " MB) 확인 중…") : "길이·해상도 확인 중…";
  if (big) setFileMsg("대용량 영상(" + Math.round(sizeBytes / 1048576) + " MB) 확인 중…", false);
  let usedNative = nativeFirst;
  let lastErr = null;
  let info = null;
  try {
    // 1순위: 네이티브 206 스트리밍 URL (실패 시 blob 폴백)
    if (nativeFirst) {
      try {
        info = await probeVideo(nv.url);
        if (seq !== probeSeq) { return; }
      } catch (e1) {
        lastErr = e1;
        if (file) {
          try {
            const blobInfo = await probeVideo(file);
            if (seq !== probeSeq) { revokeIfBlob(blobInfo.url); return; }
            info = blobInfo; usedNative = false; lastErr = null;
          } catch (e2) { lastErr = e2; }
        }
      }
    } else if (file) {
      info = await probeVideo(file);
      if (seq !== probeSeq) { revokeIfBlob(info.url); return; }
    }
    if (!info) throw (lastErr || new Error("영상을 열지 못했어요."));
    if (!(info.duration > MIN_DUR)) {
      revokeIfBlob(info.url);
      badFileMsg("영상이 너무 짧아요(" + (info.duration || 0).toFixed(1) + "초). 2초 이상 경기 영상을 올려 주세요.");
      showDiag(diagLine("파일 확인", name, sizeBytes, mime, usedNative, null));
      return;
    }
    if (info.duration > MAX_DUR) {
      revokeIfBlob(info.url);
      badFileMsg("영상이 " + info.duration.toFixed(0) + "초예요. 20분 이내 영상만 분석할 수 있어요. 나눠서 올려 주세요.");
      showDiag(diagLine("파일 확인", name, sizeBytes, mime, usedNative, null));
      return;
    }
    S.file = file || null; S.info = info; S.url = info.url; S.native = usedNative;
    S.scanFps = scanFpsFor(info.duration);
    $("mtFileText").textContent = name.length > 26 ? name.slice(0, 24) + "…" : name;
    $("mtFileSub").textContent = info.duration.toFixed(1) + "초 · " + (info.width || "?") + "×" + (info.height || "?") + " · 로컬 처리";
    $("mtScanEst").textContent = scanEstimate(info.duration, S.scanFps);
    $("mtScanBtn").disabled = false;
    setFileMsg("", false); hideDiagAll();
  } catch (e) {
    if (seq !== probeSeq) return;
    const emsg = (e && e.message) ? e.message : "영상을 열지 못했어요.";
    badFileMsg("파일 확인 실패 · " + name + " · " + fmtMb(sizeBytes) + " — " + emsg);
    showDiag(diagBlock("파일 확인", name, sizeBytes, mime, usedNative, e));
  }
}

// ── 1단계: 빠른 스캔 ────────────────────────────────────────────────────────
function setScanProgress(i, n) {
  $("mtScanBar").style.width = Math.round(i / n * 100) + "%";
  $("mtScanText").textContent = "1단계 빠른 스캔 " + Math.round(i / n * 100) + "% (" + i + "/" + n + " 샘플 · " + S.scanFps.toFixed(1) + "fps)";
}
async function runScan() {
  if (S.busy || !S.info) return;
  S.busy = true; S.scanCancel = false;
  $("mtScanBtn").disabled = true; $("mtScanProg").hidden = false; $("mtSegmentCard").hidden = true;
  const accS = $("mtCalibAcc"); if (accS) accS.open = false;
  $("mtResult").hidden = true;
  hideFailHelp();
  $("mtFileMsg").textContent = ""; $("mtFileMsg").className = "msg";
  showDiag("");
  let work;
  try {
    work = $("mtWorkVideo");
    S.work = work;
    // 2.3: 1단계 스캔도 URL.createObjectURL 이 아니라 S.url(네이티브 206 스트리밍 URL)을 그대로 재사용한다
    if (work.getAttribute("src") !== S.url) work.src = S.url;
    await new Promise((res, rej) => {
      if (work.readyState >= 1 && work.duration > 0) { res(); return; }
      const to = setTimeout(() => rej(new Error("영상을 여는 시간이 초과됐어요.")), 15000);
      work.onloadedmetadata = () => { clearTimeout(to); res(); };
      work.onerror = () => { clearTimeout(to); rej(new Error("영상을 열 수 없어요.")); };
    });
    const D = S.info.duration, fps = S.scanFps;
    const vw = S.info.width || 1280, vh = S.info.height || 720;
    const aspect = vw / Math.max(1, vh);
    const cw = aspect >= 1 ? SCAN_WIDTH : Math.max(2, Math.round(SCAN_WIDTH * aspect));
    const chh = aspect >= 1 ? Math.max(2, Math.round(SCAN_WIDTH / aspect)) : SCAN_WIDTH;
    const cv = document.createElement("canvas"); cv.width = cw; cv.height = chh;
    const cx = cv.getContext("2d", { willReadFrequently: true });
    const n = D > 600 ? Math.max(3, Math.min(500, Math.round(D * fps))) : Math.max(3, Math.floor(D * fps));
    const times = [], energies = [];
    let prev = null;
    let stopped = false, skipped = 0, consecFail = 0;
    for (let i = 0; i < n; i++) {
      if (S.scanCancel) { stopped = true; break; }
      const t = Math.min(D - 0.03, i / fps);
      try {
        await seekVideo(work, t, S.seekTimeoutMs ? { timeoutMs: S.seekTimeoutMs } : undefined);
      } catch (e) {
        // 2.5: 샘플 1개 seek 실패는 건너뛰고 계속 — 연속 5회 실패일 때만 전체 중단
        skipped++; consecFail++;
        const em = (e && e.message) ? e.message : String(e);
        if (consecFail >= 5) {
          throw new Error("영상 탐색(seek) 실패가 연속 5회 발생해 스캔을 중단했어요 — " + em);
        }
        if (i % 2 === 0 || i === n - 1) {
          setScanProgress(i + 1, n);
          await new Promise(r => setTimeout(r, 0));
        }
        continue;
      }
      consecFail = 0;
      cx.drawImage(work, 0, 0, cw, chh);
      const gray = rgbaToGray(cx.getImageData(0, 0, cw, chh).data);
      times.push(t);
      energies.push(prev ? frameDiff(prev, gray) : 0);
      prev = gray;
      if (i % 2 === 0 || i === n - 1) {
        setScanProgress(i + 1, n);
        await new Promise(r => setTimeout(r, 0));
      }
    }
    if (stopped) {
      $("mtScanProg").hidden = true; $("mtScanBtn").disabled = false; S.busy = false;
      $("mtFileMsg").textContent = "스캔을 취소했어요."; $("mtFileMsg").className = "msg";
      return;
    }
    if (times.length < 3) throw new Error("영상에서 읽어낸 샘플이 " + times.length + "개뿐이에요 (건너뜀 " + skipped + "개)");
    energies[0] = energies[1] || 0;
    // 2.8: 후보 앞쪽 3초 여유(서브 준비 구간 포함) · 최대 길이 30초 상한 유지
    const sc = segmentsFromEnergy(times, energies, { minDur: 1.0, gapSec: 0.9, pad: 0.25, frontPad: FRONT_PAD, maxDur: MAX_SEG });
    S.scan = { times: times, energies: energies, candidates: sc.candidates, threshold: sc.threshold, quiet: sc.quiet, smoothed: sc.smoothed, skipped: skipped, frontPad: FRONT_PAD };
    applyScanDefaults();
    $("mtScanProg").hidden = true;
    $("mtSegmentCard").hidden = false;
    renderScanCard();
    try { $("mtSegmentCard").scrollIntoView({ behavior: "smooth", block: "start" }); } catch (e) { /* ignore */ }
  } catch (e) {
    $("mtScanProg").hidden = true;
    const emsg = (e && e.message) ? e.message : String(e);
    setFileMsg("1단계 스캔 실패 · " + (S.name || "선택한 영상") + " · " + fmtMb(S.sizeBytes) + " — " + emsg, true);
    showDiag(diagBlock("1단계 스캔", S.name, S.sizeBytes, S.mime, S.native, e));
  } finally {
    S.busy = false; $("mtScanBtn").disabled = !S.info;
  }
}
// 2.4: 후보 점수 — 길이 + 움직임(평균 에너지) 종합
function candScore(c) {
  const dur = Math.max(0, c.dur || 0);
  const mean = Math.max(0, c.mean || 0);
  return dur * (1 + Math.min(mean, 10) / 10 * 0.6);
}
// 4초 이상 → 3초 이상 → 그 외 (같은 무리 안에서는 점수 내림차순, 동점은 시간순)
function candBucket(c) { return c.dur >= 4 ? 0 : (c.dur >= 3 ? 1 : 2); }
function rankCandidates(cands) {
  return (cands || []).map((c, i) => ({ i: i, c: c, score: candScore(c) }))
    .sort((a, b) => {
      const ba = candBucket(a.c), bb = candBucket(b.c);
      if (ba !== bb) return ba - bb;
      if (b.score !== a.score) return b.score - a.score;
      return a.i - b.i;
    });
}
// 2.4: 자동 초기 선택 — 4초 이상 중 점수(길이·움직임)가 가장 높은 랠리(없으면 3초+, 그래도 없으면 가장 긴 것)
function autoPickCandidate(cands) {
  if (!cands || !cands.length) return null;
  for (const minDur of [4, 3]) {
    let best = null, bestScore = -1;
    for (const c of cands) {
      if ((c.dur || 0) < minDur) continue;
      const s = candScore(c);
      if (s > bestScore) { bestScore = s; best = c; }
    }
    if (best) return best;
  }
  let best = cands[0];
  for (const c of cands) if ((c.dur || 0) > (best.dur || 0)) best = c;
  return best;
}
function applyScanDefaults() {
  const D = S.info.duration;
  const pick = autoPickCandidate(S.scan.candidates);
  let t0 = 0, t1 = Math.min(D, 15);
  if (pick) { t0 = pick.t0; t1 = Math.min(pick.t1, t0 + MAX_SEG); }
  if (t1 - t0 < 1) t1 = Math.min(D, t0 + 1);
  S.sel.t0 = +t0.toFixed(2); S.sel.t1 = +t1.toFixed(2);
  S.calib.pts = []; S.result = null; S.track = null;
  S.candExpanded = false;
}
function candIsSelected(c) {
  return Math.abs(c.t0 - S.sel.t0) < 0.06 && Math.abs(Math.min(c.t1, c.t0 + MAX_SEG) - S.sel.t1) < 0.06;
}
function topCandChip(c, i, rank) {
  const on = candIsSelected(c);
  return "<button type=\"button\" class=\"mt-cand mt-cand-top" + (on ? " on" : "") + "\" data-i=\"" + i + "\" data-rank=\"" + rank +
    "\" data-dur=\"" + c.dur.toFixed(1) + "\" data-t0=\"" + c.t0 + "\" data-t1=\"" + c.t1 + "\">" +
    "<span class=\"mt-cand-rank\">" + rank + "</span>" +
    "<span class=\"mt-cand-time\">" + c.t0.toFixed(1) + "~" + c.t1.toFixed(1) + "초</span>" +
    "<span class=\"mt-cand-dur\">" + c.dur.toFixed(1) + "초</span></button>";
}
function allCandChip(c, i) {
  const on = candIsSelected(c);
  return "<button type=\"button\" class=\"mt-cand mt-cand-all-btn" + (on ? " on" : "") + "\" data-i=\"" + i +
    "\" data-dur=\"" + c.dur.toFixed(1) + "\" data-t0=\"" + c.t0 + "\" data-t1=\"" + c.t1 + "\">후보 " + (i + 1) + " · " +
    c.t0.toFixed(1) + "~" + c.t1.toFixed(1) + "초 (" + c.dur.toFixed(1) + "초)</button>";
}
function renderScanCard() {
  const D = S.info.duration;
  const sc = S.scan;
  $("mtScanSummary").textContent = "전체 " + D.toFixed(1) + "초 · 샘플 " + sc.times.length + "개(" + S.scanFps.toFixed(1) + "fps)" +
    (sc.skipped ? " · 건너뜀 " + sc.skipped + "개" : "") + " · " +
    (sc.candidates.length ? "움직임 많은 후보 구간 " + sc.candidates.length + "개를 찾았어요." : "뚜렷한 랠리 후보가 없어 전체 앞부분을 기본 선택했어요.") +
    " · 후보는 앞쪽 3초 여유 포함(서브 준비 구간)";
  const s0 = $("mtStart"), s1 = $("mtEnd");
  s0.min = "0"; s0.max = String(D); s0.step = "0.1";
  s1.min = "0"; s1.max = String(D); s1.step = "0.1";
  s0.value = String(S.sel.t0); s1.value = String(S.sel.t1);
  $("mtStartVal").textContent = S.sel.t0.toFixed(1) + "초";
  $("mtEndVal").textContent = S.sel.t1.toFixed(1) + "초";
  const len = S.sel.t1 - S.sel.t0;
  $("mtSelNote").textContent = "선택 " + len.toFixed(1) + "초" + (len < 5 ? " · 권장 5~30초(짧으면 지표가 흔들릴 수 있어요)" : " · 권장 5~30초 안") + " · 최대 30초";
  // 2.4: 기본 표시 = 긴 랠리 TOP 10(2열 컴팩트 그리드) · 아래 ‘전체 N개 보기’ 펼침 토글
  const ranked = rankCandidates(sc.candidates);
  const top = ranked.slice(0, 10);
  const more = ranked.length > 10;
  $("mtTopWrap").hidden = !ranked.length;
  $("mtCandsHead").textContent = "긴 랠리 TOP " + top.length;
  $("mtCands").innerHTML = top.map((x, k) => topCandChip(x.c, x.i, k + 1)).join("");
  $("mtCandsAll").innerHTML = sc.candidates.map((c, i) => allCandChip(c, i)).join("");
  $("mtCandsToggle").hidden = !more;
  $("mtCandsToggle").textContent = more ? (S.candExpanded ? ("전체 " + sc.candidates.length + "개 접기") : ("전체 " + sc.candidates.length + "개 보기")) : "";
  $("mtCandsToggle").setAttribute("aria-expanded", S.candExpanded ? "true" : "false");
  $("mtCandsAll").hidden = !(more && S.candExpanded);
  drawScanCanvas();
}
function drawScanCanvas() {
  const cv = $("mtScanCanvas"), cx = cv.getContext("2d");
  const W = cv.width, H = cv.height;
  cx.clearRect(0, 0, W, H);
  if (!S.scan || !S.info) return;
  const sc = S.scan, D = S.info.duration;
  for (const c of sc.candidates) {
    cx.fillStyle = "rgba(201,242,75,.32)";
    cx.fillRect(c.t0 / D * W, 0, (c.t1 - c.t0) / D * W, H);
  }
  const x0 = S.sel.t0 / D * W, x1 = S.sel.t1 / D * W;
  cx.fillStyle = "rgba(21,128,61,.16)"; cx.fillRect(x0, 0, x1 - x0, H);
  cx.strokeStyle = "#15803d"; cx.lineWidth = 2; cx.strokeRect(x0 + 1, 1, Math.max(1, x1 - x0 - 2), H - 2);
  const sm = sc.energies; const n = sm.length;
  let maxE = 1; for (const e of sm) if (e > maxE) maxE = e;
  const bw = W / n;
  cx.fillStyle = "#14532d";
  for (let i = 0; i < n; i++) {
    const h = Math.max(1, (sm[i] / maxE) * (H - 30));
    cx.fillRect(sc.times[i] / D * W, H - 22 - h, Math.max(1.5, bw * 0.7), h);
  }
  cx.fillStyle = "rgba(16,35,26,.7)"; cx.font = "600 13px system-ui, sans-serif"; cx.textBaseline = "bottom";
  const step = D <= 20 ? 5 : (D <= 60 ? 10 : (D <= 180 ? 30 : 60));
  for (let t = 0; t <= D + 0.001; t += step) {
    const x = t / D * W;
    cx.textAlign = t === 0 ? "left" : (x > W - 30 ? "right" : "center");
    cx.fillText(Math.round(t) + "초", Math.min(W - 2, Math.max(2, x)), H - 1);
  }
}

function setSelection(t0, t1) {
  const D = S.info ? S.info.duration : 0;
  let a = Math.max(0, Math.min(D - 0.5, t0)), b = Math.max(0, Math.min(D, t1));
  if (b - a > MAX_SEG) b = a + MAX_SEG;
  if (b - a < 1) { if (b >= D) a = Math.max(0, b - 1); else b = Math.min(D, a + 1); }
  S.sel.t0 = +a.toFixed(2); S.sel.t1 = +b.toFixed(2);
  invalidateAfterSel();
  runMsg("", false);
  renderScanCard();
}
function invalidateAfterSel() {
  if (S.focusOpen) closeFocus(true);
  if (S.calib.pts.length || S.result) {
    S.calib.pts = []; S.calib.drag = -1; S.result = null; S.track = null; courtStatic = null; S.savedOnly = false;
    S.tac.sel = null; S.tac.cardOpen = false; S.tac.memos = []; S.tac.srcOpen = false;
    updateTactics(true);
    const acc = $("mtCalibAcc"); if (acc) acc.open = false;
    $("mtResult").hidden = true;
    $("mtRunBtn").disabled = true; $("mtCalibReset").disabled = true;
    $("mtCalibCount").textContent = "0/4점"; $("mtCalibAccState").textContent = "0/4점";
  }
  hideFailHelp();
}
function onRangeChange(which) {
  const D = S.info.duration;
  let a = parseFloat($("mtStart").value), b = parseFloat($("mtEnd").value);
  if (which === "start") {
    if (a > b - 1) a = Math.max(0, b - 1);
    if (b - a > MAX_SEG) b = Math.min(D, a + MAX_SEG);
  } else {
    if (b < a + 1) b = Math.min(D, a + 1);
    if (b - a > MAX_SEG) a = Math.max(0, b - MAX_SEG);
  }
  setSelection(a, b);
}

// ── 3) 코트 4점 캘리브레이션 ────────────────────────────────────────────────
const CORNER_NAMES = ["좌상", "우상", "우하", "좌하"];
function calibCanvasSize(info) {
  const vw = info.width || 1280, vh = info.height || 720;
  const a = vw / Math.max(1, vh);
  return a >= 1 ? { w: 640, h: Math.max(2, Math.round(640 / a)) } : { w: Math.round(640 * a), h: 640 };
}
async function pickFrame() {
  if (S.busy || !S.info) return;
  const cv = $("mtCalibCanvas");
  const sz = calibCanvasSize(S.info);
  cv.width = sz.w; cv.height = sz.h;
  S.calib.pts = []; S.calib.drag = -1;
  S.calib.t = +((S.sel.t0 + S.sel.t1) / 2).toFixed(2);
  // 2.4: 4점 찍는 동안 기존 결과(화면 %/m)는 그대로 둔다 — ‘미터(m)로 재계산’을 눌러야 새 결과로 바뀐다
  $("mtCalibHint").innerHTML = "영상 위에 코트 네 모서리를 <b>좌상 → 우상 → 우하 → 좌하</b> 순서로 찍으세요. 찍은 점은 끌어서 옮길 수 있어요. 아래쪽(화면 가까운 쪽)을 내 진영으로 봅니다.";
  $("mtCalibTime").min = String(S.sel.t0); $("mtCalibTime").max = String(S.sel.t1); $("mtCalibTime").step = "0.05";
  $("mtCalibTime").value = String(S.calib.t);
  $("mtCalibTimeVal").textContent = S.calib.t.toFixed(2) + "초";
  $("mtRunMsg").textContent = ""; $("mtRunMsg").className = "msg";
  hideFailHelp();
  try {
    const v = $("mtWorkVideo"); S.work = v;
    if (v.getAttribute("src") !== S.url) v.src = S.url;
    if (v.readyState < 1) await new Promise((res, rej) => { v.onloadedmetadata = res; v.onerror = () => rej(new Error("영상을 열 수 없어요.")); });
    await seekVideo(v, S.calib.t);
  } catch (e) {
    $("mtCalibHint").textContent = "대표 프레임을 읽지 못했어요: " + ((e && e.message) ? e.message : e);
    showDiag(diagBlock("대표 프레임", S.name, S.sizeBytes, S.mime, S.native, e), "run");
    return;
  }
  renderCalib();
}
function drawCalibFrame() {
  const cv = $("mtCalibCanvas"), cx = cv.getContext("2d");
  const v = $("mtWorkVideo");
  cx.clearRect(0, 0, cv.width, cv.height);
  if (v && v.readyState >= 2) { try { cx.drawImage(v, 0, 0, cv.width, cv.height); } catch (e) { /* ignore */ } }
  else { cx.fillStyle = "#0c2f1b"; cx.fillRect(0, 0, cv.width, cv.height); }
}
function renderCalib() {
  const cv = $("mtCalibCanvas"), cx = cv.getContext("2d");
  const W = cv.width, H = cv.height;
  drawCalibFrame();
  const pts = S.calib.pts;
  if (pts.length === 4) {
    cx.beginPath();
    pts.forEach((p, i) => { const x = p.x * W, y = p.y * H; if (i === 0) cx.moveTo(x, y); else cx.lineTo(x, y); });
    cx.closePath();
    cx.fillStyle = "rgba(201,242,75,.14)"; cx.fill();
    cx.strokeStyle = "#c9f24b"; cx.lineWidth = 3; cx.setLineDash([12, 8]); cx.stroke(); cx.setLineDash([]);
  }
  pts.forEach((p, i) => {
    const x = p.x * W, y = p.y * H;
    cx.beginPath(); cx.arc(x, y, 16, 0, Math.PI * 2); cx.fillStyle = "#111827"; cx.fill();
    cx.lineWidth = 3; cx.strokeStyle = "#c9f24b"; cx.stroke();
    cx.fillStyle = "#c9f24b"; cx.font = "800 20px system-ui, sans-serif"; cx.textAlign = "center"; cx.textBaseline = "middle";
    cx.fillText(String(i + 1), x, y + 1);
    cx.font = "700 18px system-ui, sans-serif"; cx.textAlign = "left"; cx.textBaseline = "bottom";
    cx.lineWidth = 4; cx.strokeStyle = "rgba(0,0,0,.65)"; cx.strokeText(CORNER_NAMES[i], x + 20, y - 8);
    cx.fillStyle = "#ffffff"; cx.fillText(CORNER_NAMES[i], x + 20, y - 8);
  });
  $("mtCalibCount").textContent = pts.length + "/4점";
  $("mtCalibAccState").textContent = pts.length + "/4점";
  $("mtCalibReset").disabled = pts.length === 0 || S.busy;
  $("mtRunBtn").disabled = pts.length !== 4 || S.busy;
}
function calibPos(e) {
  const cv = $("mtCalibCanvas"), r = cv.getBoundingClientRect();
  const x = (e.clientX - r.left) / Math.max(1, r.width), y = (e.clientY - r.top) / Math.max(1, r.height);
  return { x: Math.max(0, Math.min(1, x)), y: Math.max(0, Math.min(1, y)), rw: r.width, rh: r.height };
}
function bindCalibCanvas() {
  const cv = $("mtCalibCanvas");
  cv.addEventListener("pointerdown", e => {
    if (S.busy) return;
    const p = calibPos(e);
    let hit = -1, best = 1e9;
    S.calib.pts.forEach((q, i) => {
      const d = Math.hypot((q.x - p.x) * p.rw, (q.y - p.y) * p.rh);
      if (d < 26 && d < best) { best = d; hit = i; }
    });
    if (hit >= 0) S.calib.drag = hit;
    else if (S.calib.pts.length < 4) { S.calib.pts.push({ x: p.x, y: p.y }); S.calib.drag = S.calib.pts.length - 1; }
    try { cv.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    renderCalib();
    e.preventDefault();
  });
  cv.addEventListener("pointermove", e => {
    if (S.calib.drag < 0) return;
    const p = calibPos(e);
    S.calib.pts[S.calib.drag] = { x: p.x, y: p.y };
    renderCalib();
    e.preventDefault();
  });
  const end = e => { if (S.calib.drag >= 0) { S.calib.drag = -1; renderCalib(); } try { cv.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ } };
  cv.addEventListener("pointerup", end);
  cv.addEventListener("pointercancel", end);
}

// ── 2단계: 정밀 분석 ────────────────────────────────────────────────────────
function modelLabel(m) { return m === "full" ? "정밀(풀) 모델" : "기본 모델"; }
function setRunProgress(i, n) {
  $("mtRunBar").style.width = Math.round(i / n * 100) + "%";
  $("mtRunText").textContent = "2단계 자세 분석 " + Math.round(i / n * 100) + "% (" + i + "/" + n + " 프레임 · " + RUN_FPS + "fps · " + modelLabel(S.model) + ") · 기기에 따라 수십 초 걸려요";
}
function runMsg(t, bad) { $("mtRunMsg").textContent = t; $("mtRunMsg").className = "msg" + (bad ? " bad" : ""); }
function setRunBusy(b) {
  $("mtQuickRunBtn").disabled = b;
  $("mtRunBtn").disabled = b || S.calib.pts.length !== 4;
  $("mtCalibReset").disabled = b || S.calib.pts.length === 0;
  $("mtRetryFullBtn").disabled = b;
  $("mtRetryLongestBtn").disabled = b;
  $("mtScanBtn").disabled = b ? true : !S.info;
}
// 2.4: 실패 안내 + 원클릭 재시도 (정밀(풀) 모델 다시 분석 · 가장 긴 다른 랠리 바로 해보기)
function hideFailHelp() {
  const w = $("mtFailWhy"), r = $("mtRetryRow");
  if (w) { w.hidden = true; w.textContent = ""; }
  if (r) r.hidden = true;
}
function longestOtherCandidate() {
  if (!S.scan || !S.scan.candidates) return null;
  let best = null;
  for (const c of S.scan.candidates) {
    if (candIsSelected(c)) continue;
    if (!best || c.dur > best.dur) best = c;
  }
  return best;
}
function showRetryHelp(why) {
  $("mtFailWhy").textContent = why || "";
  $("mtFailWhy").hidden = !why;
  $("mtRetryRow").hidden = false;
  $("mtRetryFullBtn").hidden = false;
  $("mtRetryLongestBtn").hidden = !longestOtherCandidate();
}
function showLowDetectHelp(m, res) {
  const dur = S.sel.t1 - S.sel.t0;
  const pct = Math.round((m.okRatio || 0) * 100);
  const parts = ["원거리 방송 화면"];
  if (dur < 3) parts.push("짧은 구간(" + dur.toFixed(1) + "초)");
  parts.push("가림");
  const why = "왜 낮았나: " + parts.join(" · ") + " 중 하나일 수 있어요. 발 검출 " + m.nOk + "/" + m.N + " (" + pct + "%) · " +
    modelLabel(res && res.model) + " · 구간 " + dur.toFixed(1) + "초. 정밀(풀) 모델로 다시 분석하거나 가장 긴 다른 랠리 구간을 바로 해보세요.";
  showRetryHelp(why);
}

async function runPrecise(skipCalib) {
  if (S.busy || !S.info) return;
  if (S.focusOpen) closeFocus(true);
  const mode = S.calib.mode === "singles" ? "singles" : "doubles";
  let H = null;
  if (!skipCalib) {
    if (S.calib.pts.length !== 4) return;
    H = computeHomography(S.calib.pts, courtCorners(mode));
    if (!H) { runMsg("네 점이 한 직선에 가까워 변환을 만들 수 없어요. 점을 다시 찍어 주세요.", true); return; }
  }
  S.busy = true; S.runCancel = false;
  $("mtRunProg").hidden = false;
  setRunBusy(true);
  runMsg("", false);
  hideFailHelp();
  showDiag("", "run");
  $("mtRunText").textContent = "2단계 자세 분석 준비 중… (" + modelLabel(S.model) + ")";
  $("mtRunBar").style.width = "0%";
  try {
    const v = $("mtWorkVideo"); S.work = v;
    if (v.getAttribute("src") !== S.url) v.src = S.url;
    if (v.readyState < 1) await new Promise((res, rej) => {
      const to = setTimeout(() => rej(new Error("영상을 여는 시간이 초과됐어요.")), 15000);
      v.onloadedmetadata = () => { clearTimeout(to); res(); };
      v.onerror = () => { clearTimeout(to); rej(new Error("영상을 열 수 없어요.")); };
    });
    const res = await extractRange(v, S.sel.t0, S.sel.t1, RUN_FPS, (i, n) => setRunProgress(i, n), {
      model: S.model,
      onStatus: t => { if (t) $("mtRunText").textContent = t + " (" + modelLabel(S.model) + ")"; },
      isCancelled: () => S.runCancel,
      timeoutMs: S.seekTimeoutMs || undefined
    });
    const rawTrack = buildTrack(res.frames, H, { mode: mode });
    const track = smoothTrack(rawTrack, 0.25);
    const m = computeMetrics(track, { mode: mode, side: S.calib.side });
    if (!m.valid) {
      runMsg("발을 읽은 프레임이 " + m.nOk + "/" + m.N + "개뿐이라 지표를 만들 수 없어요. 더 가까이·밝게 찍힌 구간을 골라 주세요.", true);
      showLowDetectHelp(m, res);
      return;
    }
    const tags = tagMovement(track, m, { mode: mode });
    const advice = coachAdvice(m, tags);
    S.track = track;
    S.result = {
      ts: Date.now(), calibrated: !!H, mode: mode, model: res.model || S.model, t0: S.sel.t0, t1: S.sel.t1, fps: res.fps, W: res.W, H: res.H,
      N: m.N, nOk: m.nOk, metrics: m, tags: tags, advice: advice, savedOnly: false
    };
    S.savedOnly = false; S.recordKey = null; S.tagSel = -1;
    S.metricsOpen = false;   // 2.6: 새 결과는 상세 수치 접힘 + 코치 총평 먼저
    S.tac.sel = null; S.tac.cardOpen = false; S.tac.verdict = "win"; S.tac.memos = []; S.tac.srcOpen = false;   // 2.7: 새 결과는 상황 선택 초기화
    // 2.8: 자동 해설은 기본 펼침 · 집중 보기 자동 시작 시각 = 첫 번째 이동 태그 시각(태그가 0개일 때만 t0)
    S.auto.open = true; S.auto.sel = -1;
    S.commentary = buildCommentary(S.result);
    S.curT = autoStartTime(S.result);
    const pv = $("mtVideo");
    if (pv.getAttribute("src") !== S.url) { pv.src = S.url; }
    pv.hidden = false;
    if (!skipCalib) { const acc = $("mtCalibAcc"); if (acc) acc.open = false; }
    $("mtResult").hidden = false;
    $("mtSaveNote").textContent = "";
    renderResult();
    openFocus(); // 2.4: 분석 완료 → 집중 보기(전체 화면) 플레이어로 전환
  } catch (e) {
    if (e && e.code === "cancelled") runMsg("분석을 취소했어요.", false);
    else {
      const emsg = (e && e.message) ? e.message : String(e);
      runMsg("2단계 정밀 분석 실패 · " + (S.name || "선택한 영상") + " · " + fmtMb(S.sizeBytes) + " — " + emsg, true);
      showDiag(diagBlock("2단계 정밀 분석", S.name, S.sizeBytes, S.mime, S.native, e), "run");
      showRetryHelp("정밀(풀) 모델로 다시 분석하거나 가장 긴 다른 랠리 구간을 바로 해보세요.");
    }
  } finally {
    S.busy = false;
    $("mtRunProg").hidden = true;
    setRunBusy(false);
    $("mtCalibReset").disabled = S.calib.pts.length === 0;
    $("mtRunBtn").disabled = S.calib.pts.length !== 4;
  }
}

// ── 결과 렌더 ────────────────────────────────────────────────────────────────
function renderResult() {
  const r = S.result; if (!r) return;
  const m = r.metrics, cal = r.calibrated;
  $("mtSavedNote").hidden = !r.savedOnly;
  $("mtVideo").hidden = !!r.savedOnly;
  $("mtUnitPill").textContent = cal ? ("실제 거리 m · " + (r.mode === "singles" ? "단식" : "복식")) : "화면 상대 % (캘리브레이션 건너뜀)";
  $("mtOpenCalibBtn").hidden = !!cal || !!r.savedOnly;
  const dur = r.t1 - r.t0;
  $("mtSumSub").textContent = "구간 " + r.t0.toFixed(1) + "~" + r.t1.toFixed(1) + "초 (" + dur.toFixed(1) + "초) · " + r.fps + "fps · " +
    r.N + "프레임 · 발 검출 " + r.nOk + "/" + r.N + " (" + Math.round(m.okRatio * 100) + "%) · " + modelLabel(r.model) + (r.savedOnly ? " · 저장된 요약" : "");
  const side = m.side || null;
  $("mtRefNote").textContent = refNote(r.mode, cal, side);
  $("mtPartnerNote").hidden = r.mode !== "doubles";
  $("mtPartnerNote").textContent = "복식에서는 파트너와 같은 공을 동시에 치지 않도록 겹침(중복) 주의 — 담당 반코트 중앙(" +
    (side === "ad" ? "애드·좌측" : "듀스·우측") + ")으로 회복해 파트너와 간격을 유지하세요.";
  $("mtCourtNote").textContent = (cal
    ? "코트 4점 캘리브레이션 기준 · 실제 거리(m) · 아래쪽이 내 진영"
    : "캘리브레이션 건너뜀 — 화면 상대 좌표(%)를 코트 틀에 개략 대입한 그림(실제 거리 아님)") +
    " · 점선 원 = 회복 기준(" + homeLabel(r.mode, cal, side) + ")";
  // 2.6: 코치 총평(좋은 점 / 나쁜 점 / 다음 연습 포인트) 먼저, 숫자 타일은 접어 둔다
  S.coachResult = coachSummary(m, r.tags, { nOk: r.nOk, N: r.N });
  S.commentary = buildCommentary(r);   // 2.8: 자동 해설 스토리
  renderCoachSummary(r, S.coachResult);
  updateAutoCommentary(true);          // 2.8: 장면별 타임라인 해설(코치 총평 카드 안) + 집중 보기 자동 해설
  renderMetricsToggle();
  renderMetrics();
  buildCourtStatic();
  drawCourt();
  drawTimeline();
  renderTagChips();
  renderAdvice();
  $("mtPlay").disabled = !!r.savedOnly;
  $("mtScrub").disabled = false;
  $("mtFocusOpenBtn").hidden = !!r.savedOnly;
  updateTactics(true);   // 2.7: 상황별 코칭 바·카드 상태를 새 결과에 맞춤
  syncNow();
}
// 2.6: 코치 총평 렌더 — ✅ 좋은 점 / ⚠️ 나쁜 점 / 🎯 다음 연습 포인트 (숫자 타일보다 위)
function coachItemHtml(it, tent) {
  return "<div class=\"mt-coach-item\"><b>" + esc(it.title) + (tent ? "<span class=\"mt-tent\">참고</span>" : "") + "</b>" +
    "<span>" + esc(it.line) + "</span>" + (it.basis ? "<small>근거 · " + esc(it.basis) + "</small>" : "") + "</div>";
}
function renderCoachSummary(r, sum) {
  const m = r.metrics;
  // 2.8: 상단 한 줄 정체성 압축 — 가까운 선수 1명 · 발 움직임 N장면 해설 (공 추적 미포함)
  const idLine = identityLine((r.tags && r.tags.segments || []).length);
  $("mtTargetLine").textContent = idLine;
  const rb = $("mtResultBadge"); if (rb) rb.textContent = idLine;
  const lc = $("mtLowConf");
  if (sum.lowConf) {
    lc.hidden = false;
    $("mtLowConfText").textContent = "⚠️ 발 검출률 낮음 (" + sum.pct + "%) — 이 구간의 수치는 참고만 하세요. 정밀(풀) 모델로 다시 돌리거나 더 가까운 구간을 골라 보세요.";
    const btn = $("mtLowConfRetryBtn");
    if (btn) btn.hidden = !!r.savedOnly || !S.info;
  } else {
    lc.hidden = true;
  }
  $("mtCoachGood").innerHTML = "<h3>✅ 좋은 점</h3>" + sum.good.map(it => coachItemHtml(it, sum.lowConf)).join("");
  $("mtCoachBad").innerHTML = "<h3>⚠️ 나쁜 점 / 아쉬운 점</h3>" + sum.bad.map(it => coachItemHtml(it, sum.lowConf)).join("");
  $("mtCoachDrill").innerHTML = "<h3>🎯 다음 연습 포인트</h3>" + sum.drills.map(d =>
    "<div class=\"mt-coach-item\"><span>" + esc(d) + "</span></div>").join("");
  $("mtCoachNote").textContent = sum.note;
}
function renderMetricsToggle() {
  const btn = $("mtMetricsToggle"), body = $("mtMetricsBody");
  if (!btn || !body) return;
  const open = !!S.metricsOpen;
  body.hidden = !open;
  btn.setAttribute("aria-expanded", open ? "true" : "false");
  btn.textContent = open ? "상세 수치 접기" : "상세 수치 보기 (숫자 지표 펼치기)";
}

// ── 2.8: 자동 해설 스토리 — 버튼 없이 바로 보이는 시간순 코치 해설 ────────────────────
//  · 집중 보기 설명 카드 영역 맨 위에 '🎙 자동 해설' 카드가 기본 펼침으로 보인다.
//  · 결과 화면 코치 총평 카드 안에 '장면별 타임라인 해설' 블록(탭 → 집중 보기 해당 시각으로 점프).
//  · 항목 탭 → 해당 시각으로 영상 즉시 이동 + 그 항목 하이라이트 · 현재 시각의 장면이 실시간 하이라이트.
function autoItemHtml(it) {
  return "<button type=\"button\" class=\"mt-auto-item\" data-i=\"" + it.i + "\" data-t=\"" + it.t + "\" data-k=\"" + it.k +
    "\" style=\"--tc:" + esc(it.color) + "\" aria-current=\"false\">" +
    "<i aria-hidden=\"true\"></i><span class=\"mt-auto-it\"><b class=\"mt-auto-head\">" + esc(it.head) +
    "</b><span class=\"mt-auto-text\"> — " + esc(it.text) + "</span></span></button>";
}
function autoConclHtml(c) {
  return "<b>" + esc(c.conclusion.title) + "</b><span>" + esc(c.conclusion.text) + "</span>";
}
function autoDrillHtml(c) {
  return "<b>🎯 연습 드릴</b> " + esc(c.drill);
}
function updateAutoCommentary(full) {
  const c = S.commentary;
  const box = $("mtAuto"), res = $("mtAutoResult");
  if (!c) { if (box) box.hidden = true; if (res) res.hidden = true; return; }
  if (box) {
    box.hidden = false;
    const sub = $("mtAutoSub");
    if (sub) sub.textContent = "장면 " + c.count + "개 · 항목 탭 → 그 시각으로 이동";
    const body = $("mtAutoBody"), head = $("mtAutoHead");
    if (body) body.hidden = !S.auto.open;
    if (head) head.setAttribute("aria-expanded", S.auto.open ? "true" : "false");
    box.classList.toggle("closed", !S.auto.open);
  }
  if (res) {
    res.hidden = false;
    const rsub = $("mtAutoResultSub");
    if (rsub) rsub.textContent = "장면 " + c.count + "개 · 항목 탭 → 집중 보기 해당 시각으로 점프";
  }
  if (full) {
    const list = c.empty ? ("<div class=\"mt-auto-empty\">" + esc(c.empty) + "</div>") : c.items.map(autoItemHtml).join("");
    const hl = $("mtAutoHeadline"), rh = $("mtAutoResultHeadline");
    if (hl) { hl.textContent = c.headline; hl.classList.toggle("low", !!c.lowConf); }
    if (rh) { rh.textContent = c.headline; rh.classList.toggle("low", !!c.lowConf); }
    const fl = $("mtAutoList"); if (fl) fl.innerHTML = list;
    const rl = $("mtAutoResultList"); if (rl) rl.innerHTML = list;
    const fc = $("mtAutoConcl"); if (fc) fc.innerHTML = autoConclHtml(c);
    const fd = $("mtAutoDrill"); if (fd) fd.innerHTML = autoDrillHtml(c);
    const rc = $("mtAutoResultConcl"); if (rc) rc.innerHTML = autoConclHtml(c);
    const rd = $("mtAutoResultDrill"); if (rd) rd.innerHTML = autoDrillHtml(c);
  }
  syncAutoNow();
}
function selectAutoItem(i) {
  document.querySelectorAll(".mt-auto-item").forEach(el => {
    const on = parseInt(el.getAttribute("data-i"), 10) === i;
    el.classList.toggle("on", on);
    el.setAttribute("aria-current", on ? "true" : "false");
  });
}
function syncAutoNow() {
  const r = S.result; if (!r) return;
  const segs = (r.tags && r.tags.segments) || [];
  let idx = -1;
  for (let i = 0; i < segs.length; i++) {
    if (S.curT >= segs[i].t0 - 1e-6 && S.curT <= segs[i].t1 + 1e-6) { idx = i; break; }
  }
  S.auto.sel = idx;
  selectAutoItem(idx);
}
function sceneItemBySeg(i) {
  const c = S.commentary; if (!c) return null;
  for (const it of c.items) if (it.i === i) return it;
  return null;
}
function onAutoTap(e) {
  const t = e.target;
  if (!t || !t.closest) return;
  if (t.closest("#mtAutoHead")) {   // 자동 해설 접기/펼치기(기본 펼침)
    S.auto.open = !S.auto.open;
    updateAutoCommentary(false);
    return;
  }
  const b = t.closest(".mt-auto-item");
  if (!b || !S.result) return;
  const i = parseInt(b.getAttribute("data-i"), 10);
  const it = sceneItemBySeg(i); if (!it) return;
  const r = S.result;
  const abs = Math.max(r.t0, Math.min(r.t1, r.t0 + (Number(it.t) || 0)));
  pausePlay();
  if (r.savedOnly) { S.curT = abs; syncNow(); selectAutoItem(i); return; }
  if (!S.focusOpen) { openFocus(abs); return; }   // 결과 화면 항목 탭 → 집중 보기 해당 시각으로 점프
  seekTo(abs);                                    // 집중 보기 안: 그 시각으로 영상 즉시 이동
  selectAutoItem(i);
}

// ── 2.7: 상황별 코칭 — 상황 칩 8종 · 득점/실점 토글 · 실측 연동 카드 · 순간 메모 · 전술 가이드 ──────
const TAC = { mounted: false };
function tacCtx() {
  const r = S.result; if (!r) return null;
  const m = r.metrics;
  const pos = nearestOk(S.curT);
  return {
    tRel: Math.max(0, S.curT - r.t0), verdict: S.tac.verdict,
    calibrated: !!r.calibrated, mode: r.mode, side: r.side || null,
    W: m.W, L: m.L,
    point: (pos && typeof pos.x === "number" && typeof pos.y === "number") ? { ok: true, x: pos.x, y: pos.y } : null,
    metrics: m, lowConf: (m.okRatio !== undefined) ? (m.okRatio < 0.4) : false
  };
}
function tacCardHtml() {
  return `<div class="mt-tac-card" hidden>
    <div class="mt-tac-card-head">
      <span class="mt-tac-time">–</span>
      <b class="mt-tac-name">–</b>
      <span class="mt-tac-vbadge win">득점</span>
      <span class="mt-tac-memo-pill" hidden>📌 메모 저장됨</span>
      <button type="button" class="mt-tac-close" aria-label="상황별 코칭 닫기">×</button>
    </div>
    <div class="mt-tac-sum"></div>
    <div class="mt-tac-live"><span class="mt-tac-live-tag">실측 연동</span><span class="mt-tac-live-text"></span></div>
    <div class="mt-tac-blocks"></div>
    <details class="mt-tac-src"><summary>출처 보기</summary><div class="mt-tac-src-body"><a class="mt-tac-src-link" href="#" target="_blank" rel="noopener noreferrer"></a><span class="tiny mt-tac-src-url"></span></div></details>
    <div class="mt-tac-actions">
      <button type="button" class="primary small mt-tac-memo-btn">이 순간 메모 저장</button>
      <button type="button" class="ghost small mt-tac-memodel-btn" hidden>이 순간 메모 삭제</button>
      <span class="tiny mt-tac-memo-note" aria-live="polite"></span>
    </div>
  </div>`;
}
function tacBlocksHtml(sit) {
  const act = S.tac.verdict === "lose" ? "lose" : "win";
  const blk = (k, h, t) => `<div class="mt-tac-block ${k}${k === act ? " active" : ""}" data-k="${k}"><h4>${h}</h4><p>${esc(t)}</p></div>`;
  return blk("win", "✅ 득점 연결", sit.win_tip) +
    blk("lose", "🛠 실점 점검", sit.lose_fix) +
    blk("mistake", "⚠️ 자주 하는 실수", sit.common_mistake) +
    blk("drill", "🎯 연습 드릴", sit.drill) +
    `<div class="mt-tac-block howto" data-k="howto"><h4>🧭 발 위치·움직임 정석</h4><p>${esc(sit.footwork)}</p></div>` +
    `<div class="mt-tac-views"><h4>단식·복식 관점</h4><div><b>단식</b><p>${esc(sit.singles_view)}</p></div><div><b>복식</b><p>${esc(sit.doubles_view)}</p></div></div>` +
    `<div class="mt-tac-mode tiny">적용 · ${sit.mode === "doubles" ? "복식 전위 (단식 관점은 참고)" : "단식·복식 모두"}</div>`;
}
function mountTactics() {
  const focusBar = $("mtTacFocus"), focusCard = $("mtTacFocusCard"), resBar = $("mtTacResult");
  if (!focusBar || !focusCard || !resBar) return;
  const chips = SITUATIONS.map(s => `<button type="button" class="mt-tac-chip" data-id="${esc(s.id)}" aria-pressed="false"><i aria-hidden="true">${esc(s.emoji)}</i><span>${esc(s.label)}</span></button>`).join("");
  const head = `<div class="mt-tac-head"><b class="mt-tac-title">상황별 코칭</b><span class="tiny mt-tac-honest">영상 순간을 보고 상황 버튼을 탭하면 내 발 데이터 + 전술 정석을 합쳐 코칭</span><div class="seg mt-tac-verdict" role="group" aria-label="이 순간 결과 (득점/실점)"><button type="button" data-verdict="win" class="on" aria-pressed="true">득점</button><button type="button" data-verdict="lose" aria-pressed="false">실점</button></div></div>`;
  const chipBox = `<div class="mt-tac-chips" role="group" aria-label="상황 선택 8종 (원탭)">${chips}</div>`;
  focusBar.innerHTML = `<div class="mt-tac" data-tac="focus">${head}${chipBox}</div>`;
  focusCard.innerHTML = `<div class="mt-tac mt-tac-card-wrap" data-tac="focus-card">${tacCardHtml()}</div>`;
  resBar.innerHTML = `<div class="mt-tac" data-tac="result">${head}${chipBox}${tacCardHtml()}<div class="mt-tac-memos" hidden></div></div>`;
  [focusBar, focusCard, resBar].forEach(el => el.addEventListener("click", onTacClick));
  const wire = (el, other) => {
    const d = el.querySelector("details.mt-tac-src"); if (!d) return;
    d.addEventListener("toggle", () => {
      S.tac.srcOpen = !!d.open;
      const o = other.querySelector("details.mt-tac-src");
      if (o && o.open !== d.open) o.open = d.open;
    });
  };
  wire(focusCard, resBar); wire(resBar, focusCard);
  TAC.mounted = true;
  updateTactics(true);
}
function findMemoAt(id, tRel, tol) {
  const tol2 = tol === undefined ? 0.35 : tol;
  for (let i = 0; i < S.tac.memos.length; i++) {
    const x = S.tac.memos[i];
    if (x.id === id && Math.abs((Number(x.t) || 0) - tRel) <= tol2) return i;
  }
  return -1;
}
function updateTactics(full) {
  if (!TAC.mounted) return;
  const roots = [$("mtTacFocus"), $("mtTacFocusCard"), $("mtTacResult")].filter(Boolean);
  roots.forEach(root => {
    root.querySelectorAll(".mt-tac-chip").forEach(b => {
      const on = !!(S.tac.cardOpen && b.getAttribute("data-id") === S.tac.sel);
      b.classList.toggle("on", on); b.setAttribute("aria-pressed", on ? "true" : "false");
    });
    root.querySelectorAll(".mt-tac-verdict button").forEach(b => {
      const on = b.getAttribute("data-verdict") === (S.tac.verdict === "lose" ? "lose" : "win");
      b.classList.toggle("on", on); b.setAttribute("aria-pressed", on ? "true" : "false");
    });
  });
  const showCard = !!(S.tac.cardOpen && S.tac.sel && situationById(S.tac.sel) && S.result);
  const fcard = $("mtTacFocusCard"), rcard = $("mtTacResult") && $("mtTacResult").querySelector(".mt-tac-card");
  if (fcard) {
    fcard.hidden = !showCard;
    const inner = fcard.querySelector(".mt-tac-card"); if (inner) inner.hidden = !showCard;
  }
  if (rcard) rcard.hidden = !showCard;
  if (showCard) updateTacCard(full);
  updateTacMemoList();
}
function updateTacCard(full) {
  const r = S.result, sit = situationById(S.tac.sel);
  if (!r || !sit) return;
  const line = buildLiveLine(sit, tacCtx());
  const cards = [$("mtTacFocusCard"), $("mtTacResult")].filter(Boolean)
    .map(el => el.querySelector(".mt-tac-card")).filter(Boolean);
  const tRel = Math.max(0, S.curT - r.t0);
  const hasMemo = findMemoAt(sit.id, tRel) >= 0;
  cards.forEach(card => {
    card.querySelector(".mt-tac-time").textContent = line.time;
    card.querySelector(".mt-tac-name").textContent = sit.label;
    const vb = card.querySelector(".mt-tac-vbadge");
    vb.textContent = line.verdictLabel; vb.className = "mt-tac-vbadge " + line.verdict;
    card.querySelector(".mt-tac-live-text").textContent = line.text;
    card.querySelector(".mt-tac-live").classList.toggle("low", !!line.lowConf);
    card.querySelector(".mt-tac-memo-note").textContent = hasMemo ? "메모 저장됨 ✓ — 타임라인 핀에 표시" : "";
    const pill = card.querySelector(".mt-tac-memo-pill"); if (pill) pill.hidden = !hasMemo;
    const del = card.querySelector(".mt-tac-memodel-btn"); if (del) del.hidden = !hasMemo;
    card.querySelectorAll(".mt-tac-block[data-k]").forEach(b => b.classList.toggle("active", b.getAttribute("data-k") === (S.tac.verdict === "lose" ? "lose" : "win")));
  });
  if (full) {
    cards.forEach(card => {
      card.querySelector(".mt-tac-sum").textContent = sit.summary;
      card.querySelector(".mt-tac-blocks").innerHTML = tacBlocksHtml(sit);
      const a = card.querySelector(".mt-tac-src-link");
      a.textContent = sit.source_title; a.setAttribute("href", sit.source_url);
      card.querySelector(".mt-tac-src-url").textContent = sit.source_url;
      const d = card.querySelector("details.mt-tac-src");
      if (d && d.open !== !!S.tac.srcOpen) d.open = !!S.tac.srcOpen;
    });
  }
}
function updateTacMemoList() {
  const resBar = $("mtTacResult"); if (!resBar) return;
  const box = resBar.querySelector(".mt-tac-memos"); if (!box) return;
  const memos = S.tac.memos || [];
  box.hidden = !memos.length;
  if (!memos.length) { box.innerHTML = ""; return; }
  box.innerHTML = `<div class="mt-tac-memos-head"><b>저장한 순간 메모 ${memos.length}개</b><span class="tiny">탭하면 그 순간으로 이동 · 경기 요약과 함께 저장</span></div>` +
    memos.map((mm, i) => `<div class="mt-tac-memo-item" data-i="${i}">
      <button type="button" class="mt-memo-go"><i aria-hidden="true">${esc(situationById(mm.id) ? situationById(mm.id).emoji : "📌")}</i><b>${esc(mm.time || (Number(mm.t).toFixed(1) + "초"))}</b> · ${esc(mm.label || (situationById(mm.id) || {}).label || mm.id)} · <span class="mt-memo-v ${mm.verdict === "lose" ? "lose" : "win"}">${verdictLabel(mm.verdict)}</span></button>
      <button type="button" class="ghost small mt-memo-del" data-i="${i}" aria-label="순간 메모 삭제">삭제</button></div>`).join("");
}
// 저장된 경기 요약(localStorage)에도 메모를 함께 반영 — 불러오기/삭제가 같은 기록을 본다
function persistMemos() {
  const memos = (S.tac.memos || []).map(x => ({ id: x.id, label: x.label, verdict: x.verdict, t: rnd(x.t), time: x.time || ((Math.round((Number(x.t) || 0) * 10) / 10).toFixed(1) + "초"), text: String(x.text || "").slice(0, 400) }));
  let key = null, rec = null;
  if (S.savedOnly && S.result && S.result.record) { rec = S.result.record; key = rec._key || null; }
  else if (S.recordKey) { rec = listMatchRecords().find(x => x._key === S.recordKey) || null; key = S.recordKey; }
  if (!rec || !key) return false;
  rec.memos = memos;
  const clean = {}; for (const k in rec) if (k !== "_key") clean[k] = rec[k];
  return updateRecord(key, clean);
}
function saveTacMemo() {
  const r = S.result; if (!r || !S.tac.sel) return;
  const sit = situationById(S.tac.sel); if (!sit) return;
  const line = buildLiveLine(sit, tacCtx());
  const tRel = Math.max(0, Math.round((S.curT - r.t0) * 10) / 10);
  const memo = { id: sit.id, label: sit.label, emoji: sit.emoji, verdict: S.tac.verdict === "lose" ? "lose" : "win", t: tRel, time: line.time, text: line.text, ts: Date.now() };
  const idx = findMemoAt(sit.id, tRel);
  if (idx >= 0) S.tac.memos[idx] = memo; else S.tac.memos.push(memo);
  S.tac.memos.sort((a, b) => (Number(a.t) || 0) - (Number(b.t) || 0));
  persistMemos();
  updateTactics(false);
  if (S.focusOpen) syncFocusNow();
  drawTimeline();
}
function deleteTacMemo(i) {
  if (!(i >= 0 && i < S.tac.memos.length)) return;
  S.tac.memos.splice(i, 1);
  persistMemos();
  updateTactics(false);
  drawTimeline();
}
function deleteMemoAtNow() {
  const r = S.result; if (!r || !S.tac.sel) return;
  const i = findMemoAt(S.tac.sel, Math.max(0, S.curT - r.t0));
  if (i >= 0) deleteTacMemo(i);
}
function openTacCard(id, verdict, seekRel) {
  const r = S.result; if (!r || !situationById(id)) return;
  S.tac.sel = id; S.tac.cardOpen = true;
  S.tac.verdict = verdict === "lose" ? "lose" : "win";
  if (typeof seekRel === "number" && isFinite(seekRel)) {
    const t = Math.max(r.t0, Math.min(r.t1, r.t0 + seekRel));
    if (r.savedOnly) { S.curT = t; syncNow(); } else { pausePlay(); seekTo(t); }
  }
  updateTactics(true);
}
function onTacClick(e) {
  const t = e.target;
  if (!t || !t.closest) return;
  const chip = t.closest(".mt-tac-chip");
  if (chip) {
    const id = chip.getAttribute("data-id");
    if (!id || !S.result) return;
    S.tac.sel = id; S.tac.cardOpen = true;
    updateTactics(true);
    return;
  }
  const vb = t.closest(".mt-tac-verdict button");
  if (vb) { S.tac.verdict = vb.getAttribute("data-verdict") === "lose" ? "lose" : "win"; updateTactics(false); return; }
  if (t.closest(".mt-tac-close")) { S.tac.cardOpen = false; updateTactics(false); return; }
  if (t.closest(".mt-tac-memo-btn")) { saveTacMemo(); return; }
  if (t.closest(".mt-tac-memodel-btn")) { deleteMemoAtNow(); return; }
  const go = t.closest(".mt-memo-go");
  if (go) {
    const it = go.closest(".mt-tac-memo-item"); const i = parseInt(it.getAttribute("data-i"), 10);
    const mm = S.tac.memos[i]; if (!mm) return;
    openTacCard(mm.id, mm.verdict, Number(mm.t) || 0);
    return;
  }
  const del = t.closest(".mt-memo-del");
  if (del) { const i = parseInt(del.getAttribute("data-i"), 10); deleteTacMemo(i); return; }
}
function renderGuide() {
  const box = $("mtTacGuideList"); if (!box) return;
  const note = $("mtTacGuideNote");
  if (note) note.textContent = TACTICS_PRINCIPLE + " · 출처는 공개 코칭 자료(ITF·USTA·LTA·Tennis.com·Tennis Ireland 등)의 실제 링크예요.";
  const sub = $("mtTacGuideSub"); if (sub) sub.textContent = "상황별 정석 " + SITUATIONS.length + "종 — 단식·복식 관점";
  box.innerHTML = SITUATIONS.map(s => `<details class="mt-tg-item" data-id="${esc(s.id)}">
    <summary><span class="mt-tg-emoji" aria-hidden="true">${esc(s.emoji)}</span><b class="mt-tg-label">${esc(s.label)}</b><span class="mt-tg-mode">${s.mode === "doubles" ? "복식" : "단식·복식"}</span><span class="mt-tg-arrow" aria-hidden="true">▾</span></summary>
    <div class="mt-tg-body">
      <p class="mt-tg-sum">${esc(s.summary)}</p>
      <div class="mt-tg-block"><h4>✅ 득점 연결 핵심</h4><p>${esc(s.win_tip)}</p></div>
      <div class="mt-tg-block"><h4>🛠 실점했을 때 점검</h4><p>${esc(s.lose_fix)}</p></div>
      <div class="mt-tg-block"><h4>🧭 발 위치·움직임 정석</h4><p>${esc(s.footwork)}</p></div>
      <div class="mt-tg-block"><h4>⚠️ 자주 하는 실수</h4><p>${esc(s.common_mistake)}</p></div>
      <div class="mt-tg-block"><h4>🎯 연습 드릴</h4><p>${esc(s.drill)}</p></div>
      <div class="mt-tg-views"><h4>단식·복식 관점</h4><div><b>단식</b><p>${esc(s.singles_view)}</p></div><div><b>복식</b><p>${esc(s.doubles_view)}</p></div></div>
      <div class="mt-tg-src"><span class="tiny">출처 · </span><a href="${esc(s.source_url)}" target="_blank" rel="noopener noreferrer">${esc(s.source_title)}</a></div>
    </div>
  </details>`).join("");
}
function openGuide() {
  const g = $("mtTacGuide"); if (!g) return;
  g.hidden = false; S.tac.guideOpen = true;
  try { document.body.classList.add("mt-guide-lock"); } catch (e) { /* ignore */ }
}
function closeGuide() {
  const g = $("mtTacGuide"); if (!g) return;
  g.hidden = true; S.tac.guideOpen = false;
  try { document.body.classList.remove("mt-guide-lock"); } catch (e) { /* ignore */ }
}
function metricCard(label, value, sub, extra) {
  return "<div class=\"mt-metric\"><div class=\"mt-m-label\">" + esc(label) + "</div><div class=\"mt-m-value\">" + esc(value) + "</div>" +
    (extra || "") + (sub ? "<div class=\"mt-m-sub\">" + esc(sub) + "</div>" : "") + "</div>";
}
function zonesCard(z) {
  const cell = (v, label, hi) => "<div" + (hi ? " class=\"hl\"" : "") + "><b>" + Math.round(v) + "%</b><span>" + label + "</span></div>";
  return "<div class=\"mt-metric mt-wide\"><div class=\"mt-m-label\">전후 구역 체류 비율 (코트 길이 23.77m · 내 코트 쪽 기준)</div>" +
    "<div class=\"mt-zones\">" +
    cell(z.front, "전위(네트 앞)", false) +
    cell(z.noMansLand, "노맨스랜드", z.noMansLand >= 25) +
    cell(z.nearBaseline, "베이스라인 근처(±1m)", false) +
    cell(z.behindBaseline, "베이스라인 뒤(수비)", false) +
    "</div><div class=\"mt-m-sub\">전위=네트~서비스라인 · 노맨스랜드=서비스라인~베이스라인 1m 앞 · 뒤=베이스라인 +1m 밖</div></div>";
}
function renderMetrics() {
  const r = S.result, m = r.metrics, cal = r.calibrated;
  const lat = m.lat, d = m.depth, side = m.side || null;
  const bar = "<div class=\"mt-latbar\"><i style=\"width:" + lat.left.toFixed(1) + "%;background:#0d9488\"></i><i style=\"width:" + lat.center.toFixed(1) + "%;background:#c9f24b\"></i><i style=\"width:" + lat.right.toFixed(1) + "%;background:#fb923c\"></i></div>";
  const cards = [
    metricCard("총 이동 거리", fmtLen(m.totalDist, cal), cal ? "발 위치 기준 합산" : "화면 기준 상대값"),
    metricCard("평균 이동 속도", fmtSpd(m.avgSpeed, cal), "이동한 시간 기준"),
    metricCard("최대 이동 속도", fmtSpd(m.maxSpeed, cal), "0.3초 창 최대"),
    metricCard("좌우 편중", "좌 " + Math.round(lat.left) + "% · 중앙 " + Math.round(lat.center) + "% · 우 " + Math.round(lat.right) + "%", "화면에서 보는 좌/우", bar),
    (m.zones ? zonesCard(m.zones) : metricCard("전후 구역 체류", "코트 4점 설정 시 정확 계산",
      "건너뛰기 모드(상대 %): 화면 기준 아래 " + Math.round(d.behind) + "% · 가운데 " + Math.round(d.near) + "% · 위 " + Math.round(d.net) + "%")),
    metricCard("코트 안 진입 비율", Math.round(m.insideCourt) + "%", cal ? "사이드라인 안 · 베이스라인 앞(라인 포함)에서 머문 비율" : "화면 기준(사이드라인 안·하단 기준선 위)"),
    ...(r.mode === "doubles" && m.doublesTactic ? [metricCard("센터 통로 열림(바깥쪽 이탈)", Math.round(m.doublesTactic.centerOpenPct) + "%",
      "담당 반코트 중앙에서 바깥 1.37m(복도 폭) 초과 체류 · 편차 평균 " + fmtLen(Math.abs(m.doublesTactic.outwardMean), cal))] : []),
    metricCard("중앙 회복률", m.recovery.count ? Math.round(m.recovery.ratio * 100) + "%" : "측정 불가",
      (m.recovery.count ? "이동 정점 " + m.recovery.count + "회 · 2.5초 내 복귀" : "크게 벗어난 이동 정점 없음") + " · 기준 " + (r.mode === "singles" ? "단식 정중앙" : (side === "ad" ? "복식 애드(좌) 반코트" : "복식 듀스(우) 반코트"))),
    metricCard("평균 중앙 편차", fmtLen(m.centerDevMean, cal), "회복 기준점(" + homeLabel(r.mode, cal, side) + ")과의 거리"),
    metricCard("발 검출률", Math.round(m.okRatio * 100) + "%", m.nOk + "/" + m.N + " 프레임")
  ];
  $("mtMetrics").innerHTML = cards.join("");
}

function roundRectPath(cx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  cx.beginPath();
  cx.moveTo(x + rr, y);
  cx.arcTo(x + w, y, x + w, y + h, rr);
  cx.arcTo(x + w, y + h, x, y + h, rr);
  cx.arcTo(x, y + h, x, y, rr);
  cx.arcTo(x, y, x + w, y, rr);
  cx.closePath();
}
function courtMaps(r, tv) {
  const cal = r.calibrated;
  return {
    x: p => cal ? tv.x(p.x) : tv.x(Math.max(-0.1, Math.min(1.1, p.x / 100)) * tv.W),
    y: p => cal ? tv.y(p.y) : tv.y(Math.max(-0.1, Math.min(1.1, p.y / 100)) * tv.L)
  };
}
// 정적 레이어: 코트 + 히트맵 + 궤적 (재생 중 매 프레임 다시 그리지 않는다)
function buildCourtStatic() {
  const r = S.result; if (!r) return;
  const cv = $("mtCourtCanvas");
  const off = document.createElement("canvas"); off.width = cv.width; off.height = cv.height;
  const cx = off.getContext("2d");
  const cw = off.width, ch = off.height;
  const tv = makeTopView(cw, ch, r.mode, { left: 56, right: 56, top: 54, bottom: 46 });
  const x0 = tv.x(0), y0 = tv.y(0), x1 = tv.x(tv.W), y1 = tv.y(tv.L);
  // 바닥
  roundRectPath(cx, x0 - 16, y0 - 16, (x1 - x0) + 32, (y1 - y0) + 32, 16);
  cx.fillStyle = "#0b2a18"; cx.fill();
  const g = cx.createLinearGradient(0, y0, 0, y1);
  g.addColorStop(0, "#16653a"); g.addColorStop(1, "#0c3d22");
  cx.fillStyle = g; cx.fillRect(x0, y0, x1 - x0, y1 - y0);
  // 코트 라인
  cx.strokeStyle = "rgba(255,255,255,.92)"; cx.lineWidth = 3; cx.lineCap = "round";
  for (const L of courtLines(r.mode)) {
    cx.beginPath(); cx.moveTo(tv.x(L[0]), tv.y(L[1])); cx.lineTo(tv.x(L[2]), tv.y(L[3])); cx.stroke();
  }
  cx.strokeStyle = "rgba(255,255,255,.5)"; cx.lineWidth = 2;
  for (const L of singlesLines(r.mode)) {
    cx.beginPath(); cx.moveTo(tv.x(L[0]), tv.y(L[1])); cx.lineTo(tv.x(L[2]), tv.y(L[3])); cx.stroke();
  }
  // 네트
  cx.strokeStyle = "rgba(255,255,255,.85)"; cx.lineWidth = 3; cx.setLineDash([10, 7]);
  cx.beginPath(); cx.moveTo(tv.x(-COURT.NET_POST), tv.y(tv.L / 2)); cx.lineTo(tv.x(tv.W + COURT.NET_POST), tv.y(tv.L / 2)); cx.stroke();
  cx.setLineDash([]);
  // 라벨
  cx.fillStyle = "rgba(255,255,255,.78)"; cx.font = "700 19px system-ui, sans-serif"; cx.textAlign = "center"; cx.textBaseline = "middle";
  cx.fillText("상대 진영", tv.x(tv.W / 2), y0 - 30);
  cx.fillText("내 진영", tv.x(tv.W / 2), y1 + 30);
  cx.save(); cx.translate(x0 - 22, tv.y(tv.L / 2)); cx.rotate(-Math.PI / 2); cx.fillText("네트", 0, 0); cx.restore();

  const pts = (S.track && S.track.points) ? S.track.points : [];
  const map = courtMaps(r, tv);
  // 히트맵(방사형 그라디언트 누적)
  const heat = document.createElement("canvas"); heat.width = cw; heat.height = ch;
  const hx = heat.getContext("2d");
  const rad = r.calibrated ? Math.max(20, 0.95 * tv.scale) : Math.max(24, 0.075 * (y1 - y0));
  for (const p of pts) {
    if (!p.ok) continue;
    const px = map.x(p), py = map.y(p);
    const rg = hx.createRadialGradient(px, py, 0, px, py, rad);
    rg.addColorStop(0, "rgba(201,242,75,.20)");
    rg.addColorStop(1, "rgba(201,242,75,0)");
    hx.fillStyle = rg;
    hx.beginPath(); hx.arc(px, py, rad, 0, Math.PI * 2); hx.fill();
  }
  cx.drawImage(heat, 0, 0);
  // 궤적(1초 넘는 끊김은 따로)
  cx.strokeStyle = "rgba(251,146,60,.96)"; cx.lineWidth = 4; cx.lineJoin = "round"; cx.lineCap = "round";
  let seg = [];
  const flush = () => {
    if (seg.length > 1) {
      cx.beginPath();
      seg.forEach((p, i) => { const px = map.x(p), py = map.y(p); if (i) cx.lineTo(px, py); else cx.moveTo(px, py); });
      cx.stroke();
    }
    seg = [];
  };
  let lastT = null;
  for (const p of pts) {
    if (!p.ok) { flush(); lastT = null; continue; }
    if (lastT !== null && p.t - lastT > 1.2) flush();
    seg.push(p); lastT = p.t;
  }
  flush();
  // 시작 표시
  const first = pts.find(p => p.ok);
  if (first) {
    const px = map.x(first), py = map.y(first);
    cx.beginPath(); cx.arc(px, py, 9, 0, Math.PI * 2); cx.fillStyle = "#c9f24b"; cx.fill();
    cx.lineWidth = 2; cx.strokeStyle = "#0b2a18"; cx.stroke();
  }
  // 회복 기준점(단식 정중앙 / 복식 담당 반코트 중앙) 표시
  const hmx = map.x({ x: r.metrics.home.x, y: r.metrics.home.y }), hmy = map.y({ x: r.metrics.home.x, y: r.metrics.home.y });
  cx.beginPath(); cx.arc(hmx, hmy, 15, 0, Math.PI * 2); cx.setLineDash([5, 4]); cx.lineWidth = 2.5; cx.strokeStyle = "rgba(125,211,252,.95)"; cx.stroke(); cx.setLineDash([]);
  cx.beginPath(); cx.moveTo(hmx - 8, hmy); cx.lineTo(hmx + 8, hmy); cx.moveTo(hmx, hmy - 8); cx.lineTo(hmx, hmy + 8); cx.stroke();
  cx.fillStyle = "rgba(186,230,253,.95)"; cx.font = "700 15px system-ui, sans-serif"; cx.textAlign = "center"; cx.textBaseline = "bottom";
  cx.fillText("회복 기준", hmx, hmy - 20);
  courtStatic = off;
}
function drawCourt() {
  const cv = $("mtCourtCanvas"), cx = cv.getContext("2d");
  const r = S.result; if (!r) return;
  cx.clearRect(0, 0, cv.width, cv.height);
  if (courtStatic) cx.drawImage(courtStatic, 0, 0);
  const tv = makeTopView(cv.width, cv.height, r.mode, { left: 56, right: 56, top: 54, bottom: 46 });
  const map = courtMaps(r, tv);
  const pts = (S.track && S.track.points) ? S.track.points : [];
  // 현재 위치 핀: 현재 시각과 가장 가까운 검출 프레임
  let best = null, bd = 1e9;
  for (const p of pts) {
    if (!p.ok) continue;
    const d = Math.abs(p.t - S.curT);
    if (d < bd) { bd = d; best = p; }
  }
  if (best && bd <= 1.2) {
    const px = map.x(best), py = map.y(best);
    cx.beginPath(); cx.arc(px, py, 26, 0, Math.PI * 2); cx.fillStyle = "rgba(255,255,255,.20)"; cx.fill();
    cx.beginPath(); cx.arc(px, py, 15, 0, Math.PI * 2); cx.fillStyle = "#ffffff"; cx.fill();
    cx.beginPath(); cx.arc(px, py, 10, 0, Math.PI * 2); cx.fillStyle = "#fb923c"; cx.fill();
  }
}
function drawTimeline() { drawTimelineOn($("mtTimeline")); }
function drawTimelineOn(cv) {
  if (!cv) return;
  const cx = cv.getContext("2d");
  const W = cv.width, H = cv.height;
  cx.clearRect(0, 0, W, H);
  const r = S.result; if (!r) return;
  const t0 = r.t0, dur = Math.max(0.001, r.t1 - r.t0);
  roundRectPath(cx, 0, 14, W, H - 28, 12); cx.fillStyle = "rgba(20,83,45,.12)"; cx.fill();
  const segs = r.tags.segments;
  cx.textBaseline = "middle";
  for (const s of segs) {
    const x0 = (s.t0 - t0) / dur * W, x1 = (s.t1 - t0) / dur * W;
    const w = Math.max(6, x1 - x0);
    roundRectPath(cx, x0, 14, w, H - 28, 8); cx.fillStyle = s.color; cx.fill();
    if (w > 58) {
      cx.fillStyle = "#ffffff"; cx.font = "700 18px system-ui, sans-serif"; cx.textAlign = "center";
      cx.fillText(s.short, x0 + w / 2, H / 2 + 1);
    }
  }
  if (!segs.length) {
    cx.fillStyle = "rgba(16,35,26,.65)"; cx.font = "600 18px system-ui, sans-serif"; cx.textAlign = "center";
    cx.fillText("검출된 이동 태그 없음", W / 2, H / 2 + 1);
  }
  // 초 눈금
  if (dur <= 40) {
    cx.fillStyle = "rgba(16,35,26,.55)"; cx.font = "600 13px system-ui, sans-serif"; cx.textAlign = "center"; cx.textBaseline = "top";
    const step = dur <= 12 ? 2 : 5;
    for (let t = 0; t <= dur + 1e-6; t += step) cx.fillText(Math.round(t) + "초", Math.min(W - 12, Math.max(12, t / dur * W)), H - 12);
  }
  // 플레이헤드
  const p = Math.max(0, Math.min(1, (S.curT - t0) / dur));
  const px = Math.max(2, Math.min(W - 2, p * W));
  cx.strokeStyle = "#111827"; cx.lineWidth = 3;
  cx.beginPath(); cx.moveTo(px, 4); cx.lineTo(px, H - 4); cx.stroke();
  cx.beginPath(); cx.arc(px, 9, 6, 0, Math.PI * 2); cx.fillStyle = "#111827"; cx.fill();
  // 2.7: 저장한 '이 순간 메모' 핀 마커 (타임라인 위)
  const memos = (S.tac && S.tac.memos) || [];
  for (const mm of memos) {
    const mx = Math.max(5, Math.min(W - 5, (Number(mm.t) || 0) / dur * W));
    cx.beginPath(); cx.arc(mx, 8, 6, 0, Math.PI * 2); cx.fillStyle = "#f59e0b"; cx.fill();
    cx.lineWidth = 2; cx.strokeStyle = "#ffffff"; cx.stroke();
    cx.beginPath(); cx.arc(mx, 8, 2, 0, Math.PI * 2); cx.fillStyle = "#111827"; cx.fill();
    cx.strokeStyle = "#f59e0b"; cx.lineWidth = 2;
    cx.beginPath(); cx.moveTo(mx, 14); cx.lineTo(mx, 19); cx.stroke();
  }
}
function renderTagChips() {
  const box = $("mtTagChips"), r = S.result, t0 = r.t0;
  const segs = r.tags.segments;
  if (!segs.length) {
    box.innerHTML = "<span class=\"empty\">검출된 이동 태그가 없어요(정지 구간뿐이거나 이동이 문턱값 아래).</span>";
    return;
  }
  box.innerHTML = segs.map((s, i) =>
    "<button type=\"button\" class=\"mt-tagchip" + (i === S.tagSel ? " on" : "") + "\" data-i=\"" + i + "\" style=\"--tc:" + s.color + "\">" +
    "<i></i>" + esc(s.short) + " " + (s.t0 - t0).toFixed(1) + "~" + (s.t1 - t0).toFixed(1) + "초</button>"
  ).join("");
}
function markChip(idx) {
  const box = $("mtTagChips");
  Array.from(box.querySelectorAll(".mt-tagchip")).forEach((b, i) => b.classList.toggle("on", i === idx));
}
function renderAdvice() {
  const r = S.result;
  const toneCls = t => t === "warn" ? "warn" : (t === "good" ? "good" : "info");
  $("mtAdviceList").innerHTML = r.advice.map(a =>
    "<div class=\"mt-advice " + toneCls(a.tone) + "\"><div class=\"mt-adv-title\">" + esc(a.title) + "</div>" +
    "<div class=\"mt-adv-line\">" + esc(a.line) + "</div>" +
    "<div class=\"mt-adv-basis\">근거 · " + esc(a.basis || "–") + "</div></div>"
  ).join("");
}

// ── "이 순간" 동기화 ─────────────────────────────────────────────────────────
function nearestOk(t) {
  const pts = (S.track && S.track.points) ? S.track.points : [];
  let best = null, bd = 1e9;
  for (const p of pts) {
    if (!p.ok) continue;
    const d = Math.abs(p.t - t);
    if (d < bd) { bd = d; best = p; }
  }
  return bd <= 1.2 ? best : null;
}
// ── 3.12: 집중 보기 단순화 — 1줄 핵심 안내 · 번호 장면 버튼 · 장면별 코칭 카드 ──────
//  · 영상 바로 아래: "먼저 볼 핵심 · 백페달(2.9초) → 사이드 → … — 아래 번호를 눌러 보세요"
//  · 재생바 바로 아래: 1. 백페달 / 2. 사이드 / 3. … 번호 버튼(현재 장면 하이라이트, 탭하면 그 장면으로 이동)
//  · 복잡한 타임라인 캠버스 · 중복 연습 드릴은 장면 카드 하나(제목 · 한 줄 이유 · 접히는 '연습 드릴 보기')로 합쳤다.
function focusSegIndexAt(t) {
  const r = S.result; if (!r) return -1;
  const segs = (r.tags && r.tags.segments) || [];
  for (let i = 0; i < segs.length; i++) {
    if (t >= segs[i].t0 - 1e-6 && t <= segs[i].t1 + 1e-6) return i;
  }
  return -1;
}
function renderFocusScenes() {
  const box = $("mtFocusScenes"), r = S.result;
  if (!box || !r) return;
  const segs = (r.tags && r.tags.segments) || [];
  const t0 = r.t0;
  if (!segs.length) {
    box.innerHTML = '<span class="mt-focus-scenes-empty">뚜렷한 이동 장면이 없어요 — 재생바로 영상을 넘겨 보세요.</span>';
    return;
  }
  const memos = (S.tac && S.tac.memos) || [];
  box.innerHTML = segs.map((s, i) => {
    const start = Math.max(0, s.t0 - t0);
    const hasMemo = memos.some(mm => {
      const mt = r.t0 + (Number(mm.t) || 0);
      return mt >= s.t0 - 1e-6 && mt <= s.t1 + 1e-6;
    });
    return '<button type="button" class="mt-focus-scene" data-i="' + i + '" style="--tc:' + esc(s.color) + '" aria-pressed="false">' +
      '<b>' + (i + 1) + '.</b> ' + esc(s.short || s.label || ("장면 " + (i + 1))) +
      (hasMemo ? ' <i class="mt-scene-memo" aria-label="메모 저장됨">📌</i>' : '') +
      ' <span>' + start.toFixed(1) + '초</span></button>';
  }).join("");
}
function syncFocusScenes() {
  const box = $("mtFocusScenes");
  if (!box) return;
  const idx = focusSegIndexAt(S.curT);
  const changed = S.focusSceneSel !== idx;
  if (changed) {
    S.focusSceneSel = idx;
    box.querySelectorAll(".mt-focus-scene").forEach((b) => {
      const on = parseInt(b.getAttribute("data-i"), 10) === idx;
      b.classList.toggle("on", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
    });
    if (idx >= 0) {
      const cur = box.querySelector('.mt-focus-scene[data-i="' + idx + '"]');
      if (cur && typeof cur.scrollIntoView === "function") { try { cur.scrollIntoView({ block: "nearest", inline: "nearest" }); } catch (e) { /* ignore */ } }
    }
  }
}
function updateFocusKey() {
  const el = $("mtFocusKeyText"), hint = $("mtFocusKeyHint"), r = S.result;
  if (!el || !r) return;
  const segs = (r.tags && r.tags.segments) || [];
  let txt = "";
  if (segs.length) {
    const names = segs.slice(0, 4).map((s, i) => {
      const nm = s.short || s.label || ("장면 " + (i + 1));
      return i === 0 ? (nm + "(" + Math.max(0, s.t0 - r.t0).toFixed(1) + "초)") : nm;
    });
    txt = names.join(" → ") + (segs.length > 4 ? " → …" : "");
  } else {
    const c = S.commentary;
    txt = c && c.conclusion ? c.conclusion.title : "이 구간의 발 움직임을 재생바로 확인해 보세요";
  }
  el.textContent = txt;
  el.title = txt;
  if (hint) hint.hidden = !segs.length;
}
function speedAt(t) {
  const pts = (S.track && S.track.points) ? S.track.points : [];
  let a = null, b = null;
  for (const p of pts) {
    if (!p.ok) continue;
    if (p.t <= t && (!a || p.t > a.t)) a = p;
    if (p.t >= t && (!b || p.t < b.t)) b = p;
  }
  if (!a || !b || b.t - a.t < 1e-6) return 0;
  if (Math.abs(a.t - t) > 0.45 || Math.abs(b.t - t) > 0.45) return 0;
  return Math.hypot(b.x - a.x, b.y - a.y) / (b.t - a.t);
}
function posText(p, r) {
  if (r.calibrated) {
    const W = r.metrics.W, L = r.metrics.L;
    const zone = p.x < W / 3 ? "좌측" : (p.x > 2 * W / 3 ? "우측" : "중앙");
    const depth = p.y > L ? ("베이스라인 뒤 " + r1(p.y - L).toFixed(1) + "m") : ("베이스라인 앞 " + r1(L - p.y).toFixed(1) + "m");
    return zone + " · " + depth;
  }
  const zone = p.x < 33.3 ? "좌측" : (p.x > 66.7 ? "우측" : "중앙");
  return zone + " · 화면 위에서 " + Math.round(p.y) + "%";
}
function syncNow() {
  const r = S.result; if (!r) return;
  const t0 = r.t0, dur = Math.max(0.001, r.t1 - r.t0);
  const rel = Math.max(0, Math.min(dur, S.curT - t0));
  $("mtTime").textContent = rel.toFixed(2) + " / " + dur.toFixed(2) + "초";
  $("mtScrub").value = String(Math.round(rel / dur * 1000));
  const seg = r.tags.segments.find(s => S.curT >= s.t0 - 1e-6 && S.curT <= s.t1 + 1e-6) || null;
  const tagEl = $("mtNowTag");
  if (seg) { tagEl.textContent = seg.label; tagEl.style.background = seg.color; tagEl.style.color = "#ffffff"; }
  else { tagEl.textContent = "이동 태그 없음"; tagEl.style.background = "rgba(20,83,45,.12)"; tagEl.style.color = ""; }
  const adv = adviceForTag(seg ? seg.type : null, r.metrics, seg);
  $("mtNowTitle").textContent = adv.title;
  $("mtNowLine").textContent = adv.line;
  const pos = nearestOk(S.curT);
  let basis = adv.basis || "";
  if (pos) basis += " · 현재 위치 " + posText(pos, r) + " · 속도 " + r1(speedAt(S.curT)).toFixed(1) + (r.calibrated ? " m/s" : " %/s");
  $("mtNowBasis").textContent = basis;
  const idx = seg ? r.tags.segments.indexOf(seg) : -1;
  if (idx !== S.tagSel) { S.tagSel = idx; markChip(idx); }
  drawCourt();
  drawTimeline();
  syncFocusNow();
  syncAutoNow();                                         // 2.8: 현재 시각의 장면 항목을 자동 해설 카드에서 실시간 하이라이트
  if (S.tac.cardOpen && S.tac.sel) updateTacCard(false);   // 2.7: 영상 시간·발 위치에 맞춰 '실측 연동 한 줄' 갱신
}
// ── 2.4: 집중 보기(전체 화면) 플레이어 ─────────────────────────────────────
function activeVideo() {
  return (S.focusOpen && $("mtFocusVideo")) ? $("mtFocusVideo") : $("mtVideo");
}
function setPlayButtons(playing) {
  const b = $("mtPlay");
  if (b) { b.textContent = playing ? "❚❚" : "▶"; b.setAttribute("aria-pressed", playing ? "true" : "false"); b.setAttribute("aria-label", playing ? "일시정지" : "재생"); }
  const f = $("mtFocusPlay");
  if (f) { f.textContent = playing ? "❚❚" : "▶"; f.setAttribute("aria-pressed", playing ? "true" : "false"); f.setAttribute("aria-label", playing ? "일시정지" : "재생"); }
}
function syncFocusNow() {
  if (!S.focusOpen) return;
  const r = S.result; if (!r) return;
  const t0 = r.t0, dur = Math.max(0.001, r.t1 - r.t0);
  const rel = Math.max(0, Math.min(dur, S.curT - t0));
  $("mtFocusTime").textContent = rel.toFixed(2) + " / " + dur.toFixed(2) + "초";
  $("mtFocusScrub").value = String(Math.round(rel / dur * 1000));
  const seg = r.tags.segments.find(s => S.curT >= s.t0 - 1e-6 && S.curT <= s.t1 + 1e-6) || null;
  const tagTxt = seg ? seg.label : "이동 태그 없음";
  const vt = $("mtFocusVideoTag");
  vt.textContent = tagTxt;
  if (seg) { vt.style.background = seg.color; vt.style.color = "#ffffff"; }
  else { vt.style.background = "rgba(15,23,42,.72)"; vt.style.color = "#e5e7eb"; }
  const ct = $("mtFocusCardTag");
  ct.textContent = tagTxt;
  if (seg) { ct.style.background = seg.color; ct.style.color = "#ffffff"; }
  else { ct.style.background = "rgba(20,83,45,.12)"; ct.style.color = ""; }
  $("mtFocusWhen").textContent = rel.toFixed(2) + "초" + (seg ? " · " + (seg.t1 - seg.t0).toFixed(1) + "초 구간" : " · 태그 없음");
  const adv = adviceForTag(seg ? seg.type : null, r.metrics, seg);
  $("mtFocusTitle").textContent = adv.title;
  $("mtFocusLine").textContent = adv.line;
  const pos = nearestOk(S.curT);
  let basis = adv.basis || "";
  if (pos) basis += " · 현재 위치 " + posText(pos, r) + " · 속도 " + r1(speedAt(S.curT)).toFixed(1) + (r.calibrated ? " m/s" : " %/s");
  $("mtFocusBasis").textContent = basis;
  // 검출된 발 위치 마커만 표시(공 추적·궤적 아님)
  const pin = $("mtFocusPin");
  if (pos && typeof pos.u === "number" && isFinite(pos.u) && typeof pos.v === "number" && isFinite(pos.v)) {
    pin.style.left = (Math.max(0, Math.min(1, pos.u)) * 100).toFixed(1) + "%";
    pin.style.top = (Math.max(0, Math.min(1, pos.v)) * 100).toFixed(1) + "%";
    pin.hidden = false;
  } else { pin.hidden = true; }
  const fc = $("mtFocusTimeline");
  if (fc) drawTimelineOn(fc);
  syncFocusScenes();
}
// 타임라인 캔버스를 스크러버로 사용(결과 화면 · 집중 보기 공용)
function bindTimelineScrub(cv) {
  if (!cv) return;
  const timeFromEvent = e => {
    const r = S.result; if (!r) return null;
    const rc = cv.getBoundingClientRect();
    const p = Math.max(0, Math.min(1, (e.clientX - rc.left) / Math.max(1, rc.width)));
    return r.t0 + p * (r.t1 - r.t0);
  };
  let drag = false;
  cv.addEventListener("pointerdown", e => { drag = true; try { cv.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ } const t = timeFromEvent(e); if (t !== null) { pausePlay(); seekTo(t); } e.preventDefault(); });
  cv.addEventListener("pointermove", e => { if (!drag) return; const t = timeFromEvent(e); if (t !== null) seekTo(t); });
  cv.addEventListener("pointerup", e => { drag = false; try { cv.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ } });
  cv.addEventListener("pointercancel", () => { drag = false; });
}
// 2.8: 집중 보기 영상 로드 직후 — 사용자가 시각을 옮기기 전이면 자동 시작 시각(첫 이동 태그)으로 다시 고정한다.
//      (실기기 WebView 에서 메타데이터 로드 전에 currentTime 을 잡으면 위치가 어긋나는 경우 대비)
function enforceFocusStart() {
  if (!S.focusOpen || S.playing || S.focusTouched || !S.result) return;
  const fv = $("mtFocusVideo"); if (!fv || fv.readyState < 1) return;
  if (Math.abs((fv.currentTime || 0) - S.curT) < 0.05) return;
  try { fv.currentTime = S.curT; } catch (e) { /* ignore */ }
}
function openFocus(startT) {
  const r = S.result; if (!r || r.savedOnly) return;
  pausePlay();
  S.focusOpen = true;
  const fv = $("mtFocusVideo");
  if (fv.getAttribute("src") !== S.url) fv.src = S.url;
  // 2.8: 자동 시작 시각 = 첫 번째 이동 태그 시각(태그가 0개일 때만 t0) · 결과 항목 탭이면 그 시각
  const nSeg = (r.tags && r.tags.segments || []).length;
  const idLine = identityLine(nSeg);
  S.focusTouched = false;
  S.curT = (typeof startT === "number" && isFinite(startT)) ? Math.max(r.t0, Math.min(r.t1, startT)) : autoStartTime(r);
  try { fv.currentTime = S.curT; } catch (e) { /* ignore */ }
  const dur = r.t1 - r.t0;
  $("mtFocusSub").textContent = idLine + " · 구간 " + r.t0.toFixed(1) + "~" + r.t1.toFixed(1) + "초 (" + dur.toFixed(1) + "초) · " +
    (r.calibrated ? "실제 거리 m · " + (r.mode === "singles" ? "단식" : "복식") : "화면 상대 %") + " · " + modelLabel(r.model);
  const honest = document.querySelector("#mtFocus .mt-focus-honest");
  if (honest) honest.textContent = "가까운 선수 1명 · 공 추적 미포함";
  const mm = r.metrics;
  const lowTxt = (mm.okRatio < 0.4) ? ("⚠️ 발 검출률 낮음 (" + Math.round(mm.okRatio * 100) + "%) — 참고용 수치 · ") : "";
  $("mtFocusSummary").textContent = lowTxt + "이 구간 요약 · " + idLine + " · 총 이동 " + fmtLen(mm.totalDist, r.calibrated) + " · 평균 " + fmtSpd(mm.avgSpeed, r.calibrated) +
    " · 최대 " + fmtSpd(mm.maxSpeed, r.calibrated) + " · 중앙 회복률 " + (mm.recovery && mm.recovery.count ? Math.round(mm.recovery.ratio * 100) + "%" : "측정 불가") +
    " · 발 검출 " + r.nOk + "/" + r.N + " (" + Math.round(mm.okRatio * 100) + "%)";
  const wrap = $("mtFocusWrap");
  if (wrap) {
    const w = r.W || 16, h = r.H || 9;
    wrap.style.aspectRatio = (w > 0 && h > 0) ? (w + " / " + h) : "16 / 9";
  }
  $("mtFocus").hidden = false;
  try { document.body.classList.add("mt-focus-lock"); } catch (e) { /* ignore */ }
  S.curT = Math.max(r.t0, Math.min(r.t1, S.curT));
  // 3.12: 장면 상태 초기화 + 장면 목록·키 포인트 배너 갱신
  S.focusSceneSel = -1;
  renderFocusScenes();
  updateFocusKey();
  const fdt = $("mtFocusDrillText");
  const fdd = $("mtFocusDrill");
  if (fdt) fdt.textContent = (S.commentary && S.commentary.drill) || "";
  if (fdd) fdd.hidden = !(S.commentary && S.commentary.drill);
  S.auto.open = false;                              // 3.12: 집중 보기는 장면 카드 · 번호 버튼이 먼저 — 자동 해설은 접어 둔다
  const sc = $("mtFocusScroll"); if (sc) sc.scrollTop = 0;
  updateAutoCommentary(false);
  setPlayButtons(false);
  try { fv.currentTime = S.curT; } catch (e) { /* ignore */ }
  syncNow();
}
function closeFocus(silent) {
  if (!S.focusOpen) return;
  pausePlay();
  S.focusOpen = false;
  const f = $("mtFocus"); if (f) f.hidden = true;
  try { document.body.classList.remove("mt-focus-lock"); } catch (e) { /* ignore */ }
  const v = $("mtVideo");
  try { if (v && S.result) v.currentTime = S.curT; } catch (e) { /* ignore */ }
  setPlayButtons(false);
  if (!silent) { try { $("mtResult").scrollIntoView({ behavior: "smooth", block: "start" }); } catch (e) { /* ignore */ } }
}
function seekTo(t) {
  const r = S.result; if (!r) return;
  const abs = Math.max(r.t0, Math.min(r.t1, t));
  S.curT = abs;
  S.focusTouched = true;
  if (!r.savedOnly) { const v = activeVideo(); try { v.currentTime = abs; } catch (e) { /* ignore */ } }
  syncNow();
}
function startPlay() {
  const r = S.result;
  const v = activeVideo();
  if (!r || r.savedOnly) return;
  if (S.curT >= r.t1 - 0.03) S.curT = r.t0;
  S.focusTouched = true;
  try { v.currentTime = S.curT; } catch (e) { /* ignore */ }
  try { const p = v.play(); if (p && p.catch) p.catch(() => { /* 자동재생 거부 */ }); } catch (e) { /* ignore */ }
  S.playing = true;
  setPlayButtons(true);
  const tick = () => {
    if (!S.playing) return;
    const r2 = S.result; if (!r2) return;
    const vv = activeVideo();
    S.curT = vv.currentTime;
    if (S.curT >= r2.t1 - 0.02) { S.curT = r2.t1; pausePlay(); syncNow(); return; }
    syncNow();
    S.raf = requestAnimationFrame(tick);
  };
  S.raf = requestAnimationFrame(tick);
}
function pausePlay() {
  S.playing = false;
  if (S.raf) cancelAnimationFrame(S.raf);
  S.raf = 0;
  try { $("mtVideo").pause(); } catch (e) { /* ignore */ }
  try { $("mtFocusVideo").pause(); } catch (e) { /* ignore */ }
  setPlayButtons(false);
}
function togglePlay() { if (S.playing) pausePlay(); else startPlay(); }
function jumpSeg(dir) {
  const r = S.result; if (!r) return;
  const segs = r.tags.segments;
  if (!segs.length) { seekTo(S.curT + dir * Math.max(1, (r.t1 - r.t0) / 6)); return; }
  if (dir > 0) {
    const next = segs.find(s => s.t0 > S.curT + 0.05);
    if (next) seekTo(next.t0 + 0.02); else seekTo(r.t1);
  } else {
    const cur = segs.find(s => S.curT >= s.t0 - 0.02 && S.curT <= s.t1 + 0.02);
    if (cur && S.curT - cur.t0 > 0.4) { seekTo(cur.t0 + 0.02); return; }
    const before = cur ? cur.t0 : S.curT;
    const prev = segs.filter(s => s.t1 < before - 0.02).pop();
    if (prev) seekTo(prev.t0 + 0.02); else seekTo(r.t0);
  }
}

// ── 저장 · 불러오기 · 삭제 ───────────────────────────────────────────────────
function rnd(v) { return Math.round(v * 100) / 100; }
function rndObj(o) { const out = {}; for (const k in o) out[k] = rnd(o[k]); return out; }
function buildSummaryRecord() {
  const r = S.result, m = r.metrics, t0 = r.t0;
  const pts = (S.track && S.track.points) ? S.track.points.filter(p => p.ok) : [];
  return {
    ts: Date.now(), v: 1, dur: rnd(r.t1 - r.t0), fps: r.fps, N: r.N, nOk: r.nOk, model: r.model || "lite",
    calibrated: r.calibrated, mode: r.mode, side: r.metrics.side || null, W: r.W,
    metrics: {
      unit: m.unit, W: m.W, L: m.L, U: m.U, home: { x: rnd(m.home.x), y: rnd(m.home.y) },
      nOk: m.nOk, N: m.N, okRatio: rnd(m.okRatio),
      totalDist: rnd(m.totalDist), avgSpeed: rnd(m.avgSpeed), maxSpeed: rnd(m.maxSpeed),
      lat: rndObj(m.lat), depth: rndObj(m.depth),
      centerDevMean: rnd(m.centerDevMean), centerDevMax: rnd(m.centerDevMax),
      insideCourt: rnd(m.insideCourt),
      zones: m.zones ? { front: rnd(m.zones.front), noMansLand: rnd(m.zones.noMansLand), nearBaseline: rnd(m.zones.nearBaseline), behindBaseline: rnd(m.zones.behindBaseline) } : null,
      doublesTactic: m.doublesTactic ? { side: m.doublesTactic.side, lateralDevMean: rnd(m.doublesTactic.lateralDevMean), outwardMean: rnd(m.doublesTactic.outwardMean), centerOpenPct: rnd(m.doublesTactic.centerOpenPct) } : null,
      recovery: { count: m.recovery.count, ratio: m.recovery.ratio === null ? null : rnd(m.recovery.ratio) }
    },
    tags: r.tags.segments.map(s => ({ type: s.type, t0: rnd(s.t0 - t0), t1: rnd(s.t1 - t0), dur: rnd(s.dur), meanSpeed: rnd(s.meanSpeed), dx: rnd(s.dx), dy: rnd(s.dy) })),
    track: pts.map(p => [rnd(p.t - t0), rnd(p.x), rnd(p.y)]),
    advice: r.advice.map(a => ({ key: a.key, tone: a.tone, title: a.title, line: a.line, basis: a.basis })),
    // 2.7: 상황별 코칭 '이 순간 메모' — 영상 파일 없이 요약과 함께 저장/불러오기/삭제
    memos: (S.tac.memos || []).map(x => ({ id: x.id, label: x.label, verdict: x.verdict, t: rnd(Number(x.t) || 0), time: x.time || "", text: String(x.text || "").slice(0, 400) }))
  };
}
function recordToResult(rec) {
  const m = Object.assign({ valid: true, calibrated: !!rec.calibrated, mode: rec.mode, side: rec.side || null }, rec.metrics);
  const segs = (rec.tags || []).map((s, k) => {
    const meta = TAG_META[s.type] || { label: s.type, short: s.type, color: "#666" };
    return Object.assign({ k: k, label: meta.label, short: meta.short, color: meta.color }, s);
  });
  const points = (rec.track || []).map(a => ({ t: a[0], ok: true, x: a[1], y: a[2] }));
  const track = { calibrated: !!rec.calibrated, mode: rec.mode, unit: rec.calibrated ? "m" : "%", W: m.W, L: m.L, points: points };
  return {
    ts: rec.ts, calibrated: !!rec.calibrated, mode: rec.mode, model: rec.model || "lite", t0: 0, t1: rec.dur, fps: rec.fps, W: rec.W, H: 0,
    N: rec.N, nOk: rec.nOk, metrics: m,
    tags: { segments: segs, counts: {}, splitSteps: 0, fastStarts: 0, splitRatio: null },
    advice: rec.advice || [], savedOnly: true, record: rec, memos: rec.memos || []
  };
}
function doSave() {
  if (!S.result) return;
  const rec = buildSummaryRecord();
  const key = saveMatchRecord(rec);
  S.recordKey = key;
  $("mtSaveNote").textContent = key ? "저장됨 ✓" : "저장 공간이 부족해 저장하지 못했어요";
  renderHistory();
}
function fmtDate(ts) {
  const d = new Date(ts), p = n => (n < 10 ? "0" : "") + n;
  return (d.getMonth() + 1) + "." + p(d.getDate()) + " " + p(d.getHours()) + ":" + p(d.getMinutes());
}
function renderHistory() {
  const list = listMatchRecords();
  const el = $("mtHistList");
  if (!list.length) {
    el.innerHTML = "<p class=\"empty\">아직 경기 분석 기록이 없어요. 첫 영상을 분석해 보세요.</p>";
    $("mtHistClear").hidden = true;
    return;
  }
  $("mtHistClear").hidden = false;
  el.innerHTML = list.slice(0, 20).map(rec => {
    const m = rec.metrics || {};
    const u = rec.calibrated ? "m" : "%";
    const recTxt = (m.recovery && m.recovery.count) ? ("회복 " + Math.round((m.recovery.ratio || 0) * 100) + "%") : "회복 –";
    return "<div class=\"mt-hist-item\">" +
      "<div class=\"mt-hist-left\"><div class=\"mt-hist-date\">" + fmtDate(rec.ts) + " · " + (rec.calibrated ? (rec.mode === "singles" ? "단식" : "복식") + " m" : "화면 %") + "</div>" +
      "<div class=\"mt-hist-main\">" + r1(rec.dur || 0).toFixed(1) + "초 · " + (rec.fps || 10) + "fps · 총 이동 " + r1(m.totalDist || 0).toFixed(1) + " " + u + " · " + recTxt + "</div></div>" +
      "<div class=\"mt-hist-btns\"><button type=\"button\" class=\"ghost small\" data-load=\"" + esc(rec._key) + "\">불러오기</button>" +
      "<button type=\"button\" class=\"ghost small\" data-del=\"" + esc(rec._key) + "\">삭제</button></div></div>";
  }).join("");
}
function loadRecord(key) {
  const rec = listMatchRecords().find(r => r._key === key);
  if (!rec) return;
  pausePlay();
  if (S.focusOpen) closeFocus(true);
  S.result = recordToResult(rec);
  S.track = { calibrated: S.result.calibrated, mode: S.result.mode, unit: S.result.calibrated ? "m" : "%",
    W: S.result.metrics.W, L: S.result.metrics.L, points: (rec.track || []).map(a => ({ t: a[0], ok: true, x: a[1], y: a[2] })) };
  S.savedOnly = true; S.tagSel = -1; S.curT = 0;
  S.metricsOpen = false;
  S.tac.sel = null; S.tac.cardOpen = false; S.tac.verdict = "win"; S.tac.srcOpen = false;
  S.tac.memos = (rec.memos || []).map(x => ({ id: x.id, label: x.label, verdict: x.verdict === "lose" ? "lose" : "win", t: Number(x.t) || 0, time: x.time || "", text: x.text || "" }));
  courtStatic = null;
  $("mtResult").hidden = false;
  renderResult();
  try { $("mtResult").scrollIntoView({ behavior: "smooth", block: "start" }); } catch (e) { /* ignore */ }
}

// 2.4: 모드(단식 / 복식 듀스·애드) · 모델(기본/정밀) 칩과 아코디언 안의 기존 캘리브레이션 컨트롤을 한 상태로 동기화
function syncModeUI() {
  const mode = S.calib.mode === "singles" ? "singles" : "doubles";
  const side = S.calib.side === "ad" ? "ad" : "deuce";
  document.querySelectorAll("#mtModeSeg button").forEach(b => {
    const m = b.getAttribute("data-mode") === "singles" ? "singles" : "doubles";
    const sd = b.getAttribute("data-side") === "ad" ? "ad" : "deuce";
    const on = m === mode && (m === "singles" || sd === side);
    b.classList.toggle("on", on); b.setAttribute("aria-pressed", on ? "true" : "false");
  });
  document.querySelectorAll("#mtCourtMode button").forEach(b => {
    const on = (b.getAttribute("data-mode") === "singles" ? "singles" : "doubles") === mode;
    b.classList.toggle("on", on); b.setAttribute("aria-pressed", on ? "true" : "false");
  });
  document.querySelectorAll("#mtSideSeg button").forEach(b => {
    const on = b.getAttribute("data-side") === side;
    b.classList.toggle("on", on); b.setAttribute("aria-pressed", on ? "true" : "false");
  });
  $("mtSideRow").hidden = mode !== "doubles";
  $("mtCalibRefNote").textContent = refNote(mode, true, side);
}
function setMode(mode, side) {
  S.calib.mode = mode === "singles" ? "singles" : "doubles";
  if (side === "ad" || side === "deuce") S.calib.side = side;
  syncModeUI();
  if ($("mtCalibAcc") && $("mtCalibAcc").open) renderCalib();
}
function setModel(m) {
  S.model = m === "full" ? "full" : "lite";
  document.querySelectorAll("#mtModelSeg button").forEach(b => {
    const on = b.getAttribute("data-model") === S.model;
    b.classList.toggle("on", on); b.setAttribute("aria-pressed", on ? "true" : "false");
  });
}
function openCalibAccordion() {
  const acc = $("mtCalibAcc");
  if (!acc) return;
  const was = acc.open;
  acc.open = true;
  try { acc.scrollIntoView({ behavior: "smooth", block: "start" }); } catch (e) { /* ignore */ }
  if (was) pickFrame(); // 이미 열려 있으면 toggle 이벤트가 발생하지 않으므로 직접 프레임을 다시 잡는다
}

// ── 이벤트 ───────────────────────────────────────────────────────────────────
function bind() {
  $("mtFileInput").addEventListener("change", onFilePicked);
  $("mtScanBtn").addEventListener("click", runScan);
  $("mtScanCancel").addEventListener("click", () => { S.scanCancel = true; $("mtScanText").textContent = "스캔을 멈추는 중…"; });
  $("mtStart").addEventListener("input", () => onRangeChange("start"));
  $("mtEnd").addEventListener("input", () => onRangeChange("end"));
  const onCandTap = e => {
    const b = e.target.closest ? e.target.closest(".mt-cand") : null;
    if (!b || !S.scan || S.busy) return;
    const c = S.scan.candidates[parseInt(b.getAttribute("data-i"), 10)];
    if (!c) return;
    setSelection(c.t0, Math.min(c.t1, c.t0 + MAX_SEG));
    runPrecise(true); // 2.4: 후보 칩 탭 → 4점 없이 바로 2단계(화면 상대 %) → 결과 화면 직행
  };
  $("mtCands").addEventListener("click", onCandTap);
  $("mtCandsAll").addEventListener("click", onCandTap);
  $("mtCandsToggle").addEventListener("click", () => { S.candExpanded = !S.candExpanded; renderScanCard(); });
  $("mtModeSeg").addEventListener("click", e => {
    const b = e.target.closest ? e.target.closest("button") : null;
    if (!b) return;
    const m = b.getAttribute("data-mode") === "singles" ? "singles" : "doubles";
    const sd = m === "singles" ? S.calib.side : (b.getAttribute("data-side") === "ad" ? "ad" : "deuce");
    setMode(m, sd);
  });
  $("mtModelSeg").addEventListener("click", e => {
    const b = e.target.closest ? e.target.closest("button") : null;
    if (!b) return;
    setModel(b.getAttribute("data-model"));
  });
  $("mtQuickRunBtn").addEventListener("click", () => runPrecise(true));
  $("mtRetryFullBtn").addEventListener("click", () => {
    if (S.busy || !S.info) return;
    setModel("full");
    runPrecise(true);
  });
  $("mtRetryLongestBtn").addEventListener("click", () => {
    if (S.busy || !S.info) return;
    const other = longestOtherCandidate();
    if (!other) return;
    setSelection(other.t0, Math.min(other.t1, other.t0 + MAX_SEG));
    runPrecise(true);
  });
  $("mtCalibTime").addEventListener("input", () => {
    $("mtCalibTimeVal").textContent = parseFloat($("mtCalibTime").value).toFixed(2) + "초";
  });
  $("mtCalibTime").addEventListener("change", async () => {
    const t = parseFloat($("mtCalibTime").value);
    S.calib.t = t;
    $("mtCalibTimeVal").textContent = t.toFixed(2) + "초";
    try { await seekVideo($("mtWorkVideo"), t); } catch (e) { /* ignore */ }
    renderCalib();
  });
  document.querySelectorAll("#mtCourtMode button").forEach(b => {
    b.addEventListener("click", () => {
      const m = b.getAttribute("data-mode") === "singles" ? "singles" : "doubles";
      if (m === S.calib.mode) return;
      setMode(m, S.calib.side);
    });
  });
  document.querySelectorAll("#mtSideSeg button").forEach(b => {
    b.addEventListener("click", () => {
      setMode(S.calib.mode, b.getAttribute("data-side") === "ad" ? "ad" : "deuce");
    });
  });
  $("mtCalibReset").addEventListener("click", () => { S.calib.pts = []; S.calib.drag = -1; renderCalib(); });
  $("mtRunBtn").addEventListener("click", () => runPrecise(false));
  $("mtCalibCloseBtn").addEventListener("click", () => { const acc = $("mtCalibAcc"); if (acc) acc.open = false; });
  $("mtCalibAcc").addEventListener("toggle", () => {
    if ($("mtCalibAcc").open && S.info && !S.busy) pickFrame();
  });
  $("mtOpenCalibBtn").addEventListener("click", openCalibAccordion);
  $("mtMetricsToggle").addEventListener("click", () => { S.metricsOpen = !S.metricsOpen; renderMetricsToggle(); });
  $("mtLowConfRetryBtn").addEventListener("click", () => {
    if (S.busy || !S.info) return;
    setModel("full");
    runPrecise(true);
  });
  $("mtRunCancel").addEventListener("click", () => { S.runCancel = true; $("mtRunText").textContent = "분석을 멈추는 중…"; });
  bindCalibCanvas();

  $("mtPlay").addEventListener("click", togglePlay);
  $("mtPrevSeg").addEventListener("click", () => jumpSeg(-1));
  $("mtNextSeg").addEventListener("click", () => jumpSeg(1));
  $("mtScrub").addEventListener("input", () => {
    const r = S.result; if (!r) return;
    const p = parseInt($("mtScrub").value, 10) / 1000;
    seekTo(r.t0 + p * (r.t1 - r.t0));
  });
  $("mtTagChips").addEventListener("click", e => {
    const b = e.target.closest ? e.target.closest(".mt-tagchip") : null;
    if (!b || !S.result) return;
    const s = S.result.tags.segments[parseInt(b.getAttribute("data-i"), 10)];
    if (!s) return;
    pausePlay();
    seekTo(s.t0 + Math.min(0.05, (s.t1 - s.t0) / 2));
  });
  const fsc = $("mtFocusScenes");
  if (fsc) fsc.addEventListener("click", e => {
    const b = e.target.closest ? e.target.closest(".mt-focus-scene") : null;
    if (!b || !S.result) return;
    const s = S.result.tags.segments[parseInt(b.getAttribute("data-i"), 10)];
    if (!s) return;
    pausePlay();
    seekTo(s.t0 + Math.min(0.05, (s.t1 - s.t0) / 2));
  });
  bindTimelineScrub($("mtTimeline"));
  bindTimelineScrub($("mtFocusTimeline"));
  $("mtFocusClose").addEventListener("click", () => closeFocus(false));
  $("mtFocusMetricsBtn").addEventListener("click", () => closeFocus(false));
  $("mtFocusOpenBtn").addEventListener("click", openFocus);
  $("mtFocusPlay").addEventListener("click", togglePlay);
  $("mtFocusPrev").addEventListener("click", () => jumpSeg(-1));
  $("mtFocusNext").addEventListener("click", () => jumpSeg(1));
  $("mtFocusScrub").addEventListener("input", () => {
    const r = S.result; if (!r) return;
    const p = parseInt($("mtFocusScrub").value, 10) / 1000;
    seekTo(r.t0 + p * (r.t1 - r.t0));
  });
  $("mtFocusVideo").addEventListener("loadedmetadata", enforceFocusStart);
  $("mtFocusVideo").addEventListener("loadeddata", enforceFocusStart);
  $("mtFocusVideo").addEventListener("ended", () => { pausePlay(); });

  $("mtSaveBtn").addEventListener("click", doSave);
  $("mtNewBtn").addEventListener("click", () => {
    pausePlay();
    resetAll();
    clearNativeVideo();
    $("mtFileInput").value = "";
    $("mtFileText").textContent = "영상 선택";
    $("mtFileSub").textContent = "10초~20분 경기 영상 · 기기 안에서만 처리";
    try { window.scrollTo(0, 0); } catch (e) { /* ignore */ }
  });
  $("mtHistList").addEventListener("click", e => {
    const t = e.target;
    if (!t || !t.getAttribute) return;
    const lk = t.getAttribute("data-load"), dk = t.getAttribute("data-del");
    if (lk) { loadRecord(lk); return; }
    if (dk) {
      removeMatchRecord(dk);
      if (S.recordKey === dk) { S.recordKey = null; $("mtSaveNote").textContent = ""; }
      renderHistory();
    }
  });
  $("mtHistClear").addEventListener("click", () => { clearMatchRecords(); S.recordKey = null; renderHistory(); });
  // 2.7: 전술 가이드 시트(영상 없어도 열람) · 상황별 코칭은 이벤트 위임(onTacClick)로 처리
  const gb = $("mtTacGuideBtn"); if (gb) gb.addEventListener("click", openGuide);
  const gc = $("mtTacGuideClose"); if (gc) gc.addEventListener("click", closeGuide);
  const gm = $("mtTacGuide"); if (gm) gm.addEventListener("click", e => { if (e.target === gm) closeGuide(); });
  document.addEventListener("keydown", e => { if (e.key === "Escape" && S.tac.guideOpen) closeGuide(); });
  // 2.8: 자동 해설 — 집중 보기 카드 · 결과 '장면별 타임라인 해설' 모두 같은 위임 처리
  const au = $("mtAuto"); if (au) au.addEventListener("click", onAutoTap);
  const ar = $("mtAutoResult"); if (ar) ar.addEventListener("click", onAutoTap);
  $("mtVideo").addEventListener("loadedmetadata", () => { try { $("mtVideo").currentTime = S.curT; } catch (e) { /* ignore */ } });
  $("mtVideo").addEventListener("ended", () => { pausePlay(); });
  window.addEventListener("resize", () => { if (S.result && !$("mtResult").hidden) { drawCourt(); drawTimeline(); } });
}

function init() {
  bind();
  syncModeUI();
  setModel(S.model);
  renderHistory();
  mountTactics();   // 2.7: 상황별 코칭 바·카드(집중 보기 + 결과 화면)
  renderGuide();    // 2.7: 전술 가이드 8종(영상 없어도 열람)
}

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
else init();

// 자동 검증용 훅(화면에는 보이지 않는다)
window.__matchTest = {
  state() {
    const r = S.result;
    return {
      file: S.file ? S.file.name : null, dur: S.info ? S.info.duration : null, scanFps: S.scanFps,
      name: S.name || null, sizeBytes: S.sizeBytes || 0, mime: S.mime || "", native: !!S.native, url: S.url || "",
      diag: (($("mtDiag") || {}).textContent || ""), diagHidden: !!($("mtDiag") || {}).hidden,
      runDiag: (($("mtRunDiag") || {}).textContent || ""),
      samples: S.scan ? S.scan.times.length : 0, skipped: S.scan ? (S.scan.skipped || 0) : 0, candidates: S.scan ? S.scan.candidates : [],
      sel: { t0: S.sel.t0, t1: S.sel.t1 }, calibPts: S.calib.pts.map(p => ({ x: p.x, y: p.y })), mode: S.calib.mode, side: S.calib.side,
      calibT: S.calib.t, busy: S.busy, curT: S.curT, playing: S.playing, savedOnly: !!S.savedOnly,
      model: S.model, candExpanded: !!S.candExpanded, focusOpen: !!S.focusOpen, seekTimeoutMs: S.seekTimeoutMs,
      metricsOpen: !!S.metricsOpen, coachSummary: S.coachResult || null,
      result: r ? {
        calibrated: r.calibrated, mode: r.mode, model: r.model || null, side: r.metrics.side || null, t0: r.t0, t1: r.t1, fps: r.fps, N: r.N, nOk: r.nOk,
        metrics: r.calibrated ? r.metrics : (() => { const o = {}; for (const k in r.metrics) if (k !== "recovery") o[k] = r.metrics[k]; o.recovery = { count: r.metrics.recovery.count, ratio: r.metrics.recovery.ratio }; o.home = r.metrics.home; o.U = r.metrics.U; return o; })(),
        segments: r.tags.segments.map(s => ({ type: s.type, t0: s.t0, t1: s.t1, dur: s.dur, meanSpeed: s.meanSpeed, dx: s.dx, dy: s.dy })),
        advice: r.advice, savedOnly: !!r.savedOnly
      } : null,
      recordKey: S.recordKey,
      tactics: {
        sel: S.tac.sel, verdict: S.tac.verdict, cardOpen: !!S.tac.cardOpen, srcOpen: !!S.tac.srcOpen, guideOpen: !!S.tac.guideOpen,
        memos: (S.tac.memos || []).map(x => ({ id: x.id, label: x.label, verdict: x.verdict, t: x.t, time: x.time, text: x.text }))
      },
      auto: { open: !!S.auto.open, sel: S.auto.sel, startT: r ? autoStartTime(r) : 0 },
      commentary: S.commentary ? {
        headline: S.commentary.headline, lowConf: S.commentary.lowConf, pct: S.commentary.pct, count: S.commentary.count, shown: S.commentary.shown,
        items: S.commentary.items.map(x => ({ i: x.i, t: x.t, time: x.time, type: x.type, label: x.label, head: x.head, text: x.text, line: x.line })),
        conclusion: S.commentary.conclusion, drill: S.commentary.drill, empty: S.commentary.empty
      } : null,
      history: listMatchRecords().map(x => ({ key: x._key, ts: x.ts, dur: x.dur, calibrated: x.calibrated, nTrack: (x.track || []).length, nMemos: (x.memos || []).length }))
    };
  },
  seek(t) { seekTo(t); },
  setSeekTimeoutMs(ms) { S.seekTimeoutMs = Math.max(0, Number(ms) || 0); return S.seekTimeoutMs; },
  showNow() {
    return { tag: $("mtNowTag").textContent, title: $("mtNowTitle").textContent, line: $("mtNowLine").textContent, basis: $("mtNowBasis").textContent, time: $("mtTime").textContent };
  }
};
