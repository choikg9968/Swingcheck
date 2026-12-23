// 브라우저/APK 전용: MediaPipe PoseLandmarker(tasks-vision)를 앱에 내장된 로컬 자산으로만 불러온다.
// APK는 앱 안의 127.0.0.1 루프백 HTTP 서버가 assets/ 를 그대로 서빙하므로
// 일반 웹 페이지처럼 ES 모듈 import 와 fetch 로 파일을 읽는다(외부 네트워크 없음).
//  - ES 모듈: ./vendor/vision_bundle.mjs (mediapipe tasks-vision 0.10.21 원본)
//  - wasm: FilesetResolver.forVisionTasks("./vendor") → ./vendor/vision_wasm_internal.js · .wasm
//  - 모델: fetch("./models/pose_landmarker_full.task") → baseOptions.modelAssetBuffer
//  - 2026-12-23: 정밀(풀) 모델 단일화 — 기본(lite) 모드 제거. 모든 분석은 항상 full 모델로만 돈다.
// 영상 파일은 이 기기 안에서만 읽는다(업로드 없음).
//
// 2026-12-23: 10초 상한 제거 — 영상 길이에 따라 적응 fps(프레임 예산 750)로 전 영상을 훑고,
//  긴 영상(fps<12)은 후보 스윙 주변(±1.25초)만 20fps로 다시 샘플해 합친다.
import { findSwingCandidates } from "./impact.js";

const VENDOR = "./vendor";
const MODELS = {
  full: "./models/pose_landmarker_full.task"
};

export const PRECISE_FPS = 30;
export const MAX_ANALYSIS_DUR = 240;   // 초 — 4분(10초·30초·60초·2분+ 모두 수용)
export const PRECISE_BUDGET = 750;      // 정밀(풀) 모델 전체 프레임 예산

export const REFINE_FPS = 20;
export const REFINE_HALF_S = 1.25;
export const REFINE_MAX_CANDS = 5;

// 영상 길이 → 적응 fps(0.5 단위). 항상 정밀(풀) 모델 기준: 최대 30fps, 프레임 예산 750.
// 긴 영상은 예산 안으로 낮춰 모바일 CPU·메모리를 지키고, 후보 주변은 따로 20fps로 다시 읽는다.
export function adaptiveFpsFor(dur) {
  const d = Number(dur) > 0 ? Number(dur) : 10;
  const cap = PRECISE_FPS;
  const budget = PRECISE_BUDGET;
  let f = Math.floor((budget / Math.max(0.1, d)) * 2) / 2;
  if (!isFinite(f) || f < 1.5) f = 1.5;
  return Math.min(cap, f);
}
export function shouldRefine(coarseFps, dur) { return coarseFps < 12 && dur > 12; }

let landmarks = {}; // "full" -> PoseLandmarker (정밀 단일 모델)
let tsNext = 0;

function abs(u) { return new URL(u, location.href).href; }
function errMsg(e) { return (e && e.message) ? e.message : String(e); }

// 2026-12-23: 분석 취소 — opts.isCancelled() / opts.signal.aborted 를 매 프레임·매 청크에서 확인한다.
function cancelledError() { const e = new Error("사용자가 분석을 취소했습니다."); e.code = "cancelled"; return e; }
function isCancelledOpt(o) { return !!(o && ((o.isCancelled && o.isCancelled()) || (o.signal && o.signal.aborted))); }
function checkCancelled(o) { if (isCancelledOpt(o)) throw cancelledError(); }
function mbStr(n) { return (Math.max(0, Number(n) || 0) / 1048576).toFixed(1); }

