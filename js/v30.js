// 스윙 체크 3.0 — 4탭 정보구조(홈 · 분석 · 코트 · 마이) + 예약 확정 카드 + v3.1 3D 서브 뷰어 연결
//  · 하단 탭 4개: 홈 | 분석(스윙·경기 세그먼트) | 코트(코트·레슨/코치·샵/스트링 세그먼트) | 마이
//  · 홈: 첫 설치(빈 상태) = "샘플로 먼저 보기 ▶" 1탭 → v3.1 3D 서브 뷰어 / 재방문 = 최근 분석 1줄 요약
//  · 예약 확정 카드: 코트 상세 "예약했나요? 내 예약에 저장" → localStorage → 카드 + 카톡 공유 → 마이 탭 목록
//  · 오프라인 100%: 예약·공유는 로컬 저장 + 기존 ACTION_SEND 브리지(SwingShare) 재사용
import { listRecords, listMatchRecords, clearRecords } from "./store.js";
import { renderMyTrend } from "./trend.js";   // 3.15: 마이 탭 점수 추세 그래프 · 약점 드릴 처방

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s == null ? "" : s)
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const pad2 = (n) => (n < 10 ? "0" : "") + n;
const WEEK = ["일", "월", "화", "수", "목", "금", "토"];
const REGION = { suwon: "수원", hwaseong: "화성·동탄", yongin: "용인" };
const MAIN_TABS = ["home", "analyze", "courts", "my"];
const TAB_BTN = { home: "bt-home", analyze: "bt-analyze", courts: "bt-courts", my: "bt-my" };
const TAB_VIEW = { home: "homeView", analyze: "analyzeView", courts: "courtsView", my: "myView" };
const SLOTS = {
  9: { label: "오전(09:00)", range: "09:00~11:00" },
  14: { label: "오후(14:00)", range: "14:00~16:00" },
  19: { label: "야간(19:00)", range: "19:00~21:00" }
};
const BOOKING_KEY = "swing3d.bookings.v1";

const state = { tab: "home", anSeg: "swing", serve3dLoaded: false };
let COURTS = null;
let homeCourtPick = null;
let homeCoachPick = null;
let pendingSave = null;
let toastTimer = 0;

// ── 작은 유틸 ────────────────────────────────────────────────────────────────
function ymd(d) { return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()); }
function parseYmd(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ""));
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return isNaN(d.getTime()) ? null : d;
}
function dateLabelKo(ds) {
  const d = parseYmd(ds);
  if (!d) return String(ds || "");
  return d.getFullYear() + "년 " + (d.getMonth() + 1) + "월 " + d.getDate() + "일(" + WEEK[d.getDay()] + ")";
}
function slotMeta(hour) { return SLOTS[Number(hour)] || SLOTS[9]; }
function fmtDate(ts) {
  const d = new Date(ts || Date.now());
  return (d.getMonth() + 1) + "." + pad2(d.getDate()) + " " + pad2(d.getHours()) + ":" + pad2(d.getMinutes());
}
function fmtTop(top) {
  if (!top) return "기준 범위 안";
  const dec = top.dec === undefined ? (top.unit === "°" ? 0 : 2) : top.dec;
  const v = Number(top.value);
  const u = top.unit === "°" ? "°" : " 몸통길이";
  return esc(top.label) + " (" + (isFinite(v) ? v.toFixed(dec) : "–") + u + ")";
}
function toast(msg) {
  const el = document.getElementById("v30Toast");
  if (!el) return;
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 2800);
}

