// 스윙 체크 2.1 — 코트·샵 분리 + 조인 + 쇼핑·구매 + 친구 공유
//  · 서브 탭 6개: 코트 찾기 | 용품·스트링 | 조인 | 쇼핑·구매 | 오픈일·규정 | 즐겨찾기
//  · 코트 찾기: 57개 코트 전용 (검색·지역/공공·민간/실내·루프탑·실외/당일 예약 가능, 지도 핀 57개만)
//  · 용품·스트링: 22개 샵 전용 (독립 검색·지역·가까운 순, 지도 핀 22개 주황 + 내 위치 파랑 glow)
//  · 조인: 로컬 프로토타입(localStorage) — 실제 매칭은 서버·로그인 연동 필요
//  · 쇼핑·구매: 검증된 쇼핑몰(네이버쇼핑·다나와·테니스메트로·스포닥·맥시몰) 검색 링크 바로가기
//  · 상세 시트·조인 모집글에 "친구에게 공유 (카톡 등)" — Android 네이티브(SwingShare) → navigator.share → 클립보드 복사 순 폴백
// 지도는 카카오맵 단독(JS SDK + services): 확인 코트 57곳·샵 22곳 핀 + 현재 화면 실시간 Places 검색 + 파란 내 위치 마커.
const APP_MODE = "apk"; // "apk" | "mini"  (미니앱 빌드가 "mini"로 바꿔 넣는다)
const IS_ANDROID_APP = /SwingCheckAndroid/.test(navigator.userAgent || "") || APP_MODE === "apk";
const $ = (s) => document.querySelector(s);
const REGIONS = [["all", "전체"], ["suwon", "수원"], ["hwaseong", "화성·동탄"], ["yongin", "용인"]];
const REGION_NAME = { suwon: "수원", hwaseong: "화성·동탄", yongin: "용인" };
// 2.1: '용품·스트링' 칩은 전용 탭으로 이동 — 코트 탭의 구분 필터엔 공공/민간만
const KINDS_COURTS = [["all", "전체"], ["public", "공공"], ["private", "민간"]];
const TYPES = [["all", "전체"], ["indoor", "실내·루프탑"], ["outdoor", "실외"]];
const FAV_PREFIX = "tennis-courts:fav:";
const JOIN_KEY = "tennis-courts:join:posts:v1";
const CT_TABS = ["courts", "coach", "shops"]; // 3.0: 코트 | 레슨 | 샵 (조인·쇼핑 제거, 규정→코트 상세, 즐겨찾기→마이)
function isFindTab(tab) { return tab === "courts" || tab === "coach" || tab === "shops"; }

// 2026-12-23: 전국 지역 바로가기 — 지도를 옮기고 현재 카테고리(코트·레슨·샵)로 이 지역을 실시간 검색한다.
//  좌표는 각 시·도청/시청 공개 기준점(수원은 기존 BASES와 같은 기준).
const REGION_JUMPS = [
  { key: "me", label: "내 위치", gps: true },
  { key: "all", label: "전국", lat: 36.35, lng: 127.85, level: 13 },
  { key: "seoul", label: "서울", lat: 37.5665, lng: 126.9780, level: 8 },
  { key: "gyeonggi", label: "경기", lat: 37.2636, lng: 127.0286, level: 9 },
  { key: "incheon", label: "인천", lat: 37.4563, lng: 126.7052, level: 8 },
  { key: "busan", label: "부산", lat: 35.1796, lng: 129.0756, level: 8 },
  { key: "daegu", label: "대구", lat: 35.8714, lng: 128.6014, level: 8 },
  { key: "daejeon", label: "대전", lat: 36.3504, lng: 127.3845, level: 8 },
  { key: "gwangju", label: "광주", lat: 35.1595, lng: 126.8526, level: 8 },
  { key: "jeju", label: "제주", lat: 33.4996, lng: 126.5312, level: 8 }
];
// 2026-12-23: 지역 검색 기준 통일 — 고른 지역 밖의 확인 DB(수원·용인·화성)는 목록에서 태운다.
//  · 시·도 칩: 중심 반경 20km (서울 중심에서 가장 가까운 확인 코트가 26.7km → 서울·인천·광주 등은 0곳)
//  · 경기 칩: 수원·화성·용인 확인 DB 전체(모두 경기도)
const REGION_SCOPE_KM = 20;
const GPS_FALLBACK_KM = 3;   // 지도 bounds를 못 읽을 때만 쓰는 내 위치 주변 반경

// 위치 권한이 없거나 거부돼도 바로 시험할 수 있는 기본 중심점(공공기관·역 기준)
const BASES = {
  suwon: { label: "수원", note: "수원시청 기준", lat: 37.2636, lng: 127.0286 },
  dongtan: { label: "화성·동탄", note: "동탄역 기준", lat: 37.2003, lng: 127.0957 },
  yongin: { label: "용인", note: "용인시청 기준", lat: 37.2411, lng: 127.1776 }
};

// 2.9: 오프라인 내장 주요 거점 좌표(동네·역 검색 → 기준 좌표로 거리순 재정렬)
const PLACE_HUBS = [
  { key: "yeongtong", name: "영통역", aliases: ["영통", "영통역", "영통구"], lat: 37.251521, lng: 127.071340 },
  { key: "gwanggyo", name: "광교중앙역", aliases: ["광교", "광교역", "광교중앙", "광교중앙역"], lat: 37.288412, lng: 127.051658 },
  { key: "suwon-stn", name: "수원역", aliases: ["수원역", "매산동"], lat: 37.266440, lng: 126.999408 },
  { key: "suwon-city", name: "수원시청", aliases: ["수원시청", "인계동"], lat: 37.263449, lng: 127.028643 },
  { key: "dongtan", name: "동탄역", aliases: ["동탄", "동탄역", "동탄구"], lat: 37.199327, lng: 127.097018 },
  { key: "byeongjeom", name: "병점역", aliases: ["병점", "병점역", "병점동"], lat: 37.206316, lng: 127.039335 },
  { key: "suji", name: "수지구청", aliases: ["수지", "수지구청", "수지구청역", "풍덕천"], lat: 37.322380, lng: 127.094447 },
  { key: "giheung", name: "기흥역", aliases: ["기흥", "기흥역", "구갈"], lat: 37.275657, lng: 127.115944 },
  { key: "yongin-city", name: "용인시청", aliases: ["용인시청", "처인", "김량장"], lat: 37.240609, lng: 127.177294 }
];

const BOOKING_TIMES = [
  { hour: 9, label: "오전(09:00)", range: "09:00~11:00" },
  { hour: 14, label: "오후(14:00)", range: "14:00~16:00" },
  { hour: 19, label: "야간(19:00)", range: "19:00~21:00" }
];
const WX_TTL_MS = 30 * 60 * 1000;
const WX_CACHE_PREFIX = "tennis-courts:wx:v1:";
const OPEN_MEMO_KEY = "tennis-courts:open-memo:v1";
const booking = { mode: "today", custom: "", dateStr: "", time: 9 };
let wx = { key: "", status: "idle", data: null, fetchedAt: 0, error: "", fromCache: false };
let wxReqSeq = 0;

function pad2(n) { return String(n).padStart(2, "0"); }
function ymdLocal(d) { return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()); }
function parseYmdLocal(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ""));
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return (d.getFullYear() === Number(m[1]) && d.getMonth() === Number(m[2]) - 1 && d.getDate() === Number(m[3])) ? d : null;
}
function addDaysLocal(d, n) { return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n); }
function weekdayKo(d) { return ["일", "월", "화", "수", "목", "금", "토"][d.getDay()]; }
function resolveBookingDate(now, mode, custom) {
  const base = now || new Date();
  const today = new Date(base.getFullYear(), base.getMonth(), base.getDate());
  if (mode === "tomorrow") return ymdLocal(addDaysLocal(today, 1));
  if (mode === "sat") { const diff = (6 - today.getDay() + 7) % 7; return ymdLocal(addDaysLocal(today, diff)); }
  if (mode === "sun") { const diff = (6 - today.getDay() + 7) % 7; return ymdLocal(addDaysLocal(today, diff + 1)); }
  if (mode === "custom") { const c = parseYmdLocal(custom); if (c) return ymdLocal(c); }
  return ymdLocal(today);
}
function syncBookingDate(now) {
  booking.dateStr = resolveBookingDate(now || new Date(), booking.mode, booking.custom);
  return booking.dateStr;
}
booking.dateStr = syncBookingDate();
function findPlaceHub(q) {
  const n = String(q || "").replace(/\s+/g, "").toLowerCase();
  if (!n) return null;
  for (const h of PLACE_HUBS) {
    if (h.key === n || h.name.replace(/\s+/g, "").toLowerCase() === n) return h;
    if ((h.aliases || []).some((a) => a.replace(/\s+/g, "").toLowerCase() === n)) return h;
  }
  return null;
}
function selectedSlotMeta(hour) { return BOOKING_TIMES.find((t) => t.hour === Number(hour)) || BOOKING_TIMES[0]; }
function dateLabelKo(dateStr) { const d = parseYmdLocal(dateStr); return d ? (d.getMonth() + 1) + "월 " + d.getDate() + "일(" + weekdayKo(d) + ")" : dateStr; }

// ── 2.9: 실시간 날씨(Open-Meteo, 키 없음) + 캐시 + 정직한 오프라인 폴백 ────────
function weatherAnchor() {
  if (state.geo) return { lat: state.geo.lat, lng: state.geo.lng, label: state.geoLabel || "선택 위치" };
  return { lat: BASES.suwon.lat, lng: BASES.suwon.lng, label: "수원 기준(기본)" };
}
function wxKeyFor(a) { return Number(a.lat).toFixed(3) + "," + Number(a.lng).toFixed(3); }
function readWxCache(key) {
  try {
    const raw = localStorage.getItem(WX_CACHE_PREFIX + key);
    if (!raw) return null;
    const c = JSON.parse(raw);
    if (!c || !c.data || !c.fetchedAt) return null;
    if (Date.now() - Number(c.fetchedAt) > WX_TTL_MS) return null;
    return c;
  } catch (e) { return null; }
}
function writeWxCache(key, data, fetchedAt) {
  try { localStorage.setItem(WX_CACHE_PREFIX + key, JSON.stringify({ fetchedAt: fetchedAt, data: data })); } catch (e) { /* 저장 불가 */ }
}
function wxIcon(code, hour) {
  if (code === 0) return Number(hour) >= 19 ? "🌙" : "☀️";
  if (code === 1 || code === 2) return Number(hour) >= 19 ? "🌙" : "🌤️";
  if (code === 3) return "☁️";
  if (code === 45 || code === 48) return "🌫️";
  if (code >= 51 && code <= 57) return "🌦️";
  if (code >= 61 && code <= 67) return "🌧️";
  if (code >= 71 && code <= 77) return "🌨️";
  if (code >= 80 && code <= 82) return "🌧️";
  if (code >= 85 && code <= 86) return "🌨️";
  if (code >= 95) return "⛈️";
  return "🌤️";
}
function wxFallback(status, reason) {
  return { status: status, text: "날씨 미확인 (오프라인)", reason: reason || "", warn: false };
}
function wxSlot() {
  const dateStr = booking.dateStr || syncBookingDate();
  const hour = Number(booking.time) || 9;
  if (wx.status === "loading" || wx.status === "idle") return { status: "loading", text: "날씨 확인 중…", warn: false, hour: hour, dateStr: dateStr };
  if (wx.status === "error") return wxFallback("error", "실시간 조회 실패");
  if (wx.status !== "ok" || !wx.data || !wx.data.hourly) return wxFallback("nodata", "");
  const h = wx.data.hourly;
  const times = Array.isArray(h.time) ? h.time : [];
  const stamp = dateStr + "T" + pad2(hour) + ":00";
  const idx = times.indexOf(stamp);
  if (idx < 0) return wxFallback("out", "14일 예보 범위 밖");
  const temp = h.temperature_2m ? h.temperature_2m[idx] : null;
  const precip = h.precipitation_probability ? h.precipitation_probability[idx] : null;
  const wind = h.windspeed_10m ? h.windspeed_10m[idx] : null;
  const code = h.weathercode ? h.weathercode[idx] : null;
  if ([temp, precip, wind, code].some((v) => v == null || !isFinite(Number(v)))) return wxFallback("missing", "예보 값 없음");
  const p = Number(precip), w = Number(wind);
  return {
    status: "ok", temp: Number(temp), precip: p, wind: w, code: Number(code), icon: wxIcon(Number(code), hour),
    warn: p >= 50 || w >= 20, hour: hour, dateStr: dateStr, fromCache: wx.fromCache, fetchedAt: wx.fetchedAt
  };
}
function isBadWeather() { return !!wxSlot().warn; }
function ensureWeather(force) {
  if (!DATA) return;
  const a = weatherAnchor();
  const key = wxKeyFor(a);
  if (wx.key !== key) { wx = { key: key, status: "idle", data: null, fetchedAt: 0, error: "", fromCache: false }; }
  if (!force && (wx.status === "loading" || wx.status === "ok" || wx.status === "error")) return;
  if (!force) {
    const c = readWxCache(key);
    if (c) { wx.status = "ok"; wx.data = c.data; wx.fetchedAt = Number(c.fetchedAt); wx.fromCache = true; wx.error = ""; notifyWeather(); return; }
  }
  wx.status = "loading"; wx.data = null; wx.error = ""; wx.fromCache = false;
  const seq = ++wxReqSeq;
  const myKey = key;
  const url = "https://api.open-meteo.com/v1/forecast?latitude=" + encodeURIComponent(a.lat) + "&longitude=" + encodeURIComponent(a.lng) + "&hourly=temperature_2m,precipitation_probability,windspeed_10m,weathercode&timezone=Asia%2FSeoul&forecast_days=14";
  fetch(url, { cache: "no-store" }).then((r) => {
    if (!r.ok) throw new Error("HTTP " + r.status);
    return r.json();
  }).then((j) => {
    if (wx.key !== myKey || seq !== wxReqSeq) return;
    if (!j || !j.hourly || !Array.isArray(j.hourly.time)) throw new Error("날씨 응답 형식 오류");
    wx.status = "ok"; wx.data = j; wx.fetchedAt = Date.now(); wx.fromCache = false; wx.error = "";
    writeWxCache(myKey, j, wx.fetchedAt);
    if (state.tab === "courts") renderCourtsPanel(); else renderBookingBar();
    notifyWeather();
  }).catch((err) => {
    if (wx.key !== myKey || seq !== wxReqSeq) return;
    wx.status = "error"; wx.data = null; wx.fetchedAt = 0; wx.fromCache = false; wx.error = String((err && err.message) || err);
    if (state.tab === "courts") renderCourtsPanel(); else renderBookingBar();
    notifyWeather();
  });
}
// 3.14: 날씨 상태가 바뀔 때마다(로딩→ok/error·캐시 적중) 홈 탭 카드도 같은 최신 상태로 다시 그린다 —
//       홈이 먼저 그려진 뒤 '날씨 미확인(오프라인)'으로 굳던 불일치 해소.
function notifyWeather() {
  try { window.dispatchEvent(new CustomEvent("swingcheck:weather", { detail: wxSlot() })); } catch (e) { /* ignore */ }
}

// ── 2.9: 예약 오픈일 계산 · 공공/민간 액션 · 오픈 알림 메모 ────────────────
function monthBackDate(year, monthIndex, day, hour, minute) {
  let y = year, m = monthIndex - 1;
  if (m < 0) { m = 11; y--; }
  return new Date(y, m, day, hour, minute || 0, 0, 0);
}
function fmtOpenLabel(d) { return (d.getMonth() + 1) + "월 " + d.getDate() + "일 " + pad2(d.getHours()) + ":" + pad2(d.getMinutes()); }
function loginNoteFor(c, dateStr) {
  if (c.kind === "private") return "업체별 예약·결제·취소 규정 확인 (앱·네이버·전화 등)";
  if (c.region === "suwon") {
    const d = parseYmdLocal(dateStr);
    const gongunu = d && d.getFullYear() === 2027;
    return "로그인 필요 · 자동입력 방지문자(CAPTCHA) 있음" + (gongunu ? " · 공유누리 계정 별도(경기공유서비스 연동 불가)" : "");
  }
  if (c.region === "hwaseong") return "로그인 필요 · 비로그인 시 잔여현황 조회 불가 · CAPTCHA 확인 안 됨";
  if (c.region === "yongin") return "본인인증(휴대폰 PASS) 필요 · 잔여현황 로그인 필요 여부 미확인";
  return "예약 페이지에서 로그인·본인인증이 필요할 수 있음";
}
function shortLoginFor(c, dateStr) {
  if (c.kind === "private") return "";
  if (c.region === "suwon") { const d = parseYmdLocal(dateStr); return "로그인·CAPTCHA 필요" + (d && d.getFullYear() === 2027 ? " · 공유누리" : ""); }
  if (c.region === "hwaseong") return "로그인 필요 · 잔여현황은 로그인 후 확인";
  if (c.region === "yongin") return "본인인증(PASS) 필요";
  return "로그인 필요 가능";
}
function bookingInfoFor(c, dateStr, now) {
  const ds = dateStr || booking.dateStr || syncBookingDate();
  const n = now || new Date();
  const usage = parseYmdLocal(ds) || parseYmdLocal(resolveBookingDate(n, booking.mode, booking.custom));
  if (isShop(c)) return { status: "shop", kind: "shop", reserveLabel: "스토어 페이지 열기", loginNote: "", shortLogin: "", detailLines: [] };
  if (c.kind === "private") {
    return {
      status: "open", kind: "private", openDate: null, openLabel: "", badgeText: "",
      reserveLabel: "바로 예약 열기", loginNote: loginNoteFor(c, ds), shortLogin: "",
      detailLines: ["민간 시설 · 업체별 상시/지정 예약 (업체별 상이)"],
      channelName: "업체 예약 페이지"
    };
  }
  if (c.booking_state === "unavailable") {
    return {
      status: "unavailable", kind: "public", openDate: null, openLabel: "", badgeText: "",
      reserveLabel: "", loginNote: loginNoteFor(c, ds), shortLogin: shortLoginFor(c, ds),
      detailLines: ["현재 예약 불가로 표기된 시설입니다."], channelName: ""
    };
  }
  const uy = usage.getFullYear(), um = usage.getMonth();
  let openDate = null, status = "open", detailLines = [], channelName = "", note = "";
  if (c.region === "hwaseong") {
    const inDate = monthBackDate(uy, um, 27, 10, 0);
    const outDate = monthBackDate(uy, um, 1, 10, 0);
    openDate = inDate;
    status = n < inDate ? "upcoming" : "open";
    detailLines = [
      "관내: " + fmtOpenLabel(inDate) + (n < inDate ? " 오픈 예정" : " 오픈됨"),
      "관외: " + fmtOpenLabel(outDate) + (n < outDate ? " 오픈 예정" : " 오픈됨")
    ];
    channelName = "화성특례시 통합예약 (yeyak.hscity.go.kr)";
    note = "화성특례시: 관내 전월 27일 10:00 / 관외 전월 1일 10:00";
  } else if (c.region === "yongin") {
    const d15 = monthBackDate(uy, um, 15, 9, 0), d17 = monthBackDate(uy, um, 17, 9, 0), d18 = monthBackDate(uy, um, 18, 9, 0);
    openDate = d15;
    status = n < d15 ? "upcoming" : "open";
    detailLines = [
      "구민: " + fmtOpenLabel(d15) + (n < d15 ? " 오픈 예정" : " 오픈됨"),
      "시민: " + fmtOpenLabel(d17) + (n < d17 ? " 오픈 예정" : " 오픈됨"),
      "일반: " + fmtOpenLabel(d18) + (n < d18 ? " 오픈 예정" : " 오픈됨")
    ];
    channelName = "용인특례시 공공체육시설 통합예약 (publicsports.yongin.go.kr)";
    note = "용인특례시: 구민 15일 / 시민 17일 / 일반 18일 09:00";
  } else if (c.region === "suwon") {
    if (uy === 2027 && um === 0) {
      const d = new Date(2026, 11, 18, 10, 0, 0, 0);
      openDate = d; status = n < d ? "upcoming" : "open";
      detailLines = ["2027-01 이용분: 수원시 테니스장 예약일정 2026-12-18 10:00 안내 · 공유누리 캘린더 2027-01-01부터 예약가능 표시"];
      channelName = "공유누리 (eshare.go.kr)";
      note = "수원시: 2027-01 이용분부터 공유누리 전환 · 계정 연동 불가";
    } else if (uy === 2026 && um === 11) {
      const d = new Date(2026, 10, 20, 14, 0, 0, 0);
      openDate = d; status = n < d ? "upcoming" : "open";
      detailLines = ["2026-12 이용분: 경기공유서비스 예약기간 11-20 14:00 ~ 12-31 00:00 (12-28 예약·결제 중단)"];
      channelName = "경기공유서비스 (share.gg.go.kr) → 공유누리";
      note = "수원시: 12월 이용분까지 경기공유서비스 · 2027-01 이용분부터 공유누리 전환";
    } else {
      status = "unknown"; openDate = null;
      detailLines = ["공유누리(eshare.go.kr) 전환 안내 — 이 달의 오픈일은 공지에서 확인이 필요합니다(계산하지 않음)."];
      channelName = "공유누리 (eshare.go.kr)";
      note = "수원시: 2027-01 이용분부터 공유누리 전환 · 오픈일 미확인";
    }
  } else {
    detailLines = ["예약처 공지에서 오픈일을 확인해 주세요."];
  }
  const openLabel = openDate ? fmtOpenLabel(openDate) : "";
  const badgeText = status === "upcoming" ? "🔔 오픈 예정: " + openLabel : "";
  // 2026-12-23: share.gg.go.kr 딥링크는 사이트가 포털 홈으로 보내므로 시설 바로가기라고 표기하지 않는다.
  const ggPortal = isGgShareUrl(c.reserve_url);
  if (ggPortal) detailLines = detailLines.concat(["경기공유서비스 통합 포털로 연결돼요 · 포털에서 ‘테니스’로 검색해 시설을 찾아 주세요."]);
  return {
    status: status, kind: "public", openDate: openDate, openLabel: openLabel, badgeText: badgeText,
    reserveLabel: ggPortal ? "경기공유서비스 포털 열기" : "예약 페이지 열기", loginNote: loginNoteFor(c, ds), shortLogin: shortLoginFor(c, ds),
    detailLines: detailLines, note: note, channelName: channelName, portalOnly: ggPortal
  };
}
// 2026-12-23: '예약 가능 우선' 정렬 티어 — 확인된 메타데이터만 사용한다(카카오 실시간 결과에 빈자리·예약 가능을 지어내지 않음).
//  · 1군: 실제 온라인 예약/예약 링크가 확인된 확인 DB 항목
//  · 2군: 확인 DB 중 전화·상담 등 확인 필요 + 카카오 실시간 결과(예약·빈자리 확인 필요)
//  · 3군: 예약 불가·임시 폐쇄로 표기된 확인 DB 항목
const PRIVATE_ONLINE_RE = /네이버예약|라켓타임|스매시|홈페이지 예약|자체 앱|자체 사이트/;
function shopBookingLink(c) {
  const u = String(c.reserve_url || "");
  if (!u) return false;
  if (/naver\.me|smartstore|booking|reserve|ticket/i.test(u)) return true;
  return /예약|접수|주문|스토어|쇼핑몰/.test([c.tag, c.note].join(" "));
}
function lessonBookingLink(p) {
  const u = String(p.link || "");
  if (!u) return false;
  return /racketime|tennispace\.co\.kr|dailytennis24|naver\.me|booking|reserve|smaxh|smartstore|ticket/i.test(u);
}
function bookingTier(c) {
  if (isShop(c)) return shopBookingLink(c) ? 1 : 2;
  if (isLesson(c)) return lessonBookingLink(c) ? 1 : 2;
  if (c.booking_state === "unavailable") return 3;
  const info = bookingInfoFor(c);
  if (info.status === "unavailable") return 3;
  if (c.kind === "private") return PRIVATE_ONLINE_RE.test(c.tag || "") ? 1 : 2;
  if (c.booking_state === "day_before") return info.status === "open" ? 1 : 2;
  return 2;
}
function bookBadgeHTML(c) {
  const t = bookingTier(c);
  if (t === 1) {
    if (isLesson(c)) return '<span class="ct-badge book t1">예약 링크</span>';
    if (isShop(c)) return '<span class="ct-badge book t1">예약·주문 링크</span>';
    return c.kind === "private" ? '<span class="ct-badge book t1">온라인 예약·대관</span>' : '<span class="ct-badge book t1">온라인 예약</span>';
  }
  if (t === 2 && !isShop(c) && !isLesson(c)) {
    if (c.kind === "private") return '<span class="ct-badge book t2">전화·예약 확인</span>';
    const info = bookingInfoFor(c);
    if (info.status === "upcoming" || info.status === "unknown") return "";   // 기존 오픈 예정·오픈일 미확인 배지 유지
    return '<span class="ct-badge book t2">예약·빈자리 확인</span>';
  }
  return "";
}
function memoKeyFor(c) { return c.id + "|" + booking.dateStr + "|" + booking.time; }
function loadOpenMemos() { try { const o = JSON.parse(localStorage.getItem(OPEN_MEMO_KEY) || "{}"); return (o && typeof o === "object" && !Array.isArray(o)) ? o : {}; } catch (e) { return {}; } }
function hasOpenMemo(c) { return !!loadOpenMemos()[memoKeyFor(c)]; }
function saveOpenMemo(c, info, text) {
  const m = loadOpenMemos();
  m[memoKeyFor(c)] = { courtId: c.id, courtName: c.name, date: booking.dateStr, time: booking.time, openLabel: info.openLabel || "", text: text, savedAt: new Date().toISOString() };
  try { localStorage.setItem(OPEN_MEMO_KEY, JSON.stringify(m)); } catch (e) { /* 저장 불가 */ }
  return m;
}
function buildOpenMemoText(c, info) {
  const d = parseYmdLocal(booking.dateStr);
  const slot = selectedSlotMeta(booking.time);
  const lines = [];
  lines.push("[스윙 체크] " + c.name + " 오픈 알림");
  lines.push("이용일: " + (d ? d.getFullYear() + "년 " + dateLabelKo(booking.dateStr) : booking.dateStr) + " " + slot.label + " (" + slot.range + ")");
  lines.push("오픈 예정: " + (info.openLabel || info.badgeText));
  if (info.channelName) lines.push("예약처: " + info.channelName);
  if (info.loginNote) lines.push("로그인: " + info.loginNote);
  if (c.reserve_url) lines.push(isGgShareUrl(c.reserve_url) ? "예약처 포털: https://share.gg.go.kr/ (포털에서 ‘테니스’ 검색)" : "예약 페이지: " + c.reserve_url);
  lines.push("※ 날씨·잔여현황은 예약 페이지에서 확인해 주세요.");
  return lines.join("\n");
}

