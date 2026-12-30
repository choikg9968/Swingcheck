// 표준 vs 내 스윙 — 동기 비교 플레이어 (3.2 + 3.3)
//
//  · 하나의 진행률 p(0~1)로 내 영상과 표준 3D를 묶는다. 7개 국면이 p 위에서 같은 길이(각 1/7)를 차지한다.
//  · 표준 3D: 3.1에서 만든 새 오프라인 7종 뷰어(serve3d — 실측 모캡 · 다크 와이어프레임 · 빨간 라켓)를
//    iframe(?embed=1)으로 이 카드 안에 그대로 띄우고, 지금 고른 스윙(fh·bh2·bh1·serve·fhv·bhv·sm)에 1:1로 맞춘다.
//    p → 표준 스윙의 단계 프레임: [준비 0, TAKEBACK/TURN, RACKET DROP, 가속, CONTACT(임팩트), 팔로우스루, FINISH, 끝 N]
//    → 내 영상의 임팩트 순간에 표준도 정확히 CONTACT에 선다.
//  · 3.3 겹쳐 보기 자동 정렬: 분석한 포즈에서 선수의 안정 박스(발 y · 엉덩이 x · 머리~발 높이)를 중앙값으로 구하고,
//    뷰어의 카메라(확대·이동)를 맞춰 표준 3D 피규어의 크기·발 위치를 선수에게 맞춘다. 좌우 반전·자동 맞춤·크기/위치 미세 조정.
//  · 내 영상: 기본은 깨끗한 원본(옛 주황 목각인형 없음). 보조선을 누르면 얇은 관절 선·점만 얹는다.
//    3.3: 어두운 배경에서 상체가 환각으로 튀는 프레임은 그 뼈를 그리지 않고 '상체 검출 불안정' 배지를 띄운다.
//  · 보기 4종: 내 영상 / 표준 / 나란히 / 겹쳐 보기(내 영상 위에 표준 3D를 고른 농도로 겹침)
//  · 3.15: 시점 자동 잠금 — 촬영 각도(direction.js 의 az)에 맞춰 표준 3D 카메라 프리셋(az)을
//    45° 간격 프리셋에 자동 정렬·잠금하는 토글. 잠금 중에는 3D 화면을 끌어도 회전하지 않고,
//    토글을 끄면 언제든 끌어서 수동 회전할 수 있다. 임팩트 시점 보정(sync.js) 뒤에도 다시 잠긴다.
import { makeTimeline, timeAtP, pAtTime, phaseIndexAtP, phaseP, nearestFrameIndex, clamp01,
  standardAnchors, stdFrameAtP, phaseWarp, warpAudit } from "./sync.js";
import { drawVideoPane } from "./anim.js";
import { analyzeClip } from "./posecheck.js";
import { detectDirection } from "./direction.js";
import { readSess, writeSess } from "./store.js";

const KEY_MODE = "view.mode";
const KEY_GUIDES = "view.guides";
const KEY_OV = "view.ovop";
const KEY_LOCK = "view.lock";
const MODES = ["me", "std", "side", "overlay"];
// 3.15: 시점 자동 잠금 카메라 프리셋 — 촬영 방위각(az)을 8방위(45° 간격)로 맞춘다(0 = 우측면 · 90 = 정면 · 270 = 후면).
const LOCK_AZ = [
  { az: 0, key: "side", label: "우측면 0°" },
  { az: 45, key: "diag", label: "대각 45°" },
  { az: 90, key: "front", label: "정면 90°" },
  { az: 135, key: "diag", label: "대각 135°" },
  { az: 180, key: "back", label: "좌측면 180°" },
  { az: 225, key: "diag", label: "대각 225°" },
  { az: 270, key: "rear", label: "후면 270°" },
  { az: 315, key: "diag", label: "대각 315°" }
];
export function lockAzFor(dir) {
  if (!dir || !dir.ok || !isFinite(dir.azDeg)) return { az: 0, key: "side", label: "우측면 0°", snapped: false, delta: null };
  let best = LOCK_AZ[0], bd = 1e9;
  for (const p of LOCK_AZ) {
    const d = Math.abs(((dir.azDeg - p.az + 540) % 360) - 180);
    if (d < bd) { bd = d; best = p; }
  }
  return { az: best.az, key: best.key, label: best.label, snapped: true, delta: Math.round(bd * 10) / 10 };
}
const VIEWER_URL = "./serve3d/index.html?embed=1";
const STD3D_LABEL = {
  fh: "포핸드 · v2.4.1", bh2: "투핸드 백 · v2.4.1", bh1: "원핸드 백 · v2.4.1", serve: "서브 · v4.3",
  fhv: "포핸드 발리 · v2.4.1", bhv: "백핸드 발리 · v2.4.1", sm: "스매시 · v2.4.1"
};