// 2026-12-23: 모델·wasm 내려받기 진행률 — ReadableStream + Content-Length 로 실제 받은 바이트를 알린다.
//  onProgress(gotBytes, totalBytes) · Content-Length 가 없으면(압축·청크) totalBytes=0 → 받은 MB 만 표시.
//  GitHub Pages 는 gzip 압축본을 보내므로 Content-Length 가 원본 크기보다 작다 → o.expectedBytes(원본 크기)를 알면 그쪽을 분모로 쓴다.
async function fetchWithProgress(url, onProgress, o, expectedBytes) {
  checkCancelled(o);
  let res;
  try {
    res = await fetch(url, (o && o.signal) ? { signal: o.signal } : undefined);
  } catch (e) {
    if (isCancelledOpt(o) || (e && e.name === "AbortError")) throw cancelledError();
    throw e;
  }
  if (!res.ok) throw new Error("HTTP " + res.status + " (" + url + ")");
  const len = Number(res.headers.get("content-length")) || 0;
  const exp = Number(expectedBytes) || 0;
  const total = (exp > 0 && (!len || len < exp * 0.95)) ? exp : len;
  if (!res.body || typeof res.body.getReader !== "function") {
    const buf = new Uint8Array(await res.arrayBuffer());
    if (onProgress) onProgress(buf.length, total || buf.length);
    return buf;
  }
  const reader = res.body.getReader();
  const chunks = [];
  let got = 0;
  try {
    while (true) {
      checkCancelled(o);
      const step = await reader.read();
      if (step.done) break;
      if (step.value && step.value.byteLength) { chunks.push(step.value); got += step.value.byteLength; }
      if (onProgress) onProgress(got, total);
    }
  } catch (e) {
    // 취소·중단으로 스트림이 에러 상태면 reader.cancel() 이 거절된 Promise 를 돌려준다 → 반드시 소비한다(unhandled rejection 방지).
    try { const p = reader.cancel(); if (p && typeof p.catch === "function") p.catch(() => {}); } catch (e2) { /* ignore */ }
    if (isCancelledOpt(o) || (e && e.name === "AbortError")) throw cancelledError();
    throw e;
  }
  const out = new Uint8Array(got);
  let off = 0;
  for (let i = 0; i < chunks.length; i++) { out.set(chunks[i], off); off += chunks[i].byteLength; }
  return out;
}
const MODEL_EXPECTED_BYTES = { full: 9398198 };       // pose_landmarker_full.task 원본 크기
const WASM_EXPECTED_BYTES = 9574032;                  // vision_wasm_internal.wasm 원본 크기

export function webglAvailable() {
  try {
    const c = document.createElement("canvas");
    return !!(c.getContext("webgl2") || c.getContext("webgl"));
  } catch (e) { return false; }
}

export async function loadModel(onStatus, opts) {
  // 2026-12-23: 정밀(full) 모델 단일화 — variant 인자는 더 이상 받지 않고 항상 full 모델을 쓴다.
  const v = "full";
  const o = opts || {};
  if (landmarks[v]) return landmarks[v];
  checkCancelled(o);
  // onStatus(text, frac) — frac(0..1)은 준비 단계(모델·wasm 받기) 내 진행률.
  const say = (text, frac) => { if (onStatus) onStatus(text, frac); };
  say("정밀 AI 엔진 불러오는 중…", 0);

  let mod;
  try {
    mod = await import(abs(VENDOR + "/vision_bundle.mjs"));
  } catch (e) {
    throw new Error("vision_bundle.mjs 를 불러오지 못했습니다: " + errMsg(e));
  }
  checkCancelled(o);
  if (!mod || !mod.PoseLandmarker) throw new Error("vision_bundle.mjs 형식이 예상과 다릅니다(PoseLandmarker 없음).");

  let fileset, modelBytes;
  try {
    fileset = await mod.FilesetResolver.forVisionTasks(abs(VENDOR));
    if (!fileset || !fileset.wasmLoaderPath || !fileset.wasmBinaryPath) {
      throw new Error("wasm 경로를 만들지 못했습니다.");
    }
    // 1) 정밀 모델(pose_landmarker_full.task) — 실제 다운로드 % 를 보여 준다. (처음 한 번만 시간이 걸려요)
    let lastT = 0;
    say("정밀 AI 모델 받는 중… (약 11MB · 처음 1회)", 0.02);
    modelBytes = await fetchWithProgress(abs(MODELS[v]), (got, total) => {
      const now = Date.now();
      if (now - lastT < 100 && total > 0 && got < total) return;
      lastT = now;
      const frac = total > 0 ? Math.min(1, got / total) : Math.min(0.5, got / 12000000);
      const pct = total > 0 ? Math.min(99, Math.round(got / total * 100)) : 0;
      say("정밀 AI 모델 받는 중… " + mbStr(got) + (total > 0 ? "/" + mbStr(total) : "") + "MB" +
        (pct ? " (" + pct + "%)" : "") + " · 처음 1회", 0.02 + frac * 0.6);
    }, o, MODEL_EXPECTED_BYTES[v]);
    if (!modelBytes.length) throw new Error("모델 파일이 비어 있습니다.");
  } catch (e) {
    if (e && e.code === "cancelled") throw e;
    throw new Error("내장 자산 로드 실패: " + errMsg(e));
  }
  checkCancelled(o);

  // 2) wasm 엔진 — 스트리밍으로 먼저 받아 진행률을 보여 주고 브라우저 캐시에 올려 둔다.
  //    (뒤에서 MediaPipe 가 같은 URL 을 요청하면 캐시에서 꺼내 쓴다.) 실패해도 본 로드가 다시 시도한다.
  try {
    let lastW = 0;
    say("AI 엔진(wasm) 받는 중… · 처음 1회", 0.62);
    await fetchWithProgress(abs(fileset.wasmBinaryPath), (got, total) => {
      const now = Date.now();
      if (now - lastW < 100 && total > 0 && got < total) return;
      lastW = now;
      const frac = total > 0 ? Math.min(1, got / total) : Math.min(0.5, got / 6000000);
      const pct = total > 0 ? Math.min(99, Math.round(got / total * 100)) : 0;
      say("AI 엔진(wasm) 받는 중… " + mbStr(got) + (total > 0 ? "/" + mbStr(total) : "") + "MB" +
        (pct ? " (" + pct + "%)" : "") + " · 처음 1회", 0.62 + frac * 0.36);
    }, o, WASM_EXPECTED_BYTES);
  } catch (e) {
    if (e && e.code === "cancelled") throw e;
    // 프리패치 실패는 무시 — 아래 createFromOptions 가 어차피 직접 받는다.
  }
  checkCancelled(o);
  say("포즈 모델 초기화 중…", 0.98);

  async function attempt(delegate) {
    return await mod.PoseLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetBuffer: modelBytes, delegate: delegate },
      runningMode: "VIDEO",
      numPoses: 1
    });
  }
  try {
    landmarks[v] = await attempt("GPU");
  } catch (e1) {
    try {
      landmarks[v] = await attempt("CPU");
    } catch (e2) {
      throw new Error("PoseLandmarker 생성 실패 — GPU: " + errMsg(e1) + " / CPU: " + errMsg(e2));
    }
  }
  say("");
  return landmarks[v];
}