let DATA = null;
const state = {
  tab: "courts", view: undefined, ready: false,
  courts: { region: "all", kind: "all", type: "all", sameDay: false, indoorOnly: false, q: "" },
  shops: { region: "all", q: "", sortNear: false },
  coach: { region: "all", q: "" },
  shopping: { q: "" },
  join: { region: "all", level: "all", type: "all" },
  geo: null, geoKind: null, geoAcc: null, presetKey: null, geoLabel: "",
  sortNear: false, selected: null, liveSelected: null,
  regionJump: null,   // 전국 지역 바로가기로 고른 지역 {key,label,lat,lng,level} — 탭을 바꿔도 그 지역에서 검색한다
  sortBook: true,     // 2026-12-23: 예약 가능 우선 정렬(온라인 예약 → 확인 필요 → 예약불가, 묶음 안 가까운 순)
  lastItems: [], mapPending: false
};

// ── 지도 좌표계(등장방형 근사, 수원·동탄·용인 권역) ─────────────────────────
const GEO = {
  lat0: 37.228, lng0: 127.07,
  ky: 110.574,                                  // km / 위도 1도
  kx: 111.320 * Math.cos(37.228 * Math.PI / 180) // km / 경도 1도
};
function proj(lat, lng) { return { x: (lng - GEO.lng0) * GEO.kx, y: -(lat - GEO.lat0) * GEO.ky }; }
function unproj(x, y) { return { lat: GEO.lat0 - y / GEO.ky, lng: GEO.lng0 + x / GEO.kx }; }

let PINS = {};      // court id -> { x, y } (km, 중복 좌표는 살짝 흩음)

function esc(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function isFav(id) { return localStorage.getItem(FAV_PREFIX + id) === "1"; }
function setFav(id, on) { try { localStorage.setItem(FAV_PREFIX + id, on ? "1" : "0"); } catch (e) { /* 저장 불가 */ } }
function typeLabel(t) { return t === "indoor" ? "실내" : (t === "rooftop" ? "루프탑" : (t === "shop" ? "매장" : "실외")); }
function isShop(c) { return c.kind === "shop"; }
function isLesson(c) { return c.kind === "lesson"; }
function kindLabel(c) { return c.kind === "lesson" ? "레슨·아카데미" : (c.kind === "public" ? "공공" : (c.kind === "shop" ? "용품·스트링" : "민간")); }
function kindBadge(c) {
  if (isLesson(c)) return '<span class="ct-badge purple">레슨·아카데미</span>';
  if (c.kind === "shop") return '<span class="ct-badge orange">용품·스트링</span>';
  return '<span class="ct-badge">' + kindLabel(c) + '</span>';
}
function stateBadge(c) {
  if (c.kind === "shop" || c.booking_state === "shop") return "";
  if (c.booking_state === "unavailable") return '<span class="ct-badge red">예약불가</span>';
  if (c.booking_state === "day_before") return '<span class="ct-badge amber">1일 전 마감</span>';
  return '<span class="ct-badge green">당일·상시 예약</span>';
}
function sameDayOk(c) { return c.booking_state === "private"; }
// 2026-12-23: 웹 빌드에서도 모든 외부 링크는 새 탭으로 — 보던 코트·검색·스크롤을 잃지 않게.
function extAttrs() { return ' target="_blank" rel="noopener noreferrer"'; }
// 2026-12-23: 경기공유서비스 시설 딥링크(/sports/view, /facilityListO/view)는 사이트가 시설 페이지를 유지하지 않고
//  포털 홈(https://share.gg.go.kr/)으로 보낸다(실브라우저 확인). 시설 딥링크인 척하지 않고 포털로 정직하게 안내한다.
function isGgShareUrl(u) { return /^https?:\/\/share\.gg\.go\.kr(\/|$)/i.test(String(u || "")); }
function reserveHref(c) { return isGgShareUrl(c && c.reserve_url) ? "https://share.gg.go.kr/" : ((c && c.reserve_url) || ""); }

// ── 필터 ─────────────────────────────────────────────────────────────────
function courtMatches(c) {
  if (isShop(c)) return false;
  const s = state.courts;
  if (s.region !== "all" && c.region !== s.region) return false;
  if (s.kind !== "all" && c.kind !== s.kind) return false;
  if (s.type === "indoor" && !(c.type === "indoor" || c.type === "rooftop")) return false;
  if (s.type === "outdoor" && c.type !== "outdoor") return false;
  if (s.sameDay && !sameDayOk(c)) return false;
  if (s.q) {
    // 2.9: 동네·역 이름이 내장 거점과 일치하면 글자 필터 대신 기준 좌표 거리순으로 재정렬한다.
    const hub = findPlaceHub(s.q);
    if (!hub) {
      const q = s.q.toLowerCase();
      const hay = [c.name, c.district, c.neighborhood, c.address, c.price, c.hours, c.note, c.tag]
        .concat((c.courts || []).map((x) => x.name)).join(" ").toLowerCase();
      if (!hay.includes(q)) return false;
    }
  }
  return true;
}
function shopMatches(c) {
  if (!isShop(c)) return false;
  const s = state.shops;
  if (s.region !== "all" && c.region !== s.region) return false;
  if (s.q) {
    const q = s.q.toLowerCase();
    const hay = [c.name, c.district, c.neighborhood, c.address, c.price, c.hours, c.note, c.tag]
      .concat((c.courts || []).map((x) => x.name)).join(" ").toLowerCase();
    if (!hay.includes(q)) return false;
  }
  return true;
}

function haversine(lat1, lng1, lat2, lng2) {
  const R = 6371, d2r = Math.PI / 180;
  const dLat = (lat2 - lat1) * d2r, dLng = (lng2 - lng1) * d2r;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * d2r) * Math.cos(lat2 * d2r) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}
function distText(km) { return km < 1 ? Math.round(km * 1000) + "m" : km.toFixed(1) + " km"; }
// 2026-12-23: 거리·정렬 기준점 — 내 위치(GPS) → 고른 지역 중심 → 없음.
function refCenter() {
  if (state.geo) return state.geo;
  const r = state.regionJump;
  if (r && r.key !== "all") return { lat: r.lat, lng: r.lng };
  return null;
}
function refLabel() {
  if (state.geo) return state.geoLabel || "";
  const r = state.regionJump;
  return r && r.key !== "all" ? r.label + " 기준" : "";
}
function distSortOn() {
  if (!refCenter()) return false;
  if (state.sortNear) return true;
  return !!(state.regionJump && state.regionJump.key !== "all");
}
// 내 위치(GPS) 모드에서는 지금 보이는 지도 bounds 안의 확인 DB만 보여 준다.
function geoBounds() {
  if (state.geoKind !== "gps" || kk.status !== "ready" || !kk.map || typeof kk.map.getBounds !== "function") return null;
  try {
    const b = kk.map.getBounds();
    const sw = b.getSouthWest(), ne = b.getNorthEast();
    return { swLat: sw.getLat(), swLng: sw.getLng(), neLat: ne.getLat(), neLng: ne.getLng() };
  } catch (e) { return null; }
}
function boundsSig() {
  const b = geoBounds();
  return b ? [b.swLat.toFixed(4), b.swLng.toFixed(4), b.neLat.toFixed(4), b.neLng.toFixed(4)].join(",") : "";
}
// 고른 지역 밖의 확인 DB 항목을 거른다(광주 칩 → 광주광역시 기준, 수원/용인/화성 확인분은 안 나온다).
function verifiedInRegion(c) {
  const r = state.regionJump;
  if (r) {
    if (r.key === "all") return true;
    if (r.key === "gyeonggi") return c.region === "suwon" || c.region === "hwaseong" || c.region === "yongin";
    if (c.lat == null || c.lng == null) return false;
    if (r.key === "q") {
      const lab = String(r.label || "");
      // '경기도 광주시'를 '경기 전체'로 오인하지 않는다.
      if (/광주시/.test(lab)) return haversine(r.lat, r.lng, c.lat, c.lng) <= 15;
      const hit = ["수원", "용인", "화성", "동탄"].find((k) => lab.indexOf(k) >= 0);
      if (hit) {
        const hay = [c.name, c.address, c.district, c.neighborhood, c.area, REGION_NAME[c.region] || ""].join(" ");
        return hay.indexOf(hit) >= 0;
      }
      if (/경기/.test(lab)) return c.region === "suwon" || c.region === "hwaseong" || c.region === "yongin";
      return haversine(r.lat, r.lng, c.lat, c.lng) <= 15;
    }
    return haversine(r.lat, r.lng, c.lat, c.lng) <= REGION_SCOPE_KM;
  }
  if (state.geoKind === "gps") {
    if (c.lat == null || c.lng == null) return false;
    const b = geoBounds();
    if (b) return c.lat >= b.swLat && c.lat <= b.neLat && c.lng >= b.swLng && c.lng <= b.neLng;
    return haversine(state.geo.lat, state.geo.lng, c.lat, c.lng) <= GPS_FALLBACK_KM;
  }
  return true;
}
function courtDist(c) {
  const rc = refCenter();
  if (!rc || c.lat == null || c.lng == null) return null;
  return haversine(rc.lat, rc.lng, c.lat, c.lng);
}
function byNear(a, b) {
  const da = courtDist(a), db = courtDist(b);
  return (da == null ? 1e9 : da) - (db == null ? 1e9 : db);
}
function activeItems() {
  if (!DATA) return [];
  if (state.tab === "shops") {
    let items = DATA.courts.filter(shopMatches).filter(verifiedInRegion);
    if ((state.shops.sortNear || (state.regionJump && state.regionJump.key !== "all")) && refCenter()) items = items.slice().sort(byNear);
    return items;
  }
  let items = DATA.courts.filter(courtMatches).filter(verifiedInRegion);
  const bad = isBadWeather();
  if (state.courts.indoorOnly && bad) items = items.filter((c) => c.type === "indoor");
  if (bad) {
    // 2.9: 우천·강풍이면 실내 코트를 먼저, 같은 그룹 안에서는 기준 위치 가까운 순/기존 순서 유지
    const order = new Map();
    items.forEach((c, i) => order.set(c.id, i));
    items = items.slice().sort((a, b) => {
      const ia = a.type === "indoor" ? 0 : 1, ib = b.type === "indoor" ? 0 : 1;
      if (ia !== ib) return ia - ib;
      if (distSortOn()) { const d = byNear(a, b); if (d) return d; }
      return order.get(a.id) - order.get(b.id);
    });
  } else if (distSortOn()) {
    items = items.slice().sort(byNear);
  }
  return items;
}

// ── 지도 지오메트리 — 겹치는 확인 코트 핀을 살짝 흩어 놓기 위한 근사 좌표 ──────
function buildGeo() {
  const cs = DATA.courts.filter((c) => c.lat != null && c.lng != null);
  const pts = cs.map((c) => ({ c, p: proj(c.lat, c.lng) }));
  const groups = [];
  pts.forEach((pt) => {
    let g = null;
    for (const q of groups) { if (q.some((x) => Math.hypot(x.p.x - pt.p.x, x.p.y - pt.p.y) < 0.12)) { g = q; break; } }
    if (!g) { g = []; groups.push(g); }
    g.push(pt);
  });
  PINS = {};
  groups.forEach((g) => {
    if (g.length === 1) { PINS[g[0].c.id] = { x: g[0].p.x, y: g[0].p.y }; return; }
    g.forEach((q, i) => {
      const ang = -Math.PI / 2 + i * 2 * Math.PI / g.length;
      const r = 0.16;
      PINS[q.c.id] = { x: q.p.x + Math.cos(ang) * r, y: q.p.y + Math.sin(ang) * r };
    });
  });
}
function courtLL(c) {
  const p = PINS[c.id];
  if (p) return unproj(p.x, p.y);
  return c.lat != null && c.lng != null ? { lat: c.lat, lng: c.lng } : null;
}
function pinchClass(c) {
  if (c.booking_state === "unavailable") return "off";
  if (c.kind === "lesson") return "lesson";
  if (c.kind === "shop") return "shop";
  if (c.kind === "private") return "private";
  return "public";
}
function nearestCourtKm(g) {
  let best = Infinity;
  const pool = state.tab === "coach" ? lessonItems() : (state.tab === "shops" ? DATA.courts.filter(isShop) : DATA.courts.filter((c) => !isShop(c)));
  pool.forEach((c) => {
    if (c.lat == null || c.lng == null) return;
    const d = haversine(g.lat, g.lng, c.lat, c.lng);
    if (d < best) best = d;
  });
  if (!isFinite(best)) {
    DATA.courts.forEach((c) => {
      if (c.lat == null || c.lng == null) return;
      const d = haversine(g.lat, g.lng, c.lat, c.lng);
      if (d < best) best = d;
    });
  }
  return best;
}

// ── 카카오맵 단독 지도 (JS SDK + services 라이브러리) ─────────────────────────
// · 지도는 카카오맵 하나뿐이다. SVG 약도·OSM 지도·지도 종류 토글은 2026-12-22 제거.
// · SDK가 정말 안 읽힐 때(오프라인·차단)만 지도 위 최소 오류 안내(#ctKakaoErr)를 띄운다.
// · 확인된 코트 57곳·샵 22곳은 연두 테두리 핀(verified), 전국 실시간 결과는
//   kakao.maps.services.Places() 검색(useMapBounds·DISTANCE)으로 받아 정규화 이름 또는
//   80m 이내 중복을 뺀 뒤 다른 모양 핀(틸=코트, 주황=샵)으로 그린다.
const KAKAO_JS_KEY = "c69d361f5f5e76519c75f9a795a235e0";
const KAKAO_SDK_SRC = "https://dapi.kakao.com/v2/maps/sdk.js?appkey=" + KAKAO_JS_KEY + "&autoload=false&libraries=services";
const LIVE_DEDUPE_METERS = 80;
const LIVE_MAX = 30;
const LIVE_PAGE_SIZE = 15;
const LIVE_COOLDOWN_MS = 2200;
// 2026-12-23: 레슨(코치·아카데미) 카테고리 추가 — 전국 카카오 실시간 검색
const LIVE_KEYWORDS = { courts: ["테니스장"], coach: ["테니스 레슨", "테니스 아카데미"], shops: ["테니스용품", "테니스 스트링"] };
const LIVE_TAB_LABEL = { courts: "주변 테니스장", coach: "주변 테니스 레슨·아카데미", shops: "주변 테니스 용품·스트링 샵" };
const LIVE_BADGE = { courts: "카카오 실시간", coach: "카카오 실시간 · 레슨", shops: "카카오 실시간 · 샵" };
const MY_LOC_TOAST = "위치 권한을 허용하면 내 주변 코트를 보여 드려요";

const kk = {
  status: "idle",            // idle | loading | ready | failed
  error: "",
  map: null,
  overlays: new Map(),       // 확인 코트·샵 id -> { overlay, btn }
  liveOverlays: new Map(),   // 카카오 실시간 장소 id -> { overlay, btn }
  info: null,                // 선택 항목 안내 CustomOverlay
  me: null,                  // 내 위치(파란 glow 점) CustomOverlay
  meEl: null,
  meCircle: null,            // GPS 정확도 원(kakao.maps.Circle)
  places: null,              // kakao.maps.services.Places
  itemsSig: "",
  liveSig: "",
  focusedSig: "",
  pendingFocus: false,
  liveByTab: { courts: [], coach: [], shops: [] },
  liveStatus: { courts: "", coach: "", shops: "" },
  lastSearch: { sig: "", tab: "", at: 0 },
  searchTimer: 0,
  searching: false,
  searchSeq: 0,
  searchPending: null,
  idleBound: false,
  listSig: "",               // 합쳐진 목록(확인 + 카카오 실시간) 렌더 서명
  boundsSig: "",             // 내 위치 GPS 모드에서 마지막으로 반영한 지도 bounds
  pendingRegionQuery: ""     // 지도 준비 전에 입력한 지역 검색어
};

function kakaoPos(c) {
  if (!window.kakao || !kakao.maps) return null;
  const ll = courtLL(c);
  return ll ? new kakao.maps.LatLng(ll.lat, ll.lng) : null;
}
function kkPinClass(c, sel) {
  return "ct-pin kk-pin verified " + pinchClass(c) + (c.id === sel ? " sel" : "");
}
function safeHttpUrl(u) {
  const s = String(u || "").trim();
  return /^https?:\/\//i.test(s) ? s : "";
}
function telHref(phone) { return String(phone || "").replace(/[^0-9+]/g, ""); }
function kakaoToUrl(name, lat, lng) {
  return "https://map.kakao.com/link/to/" + encodeURIComponent(name) + "," + Number(lat).toFixed(6) + "," + Number(lng).toFixed(6);
}

function kkShowError(show) {
  const el = $("#ctKakaoErr");
  if (el) el.hidden = !show;
  const box = $("#ctKakao");
  if (box) box.hidden = !!show;
  if (!show) {
    const rs = $("#ctKakaoReason");
    if (rs) { rs.textContent = ""; rs.hidden = true; }
  }
}

function ensureKakao() {
  if (kk.status !== "idle") return;     // loading/ready는 유지, failed는 '다시 시도'로만 재시도
  const v = $("#courtsView");
  if (!v || v.hidden) return;            // 코트·예약 탭을 실제로 열었을 때만 SDK를 읽는다
  if (!isFindTab(state.tab)) return;
  activateKakao();
}

function loadKakaoMaps() {
  return new Promise((resolve, reject) => {
    const has = () => window.kakao && window.kakao.maps && typeof window.kakao.maps.load === "function";
    if (has()) { resolve(); return; }
    let settled = false;
    const done = (fn, arg) => { if (settled) return; settled = true; clearTimeout(timer); fn(arg); };
    const timer = setTimeout(() => done(reject, new Error("카카오맵 SDK 시간 초과")), 8000);
    document.querySelectorAll("script[data-kakao-sdk]").forEach((n) => { try { n.parentNode.removeChild(n); } catch (e) { /* ignore */ } });
    const sc = document.createElement("script");
    sc.src = KAKAO_SDK_SRC;
    sc.async = true;
    sc.setAttribute("data-kakao-sdk", "1");
    sc.onload = () => {
      if (!has()) { done(reject, new Error("카카오맵 SDK 객체 없음")); return; }
      try { window.kakao.maps.load(() => done(resolve)); } catch (e) { done(reject, e); }
    };
    sc.onerror = () => done(reject, new Error("카카오맵 SDK 로드 실패 (오프라인·차단)"));
    document.head.appendChild(sc);
  });
}

function initKakaoMap() {
  const box = $("#ctKakao");
  if (!box) throw new Error("카카오맵 컨테이너 없음");
  box.hidden = false;
  box.innerHTML = "";
  kk.map = new kakao.maps.Map(box, {
    center: new kakao.maps.LatLng(GEO.lat0, GEO.lng0),
    level: 8
  });
  // 내 위치: 흰 링 + 파란 점 + 두 겹 펄스 헤일로 — zIndex 최상위(확인 핀 3·6, 실시간 4·8, 안내 20보다 위)
  const meEl = document.createElement("div");
  meEl.className = "ct-kk-me gps";
  meEl.id = "ctKakaoMe";
  meEl.innerHTML = '<span class="ct-kk-me-halo" aria-hidden="true"></span>' +
    '<span class="ct-kk-me-halo h2" aria-hidden="true"></span>' +
    '<span class="ct-kk-me-dot" aria-hidden="true"></span>' +
    '<span class="ct-kk-me-tag">내 위치</span>';
  kk.meEl = meEl;
  kk.me = new kakao.maps.CustomOverlay({
    position: new kakao.maps.LatLng(GEO.lat0, GEO.lng0),
    content: meEl, xAnchor: 0.5, yAnchor: 0.5, zIndex: 30
  });
  // 실시간 장소 검색 (libraries=services)
  kk.places = (window.kakao.maps.services && typeof kakao.maps.services.Places === "function")
    ? new kakao.maps.services.Places(kk.map) : null;
  // 지도 이동·줌이 멈추면(idle) 현재 화면을 디바운스 자동 검색
  if (!kk.idleBound && kakao.maps.event && typeof kakao.maps.event.addListener === "function") {
    kk.idleBound = true;
    kakao.maps.event.addListener(kk.map, "idle", onKakaoIdle);
  }
  kk.status = "ready";
  kk.error = "";
  kk.itemsSig = "";
  kk.liveSig = "";
  kk.focusedSig = "";
  kk.lastSearch = { sig: "", tab: "", at: 0 };
  kkShowError(false);
  renderKakao(state.lastItems || []);
  scheduleAreaSearch({ debounce: 700 });
  if (kk.pendingRegionQuery) {
    const q = kk.pendingRegionQuery;
    kk.pendingRegionQuery = "";
    setTimeout(() => { try { locateAndSearch(q); } catch (e) { /* ignore */ } }, 0);
  }
}

function activateKakao() {
  if (kk.status === "loading" || kk.status === "ready") return;
  kk.status = "loading";
  kk.error = "";
  kkShowError(false);
  renderMapCount();
  loadKakaoMaps().then(() => {
    try { initKakaoMap(); } catch (e) { kakaoFail(e); }
  }).catch((e) => kakaoFail(e));
}

function kakaoFail(err) {
  kk.status = "failed";
  kk.error = String((err && err.message) || err || "");
  kk.map = null;
  kk.places = null;
  kk.overlays.forEach((o) => { try { o.overlay.setMap(null); } catch (e) { /* ignore */ } });
  kk.overlays.clear();
  kk.liveOverlays.forEach((o) => { try { o.overlay.setMap(null); } catch (e) { /* ignore */ } });
  kk.liveOverlays.clear();
  if (kk.info) { try { kk.info.setMap(null); } catch (e) { /* ignore */ } kk.info = null; }
  if (kk.meCircle) { try { kk.meCircle.setMap(null); } catch (e) { /* ignore */ } kk.meCircle = null; }
  if (kk.me) { try { kk.me.setMap(null); } catch (e) { /* ignore */ } }
  kk.itemsSig = "";
  kk.liveSig = "";
  kk.searchSeq++;
  kk.searching = false;
  clearTimeout(kk.searchTimer);
  setAreaSearchBusy(false);
  kkShowError(true);
  // SDK는 정상 로드됐는데 초기화·호출에서 예외가 난 경우까지 "인터넷 연결"로 뭉뚱그리지 않는다 —
  // #ctKakaoErr 안 작은 줄에 실제 예외 메시지(오류 코드)를 그대로 보여 준다.
  const reasonEl = $("#ctKakaoReason");
  if (reasonEl) {
    reasonEl.textContent = kk.error ? ("오류: " + kk.error) : "";
    reasonEl.hidden = !kk.error;
  }
  renderLiveList();
  renderMapCount();
}

function kakaoRetry() {
  if (kk.status === "loading" || kk.status === "ready") return;
  kk.status = "idle";
  kk.error = "";
  kkShowError(false);
  activateKakao();
}

function kakaoHideInfo() {
  if (kk.info) kk.info.setMap(null);
}

function kakaoFitAll(items) {
  if (!kk.map || !window.kakao || !kakao.maps.LatLngBounds) return;
  const b = new kakao.maps.LatLngBounds();
  let n = 0;
  (items && items.length ? items : (DATA ? DATA.courts : [])).forEach((c) => {
    const ll = courtLL(c);
    if (!ll) return;
    b.extend(new kakao.maps.LatLng(ll.lat, ll.lng)); n++;
  });
  // 실측 Kakao Maps JS SDK v2(4.6.4)의 Map에는 fitBounds 가 없고 setBounds(LatLngBounds) 다.
  // (fitBounds 는 TypeError: kk.map.fitBounds is not a function → initKakaoMap 전체가 kakaoFail 로 떨어졌음)
  if (n) kk.map.setBounds(b);
}

function kakaoFocusGeo(opts) {
  if (!kk.map || !state.geo) return;
  const o = opts || {};
  const near = nearestCourtKm(state.geo);
  let level;
  if (state.geoKind === "gps") level = near < 3 ? 6 : 7;   // 2026-12-23: 주변 결과가 보이도록 가까우면 6(약 1.5km 반경)
  else level = near < 1.5 ? 4 : (near < 6 ? 6 : 8);
  const pos = new kakao.maps.LatLng(state.geo.lat, state.geo.lng);
  if (o.smooth) {
    // 실측 SDK(4.6.4): panTo(애니메이션) 직후 setLevel(animate:true)을 부르면 setLevel 내부 lc()가
    // 진행 중인 pan 애니메이션을 덮어써 중심이 옛 자리에 남고 지도 상태가 어그러져
    // 내 위치 마커·안내가 DOM에서 빠진다(실측: center 미이동, pd=false).
    // 레벨을 먼저 즉시 바꾸고 panTo 애니메이션만 따로 돌린다(실측 정상).
    kk.map.setLevel(level, { animate: false });
    if (typeof kk.map.panTo === "function") kk.map.panTo(pos); else kk.map.setCenter(pos);
  } else {
    kk.map.setCenter(pos);
    kk.map.setLevel(level, { animate: false });
  }
}

function kakaoRenderMe() {
  if (!kk.map || !kk.me) return;
  if (!state.geo) {
    kk.me.setMap(null);
    if (kk.meCircle) kk.meCircle.setMap(null);
    return;
  }
  const gps = state.geoKind === "gps";
  const pos = new kakao.maps.LatLng(state.geo.lat, state.geo.lng);
  kk.me.setPosition(pos);
  if (kk.meEl) {
    kk.meEl.className = "ct-kk-me " + (gps ? "gps" : "ref");
    const tag = kk.meEl.querySelector(".ct-kk-me-tag");
    if (tag) tag.textContent = gps ? "내 위치" : (state.geoLabel || "기준 위치");
  }
  kk.me.setMap(kk.map);
  // GPS 정확도 원(부드러운 반투명 파랑)
  if (gps && typeof kakao.maps.Circle === "function") {
    const r = Math.max(30, Math.min(400, Number(state.geoAcc) || 60));
    if (!kk.meCircle) {
      kk.meCircle = new kakao.maps.Circle({
        center: pos, radius: r, strokeWeight: 1, strokeColor: "#2563EB", strokeOpacity: 0.55,
        strokeStyle: "solid", fillColor: "#60A5FA", fillOpacity: 0.16
      });
      kk.meCircle.setMap(kk.map);
    } else {
      if (typeof kk.meCircle.setPosition === "function") kk.meCircle.setPosition(pos);
      if (typeof kk.meCircle.setRadius === "function") kk.meCircle.setRadius(r);
      kk.meCircle.setMap(kk.map);
    }
  } else if (kk.meCircle) {
    kk.meCircle.setMap(null);
  }
}