function esc(s) {
  return String(s === undefined || s === null ? "" : s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

// p(0~1) → 표준 스윙 프레임. stages = 뷰어의 단계 목록 [{key, frame}], N = 마지막 프레임.
//  3.4: 앵커 중복(정지 구간) 제거 — 기존에는 5단계 [0, s0, s1, s2, s3, s3, s4, N] · 4단계 [0, s0, s1, mid, s2, s2, s3, N] 로
//       준비(0)와 임팩트(4) 구간에서 앵커가 같은 값이 두 번 이어져 표준 3D가 멈춰 있었다(6종 2/7≈29%, 서브 1/7).
//       이제 7구간 앵커가 모두 엄격 증가 → 0%→100% 스크럽에서 표준 3D가 계속 움직인다.
//  5단계(READY/TOSS · TAKEBACK/TROPHY · DROP · CONTACT · FINISH):
//    a = [0, (s0>0 ? s0 : mid(s0,s1)), s1, s2, s3(임팩트), mid(s3,s4), s4(마무리), N]
//    · 6종(s0=0): 준비 구간은 0→mid(0,s1)까지 진행하고, 서브(s0=TOSS>0): 0→s0.
//    · 임팩트 구간이 시작되는 p=4/7 에서 표준은 정확히 CONTACT(s3) — 기존 정렬 유지.
//  4단계(READY · TURN · CONTACT · FINISH):
//    a = [0, mid(s0,s1), s1, mid(s1,s2)(가속), s2(임팩트), mid(s2,s3), s3(마무리), N]
// 2026-12-23: 단계 고정 워프의 표준 쪽 앵커·보간은 sync.js(standardAnchors / stdFrameAtP)에 있다.
// 여기서는 기존 이름을 그대로 유지해 부른다(기존 검증·UI 호환).
export function viewerAnchors(stages, N) {
  return standardAnchors(stages, N) || [];
}
export function viewerFrameForP(p, stages, N) {
  return stdFrameAtP(standardAnchors(stages, N), p);
}

export function createPlayer() {
  const g = id => document.getElementById(id);
  const ui = {
    card: g("playerCard"), grid: g("cmpGrid"),
    video: g("cmpVideo"), meBox: g("meBox"), overlay: g("cmpOverlay"),
    stdBox: g("stdBox"), frame: g("cmp3dFrame"), stdLabel: g("std3dLabel"),
    play: g("cmpPlay"), prev: g("cmpPrev"), next: g("cmpNext"),
    rateBox: g("cmpRate"), slider: g("cmpSlider"), ticks: g("cmpTicks"), chips: g("phaseChips"),
    guideBtn: g("cmpGuideBtn"), modeBox: g("cmpMode"),
    ovBar: g("cmpOvBar"), ovRange: g("cmpOvOpacity"), ovVal: g("cmpOvVal"),
    readout: g("cmpReadout"), phaseName: g("cmpPhaseName"), note: g("cmpNote"),
    meTag: g("meTag"), confNote: g("cmpConf"),
    warn: g("cmpUpperWarn"),
    autoAlign: g("cmpAutoAlign"), mirror: g("cmpMirror"), resetAlign: g("cmpResetAlign"),
    dirBadge: g("cmpDirBadge"),
    scale: g("cmpScale"), scaleVal: g("cmpScaleVal"), shiftX: g("cmpShiftX"), shiftY: g("cmpShiftY"),
    anchorBar: g("cmpAnchorBar"), anchorNow: g("cmpAnchorNow"), nudgeMinus: g("cmpNudgeMinus"),
    nudgePlus: g("cmpNudgePlus"), anchorReset: g("cmpAnchorReset"), anchorMsg: g("cmpAnchorMsg"),
    viewLock: g("cmpViewLock")
  };
  if (!ui.card || !ui.video || !ui.overlay) return null;

  const st = {
    ready: false, p: 0, playing: false, rate: 1, guides: false, mode: "side",
    tl: null, frames: null, phases: null, hand: "R", W: 0, H: 0, stroke: "fh",
    url: "", raf: 0, lastNow: 0, lastSeek: 0, stall: 0, clock: false,
    chipsFor: "", last: null, lastMe: null, lastV3: 0,
    phaseRows: null, onPhase: null, ovOp: 0.65,
    clip: null, align: { mirror: false, scale: 1, dx: 0, dy: 0 }, lastAlign: null,
    dir: null, dirApplied: false, dirManual: false,   // 2026-12-23: 영상 방향 자동 판정 결과 · 적용 여부 · 수동 반전
    impactInfo: null,                                  // 2026-12-23: {tImpact, autoT, manual, imp, impAuto}
    onAnchor: null, onAnchorReset: null,               // 📍 지금이 임팩트 → app의 재계산 콜백
    anchorFlash: 0,
    viewLock: true,                                    // 3.15: 시점 자동 잠금(기본 켜짐 · sessionStorage 에 저장)
    v: { frame: ui.frame, win: null, loaded: false, ready: false, failed: false, strokeId: "", stages: null, N: 0, fps: 1000, lastFrame: -1, timer: 0, wantStroke: "" }
  };

  // ── 저장된 화면 설정(기기별: sessionStorage) ────────────────────────────
  st.guides = readSess(KEY_GUIDES) === "1";
  const savedMode = readSess(KEY_MODE);
  st.mode = MODES.indexOf(savedMode) >= 0 ? savedMode : "side";
  const savedOv = parseFloat(readSess(KEY_OV));
  if (isFinite(savedOv) && savedOv >= 0.15 && savedOv <= 1) st.ovOp = savedOv;
  st.viewLock = readSess(KEY_LOCK) !== "0";            // 3.15: 기본 잠금 — 사용자가 끈 경우만 해제 상태로 시작
  syncGuideBtn(); syncOvUI(); syncAlignUI(); syncLockUI();
  applyMode(st.mode, { persist: false });

  // ── 상태를 화면에 반영 ────────────────────────────────────────────────
  function syncGuideBtn() {
    if (!ui.guideBtn) return;
    ui.guideBtn.classList.toggle("on", st.guides);
    ui.guideBtn.setAttribute("aria-pressed", st.guides ? "true" : "false");
    ui.guideBtn.title = st.guides ? "보조선 끄기" : "보조선 켜기 (얇은 관절 선·점)";
  }
  function syncOvUI() {
    if (ui.card) ui.card.style.setProperty("--ov-op", String(st.ovOp));
    if (ui.ovRange) ui.ovRange.value = String(Math.round(st.ovOp * 100));
    if (ui.ovVal) ui.ovVal.textContent = Math.round(st.ovOp * 100) + "%";
  }
  // 3.15: 시점 자동 잠금 토글 UI
  function syncLockUI() {
    if (!ui.viewLock) return;
    ui.viewLock.classList.toggle("on", !!st.viewLock);
    ui.viewLock.setAttribute("aria-pressed", st.viewLock ? "true" : "false");
    ui.viewLock.textContent = st.viewLock ? "🔒 시점 잠금" : "🔓 시점 잠금";
    ui.viewLock.title = st.viewLock
      ? "촬영 각도에 맞춰 표준 3D 시점을 잠급니다 — 끄면 3D 화면을 끌어서 직접 돌릴 수 있어요"
      : "시점 잠금 꺼짐 — 3D 화면을 끌어서 자유롭게 돌릴 수 있어요 (누르면 다시 잠금)";
  }
  function setViewLock(on) {
    const next = (on === undefined) ? !st.viewLock : !!on;
    st.viewLock = next;
    writeSess(KEY_LOCK, next ? "1" : "0");
    syncLockUI();
    const v = st.v;
    const pr = (v.ready && v.win) ? v.win.__pro : null;
    if (next) {
      applyDirection();   // 다시 잠금: 촬영 각도 프리셋(az)으로 카메라를 맞추고 고정
    } else {
      if (pr && typeof pr.setViewLock === "function") { try { pr.setViewLock({ on: false }); } catch (e) { /* ignore */ } }
      updateDirBadge();
    }
    return st.viewLock;
  }
  function updatePlay() {
    if (!ui.play) return;
    ui.play.textContent = st.playing ? "❚❚" : "▶";
    ui.play.setAttribute("aria-label", st.playing ? "일시정지" : "재생");
    ui.play.setAttribute("aria-pressed", st.playing ? "true" : "false");
  }
  function syncRateUI() {
    if (!ui.rateBox) return;
    Array.from(ui.rateBox.querySelectorAll("button")).forEach(b => {
      const on = Math.abs(parseFloat(b.getAttribute("data-rate")) - st.rate) < 1e-6;
      b.classList.toggle("on", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
    });
  }

  function applyMode(mode, opts) {
    const m = MODES.indexOf(mode) >= 0 ? mode : "side";
    st.mode = m;
    ui.card.setAttribute("data-mode", m);
    if (ui.modeBox) {
      Array.from(ui.modeBox.querySelectorAll("button")).forEach(b => {
        const on = b.getAttribute("data-mode") === m;
        b.classList.toggle("on", on);
        b.setAttribute("aria-pressed", on ? "true" : "false");
      });
    }
    if (ui.ovBar) ui.ovBar.hidden = m !== "overlay";
    if (!opts || opts.persist !== false) writeSess(KEY_MODE, m);
    // 모드를 바꿔도 p는 그대로 — 숨겼다 켠 화면도 지금 p에서 다시 그린다.
    requestAnimationFrame(() => {
      render({ sync: true });
      if (st.dir) applyDirection();
      else if (m === "overlay") autoAlign(false);   // 3.3: 겹쳐 보기로 들어오면 자동 정렬
    });
  }

  // ── 3.3: 겹쳐 보기 자동 정렬 · 좌우 반전 · 크기/위치 미세 조정 ─────────
  function syncAlignUI() {
    if (ui.mirror) {
      ui.mirror.classList.toggle("on", !!st.align.mirror);
      ui.mirror.setAttribute("aria-pressed", st.align.mirror ? "true" : "false");
    }
    if (ui.scale) ui.scale.value = String(Math.round((st.align.scale - 1) * 100));
    if (ui.scaleVal) ui.scaleVal.textContent = Math.round(st.align.scale * 100) + "%";
    if (ui.shiftX) ui.shiftX.value = String(Math.round(st.align.dx * 100));
    if (ui.shiftY) ui.shiftY.value = String(Math.round(st.align.dy * 100));
  }
  function pushAlign(azDeg) {
    const v = st.v;
    if (!v.ready || !v.win || !v.win.__pro || typeof v.win.__pro.setAlign !== "function") return false;
    const b = st.clip && st.clip.box;
    if (!b || !b.ok) return false;
    // 3.3: 영상 정규화 좌표 → iframe 박스 좌표 (object-fit:contain 레터박스 반영)
    const r = ui.meBox.getBoundingClientRect();
    const w = r.width || ui.meBox.offsetWidth || 1, h = r.height || ui.meBox.offsetHeight || 1;
    const vw = st.W > 0 ? st.W : 16, vh = st.H > 0 ? st.H : 9;
    const ar = vw / vh;
    let bw = w, bh = w / ar;
    if (bh > h) { bh = h; bw = h * ar; }
    const ox = (w - bw) / 2, oy = (h - bh) / 2;
    const target = {
      hFrac: Math.max(0.04, Math.min(1.0, (b.height * bh / h) * st.align.scale)),
      footY: Math.max(0.02, Math.min(1.05, (oy + b.footY * bh) / h + st.align.dy)),
      cx: Math.max(0.02, Math.min(0.98, (ox + b.hipX * bw) / w + st.align.dx)),
      mirror: !!st.align.mirror,
      azDeg: (azDeg !== undefined && isFinite(azDeg)) ? azDeg : lockAzFor(st.dir).az,
      el: 0.10
    };
    try {
      const res = v.win.__pro.setAlign(target);
      st.lastAlign = { target: target, cfg: res && res.cfg ? res.cfg : null, box: res && res.box ? res.box : null };
      return true;
    } catch (e) { return false; }
  }
  function autoAlign(reset) {
    if (reset) { st.align.scale = 1; st.align.dx = 0; st.align.dy = 0; st.align.mirror = false; st.dirManual = false; }
    syncAlignUI();
    // 방향 재맞춤: 현재 분석 구간의 자세에서 다시 판별해 표준 3D 시점·좌우를 맞춘다.
    if (reset && st.ready) computeDir();
    const ok = applyDirection();
    return ok;
  }

  // ── 2026-12-23: 영상 방향 자동 맞춤 ──────────────────────────────────────
  // 분석 구간의 자세(start→finish)에서 카메라 방위각 az와 좌우 방향을 판정한다(direction.js).
  //  · 나린히/표준: 뷰어 카메라 시점을 azDeg 로 맞춘다(setView).
  //  · 겹쳐 보기: 자동 정렬(setAlign)에 azDeg 를 함께 넘져 위치·크기까지 맞춘다.
  //  · 좌우 반전 버튼은 st.align.mirror 를 토글해 azEff = azDeg + 180(또는 setMirror)을 적용한다.
  function computeDir() {
    if (!st.ready || !st.frames || !st.phases) { st.dir = null; return null; }
    try {
      st.dir = detectDirection(st.frames, st.phases, st.W, st.H, st.hand, st.stroke);
    } catch (e) {
      st.dir = null;
    }
    st.dirApplied = false;
    updateDirBadge();
    return st.dir;
  }
  function updateDirBadge() {
    const el = ui.dirBadge;
    if (!el) return;
    const d = st.dir;
    const lk = lockAzFor(d);
    const on = !!st.viewLock;
    el.dataset.lock = on ? "1" : "0";
    el.dataset.az = String(lk.az);
    el.dataset.azDetected = (d && d.ok) ? String(d.azDeg) : "";
    if (!d || !d.ok) {
      el.textContent = on ? "🔒 시점 자동 잠금 —" : "🔓 시점 수동 회전 —";
      el.classList.add("low"); el.dataset.conf = "none"; el.dataset.view = ""; el.dataset.flipped = "0";
      return;
    }
    // ‘좌우 반전’ = 자동 판정과 반대쪽(기본은 왼쪽을 향하면 반전으로 표기). 수동 반전을 누르면 그 반대가 된다.
    const flipped = (!!d.mirror) !== (!!st.align.mirror);
    el.textContent = (on
      ? "🔒 시점 자동 잠금 · " + lk.label
      : "🔓 시점 수동 회전 · " + d.viewLabel + " 방향") + " · " + (flipped ? "좌우 반전" : "좌우 일치");
    el.classList.toggle("low", d.conf === "low");
    el.dataset.view = d.viewKey;
    el.dataset.dir = d.dir;
    el.dataset.conf = d.conf;
    el.dataset.flipped = flipped ? "1" : "0";
  }
  function applyDirection(opts) {
    const v = st.v, d = st.dir;
    updateDirBadge();
    const ready = !!(v.ready && v.win && v.win.__pro);
    if (!d || !d.ok) {
      // 방향 판정이 없어도 잠금 토글이 켜져 있으면 현재 카메라 각도로 고정만 해 둔다.
      if (ready && st.viewLock && typeof v.win.__pro.setViewLock === "function") { try { v.win.__pro.setViewLock({ on: true }); } catch (e) { /* ignore */ } }
      return false;
    }
    if (!ready) return false;   // 뷰어 준비 완료(pollViewer) 뒤에 다시 호출된다
    const lk = lockAzFor(d);    // 3.15: 촬영 방위각 → 45° 프리셋 az
    try {
      const pr = v.win.__pro;
      if (st.mode === "overlay") {
        pushAlign(lk.az);
        if (typeof pr.setViewLock === "function") pr.setViewLock({ on: !!st.viewLock, azDeg: lk.az });
      } else {
        if (typeof pr.clearAlign === "function" && pr.alignCfg && pr.alignCfg()) pr.clearAlign();
        if (typeof pr.setView === "function") pr.setView({ azDeg: lk.az, el: 0.10, zoom: 1, panX: 0, panY: 0 });
        if (typeof pr.setMirror === "function") pr.setMirror(!!st.align.mirror);
        if (typeof pr.setViewLock === "function") pr.setViewLock({ on: !!st.viewLock, azDeg: lk.az });
        syncViewer(st.p, true);
      }
      st.dirApplied = true;
      return true;
    } catch (e) { return false; }
  }
  function syncWarn() {
    if (!ui.warn) return;
    const low = !!(st.clip && st.clip.box && st.clip.box.upperLow) || !!(st.lastMe && st.lastMe.upperWarn);
    const showMe = st.mode === "me" || st.mode === "side" || st.mode === "overlay";
    ui.warn.hidden = !(low && showMe);
    ui.warn.textContent = "상체 검출 불안정 · 밝은 배경 권장";
  }

  // ── p ↔ 영상 시각 ─────────────────────────────────────────────────────
  function seekVideo(t) {
    const v = ui.video;
    if (!v) return;
    let tt = t;
    if (isFinite(v.duration) && v.duration > 0) tt = Math.min(tt, Math.max(0, v.duration - 0.02));
    try { v.currentTime = Math.max(0, tt); } catch (e) { /* 메타데이터 전이면 무시 */ }
  }

  // ── 새 7종 3D 표준 뷰어(iframe · ?embed=1) ───────────────────────────
  function setViewerStroke(id) {
    const v = st.v;
    if (ui.stdLabel) ui.stdLabel.textContent = STD3D_LABEL[id] || "";
    v.wantStroke = id;
    if (!v.frame) return;
    if (!v.loaded) {
      v.loaded = true; v.strokeId = id; v.ready = false; v.stages = null; v.N = 0; v.lastFrame = -1;
      v.frame.src = VIEWER_URL + "&stroke=" + encodeURIComponent(id);
      return;
    }
    if (!v.ready) return;            // 첫 로딩 중이면 pollViewer 가 ready 된 뒤 원하는 스윙으로 맞춘다
    if (v.strokeId !== id) switchViewer(id);
  }
  function switchViewer(id) {
    const v = st.v;
    if (!v.win) return;
    v.strokeId = id; v.ready = false; v.stages = null; v.N = 0; v.lastFrame = -1;
    let pr = null;
    try { pr = v.win.__pro.setStroke(id); } catch (e) { pr = null; }
    Promise.resolve(pr).then(() => {
      if (v.strokeId !== id) return;
      const w = v.win;
      v.stages = w.__pro.stages(); v.N = w.__pro.info().N;
      v.ready = true; v.lastFrame = -1;
      syncViewer(st.p, true);
      applyDirection();   // 2026-12-23: 스윙이 바뀌면 새 표준 자세에 방향을 다시 적용(겹쳐 보기는 위치·크기까지)
    }).catch(() => { v.failed = true; });
  }
  function pollViewer() {
    const v = st.v;
    if (!v.loaded || v.ready) return;
    let w = null;
    try { w = v.frame.contentWindow; } catch (e) { w = null; }
    let ok = false;
    if (w && w.__pro) {
      try {
        if (w.__pro.error && w.__pro.error()) { v.failed = true; return; }
        if (w.__pro.ready()) {
          v.win = w;
          try { w.__pro.setShutter(false); w.__pro.setSpeed(0.15); } catch (e) { /* ignore */ }
          if (w.__pro.stroke() !== v.strokeId) { switchViewer(v.strokeId); }
          else {
            v.stages = w.__pro.stages(); v.N = w.__pro.info().N; v.fps = w.__pro.info().fps || 1000;
            v.ready = true; v.lastFrame = -1;
            syncViewer(st.p, true);
            applyDirection();   // 2026-12-23: 로드 완료 → 영상에서 판별한 방향(az)을 적용
          }
          ok = true;
        }
      } catch (e) { ok = false; }
    }
    if (!ok) v.timer = setTimeout(pollViewer, 100);
  }
  function syncViewer(p, force) {
    const v = st.v;
    if (!v.ready || !v.win || !v.stages || !(v.N > 0)) return false;
    const f = viewerFrameForP(p, v.stages, v.N);
    const rf = Math.round(f * 100) / 100;
    if (!force && Math.abs(rf - v.lastFrame) < 0.5) return true;
    v.lastFrame = rf;
    try { v.win.__pro.setFrame(rf); return true; } catch (e) { return false; }
  }
  if (ui.frame) {
    ui.frame.addEventListener("load", () => {
      const v = st.v;
      if (!v.loaded) return;
      v.win = null; v.ready = false;
      if (v.timer) { clearTimeout(v.timer); v.timer = 0; }
      pollViewer();
    });
  }

  // ── 2026-12-23: 📍 지금이 임팩트 1탭 고정 + ±0.05s 미세 조정 ─────────────
  // 영상은 그대로 두고, 지금 보고 있는 시점(또는 ±0.05초 옮긴 시점)을 새 임팩트로 못 박는다.
  // app의 onAnchor 콜백이 analyzePhases를 다시 돌려 7국면 타임라인·지표·3D 단계 고정 워프를
  // 전부 새 임팩트 기준으로 다시 잠그고, 그 뒤 p=4/7(CONTACT)로 이동한다.
  function syncAnchorUI() {
    const inf = st.impactInfo;
    if (ui.anchorReset) ui.anchorReset.hidden = !(inf && inf.manual);
    if (ui.anchorNow) {
      ui.anchorNow.classList.toggle("on", !!(inf && inf.manual));
      ui.anchorNow.setAttribute("aria-pressed", inf && inf.manual ? "true" : "false");
      ui.anchorNow.title = inf
        ? ("지금 영상 시점을 임팩트로 고정 — 현재 임팩트 " + inf.tImpact.toFixed(2) + "초" + (inf.manual ? " (수동 보정)" : " (자동 검출)"))
        : "지금 영상 시점을 임팩트로 고정";
    }
  }
  function clearAnchorMsg() {
    if (st.anchorFlash) { clearTimeout(st.anchorFlash); st.anchorFlash = 0; }
    if (ui.anchorMsg) ui.anchorMsg.textContent = "";
  }
  function showAnchorMsg(txt) {
    if (!ui.anchorMsg) return;
    ui.anchorMsg.textContent = txt || "";
    if (st.anchorFlash) { clearTimeout(st.anchorFlash); st.anchorFlash = 0; }
    if (txt) st.anchorFlash = setTimeout(() => { if (ui.anchorMsg) ui.anchorMsg.textContent = ""; st.anchorFlash = 0; }, 4500);
  }
  function currentAnchorTime() {
    const v = ui.video;
    if (v && !st.clock && v.readyState >= 1 && isFinite(v.currentTime) && (v.currentSrc || v.getAttribute("src"))) {
      return Math.max(0, v.currentTime);
    }
    return st.tl ? timeAtP(st.tl, st.p) : 0;
  }
  function anchorNow() {
    if (!st.ready || !st.tl) return null;
    if (st.playing) pause();
    const curT = currentAnchorTime();
    if (typeof st.onAnchor !== "function") return null;
    const res = st.onAnchor(curT, { kind: "now" });
    if (!res || !res.ok) { showAnchorMsg("임팩트를 고정하지 못했어요"); return null; }
    seekTo(phaseP(4, st.tl), { sync: true });
    showAnchorMsg("📍 임팩트 고정: " + res.tImpact.toFixed(2) + "초 · 단계 재정렬 완료");
    return res;
  }
  function nudgeImpact(delta) {
    if (!st.ready || !st.tl) return null;
    if (st.playing) pause();
    const base = st.tl.bnd[4];
    const target = base + delta;
    if (typeof st.onAnchor !== "function") return null;
    const res = st.onAnchor(target, { kind: delta > 0 ? "plus" : "minus", delta: delta });
    if (!res || !res.ok) { showAnchorMsg("임팩트를 움직이지 못했어요"); return null; }
    seekTo(phaseP(4, st.tl), { sync: true });
    const sign = delta > 0 ? "+" : "−";
    showAnchorMsg("임팩트 " + sign + Math.abs(delta).toFixed(2) + "초 → " + res.tImpact.toFixed(2) + "초 · 단계 재정렬 완료");
    return res;
  }
  function resetImpactAuto() {
    if (!st.ready || !st.tl) return null;
    if (st.playing) pause();
    if (typeof st.onAnchorReset !== "function") return null;
    const res = st.onAnchorReset();
    if (!res || !res.ok) return null;
    seekTo(phaseP(4, st.tl), { sync: true });
    showAnchorMsg("자동 검출로 복귀: " + res.tImpact.toFixed(2) + "초 · 단계 재정렬 완료");
    return res;
  }
  function goPhase(k) {
    if (!st.ready || !st.tl) return false;
    seekTo(phaseP(k | 0, st.tl), { sync: true });
    return true;
  }

  // ── 그리기 ────────────────────────────────────────────────────────────
  function render(opts) {
    if (!st.ready) return;
    const o = opts || {};
    const p = st.p;
    const k = phaseIndexAtP(st.tl, p);
    const ph = st.phases[k] || {};
    const t = timeAtP(st.tl, p);
    const myIdx = nearestFrameIndex(st.frames, t);
    const myFrame = myIdx >= 0 ? st.frames[myIdx] : null;

    const showMe = st.mode === "me" || st.mode === "side" || st.mode === "overlay";
    const showStd = st.mode !== "me";

    if (showMe && ui.meBox.offsetWidth > 0) {
      try {
        st.lastMe = drawVideoPane(ui.overlay, {
          frame: myFrame, W: st.W, H: st.H, hand: st.hand, guides: st.guides,
          frames: st.frames, clip: st.clip
        });
      } catch (e) { st.lastMe = { error: String(e && e.message || e) }; }
    }
    syncWarn();
    if (showStd) {
      const now = (typeof performance !== "undefined" ? performance.now() : Date.now());
      if (o.sync || !o.live || now - st.lastV3 >= 28) { st.lastV3 = now; syncViewer(p, !!o.sync); }
    }

    if (ui.slider && document.activeElement !== ui.slider) ui.slider.value = String(Math.round(p * 1000));
    if (ui.readout) ui.readout.textContent = Math.round(p * 100) + "%";
    if (ui.phaseName) ui.phaseName.textContent = (k + 1) + "/7 · " + (ph.label || "") + " · " + t.toFixed(2) + "초";
    if (ui.note) ui.note.textContent = ph.note || "";
    if (ui.meTag) ui.meTag.textContent = (ph.label || "") + " · " + t.toFixed(2) + "초";
    if (ui.chips) {
      Array.from(ui.chips.querySelectorAll("button")).forEach(b => {
        const on = parseInt(b.getAttribute("data-k"), 10) === k;
        b.classList.toggle("on", on);
        b.setAttribute("aria-pressed", on ? "true" : "false");
      });
    }
    if (st.onPhase) { try { st.onPhase(k); } catch (e) { /* 단계 카드 오류가 재생을 막지 않게 */ } }
    st.last = {
      p: p, tVideo: t, myFrameT: myFrame ? myFrame.t : null, myFrameIdx: myIdx,
      phaseK: k, phaseLabel: ph.label || "", mode: st.mode, showMe: showMe, showStd: showStd,
      playing: st.playing, rate: st.rate, guides: st.guides, clock: st.clock, videoTime: ui.video.currentTime,
      tImpact: st.tl ? +st.tl.bnd[4].toFixed(3) : null,
      manual: !!(st.impactInfo && st.impactInfo.manual),
      viewerReady: st.v.ready, viewerStroke: st.v.ready ? st.v.strokeId : null, viewerFrame: st.v.lastFrame
    };
  }

  function buildChips() {
    if (!ui.chips || !st.phases) return;
    const pr = st.phaseRows || [];
    const cnt = k => (pr[k] || []).filter(r => r && r.flag).length;
    const sig = st.phases.map(x => x.label + "\u0001" + (x.note || "")).join("|") + "\u0002" + pr.map((_, k) => cnt(k)).join(",");
    if (sig === st.chipsFor) return;
    st.chipsFor = sig;
    ui.chips.innerHTML = st.phases.map((ph, k) => {
      const n = cnt(k);
      return "<button type=\"button\" class=\"cmp-chip" + (n ? " has-flag" : "") + "\" data-k=\"" + k + "\" aria-pressed=\"false\"" +
        " title=\"" + esc(ph.note) + (n ? " · 이 단계 문제 " + n + "개" : "") + "\">" +
        (n ? "<em class=\"chip-flag\">" + n + "</em>" : "<i class=\"chip-ok\"></i>") +
        "<b>" + (k + 1) + "</b><span>" + esc(ph.label) + "</span></button>";
    }).join("");
    Array.from(ui.chips.querySelectorAll("button")).forEach(b => {
      b.addEventListener("click", () => seekTo(phaseP(parseInt(b.getAttribute("data-k"), 10), st.tl), { sync: true }));
    });
    if (ui.ticks) {
      let html = "";
      for (let k = 1; k < st.tl.n; k++) html += "<i style=\"left:" + (k / st.tl.n * 100).toFixed(3) + "%\"></i>";
      ui.ticks.innerHTML = html;
    }
  }

  // ── 이동·재생 ────────────────────────────────────────────────────────
  function seekTo(p, opts) {
    if (!st.ready) return;
    const o = opts || {};
    if (!o.keepPlaying) pause();
    st.p = clamp01(p);
    st.stall = 0;
    seekVideo(timeAtP(st.tl, st.p));
    render({ sync: true });
  }

  function play() {
    if (!st.ready || st.playing) return;
    if (st.p >= 1 - 1e-4) { st.p = 0; seekVideo(timeAtP(st.tl, 0)); }
    st.playing = true; st.clock = false; st.stall = 0;
    st.lastNow = performance.now(); st.lastSeek = 0;
    const v = ui.video;
    let rateOk = false;
    try {
      v.playbackRate = st.rate;
      rateOk = Math.abs(v.playbackRate - st.rate) < 1e-3;
    } catch (e) { rateOk = false; }
    if (!rateOk) st.clock = true; // 0.25x 등 배속을 지원하지 않으면 시계로 진행하며 프레임을 맞춘다
    // 영상이 없는 경우(자동 검증 등)엔 영상을 기다리지 않고 시계로 진행한다
    if (!v.currentSrc && !v.getAttribute("src")) st.clock = true;
    if (!st.clock) {
      const target = timeAtP(st.tl, st.p);
      if (Math.abs((v.currentTime || 0) - target) > 0.25) seekVideo(target);
      try {
        const pr = v.play();
        if (pr && typeof pr.catch === "function") pr.catch(() => { st.clock = true; v.pause(); });
      } catch (e) { st.clock = true; }
    } else {
      try { v.pause(); } catch (e) { /* ignore */ }
    }
    updatePlay();
    loop();
  }

  function pause() {
    const had = st.playing;
    st.playing = false;
    if (st.raf) { try { cancelAnimationFrame(st.raf); } catch (e) { /* ignore */ } st.raf = 0; }
    try { ui.video.pause(); } catch (e) { /* ignore */ }
    updatePlay();
    if (had && st.ready && !st.clock && isFinite(ui.video.currentTime)) {
      st.p = pAtTime(st.tl, ui.video.currentTime);
    }
    if (had) render({ sync: true });
  }

  function loop() {
    if (!st.playing || !st.ready) return;
    const now = performance.now();
    const dt = Math.min(0.25, Math.max(0, (now - st.lastNow) / 1000));
    st.lastNow = now;
    const v = ui.video;
    if (!st.clock) {
      if (v.ended) {
        st.p = 1;
      } else if (v.paused) {
        st.stall += dt;
        if (st.stall > 0.3) st.clock = true; // 영상이 멈추면 시계로 계속 진행
      } else {
        st.stall = 0;
        st.p = pAtTime(st.tl, v.currentTime);
      }
    }
    if (st.clock) {
      st.p = clamp01(st.p + dt * st.rate / st.tl.dur);
      if (now - st.lastSeek > 90) { st.lastSeek = now; seekVideo(timeAtP(st.tl, st.p)); }
    }
    if (st.p >= 1) { st.p = 1; pause(); render({ sync: true }); return; }
    render({ live: true });
    st.raf = requestAnimationFrame(loop);
  }

  function stepFrame(dir) {
    if (!st.ready) return;
    const frames = st.frames;
    let i = nearestFrameIndex(frames, timeAtP(st.tl, st.p));
    if (i < 0) return;
    let j = i + dir;
    while (j > 0 && j < frames.length - 1 && !(frames[j] && frames[j].lm)) j += dir;
    j = Math.max(0, Math.min(frames.length - 1, j));
    seekTo(pAtTime(st.tl, frames[j].t));
  }

  // ── 데이터 ───────────────────────────────────────────────────────────
  function setData(d, opts) {
    const o = opts || {};
    const keepP = !!o.keepP;
    const keepDir = !!o.keepDir;   // 2026-12-23: 임팩트 앵커 보정은 방향 자동 맞춤(az/mirror)을 건드리지 않는다
    const prevP = st.p;
    st.frames = d.frames;
    st.phases = d.phases;
    st.hand = d.hand || "R";
    st.stroke = d.stroke || "fh";
    st.W = d.W || 0; st.H = d.H || 0;
    st.phaseRows = d.phaseRows || null;
    st.impactInfo = d.impact || null;
    st.tl = makeTimeline(d.phases, d.frames);
    st.ready = !!(st.tl && st.frames && st.frames.length);
    clearAnchorMsg();
    syncAnchorUI();
    if (!st.ready) return;
    // 3.3: 선수 안정 박스·상체 타당성(자동 정렬 + 보조선 환각 억제 + 경고 배지)
    st.clip = analyzeClip(d.frames, st.W, st.H);
    if (!keepP) { st.align.scale = 1; st.align.dx = 0; st.align.dy = 0; }
    // 2026-12-23: 새 분석(또는 다른 후보 스윙)이면 방향을 다시 판별하고 수동 반전을 초기화한다.
    //  단, 임팩트 앵커 보정(keepDir)은 기존 방향 맞춤 결과를 그대로 유지한다.
    if (!keepDir) {
      st.align.mirror = false; st.dirManual = false;
      computeDir();
    } else if (!st.dir) {
      computeDir();
    }
    syncAlignUI();
    setViewerStroke(st.stroke);
    if (d.videoUrl && d.videoUrl !== st.url) {
      st.url = d.videoUrl;
      try { ui.video.src = d.videoUrl; } catch (e) { /* ignore */ }
    }
    ui.card.style.setProperty("--cmp-ar", (st.W > 0 && st.H > 0) ? (st.W + " / " + st.H) : "9 / 16");
    buildChips();
    pause();
    st.p = keepP ? clamp01(prevP) : 0;
    st.stall = 0;
    seekVideo(timeAtP(st.tl, st.p));
    render({ sync: true });
    applyDirection();
  }

  function reset() {
    st.playing = false;
    if (st.raf) { try { cancelAnimationFrame(st.raf); } catch (e) { /* ignore */ } st.raf = 0; }
    st.ready = false; st.frames = null; st.phases = null; st.tl = null; st.p = 0;
    st.chipsFor = ""; st.last = null; st.lastMe = null; st.clip = null; st.lastAlign = null;
    st.dir = null; st.dirApplied = false; st.dirManual = false;
    st.impactInfo = null;
    clearAnchorMsg(); syncAnchorUI();
    updateDirBadge();
    updatePlay();
  }

  function setConfidence(conf) {
    if (!ui.confNote) return;
    if (conf && conf.level === "low") {
      ui.confNote.hidden = false;
      ui.confNote.innerHTML = "<b>국면 경계는 자동 추정이에요</b><span>아래 '임팩트 시점'을 직접 맞추면 이 7단계와 비교 화면도 함께 다시 맞춰집니다.</span>";
    } else {
      ui.confNote.hidden = true;
    }
  }

  // ── 이벤트 ───────────────────────────────────────────────────────────
  if (ui.play) ui.play.addEventListener("click", () => { st.playing ? pause() : play(); });
  if (ui.prev) ui.prev.addEventListener("click", () => stepFrame(-1));
  if (ui.next) ui.next.addEventListener("click", () => stepFrame(1));
  if (ui.rateBox) {
    Array.from(ui.rateBox.querySelectorAll("button")).forEach(b => {
      b.addEventListener("click", () => {
        const r = parseFloat(b.getAttribute("data-rate"));
        if (!(r > 0)) return;
        st.rate = r;
        syncRateUI();
        const was = st.playing;
        if (was) pause();
        if (was) play(); // 새 배속으로 이어서 재생
      });
    });
  }
  syncRateUI();
  if (ui.slider) {
    ui.slider.addEventListener("input", () => {
      const v = parseInt(ui.slider.value, 10);
      seekTo((isFinite(v) ? v : 0) / 1000);
    });
  }
  if (ui.guideBtn) {
    ui.guideBtn.addEventListener("click", () => {
      st.guides = !st.guides;
      syncGuideBtn();
      writeSess(KEY_GUIDES, st.guides ? "1" : "0");
      render({ sync: true });
    });
  }
  if (ui.ovRange) {
    ui.ovRange.addEventListener("input", () => {
      const v = parseInt(ui.ovRange.value, 10);
      if (!isFinite(v)) return;
      st.ovOp = Math.max(0.15, Math.min(1, v / 100));
      syncOvUI();
      writeSess(KEY_OV, String(st.ovOp));
    });
  }
  if (ui.modeBox) {
    Array.from(ui.modeBox.querySelectorAll("button")).forEach(b => {
      b.addEventListener("click", () => applyMode(b.getAttribute("data-mode")));
    });
  }
  // 3.3: 겹쳐 보기·방향 맞춤 도구 — 방향 재맞춤 · 좌우 반전 · 초기화 · 3.15 시점 자동 잠금
  if (ui.viewLock) ui.viewLock.addEventListener("click", () => { setViewLock(); });
  if (ui.autoAlign) ui.autoAlign.addEventListener("click", () => { autoAlign(true); });
  if (ui.resetAlign) ui.resetAlign.addEventListener("click", () => { autoAlign(true); });
  if (ui.mirror) ui.mirror.addEventListener("click", () => {
    st.align.mirror = !st.align.mirror;
    st.dirManual = true;
    syncAlignUI();
    updateDirBadge();
    const v = st.v;
    if (st.mode === "overlay") pushAlign();
    else if (v.ready && v.win && v.win.__pro && typeof v.win.__pro.setMirror === "function") { try { v.win.__pro.setMirror(!!st.align.mirror); } catch (e) { /* ignore */ } }
  });
  if (ui.scale) ui.scale.addEventListener("input", () => {
    const v = parseInt(ui.scale.value, 10);
    if (!isFinite(v)) return;
    st.align.scale = Math.max(0.5, Math.min(1.5, 1 + v / 100));
    syncAlignUI();
    pushAlign();
  });
  if (ui.shiftX) ui.shiftX.addEventListener("input", () => {
    const v = parseInt(ui.shiftX.value, 10);
    if (!isFinite(v)) return;
    st.align.dx = Math.max(-0.3, Math.min(0.3, v / 100));
    pushAlign();
  });
  if (ui.shiftY) ui.shiftY.addEventListener("input", () => {
    const v = parseInt(ui.shiftY.value, 10);
    if (!isFinite(v)) return;
    st.align.dy = Math.max(-0.3, Math.min(0.3, v / 100));
    pushAlign();
  });
  // 2026-12-23: 📍 지금이 임팩트 · ±0.05s · 자동 복귀
  if (ui.anchorNow) ui.anchorNow.addEventListener("click", () => { anchorNow(); });
  if (ui.nudgeMinus) ui.nudgeMinus.addEventListener("click", () => { nudgeImpact(-0.05); });
  if (ui.nudgePlus) ui.nudgePlus.addEventListener("click", () => { nudgeImpact(0.05); });
  if (ui.anchorReset) ui.anchorReset.addEventListener("click", () => { resetImpactAuto(); });
  ui.video.addEventListener("loadedmetadata", () => {
    if (ui.video.videoWidth && ui.video.videoHeight) {
      st.W = ui.video.videoWidth; st.H = ui.video.videoHeight;
      ui.card.style.setProperty("--cmp-ar", st.W + " / " + st.H);
    }
    // 메타데이터가 오기 전에 건 seek 는 무시되므로, 이제 현재 p의 시각으로 다시 맞춘다
    if (st.ready && st.tl) seekVideo(timeAtP(st.tl, st.p));
    render({ sync: true });
  });
  ui.video.addEventListener("loadeddata", () => { if (st.ready && st.tl) { seekVideo(timeAtP(st.tl, st.p)); render({ sync: true }); } });
  ui.video.addEventListener("ended", () => { if (st.playing) { st.p = 1; pause(); render({ sync: true }); } });
  window.addEventListener("resize", () => render({ sync: true }));

  updatePlay();

  // 자동 검증용 읽기 전용 상태 창(화면에는 보이지 않는다).
  window.__cmpPlayer = {
    state: () => (st.last ? Object.assign({}, st.last) : null),
    drawInfo: () => ({ std: { mode: "serve3d-iframe", ready: st.v.ready, stroke: st.v.strokeId }, me: st.lastMe, mode: st.mode }),
    timeline: () => (st.tl ? { bnd: st.tl.bnd.slice(), t0: st.tl.t0, tEnd: st.tl.tEnd, dur: st.tl.dur, n: st.tl.n } : null),
    phases: () => (st.phases || []).map(p => ({ label: p.label, note: p.note, idx: p.idx, t: p.t })),
    frameDt: () => (st.frames && st.frames.length > 1 ? (st.frames[1].t - st.frames[0].t) : null),
    setP: p => seekTo(p),
    setMode: m => applyMode(m),
    play: () => play(),
    pause: () => pause(),
    render: () => render({ sync: true }),
    probe: () => {
      if (!st.ready) return null;
      const k = phaseIndexAtP(st.tl, st.p);
      const t = timeAtP(st.tl, st.p);
      const myIdx = nearestFrameIndex(st.frames, t);
      const fr = myIdx >= 0 ? st.frames[myIdx] : null;
      let fcs = 0, fn = 0;
      if (fr && fr.lm) for (const q of fr.lm) if (q) { fcs += q.x * 1000 + q.y * 7; fn++; }
      return { p: st.p, k, t, myIdx, myFrameT: fr ? fr.t : null, frameCs: Math.round(fcs * 1000), frameN: fn,
               cw: ui.overlay.clientWidth, ch: ui.overlay.clientHeight, cwAttr: ui.overlay.width, chAttr: ui.overlay.height,
               ar: ui.card.style.getPropertyValue("--cmp-ar"), W: st.W, H: st.H, mode: st.mode };
    },
    isReady: () => st.ready,
    viewerState: () => ({
      hasIframe: !!st.v.frame, loaded: st.v.loaded, ready: st.v.ready, failed: st.v.failed,
      stroke: st.v.ready ? st.v.strokeId : null, wantStroke: st.v.wantStroke,
      frame: st.v.lastFrame, N: st.v.N, fps: st.v.fps,
      stages: st.v.stages ? st.v.stages.map(s => ({ key: s.key, en: s.en, ko: s.ko, frame: s.frame })) : null,
      src: st.v.frame ? st.v.frame.getAttribute("src") : null,
      anchors: (st.v.stages && st.v.N) ? viewerAnchors(st.v.stages, st.v.N) : null
    }),
    viewerWindow: () => st.v.win,
    overlayOpacity: () => st.ovOp,
    guides: () => st.guides,
    align: () => ({ mirror: st.align.mirror, scale: st.align.scale, dx: st.align.dx, dy: st.align.dy,
                    box: st.clip ? st.clip.box : null, last: st.lastAlign,
                    upperWarn: !!(st.clip && st.clip.box && st.clip.box.upperLow),
                    warnHidden: ui.warn ? ui.warn.hidden : null }),
    autoAlign: (reset) => autoAlign(reset !== false),
    anchorsFor: (p) => (st.v.stages && st.v.N) ? viewerFrameForP(p, st.v.stages, st.v.N) : null,
    // 2026-12-23: 방향 자동 판정·적용 상태(검증용 읽기 전용)
    dir: () => {
      const d = st.dir;
      const lk = lockAzFor(d);
      let vs = null;
      try { if (st.v.ready && st.v.win && st.v.win.__pro && st.v.win.__pro.state) vs = st.v.win.__pro.state(); } catch (e) { vs = null; }
      return {
        result: d ? Object.assign({}, d, { signals: Object.assign({}, d.signals) }) : null,
        applied: !!st.dirApplied, manualMirror: !!st.align.mirror, dirManual: !!st.dirManual,
        badge: ui.dirBadge ? ui.dirBadge.textContent : "",
        lock: !!st.viewLock, lockAz: lk.az, lockKey: lk.key, lockLabel: lk.label, lockSnapped: lk.snapped,
        viewer: vs ? { az: +(+vs.az).toFixed(2), camAzDeg: vs.camAzDeg, mirror: !!vs.mirror, align: !!vs.align, stroke: st.v.strokeId,
          viewLock: vs.viewLock || null } : null
      };
    },
    recomputeDir: () => { computeDir(); applyDirection(); return st.dir; },
    setViewLock: (on) => setViewLock(on),
    // 2026-12-23: 임팩트 1탭 고정 · 미세 조정 · 단계 고정 워프 검증용
    anchorNow: () => anchorNow(),
    nudgeImpact: (d) => nudgeImpact(Number(d) || 0),
    resetImpactAuto: () => resetImpactAuto(),
    goPhase: (k) => goPhase(k),
    impactInfo: () => (st.impactInfo ? Object.assign({}, st.impactInfo) : null),
    anchorMsg: () => (ui.anchorMsg ? ui.anchorMsg.textContent : ""),
    warp: () => {
      if (!st.tl || !st.v.stages || !(st.v.N > 0)) return null;
      const w = phaseWarp(st.tl, st.v.stages, st.v.N);
      return { u: w.u.slice(), s: w.s.slice(), n: w.n };
    },
    warpAudit: (steps) => {
      if (!st.tl || !st.v.stages || !(st.v.N > 0)) return null;
      return warpAudit(phaseWarp(st.tl, st.v.stages, st.v.N), steps || 1400);
    }
  };

  return {
    setData: setData, reset: reset, render: render, setConfidence: setConfidence, applyMode: applyMode,
    setPhaseListener: fn => { st.onPhase = (typeof fn === "function") ? fn : null; },
    setAnchorHandler: fn => { st.onAnchor = (typeof fn === "function") ? fn : null; },
    setAnchorResetHandler: fn => { st.onAnchorReset = (typeof fn === "function") ? fn : null; },
    goPhase: goPhase, warp: () => (st.tl && st.v.stages && st.v.N > 0 ? phaseWarp(st.tl, st.v.stages, st.v.N) : null),
    warpAudit: (steps) => (st.tl && st.v.stages && st.v.N > 0 ? warpAudit(phaseWarp(st.tl, st.v.stages, st.v.N), steps || 1400) : null),
    phaseRows: () => (st.phaseRows || []).map(a => (a || []).map(r => ({ k: r.k, label: r.label, flag: !!r.flag, status: r.status }))),
    currentPhase: () => (st.last ? st.last.phaseK : null)
  };
}