export function seekVideo(v, t, opts) { return seek(v, t, opts); }

// 2.5: Android WebView 는 이미 그 시각에 있으면 seeked 이벤트를 아예 발사하지 않는다
//      (첫 샘플 t=0 에서 8초 타임아웃이 되던 원인).
//   · target 을 [0, duration-0.03] 으로 클램프
//   · readyState>=2 이고 |currentTime - target| < 0.005 면 seeked 를 기다리지 않고 즉시 resolve
//   · readyState<2 면 loadeddata/canplay 를 잠깐(최대 2.5초) 기다린 뒤 진행
//   · 타임아웃(opts.timeoutMs || 12000) 시 1회 자동 재시도
//   · 최종 실패 메시지에 시각·readyState 포함: "영상 탐색(seek) 시간 초과 (t=12.3초, rs=2)"
export const SEEK_TIMEOUT_MS = 12000;
function seekTimeoutError(t, rs) {
  return new Error("영상 탐색(seek) 시간 초과 (t=" + (Number(t) || 0).toFixed(1) + "초, rs=" + rs + ")");
}
function seek(v, t, opts) {
  const o = opts || {};
  const timeoutMs = Number(o.timeoutMs) > 0 ? Number(o.timeoutMs) : SEEK_TIMEOUT_MS;
  const maxTries = o.retry === false ? 1 : 2; // 1회 자동 재시도
  const target = Math.min(Math.max(0, Number(t) || 0), Math.max(0, (v.duration || 0) - 0.03));
  if (v.readyState >= 2 && Math.abs((v.currentTime || 0) - target) < 0.005) return Promise.resolve();
  return new Promise((res, rej) => {
    let tries = 0, done = false, seeking = false;
    let timer = 0, readyTimer = 0;
    const cleanup = () => {
      clearTimeout(timer); clearInterval(readyTimer);
      v.removeEventListener("seeked", onSeeked);
      v.removeEventListener("loadeddata", onReady);
      v.removeEventListener("canplay", onReady);
    };
    const finish = () => { if (done) return; done = true; cleanup(); res(); };
    const atTarget = () => v.readyState >= 2 && Math.abs((v.currentTime || 0) - target) < 0.005;
    const applySeek = () => {
      if (done || seeking) return;
      if (atTarget()) { finish(); return; }
      seeking = true;
      try { v.currentTime = target; }
      catch (e) { done = true; cleanup(); rej(e); }
    };
    const onSeeked = () => { if (!done) finish(); };
    const onReady = () => { if (!done && !seeking) applySeek(); };
    const startAttempt = () => {
      if (done) return;
      tries++;
      seeking = false;
      if (atTarget()) { finish(); return; }
      clearTimeout(timer);
      timer = setTimeout(onTimeout, timeoutMs);
      if (v.readyState < 2) {
        let waited = 0;
        readyTimer = setInterval(() => {
          if (done || seeking) { clearInterval(readyTimer); return; }
          waited += 100;
          if (v.readyState >= 2 || waited >= 2500) { clearInterval(readyTimer); applySeek(); }
        }, 100);
      } else {
        applySeek();
      }
    };
    const onTimeout = () => {
      if (done) return;
      if (atTarget()) { finish(); return; }
      if (tries < maxTries) { startAttempt(); return; }
      done = true; cleanup();
      rej(seekTimeoutError(t, v.readyState));
    };
    v.addEventListener("seeked", onSeeked);
    v.addEventListener("loadeddata", onReady);
    v.addEventListener("canplay", onReady);
    startAttempt();
  });
}