function ensurePinVisible(c) {
  if (kk.status === "ready" && kk.map) {
    const pos = kakaoPos(c);
    if (pos && typeof kk.map.panTo === "function") kk.map.panTo(pos);
  }
}

function kakaoShowInfo(c) {
  if (!kk.map || !window.kakao) return;
  const p = kakaoPos(c);
  if (!p) return;
  const n = navLinks(c);
  const d = courtDist(c);
  const el = document.createElement("div");
  el.className = "ct-kk-info";
  if (isLesson(c)) {
    // 확인된 레슨·아카데미 핀 — 대표 정보 + 본문 목록으로 이동
    const sub = [c.role || "레슨·아카데미", c.area || REGION_NAME[c.region] || "", d != null ? distText(d) : ""].filter(Boolean).join(" · ");
    el.innerHTML = "<b>" + esc(c.name) + "</b>" +
      '<span class="ct-kk-sub">' + esc(sub) + "</span>" +
      (c.phone ? '<span class="ct-kk-sub">☎ ' + esc(c.phone) + "</span>" : "") +
      '<div class="ct-kk-actions">' +
        (n ? '<a class="ct-kk-nav" href="' + esc(n.kakaoTo) + '" target="_blank" rel="noopener noreferrer">카카오맵 길찾기 ›</a>' : "") +
        '<button type="button" class="ct-kk-detail" data-co-scroll="' + esc(c.coachId || "") + '">목록에서 보기</button>' +
      "</div>";
  } else {
    const sub = [kindLabel(c), isShop(c) ? "" : typeLabel(c), REGION_NAME[c.region] || "", d != null ? distText(d) : ""].filter(Boolean).join(" · ");
    el.innerHTML = "<b>" + esc(c.name) + "</b>" +
      '<span class="ct-kk-sub">' + esc(sub) + "</span>" +
      '<div class="ct-kk-actions">' +
        (n ? '<a class="ct-kk-nav" href="' + esc(n.kakaoTo) + '" target="_blank" rel="noopener noreferrer">카카오맵 길찾기 ›</a>' : "") +
        '<button type="button" class="ct-kk-detail" data-open="' + esc(c.id) + '">상세' + (isShop(c) ? "·스토어" : "·예약") + "</button>" +
      "</div>";
  }
  if (!kk.info) {
    kk.info = new kakao.maps.CustomOverlay({ position: p, content: el, xAnchor: 0.5, yAnchor: 1, zIndex: 20 });
    kk.info.setMap(kk.map);
  } else {
    kk.info.setPosition(p);
    kk.info.setContent(el);
    kk.info.setMap(kk.map);
  }
}

// ── 카카오 실시간 검색 결과: 거리·안내 ──────────────────────────────────────
function liveDist(l) {
  const rc = refCenter();
  if (rc) return haversine(rc.lat, rc.lng, l.lat, l.lng);
  if (l.distance != null && l.distance !== "" && isFinite(Number(l.distance))) return Number(l.distance) / 1000;
  return null;
}

function kakaoShowLiveInfo(l) {
  if (!kk.map || !window.kakao) return;
  const pos = new kakao.maps.LatLng(l.lat, l.lng);
  const d = liveDist(l);
  const tel = telHref(l.phone);
  const to = kakaoToUrl(l.name, l.lat, l.lng);
  const pu = safeHttpUrl(l.place_url);
  const tab = l.tab || state.tab;
  const liveBadge = (LIVE_BADGE[tab] || LIVE_BADGE.courts) + " · 예약 정보 없음";
  const honest = tab === "coach" ? "레슨·수강료는 장소/전화 확인" : (tab === "shops" ? "공임·영업시간은 장소/전화 확인" : "예약·빈자리 확인은 장소 상세/전화로");
  const el = document.createElement("div");
  el.className = "ct-kk-info ct-kk-info-live";
  el.innerHTML =
    '<span class="ct-kk-live-badge">' + esc(liveBadge) + '</span>' +
    "<b>" + esc(l.name) + "</b>" +
    '<span class="ct-kk-sub">' + esc([l.category, l.address, d != null ? distText(d) : ""].filter(Boolean).join(" · ") || "주소 정보 없음") + "</span>" +
    '<span class="ct-kk-honest">' + esc(honest) + '</span>' +
    '<div class="ct-kk-actions">' +
      (l.phone ? '<a class="ct-kk-tel" href="tel:' + esc(tel) + '">전화</a>' : "") +
      '<a class="ct-kk-nav" href="' + esc(to) + '" target="_blank" rel="noopener noreferrer">카카오맵 길찾기</a>' +
      (pu ? '<a class="ct-kk-place" href="' + esc(pu) + '" target="_blank" rel="noopener noreferrer">장소 상세</a>' : "") +
    "</div>";
  if (!kk.info) {
    kk.info = new kakao.maps.CustomOverlay({ position: pos, content: el, xAnchor: 0.5, yAnchor: 1, zIndex: 20 });
    kk.info.setMap(kk.map);
  } else {
    kk.info.setPosition(pos);
    kk.info.setContent(el);
    kk.info.setMap(kk.map);
  }
}

function liveCardHTML(l) {
  const d = liveDist(l);
  const tel = telHref(l.phone);
  const to = kakaoToUrl(l.name, l.lat, l.lng);
  const pu = safeHttpUrl(l.place_url);
  const sel = state.liveSelected === l.id;
  const tab = l.tab || (isFindTab(state.tab) ? state.tab : "courts");
  const badge = LIVE_BADGE[tab] || LIVE_BADGE.courts;
  const honest = tab === "coach" ? "레슨·수강료는 장소/전화 확인" : (tab === "shops" ? "공임·영업시간은 장소/전화 확인" : "예약·빈자리 확인은 장소 상세/전화로");
  const tier2Badge = tab === "coach" ? "상담·문의 확인" : (tab === "shops" ? "방문·전화 확인" : "예약·빈자리 확인");
  return '<article class="ct-card ct-live-card ct-live-' + esc(tab) + (sel ? " kk-sel" : "") + '" data-live-id="' + esc(l.id) + '">' +
    '<div class="ct-card-head"><div><h3 class="ct-card-title"><button type="button" class="ct-title-btn" data-live-open="' + esc(l.id) + '">' + esc(l.name) + '</button></h3>' +
    '<p class="ct-card-sub">' + esc(l.category || "카카오 장소") + '</p></div></div>' +
    '<div class="ct-badges"><span class="ct-badge live">' + esc(badge) + '</span>' +
      (l.inRegion === false ? '<span class="ct-badge near">인근 지역</span>' : "") +
      '<span class="ct-badge book t2">' + esc(tier2Badge) + '</span>' +
      (d != null ? '<span class="ct-badge dist" data-dist="' + d.toFixed(3) + '">' + distText(d) + '</span>' : "") +
    '</div>' +
    '<div class="ct-kv"><span class="ct-k">주소</span>' + esc(l.address || "주소 정보 없음") + '</div>' +
    (l.phone ? '<div class="ct-kv"><span class="ct-k">전화</span><a href="tel:' + esc(tel) + '">' + esc(l.phone) + '</a></div>' : "") +
    '<p class="ct-note">' + esc(honest) + '</p>' +
    '<div class="ct-actions">' +
      '<a class="ct-btn fill" href="' + esc(to) + '" target="_blank" rel="noopener noreferrer">카카오맵 길찾기</a>' +
      (pu ? '<a class="ct-btn" href="' + esc(pu) + '" target="_blank" rel="noopener noreferrer">카카오 장소 상세</a>' : "") +
      (l.phone ? '<a class="ct-btn" href="tel:' + esc(tel) + '">전화</a>' : "") +
    '</div>' +
    '</article>';
}

// 2026-12-23: 확인 DB + 카카오 실시간 결과를 한 목록으로 합쳐 티어(예약 가능 우선) → 가까운 순으로 그린다.
//  · 광주처럼 확인 DB가 없는 지역에서는 카카오 실시간 결과만(전부 그 지역 것) 나온다.
//  · 카카오 실시간 결과는 예약 가능하다고 지어내지 않고 '예약·빈자리 확인' 티어2로만 둔다.
function tierLabel(tab, tier) {
  if (tier === 1) return tab === "shops" ? "온라인 예약·주문 링크" : (tab === "coach" ? "예약 링크 있음" : "온라인 예약 가능");
  if (tier === 3) return "예약 불가·휴장";
  return tab === "shops" ? "방문·전화 확인 (카카오 실시간 포함)" : (tab === "coach" ? "상담·문의 확인 (카카오 실시간 포함)" : "예약·빈자리 확인 필요 (카카오 실시간 포함)");
}
function cmpDist(a, b) { return (a.dist == null ? 1e9 : a.dist) - (b.dist == null ? 1e9 : b.dist); }
function currentListEntries(rsec) {
  const tab = state.tab;
  const verified = [];
  (state.lastItems || []).forEach((c, i) => verified.push({ t: "v", c: c, tier: bookingTier(c), dist: courtDist(c), order: i }));
  const live = [];
  (kk.liveByTab[tab] || []).forEach((l, i) => live.push({ t: "l", l: l, tier: 2, dist: liveDist(l), order: 1000 + i }));
  const distOn = distSortOn();
  const sortGroup = (arr) => {
    if (state.sortBook) arr.sort((a, b) => (a.tier - b.tier) || (distOn ? cmpDist(a, b) : 0) || (a.order - b.order));
    else if (distOn) arr.sort((a, b) => cmpDist(a, b) || (a.order - b.order));
    return arr;
  };
  if (!rsec) {
    const ents = sortGroup(verified.concat(live));
    return { ents: ents, distOn: distOn, exactAll: ents, near: [], verifiedN: verified.length, exactLiveN: 0, nearN: 0 };
  }
  // 2026-12-23 지역 검색: 지역 내(확인 DB + 정확 일치 실시간)와 인근 지역(다른 시·군·구)을 나눠 담는다.
  const exactLive = live.filter((e) => e.l.inRegion !== false);
  const near = live.filter((e) => e.l.inRegion === false);
  const exactAll = sortGroup(verified.concat(exactLive));
  near.sort((a, b) => cmpDist(a, b) || (a.order - b.order));
  return { ents: exactAll.concat(near), distOn: distOn, exactAll: exactAll, near: near,
    verifiedN: verified.length, exactLiveN: exactLive.length, nearN: near.length };
}
function emptyListText(tab) {
  if (tab === "shops") return "이 지역에서 테니스 용품·스트링 샵을 찾지 못했어요";
  if (tab === "coach") return "이 지역에서 테니스 레슨·아카데미를 찾지 못했어요";
  return "이 지역에서 테니스 코트를 찾지 못했어요";
}
function renderLiveList() {
  if (!isFindTab(state.tab)) return;
  const tab = state.tab;
  const listEl = tab === "courts" ? $("#ctList") : (tab === "shops" ? $("#ctShopList") : $("#coList"));
  if (!listEl) return;
  const rsec = regionSectionInfo();
  const res = currentListEntries(rsec);
  const ents = res.ents, distOn = res.distOn;
  const lbl = refLabel();
  const stNow = kk.liveStatus[tab] || "";
  const isPending = stNow === "주변 검색 중…" || (!!rsec && stNow === "" && !(kk.liveByTab[tab] || []).length);
  const sig = tab + "|" + state.sortBook + "|" +
    (rsec ? "R:" + rsec.label + ":" + res.verifiedN + ":" + res.exactLiveN + ":" + res.nearN + "|" : "") +
    ents.map((e) => (e.t === "v" ? e.c.id : e.l.id) + ":" + e.tier + (rsec && e.t === "l" ? (e.l.inRegion === false ? "n" : "e") : "")).join(",") +
    "|" + (distOn ? lbl : "") + "|" + (isPending ? 1 : 0) + "|" + (kk.status || "") + "|" + (rsec ? "" : stNow);
  if (kk.listSig !== sig) {
    let html = "";
    const sep = (cls, name, n) => '<div class="ct-tier-sep ' + cls + '"><span class="ct-tier-name">' + esc(name) + '</span>' + (n != null ? '<span class="ct-tier-n">' + n + '곳</span>' : "") + '</div>';
    const cardOf = (e) => (e.t === "v" ? (tab === "coach" ? coachCardHTML(e.c) : cardHTML(e.c)) : liveCardHTML(e.l));
    if (!ents.length) {
      html = '<div class="ct-empty"><p>' + esc(isPending ? "이 지역 카카오 장소를 찾는 중…" : emptyListText(tab)) + '</p>' +
        '<p class="ct-sub">' + esc(isPending ? "잠시만 기다려 주세요." : "지역 칩을 누르거나 위 지역 검색에 다른 동네 이름을 넣어 보세요.") + '</p></div>';
      if (rsec && !isPending) html = sep("ct-region-sep zero", rsec.label + " 내 검색 결과 0곳", null) + html;
    } else if (rsec) {
      // 1) 지역 내 — 맨 위. 지역명이 맞는 결과만(확인 DB + 정확 일치 실시간).
      if (res.exactAll.length > 0) {
        html += sep("ct-region-sep in-region", rsec.label + " 내 검색 결과", res.exactAll.length);
        let lastTier = -1;
        res.exactAll.forEach((e) => {
          // 확인 DB가 섞인 지역(수원 등)은 기존 예약 가능 우선 구분선을 그대로 두고,
          // 실시간 결과만 있는 지역은 지역 구분선 하나로 충분하다.
          if (state.sortBook && e.tier !== lastTier && (res.verifiedN > 0 || e.tier !== 2)) {
            lastTier = e.tier;
            const n = res.exactAll.filter((x) => x.tier === e.tier).length;
            html += sep("t" + e.tier, tierLabel(tab, e.tier), n);
          }
          html += cardOf(e);
        });
      } else if (!isPending) {
        // 정확 일치 0곳 — 인근 결과가 있으면 그렇게, 없으면 0곳이라고 정직하게 적는다.
        const msg = res.nearN > 0 ? (rsec.label + " 내 검색 결과 0곳 · 아래는 인근 지역 결과") : (rsec.label + " 내 검색 결과 0곳");
        html += sep("ct-region-sep zero", msg, null);
      }
      // 2) 인근 지역 — 맨 아래 별도 묶음(순창을 검색했는데 담양이 순창인 척 섞이지 않게).
      if (res.nearN > 0) {
        html += sep("ct-region-sep near-region", "인근 지역 결과 (" + rsec.label + " 외)", res.nearN);
        res.near.forEach((e) => { html += cardOf(e); });
      } else if (isPending && res.exactAll.length === 0) {
        html = '<div class="ct-empty"><p>이 지역 카카오 장소를 찾는 중…</p><p class="ct-sub">잠시만 기다려 주세요.</p></div>';
      }
    } else {
      let lastTier = -1;
      ents.forEach((e) => {
        if (state.sortBook && e.tier !== lastTier) {
          lastTier = e.tier;
          const n = ents.filter((x) => x.tier === e.tier).length;
          html += sep("t" + e.tier, tierLabel(tab, e.tier), n);
        }
        html += cardOf(e);
      });
    }
    listEl.innerHTML = html;
    kk.listSig = sig;
  }
  const vN = ents.filter((e) => e.t === "v").length;
  const lN = ents.filter((e) => e.t === "l").length;
  const t1 = ents.filter((e) => e.tier === 1).length;
  const t3 = ents.filter((e) => e.t === "v" && e.tier === 3).length;
  const t2 = ents.length - t1 - t3;
  const st = kk.liveStatus[tab] || "";
  const sortTxt = state.sortBook ? (" · 예약 가능 우선(온라인 " + t1 + " · 확인 " + t2 + " · 예약불가 " + t3 + ")") : "";
  const nearTxt = distOn && lbl ? " · 가까운 순(" + lbl + ")" : "";
  const liveTxt = lN ? ("카카오 실시간 " + lN + "곳") : (st && st !== "주변 검색 중…" ? st : "");
  const countEl = tab === "courts" ? $("#ctCount") : (tab === "shops" ? $("#ctShopCount") : $("#coCount"));
  if (countEl) {
    if (tab === "courts") {
      const total = DATA ? DATA.courts.filter((c) => !isShop(c)).length : 0;
      let txt = "표시 " + ents.length + "곳 / 전체 " + total + "곳";
      if (vN && lN) txt += " (확인 " + vN + " · 카카오 실시간 " + lN + ")";
      else if (!vN && lN) txt += " (카카오 실시간 " + lN + ")";
      else if (vN && !lN) txt += " (확인 " + vN + ")";
      countEl.textContent = txt + sortTxt + nearTxt + (isPending ? " · 주변 검색 중…" : "") + (isBadWeather() ? " · 우천/강풍 실내 우선" : "");
    } else if (tab === "shops") {
      const total = DATA ? DATA.courts.filter(isShop).length : 0;
      let txt = "표시 " + ents.length + "곳 / 전체 " + total + "곳";
      if (lN) txt += " (확인 " + vN + " · 카카오 실시간 " + lN + ")";
      countEl.textContent = txt + sortTxt + nearTxt + (isPending ? " · 주변 검색 중…" : "");
    } else {
      countEl.textContent = "코치·아카데미 " + vN + "곳 · 전체 " + COACH_LIST.length + "곳 · 공개 자료 기준" + (lN ? " · 카카오 실시간 " + lN + "곳" : (liveTxt ? " · " + liveTxt : "")) + sortTxt + nearTxt + (isPending ? " · 주변 검색 중…" : "");
    }
  }
  const promptRow = $("#ctPromptRow");
  if (promptRow) promptRow.hidden = !(tab === "courts" && vN > 0);
  // 지역 범위 줄 — 지금 무엇을 기준으로 보고 있는지 한 줄로 표시
  const scope = $("#ctRegionScope");
  if (scope) {
    let s = "";
    if (state.regionJump) {
      if (rsec) {
        s = "지역: " + state.regionJump.label + " · 확인 DB " + vN + "곳 · " + (isPending ? "카카오 실시간 검색 중…" : (rsec.label + " 내 " + res.exactLiveN + "곳 · 인근 지역 " + res.nearN + "곳"));
      } else {
        s = "지역: " + state.regionJump.label + " · 확인 DB " + vN + "곳 · " + (isPending ? "카카오 실시간 검색 중…" : (liveTxt || "카카오 실시간 0곳"));
      }
    } else if (state.geoKind === "gps") {
      s = "내 위치 주변 · 확인 DB " + vN + "곳 · " + (isPending ? "카카오 실시간 검색 중…" : (liveTxt || "카카오 실시간 0곳"));
    } else if (state.geoKind === "preset" || state.geoKind === "hub") {
      s = "기준 " + (state.geoLabel || "") + " · 확인 DB " + vN + "곳 · " + (liveTxt || "카카오 실시간 0곳");
    } else {
      s = "전국 확인 DB " + vN + "곳 · " + (liveTxt || "카카오 실시간 검색 전") + " · 지역 칩이나 지역 검색으로 좁혀 보세요";
    }
    scope.textContent = s;
  }
  renderMapCount();
}

function renderMapCount() {
  const mc = $("#ctMapCount");
  if (!mc) return;
  const items = state.lastItems || [];
  const verifiedN = items.length;
  const liveN = (kk.liveByTab[state.tab] || []).length;
  const nearOn = distSortOn();
  const parts = [];
  if (verifiedN > 0) parts.push("확인 " + verifiedN + "곳");
  if (state.regionJump) parts.push("지역: " + state.regionJump.label);
  else if (state.geoKind === "gps") parts.push("내 위치 주변");
  if (kk.status === "failed") {
    parts.push("카카오맵을 불러오지 못했어요 · 인터넷 연결 후 다시 시도");
  } else if (kk.status === "loading") {
    parts.push("카카오맵 준비 중…");
  } else {
    const st = kk.liveStatus[state.tab] || "";
    if (st === "주변 검색 중…") parts.push(st);
    else if (liveN > 0) {
      if (regionSectionInfo()) {
        const all = kk.liveByTab[state.tab] || [];
        const ex = all.filter((l) => l.inRegion !== false).length;
        parts.push("카카오 실시간 " + liveN + "곳(" + state.regionJump.label + " 내 " + ex + " · 인근 " + (liveN - ex) + ")");
      } else parts.push("카카오 실시간 " + liveN + "곳");
    }
    else if (st) parts.push(st);
    if (kk.status === "ready") parts.push("카카오맵");
    if (nearOn && refLabel()) parts.push("가까운 순(" + refLabel() + ")");
  }
  if (!parts.length) parts.push("확인 " + verifiedN + "곳");
  mc.textContent = parts.join(" · ");
}

function renderKakaoLive() {
  if (!kk.map || !window.kakao) return;
  if (!isFindTab(state.tab)) return;
  const tab = state.tab;
  const lives = kk.liveByTab[tab] || [];
  if (state.liveSelected && !lives.some((l) => l.id === state.liveSelected)) state.liveSelected = null;
  const sel = state.liveSelected;
  const sig = tab + "|" + lives.map((l) => l.id).join(",") + "|" + (sel || "");
  if (kk.liveSig !== sig) {
    const keep = new Set(lives.map((l) => l.id));
    kk.liveOverlays.forEach((o, id) => {
      if (!keep.has(id)) { o.overlay.setMap(null); kk.liveOverlays.delete(id); }
    });
    lives.forEach((l) => {
      let o = kk.liveOverlays.get(l.id);
      if (!o) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.dataset.kklive = l.id;
        btn.setAttribute("aria-label", l.name);
        btn.innerHTML = "<i></i>";
        btn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          kakaoSelectLive(l.id, { scroll: true });
        });
        const overlay = new kakao.maps.CustomOverlay({
          position: new kakao.maps.LatLng(l.lat, l.lng), content: btn,
          xAnchor: 0.5, yAnchor: 0.5, zIndex: l.id === sel ? 8 : 4
        });
        overlay.setMap(kk.map);
        o = { overlay: overlay, btn: btn };
        kk.liveOverlays.set(l.id, o);
      }
      o.btn.className = "ct-pin kk-pin live" + (tab === "shops" ? " live-shop" : (tab === "coach" ? " live-lesson" : "")) +
        (l.inRegion === false ? " near" : (l.inRegion === true && state.regionJump ? " exact" : "")) +
        (l.id === sel ? " sel" : "");
      o.btn.setAttribute("aria-pressed", l.id === sel ? "true" : "false");
    });
    kk.liveSig = sig;
  }
  renderLiveList();
  const liveSel = sel ? lives.find((l) => l.id === sel) : null;
  if (liveSel) {
    kakaoShowLiveInfo(liveSel);
  } else if (state.selected) {
    const c = (state.lastItems || []).find((x) => x.id === state.selected);
    if (c) kakaoShowInfo(c); else kakaoHideInfo();
  } else {
    kakaoHideInfo();
  }
}

function kakaoSelect(id, opts) {
  state.selected = id;
  state.liveSelected = null;
  renderKakao(state.lastItems || []);
  const o = opts || {};
  if (!o.scroll) return;
  const list = state.tab === "shops" ? $("#ctShopList") : $("#ctList");
  const card = list ? list.querySelector('.ct-card[data-id="' + id + '"]') : null;
  document.querySelectorAll("#courtsView .ct-card.kk-sel").forEach((x) => x.classList.remove("kk-sel"));
  if (card) {
    card.classList.add("kk-sel");
    try { card.scrollIntoView({ block: "nearest", behavior: "smooth" }); } catch (e) { card.scrollIntoView(); }
  }
}

function kakaoSelectLive(id, opts) {
  const l = (kk.liveByTab[state.tab] || []).find((x) => x.id === id);
  if (!l) return;
  state.liveSelected = id;
  state.selected = null;
  if (kk.status === "ready" && kk.map && typeof kk.map.panTo === "function") {
    kk.map.panTo(new kakao.maps.LatLng(l.lat, l.lng));
  }
  renderKakao(state.lastItems || []);
  const o = opts || {};
  if (!o.scroll) return;
  const card = document.querySelector('#courtsView .ct-live-card[data-live-id="' + id + '"]');
  document.querySelectorAll("#courtsView .ct-card.kk-sel").forEach((x) => x.classList.remove("kk-sel"));
  if (card) {
    card.classList.add("kk-sel");
    try { card.scrollIntoView({ block: "nearest", behavior: "smooth" }); } catch (e) { card.scrollIntoView(); }
  }
}