// ── 데이터 ───────────────────────────────────────────────────────────────────
async function getCourts() {
  if (COURTS) return COURTS;
  try {
    const res = await fetch("./courts.json", { cache: "no-store" });
    if (!res.ok) throw new Error("courts.json " + res.status);
    COURTS = await res.json();
  } catch (e) { COURTS = null; }
  return COURTS;
}
function findCourt(id) {
  return ((COURTS && COURTS.courts) || []).find((c) => c.id === id) || null;
}
async function waitCourtsReady(ms) {
  const t0 = Date.now();
  const limit = ms || 9000;
  while (Date.now() - t0 < limit) {
    const ct = window.__courtsTest;
    if (ct && ct.state) {
      try { if (ct.state().ready) return ct; } catch (e) { /* 계속 대기 */ }
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  return window.__courtsTest || null;
}

// ── 메인 탭 4개 ──────────────────────────────────────────────────────────────
function showMainTab(name) {
  if (MAIN_TABS.indexOf(name) < 0) name = "home";
  state.tab = name;
  MAIN_TABS.forEach((t) => {
    const v = document.getElementById(TAB_VIEW[t]);
    if (v) v.hidden = t !== name;
    const b = document.getElementById(TAB_BTN[t]);
    if (b) b.setAttribute("aria-selected", t === name ? "true" : "false");
  });
  if (name === "home") renderHome();
  if (name === "my") { renderMyRecords(); renderMyBookings(); renderMyFavs(); }
  if (name === "courts") {
    const ct = window.__courtsTest;
    if (ct && ct.renderMap) setTimeout(() => { try { ct.renderMap(); } catch (e) { /* ignore */ } }, 0);
  }
  try { window.scrollTo(0, 0); } catch (e) { /* ignore */ }
  // 3.14: 데스크톱 앱 셸은 탭 패널이 자체 스크롤 컨테이너 — 탭을 바꾸면 맨 위로.
  const cur = document.getElementById(TAB_VIEW[name]);
  if (cur) { try { cur.scrollTop = 0; } catch (e) { /* ignore */ } }
  setTimeout(() => { try { window.dispatchEvent(new Event("resize")); } catch (e) { /* ignore */ } }, 0);
}

// ── 분석 세그먼트 [스윙 | 경기] ─────────────────────────────────────────────
function showAnalyzeSeg(seg) {
  if (seg !== "swing" && seg !== "match") seg = "swing";
  state.anSeg = seg;
  const sm = document.getElementById("swingMain");
  const mv = document.getElementById("matchView");
  const ft = document.getElementById("appFooter");
  if (sm) sm.hidden = seg !== "swing";
  if (mv) mv.hidden = seg !== "match";
  if (ft) ft.hidden = seg !== "swing";
  const bs = document.getElementById("anTab-swing");
  const bm = document.getElementById("anTab-match");
  if (bs) { bs.setAttribute("aria-selected", seg === "swing" ? "true" : "false"); bs.classList.toggle("on", seg === "swing"); }
  if (bm) { bm.setAttribute("aria-selected", seg === "match" ? "true" : "false"); bm.classList.toggle("on", seg === "match"); }
  try { window.scrollTo(0, 0); } catch (e) { /* ignore */ }
  const av = document.getElementById("analyzeView"); if (av) { try { av.scrollTop = 0; } catch (e) { /* ignore */ } }
  setTimeout(() => { try { window.dispatchEvent(new Event("resize")); } catch (e) { /* ignore */ } }, 0);
}

function scrollToEl(id) {
  const el = document.getElementById(id);
  if (!el) return;
  try { el.scrollIntoView({ behavior: "smooth", block: "start" }); } catch (e) { /* ignore */ }
}

// ── v3.1 3D 서브 뷰어 (serve-3d-pro 오프라인 통합) ──────────────────────────
const S3D_URL = "./serve3d/index.html?inapp=1&v=3.15.2";   // 3.14: 앱 안에서는 국문 푸터가 크레딧 — iframe 영문 크레딧 숨김(inapp)

// 3.15: 마이 탭 약점 드릴 — 이미 열린 3D 뷰어에 계획(동작·시점·단계·배속)을 적용한다.
function applyPlanToServe3d(plan) {
  const f = document.getElementById("serve3dFrame");
  if (!f || !plan) return false;
  let w = null; try { w = f.contentWindow; } catch (e) { w = null; }
  if (!w || !w.__pro || !w.__pro.ready()) return false;
  const pr = w.__pro;
  try {
    const finish = () => {
      try {
        if (plan.preset && typeof pr.setPreset === "function") pr.setPreset(plan.preset);
        if (plan.stageKey && typeof pr.gotoStageKey === "function") pr.gotoStageKey(plan.stageKey);
        if (plan.speed && typeof pr.setSpeed === "function") pr.setSpeed(parseFloat(plan.speed));
        if (typeof pr.setSlowmo === "function") pr.setSlowmo(!!plan.slowmo);
        if (typeof pr.play === "function") pr.play(plan.play !== false);
      } catch (e) { /* ignore */ }
    };
    if (plan.stroke && pr.stroke && pr.stroke() !== plan.stroke) {
      Promise.resolve(pr.setStroke(plan.stroke)).then(finish).catch(() => {});
    } else finish();
    return true;
  } catch (e) { return false; }
}

function openServe3d(plan) {
  // 직접 핸들러(homeSampleBtn 등)는 이벤트 객체가 들어오고, 드릴 바로가기는 계획 객체가 들어온다.
  const p = (plan && typeof plan === "object" && plan.stroke) ? plan : null;
  const v = document.getElementById("serve3dView");
  const f = document.getElementById("serve3dFrame");
  if (!v) return;
  if (f && !state.serve3dLoaded) {
    f.src = p ? ("./serve3d/index.html" + (p.query || "?inapp=1&v=3.15.2&stroke=" + encodeURIComponent(p.stroke))) : S3D_URL;
    state.serve3dLoaded = true;
  } else if (f && p) {
    if (!applyPlanToServe3d(p)) {
      let tries = 0;
      const t = setInterval(() => { tries++; if (applyPlanToServe3d(p) || tries > 150) clearInterval(t); }, 100);
    }
  }
  v.hidden = false;
  document.body.classList.add("s3d-open");
}
function closeServe3d() {
  const v = document.getElementById("serve3dView");
  if (v) v.hidden = true;
  document.body.classList.remove("s3d-open");
}
function serve3dToMyVideo() {
  closeServe3d();
  showMainTab("analyze");
  showAnalyzeSeg("swing");
  setTimeout(() => scrollToEl("setupCard"), 60);
}

// ── 홈 ───────────────────────────────────────────────────────────────────────
function renderHome() {
  const recs = listRecords();
  const empty = document.getElementById("homeEmpty");
  const ret = document.getElementById("homeReturn");
  if (empty && ret) {
    if (recs.length) {
      empty.hidden = true; ret.hidden = false;
      const r = recs[0];
      const stroke = r.strokeLabel || r.stroke || "스윙";
      const topTxt = r.top ? fmtTop(r.top) : "기준 범위 안";
      const title = document.getElementById("homeRecentTitle");
      if (title) title.textContent = stroke + " · 원포인트: " + (r.top ? esc(r.top.label) : "기준 범위 안");
      const sub = document.getElementById("homeRecentSub");
      if (sub) sub.textContent = fmtDate(r.ts) + (r.score != null ? " · " + r.score + "점" : "") + " · " + topTxt;
    } else {
      empty.hidden = false; ret.hidden = true;
    }
  }
  renderHomeCourt();
  renderHomeCoach();
}

async function renderHomeCourt() {
  const card = document.getElementById("homeCourtCard");
  if (!card) return;
  const ct = await waitCourtsReady();
  const data = await getCourts();
  if (!ct || !data || !Array.isArray(data.courts)) {
    card.innerHTML = '<span class="hm-kicker">📅 이번 주 코트</span><b class="hm-title">코트 정보를 불러오지 못했어요</b><span class="hm-go">코트·예약 보기 ›</span>';
    homeCourtPick = null;
    return;
  }
  const now = new Date();
  const use = new Date(now.getFullYear(), now.getMonth() + 1, 5); // 다음 달 이용분 기준(오픈일이 가장 가까운 달)
  const useStr = ymd(use);
  let best = null;
  for (const c of data.courts) {
    if (c.kind !== "public") continue;
    let info = null;
    try { info = ct.bookingInfo(c.id, useStr); } catch (e) { info = null; }
    if (!info || info.status !== "upcoming" || !info.openDate) continue;
    const t = Date.parse(info.openDate);
    if (!(t > now.getTime())) continue;
    if (!best || t < best.t) best = { c, t, useStr };
  }
  if (best) {
    homeCourtPick = { kind: "open", id: best.c.id, useStr: best.useStr };
    const d = new Date(best.t);
    const dd = Math.max(0, Math.ceil((best.t - now.getTime()) / 86400000));
    const openLabel = (d.getMonth() + 1) + "/" + d.getDate() + " " + pad2(d.getHours()) + ":" + pad2(d.getMinutes());
    card.dataset.pick = "open";
    card.innerHTML = '<span class="hm-kicker">📅 이번 주 코트</span>' +
      '<b class="hm-title">' + esc(best.c.name) + '</b>' +
      '<span class="hm-line">' + esc(openLabel) + ' 오픈 예정 · ' + (dd > 0 ? "D-" + dd : "오늘") + '</span>' +
      '<span class="hm-go">코트 상세·오픈일 보기 ›</span>';
    return;
  }
  // 다가오는 오픈일이 없으면 날씨 좋은 코트 1곳
  // 3.14: 홈·코트 탭이 같은 날씨 상태를 공유한다 — 홈이 먼저 그려져도 '확인 중'으로 표시하고,
  //       조회가 끝나면(swingcheck:weather 이벤트) 이 카드를 다시 그린다. 실패/범위 밖일 때만 정직한 오프라인 폴백.
  let w = null;
  try { if (ct.ensureWeather) ct.ensureWeather(false); w = ct.state().weather; } catch (e) { w = null; }
  const warn = !!(w && w.warn);
  let pick = null;
  if (warn) pick = data.courts.find((c) => c.kind !== "shop" && c.type === "indoor");
  if (!pick) pick = data.courts.find((c) => c.kind !== "shop");
  if (!pick) return;
  homeCourtPick = { kind: "weather", id: pick.id, useStr: ymd(now) };
  let wline;
  if (w && w.status === "ok") wline = (warn ? "☔ 우천/강풍 · 실내 코트 추천" : "🌤 " + w.temp + "°C · 강수 " + w.precip + "% · 바람 " + w.wind + "km/h");
  else if (w && (w.status === "loading" || w.status === "idle")) wline = "🌤 날씨 확인 중…";
  else wline = "날씨 미확인 (오프라인)";
  card.dataset.pick = "weather";
  card.innerHTML = '<span class="hm-kicker">📅 이번 주 코트</span>' +
    '<b class="hm-title">' + esc(pick.name) + '</b>' +
    '<span class="hm-line">' + esc(wline) + '</span>' +
    '<span class="hm-go">코트에서 날씨·예약 보기 ›</span>';
}

async function renderHomeCoach() {
  const card = document.getElementById("homeCoachCard");
  if (!card) return;
  const ct = await waitCourtsReady();
  const list = (ct && ct.coachList) ? ct.coachList() : [];
  const w = list.find((p) => /더블유테니스|W테니스/i.test(p.academy || "")) ||
    list.find((p) => /서브/.test((p.lesson || "") + " " + (p.note || ""))) || list[0];
  if (!w) {
    homeCoachPick = null;
    card.innerHTML = '<span class="hm-kicker">🎾 레슨·코치</span><b class="hm-title">레슨·코치 보기</b><span class="hm-go">코트 › 레슨·코치 ›</span>';
    return;
  }
  homeCoachPick = w.id;
  const title = w.kind === "coach" ? w.name : w.academy;
  const area = REGION[w.region] || "";
  let line = w.lesson || w.role || "";
  if (/서브/.test((w.lesson || "") + " " + (w.note || ""))) line = "서브 전용 실내 레슨 · " + area + (w.area ? " " + w.area : "");
  card.innerHTML = '<span class="hm-kicker">🎾 레슨·코치</span>' +
    '<b class="hm-title">' + esc(title) + '</b>' +
    '<span class="hm-line">' + esc(line) + '</span>' +
    '<span class="hm-go">레슨·코치에서 보기 ›</span>';
}

function goHomeCourt() {
  if (!homeCourtPick) { showMainTab("courts"); return; }
  const ct = window.__courtsTest;
  showMainTab("courts");
  if (!ct) return;
  if (ct.switchCtTab) ct.switchCtTab("courts");
  if (ct.setBookingDate) ct.setBookingDate(homeCourtPick.useStr);
  setTimeout(() => { if (ct.openDetail) ct.openDetail(homeCourtPick.id); }, 30);
}
function goHomeCoach() {
  showMainTab("courts");
  const ct = window.__courtsTest;
  if (ct && ct.switchCtTab) ct.switchCtTab("coach");
  if (homeCoachPick) {
    setTimeout(() => {
      const el = document.querySelector('#coList .co-card[data-co="' + homeCoachPick + '"]');
      if (el) { try { el.scrollIntoView({ behavior: "smooth", block: "center" }); } catch (e) { /* ignore */ } }
    }, 80);
  }
}

// ── 마이: 분석 기록 ──────────────────────────────────────────────────────────
function renderMyRecords() {
  const el = document.getElementById("myRecords");
  if (!el) return;
  const recs = listRecords();
  const clr = document.getElementById("myRecordsClear");
  if (clr) clr.hidden = !recs.length;
  let h = "";
  if (!recs.length) {
    h += '<p class="empty">아직 저장된 분석 기록이 없어요. 표준 3D와 내 스윙을 샘플로 먼저 볼 수 있어요.</p>' +
      '<button type="button" class="primary my-sample-btn" id="mySampleBtn">샘플로 먼저 보기 ▶</button>';
  } else {
    h += recs.slice(0, 20).map((r) => {
      const top = r.top ? "원포인트: " + fmtTop(r.top) : "원포인트: 기준 범위 안";
      return '<div class="my-rec-item">' +
        '<div class="my-rec-main"><b>' + esc(r.strokeLabel || r.stroke || "스윙") + '</b> · ' + (r.hand === "L" ? "왼손" : "오른손") +
        '<span class="my-rec-score">' + esc(r.score != null ? r.score + "점" : "") + '</span></div>' +
        '<div class="my-rec-top">' + top + '</div>' +
        '<div class="my-rec-date">' + fmtDate(r.ts) + (r.adjusted ? " · 보정" : "") + '</div></div>';
    }).join("");
  }
  const mrecs = listMatchRecords();
  if (mrecs.length) {
    h += '<p class="my-sub-h">경기 분석 기록 ' + mrecs.length + '건</p>' +
      mrecs.slice(0, 5).map((m) => '<div class="my-rec-item match"><div class="my-rec-main"><b>경기 분석</b>' +
        '<span class="my-rec-date">' + fmtDate(m.ts) + (m.dur ? " · " + Math.round(m.dur) + "초 구간" : "") + '</span></div></div>').join("");
  }
  el.innerHTML = h;
  const sb = document.getElementById("mySampleBtn");
  if (sb) sb.addEventListener("click", openServe3d);
  // 3.15: 점수 추세 그래프 · 약점 드릴 처방
  renderMyTrend();
}

// ── 마이: 즐겨찾기 (#ctFavs 는 courts.js renderFavs() 가 그린다) ──────────────
function renderMyFavs() {
  const ct = window.__courtsTest;
  if (ct && ct.render) { try { ct.render(); } catch (e) { /* ignore */ } }
}

// ── 예약 확정 카드 (로컬 저장 + 카톡 공유) ───────────────────────────────────
function loadBookings() {
  try {
    const a = JSON.parse(localStorage.getItem(BOOKING_KEY) || "[]");
    return Array.isArray(a) ? a.filter((x) => x && typeof x === "object") : [];
  } catch (e) { return []; }
}
function storeBookings(list) {
  try { localStorage.setItem(BOOKING_KEY, JSON.stringify(list)); return true; } catch (e) { return false; }
}
function kakaoToUrl(c) {
  if (c.lat == null || c.lng == null) return "";
  return "https://map.kakao.com/link/to/" + encodeURIComponent(c.name) + "," + Number(c.lat).toFixed(6) + "," + Number(c.lng).toFixed(6);
}
function buildBookingShareText(b) {
  const lines = [];
  lines.push("[스윙 체크 예약] " + b.courtName);
  lines.push("날짜·시간: " + dateLabelKo(b.dateStr) + " " + b.slotLabel + " (" + b.slotRange + ")");
  if (b.address) lines.push("주소: " + b.address);
  if (b.price) lines.push("요금: " + b.price);
  if (b.memo) lines.push("메모: " + b.memo);
  if (b.reserveUrl) lines.push("예약 페이지: " + b.reserveUrl);
  if (b.mapUrl) lines.push("카카오맵 길찾기: " + b.mapUrl);
  lines.push("※ 예약·결제·환불은 예약처에서 진행합니다.");
  return lines.join("\n");
}

async function openSaveModal(courtId) {
  const data = await getCourts();
  const c = findCourt(courtId);
  if (!c) return;
  const ct = window.__courtsTest;
  let ds = "", hour = 9;
  if (ct && ct.state) {
    try { const st = ct.state(); ds = st.booking.dateStr; hour = Number(st.booking.time) || 9; } catch (e) { /* ignore */ }
  }
  if (!ds) ds = ymd(new Date());
  const slot = slotMeta(hour);
  pendingSave = {
    courtId: c.id, courtName: c.name, region: c.region || "", address: c.address || "",
    phone: c.phone || "", price: c.price || "", reserveUrl: c.reserve_url || "",
    lat: c.lat, lng: c.lng, dateStr: ds, timeHour: hour,
    slotLabel: slot.label, slotRange: slot.range, mapUrl: kakaoToUrl(c)
  };
  const body = document.getElementById("bkSaveBody");
  if (!body) return;
  body.innerHTML =
    '<h2 id="bkSaveTitle">예약했나요? 내 예약에 저장</h2>' +
    '<p class="bk-court">' + esc(c.name) + '</p>' +
    '<p class="bk-when">📅 ' + esc(dateLabelKo(ds) + " " + slot.label + " (" + slot.range + ")") + '</p>' +
    '<label class="bk-field"><span>메모 (선택)</span>' +
    '<input type="text" id="bkMemo" maxlength="80" placeholder="예: 코트 3번 · 같이 칠 사람" autocomplete="off"></label>' +
    '<p class="bk-note">예약·결제·환불은 예약처(사이트·업체)에서 진행합니다. 이 카드는 내 기기에만 저장돼요.</p>' +
    '<div class="bk-actions"><button type="button" class="primary" id="bkSaveBtn">예약 카드 저장</button>' +
    '<button type="button" class="ghost" id="bkSaveCancel">취소</button></div>';
  const bd = document.getElementById("bkSaveBackdrop");
  const md = document.getElementById("bkSaveModal");
  if (bd) bd.hidden = false;
  if (md) md.hidden = false;
  document.body.classList.add("bk-open");
  setTimeout(() => { const m = document.getElementById("bkMemo"); if (m) { try { m.focus({ preventScroll: true }); } catch (e) { /* ignore */ } } }, 30);
}
function closeSaveModal() {
  const bd = document.getElementById("bkSaveBackdrop");
  const md = document.getElementById("bkSaveModal");
  if (bd) bd.hidden = true;
  if (md) md.hidden = true;
  if (!isCardModalOpen()) document.body.classList.remove("bk-open");
  pendingSave = null;
}
function isCardModalOpen() {
  const m = document.getElementById("bkCardModal");
  return !!(m && !m.hidden);
}
function commitBooking() {
  if (!pendingSave) return null;
  const memoEl = document.getElementById("bkMemo");
  const memo = memoEl ? memoEl.value.trim() : "";
  const rec = Object.assign({}, pendingSave, {
    id: "bk-" + Date.now() + "-" + Math.floor(Math.random() * 1000),
    memo: memo, createdAt: new Date().toISOString()
  });
  const list = loadBookings();
  list.unshift(rec);
  storeBookings(list);
  pendingSave = null;
  closeSaveModal();
  renderMyBookings();
  showBookingCard(rec);
  return rec;
}

function bookingCardHTML(b) {
  return '<div class="bk-confirm-top"><span class="bk-badge">✅ 예약 확정 카드</span><span class="bk-saved">내 기기에 저장됨</span></div>' +
    '<h2 id="bkCardTitle" class="bk-card-title">' + esc(b.courtName) + '</h2>' +
    '<p class="bk-when">📅 ' + esc(dateLabelKo(b.dateStr) + " " + b.slotLabel + " (" + b.slotRange + ")") + '</p>' +
    '<dl class="bk-facts">' +
    (b.address ? '<dt>주소</dt><dd>' + esc(b.address) + '</dd>' : '') +
    (b.price ? '<dt>요금</dt><dd>' + esc(b.price) + '</dd>' : '') +
    (b.phone ? '<dt>전화</dt><dd>' + esc(b.phone) + '</dd>' : '') +
    (b.memo ? '<dt>메모</dt><dd>' + esc(b.memo) + '</dd>' : '') +
    '</dl>' +
    (b.mapUrl ? '<p class="bk-map"><a href="' + esc(b.mapUrl) + '" target="_blank" rel="noopener noreferrer">카카오맵에서 위치 보기 ›</a></p>' : '') +
    '<p class="bk-note">예약·결제·환불은 예약처에서 진행합니다. 이 카드는 내 기기에만 저장돼요.</p>' +
    '<div class="bk-actions">' +
    '<button type="button" class="primary" id="bkCardShare" data-book-share="' + esc(b.id) + '">카톡으로 공유</button>' +
    '<button type="button" class="ghost" id="bkCardClose">닫기</button>' +
    '</div>';
}
function showBookingCard(b) {
  const body = document.getElementById("bkCardBody");
  if (!body) return;
  body.innerHTML = bookingCardHTML(b);
  const bd = document.getElementById("bkCardBackdrop");
  const md = document.getElementById("bkCardModal");
  if (bd) bd.hidden = false;
  if (md) md.hidden = false;
  document.body.classList.add("bk-open");
}
function closeBookingCard() {
  const bd = document.getElementById("bkCardBackdrop");
  const md = document.getElementById("bkCardModal");
  if (bd) bd.hidden = true;
  if (md) md.hidden = true;
  document.body.classList.remove("bk-open");
}

async function shareBookingById(id) {
  const b = loadBookings().find((x) => x.id === id);
  if (!b) return;
  const text = buildBookingShareText(b);
  const ct = window.__courtsTest;
  let method = "none";
  if (ct && typeof ct.shareText === "function") {
    try { method = await ct.shareText(text, b.courtName); } catch (e) { method = "fail"; }
  } else {
    // 폴백: 네이티브 브리지 → 웹 공유 → 클립보드
    if (window.SwingShare && typeof window.SwingShare.shareToKakao === "function") {
      try { window.SwingShare.shareToKakao(text); method = "native"; } catch (e) { method = "fail"; }
    } else if (navigator.share) {
      try { await navigator.share({ title: b.courtName || "스윙 체크 예약", text: text }); method = "web"; } catch (e) { method = "cancel"; }
    }
  }
  if (method === "native") toast("카톡·공유 창을 열었어요");
  else if (method === "web") toast("공유했어요");
  else if (method === "copy") toast("공유 문구를 복사했어요 · 카톡에 붙여넣기 하세요");
  else if (method === "cancel") { /* 사용자가 닫음 */ }
  else toast("공유 문구를 만들었어요");
  window.__v30LastShare = { id: id, text: text, method: method, at: Date.now() };
  return method;
}

function deleteBooking(id) {
  const list = loadBookings();
  const next = list.filter((x) => x.id !== id);
  if (next.length === list.length) return false;
  storeBookings(next);
  renderMyBookings();
  toast("예약 카드를 삭제했어요");
  return true;
}

function renderMyBookings() {
  const el = document.getElementById("myBookings");
  if (!el) return;
  const list = loadBookings();
  if (!list.length) {
    el.innerHTML = '<p class="empty">아직 저장한 예약 카드가 없어요. 코트 상세에서 <b>예약했나요? 내 예약에 저장</b>을 누르면 여기에 남아요.</p>';
    return;
  }
  el.innerHTML = list.map((b) =>
    '<article class="bk-item" data-bk-id="' + esc(b.id) + '">' +
      '<div class="bk-item-head"><b class="bk-item-name">' + esc(b.courtName) + '</b>' +
      '<span class="bk-item-when">' + esc(dateLabelKo(b.dateStr) + " " + b.slotLabel) + '</span></div>' +
      (b.address ? '<p class="bk-item-line">' + esc(b.address) + '</p>' : '') +
      (b.memo ? '<p class="bk-item-memo">메모: ' + esc(b.memo) + '</p>' : '') +
      '<div class="bk-item-actions">' +
      '<button type="button" class="ghost small" data-book-share="' + esc(b.id) + '">카톡 공유</button>' +
      '<button type="button" class="ghost small danger" data-book-del="' + esc(b.id) + '">삭제</button></div>' +
    '</article>').join("");
}

// ── 마이: 저장 데이터 초기화 ─────────────────────────────────────────────────
function showResetConfirm() {
  const el = document.getElementById("myResetConfirm");
  if (el) el.hidden = false;
}
function hideResetConfirm() {
  const el = document.getElementById("myResetConfirm");
  if (el) el.hidden = true;
}
function resetAllData() {
  try { localStorage.clear(); } catch (e) { /* ignore */ }
  try { sessionStorage.clear(); } catch (e) { /* ignore */ }
  pendingSave = null;
  closeSaveModal();
  closeBookingCard();
  hideResetConfirm();
  const ct = window.__courtsTest;
  if (ct && ct.render) { try { ct.render(); } catch (e) { /* ignore */ } }
  renderMyRecords();
  renderMyBookings();
  renderMyFavs();
  renderHome();
  toast("저장 데이터를 모두 지웠어요");
}

// ── 이벤트 ───────────────────────────────────────────────────────────────────
function bind() {
  const on = (id, ev, fn) => { const el = document.getElementById(id); if (el) el.addEventListener(ev, fn); };
  on("bt-home", "click", () => showMainTab("home"));
  on("bt-analyze", "click", () => showMainTab("analyze"));
  on("bt-courts", "click", () => showMainTab("courts"));
  on("bt-my", "click", () => showMainTab("my"));

  on("anTab-swing", "click", () => showAnalyzeSeg("swing"));
  on("anTab-match", "click", () => showAnalyzeSeg("match"));

  // 3.2: 코트·예약 — 전환 안내 1줄 접기 토글
  on("ctBannerToggle", "click", () => {
    const body = document.getElementById("ctBannerBody");
    const btn = document.getElementById("ctBannerToggle");
    const wrap = document.getElementById("ctBanner");
    if (!body || !btn) return;
    const open = !!body.hidden;
    body.hidden = !open;
    btn.setAttribute("aria-expanded", open ? "true" : "false");
    if (wrap) wrap.classList.toggle("open", open);
  });
  // 3.3: 코트·예약 — 필터 접기/펼치기(한 줄 토글 칩)
  on("ctFilterToggle", "click", () => {
    const card = document.getElementById("ctFilterCard");
    const body = document.getElementById("ctFilterBody");
    const btn = document.getElementById("ctFilterToggle");
    if (!card || !body || !btn) return;
    const open = !!body.hidden;
    body.hidden = !open;
    btn.setAttribute("aria-expanded", open ? "true" : "false");
    card.classList.toggle("open", open);
    card.classList.toggle("collapsed", !open);
  });
  on("homeSampleBtn", "click", openServe3d);
  on("std3dOpenBtn", "click", openServe3d);
  on("serve3dBack", "click", closeServe3d);
  on("serve3dCta", "click", serve3dToMyVideo);

  on("homeUploadBtn", "click", () => { showMainTab("analyze"); showAnalyzeSeg("swing"); setTimeout(() => scrollToEl("setupCard"), 60); });
  on("homeNewBtn", "click", () => { showMainTab("analyze"); showAnalyzeSeg("swing"); setTimeout(() => scrollToEl("setupCard"), 60); });
  on("homeAgainBtn", "click", () => { showMainTab("analyze"); showAnalyzeSeg("swing"); setTimeout(() => scrollToEl("historyCard"), 60); });
  on("homeCourtCard", "click", goHomeCourt);
  on("homeCoachCard", "click", goHomeCoach);

  on("myRecordsClear", "click", () => { clearRecords(); renderMyRecords(); toast("분석 기록을 지웠어요"); });
  on("myResetBtn", "click", showResetConfirm);
  on("myResetCancel", "click", hideResetConfirm);
  on("myResetGo", "click", resetAllData);

  document.addEventListener("click", (e) => {
    const tgt = e.target;
    if (!tgt || !tgt.closest) return;
    // 3.15: 마이 탭 약점 드릴 — 3D 프리셋 바로가기 · 분석하러 가기 · 샘플 3D
    const d3 = tgt.closest("[data-drill-3d]");
    if (d3) {
      e.preventDefault();
      openServe3d({
        stroke: d3.getAttribute("data-stroke"), preset: d3.getAttribute("data-preset"), stageKey: d3.getAttribute("data-stage"),
        speed: d3.getAttribute("data-speed"), slowmo: d3.getAttribute("data-slowmo") === "1",
        query: d3.getAttribute("data-query") || ""
      });
      return;
    }
    if (tgt.closest("[data-trend-go]")) {
      e.preventDefault(); showMainTab("analyze"); showAnalyzeSeg("swing"); setTimeout(() => scrollToEl("setupCard"), 60); return;
    }
    if (tgt.closest("[data-trend-sample]")) { e.preventDefault(); openServe3d(); return; }
    // 예약했나요? 내 예약에 저장
    const saveBtn = tgt.closest("[data-book-save]");
    if (saveBtn) {
      e.preventDefault();
      openSaveModal(saveBtn.getAttribute("data-book-save"));
      return;
    }
    const shareBtn = tgt.closest("[data-book-share]");
    if (shareBtn) {
      e.preventDefault();
      shareBookingById(shareBtn.getAttribute("data-book-share"));
      return;
    }
    const delBtn = tgt.closest("[data-book-del]");
    if (delBtn) {
      e.preventDefault();
      deleteBooking(delBtn.getAttribute("data-book-del"));
      return;
    }
    if (tgt.id === "bkSaveBtn" || (tgt.closest && tgt.closest("#bkSaveBtn"))) { e.preventDefault(); commitBooking(); return; }
    if (tgt.id === "bkSaveCancel" || (tgt.closest && tgt.closest("#bkSaveCancel"))) { e.preventDefault(); closeSaveModal(); return; }
    if (tgt.id === "bkCardClose" || (tgt.closest && tgt.closest("#bkCardClose"))) { e.preventDefault(); closeBookingCard(); return; }
    if (tgt.id === "bkSaveBackdrop") { closeSaveModal(); return; }
    if (tgt.id === "bkCardBackdrop") { closeBookingCard(); return; }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" && e.key !== "Esc") return;
    if (isCardModalOpen()) { closeBookingCard(); return; }
    const sm = document.getElementById("bkSaveModal");
    if (sm && !sm.hidden) { closeSaveModal(); return; }
    const s3 = document.getElementById("serve3dView");
    if (s3 && !s3.hidden) { closeServe3d(); return; }
  });
}

// 마이 탭 즐겨찾기 카드에서 상세를 열 때: 코트 탭으로 이동한 뒤 상세 시트를 연다
window.__v30BeforeOpenDetail = function (id) {
  if (state.tab === "courts") return;
  const c = findCourt(id);
  showMainTab("courts");
  const ct = window.__courtsTest;
  if (ct && ct.switchCtTab) ct.switchCtTab(c && c.kind === "shop" ? "shops" : "courts");
};

function init() {
  bind();
  // 3.14: 날씨가 도착하면 홈 탭 '이번 주 코트' 카드를 같은 상태로 다시 그린다 (홈↔코트 탭 불일치 해소)
  window.addEventListener("swingcheck:weather", () => { if (state.tab === "home") { try { renderHomeCourt(); } catch (e) { /* ignore */ } } });
  // 3.14: 데스크톱 분석 탭 2단 레이아웃 — 결과 섹션 표시 여부에 따라 #swingMain 클래스(has-result) 동기화
  const rs = document.getElementById("resultSection"), sm = document.getElementById("swingMain");
  const syncResultLayout = () => { if (sm && rs) sm.classList.toggle("has-result", !rs.hidden); };
  if (rs && sm) {
    try { new MutationObserver(syncResultLayout).observe(rs, { attributes: true, attributeFilter: ["hidden"] }); } catch (e) { /* ignore */ }
    syncResultLayout();
  }
  showMainTab(state.tab);
  showAnalyzeSeg(state.anSeg);
}

try { init(); } catch (e) { /* 다른 모듈이 이미 오류를 표시한다 */ }

// 검증용 훅(화면에는 보이지 않음)
window.__v30 = {
  state: () => ({
    tab: state.tab, anSeg: state.anSeg,
    serve3dOpen: !document.getElementById("serve3dView").hidden,
    serve3dLoaded: state.serve3dLoaded,
    homeCourtPick: homeCourtPick, homeCoachPick: homeCoachPick
  }),
  showMainTab, showAnalyzeSeg, openServe3d, closeServe3d, applyPlanToServe3d,
  bookings: () => loadBookings(),
  bookingKey: BOOKING_KEY,
  buildBookingShareText,
  openSaveModal, commitBooking, showBookingCard, shareBookingById, deleteBooking,
  clearBookings: () => { storeBookings([]); renderMyBookings(); },
  renderHome, renderMyRecords, renderMyBookings, renderMyFavs, resetAllData,
  lastShare: () => window.__v30LastShare || null
};