export function probeVideo(srcOrFile) {
  // 2.3: File 객체뿐 아니라 HTTP URL 문자열(네이티브 206 스트리밍)도 받는다
  if (typeof srcOrFile === "string") return probeVideoUrl(srcOrFile);
  let url;
  try { url = URL.createObjectURL(srcOrFile); }
  catch (e) { return Promise.reject(new Error("영상 파일을 열 수 없습니다(Blob 생성 실패): " + errMsg(e))); }
  return probeVideoUrl(url).catch(err => {
    try { URL.revokeObjectURL(url); } catch (e) { /* ignore */ }
    throw err;
  });
}

// 2.3: 15초 타임아웃 · <video>.error.code(1=ABORTED, 2=NETWORK, 3=DECODE, 4=SRC_NOT_SUPPORTED) 포함
export const PROBE_TIMEOUT_MS = 15000;
const VIDEO_ERR_LABEL = { 1: "ABORTED 중단", 2: "NETWORK 네트워크/읽기 오류", 3: "DECODE 디코드 오류", 4: "SRC_NOT_SUPPORTED 미지원 형식/코덱" };

export function probeVideoUrl(url) {
  return new Promise((res, rej) => {
    const v = document.createElement("video");
    v.preload = "metadata"; v.muted = true; v.playsInline = true;
    let done = false;
    const cleanup = () => {
      clearTimeout(to);
      v.onloadedmetadata = null; v.onerror = null;
      try { v.removeAttribute("src"); v.load(); } catch (e) { /* ignore */ }
    };
    const to = setTimeout(() => {
      if (done) return;
      done = true;
      cleanup();
      const err = new Error("영상 정보를 읽는 데 시간이 초과됐어요(형식/용량/클라우드 원본 미다운로드 가능)");
      err.stage = "probe"; err.videoCode = 0;
      rej(err);
    }, PROBE_TIMEOUT_MS);
    v.onloadedmetadata = () => {
      if (done) return;
      done = true;
      clearTimeout(to);
      v.onloadedmetadata = null; v.onerror = null;
      res({ duration: v.duration, width: v.videoWidth, height: v.videoHeight, url: url });
    };
    v.onerror = () => {
      if (done) return;
      done = true;
      const ve = v.error;
      const code = (ve && typeof ve.code === "number") ? ve.code : 0;
      const vmsg = (ve && ve.message) ? String(ve.message) : "";
      const label = VIDEO_ERR_LABEL[code] || (code ? "code " + code : "");
      cleanup();
      let suffix = "";
      if (code) suffix = " (error.code " + code + " · " + label + (vmsg ? " · " + vmsg : "") + ")";
      else if (vmsg) suffix = " (" + vmsg + ")";
      const err = new Error("영상을 열 수 없습니다. mp4 등 일반적인 형식으로 다시 시도해 주세요." + suffix);
      err.stage = "probe"; err.videoCode = code; err.videoMessage = vmsg; err.videoLabel = label;
      rej(err);
    };
    try { v.src = url; } catch (e) { if (!done) { done = true; cleanup(); rej(e); } }
  });
}