function renderKakao(items) {
  if (!kk.map || !window.kakao) return false;
  if (!isFindTab(state.tab)) return false;
  items = items || [];
  const sel = state.selected;
  const sig = state.tab + "|" + items.map((c) => c.id).join(",") + "|" + (sel || "");
  if (kk.itemsSig !== sig) {
    const keep = new Set(items.map((c) => c.id));
    kk.overlays.forEach((o, id) => { if (!keep.has(id)) { o.overlay.setMap(null); kk.overlays.delete(id); } });
    items.forEach((c) => {
      const p = kakaoPos(c);
      if (!p) return;
      let o = kk.overlays.get(c.id);
      if (!o) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.dataset.kkpin = c.id;
        btn.setAttribute("aria-label", c.name);
        btn.innerHTML = "<i></i>";
        btn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          kakaoSelect(c.id, { scroll: true });
        });
        const overlay = new kakao.maps.CustomOverlay({ position: p, content: btn, xAnchor: 0.5, yAnchor: 0.5, zIndex: c.id === sel ? 6 : 3 });
        overlay.setMap(kk.map);
        o = { overlay: overlay, btn: btn };
        kk.overlays.set(c.id, o);
      }
      o.btn.className = kkPinClass(c, sel);
      o.btn.setAttribute("aria-pressed", c.id === sel ? "true" : "false");
    });
    kk.itemsSig = sig;
  }

  // 첫 렌더 · 탭/필터 변경 · 기준 위치 변경 → 시야 맞춤
  // 2026-12-23: fitSig에서 항목 id를 빼서(지역·내 위치 모드) 목록 범위가 바뀌어도 지도가 기준점으로 되돌아가지 않게 한다.
  const fitSig = fitSigOf(items);
  if (kk.pendingFocus && state.geo) {
    kk.pendingFocus = false;
    kk.focusedSig = fitSig;
    // 내 위치(GPS)는 즉시 이동(setCenter) — panTo 애니메이션 중간 좌표로 실시간 검색이 나가는 것을 막는다.
    kakaoFocusGeo({ smooth: false });
    kk.boundsSig = boundsSig();
    if (state.geoKind === "gps") {
      scheduleAreaSearch({ force: true, debounce: 180 });
      setTimeout(() => { try { render(); } catch (e) { /* ignore */ } }, 0);   // 새 지도 bounds로 확인 DB 다시 거르기
    } else {
      scheduleAreaSearch({ force: true, debounce: 300 });
    }
  } else if (kk.focusedSig !== fitSig) {
    kk.focusedSig = fitSig;
    if (state.regionJump) {
      applyRegionJump(state.regionJump);
      scheduleAreaSearch({ force: true, debounce: 260 });
    } else if (state.geo) {
      kakaoFocusGeo({ smooth: false });
    } else {
      kakaoFitAll(items);
    }
  }
  kakaoRenderMe();
  renderKakaoLive();
  renderMapCount();
  return true;
}
function fitSigOf(items) {
  const t = state.tab;
  if (state.regionJump) return t + "|jump:" + state.regionJump.key + ":" + state.regionJump.lat.toFixed(2) + "," + state.regionJump.lng.toFixed(2);
  if (state.geo) return t + "|geo:" + state.geo.lat.toFixed(4) + "," + state.geo.lng.toFixed(4) + ":" + state.geoKind;
  return t + "|local|" + (items || []).map((c) => c.id).join(",");
}

function renderMap(items) {
  if (!DATA) return;
  if (!isFindTab(state.tab)) return;
  ensureKakao();
  if (kk.status === "ready") renderKakao(items || state.lastItems || []);
  else renderLiveList();
}

// ── 2026-12-23: 전국 지역 바로가기 + 도시·동네 검색 → 지도 이동 ───────────────
function applyRegionJump(r) {
  if (!r || !kk.map || !window.kakao) return;
  const pos = new kakao.maps.LatLng(r.lat, r.lng);
  // 실측 SDK(4.6.4): setLevel(animate:false) + setCenter — 즉시 이동해야 바로 뒤따르는 실시간 검색의
  // 중심·bounds(mapViewSig)가 목표 지역으로 잡힌다(panTo 애니메이션 중이면 중간 좌표로 검색됨).
  kk.map.setCenter(pos);
  if (typeof kk.map.setLevel === "function") kk.map.setLevel(r.level || 8, { animate: false });
}

function renderRegionRow() {
  const el = $("#ctRegionRow");
  if (!el) return;
  const cur = state.regionJump ? state.regionJump.key : (state.geoKind === "gps" ? "me" : "");
  const lab = state.regionJump && state.regionJump.key === "q" ? String(state.regionJump.label || "") : "";
  el.innerHTML = REGION_JUMPS.map((r) => {
    const on = cur === r.key || (lab && r.key !== "me" && r.key !== "all" && lab.indexOf(r.label) === 0);
    return '<button type="button" class="ct-chip ct-region-chip' + (on ? " on" : "") +
      '" data-region="' + esc(r.key) + '" aria-pressed="' + (on ? "true" : "false") + '">' + esc(r.label) + '</button>';
  }).join("");
}

function jumpRegion(key) {
  if (key === "me") { clearAllQueries(); requestGeo({ fromMap: true }); return; }
  const r = REGION_JUMPS.find((x) => x.key === key);
  if (!r) return;
  // 지역 칩은 입력한 검색어를 비우고 그 지역으로 간다.
  clearAllQueries();
  jumpRegionTo({ key: r.key, label: r.label, lat: r.lat, lng: r.lng, level: r.level });
}

// 2026-12-23: 지역 판정 — 검색어의 행정 토큰(시·도 / 시·군·구)이 장소 주소의 앞부분 행정구역과
//  실제로 맞는지 본다. 도로명에 우연히 들어간 글자(예: '담양군 담양읍 순창로')는 맞지 않게
//  주소의 앞 세 토큰(시·도, 시·군·구, 읍·면·동)만 본다.
//  · '순창' → 순창군·순창읍이 맞고 담양군·곡성군은 인근
//  · '광주' → 광주 5개 자치구만 맞고 '경기도 광주시'·'전남광주통합특별시 장성군'은 아니다
const REGION_PROVINCE_ALIASES = {
  서울: ["서울특별시", "서울"], 부산: ["부산광역시", "부산"], 대구: ["대구광역시", "대구"], 인천: ["인천광역시", "인천"],
  대전: ["대전광역시", "대전"], 울산: ["울산광역시", "울산"], 세종: ["세종특별자치시", "세종시", "세종"],
  경기: ["경기도", "경기"], 강원: ["강원특별자치도", "강원도", "강원"],
  충북: ["충청북도", "충북"], 충남: ["충청남도", "충남"], 전북: ["전북특별자치도", "전라북도", "전북"],
  전남: ["전라남도", "전남광주통합특별시", "전남"], 경북: ["경상북도", "경북"], 경남: ["경상남도", "경남"],
  제주: ["제주특별자치도", "제주도", "제주"]
};
// 전남광주통합특별시 표기에서는 광주 5개 자치구만 광주다 — 장성·목포·순천 등은 '광주'가 아니다.
const GWANGJU_METRO_DISTRICTS = ["동구", "서구", "남구", "북구", "광산구"];
const REGION_ADMIN_SUFFIX = /(특별자치시|특별자치도|광역시|특별시|시|군|구|읍|면|동|가)$/;

function regionProvinceKey(tok) {
  const t = String(tok || "").trim();
  if (!t) return "";
  if (t === "광주" || t === "광주광역시") return "광주";
  if (t === "전남광주통합특별시") return "전남광주";
  for (const k of Object.keys(REGION_PROVINCE_ALIASES)) {
    if (REGION_PROVINCE_ALIASES[k].indexOf(t) >= 0) return k;
  }
  return "";
}
function regionDistrictBase(tok) {
  const t = String(tok || "").trim();
  if (!t) return "";
  return t.replace(REGION_ADMIN_SUFFIX, "");
}
function parseRegionTokens(label) {
  const parts = String(label || "").trim().split(/\s+/).filter(Boolean);
  const out = [];
  parts.forEach((p) => {
    const prov = regionProvinceKey(p);
    if (prov) { out.push({ raw: p, kind: "province", key: prov }); return; }
    const base = regionDistrictBase(p);
    if (base) out.push({ raw: p, kind: "district", base: base });
  });
  return out;
}
// 카카오 주소 문자열 → 행정구역 앞 세 토큰만 (도로명·번지 제외)
function addressAdminParts(addr) {
  const toks = String(addr || "").replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  const prov = toks[0] || "";
  const districts = [];
  for (let i = 1; i < Math.min(toks.length, 4); i++) {
    const t = toks[i];
    if (i === 1) { if (t) districts.push(t); continue; }
    if (REGION_ADMIN_SUFFIX.test(t) && t.length <= 6) districts.push(t);
  }
  return { prov: prov, districts: districts };
}
function tokenMatchesAdminParts(tk, parts) {
  if (!tk || !parts || !parts.prov) return false;
  const prov = parts.prov;
  if (tk.kind === "province") {
    if (tk.key === "광주") {
      if (prov === "광주광역시") return true;
      if (prov === "전남광주통합특별시") {
        if (!parts.districts.length) return true;   // 광역시 자체(구 없음) 결과
        return GWANGJU_METRO_DISTRICTS.indexOf(parts.districts[0]) >= 0;
      }
      return false;
    }
    if (tk.key === "전남광주") return prov === "전남광주통합특별시";
    const al = REGION_PROVINCE_ALIASES[tk.key] || [];
    return al.indexOf(prov) >= 0;
  }
  const base = tk.base;
  if (!base) return false;
  return parts.districts.some((d) => d === tk.raw || regionDistrictBase(d) === base);
}
function placeInRegionTokens(addressName, roadAddressName, placeName, tokens) {
  if (!tokens || !tokens.length) return true;
  const list = [addressAdminParts(addressName), addressAdminParts(roadAddressName)];
  let hasAddr = false;
  for (const parts of list) {
    if (!parts.prov) continue;
    hasAddr = true;
    if (tokens.every((tk) => tokenMatchesAdminParts(tk, parts))) return true;
  }
  // 주소가 전혀 없는 장소만 이름으로 본다 — 주소가 다른 지역이면 이름이 같아도 인근으로 둔다.
  if (!hasAddr && placeName) {
    const last = tokens.filter((t) => t.kind === "district").pop();
    if (last && String(placeName).indexOf(last.base) >= 0) return true;
  }
  return false;
}
function geoComponentsOf(addr) {
  const a = addr || {};
  const districts = [];
  [a.region_2depth_name, a.region_3depth_name].forEach((nm) => {
    String(nm || "").split(/\s+/).forEach((w) => { if (w) districts.push(w); });
  });
  return { prov: a.region_1depth_name || "", districts: districts };
}
// 검색어 토큰 중 지오코더 결과의 행정구역과 실제로 맞는 것만 남긴다.
// (예: '해운대 해수욕장' → '해수욕장'은 행정구역이 아니라 버리고 '해운대'만 남긴다)
function tokensFromGeocoder(query, comp) {
  const toks = parseRegionTokens(query);
  if (!comp || !comp.prov) return toks;
  return toks.filter((tk) => tokenMatchesAdminParts(tk, comp));
}
function regionSectionInfo() {
  const r = state.regionJump;
  if (!r || r.key === "all" || r.hub) return null;
  const tokens = Array.isArray(r.tokens) ? r.tokens : parseRegionTokens(r.label);
  if (!tokens || !tokens.length) return null;
  return { label: String(r.label || ""), tokens: tokens };
}
function regionSearchMode() {
  const sec = regionSectionInfo();
  const r = state.regionJump;
  if (!sec || !r || r.lat == null || r.lng == null) return null;
  return { label: sec.label, tokens: sec.tokens, lat: r.lat, lng: r.lng };
}

// 2026-12-23: 지역 검색어 해석 — 칩과 같은 이름(광주, 서울…)이나 내장 거점(영통역 등)은 바로 점프,
//  나머지(광주 서구, 서울 강남, 부산 해운대…)는 카카오 장소 검색으로 중심을 찾는다.
function resolveRegionQuery(q) {
  const raw = String(q || "").trim();
  if (!raw) return null;
  const n = raw.replace(/\s+/g, "");
  for (const r of REGION_JUMPS) {
    if (r.gps || r.key === "all") continue;
    if (n === r.label.replace(/\s+/g, "")) return { key: r.key, label: r.label, lat: r.lat, lng: r.lng, level: r.level };
  }
  const hub = findPlaceHub(raw);
  if (hub) return { key: "q", label: hub.name, lat: hub.lat, lng: hub.lng, level: 6, hub: true };
  return null;
}
function fallbackRegionFromLabel(q) {
  const n = String(q || "").replace(/\s+/g, "");
  for (const r of REGION_JUMPS) {
    if (r.gps || r.key === "all") continue;
    if (n.indexOf(r.label.replace(/\s+/g, "")) === 0) {
      const label = String(q).trim();
      return { key: "q", label: label, lat: r.lat, lng: r.lng, level: 7, tokens: parseRegionTokens(label) };
    }
  }
  return null;
}
function runRegionSearch() {
  const inp = $("#ctRegionQ");
  const val = inp ? inp.value.trim() : "";
  if (!val) return false;
  const exact = resolveRegionQuery(val);
  if (exact) {
    if (exact.key === "me") { jumpRegion("me"); return true; }
    jumpRegionTo(exact);
    return true;
  }
  return locateAndSearch(val, { level: 7 });
}

// 도시·동네 검색어로 전국에서 위치를 찾아 지도를 옮기고, 현재 카테고리로 그 지역을 실시간 검색한다.
let locateSeq = 0;
function locateAndSearch(q, opts) {
  const query = String(q || "").trim();
  const o = opts || {};
  if (!query) return false;
  if (kk.status !== "ready" || !kk.places) {
    // 지도가 아직 준비 전이면 준비되는 대로 이 검색어를 실행한다.
    kk.pendingRegionQuery = query;
    ensureKakao();
    return true;
  }
  const seq = ++locateSeq;
  const level = o.level || 7;
  const viaKeyword = (tokens) => {
    try {
      kk.places.keywordSearch(query, (data, status) => {
        if (seq !== locateSeq) return;
        if (status === "OK" && Array.isArray(data) && data.length) {
          const p = data[0];
          const lat = Number(p.y), lng = Number(p.x);
          if (isFinite(lat) && isFinite(lng)) {
            jumpRegionTo({ key: "q", label: query, lat: lat, lng: lng, level: level, fromQuery: true, tokens: tokens || [] });
            return;
          }
        }
        const fb = fallbackRegionFromLabel(query);
        if (fb) jumpRegionTo(fb);
        else showToast("'" + query + "' 지역을 찾지 못했어요 · 지역 이름으로 검색해 보세요");
      }, { size: 1 });
    } catch (e) { /* ignore */ }
  };
  // 1) 행정구역 검색은 Geocoder.addressSearch 우선 — '순창'이면 산(강천산)이 아니라 순창군 중심으로.
  //    실측 services.js 1.1.5 에 kakao.maps.services.Geocoder 있음(없으면 키워드 검색으로 폴백).
  const S = window.kakao && kakao.maps && kakao.maps.services;
  if (S && typeof S.Geocoder === "function") {
    try {
      new S.Geocoder().addressSearch(query, (res, status) => {
        if (seq !== locateSeq) return;
        if (status === "OK" && Array.isArray(res) && res.length) {
          let best = null, bestScore = 0, bestTokens = [];
          res.forEach((r) => {
            const comp = geoComponentsOf(r.address);
            const toks = tokensFromGeocoder(query, comp);
            if (!toks.length) return;
            const score = toks.length + (r.address_type === "REGION" ? 0.5 : 0);
            if (score > bestScore) { best = r; bestScore = score; bestTokens = toks; }
          });
          if (best) {
            const lat = Number(best.y), lng = Number(best.x);
            if (isFinite(lat) && isFinite(lng)) {
              jumpRegionTo({ key: "q", label: query, lat: lat, lng: lng, level: level, fromQuery: true,
                tokens: bestTokens, admin: best.address_name || "" });
              return;
            }
          }
        }
        viaKeyword([]);
      }, { size: 5 });
    } catch (e) { viaKeyword([]); }
    return true;
  }
  viaKeyword([]);
  return true;
}

function jumpRegionTo(r) {
  // 칩·검색어에서 온 지역도 판정 토큰을 붙여 둔다(없을 때만 계산 — 지오코더가 고른 토큰은 그대로 둔다).
  if (r && r.key !== "all" && !r.hub && !Array.isArray(r.tokens)) {
    r = Object.assign({}, r, { tokens: parseRegionTokens(r.label) });
  }
  state.regionJump = r;
  state.selected = null; state.liveSelected = null;
  // 지역을 옮기면 기존 기준 위치(프리셋·GPS) 정렬은 해제한다 — 다른 시·도에서 '가까운 순'이 섞이지 않게.
  state.geo = null; state.geoKind = null; state.geoAcc = null; state.presetKey = null; state.geoLabel = "";
  state.sortNear = false; state.shops.sortNear = false;
  // 도시·동네 검색어로 옮긴 경우: 입력한 검색어는 입력칸에 남기고, 확인 목록 글자 필터만 풀어 전체를 보여 준다.
  // (그 지역 결과는 지도 + 카카오 실시간 목록에 뜬다.)
  state.courts.q = ""; state.shops.q = ""; state.coach.q = "";
  // 다른 지역의 실시간 결과가 새 지역 목록에 잠시라도 남지 않도록 비운다.
  kk.searchSeq++;   // 진행 중이던 옛 지역 검색 결과는 버린다(늦게 도착해도 새 지역 목록을 덮지 않게)
  kk.liveByTab = { courts: [], coach: [], shops: [] };
  kk.liveStatus = { courts: "", coach: "", shops: "" };
  kk.liveStatus[state.tab] = "주변 검색 중…";
  kk.liveSig = ""; kk.listSig = ""; kk.focusedSig = "";
  kk.boundsSig = "";
  renderRegionRow();
  if (kk.status === "ready" && kk.map) applyRegionJump(r);
  render();
  if (kk.status === "ready") scheduleAreaSearch({ force: true, debounce: 160 });
  else ensureKakao();
  renderMapCount();
}

// ── 카카오 실시간 전국 장소 검색 (kakao.maps.services.Places) ────────────────
function onKakaoIdle() {
  if (kk.status !== "ready") return;
  // 실측 Kakao SDK(4.6.4): panTo·setLevel(animate) 애니메이션 중에 setPosition 하면 오버레이의
  // 화면 좌표(Uc)가 중간 시점 기준으로 굳어 idle 뒤에도 요소가 DOM에서 빠질 수 있다(실측 확인).
  // idle 마다 현재 지도 변환으로 다시 계산해서 내 위치 마커·안내가 확실히 보이게 한다.
  if (state.geo && kk.me) {
    try { kakaoRenderMe(); } catch (e) { /* ignore */ }
  }
  if (kk.info) {
    try {
      let p = null;
      if (state.liveSelected) {
        const l = (kk.liveByTab[state.tab] || []).find((x) => x.id === state.liveSelected);
        if (l) p = new kakao.maps.LatLng(l.lat, l.lng);
      } else if (state.selected) {
        const c = (state.lastItems || []).find((x) => x.id === state.selected);
        if (c) p = kakaoPos(c);
      }
      if (p) kk.info.setPosition(p);
    } catch (e) { /* ignore */ }
  }
  scheduleAreaSearch({ debounce: 900 });
  // 2026-12-23: 내 위치(GPS) 모드는 지도를 움직이면 보이는 bounds 안의 확인 DB도 다시 거른다.
  if (state.geoKind === "gps" && state.geo && !state.regionJump) {
    const bs = boundsSig();
    if (bs && bs !== kk.boundsSig) {
      kk.boundsSig = bs;
      try { render(); } catch (e) { /* ignore */ }
    }
  }
}

function mapViewSig() {
  if (!kk.map) return "";
  try {
    const c = kk.map.getCenter();
    const lat = c.getLat(), lng = c.getLng();
    const lv = typeof kk.map.getLevel === "function" ? kk.map.getLevel() : 0;
    const reg = state.regionJump ? (state.regionJump.key + ":" + state.regionJump.label) : "";
    return [state.tab, Math.round(lat * 400) / 400, Math.round(lng * 400) / 400, lv, reg].join("|");
  } catch (e) { return state.tab + "|0|0|0"; }
}

function setAreaSearchBusy(on) {
  const b = $("#ctAreaSearchBtn");
  if (!b) return;
  b.classList.toggle("busy", !!on);
  b.setAttribute("aria-busy", on ? "true" : "false");
}

function scheduleAreaSearch(opts) {
  const o = opts || {};
  if (kk.status !== "ready" || !kk.map || !kk.places) return;
  if (!isFindTab(state.tab)) return;
  clearTimeout(kk.searchTimer);
  const delay = o.debounce != null ? o.debounce : 900;
  kk.searchTimer = setTimeout(() => { kk.searchTimer = 0; runAreaSearch(o); }, Math.max(0, delay));
}

function normPlaceName(s) {
  return String(s || "").toLowerCase()
    .replace(/\([^)]*\)/g, "")
    .replace(/[\s\-_.·\/,'"~!@#$%^&*+=:;?|\[\]{}<>]/g, "")
    .replace(/테니스장|테니스코트|테니스용품|테니스스트링|테니스|실내코트|실외코트|실내|실외|루프탑|스포츠센터|스포츠|체육시설|체육관|코트|클럽|아카데미/g, "");
}

// 확인된 57곳·22곳·레슨 확인분과 겹치면 실시간 핀을 따로 그리지 않는다(정규화 이름 또는 80m/레슨 50m 이내)
function isVerifiedDuplicate(lat, lng, placeName, tab) {
  if (!DATA) return false;
  const pool = tab === "shops" ? DATA.courts.filter(isShop) : (tab === "coach" ? lessonItems() : DATA.courts.filter((c) => !isShop(c)));
  const lim = tab === "coach" ? 50 : LIVE_DEDUPE_METERS;
  const pn = normPlaceName(placeName);
  for (const c of pool) {
    if (c.lat != null && c.lng != null) {
      if (haversine(lat, lng, c.lat, c.lng) * 1000 < lim) return true;
    }
    if (!pn) continue;
    const cn = normPlaceName(c.name);
    if (!cn) continue;
    if (cn === pn) return true;
  }
  return false;
}

// 2026-12-23: 카카오 실시간 결과에서 테니스와 무관한 잡음(예: '플레져' 인터넷,IT>소프트웨어 · 음식점 · 카페 · 부동산 · 병원 등)을 거른다.
function isTennisPlace(p, tab) {
  const name = String((p && p.place_name) || "");
  const cat = String((p && p.category_name) || "");
  const nameHit = /테니스|스트링|라켓|tennis|string|racket/i.test(name);
  const catHit = /스포츠|테니스|레저|용품|학원|체육|시설|운동/i.test(cat);
  const deny = /인터넷,IT|소프트웨어|음식점|카페|주점|호프|부동산|병원|의원|약국|미용|편의점|마트|슈퍼|은행|숙박|모텔|호텔|가전|패션|자동차|주유|세탁|종교|대학교|공원|관공서|공공기관|기업/.test(cat);
  if (nameHit) return !/인터넷,IT|소프트웨어/.test(cat);
  if (deny) return false;
  if (tab === "shops") return /스포츠|테니스|레저|용품|학원|시설/.test(cat);
  if (tab === "coach") return /스포츠|테니스|레저|학원|시설|체육/.test(cat);
  return catHit;
}

// 2026-12-23: 지역 직접 검색 — '순창 테니스장'처럼 지역명을 붙인 질의를 지도 시야와 무관하게 보내고,
//  주소의 행정구역이 정확히 그 지역인 결과(지역 내)와 아니면서 가까운 결과(인근 지역)를 나눠 담는다.
//  정확 일치가 적을 때만(또는 '이 지역 검색'을 누르거나 지도를 옮겼을 때만) 인근 지역을 보충 질의한다.
const LIVE_NEAR_MIN_EXACT = 5;
const NEAR_SUPPLEMENT_KM = 60;
function isPannedFromRegion(r) {
  if (!r || r.lat == null || kk.status !== "ready" || !kk.map) return false;
  try {
    const c = kk.map.getCenter();
    if (!c || typeof c.getLat !== "function") return false;
    return haversine(r.lat, r.lng, c.getLat(), c.getLng()) > 2;
  } catch (e) { return false; }
}
function countRegionExact(collected, tab, regionMode) {
  const seen = new Set();
  let n = 0;
  collected.forEach((p) => {
    const lat = Number(p.y), lng = Number(p.x);
    if (!isFinite(lat) || !isFinite(lng)) return;
    if (!isTennisPlace(p, tab)) return;
    const pid = String(p.id || (lat.toFixed(5) + "," + lng.toFixed(5)));
    if (seen.has(pid)) return;
    seen.add(pid);
    if (isVerifiedDuplicate(lat, lng, p.place_name, tab)) return;
    if (!placeInRegionTokens(p.address_name, p.road_address_name, p.place_name, regionMode.tokens)) return;
    n++;
  });
  return n;
}

function runAreaSearch(opts) {
  const o = opts || {};
  if (kk.status !== "ready" || !kk.map || !kk.places) return;
  if (!isFindTab(state.tab)) return;
  const tab = state.tab;
  const sig = mapViewSig();
  if (!o.force && sig === kk.lastSearch.sig && tab === kk.lastSearch.tab) return;   // 같은 화면 반복 호출 방지
  const now = Date.now();
  if (!o.force && now - kk.lastSearch.at < LIVE_COOLDOWN_MS) {
    // 쿼터 보호: 자동 검색은 최소 간격을 둔다
    const wait = LIVE_COOLDOWN_MS - (now - kk.lastSearch.at) + 40;
    kk.searchPending = { force: false };
    clearTimeout(kk.searchTimer);
    kk.searchTimer = setTimeout(() => { kk.searchTimer = 0; runAreaSearch({ force: false }); }, wait);
    return;
  }
  if (kk.searching) {
    kk.searchPending = { force: !!o.force };
    return;
  }
  kk.searching = true;
  kk.searchPending = null;
  kk.lastSearch = { sig: sig, tab: tab, at: now };
  const seq = ++kk.searchSeq;
  kk.liveStatus[tab] = "주변 검색 중…";
  setAreaSearchBusy(true);
  renderLiveList();
  renderMapCount();

  const keywords = LIVE_KEYWORDS[tab].slice();
  const regionMode = regionSearchMode();
  const collected = [];
  const suppIds = new Set();      // 인근 지역 보충 질의에서 온 장소 id
  let supCtr = null;              // 보충 질의 기준점
  let finished = false;
  let hadError = false;

  const finish = () => {
    if (finished) return;
    finished = true;
    clearTimeout(safety);
    kk.searching = false;
    setAreaSearchBusy(false);
    if (seq !== kk.searchSeq) {
      // 지역을 새로 옮겨 이전 검색 결과는 버린다 — 대기 중인 새 검색이 있으면 이어서 실행한다.
      if (kk.searchPending) {
        const p0 = kk.searchPending;
        kk.searchPending = null;
        scheduleAreaSearch({ force: !!p0.force, debounce: 60 });
      }
      return;
    }
    if (state.tab === tab) {
      const cleaned = [];
      const seen = new Set();
      const seenNames = new Set();
      let dupN = 0;
      let noiseN = 0;
      collected.forEach((p) => {
        if (cleaned.length >= LIVE_MAX) return;
        const lat = Number(p.y), lng = Number(p.x);
        if (!isFinite(lat) || !isFinite(lng)) return;
        if (!isTennisPlace(p, tab)) { noiseN++; return; }
        const pid = String(p.id || (lat.toFixed(5) + "," + lng.toFixed(5)));
        if (seen.has(pid)) return;
        seen.add(pid);
        const nname = normPlaceName(p.place_name);
        if (nname && seenNames.has(nname + "|" + Math.round(lat * 200) + "," + Math.round(lng * 200))) return;
        if (nname) seenNames.add(nname + "|" + Math.round(lat * 200) + "," + Math.round(lng * 200));
        if (isVerifiedDuplicate(lat, lng, p.place_name, tab)) { dupN++; return; }
        const inRegion = regionMode ? placeInRegionTokens(p.address_name, p.road_address_name, p.place_name, regionMode.tokens) : true;
        // 인근 지역 보충 결과가 보충 기준점에서 60km 바깥이면 '인근'이라 부르지 않는다.
        if (regionMode && !inRegion && suppIds.has(pid) && supCtr && haversine(supCtr.lat, supCtr.lng, lat, lng) > NEAR_SUPPLEMENT_KM) return;
        cleaned.push({
          id: "live-" + pid, pid: pid, tab: tab,
          name: p.place_name || "이름 없음",
          category: p.category_name || "",
          address: p.road_address_name || p.address_name || "",
          phone: p.phone || "",
          place_url: p.place_url || "",
          lat: lat, lng: lng,
          distance: (p.distance != null && p.distance !== "" && isFinite(Number(p.distance))) ? Number(p.distance) : null,
          inRegion: inRegion
        });
      });
      if (regionMode) {
        // 정확 일치를 맨 위로, 각 묶음 안은 지역 중심에서 가까운 순
        const rcLat = regionMode.lat, rcLng = regionMode.lng;
        cleaned.sort((a, b) => {
          if (a.inRegion !== b.inRegion) return a.inRegion ? -1 : 1;
          return haversine(rcLat, rcLng, a.lat, a.lng) - haversine(rcLat, rcLng, b.lat, b.lng);
        });
      }
      kk.liveByTab[tab] = cleaned;
      kk.liveStatus[tab] = cleaned.length ? ("검색 " + cleaned.length + "곳")
        : (hadError ? "카카오 검색을 불러오지 못했어요"
          : (dupN > 0 ? "검색 " + dupN + "곳은 확인된 핀으로 표시 중"
            : (noiseN > 0 ? "테니스 관련 결과가 없어요" : "이 지역에서 카카오 검색 결과가 없어요")));
      renderKakaoLive();
      renderMapCount();
    } else {
      kk.liveStatus[tab] = "";
    }
    if (kk.searchPending) {
      const p = kk.searchPending;
      kk.searchPending = null;
      scheduleAreaSearch({ force: !!p.force, debounce: 80 });
    }
  };
  const safety = setTimeout(() => { finish(); }, regionMode ? 12000 : 9000);

  const sortBy = (window.kakao.maps.services && kakao.maps.services.SortBy && kakao.maps.services.SortBy.DISTANCE) || null;
  const ctr = kk.map.getCenter();
  const hasCtr = ctr && typeof ctr.getLat === "function" && typeof ctr.getLng === "function";

  const doRequests = (reqs, onAllDone) => {
    let pending = reqs.length;
    if (!pending) { onAllDone(); return; }
    const doneOne = () => { pending--; if (pending <= 0) onAllDone(); };
    reqs.forEach((req) => {
      let pages = 0;
      const onResult = (data, status, pagination) => {
        // 실측 services.js(1.1.5): 실패는 onResult("ERROR", null, null) 로 온다(첫 인자가 "ERROR").
        if (data === "ERROR" || status === "ERROR") hadError = true;
        if (status === "OK" && Array.isArray(data)) {
          data.forEach((p) => {
            collected.push(p);
            if (req.phase === "near") suppIds.add(String(p.id || (Number(p.y).toFixed(5) + "," + Number(p.x).toFixed(5))));
          });
          // 코트 검색은 다음 페이지까지 받아 최대 30곳, 샵 검색은 키워드 2개 × 1페이지(15+15)
          const wantNext = req.allowPaging && pages < 1 && pagination && pagination.hasNextPage && collected.length < LIVE_MAX;
          if (wantNext) {
            pages++;
            try { pagination.nextPage(); return; } catch (e) { /* 아래 doneOne */ }
          }
        }
        doneOne();
      };
      try {
        kk.places.keywordSearch(req.q, onResult, req.options);
      } catch (e) { doneOne(); }
    });
  };

  if (regionMode) {
    // 1) 지역명을 붙인 직접 질의 — 지도 시야·축척과 무관하게 지역 안의 장소를 모두 받는다.
    const pref = regionMode.label;
    const reqs = keywords.map((kw) => ({
      q: pref + " " + kw, allowPaging: tab === "courts",
      options: { size: LIVE_PAGE_SIZE }
    }));
    doRequests(reqs, () => {
      if (finished) return;
      // 2) 인근 지역 보충 — 정확 일치가 적거나, '이 지역 검색'을 눌렀거나, 지도를 멀리 옮겼을 때만.
      const exactN = countRegionExact(collected, tab, regionMode);
      const needNear = exactN < LIVE_NEAR_MIN_EXACT || !!o.force || isPannedFromRegion(state.regionJump);
      if (!needNear) { finish(); return; }
      const nearOpts = { size: LIVE_PAGE_SIZE };
      // 실측 Kakao Local API: sort=distance 는 x,y(기준 좌표)가 없으면 400 "Required Parameter (x, y)".
      if (hasCtr) nearOpts.location = ctr;
      else nearOpts.location = new kakao.maps.LatLng(regionMode.lat, regionMode.lng);
      supCtr = hasCtr ? { lat: ctr.getLat(), lng: ctr.getLng() } : { lat: regionMode.lat, lng: regionMode.lng };
      if (sortBy) nearOpts.sort = sortBy;
      doRequests(keywords.map((kw) => ({ q: kw, phase: "near", allowPaging: false, options: nearOpts })), finish);
    });
    return;
  }

  // 기존: 현재 지도 시야(bounds) 안에서 가까운 순 — 지도 중심을 기준 좌표(location)로 함께 넘긴다.
  const options = { useMapBounds: true, size: LIVE_PAGE_SIZE };
  if (hasCtr) options.location = ctr;
  if (sortBy) options.sort = sortBy;
  doRequests(keywords.map((kw) => ({ q: kw, allowPaging: tab === "courts", options: options })), finish);
}

// ── 카드·목록 ─────────────────────────────────────────────────────────────
const STAR_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.6l2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.2-4.1 5.8-.8L12 3.6z" stroke-linejoin="round"/></svg>';

function wxShortLineHTML() {
  const s = wxSlot();
  const a = weatherAnchor();
  if (s.status === "ok") {
    const slot = selectedSlotMeta(s.hour);
    return '<span class="ct-wx-main">' + s.icon + ' <b>' + esc(s.temp) + '°C</b></span>' +
      '<span class="ct-wx-detail">' + esc(a.label) + ' · ' + esc(dateLabelKo(s.dateStr)) + ' ' + esc(slot.range) +
      ' · 강수 ' + esc(s.precip) + '% · 바람 ' + esc(s.wind) + ' km/h</span>' +
      (s.fromCache ? '<span class="ct-wx-sub">저장된 예보</span>' : '');
  }
  if (s.status === "loading") return '<span class="ct-wx-main">🌤 날씨 확인 중…</span><span class="ct-wx-detail">Open-Meteo 실시간 조회</span>';
  return '<span class="ct-wx-main">🌐 ' + esc(s.text || "날씨 미확인 (오프라인)") + '</span>' +
    (s.reason ? '<span class="ct-wx-sub">' + esc(s.reason) + '</span>' : '') +
    '<button type="button" class="ct-wx-retry" data-wx-retry="1">다시 시도</button>';
}
function renderBookingBar() {
  const bar = $("#ctBookBar");
  if (!bar) return;
  const now = new Date();
  document.querySelectorAll("#ctBookBar [data-date-mode]").forEach((b) => {
    b.setAttribute("aria-pressed", b.dataset.dateMode === booking.mode ? "true" : "false");
    const ds = resolveBookingDate(now, b.dataset.dateMode, "");
    b.title = dateLabelKo(ds);
    b.setAttribute("aria-label", b.textContent.trim() + " " + dateLabelKo(ds));
  });
  document.querySelectorAll("#ctBookBar [data-time-slot]").forEach((b) => {
    b.setAttribute("aria-pressed", Number(b.dataset.timeSlot) === Number(booking.time) ? "true" : "false");
  });
  const dp = $("#ctDatePick");
  if (dp && dp.value !== booking.dateStr) dp.value = booking.dateStr;
  const wxEl = $("#ctWeatherBadge");
  if (wxEl) wxEl.innerHTML = wxShortLineHTML();
  const warn = isBadWeather();
  if (!warn && state.courts.indoorOnly) state.courts.indoorOnly = false;
  const warnEl = $("#ctWxWarn");
  if (warnEl) {
    const slot = wxSlot();
    if (warn) {
      warnEl.hidden = false;
      warnEl.innerHTML = '<span>☔ 우천/강풍 주의 — 실내 코트 추천</span>' +
        '<span class="ct-wx-sub">강수 ' + esc(slot.precip) + '% · 바람 ' + esc(slot.wind) + ' km/h</span>' +
        '<button type="button" class="ct-wx-toggle" id="ctIndoorOnly" aria-pressed="' + (state.courts.indoorOnly ? "true" : "false") + '">실내만 보기</button>';
    } else {
      warnEl.hidden = true;
      warnEl.innerHTML = "";
    }
  }
}
function cardWeatherHTML(c) {
  if (isShop(c)) return "";
  const s = wxSlot();
  const indoorNote = c.type === "indoor" ? '<span class="ct-badge green ct-indoor-note">실내 · 날씨 영향 낮음</span>' : '';
  let body = '';
  if (s.status === "ok") {
    const slot = selectedSlotMeta(s.hour);
    body = '<span class="ct-badge ct-wx-badge" title="' + esc(weatherAnchor().label + ' · ' + dateLabelKo(s.dateStr) + ' ' + slot.range) + '">' +
      s.icon + ' ' + esc(s.temp) + '°C · 강수 ' + esc(s.precip) + '% · 바람 ' + esc(s.wind) + ' km/h</span>';
    if (s.warn && c.type !== "indoor") body += '<span class="ct-badge ct-wx-warnb">☔ 우천/강풍 영향</span>';
  } else if (s.status === "loading") {
    body = '<span class="ct-badge">날씨 확인 중…</span>';
  } else {
    body = '<span class="ct-badge">' + esc(s.text || "날씨 미확인 (오프라인)") + '</span>' +
      (s.reason ? '<span class="ct-tag-inline">' + esc(s.reason) + '</span>' : '');
  }
  return '<div class="ct-wx-card" data-wx-status="' + esc(s.status) + '">' + body + indoorNote + '</div>';
}
function bookingBadgeHTML(c) {
  if (isShop(c)) return "";
  const info = bookingInfoFor(c);
  if (info.status === "upcoming") return '<span class="ct-badge ct-open-badge">' + esc(info.badgeText) + '</span>';
  return "";
}
function bookingActionHTML(c) {
  if (isShop(c)) return c.reserve_url ? '<a class="ct-btn primary" href="' + esc(c.reserve_url) + '"' + extAttrs() + '>스토어 페이지 열기</a>' : "";
  const info = bookingInfoFor(c);
  if (info.status === "upcoming") {
    const saved = hasOpenMemo(c);
    return '<button type="button" class="ct-btn primary ct-memo-btn' + (saved ? " on" : "") + '" data-open-memo="' + esc(c.id) + '">' +
      (saved ? "오픈 알림 저장됨 · 다시 복사" : "오픈 알림 복사/메모") + '</button>';
  }
  if (info.status === "unavailable" || !c.reserve_url) return "";
  return '<a class="ct-btn primary" data-act="reserve" href="' + esc(reserveHref(c)) + '"' + extAttrs() + '>' + esc(info.reserveLabel) + '</a>';
}
function bookingHintHTML(c) {
  if (isShop(c) || c.kind === "private") return "";
  const info = bookingInfoFor(c);
  return info.shortLogin ? '<p class="ct-book-hint">' + esc(info.shortLogin) + '</p>' : "";
}
function bookingPanelHTML(c) {
  if (isShop(c)) return "";
  const info = bookingInfoFor(c);
  const slotMeta = selectedSlotMeta(booking.time);
  const a = weatherAnchor();
  let h = '<div class="ct-book-panel" id="ctBookPanel" data-book-status="' + esc(info.status) + '">';
  h += '<h3>📅 선택 일정 예약</h3>';
  h += '<p class="ct-book-when">' + esc(dateLabelKo(booking.dateStr) + ' ' + slotMeta.label + ' (' + slotMeta.range + ') · ' + a.label) + '</p>';
  h += cardWeatherHTML(c);
  if (info.status === "upcoming") {
    h += '<span class="ct-badge ct-open-badge">' + esc(info.badgeText) + '</span>';
    (info.detailLines || []).forEach((l) => { h += '<p class="ct-book-detail">' + esc(l) + '</p>'; });
    if (info.note) h += '<p class="ct-book-detail">' + esc(info.note) + '</p>';
    const saved = hasOpenMemo(c);
    h += '<button type="button" class="ct-btn primary ct-memo-btn' + (saved ? " on" : "") + '" data-open-memo="' + esc(c.id) + '">' +
      (saved ? "오픈 알림 저장됨 · 다시 복사" : "오픈 알림 복사/메모") + '</button>';
    h += '<p class="ct-book-hint">' + esc(info.loginNote) + '</p>';
    if (c.reserve_url) h += '<p class="ct-book-hint">예약 페이지: <a href="' + esc(reserveHref(c)) + '"' + extAttrs() + ' style="text-decoration:underline">' + (info.portalOnly ? "포털 미리 보기 ›" : "미리 보기 ›") + '</a></p>';
  } else if (info.status === "open") {
    h += '<span class="ct-badge green">' + (c.kind === "private" ? "상시·업체별 예약" : '예약 가능' + (info.openLabel ? ' · 오픈일 ' + esc(info.openLabel) + ' 지남' : '')) + '</span>';
    (info.detailLines || []).forEach((l) => { h += '<p class="ct-book-detail">' + esc(l) + '</p>'; });
    if (info.note) h += '<p class="ct-book-detail">' + esc(info.note) + '</p>';
    if (c.reserve_url) h += '<a class="ct-btn primary" data-act="reserve" href="' + esc(reserveHref(c)) + '"' + extAttrs() + '>' + esc(info.reserveLabel) + '</a>';
    h += '<p class="ct-book-hint">' + esc(info.loginNote) + '</p>';
  } else if (info.status === "unknown") {
    h += '<span class="ct-badge amber">ℹ 공유누리 전환 · 오픈일 미확인</span>';
    (info.detailLines || []).forEach((l) => { h += '<p class="ct-book-detail">' + esc(l) + '</p>'; });
    if (info.note) h += '<p class="ct-book-detail">' + esc(info.note) + '</p>';
    if (c.reserve_url) h += '<a class="ct-btn primary" data-act="reserve" href="' + esc(reserveHref(c)) + '"' + extAttrs() + '>' + esc(info.reserveLabel) + '</a>';
    h += '<p class="ct-book-hint">' + esc(info.loginNote) + '</p>';
  } else if (info.status === "unavailable") {
    h += '<span class="ct-badge red">예약 불가</span>';
    (info.detailLines || []).forEach((l) => { h += '<p class="ct-book-detail">' + esc(l) + '</p>'; });
  }
  // 3.0: 예약 확정 카드 — 예약 페이지 열기 옆/아래 "예약했나요? 내 예약에 저장"
  h += '<div class="ct-save-row"><button type="button" class="ct-btn fill ct-book-save" data-book-save="' + esc(c.id) + '">예약했나요? 내 예약에 저장</button></div>';
  h += '<p class="ct-book-hint">예약·결제·환불은 예약처에서 진행합니다. 저장한 카드는 이 기기에만 남아요.</p>';
  h += '</div>';
  return h;
}

function cardHTML(c) {
  const d = courtDist(c);
  const distBadge = d != null ? '<span class="ct-badge dist" data-dist="' + d.toFixed(3) + '">' + distText(d) + '</span>' : "";
  const fav = isFav(c.id);
  const courtList = (c.courts && c.courts.length)
    ? '<details class="ct-courts"><summary>개별 코트 ' + c.courts.length + '개 보기</summary><div class="ct-court-links">' +
      c.courts.map((x) => '<a href="' + esc(x.url) + '"' + extAttrs() + '>' + esc(x.name) + '<span>상세 열기 ›</span></a>').join("") +
      '</div></details>'
    : "";
  const warn = (c.note || "").indexOf("⚠") >= 0 || (c.note || "").indexOf("⛔") >= 0;
  const phoneTel = c.phone ? String(c.phone).replace(/[^0-9+]/g, "") : "";
  const phone = c.phone ? '<a class="ct-btn fill" href="tel:' + esc(phoneTel) + '">전화 ' + esc(c.phone) + '</a>' : "";
  const reserve = bookingActionHTML(c);
  const typeBadge = isShop(c) ? "" : '<span class="ct-badge">' + typeLabel(c.type) + '</span>';
  const detailLabel = isShop(c) ? "상세·스토어 열기" : "상세 정보 · 길안내";
  const priceK = isShop(c) ? "공임·요금" : "요금";
  const hoursK = isShop(c) ? "영업" : "운영";
  return '<article class="ct-card" data-id="' + esc(c.id) + '">' +
    '<div class="ct-card-head"><div><h3 class="ct-card-title"><button type="button" class="ct-title-btn" data-open="' + esc(c.id) + '">' + esc(c.name) + '</button></h3>' +
    '<p class="ct-card-sub">' + esc([REGION_NAME[c.region] || "", c.district && c.district !== "-" ? c.district : "", c.neighborhood].filter(Boolean).join(" · ")) + '</p></div>' +
    '<button type="button" class="ct-fav-btn" data-fav="' + esc(c.id) + '" aria-pressed="' + (fav ? "true" : "false") + '" aria-label="즐겨찾기">' + STAR_SVG + '</button></div>' +
    '<div class="ct-badges">' + distBadge + bookBadgeHTML(c) + kindBadge(c) +
    typeBadge + stateBadge(c) + bookingBadgeHTML(c) + '</div>' +
    cardWeatherHTML(c) +
    '<div class="ct-kv"><span class="ct-k">' + priceK + '</span>' + esc(c.price || "미확인") + '</div>' +
    '<div class="ct-kv"><span class="ct-k">' + hoursK + '</span>' + esc(c.hours || "미확인") + '</div>' +
    '<p class="ct-note' + (warn ? " warn" : "") + '">' + esc(c.note) + '</p>' +
    (c.tag ? '<span class="ct-tag">' + esc(c.tag) + '</span>' : "") +
    courtList +
    '<div class="ct-actions"><button type="button" class="ct-btn fill ct-detail-btn" data-open="' + esc(c.id) + '">' + detailLabel + '</button>' + reserve + phone + '</div>' +
    bookingHintHTML(c) +
    '</article>';
}

// ── 코트 찾기 탭 ───────────────────────────────────────────────────────────
// 3.3: 접힌 필터 칩 요약 — 활성 필터가 없으면 "필터 · 전체", 있으면 "필터 · 수원 · 실내"
function updateFilterSummary() {
  const el = $("#ctFilterSummary");
  if (!el) return;
  const s = state.courts;
  const lab = (arr, v) => { const f = arr.find((x) => x[0] === v); return f ? f[1] : null; };
  const parts = [];
  if (s.region !== "all") parts.push(lab(REGIONS, s.region) || "");
  if (s.kind !== "all") parts.push(lab(KINDS_COURTS, s.kind) || "");
  if (s.type !== "all") parts.push(lab(TYPES, s.type) || "");
  if (s.sameDay) parts.push("당일 예약");
  if (s.indoorOnly) parts.push("실내만");
  el.textContent = "필터 · " + (parts.length ? parts.join(" · ") : "전체");
}
function renderCourtsPanel() {
  syncBookingDate();
  ensureWeather(false);
  renderBookingBar();
  const chipsEl = $("#ctChips");
  if (chipsEl) {
    const s = state.courts;
    const rows = [];
    rows.push('<span class="ct-lbl">지역</span>' + REGIONS.map(([v, l]) => '<button type="button" class="ct-chip" data-sc="courts" data-g="region" data-v="' + v + '" aria-pressed="' + (s.region === v) + '">' + l + '</button>').join(""));
    rows.push('<span class="ct-lbl">구분</span>' + KINDS_COURTS.map(([v, l]) => '<button type="button" class="ct-chip" data-sc="courts" data-g="kind" data-v="' + v + '" aria-pressed="' + (s.kind === v) + '">' + l + '</button>').join(""));
    rows.push('<span class="ct-lbl">유형</span>' + TYPES.map(([v, l]) => '<button type="button" class="ct-chip" data-sc="courts" data-g="type" data-v="' + v + '" aria-pressed="' + (s.type === v) + '">' + l + '</button>').join("") +
      '<button type="button" class="ct-chip" data-sc="courts" data-g="sameDay" data-v="1" aria-pressed="' + s.sameDay + '">당일 예약 가능</button>');
    chipsEl.innerHTML = rows.join("");
  }
  updateFilterSummary();
  const items = activeItems();
  state.lastItems = items;
  const total = DATA.courts.filter((c) => !isShop(c)).length;
  const title = $("#ctMapTitle");
  if (title) title.textContent = "코트 지도";
  const legend = $("#ctMapLegend");
  if (legend) legend.innerHTML = '<span class="ct-leg-item public">🟢 공공(확인)</span><span class="ct-leg-item private">🔵 민간(확인)</span><span class="ct-leg-item off">⚪ 예약불가</span><span class="ct-leg-item live">◆ 카카오 실시간</span><span class="ct-leg-item me">🔵 내 위치</span>' +
    '<span class="ct-map-tip">연두 테두리 = 확인된 코트, ◆ = 카카오 실시간 검색 · 핀을 누르면 상세·길안내 · 지도를 움직이면 이 지역을 자동 검색 · 전체로 코트 ' + total + '곳 보기</span>';
  renderMap(items);
  renderLiveList();
}

// ── 용품·스트링 탭 ─────────────────────────────────────────────────────────
function renderShopsPanel() {
  const chipsEl = $("#ctShopChips");
  if (chipsEl) {
    const s = state.shops;
    const rows = [];
    rows.push('<span class="ct-lbl">지역</span>' + REGIONS.map(([v, l]) => '<button type="button" class="ct-chip" data-sc="shops" data-g="region" data-v="' + v + '" aria-pressed="' + (s.region === v) + '">' + l + '</button>').join(""));
    rows.push('<span class="ct-lbl">정렬</span><button type="button" class="ct-chip" data-sc="shops" data-g="sortNear" data-v="1" aria-pressed="' + (s.sortNear && !!state.geo) + '">가까운 순</button>');
    chipsEl.innerHTML = rows.join("");
  }
  const items = activeItems();
  state.lastItems = items;
  const total = DATA.courts.filter(isShop).length;
  // 2026-12-23: 확인 DB가 한 곳도 없는 다른 지역(광주·서울 등)에서는 확인 샵 필터 줄을 숨겨 지도·결과만 깔끔하게.
  const toolsEl = $("#ctPanel-shops .ct-tools");
  if (toolsEl) toolsEl.hidden = !items.length && !!(state.regionJump || state.geoKind === "gps");
  const title = $("#ctMapTitle");
  if (title) title.textContent = "용품·스트링 샵 지도";
  const legend = $("#ctMapLegend");
  if (legend) legend.innerHTML = '<span class="ct-leg-item shop">🟠 용품·스트링(확인)</span><span class="ct-leg-item live">◆ 카카오 실시간</span><span class="ct-leg-item me">🔵 내 위치</span>' +
    '<span class="ct-map-tip">연두 테두리 = 확인된 샵, ◆ = 카카오 실시간 검색 · 핀을 누르면 상세·길안내 · 지도를 움직이면 이 지역을 자동 검색 · 전체로 용품·스트링 샵 ' + total + '곳 보기</span>';
  renderMap(items);
  renderLiveList();
}

// 3.0: 오픈일·규정 독립 탭 제거 → 각 코트 상세 시트 안에 해당 예약처 규정을 붙인다
function ctRuleArticleHTML(ch) {
  return '<article class="ct-rule"><h3>' + esc(ch.name) + '</h3><p class="ct-who">' + esc(ch.region) + '</p>' +
    '<dl><dt>오픈</dt><dd>' + esc(ch.open_rule) + '</dd>' +
    '<dt>마감/횟수</dt><dd>' + esc(ch.deadline) + '</dd>' +
    '<dt>로그인</dt><dd>' + esc(ch.login) + '</dd>' +
    '<dt>캡차</dt><dd>' + esc(ch.captcha) + '</dd>' +
    '<dt>계정</dt><dd>' + esc(ch.account) + '</dd>' +
    '<dt>동절기</dt><dd>' + esc(ch.winter) + '</dd></dl>' +
    (ch.url ? '<a class="ct-open-link" href="' + esc(ch.url) + '"' + extAttrs() + '>예약 페이지 열기 ›</a>' : "") +
    '</article>';
}
function ruleChannelsForCourt(c) {
  if (!DATA || !Array.isArray(DATA.channels) || isShop(c)) return [];
  if (c.kind === "private") return DATA.channels.filter((ch) => ch.id === "private");
  if (c.region === "suwon") return DATA.channels.filter((ch) => ch.id === "gongunu" || ch.id === "ggshare");
  if (c.region === "hwaseong") return DATA.channels.filter((ch) => ch.id === "hscity");
  if (c.region === "yongin") return DATA.channels.filter((ch) => ch.id === "yongin");
  return [];
}
function renderRules() {
  const rulesEl = $("#ctRules");
  if (rulesEl && DATA && !rulesEl.dataset.done) {
    rulesEl.innerHTML = DATA.channels.map(ctRuleArticleHTML).join("");
    rulesEl.dataset.done = "1";
  }
}

function renderFavs() {
  const favsEl = $("#ctFavs");
  if (!favsEl || !DATA) return;
  const favs = DATA.courts.filter((c) => isFav(c.id));
  // 2.1: 즐겨찾기 — 코트/샵 구분 배지(kindBadge)가 카드에 함께 표시된다(fav:<id> 키 호환)
  if (favs.length) {
    favsEl.innerHTML = '<p class="ct-count">찜한 코트·샵 ' + favs.length + '곳</p><div class="ct-list">' + favs.map(cardHTML).join("") + '</div>' +
      '<div class="ct-prompt-row"><a class="ct-prompt-link" href="prompt:수원·동탄·용인 코트 앱에 저장한 즐겨찾기 기준으로 오픈일 알림 맞춰 줘">즐겨찾기 기준 오픈일 알림 맞춰 달라고 하기</a></div>';
  } else {
    const recIds = ["pv-wtennis", "hs-yewool", "sw-manseok"];
    const recs = DATA.courts.filter((c) => recIds.includes(c.id));
    favsEl.innerHTML = '<div class="ct-empty"><p>아직 찜한 코트가 없습니다</p><p class="ct-sub">코트·샵 카드의 별을 누르면 여기에 모입니다.</p>' +
      '<div class="ct-recs">' + recs.map((c) => '<a class="ct-rec" href="' + esc(reserveHref(c)) + '"' + extAttrs() + '>' + esc(c.name) + '<span>추천 ›</span></a>').join("") + '</div></div>';
  }
}

function render() {
  if (!DATA) return;
  document.querySelectorAll("#courtsView .ct-base-chip").forEach((b) => {
    if (!b.dataset.base) return;
    b.setAttribute("aria-pressed", state.geoKind === "preset" && state.presetKey === b.dataset.base ? "true" : "false");
  });
  document.querySelectorAll("#courtsView .ct-geo-btn").forEach((b) => {
    const on = state.geoKind === "gps";
    b.classList.toggle("on", on);
    if (b.id === "ctGeoBtn") b.setAttribute("aria-pressed", on ? "true" : "false");
  });
  if (state.tab === "shops") renderShopsPanel();
  else if (state.tab === "courts") renderCourtsPanel();
  else if (state.tab === "coach") renderCoachPanel();
  renderRules();
  renderFavs();
}

// ── 2.1: 쇼핑·구매 ─────────────────────────────────────────────────────────
// 2026-12-19 실제 접속 확인(브라우저):
//  · 네이버쇼핑 200(가격비교 검색) — 정렬 파라미터를 URL에 넣으면 로그인으로 넘겨서 정렬 파라미터 없이 검색 링크만
//  · 다나와 200 · sort=priceASC 낮은가격순 확인
//  · 테니스메트로 200 · 스포닥 200 · 맥시몰 200 (검색 결과 확인)
//  · 테니스하우스(도메인 NXDOMAIN)·쿠팡(자동 접근 403)·라켓피아(NXDOMAIN) → 검증된 스포닥·맥시몰로 교체
const MALLS = [
  { id: "naver", name: "네이버쇼핑", host: "search.shopping.naver.com", desc: "가격비교 · 낮은 가격순은 결과 화면에서 선택", url: (q) => "https://search.shopping.naver.com/search/all?query=" + encodeURIComponent(q) },
  { id: "danawa", name: "다나와", host: "search.danawa.com", desc: "최저가 비교 · 낮은가격순", url: (q) => "https://search.danawa.com/dsearch.php?k1=" + encodeURIComponent(q) + "&sort=priceASC" },
  { id: "tennismetro", name: "테니스메트로", host: "www.tennismetro.co.kr", desc: "테니스 전문몰", url: (q) => "https://www.tennismetro.co.kr/goods/goods_search.php?keyword=" + encodeURIComponent(q) },
  { id: "spodaq", name: "스포닥", host: "www.spodaq.co.kr", desc: "테니스 전문몰 · 스트링·용품", url: (q) => "https://www.spodaq.co.kr/goods/goods_search.php?keyword=" + encodeURIComponent(q) },
  { id: "maximall", name: "맥시몰", host: "www.maximall.co.kr", desc: "테니스·스포츠 전문몰", url: (q) => "https://www.maximall.co.kr/Goods/search_process.asp?GoodsSearchDiv=&GoodsSearchText=" + encodeURIComponent(q) }
];
const SH_QUICK = [
  ["테니스공 (캔/박스)", "q"], ["스트링(거트)", "q"], ["오버그립", "q"], ["라켓", "q"], ["테니스화", "q"], ["테니스 가방", "q"],
  ["윌슨 US오픈 공", "m"], ["요넥스 이존 100", "m"], ["바볼랏 RPM 블라스트", "m"], ["요넥스 슈퍼그랩", "m"]
];
function shoppingLinks(q) {
  const query = (q || "").trim();
  return MALLS.map((m) => ({ id: m.id, name: m.name, host: m.host, desc: m.desc, href: query ? m.url(query) : "" }));
}
function renderQuickChips() {
  const el = $("#shQuick");
  if (!el) return;
  el.innerHTML = SH_QUICK.map(([label]) => '<button type="button" class="sh-chip" data-quick="' + esc(label) + '">' + esc(label) + '</button>').join("");
}
function renderShopping() {
  renderQuickChips();
  const q = (state.shopping.q || "").trim();
  const note = $("#shNote"), res = $("#shResults");
  if (res) {
    if (!q) {
      res.innerHTML = "";
    } else {
      res.innerHTML = shoppingLinks(q).map((l) =>
        '<a class="sh-mall" data-mall="' + esc(l.id) + '" href="' + esc(l.href) + '"' + extAttrs() + '>' +
        '<span class="sh-mall-main"><b>' + esc(l.name) + '</b><i>' + esc(l.desc) + '</i></span>' +
        '<span class="sh-mall-go">최저가 검색 ›</span></a>').join("");
    }
  }
  if (note) {
    note.textContent = q
      ? "“" + q + "” — 쇼핑몰을 누르면 가격·재고를 바로 확인할 수 있어요."
      : "검색어를 입력하거나 위 품목을 누르면 쇼핑몰별 검색 링크가 바로 만들어져요.";
  }
}
function setShoppingQuery(q, updateInput) {
  state.shopping.q = q || "";
  const inp = $("#shQ");
  if (updateInput && inp) inp.value = state.shopping.q;
  renderShopping();
}

// ── 2.1: 조인(로컬 프로토타입) ─────────────────────────────────────────────
const JOIN_LEVELS = [["all", "전체"], ["입문(~2.5)", "입문(~2.5)"], ["초중급(3.0)", "초중급(3.0)"], ["중급(3.5+)", "중급(3.5+)"]];
const JOIN_TYPES = [["all", "전체"], ["복식", "복식"], ["단식", "단식"], ["랠리", "랠리"]];
const JOIN_SAMPLES = [
  { id: "sample-1", sample: true, title: "토요일 오전 만석공원 복식 2명", region: "suwon", courtId: "sw-manseok", date: "2026-12-26", time: "09:00", people: 2, level: "초중급(3.0)", type: "복식", fee: 10000, memo: "예시 글입니다 · 초보 환영, 공 제공", joined: false, createdAt: 1700000001000 },
  { id: "sample-2", sample: true, title: "동탄 저녁 랠리 같이 치실 분", region: "hwaseong", courtId: "hs-yewool", date: "2026-12-27", time: "19:00", people: 3, level: "입문(~2.5)", type: "랠리", fee: 0, memo: "예시 글입니다 · 랠리 위주 연습", joined: false, createdAt: 1700000000000 }
];
let joinPosts = null;

function joinLoad() {
  let posts = null;
  try { posts = JSON.parse(localStorage.getItem(JOIN_KEY) || "null"); } catch (e) { posts = null; }
  if (!Array.isArray(posts)) {
    posts = JOIN_SAMPLES.map((p) => Object.assign({}, p));
    joinSave(posts);
  }
  return posts;
}
function joinSave(posts) {
  try { localStorage.setItem(JOIN_KEY, JSON.stringify(posts)); } catch (e) { /* 저장 불가 */ }
}
function joinCourt(courtId) {
  if (!DATA) return null;
  for (const c of DATA.courts) { if (c.id === courtId) return c; }
  return null;
}
function joinFeeText(fee) {
  if (fee === "" || fee == null) return "미정";
  const n = Number(fee);
  if (!isFinite(n)) return String(fee);
  return n === 0 ? "무료 (0원)" : n.toLocaleString("ko-KR") + "원";
}
function joinListPost(p) {
  const c = joinCourt(p.courtId);
  const cname = c ? c.name : (p.courtName || "미정");
  const where = c ? (REGION_NAME[c.region] || "") + " · " + c.name : cname;
  return { court: c, courtName: cname, where: where };
}
function joinCardHTML(p) {
  const jl = joinListPost(p);
  const sampleBadge = p.sample ? '<span class="jn-badge sample">예시(샘플) · 실제 모집글 아님</span>' : "";
  const joinedBadge = p.joined ? '<span class="jn-badge joined">참가 중</span>' : "";
  return '<article class="jn-card' + (p.sample ? " sample" : "") + '" data-jn="' + esc(p.id) + '">' +
    '<div class="jn-card-head"><h3 class="jn-title">' + esc(p.title) + '</h3></div>' +
    '<div class="jn-badges">' + sampleBadge + '<span class="jn-badge">' + esc(p.type) + '</span><span class="jn-badge">' + esc(p.level) + '</span>' + joinedBadge + '</div>' +
    '<div class="jn-kv"><span>일시</span>' + esc([p.date || "미정", p.time || ""].join(" ").trim()) + '</div>' +
    '<div class="jn-kv"><span>코트</span>' + esc(jl.where) + '</div>' +
    '<div class="jn-kv"><span>모집</span>' + esc(p.people + "명 · " + p.type) + '</div>' +
    '<div class="jn-kv"><span>구력</span>' + esc(p.level) + '</div>' +
    '<div class="jn-kv"><span>회비</span>' + esc(joinFeeText(p.fee)) + '</div>' +
    (p.memo ? '<div class="jn-kv"><span>메모</span>' + esc(p.memo) + '</div>' : "") +
    '<div class="jn-actions">' +
    '<button type="button" class="jn-btn jn-join-btn" data-jn-join="' + esc(p.id) + '" aria-pressed="' + (p.joined ? "true" : "false") + '">' + (p.joined ? '참가 체크 ✓' : '참가 체크') + '</button>' +
    '<button type="button" class="jn-btn jn-share-btn" data-jn-share="' + esc(p.id) + '">친구에게 공유 (카톡 등)</button>' +
    '<button type="button" class="jn-btn jn-del-btn" data-jn-del="' + esc(p.id) + '">삭제</button>' +
    '</div></article>';
}
function renderJoin() {
  if (!DATA) return;
  if (!joinPosts) joinPosts = joinLoad();
  const chipsEl = $("#jnChips");
  if (chipsEl) {
    const s = state.join;
    const rows = [];
    rows.push('<span class="ct-lbl">지역</span>' + REGIONS.map(([v, l]) => '<button type="button" class="ct-chip" data-sc="join" data-g="region" data-v="' + v + '" aria-pressed="' + (s.region === v) + '">' + l + '</button>').join(""));
    rows.push('<span class="ct-lbl">구력/NTRP</span>' + JOIN_LEVELS.map(([v, l]) => '<button type="button" class="ct-chip" data-sc="join" data-g="level" data-v="' + esc(v) + '" aria-pressed="' + (s.level === v) + '">' + esc(l) + '</button>').join(""));
    rows.push('<span class="ct-lbl">구분</span>' + JOIN_TYPES.map(([v, l]) => '<button type="button" class="ct-chip" data-sc="join" data-g="type" data-v="' + esc(v) + '" aria-pressed="' + (s.type === v) + '">' + esc(l) + '</button>').join(""));
    chipsEl.innerHTML = rows.join("");
  }
  const selEl = $("#jnCourt");
  if (selEl && !selEl.dataset.done) {
    const cs = DATA.courts.filter((c) => !isShop(c)).slice().sort((a, b) => (a.region + a.name).localeCompare(b.region + b.name, "ko"));
    selEl.innerHTML = '<option value="">코트를 선택하세요</option>' + cs.map((c) => '<option value="' + esc(c.id) + '">[' + esc(REGION_NAME[c.region] || "") + '] ' + esc(c.name) + '</option>').join("");
    selEl.dataset.done = "1";
  }
  const list = (joinPosts || []).slice().sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  const filtered = list.filter((p) =>
    (state.join.region === "all" || p.region === state.join.region) &&
    (state.join.level === "all" || p.level === state.join.level) &&
    (state.join.type === "all" || p.type === state.join.type));
  const countEl = $("#jnCount");
  if (countEl) countEl.textContent = "모집글 " + filtered.length + "개 / 전체 " + list.length + "개 · 내 기기에만 저장돼요";
  const listEl = $("#jnList");
  if (listEl) listEl.innerHTML = filtered.length ? filtered.map(joinCardHTML).join("") : '<div class="ct-empty"><p>조건에 맞는 모집글이 없습니다</p><p class="ct-sub">필터를 “전체”로 바꾸거나 + 조인 모집글 올리기로 새 글을 써 보세요.</p></div>';
}
function joinAddFromForm() {
  const title = ($("#jnTitle").value || "").trim();
  const msg = $("#jnFormMsg");
  if (!title) { if (msg) msg.textContent = "제목을 입력해 주세요."; return false; }
  const courtId = $("#jnCourt").value;
  if (!courtId) { if (msg) msg.textContent = "코트를 선택해 주세요."; return false; }
  const c = joinCourt(courtId);
  const post = {
    id: "u-" + Date.now() + "-" + Math.floor(Math.random() * 1000),
    sample: false,
    title: title,
    region: $("#jnRegion").value,
    courtId: courtId,
    courtName: c ? c.name : "",
    date: $("#jnDate").value || "",
    time: $("#jnTime").value || "",
    people: parseInt($("#jnPeople").value, 10) || 1,
    level: $("#jnLevel").value,
    type: $("#jnType").value,
    fee: $("#jnFee").value === "" ? "" : Number($("#jnFee").value),
    memo: ($("#jnMemo").value || "").trim(),
    joined: false,
    createdAt: Date.now()
  };
  joinPosts.push(post);
  joinSave(joinPosts);
  if (msg) msg.textContent = "";
  const form = $("#jnForm");
  if (form) { form.hidden = true; form.reset(); }
  const btn = $("#jnNewBtn");
  if (btn) btn.setAttribute("aria-expanded", "false");
  renderJoin();
  return true;
}

// ── 2.1: 코치(레슨 프로) 프로필 ──────────────────────────────────────────
// 데이터 출처: /workspace/tennis-coach-list.md — 공개 자료(홈페이지·블로그·지도·공개 후기) 조사, 2026-12-15.
//  실명이 공개 확인된 코치만 개인 프로필, 나머지 아카데미는 "소속 코치진(실명 미확인)"으로 정직 표기.
//  경력·자격·평점은 확인된 바 없어 모두 "미확인" — 추측으로 채우지 않는다.
const COACH_SWEET = {
  academy: "스윗테니스", region: "suwon", area: "영통구 광교/이의동",
  address: "경기도 수원시 영통구 도청로89번길 30 이루리타워 B1", phone: "010-8322-9808",
  lesson: "실내 아카데미 · 레슨 20·30분 + 볼머신", fee: "미확인", hours: "평일 06–18시 / 평일저녁·주말 18–22시",
  link: "https://sweettennis.com", courtId: "pv-sweet",
  note: "카카오채널 pf.kakao.com/_TDsQxj · 인스타 @sweet_tennis.__ · PRO 5명(공개)", source: "sweettennis.com (2026-12-15)"
};
const COACH_DAILY_DT = {
  academy: "데일리테니스24 동탄호수공원점", region: "hwaseong", area: "동탄구 장지동",
  address: "경기도 화성시 동탄구 동탄순환대로 10 2·4층", phone: "010-8413-1915",
  lesson: "실내 아카데미+스크린 연습장 · 레슨코트 1면 + 스크린 3면, 자체 앱으로 시간 선택·변경",
  fee: "1:1 16만~23만원", hours: "24시간(레슨 별도)",
  link: "https://dailytennis24dt.com", courtId: "pv-daily-dt",
  note: "인스타 @dailytennis24.dongtan · 카카오채널 pf.kakao.com/_xixgzxbn · 헤드코치 1명(서복준)+코치 2명(최경식·윤아현)", source: "dailytennis24dt.com (2026-12-15)"
};
const COACH_ACADEMIES = [
  { academy: "테니스페이스", role: "실내 연습장+레슨", region: "suwon", area: "영통구 영통/망포", address: "경기도 수원시 영통구 영통로218번길 52 3층", phone: "010-4061-7177", lesson: "무인 예약제 연습장 · 24시간 무인 라켓보관함+스트링 · 1:1 레슨", fee: "1:1 레슨 16만원~/월4회", hours: "24시간 무인 예약제", link: "https://tennispace.co.kr", courtId: "pv-tennisspace", note: "공개 후기: 당근 동네업체 18건·5.0 (2026-12-15)" },
  { academy: "레인보우테니스아카데미 수원영통점", role: "아카데미(실외)", region: "suwon", area: "영통구 영통3동", address: "경기도 수원시 영통구 청명로21번길 19 탑빌딩", phone: "031-205-4404", lesson: "아카데미(실외)", fee: "미확인", hours: "미확인" },
  { academy: "톡(TOK)테니스아카데미", role: "실내 아카데미", region: "suwon", area: "영통구 영통동", address: "경기도 수원시 영통구 매영로 268, 4층 402호", phone: "010-2968-0255", lesson: "실내 아카데미", fee: "미확인", hours: "평일 06–22시 / 주말 06–18시" },
  { academy: "넘버원테니스아카데미 (넘버원광교테니스)", role: "아카데미", region: "suwon", area: "영통구 광교", address: "경기도 수원시 영통구 대학로 12, 2층", phone: "031-212-3271", lesson: "아카데미", fee: "미확인", hours: "미확인", link: "https://blog.naver.com/jiminchoul" },
  { academy: "망포엘지테니스클럽", role: "클럽", region: "suwon", area: "영통구 망포동", address: "경기도 수원시 영통구 망포동 686", phone: "031-273-9923", lesson: "클럽", fee: "미확인", hours: "매일 06–22시" },
  { academy: "제이앤제이테니스 광교점", role: "아카데미", region: "suwon", area: "영통구 광교", address: "경기도 수원시 영통구 웰빙타운로49번길 18", phone: "0507-1322-0347", lesson: "아카데미", fee: "미확인", hours: "미확인" },
  { academy: "셔니테니스", role: "실내 아카데미", region: "suwon", area: "영통구 영통/매탄", address: "경기도 수원시 영통구 효원로 400 탑프라자 7층", phone: "", lesson: "실내 아카데미", fee: "미확인", hours: "미확인" },
  { academy: "데일리실내테니스 (광교)", role: "실내 연습장", region: "suwon", area: "영통구 광교", address: "경기도 수원시 영통구 광교중앙로248번길 7-2", phone: "", lesson: "실내 연습장", fee: "미확인", hours: "미확인", note: "데일리테니스24 브랜드와의 관계는 공개자료로 미확인" },
  { academy: "데일리테니스24 인계점", role: "실내 아카데미+스크린 연습장", region: "suwon", area: "팔달구 인계동", address: "경기도 수원시 팔달구 인계로 80 2층", phone: "010-6780-0397", lesson: "약 200평 · 레슨코트 1면 + 볼머신(스크린) 3면, 24시간 무인 코트", fee: "1:1 14만원~/월4회", hours: "레슨 06–22시", link: "https://dailytennis24-ingye.com", courtId: "pv-daily-ingye", note: "볼머신 코트에 휴대폰 거치대 — 영상 촬영 가능(2022 블로그, 간접) · 자체 앱으로 레슨 예약 · 라켓매장 입점" },
  { academy: "퍼시픽테니스아카데미 인계점", role: "실내 아카데미", region: "suwon", area: "팔달구 인계동", address: "경기도 수원시 팔달구 효원로 288 10층", phone: "010-3121-6410", lesson: "레슨 20분+볼머신 20분", fee: "1:1 주2회 24만원 (2022 공개)", hours: "매일 06–23시", note: "레슨장에 삼각대 비치 — 회원이 개인 폰으로 찍어 자세 복기(2022 블로그, 간접) · 타임 대기자 다수(2022 후기)" },
  { academy: "배틀테니스", role: "무인 실내 볼머신 연습장", region: "suwon", area: "팔달구 인계동", address: "경기도 수원시 팔달구 인계로138번길 9 5층 인계빌딩", phone: "", lesson: "코트 2면 · 24시간 무인 · 볼 50개 2,000원 · 카드 충전식 · 레슨도 운영", fee: "볼 50개 2,000원", hours: "24시간 무인", courtId: "pv-battle" },
  { academy: "레츠고 테니스", role: "실내 아카데미", region: "suwon", area: "팔달구 인계동", address: "경기도 수원시 팔달구 권광로188번길 1121-2 우성타워 6층", phone: "010-8677-3689", lesson: "실내 아카데미", fee: "미확인", hours: "24시간 표기", link: "https://blog.naver.com/letsgoten", courtId: "pv-letsgo" },
  { academy: "한신테니스장", role: "실내 테니스장", region: "suwon", area: "팔달구 인계동", address: "경기도 수원시 팔달구 인계동 319-6", phone: "031-238-7143", lesson: "실내 테니스장", fee: "미확인", hours: "평일 06–21시 · 주말 휴무" },
  { academy: "정현중보들테니스센터", role: "실내 테니스센터", region: "suwon", area: "권선구 오목천동", address: "경기도 수원시 권선구 오목천로 270", phone: "070-4226-8903", lesson: "실내 테니스센터", fee: "미확인", hours: "미확인" },
  { academy: "테니스킹 실내테니스", role: "실내 연습장", region: "suwon", area: "권선구 금곡동", address: "경기도 수원시 권선구 금곡로212번길 13", phone: "", lesson: "실내 연습장", fee: "미확인", hours: "미확인" },
  { academy: "데일리실내테니스24 호매실점", role: "실내 연습장", region: "suwon", area: "권선구 호매실", address: "경기도 수원시 권선구 호매실로104번길 90", phone: "", lesson: "실내 연습장", fee: "미확인", hours: "미확인" },
  { academy: "보통의 테니스", role: "아카데미", region: "suwon", area: "장안구 율전동", address: "경기도 수원시 장안구 율전로101번길 28 1층", phone: "031-292-7570", lesson: "아카데미", fee: "미확인", hours: "평일 06–22시 / 주말 07–17시", link: "https://www.instagram.com/botong_tennis" },
  { academy: "만석테니스장", role: "테니스장", region: "suwon", area: "장안구 송죽동", address: "경기도 수원시 장안구 송죽동 417-24", phone: "031-242-7999", lesson: "테니스장", fee: "미확인", hours: "매일 06–22시, 토 06–22:30" },
  { academy: "더블유테니스아카데미 (W테니스)", role: "실내+옥상 루프탑", region: "hwaseong", area: "동탄구 반송동", address: "경기도 화성시 동탄구 동탄지성로 126 정일프라자 6층", phone: "0508-9598-8780 · 010-9630-3011", lesson: "실내코트+옥상 루프탑 · 주말 루프탑 무료 대관 · 서브 전용 실내 레슨 전면 홍보", fee: "미확인", hours: "미확인", courtId: "pv-wtennis", note: "\"서브레슨 가능한 실내코트는 드물죠\" — 서브 특화(공개 홍보) · 면수 미확인" },
  { academy: "테니스웨이브 동탄남광장점", role: "무인 실내 연습장+레슨", region: "hwaseong", area: "동탄구 반송동", address: "경기도 화성시 동탄구 동탄중심상가1길 8 워터밸리 2층 204호", phone: "0507-1446-6589 · 010-5960-1968", lesson: "무인 실내 연습장(더블/싱글 코트) · 볼머신 05–24시 · 100% 예약제(라켓타임 앱) · 라켓·테니스화 무료 대여", fee: "미확인", hours: "레슨 06–22시", link: "https://racketime.com/tenniswave", courtId: "pv-tenniswave" },
  { academy: "테니스핏동탄", role: "실내 연습장+레슨", region: "hwaseong", area: "동탄구 반송동", address: "경기도 화성시 동탄구 동탄반석로 172 동탄파라곤 252호", phone: "031-8015-0519", lesson: "실내 연습장+레슨", fee: "미확인", hours: "평일 06–22시 / 주말 07–20시", link: "https://tennisfitdt.modoo.at", courtId: "pv-fit-dt" },
  { academy: "올어바웃테니스 동탄센트럴파크점", role: "실내 아카데미", region: "hwaseong", area: "동탄구 반송동", address: "경기도 화성시 동탄구 동탄지성로 112 4층", phone: "031-223-4273", lesson: "실내 아카데미", fee: "미확인", hours: "평일 06–22시 / 주말 07–20시", courtId: "pv-allabout-central" },
  { academy: "올어바웃테니스 동탄2카림애비뉴점", role: "실내 아카데미(+용품)", region: "hwaseong", area: "동탄구 청계동", address: "경기도 화성시 동탄구 동탄대로시범길 134", phone: "031-375-1214", lesson: "실내 아카데미(+용품)", fee: "미확인", hours: "미확인" },
  { academy: "올어바웃테니스 동탄호수점", role: "실내 아카데미", region: "hwaseong", area: "동탄구 산척동", address: "경기도 화성시 동탄구 동탄대로10길 76 5층", phone: "010-2018-4568", lesson: "실내 아카데미", fee: "미확인", hours: "평일 06–22시 / 주말 07–19시", courtId: "pv-allabout-lake", note: "인스타 @allabouttennis_dongtanlake" },
  { academy: "플레이테니스아카데미 동탄호수공원점", role: "실내 아카데미", region: "hwaseong", area: "동탄구 산척동", address: "경기도 화성시 동탄구 동탄순환대로 127-9 우성애비뉴타워 8층", phone: "0507-1339-2415 · 010-2101-2415", lesson: "코트 3면 분할 사용 · 라켓 무료 대여", fee: "1회 45,000원", hours: "월~금 06–23시 / 토일 07–20시", courtId: "pv-play-dt" },
  { academy: "테린테니스아카데미", role: "아카데미(실외)", region: "hwaseong", area: "동탄구 방교동", address: "경기도 화성시 동탄구 동탄기흥로257번가길 23", phone: "031-377-6662", lesson: "아카데미(실외)", fee: "미확인", hours: "평일 06–22시 / 토 08–20시 / 일 휴무", courtId: "pv-terin" }
];
function coachData() {
  const out = [];
  ["박단비", "장용석", "김민성", "배솔", "최종일"].forEach((n, i) => {
    out.push(Object.assign({ id: "co-sweet-" + (i + 1), kind: "coach", name: n, role: i === 0 ? "CEO · PRO" : "PRO", credential: "미확인" }, COACH_SWEET));
  });
  ["서복준", "최경식", "윤아현"].forEach((n, i) => {
    out.push(Object.assign({ id: "co-dailydt-" + (i + 1), kind: "coach", name: n, role: i === 0 ? "헤드코치" : "코치", credential: "미확인" }, COACH_DAILY_DT));
  });
  COACH_ACADEMIES.forEach((a, i) => {
    out.push(Object.assign({ id: "co-ac-" + (i + 1), kind: "academy", name: "소속 코치진(실명 미확인)", credential: "미확인" }, a));
  });
  return out;
}
const COACH_LIST = coachData();
function coachCourt(p) {
  if (!DATA || !p.courtId) return null;
  for (const c of DATA.courts) { if (c.id === p.courtId) return c; }
  return null;
}
function coachMapUrl(p) {
  const c = coachCourt(p);
  if (c && c.lat != null && c.lng != null) return "https://map.kakao.com/link/to/" + encodeURIComponent(c.name) + "," + Number(c.lat).toFixed(6) + "," + Number(c.lng).toFixed(6);
  return "https://map.kakao.com/link/search/" + encodeURIComponent(p.academy);
}
function coachMatches(p) {
  const s = state.coach;
  if (s.region !== "all" && p.region !== s.region) return false;
  if (s.q) {
    const q = s.q.toLowerCase();
    const hay = [p.name, p.academy, p.role, p.area, p.address, p.lesson, REGION_NAME[p.region] || ""].join(" ").toLowerCase();
    if (!hay.includes(q)) return false;
  }
  return true;
}
// 2026-12-23: 확인된 레슨·아카데미(COACH_ACADEMIES) 중 좌표가 확인된 곳만 지도 핀으로 쓴다.
//  · courtId로 연결된 코트 좌표, 또는 같은 이름의 확인 코트가 있으면 그 좌표를 쓴다(좌표를 새로 지어내지 않는다).
let _lessonItems = null;
function normAcadName(s) {
  return String(s || "").toLowerCase().replace(/\([^)]*\)/g, "").replace(/\s+/g, "");
}
function lessonCoords(a) {
  const c = coachCourt(a);
  if (c && c.lat != null && c.lng != null) return { lat: c.lat, lng: c.lng };
  if (!DATA) return null;
  const base = normAcadName(a.academy);
  if (!base) return null;
  for (const x of DATA.courts) {
    if (x.lat == null || x.lng == null) continue;
    if (normAcadName(x.name) === base) return { lat: x.lat, lng: x.lng };
  }
  return null;
}
function lessonItems() {
  if (_lessonItems) return _lessonItems;
  if (!DATA) return [];
  const out = [];
  COACH_ACADEMIES.forEach((a, i) => {
    const ll = lessonCoords(a);
    if (!ll) return;
    out.push({
      id: "lesson-" + (i + 1), kind: "lesson", coachId: "co-ac-" + (i + 1),
      name: a.academy, role: a.role, lesson: a.lesson, fee: a.fee, hours: a.hours,
      phone: a.phone || "", address: a.address || "", link: a.link || "", note: a.note || "",
      region: a.region, area: a.area || "", lat: ll.lat, lng: ll.lng
    });
  });
  _lessonItems = out;
  return out;
}
function lessonMatches(p) {
  return coachMatches(p);
}
function renderCoachPanel() {
  renderCoach();
  const items = lessonItems().filter(lessonMatches).filter(verifiedInRegion);
  state.lastItems = items;
  const toolsEl = $("#ctPanel-coach .ct-tools");
  if (toolsEl) toolsEl.hidden = !items.length && !!(state.regionJump || state.geoKind === "gps");
  const title = $("#ctMapTitle");
  if (title) title.textContent = "레슨·아카데미 지도";
  const legend = $("#ctMapLegend");
  if (legend) legend.innerHTML = '<span class="ct-leg-item lesson">🟣 레슨·아카데미(확인)</span><span class="ct-leg-item live-lesson">◆ 카카오 실시간 · 레슨</span><span class="ct-leg-item me">🔵 내 위치</span>' +
    '<span class="ct-map-tip">보라 테두리 = 확인된 레슨·아카데미, ◆ = 카카오 실시간 검색 · 지도를 움직이거나 지역 칩을 누르면 그 지역을 자동 검색 · 아래 목록에서 코치·아카데미 정보 보기</span>';
  renderMap(items);
  renderLiveList();
}
function coachCardHTML(p) {
  const isCoach = p.kind === "coach";
  const isLsn = p.kind === "lesson";
  const c = isLsn ? { name: p.name, lat: p.lat, lng: p.lng } : coachCourt(p);
  const title = isLsn ? (p.name || "") : (isCoach ? p.name : p.academy);
  const sub = isLsn ? [p.area || "", p.role || "레슨·아카데미"].filter(Boolean).join(" · ")
    : (isCoach ? (p.academy + " · " + p.role) : ("소속 코치진(실명 미확인) · " + p.role));
  const avatar = esc(String(title || "?").replace(/^\(/, "").slice(0, 1));
  const phoneTel = p.phone ? String(p.phone).replace(/[^0-9+]/g, "") : "";
  let h = '<article class="co-card ' + (isLsn ? "lesson" : (isCoach ? "coach" : "academy")) + '" data-co="' + esc(p.id) + '">';
  h += '<div class="co-head"><span class="co-avatar" aria-hidden="true">' + avatar + '</span>' +
    '<div class="co-titles"><h3 class="co-name">' + esc(title) + '</h3><p class="co-sub">' + esc(sub) + '</p></div>' +
    '<span class="co-region">' + esc(REGION_NAME[p.region] || "") + '</span></div>';
  if (lessonBookingLink(p)) h += '<div class="ct-badges"><span class="ct-badge book t1">예약 링크</span></div>';
  h += '<dl class="co-facts">';
  h += '<dt>' + (isCoach ? "소속" : "구분") + '</dt><dd>' + esc(isLsn ? (p.role || "레슨·아카데미") : (isCoach ? p.academy + " · " + p.role : p.role)) + '</dd>';
  h += '<dt>지역</dt><dd>' + esc((REGION_NAME[p.region] || "") + " · " + (p.area || "")) + '</dd>';
  h += '<dt>레슨</dt><dd>' + esc(p.lesson || "미확인") + '</dd>';
  h += '<dt>요금</dt><dd>' + esc(p.fee || "미확인") + '</dd>';
  h += '<dt>운영</dt><dd>' + esc(p.hours || "미확인") + '</dd>';
  if (!isLsn) h += '<dt>경력·자격</dt><dd>' + esc(p.credential || "미확인") + '</dd>';
  if (p.phone) h += '<dt>전화</dt><dd><a href="tel:' + esc(phoneTel) + '">' + esc(p.phone) + '</a></dd>';
  else h += '<dt>전화</dt><dd>미확인</dd>';
  h += '<dt>주소</dt><dd>' + esc(p.address || "미확인") + '</dd>';
  if (p.link) h += '<dt>링크</dt><dd><a href="' + esc(p.link) + '"' + extAttrs() + '>' + esc(p.link.replace(/^https?:\/\//, "")) + '</a></dd>';
  h += '</dl>';
  if (p.note) h += '<p class="co-note">' + esc(p.note) + '</p>';
  h += '<div class="co-actions">';
  if (c && c.lat != null && c.lng != null) {
    const n = navLinks(c);
    h += '<div class="ct-nav-grid three co-nav-grid">' +
      '<a class="ct-nav-btn tmap co-nav-btn" data-nav="tmap" data-fallback="' + esc(n.fallback.tmap) + '" href="' + esc(n.tmap) + '">T맵</a>' +
      '<a class="ct-nav-btn kakao co-nav-btn" data-nav="kakaomap" data-fallback="' + esc(n.fallback.kakaomap) + '" href="' + esc(n.kakaomap) + '">카카오맵</a>' +
      '<a class="ct-nav-btn naver co-nav-btn" data-nav="naver" data-fallback="' + esc(n.fallback.naver) + '" href="' + esc(n.naverApp) + '">네이버지도</a>' +
      '</div>';
  } else {
    h += '<a class="co-btn co-map-link" href="' + esc("https://map.kakao.com/link/search/" + encodeURIComponent(title)) + '"' + extAttrs() + '>카카오맵에서 위치 보기</a>';
  }
  if (!isLsn) h += '<button type="button" class="co-btn co-share-btn" data-co-share="' + esc(p.id) + '">카톡·친구 공유</button>';
  h += '</div></article>';
  return h;
}
function renderCoach() {
  const chipsEl = $("#coChips");
  if (chipsEl) {
    const s = state.coach;
    chipsEl.innerHTML = '<span class="ct-lbl">지역</span>' + REGIONS.map(([v, l]) => '<button type="button" class="ct-chip" data-sc="coach" data-g="region" data-v="' + v + '" aria-pressed="' + (s.region === v) + '">' + l + '</button>').join("");
  }
  // 2026-12-23: 목록(#coList)은 확인 레슨 + 카카오 실시간을 합친 renderLiveList가 그린다(예약 링크 우선 · 가까운 순).
}
function buildCoachShareText(p) {
  const isCoach = p.kind === "coach";
  const lines = [];
  lines.push("[스윙 체크 코치] " + (isCoach ? p.name + " (" + p.academy + " · " + p.role + ")" : p.academy + " · 소속 코치진(실명 미확인)"));
  lines.push("지역: " + (REGION_NAME[p.region] || "") + " · " + p.area);
  lines.push("레슨: " + (p.lesson || "미확인"));
  lines.push("요금: " + (p.fee || "미확인"));
  lines.push("운영: " + (p.hours || "미확인"));
  lines.push("경력·자격: " + (p.credential || "미확인"));
  if (p.phone) lines.push("전화: " + p.phone);
  lines.push("주소: " + (p.address || "미확인"));
  lines.push("카카오맵: " + coachMapUrl(p));
  if (p.link) lines.push("링크: " + p.link);
  return lines.join("\n");
}

// ── 친구에게 공유 (카톡 등) ────────────────────────────────────────────────
let lastShare = null;
let toastTimer = 0;
function showToast(msg) {
  const el = $("#ctToast");
  if (!el) return;
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 2800);
}
function copyPromptText(text) {
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed"; ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch (e) { return false; }
}
async function shareText(text, title) {
  lastShare = { text: text, title: title || "", method: "none", ok: false, at: Date.now() };
  // 1) Android 네이티브 브리지 — 카카오톡 설치 시 카톡으로, 없으면 시스템 공유 시트로 폴백
  if (window.SwingShare && typeof window.SwingShare.shareToKakao === "function") {
    try {
      window.SwingShare.shareToKakao(text);
      lastShare.method = "native"; lastShare.ok = true;
      showToast("친구에게 공유할 수 있게 공유 창을 열었어요");
      return "native";
    } catch (e) { /* 다음 폴백 */ }
  }
  // 2) 웹 공유 API
  if (navigator.share) {
    try {
      await navigator.share({ title: title || "스윙 체크", text: text });
      lastShare.method = "web"; lastShare.ok = true;
      showToast("공유했어요");
      return "web";
    } catch (e) {
      if (e && e.name === "AbortError") { lastShare.method = "cancel"; return "cancel"; }
    }
  }
  // 3) 클립보드 복사
  let ok = false;
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) { await navigator.clipboard.writeText(text); ok = true; }
  } catch (e) { ok = false; }
  if (!ok) ok = copyPromptText(text);
  lastShare.method = "copy"; lastShare.ok = !!ok;
  showToast(ok ? "공유 문구를 복사했어요 · 카톡에 붙여넣기 하세요" : "공유 문구를 복사하지 못했어요");
  return ok ? "copy" : "fail";
}
function buildCourtShareText(c) {
  const n = navLinks(c);
  const where = [REGION_NAME[c.region] || "", c.district && c.district !== "-" ? c.district : "", c.neighborhood].filter(Boolean).join(" ");
  const lines = [];
  lines.push("[스윙 체크] " + c.name);
  lines.push((isShop(c) ? "용품·스트링 샵" : "테니스 코트") + (where ? " · " + where : ""));
  lines.push("주소: " + (c.address || "미확인"));
  lines.push((isShop(c) ? "공임·요금: " : "요금: ") + (c.price || "미확인"));
  lines.push((isShop(c) ? "영업: " : "운영: ") + (c.hours || "미확인"));
  if (c.reserve_url) lines.push(isGgShareUrl(c.reserve_url) ? "예약처 포털: https://share.gg.go.kr/ (포털에서 ‘테니스’ 검색)" : (isShop(c) ? "스토어: " : "예약·상세: ") + c.reserve_url);
  if (n) lines.push("카카오맵 길찾기: " + n.kakaoTo);
  return lines.join("\n");
}
function buildJoinShareText(p) {
  const jl = joinListPost(p);
  const c = jl.court;
  const lines = [];
  lines.push("[스윙 체크 조인 초대]");
  lines.push("제목: " + p.title);
  lines.push("일시: " + ([p.date || "미정", p.time || ""].join(" ").trim()));
  lines.push("코트: " + jl.courtName + (c && c.address ? " · " + c.address : ""));
  lines.push("인원: " + p.people + "명 모집 · " + p.type);
  lines.push("구력: " + p.level);
  lines.push("회비: " + joinFeeText(p.fee));
  if (p.memo) lines.push("메모: " + p.memo);
  if (c && c.lat != null && c.lng != null) {
    lines.push("카카오맵: " + "https://map.kakao.com/link/to/" + encodeURIComponent(c.name) + "," + Number(c.lat).toFixed(6) + "," + Number(c.lng).toFixed(6));
  }
  return lines.join("\n");
}