// fps(적응: 12~30fps)로 고정 간격 프레임을 뽑는다. 반환 {frames:[{t,lm,wlm}], W, H, duration, fps, model, coarseFps, refined}
// 2026-12-23: 정밀(full) 모델 단일화 — opts.model 은 무시하고 항상 full 로 분석한다.
// opts.hand / opts.stroke: 긴 영상 정밀 재샘플(refine)의 후보 검출에 쓴다.
export async function extractFrames(file, fps, onProgress, onStatus, opts) {
  const o = opts || {};
  const variant = "full";
  checkCancelled(o);
  const lm = await loadModel(onStatus, o);
  checkCancelled(o);
  const v = document.createElement("video");
  v.muted = true; v.playsInline = true; v.preload = "auto";
  const url = URL.createObjectURL(file);
  v.src = url;
  await new Promise((res, rej) => {
    v.onloadedmetadata = res;
    v.onerror = () => rej(new Error("영상을 열 수 없습니다. 다른 형식(mp4)으로 시도해 주세요."));
  });
  const dur = v.duration;
  if (!(dur > 0.3)) throw new Error("영상 길이를 읽지 못했습니다(" + dur + "초).");
  if (dur > MAX_ANALYSIS_DUR) throw new Error("영상이 " + dur.toFixed(0) + "초입니다. " + Math.round(MAX_ANALYSIS_DUR / 60) + "분 이내 영상만 분석할 수 있어요.");
  // 성능을 고려해 적응 fps — 5초 이하 20fps, 그 이상 15fps에서 길이에 따라 점점 낮춘다.
  const useFps = fps || adaptiveFpsFor(dur);
  const n = Math.max(2, Math.floor(dur * useFps));
  const frames = [];
  const base = tsNext;
  let lastTs = base;
  const detectAt = async (t, i) => {
    await seek(v, t);
    checkCancelled(o);   // seek 을 기다리는 중 취소되면 detectForVideo 를 한 번 더 돌리지 않는다
    const ts = Math.max(lastTs + 1, base + Math.round(t * 1000) + i);
    lastTs = ts;
    let r;
    try { r = lm.detectForVideo(v, ts); }
    catch (e) { throw new Error("자세 추정 실행 실패(프레임 " + i + "): " + errMsg(e)); }
    tsNext = ts + 1;
    let lm2 = null, wlm = null;
    if (r && r.landmarks && r.landmarks[0]) {
      lm2 = r.landmarks[0].map(p => ({ x: p.x, y: p.y, visibility: p.visibility === undefined ? 1 : p.visibility }));
    }
    if (r && r.worldLandmarks && r.worldLandmarks[0]) {
      wlm = r.worldLandmarks[0].map(p => ({ x: p.x, y: p.y, z: p.z, visibility: p.visibility === undefined ? 1 : p.visibility }));
    }
    return { t: t, lm: lm2, wlm: wlm };
  };
  let refined = null;
  try {
    for (let i = 0; i < n; i++) {
      checkCancelled(o);
      const t = Math.min(i / useFps, Math.max(0, dur - 0.03));
      frames.push(await detectAt(t, i));
      checkCancelled(o);
      if (onProgress) onProgress(i + 1, n);
    }
    // 긴 영상: 낮은 fps로 훑은 전체에서 스윙 후보를 찾고, 그 주변(±1.25초)만 20fps로 다시 샘플해 합친다.
    if (o.refine !== false && !fps && shouldRefine(useFps, dur) && frames.length > 10) {
      if (onStatus) onStatus("긴 영상 — 동작 후보 주변을 정밀 재샘플하는 중…");
      let cands = [];
      try { cands = findSwingCandidates(frames, o.hand || "R", v.videoWidth || 1, v.videoHeight || 1, o.stroke || "fh", { max: REFINE_MAX_CANDS }).list || []; } catch (e) { cands = []; }
      // 겹치는 창은 합친다
      const raw = cands.map(c => [Math.max(0, c.t - REFINE_HALF_S), Math.min(dur - 0.03, c.t + REFINE_HALF_S)]).sort((a, b) => a[0] - b[0]);
      const wins = [];
      for (const w of raw) {
        const last = wins[wins.length - 1];
        if (last && w[0] <= last[1] + 0.15) last[1] = Math.max(last[1], w[1]); else wins.push([w[0], w[1]]);
      }
      const plans = wins.map(w => ({ a: w[0], b: w[1], n: Math.max(2, Math.round((w[1] - w[0]) * REFINE_FPS)) }));
      const totalRef = plans.reduce((s, p) => s + p.n, 0);
      if (totalRef > 0) {
        const dense = [];
        let done = 0;
        for (const p of plans) {
          for (let i = 0; i <= p.n; i++) {
            checkCancelled(o);
            const t = Math.min(p.b, p.a + i / REFINE_FPS);
            dense.push(await detectAt(t, n + done));
            checkCancelled(o);
            done++;
            if (onProgress) onProgress(Math.min(n + totalRef, n + done), n + totalRef);
          }
        }
        const inWin = (t) => wins.some(w => t >= w[0] - 0.001 && t <= w[1] + 0.001);
        const merged = frames.filter(f => !inWin(f.t)).concat(dense).sort((a, b) => a.t - b.t);
        // 같은 시각 중복 제거
        const uniq = [];
        for (const f of merged) { if (!uniq.length || Math.abs(f.t - uniq[uniq.length - 1].t) > 1e-4) uniq.push(f); }
        refined = { fps: REFINE_FPS, windows: wins.map(w => [+w[0].toFixed(2), +w[1].toFixed(2)]), cands: cands.length, added: dense.length, frames: uniq.length };
        frames.length = 0;
        for (const f of uniq) frames.push(f);
      } else {
        refined = { fps: REFINE_FPS, windows: [], cands: 0, added: 0, frames: frames.length };
      }
    }
  } finally {
    tsNext += 2000;
  }
  return { frames: frames, W: v.videoWidth || 0, H: v.videoHeight || 0, duration: dur, fps: useFps, model: variant, video: v, url: url, coarseFps: useFps, refined: refined };
}