// ── 상세 시트 ─────────────────────────────────────────────────────────────
const TMAP_STORE_URL = "market://details?id=com.skt.tmap.ku";

function navLinks(c) {
  if (c.lat == null || c.lng == null) return null;
  const lat = Number(c.lat).toFixed(6), lng = Number(c.lng).toFixed(6);
  const enc = encodeURIComponent(c.name);
  const kakaoTo = "https://map.kakao.com/link/to/" + enc + "," + lat + "," + lng;
  const kakaoMap = "https://map.kakao.com/link/map/" + enc + "," + lat + "," + lng;
  const naverWeb = "https://map.naver.com/v5/directions/-/-/-/car?c=" + lng + "," + lat + ",15,0,0,0,dh";
  return {
    lat, lng,
    kakaoTo: kakaoTo,
    kakaoMap: kakaoMap,
    naver: naverWeb,
    tmap: "tmap://route?goalname=" + enc + "&goalx=" + lng + "&goaly=" + lat,
    kakaomap: "kakaomap://route?ep=" + lat + "," + lng + "&by=car",
    naverApp: "nmap://navigation?dlat=" + lat + "&dlng=" + lng + "&dname=" + enc + "&appname=com.seo.swing3d",
    fallback: { tmap: TMAP_STORE_URL, kakaomap: kakaoTo, naver: naverWeb }
  };
}

function buildDetailHTML(c) {
  const d = courtDist(c);
  const n = navLinks(c);
  const warn = (c.note || "").indexOf("⚠") >= 0 || (c.note || "").indexOf("⛔") >= 0;
  const phoneTel = c.phone ? String(c.phone).replace(/[^0-9+]/g, "") : "";
  let h = "";
  h += '<div class="ct-ds-head"><div class="ct-ds-titles">';
  h += '<h2 id="ctDetailTitle" class="ct-ds-title">' + esc(c.name) + '</h2>';
  h += '<p class="ct-ds-sub">' + esc([REGION_NAME[c.region] || "", c.district && c.district !== "-" ? c.district : "", c.neighborhood].filter(Boolean).join(" · ")) +
       (d != null ? ' <span class="ct-ds-dist" data-dist="' + d.toFixed(3) + '">' + distText(d) + '</span>' : '') + '</p></div>';
  h += '<button type="button" class="ct-fav-btn ct-ds-fav" data-fav="' + esc(c.id) + '" aria-pressed="' + (isFav(c.id) ? "true" : "false") + '" aria-label="즐겨찾기">' + STAR_SVG + '</button></div>';
  h += '<div class="ct-badges">' + kindBadge(c) + (isShop(c) ? "" : '<span class="ct-badge">' + typeLabel(c.type) + '</span>') + stateBadge(c) + bookingBadgeHTML(c) + '</div>';

  if (APP_MODE === "mini" && n) {
    h += '<div class="ct-ds-map">' +
      '<iframe src="embed/googlemap/' + n.lat + ',' + n.lng + ',15" style="width:100%;height:220px;border:0" title="' + esc(c.name) + ' 위치 지도" loading="lazy"></iframe>' +
      '<a class="ct-ds-map-link" href="' + esc(n.kakaoMap) + '" target="_blank" rel="noopener noreferrer">카카오맵에서 위치 크게 보기 ›</a>' +
      '</div>';
  }

  if (!isShop(c)) h += bookingPanelHTML(c);

  h += '<dl class="ct-ds-facts">';
  h += '<dt>주소</dt><dd>' + esc(c.address || "미확인") + '</dd>';
  if (isShop(c)) {
    h += '<dt>구분</dt><dd>테니스 용품·스트링(거트) 샵</dd>';
    h += '<dt>공임·요금</dt><dd>' + esc(c.price || "미확인") + '</dd>';
    h += '<dt>영업</dt><dd>' + esc(c.hours || "미확인") + '</dd>';
  } else {
    h += '<dt>코트</dt><dd>' + esc(c.courts_count || "미확인") + (c.type ? " · " + typeLabel(c.type) : "") + '</dd>';
    h += '<dt>요금</dt><dd>' + esc(c.price || "미확인") + '</dd>';
    h += '<dt>운영</dt><dd>' + esc(c.hours || "미확인") + '</dd>';
  }
  if (c.phone) h += '<dt>전화</dt><dd><a href="tel:' + esc(phoneTel) + '">' + esc(c.phone) + '</a></dd>';
  h += '</dl>';
  if (c.note) h += '<p class="ct-ds-note' + (warn ? " warn" : "") + '"><b>' + (isShop(c) ? "참고" : "주의사항 · 휴장") + '</b>' + esc(c.note) + '</p>';
  if (c.tag) h += '<p class="ct-ds-tag">' + esc(c.tag) + '</p>';

  if (c.courts && c.courts.length) {
    h += '<div class="ct-ds-courts"><h3>개별 코트 ' + c.courts.length + '개</h3><div class="ct-court-links">' +
      c.courts.map((x) => '<a href="' + esc(x.url) + '"' + extAttrs() + '>' + esc(x.name) + '<span>상세 열기 ›</span></a>').join("") + '</div></div>';
  }

  const rchs = ruleChannelsForCourt(c);
  if (rchs.length) {
    h += '<details class="ct-ds-rules" id="ctDetailRules"><summary>오픈일·규정 <span class="tiny">' +
      esc(rchs.map((ch) => String(ch.name).split(" (")[0]).join(" · ")) + '</span></summary>' +
      rchs.map(ctRuleArticleHTML).join("") + '</details>';
  }

  h += '<div class="ct-actions ct-ds-actions">';
  if (isShop(c) && c.reserve_url) h += '<a class="ct-btn primary" data-act="reserve" href="' + esc(reserveHref(c)) + '"' + extAttrs() + '>상세·스토어 열기</a>';
  if (c.phone) h += '<a class="ct-btn fill" data-act="call" href="tel:' + esc(phoneTel) + '">전화 ' + esc(c.phone) + '</a>';
  h += '</div>';

  // 2.1: 친구에게 공유 (카톡 등) — 이름·지역/주소·요금/공임·운영시간·예약/상세 링크·카카오맵 길찾기 링크
  h += '<button type="button" class="ct-btn ct-share-btn" id="ctDetailShare" data-share="' + esc(c.id) + '">친구에게 공유 (카톡 등)</button>';

  if (n) {
    h += '<div class="ct-ds-nav"><h3>차로 길안내</h3>';
    if (APP_MODE === "apk") {
      h += '<div class="ct-nav-grid three">' +
        '<a class="ct-nav-btn tmap" data-nav="tmap" data-fallback="' + esc(n.fallback.tmap) + '" href="' + esc(n.tmap) + '">T맵</a>' +
        '<a class="ct-nav-btn kakao" data-nav="kakaomap" data-fallback="' + esc(n.fallback.kakaomap) + '" href="' + esc(n.kakaomap) + '">카카오맵 길찾기</a>' +
        '<a class="ct-nav-btn naver" data-nav="naver" data-fallback="' + esc(n.fallback.naver) + '" href="' + esc(n.naverApp) + '">네이버지도 길찾기</a>' +
        '</div>' +
        '<p class="ct-ds-hint">카카오내비 단독 앱 연동은 카카오 앱키(SDK) 등록이 필요해 카카오맵·T맵·네이버지도 3개를 제공합니다.</p>';
    } else {
      h += '<div class="ct-nav-grid">' +
        '<a class="ct-nav-btn kakao" data-nav="kakaomap" href="' + esc(n.kakaoTo) + '" target="_blank" rel="noopener noreferrer">카카오맵 길찾기</a>' +
        '<a class="ct-nav-btn naver" data-nav="naver" href="' + esc(n.naver) + '" target="_blank" rel="noopener noreferrer">네이버지도 길찾기</a>' +
        '</div>' +
        '<p class="ct-ds-hint">T맵 앱으로 바로 길안내 받기는 안드로이드 앱 ‘스윙 체크(SwingCheck) 2.1’ 코트·샵 찾기에서 열려요.</p>';
    }
    h += '</div>';
  }
  return h;
}

let lastFocus = null;
function openDetail(id) {
  if (!DATA) return false;
  if (typeof window.__v30BeforeOpenDetail === "function") { try { window.__v30BeforeOpenDetail(id); } catch (e) { /* ignore */ } }
  let c = null;
  for (const x of DATA.courts) { if (x.id === id) { c = x; break; } }
  if (!c) return false;
  state.selected = id;
  lastFocus = document.activeElement;
  const sh = $("#ctDetail"), bd = $("#ctDetailBackdrop"), body = $("#ctDetailBody");
  if (!sh || !bd || !body) return false;
  body.innerHTML = buildDetailHTML(c);
  sh.hidden = false; bd.hidden = false;
  document.body.classList.add("ct-sheet-open");
  body.scrollTop = 0;
  ensurePinVisible(c);
  renderMap(state.lastItems);
  const closeBtn = $("#ctDetailClose");
  if (closeBtn) { try { closeBtn.focus({ preventScroll: true }); } catch (e) { closeBtn.focus(); } }
  return true;
}
function closeDetail() {
  const sh = $("#ctDetail"), bd = $("#ctDetailBackdrop");
  if (!sh || sh.hidden) return false;
  sh.hidden = true; bd.hidden = true;
  document.body.classList.remove("ct-sheet-open");
  state.selected = null;
  renderMap(state.lastItems);
  if (lastFocus && lastFocus.focus) { try { lastFocus.focus({ preventScroll: true }); } catch (e) { /* ignore */ } }
  lastFocus = null;
  return true;
}

// ── 위치(내 위치 / 기본 중심점) ───────────────────────────────────────────
function geoMsg(text, strong) {
  const el = state.tab === "shops" ? $("#ctShopGeoMsg") : $("#ctGeoMsg");
  if (!el) return;
  el.hidden = false;
  el.innerHTML = strong ? "<b>" + esc(strong) + "</b> " + esc(text) : esc(text);
}
function applyGeo(lat, lng, kind, label, presetKey, accuracy) {
  state.regionJump = null;
  renderRegionRow();
  state.geo = { lat: lat, lng: lng };
  state.geoKind = kind;
  state.geoAcc = accuracy != null && isFinite(Number(accuracy)) ? Number(accuracy) : null;
  state.geoLabel = label;
  state.presetKey = presetKey || null;
  state.sortNear = true;
  state.shops.sortNear = true;
  // 다른 기준점의 실시간 결과가 잠시라도 섞여 보이지 않게 비우고 새 기준점에서 검색한다.
  kk.searchSeq++;   // 진행 중이던 옛 기준점 검색 결과는 버린다
  kk.liveByTab = { courts: [], coach: [], shops: [] };
  kk.liveStatus = { courts: "", coach: "", shops: "" };
  kk.liveStatus[state.tab] = "주변 검색 중…";
  kk.liveSig = ""; kk.listSig = ""; kk.focusedSig = ""; kk.boundsSig = "";
  if (kk.status === "ready" && kk.map) kk.pendingFocus = true;
  render();
  if (kk.status === "ready") scheduleAreaSearch({ force: true, debounce: 200 });
}
function clearGeo() {
  state.geo = null; state.geoKind = null; state.geoAcc = null; state.presetKey = null; state.geoLabel = "";
  state.sortNear = false; state.shops.sortNear = false;
  document.querySelectorAll("#courtsView .ct-geo-msg").forEach((m) => { m.hidden = true; });
  render();
}function clearCourtQuery() {
  state.courts.q = "";
  const q = $("#ctQ");
  if (q && q.value) q.value = "";
}
function clearAllQueries() {
  state.courts.q = ""; state.shops.q = ""; state.coach.q = "";
  ["#ctRegionQ", "#ctQ", "#ctShopQ", "#coQ"].forEach((id) => { const el = $(id); if (el) el.value = ""; });
}
function setGeoBusy(on) {
  const b = $("#ctMapGeoBtn");
  if (!b) return;
  b.classList.toggle("busy", !!on);
  b.setAttribute("aria-busy", on ? "true" : "false");
}
function requestGeo(opts) {
  const o = opts || {};
  if (!navigator.geolocation) {
    showToast(MY_LOC_TOAST);
    geoMsg("이 기기에서는 위치를 쓸 수 없어요. 기준 위치 칩(수원·화성·동탄·용인)을 골라 주세요.");
    return;
  }
  setGeoBusy(true);
  geoMsg("위치 권한을 허용하면 내 위치를 지도에 파란 점으로 표시하고 가까운 순으로 정렬합니다…");
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      setGeoBusy(false);
      clearAllQueries();
      applyGeo(pos.coords.latitude, pos.coords.longitude, "gps", "내 위치", null, pos.coords.accuracy);
      geoMsg("현재 위치를 지도에 표시하고 가까운 순으로 정렬했습니다. 다시 누르면 위치를 새로 확인합니다.", "내 위치");
    },
    (err) => {
      setGeoBusy(false);
      if (err && err.code === 3) {
        showToast("위치 확인이 늦어지고 있어요 · 잠시 후 다시 눌러 주세요");
        geoMsg("위치를 확인하지 못했습니다. 위 기준 위치(수원·화성·동탄·용인)나 동네·역 검색을 이용해 주세요.");
      } else {
        // 권한 거부·위치 사용 불가 → 조용한 토스트 한 줄
        showToast(MY_LOC_TOAST);
        if (err && err.code === 1) geoMsg("위치 권한이 거부되어 내 위치를 표시하지 못했습니다. 위치 권한을 켜거나 위 기준 위치(수원·화성·동탄·용인)나 동네·역 검색을 이용해 주세요.");
        else geoMsg("위치를 확인하지 못했습니다. 위 기준 위치(수원·화성·동탄·용인)나 동네·역 검색을 이용해 주세요.");
      }
    },
    { enableHighAccuracy: o.fromMap !== false, timeout: 8000, maximumAge: 60000 }
  );
}
function selectBase(key) {
  const b = BASES[key];
  if (!b) return;
  if (state.geoKind === "preset" && state.presetKey === key) { clearCourtQuery(); clearGeo(); return; }
  clearCourtQuery();
  applyGeo(b.lat, b.lng, "preset", b.label + " 기준", key);
  geoMsg(b.label + " 기준점(" + b.note + ")에서 가까운 순으로 정렬했습니다. 다시 누르면 해제됩니다.", b.label + " 기준");
}