// 2.2 경기 분석: 영상의 [start, end] 구간만 fps(최대 15)로 읽는다.
// 매 기기에서 같은 workVideo 요소를 재사용한다(불러온 포즈 모델은 위 landmarks 캐시를 그대로 씀).
// opts.isCancelled()가 true면 err.code = "cancelled" 로 중단한다.
export async function extractRange(videoEl, start, end, fps, onProgress, opts) {
  const o = opts || {};
  const variant = "full";
  checkCancelled(o);
  const lm = await loadModel(o.onStatus, o);
  checkCancelled(o);
  const v = videoEl;
  if (!v || !(v.duration > 0.3)) throw new Error("영상 길이를 읽지 못했습니다.");
  const dur = v.duration;
  const s = Math.max(0, Number(start) || 0);
  const e = Math.min(dur - 0.03, Number(end) || 0);
  if (!(e - s > 0.2)) throw new Error("분석 구간이 너무 짧습니다.");
  const useFps = Math.max(1, Math.min(15, Number(fps) || 10));
  const n = Math.max(2, Math.round((e - s) * useFps) + 1);
  const frames = [];
  const base = tsNext;
  let lastTs = base;
  let skipped = 0, consecFail = 0;
  try {
    for (let i = 0; i < n; i++) {
      checkCancelled(o);
      const t = Math.min(s + i / useFps, e);
      try {
        await seek(v, t, o.timeoutMs ? { timeoutMs: o.timeoutMs } : undefined);
      } catch (es) {
        // 2.5: 프레임 1개 seek 실패는 null 프레임으로 건너뛰고 계속 — 연속 5회 실패일 때만 중단
        skipped++; consecFail++;
        if (consecFail >= 5) {
          const er = new Error("영상 탐색(seek) 실패가 연속 5회 발생해 분석을 중단했어요 — " + errMsg(es));
          er.code = "seek"; throw er;
        }
        frames.push({ t: t, lm: null });
        if (onProgress) onProgress(i + 1, n);
        continue;
      }
      consecFail = 0;
      checkCancelled(o);   // seek 을 기다리는 중 취소되면 detectForVideo 를 돌리지 않는다
      const ts = Math.max(lastTs + 1, base + Math.round((t - s) * 1000) + i);
      lastTs = ts;
      let r;
      try { r = lm.detectForVideo(v, ts); }
      catch (err2) { const er = new Error("자세 추정 실행 실패(프레임 " + i + "): " + errMsg(err2)); er.code = "detect"; throw er; }
      tsNext = ts + 1;
      let lm2 = null;
      if (r && r.landmarks && r.landmarks[0]) {
        lm2 = r.landmarks[0].map(p => ({ x: p.x, y: p.y, visibility: p.visibility === undefined ? 1 : p.visibility }));
      }
      frames.push({ t: t, lm: lm2 });
      if (onProgress) onProgress(i + 1, n);
    }
  } finally {
    tsNext += 2000;
  }
  return { frames: frames, W: v.videoWidth || 0, H: v.videoHeight || 0, duration: dur, fps: useFps, start: s, end: e, model: variant, skipped: skipped };
}