// ── 탭·화면 ───────────────────────────────────────────────────────────────
function switchCtTab(name) {
  if (name === "find") name = "courts";
  if (CT_TABS.indexOf(name) < 0) return;
  const sh = $("#ctDetail");
  if (sh && !sh.hidden) closeDetail();
  state.tab = name;
  document.querySelectorAll(".ct-tabs button").forEach((b) => b.setAttribute("aria-selected", b.id === "ctTab-" + name ? "true" : "false"));
  CT_TABS.forEach((n) => {
    const p = document.getElementById("ctPanel-" + n);
    if (p) p.classList.toggle("on", n === name);
  });
  const isFind = isFindTab(name);   // 2026-12-23: 레슨 탭도 같은 카카오맵 + 실시간 검색을 쓴다
  const fb = $("#ctFindBody");
  if (fb) fb.classList.toggle("on", isFind);
  const cb = $("#ctCourtsBody"), sb = $("#ctShopsBody"), kob = $("#ctCoachBody");
  if (cb) cb.hidden = name !== "courts";
  if (sb) sb.hidden = name !== "shops";
  if (kob) kob.hidden = name !== "coach";
  state.liveSelected = null;
  state.selected = null;
  if (isFind && DATA) {
    // 탭마다 지도 핀·목록(확인 + 카카오 실시간 합친 목록)을 그 탭 전용으로 다시 그린다 + 현재(또는 점프한 지역) 화면을 실시간 검색
    render();
    if (kk.status === "ready") scheduleAreaSearch({ force: true, debounce: 300 });
    if (kk.status === "idle") ensureKakao();
  }
  renderLiveList();
  renderRegionRow();
  if (DATA) { renderRules(); renderFavs(); }
}

function bind() {
  document.addEventListener("click", (e) => {
    const tgt = e.target;
    if (tgt && tgt.id === "ctDetailBackdrop") { closeDetail(); return; }
    // 길안내 앱 버튼 → data-fallback 기억
    const navA = tgt && tgt.closest ? tgt.closest("a.ct-nav-btn[data-nav]") : null;
    if (navA) {
      window.__navFallback = { nav: navA.dataset.nav, href: navA.getAttribute("href"), url: navA.getAttribute("data-fallback") || "" };
      return;
    }
    // prompt: 링크 — 앱(WebView)에서는 문구를 복사해 채팅에 붙여넣도록 안내
    const pl = tgt.closest ? tgt.closest("a[href^='prompt:']") : null;
    if (pl && IS_ANDROID_APP) {
      e.preventDefault();
      const text = pl.getAttribute("href").replace(/^prompt:/, "");
      const ok = copyPromptText(text);
      let msg = document.getElementById("ctPromptMsg");
      if (!msg) {
        msg = document.createElement("p");
        msg.id = "ctPromptMsg";
        msg.className = "ct-msg";
        pl.parentNode.appendChild(msg);
      }
      msg.textContent = ok
        ? "요청 문구를 복사했어요. 채팅에 붙여넣어 보내면 알림을 맞춰 드려요."
        : "채팅에 이렇게 보내 주세요: “" + text + "”";
      return;
    }
    const t = tgt.closest ? tgt.closest("button") : null;
    if (t) {
      if (t.dataset.g) {
        const sc = t.dataset.sc || "courts";
        const g = t.dataset.g, v = t.dataset.v;
        if (sc === "join") {
          state.join[g] = v;
          renderJoin();
        } else if (sc === "coach") {
          state.coach[g] = v;
          render();
        } else if (sc === "shops") {
          if (g === "sortNear") {
            state.shops.sortNear = !state.shops.sortNear;
            if (state.shops.sortNear && !refCenter()) geoMsg("내 위치나 지역을 먼저 고르면 가까운 순으로 정렬돼요.");
          } else {
            state.shops[g] = v;
          }
          render();
        } else {
          if (g === "sameDay") state.courts.sameDay = !state.courts.sameDay; else state.courts[g] = v;
          render();
        }
      } else if (t.id === "ctSortBook") {
        state.sortBook = !state.sortBook;
        t.classList.toggle("on", state.sortBook);
        t.setAttribute("aria-pressed", state.sortBook ? "true" : "false");
        kk.listSig = "";
        renderLiveList();
      } else if (t.id === "ctRegionGo") {
        runRegionSearch();
      } else if (t.dataset.liveOpen) {
        kakaoSelectLive(t.dataset.liveOpen, { scroll: false });
      } else if (t.dataset.quick) {
        setShoppingQuery(t.dataset.quick, true);
      } else if (t.id === "shGo") {
        const inp = $("#shQ");
        setShoppingQuery(inp ? inp.value : "", false);
      } else if (t.dataset.jnDel) {
        const id = t.dataset.jnDel;
        joinPosts = (joinPosts || []).filter((p) => p.id !== id);
        joinSave(joinPosts);
        renderJoin();
      } else if (t.dataset.jnJoin) {
        const id = t.dataset.jnJoin;
        const p = (joinPosts || []).find((x) => x.id === id);
        if (p) { p.joined = !p.joined; joinSave(joinPosts); renderJoin(); }
      } else if (t.dataset.coShare) {
        const p = COACH_LIST.find((x) => x.id === t.dataset.coShare);
        if (p) shareText(buildCoachShareText(p), (p.kind === "coach" ? p.name : p.academy));
      } else if (t.dataset.jnShare) {
        const p = (joinPosts || []).find((x) => x.id === t.dataset.jnShare);
        if (p) shareText(buildJoinShareText(p), p.title);
      } else if (t.dataset.share) {
        let c = null;
        for (const x of DATA.courts) { if (x.id === t.dataset.share) { c = x; break; } }
        if (c) shareText(buildCourtShareText(c), c.name);
      } else if (t.id === "jnNewBtn") {
        const form = $("#jnForm");
        if (form) {
          form.hidden = !form.hidden;
          t.setAttribute("aria-expanded", form.hidden ? "false" : "true");
          if (!form.hidden) {
            const first = $("#jnTitle");
            if (first) { try { first.focus({ preventScroll: true }); } catch (e) { /* ignore */ } }
          }
        }
      } else if (t.id === "jnCancel") {
        const form = $("#jnForm");
        if (form) form.hidden = true;
        const btn = $("#jnNewBtn");
        if (btn) btn.setAttribute("aria-expanded", "false");
      } else if (t.dataset.fav) {
        const id = t.dataset.fav;
        setFav(id, !isFav(id));
        t.setAttribute("aria-pressed", isFav(id) ? "true" : "false");
        renderFavs();
        document.querySelectorAll('#courtsView .ct-fav-btn[data-fav="' + id + '"]').forEach((b) => b.setAttribute("aria-pressed", isFav(id) ? "true" : "false"));
        const c = DATA ? DATA.courts.find((x) => x.id === id) : null;
        const activeList = state.tab === "courts" ? $("#ctList") : (state.tab === "shops" ? $("#ctShopList") : null);
        if (activeList && c) {
          const card = activeList.querySelector('.ct-card[data-id="' + id + '"]');
          const b = card ? card.querySelector(".ct-fav-btn") : null;
          if (b) b.setAttribute("aria-pressed", isFav(id) ? "true" : "false");
        }
      } else if (t.dataset.dateMode) {
        booking.mode = t.dataset.dateMode;
        if (booking.mode !== "custom") booking.custom = "";
        syncBookingDate();
        render();
      } else if (t.dataset.timeSlot) {
        booking.time = Number(t.dataset.timeSlot) || 9;
        syncBookingDate();
        render();
      } else if (t.id === "ctIndoorOnly") {
        state.courts.indoorOnly = !state.courts.indoorOnly;
        render();
      } else if (t.dataset.wxRetry) {
        ensureWeather(true);
        renderBookingBar();
      } else if (t.dataset.openMemo) {
        const mc = DATA ? DATA.courts.find((x) => x.id === t.dataset.openMemo) : null;
        if (mc) {
          const info = bookingInfoFor(mc);
          const text = buildOpenMemoText(mc, info);
          const copied = copyPromptText(text);
          saveOpenMemo(mc, info, text);
          document.querySelectorAll('#courtsView [data-open-memo="' + mc.id + '"]').forEach((b) => {
            b.classList.add("on");
            b.textContent = "오픈 알림 저장됨 · 다시 복사";
          });
          showToast(copied ? "오픈 알림 문구를 복사하고 메모에 저장했어요" : "오픈 알림을 메모에 저장했어요 (클립보드 복사는 실패)");
        }
      } else if (t.dataset.pin) {
        openDetail(t.dataset.pin);
      } else if (t.dataset.open) {
        openDetail(t.dataset.open);
      } else if (t.dataset.base) {
        selectBase(t.dataset.base);
      } else if (t.dataset.region) {
        jumpRegion(t.dataset.region);
      } else if (t.dataset.coScroll) {
        scrollCoachCard(t.dataset.coScroll);
      } else if (t.id === "ctGeoBtn" || t.id === "ctShopGeoBtn") {
        requestGeo();
      } else if (t.id === "ctMapGeoBtn") {
        requestGeo({ fromMap: true });
      } else if (t.id === "ctAreaSearchBtn") {
        runAreaSearch({ force: true });
      } else if (t.id === "ctKakaoRetry") {
        kakaoRetry();
      } else if (t.id === "ctFit") {
        state.regionJump = null;
        state.geo = null; state.geoKind = null; state.geoAcc = null; state.presetKey = null; state.geoLabel = "";
        state.sortNear = false; state.shops.sortNear = false;
        kk.focusedSig = ""; kk.listSig = ""; kk.boundsSig = "";
        renderRegionRow();
        render();
        if (kk.status === "ready") scheduleAreaSearch({ force: true, debounce: 500 });
      } else if (t.id === "ctDetailClose") {
        closeDetail();
      } else if (t.getAttribute("role") === "tab" && t.id.indexOf("ctTab-") === 0) {
        switchCtTab(t.id.replace("ctTab-", ""));
      }
      return;
    }
    // 카드 본문(버튼·링크·details 가 아닌 곳)을 누르면 상세 시트 / 실시간 카드는 지도 선택
    const card = tgt.closest ? tgt.closest("#courtsView .ct-card") : null;
    if (card && card.dataset.id) {
      if (tgt.closest("a, details, summary, input, label")) return;
      openDetail(card.dataset.id);
    } else if (card && card.dataset.liveId) {
      if (tgt.closest("a, details, summary, input, label")) return;
      kakaoSelectLive(card.dataset.liveId, { scroll: false });
    }
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" || e.key === "Esc") {
      const sh = $("#ctDetail");
      if (sh && !sh.hidden) closeDetail();
    }
  });
  const q = $("#ctQ");
  let locateTimer = 0;
  if (q) {
    q.addEventListener("input", (e) => {
      const val = e.target.value.trim();
      state.courts.q = val;
      const hub = findPlaceHub(val);
      if (hub) {
        const label = hub.name + " 기준";
        if (!(state.geoKind === "hub" && state.geoLabel === label)) applyGeo(hub.lat, hub.lng, "hub", label, null);
        else render();
        geoMsg(hub.name + " 기준 좌표로 가까운 순 정렬했습니다.", hub.name + " 기준");
      } else if (state.geoKind === "hub") {
        clearGeo();
      } else {
        render();
      }
      // 전국 도시·동네 검색: 확인 코트와 글자가 안 맞으면(예: 부산 해운대) 카카오로 위치를 찾아 지도를 옮긴다.
      clearTimeout(locateTimer);
      if (val.length >= 2 && !hub && (!state.lastItems || state.lastItems.length === 0)) {
        locateTimer = setTimeout(() => { locateAndSearch(val); }, 700);
      }
    });
    q.addEventListener("keydown", (e) => {
      if (e.key !== "Enter") return;
      e.preventDefault();
      const val = e.target.value.trim();
      if (!val) return;
      const hub = findPlaceHub(val);
      if (hub) { applyGeo(hub.lat, hub.lng, "hub", hub.name + " 기준", null); return; }
      locateAndSearch(val);
    });
  }
  // 2026-12-23: 지역 검색칸 — 칩과 같은 이름은 바로 이동(디바운스), 나머지는 Enter/검색 버튼으로 카카오 장소 검색
  const rq = $("#ctRegionQ");
  if (rq) {
    let typeTimer = 0;
    rq.addEventListener("input", () => {
      clearTimeout(typeTimer);
      const val = rq.value.trim();
      if (!val) return;
      typeTimer = setTimeout(() => {
        const ex = resolveRegionQuery(val);
        if (ex) jumpRegionTo(ex);
      }, 500);
    });
    rq.addEventListener("keydown", (e) => {
      if (e.key !== "Enter") return;
      e.preventDefault();
      runRegionSearch();
    });
  }
  const dp = $("#ctDatePick");
  if (dp) {
    const onDate = (e) => {
      const v = e.target.value;
      if (!v) return;
      booking.mode = "custom";
      booking.custom = v;
      syncBookingDate();
      render();
    };
    dp.addEventListener("change", onDate);
    dp.addEventListener("input", onDate);
  }
  const sq = $("#ctShopQ");
  if (sq) {
    sq.addEventListener("input", (e) => { state.shops.q = e.target.value.trim(); render(); });
    sq.addEventListener("keydown", (e) => {
      if (e.key !== "Enter") return;
      e.preventDefault();
      const val = e.target.value.trim();
      if (val && (!state.lastItems || state.lastItems.length === 0)) locateAndSearch(val);
    });
  }
  const cq = $("#coQ");
  if (cq) {
    cq.addEventListener("input", (e) => { state.coach.q = e.target.value.trim(); render(); });
    cq.addEventListener("keydown", (e) => {
      if (e.key !== "Enter") return;
      e.preventDefault();
      const val = e.target.value.trim();
      if (val && state.lastItems.length === 0) locateAndSearch(val);
    });
  }
  const shq = $("#shQ");
  if (shq) {
    shq.addEventListener("input", (e) => setShoppingQuery(e.target.value, false));
    shq.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); setShoppingQuery(e.target.value, false); } });
  }
  const jf = $("#jnForm");
  if (jf) jf.addEventListener("submit", (e) => { e.preventDefault(); joinAddFromForm(); });
  window.addEventListener("resize", () => {
    if (DATA && isFindTab(state.tab)) renderMap(state.lastItems);
  });
}

function scrollCoachCard(id) {
  if (!id) return;
  const card = document.querySelector('#coList .co-card[data-co="' + id + '"]');
  if (!card) return;
  try { card.scrollIntoView({ block: "center", behavior: "smooth" }); } catch (e) { card.scrollIntoView(); }
  card.classList.add("co-flash");
  setTimeout(() => { try { card.classList.remove("co-flash"); } catch (e) { /* ignore */ } }, 1200);
}

function showView(name) {
  // 3.0: 화면 전환은 v30.js(하단 4탭 + 분석 세그먼트)가 맡는다. 기존 호출은 그쪽으로 위임한다.
  if (window.__v30 && window.__v30.showMainTab) {
    if (name === "courts") window.__v30.showMainTab("courts");
    else if (name === "match") { window.__v30.showMainTab("analyze"); window.__v30.showAnalyzeSeg("match"); }
    else { window.__v30.showMainTab("analyze"); window.__v30.showAnalyzeSeg("swing"); }
  }
}

async function init() {
  bind();
  try {
    if (APP_MODE === "mini" && window.__COURTS_DATA__) {
      DATA = window.__COURTS_DATA__;
    } else {
      const res = await fetch("./courts.json", { cache: "no-store" });
      if (!res.ok) throw new Error("courts.json " + res.status);
      DATA = await res.json();
    }
    buildGeo();
    joinPosts = joinLoad();
    state.ready = true;
    // 지도는 카카오맵 단독 — 코트·예약 탭을 실제로 열 때 SDK를 읽는다
    renderRegionRow();
    render();
    renderCoach();
    if ($("#shResults")) renderShopping();
    if ($("#jnList")) renderJoin();
  } catch (e) {
    const listEl = $("#ctList");
    if (listEl) listEl.innerHTML = '<div class="ct-empty"><p>코트 목록을 읽지 못했어요</p><p class="ct-sub">' + esc(e && e.message ? e.message : e) + '</p></div>';
  }
}

init();

// 검증용 훅(화면에는 보이지 않음)
window.__courtsTest = {
  state: () => ({
    ready: state.ready, view: state.view || "swing", tab: state.tab, total: DATA ? DATA.courts.length : 0,
    filtered: state.lastItems ? state.lastItems.length : 0,
    sortBook: state.sortBook,
    geo: state.geo, geoKind: state.geoKind, geoAcc: state.geoAcc, geoLabel: state.geoLabel, presetKey: state.presetKey, sortNear: state.sortNear,
    regionJump: state.regionJump ? Object.assign({}, state.regionJump) : null,
    selected: state.selected, liveSelected: state.liveSelected,
    courts: Object.assign({}, state.courts), shops: Object.assign({}, state.shops),
    coach: Object.assign({}, state.coach),
    join: Object.assign({}, state.join), shopping: Object.assign({}, state.shopping),
    booking: { mode: booking.mode, custom: booking.custom, dateStr: booking.dateStr, time: Number(booking.time) },
    weather: wxSlot(), wxKey: wx.key, wxStatus: wx.status, wxError: wx.error,
    favKeys: Object.keys(localStorage).filter((k) => k.indexOf(FAV_PREFIX) === 0).sort()
  }),
  setBookingDate: (dateStr) => { booking.mode = "custom"; booking.custom = dateStr; syncBookingDate(); render(); return booking.dateStr; },
  setBookingMode: (mode) => { booking.mode = mode; if (mode !== "custom") booking.custom = ""; syncBookingDate(); render(); return booking.dateStr; },
  setBookingTime: (hour) => { booking.time = Number(hour) || 9; syncBookingDate(); render(); return booking.time; },
  bookingInfo: (id, dateStr, nowMs) => {
    const c = DATA ? DATA.courts.find((x) => x.id === id) : null;
    if (!c) return null;
    const info = bookingInfoFor(c, dateStr, nowMs != null ? new Date(nowMs) : new Date());
    return Object.assign({}, info, {
      openDate: info.openDate ? info.openDate.toISOString() : null,
      openDateLabel: info.openLabel || "",
      reserveLabel: info.reserveLabel || "",
      badgeText: info.badgeText || ""
    });
  },
  wxSlot: () => wxSlot(),
  wxRaw: () => ({ key: wx.key, status: wx.status, error: wx.error, fetchedAt: wx.fetchedAt, fromCache: wx.fromCache }),
  ensureWeather: (force) => { ensureWeather(!!force); return wxSlot(); },
  retryWeather: () => { ensureWeather(true); renderBookingBar(); },
  findPlaceHub: (q) => findPlaceHub(q),
  placeHubs: () => PLACE_HUBS.map((h) => Object.assign({}, h)),
  openMemos: () => loadOpenMemos(),
  clearOpenMemos: () => { try { localStorage.removeItem(OPEN_MEMO_KEY); } catch (e) { /* ignore */ } },
  showView: (typeof showView === "function" ? showView : null),
  switchCtTab, render, renderMap: () => renderMap(state.lastItems || []),
  jumpRegion, locateAndSearch, renderRegionRow,
  lessonItems: () => lessonItems().map((x) => Object.assign({}, x)),
  regionJumps: () => REGION_JUMPS.map((x) => Object.assign({}, x)),
  renderJoin, renderShopping, renderCoach, setShoppingQuery, joinAddFromForm,
  openDetail, closeDetail, selectBase, requestGeo, clearGeo,
  kakaoRetry, runAreaSearch, scheduleAreaSearch, kakaoSelectLive,
  mapMode: () => (kk.status === "ready" ? "kakao" : kk.status),
  kakao: () => ({
    status: kk.status, error: kk.error, hasMap: !!kk.map,
    markers: kk.overlays ? kk.overlays.size : 0,
    liveMarkers: kk.liveOverlays ? kk.liveOverlays.size : 0,
    selected: state.selected, liveSelected: state.liveSelected,
    itemsSig: kk.itemsSig, liveSig: kk.liveSig,
    infoShown: !!(kk.info && kk.info.getMap && kk.info.getMap()),
    infoClass: (document.querySelector("#ctKakao .ct-kk-info") || {}).className || "",
    errShown: !!(document.getElementById("ctKakaoErr") && !document.getElementById("ctKakaoErr").hidden),
    boxHidden: !!(document.getElementById("ctKakao") || {}).hidden,
    mapClass: (document.getElementById("ctMap") || {}).className || "",
    meShown: !!(kk.me && kk.me.getMap && kk.me.getMap()),
    meKind: (kk.meEl && kk.meEl.className) || "",
    meCircleShown: !!(kk.meCircle && kk.meCircle.getMap && kk.meCircle.getMap()),
    placesReady: !!kk.places,
    searching: kk.searching,
    center: (() => { try { const c = kk.map && kk.map.getCenter(); return c ? { lat: c.getLat(), lng: c.getLng() } : null; } catch (e) { return null; } })(),
    level: (() => { try { return kk.map && typeof kk.map.getLevel === "function" ? kk.map.getLevel() : null; } catch (e) { return null; } })(),
    liveByTab: { courts: (kk.liveByTab.courts || []).length, coach: (kk.liveByTab.coach || []).length, shops: (kk.liveByTab.shops || []).length }
  }),
  live: () => ({
    tab: state.tab, status: kk.liveStatus[state.tab] || "",
    items: (kk.liveByTab[state.tab] || []).map((l) => Object.assign({}, l)),
    searching: kk.searching, lastSearch: Object.assign({}, kk.lastSearch),
    overlays: kk.liveOverlays ? kk.liveOverlays.size : 0
  }),
  kakaoSelect, kakaoFitAll, activateKakao,
  joinPosts: () => (joinPosts || []).slice(),
  coachList: () => COACH_LIST.slice(),
  buildCoachShareText: (id) => { const p = COACH_LIST.find((x) => x.id === id); return p ? buildCoachShareText(p) : null; },
  shoppingLinks: (q) => shoppingLinks(q),
  share: () => lastShare,
  shareText,
  buildCourtShareText: (id) => { const c = (DATA.courts || []).find((x) => x.id === id); return c ? buildCourtShareText(c) : null; },
  buildJoinShareText: (id) => { const p = (joinPosts || []).find((x) => x.id === id); return p ? buildJoinShareText(p) : null; },
  navFallback: () => window.__navFallback || null,
  layouts: () => {
    const vp = document.querySelectorAll("#ctKakao .ct-pin.kk-pin.verified");
    const vl = document.querySelectorAll("#ctKakao .ct-pin.kk-pin.verified.lesson");
    const lp = document.querySelectorAll("#ctKakao .ct-pin.kk-pin.live");
    const ll = document.querySelectorAll("#ctKakao .ct-pin.kk-pin.live.live-lesson");
    const me = document.getElementById("ctKakaoMe");
    return {
      pins: vp.length, pinsVisible: vp.length, verifiedLessonPins: vl.length,
      livePins: lp.length, livePinsVisible: lp.length, liveLessonPins: ll.length,
      meVisible: !!(me && kk.me && kk.me.getMap && kk.me.getMap()),
      liveCards: document.querySelectorAll("#courtsView .ct-live-card").length,
      cards: document.querySelectorAll("#courtsView #ctList > .ct-card, #courtsView #ctShopList > .ct-card, #courtsView #coList > .ct-card, #courtsView #coList > .co-card").length,
      tierSeps: document.querySelectorAll("#courtsView .ct-tier-sep").length,
      regionChips: document.querySelectorAll("#ctRegionRow .ct-region-chip").length,
      sheetOpen: !!(document.getElementById("ctDetail") && !document.getElementById("ctDetail").hidden)
    };
  },
  // 2026-12-23: 지금 화면 목록의 순서 그대로(카드 이름·티어·거리·실시간 여부)를 돌려준다 — 지역 범위·정렬 검증용.
  visibleList: () => {
    const tab = state.tab;
    const root = tab === "courts" ? "#ctList" : (tab === "shops" ? "#ctShopList" : "#coList");
    const out = [];
    let tier = "";
    document.querySelectorAll(root + " > .ct-tier-sep, " + root + " > .ct-card, " + root + " > .co-card").forEach((el) => {
      if (el.classList.contains("ct-tier-sep")) { tier = el.textContent.trim(); return; }
      const nm = el.querySelector(".ct-card-title, .co-name");
      const sub = el.querySelector(".ct-card-sub, .co-sub");
      const dist = el.querySelector(".ct-badge.dist");
      const book = el.querySelector(".ct-badge.book");
      out.push({
        live: !!el.dataset.liveId, name: nm ? nm.textContent.trim() : "", sub: sub ? sub.textContent.trim() : "",
        dist: dist ? dist.textContent.trim() : "", distKm: dist && dist.dataset.dist ? Number(dist.dataset.dist) : null,
        tier: tier, book: book ? book.textContent.trim() : ""
      });
    });
    return out;
  },
  regionScope: () => $("#ctRegionScope") ? $("#ctRegionScope").textContent : "",
  // 2026-12-23: 지역 판정 검증용 훅 — 검색어 토큰이 주소의 행정구역과 맞는지.
  regionCheck: (label, addr, road) => placeInRegionTokens(addr, road || "", "", parseRegionTokens(label)),
  geoTokens: (q, comp) => tokensFromGeocoder(q, comp),
  regionInfo: () => { const s = regionSectionInfo(); return s ? { label: s.label, tokens: s.tokens.map((t) => Object.assign({}, t)) } : null; }
};
