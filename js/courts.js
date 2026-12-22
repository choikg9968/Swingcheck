// 스윙 체크 2.1 — 코트·샵 분리 + 조인 + 쇼핑·구매 + 친구 공유
//  · 서브 탭 6개: 코트 찾기 | 용품·스트링 | 조인 | 쇼핑·구매 | 오픈일·규정 | 즐겨찾기
//  · 코트 찾기: 57개 코트 전용 (검색·지역/공공·민간/실내·루프탑·실외/당일 예약 가능, 지도 핀 57개만)
//  · 용품·스트링: 22개 샵 전용 (독립 검색·지역·가까운 순, 지도 핀 22개 주황 + 내 위치 빨강)
//  · 조인: 로컬 프로토타입(localStorage) — 실제 매칭은 서버·로그인 연동 필요
//  · 쇼핑·구매: 검증된 쇼핑몰(네이버쇼핑·다나와·테니스메트로·스포닥·맥시몰) 검색 링크 바로가기
//  · 상세 시트·조인 모집글에 "친구에게 공유 (카톡 등)" — Android 네이티브(SwingShare) → navigator.share → 클립보드 복사 순 폴백
// 간편 지도는 외부 요청 0. 실제 지도를 탭했을 때만 https://a.tile.openstreetmap.fr/hot/{z}/{x}/{y}.png 파스텔(HOT) 타일을 읽는다(API 키 불필요).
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
const CT_TABS = ["courts", "coach", "shops"]; // 3.0: 코트 | 레슨·코치 | 샵·스트링 (조인·쇼핑 제거, 규정→코트 상세, 즐겨찾기→마이)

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
    if (c) { wx.status = "ok"; wx.data = c.data; wx.fetchedAt = Number(c.fetchedAt); wx.fromCache = true; wx.error = ""; return; }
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
  }).catch((err) => {
    if (wx.key !== myKey || seq !== wxReqSeq) return;
    wx.status = "error"; wx.data = null; wx.fetchedAt = 0; wx.fromCache = false; wx.error = String((err && err.message) || err);
    if (state.tab === "courts") renderCourtsPanel(); else renderBookingBar();
  });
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
  return {
    status: status, kind: "public", openDate: openDate, openLabel: openLabel, badgeText: badgeText,
    reserveLabel: "예약 페이지 열기", loginNote: loginNoteFor(c, ds), shortLogin: shortLoginFor(c, ds),
    detailLines: detailLines, note: note, channelName: channelName
  };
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
  if (c.reserve_url) lines.push("예약 페이지: " + c.reserve_url);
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
  geo: null, geoKind: null, presetKey: null, geoLabel: "",
  sortNear: false, selected: null,
  lastItems: [], mapPending: false,
  mapMode: "simple"   // 1.9: "simple"(오프라인 SVG, 기본) | "osm"(실제 도로 지도, APK 전용)
};

// 2.0: 실제 도로 지도(OSM 파스텔/HOT) 슬리피 맵 상태 — Web Mercator
const OSM_TILE_URLS = [
  "https://a.tile.openstreetmap.fr/hot/{z}/{x}/{y}.png",
  "https://b.tile.openstreetmap.fr/hot/{z}/{x}/{y}.png"
];
const OSM_TILE_URL = OSM_TILE_URLS[0];
const OSM_ATTRIB = "© OpenStreetMap contributors, Tiles style by Humanitarian OpenStreetMap Team";
function osmTileUrl(z, x, y) {
  const u = OSM_TILE_URLS[(x + y) % OSM_TILE_URLS.length];
  return u.replace("{z}", z).replace("{x}", x).replace("{y}", y);
}
const OSM_MIN_Z = 10, OSM_MAX_Z = 17;
const osm = {
  z: 10, lat: 37.228, lng: 127.07, init: false, geoCentered: false,
  tileZ: null, tileEls: {}, tilesReq: 0, tilesLoaded: 0, tilesFailed: 0,
  errShown: false, raf: 0, lastDragAt: 0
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
let BOUNDS = null;  // { minX, maxX, minY, maxY, cx, cy, w, h }
let HULLS = {};     // region -> [[x,y],...]
let REGLABEL = {};  // region -> { x, y }
const mapView = { cx: 0, cy: 0, span: 60, initialized: false };

function esc(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function isFav(id) { return localStorage.getItem(FAV_PREFIX + id) === "1"; }
function setFav(id, on) { try { localStorage.setItem(FAV_PREFIX + id, on ? "1" : "0"); } catch (e) { /* 저장 불가 */ } }
function typeLabel(t) { return t === "indoor" ? "실내" : (t === "rooftop" ? "루프탑" : (t === "shop" ? "매장" : "실외")); }
function isShop(c) { return c.kind === "shop"; }
function kindLabel(c) { return c.kind === "public" ? "공공" : (c.kind === "shop" ? "용품·스트링" : "민간"); }
function kindBadge(c) {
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
function extAttrs() { return APP_MODE === "mini" ? ' target="_blank" rel="noopener"' : ""; }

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
function courtDist(c) {
  if (!state.geo || c.lat == null || c.lng == null) return null;
  return haversine(state.geo.lat, state.geo.lng, c.lat, c.lng);
}
function byNear(a, b) {
  const da = courtDist(a), db = courtDist(b);
  return (da == null ? 1e9 : da) - (db == null ? 1e9 : db);
}
function activeItems() {
  if (!DATA) return [];
  if (state.tab === "shops") {
    let items = DATA.courts.filter(shopMatches);
    if (state.shops.sortNear && state.geo) items = items.slice().sort(byNear);
    return items;
  }
  let items = DATA.courts.filter(courtMatches);
  const bad = isBadWeather();
  if (state.courts.indoorOnly && bad) items = items.filter((c) => c.type === "indoor");
  if (bad) {
    // 2.9: 우천·강풍이면 실내 코트를 먼저, 같은 그룹 안에서는 기준 위치 가까운 순/기존 순서 유지
    const order = new Map();
    items.forEach((c, i) => order.set(c.id, i));
    items = items.slice().sort((a, b) => {
      const ia = a.type === "indoor" ? 0 : 1, ib = b.type === "indoor" ? 0 : 1;
      if (ia !== ib) return ia - ib;
      if (state.sortNear && state.geo) { const d = byNear(a, b); if (d) return d; }
      return order.get(a.id) - order.get(b.id);
    });
  } else if (state.sortNear && state.geo) {
    items = items.slice().sort(byNear);
  }
  return items;
}

// ── 지도 지오메트리 ────────────────────────────────────────────────────────
function convexHull(pts) {
  const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [];
  for (const q of p) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
  const up = [];
  for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
  lo.pop(); up.pop(); return lo.concat(up);
}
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
  const xs = Object.keys(PINS).map((k) => PINS[k].x), ys = Object.keys(PINS).map((k) => PINS[k].y);
  const minX = Math.min.apply(null, xs), maxX = Math.max.apply(null, xs);
  const minY = Math.min.apply(null, ys), maxY = Math.max.apply(null, ys);
  BOUNDS = { minX, maxX, minY, maxY, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2, w: maxX - minX, h: maxY - minY };
  HULLS = {}; REGLABEL = {};
  ["suwon", "hwaseong", "yongin"].forEach((reg) => {
    const ids = cs.filter((c) => c.region === reg).map((c) => c.id);
    const rp = ids.map((id) => [PINS[id].x, PINS[id].y]);
    if (!rp.length) return;
    const hull = convexHull(rp);
    HULLS[reg] = hull;
    const hp = hull.length ? hull : rp;
    REGLABEL[reg] = {
      x: hp.reduce((s, p) => s + p[0], 0) / hp.length,
      y: hp.reduce((s, p) => s + p[1], 0) / hp.length
    };
  });
}

function mapBox() {
  const el = $("#ctMap");
  if (!el) return { W: 0, H: 0 };
  return { W: el.clientWidth, H: el.clientHeight };
}
// 2.1: items를 주면 그 핀들만 감싸게 맞춘다(코트 57 / 샵 22 각각의 전체 보기)
function boundsOf(items) {
  if (!items || !items.length) return BOUNDS;
  const ps = items.map((c) => PINS[c.id]).filter(Boolean);
  if (!ps.length) return BOUNDS;
  const minX = Math.min.apply(null, ps.map((p) => p.x)), maxX = Math.max.apply(null, ps.map((p) => p.x));
  const minY = Math.min.apply(null, ps.map((p) => p.y)), maxY = Math.max.apply(null, ps.map((p) => p.y));
  return { minX, maxX, minY, maxY, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2, w: maxX - minX, h: maxY - minY };
}
function fitAll(items) {
  const { W, H } = mapBox();
  if (W < 10 || H < 10) return;
  const b = boundsOf(items);
  if (!b) return;
  const aspect = W / H, pad = 1.14;
  const spanW = Math.max(b.w * pad, b.h * pad * aspect);
  mapView.cx = b.cx; mapView.cy = b.cy;
  mapView.span = Math.max(3, Math.min(120, spanW));
}
function viewRect() {
  const { W, H } = mapBox();
  const spanH = mapView.span * H / Math.max(1, W);
  return { left: mapView.cx - mapView.span / 2, top: mapView.cy - spanH / 2, spanW: mapView.span, spanH, W, H };
}
function toScreen(x, y, vb) {
  return { px: (x - vb.left) / vb.spanW * vb.W, py: (y - vb.top) / vb.spanH * vb.H };
}
function pinchClass(c) {
  if (c.booking_state === "unavailable") return "off";
  if (c.kind === "shop") return "shop";   // 2.0: 용품·스트링 샵 = 주황(#ea580c)
  if (c.kind === "private") return "private";
  return "public";
}

let simpleRaf = 0;
function scheduleSimpleRender() {
  if (simpleRaf) return;
  simpleRaf = requestAnimationFrame(() => { simpleRaf = 0; if (state.mapMode !== "osm") renderMapSimple(state.lastItems || []); });
}
function simpleZoomAt(factor, sx, sy) {
  const { W, H } = mapBox();
  if (W < 10 || H < 10) return;
  if (!mapView.initialized) fitAll(state.lastItems);
  const vb = viewRect();
  const newSpan = Math.max(1.5, Math.min(120, vb.spanW * factor));
  const newSpanH = newSpan * H / Math.max(1, W);
  const wx = vb.left + sx * vb.spanW / W, wy = vb.top + sy * vb.spanH / H;
  mapView.cx = wx + (W / 2 - sx) * newSpan / W;
  mapView.cy = wy + (H / 2 - sy) * newSpanH / H;
  mapView.span = newSpan;
  mapView.initialized = true;
}
function osmZoomAt(factor, sx, sy) {
  const map = $("#ctMap");
  if (!map) return;
  const W = map.clientWidth, H = map.clientHeight;
  if (W < 10 || H < 10) return;
  const z0 = osm.z;
  const z1 = Math.max(OSM_MIN_Z, Math.min(OSM_MAX_Z, Math.round(z0 + Math.log(factor) / Math.LN2)));
  const wx = mercX(osm.lng, z0) - W / 2 + sx, wy = mercY(osm.lat, z0) - H / 2 + sy;
  const lng = invMercX(wx, z0), lat = invMercY(wy, z0);
  osm.z = z1;
  osm.lng = invMercX(mercX(lng, z1) - sx + W / 2, z1);
  osm.lat = Math.max(-85, Math.min(85, invMercY(mercY(lat, z1) - sy + H / 2, z1)));
  osm.init = true;
}
function zoomMap(f) {
  if (state.mapMode === "kakao" && kk.map) {
    const lv = kk.map.getLevel();
    kk.map.setLevel(Math.max(1, Math.min(14, lv + (f >= 1 ? -1 : 1))), { animate: false });
    return;
  }
  const { W, H } = mapBox();
  if (W < 10 || H < 10) return;
  if (state.mapMode === "osm") { osmZoomAt(f, W / 2, H / 2); renderOsm(state.lastItems || []); return; }
  simpleZoomAt(1 / f, W / 2, H / 2);
  renderMapSimple(state.lastItems || []);
}
function centerOnGeo(span) {
  if (!state.geo) return;
  const p = proj(state.geo.lat, state.geo.lng);
  mapView.cx = p.x; mapView.cy = p.y;
  if (span) mapView.span = span;
  mapView.initialized = true;
}
function nearestCourtKm(g) {
  let best = Infinity;
  const pool = state.tab === "shops" ? DATA.courts.filter(isShop) : DATA.courts.filter((c) => !isShop(c));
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
function focusAroundGeo() {
  if (!state.geo) return;
  const near = nearestCourtKm(state.geo);
  if (near <= 25) {
    const { W, H } = mapBox();
    const aspect = W / Math.max(1, H);
    let span = near < 1 ? 8 : 12;
    if (aspect > 1.5) span = span * aspect * 0.75;
    centerOnGeo(span);
  } else { fitAll(state.lastItems); mapView.initialized = true; }
}
function ensurePinVisible(c) {
  if (state.mapMode === "kakao" && kk.map) {
    const pos = kakaoPos(c);
    if (pos) kk.map.panTo(pos);
    return;
  }
  const p = PINS[c.id]; if (!p) return;
  const { W, H } = mapBox(); if (W < 10) return;
  const spanH = mapView.span * H / W;
  const l = mapView.cx - mapView.span / 2, t = mapView.cy - spanH / 2;
  const mx = 0.14 * mapView.span, my = 0.14 * spanH;
  if (p.x < l + mx || p.x > l + mapView.span - mx || p.y < t + my || p.y > t + spanH - my) {
    mapView.cx = p.x; mapView.cy = p.y;
  }
}

// ── 웹 PWA: 카카오맵 JS SDK (코트·예약 탭) ─────────────────────────────────
// · 활성 조건: Kakao Developers 앱 '스윙체크'(ID 1706519) 플랫폼 → Web 도메인에
//   https://choikg9968.github.io 등록 후. 미등록이면 SDK가 401을 돌려준다.
// · 도메인 미등록(401) · 오프라인 · 차단 시: 조용한 1줄 배너 + 기존 OSM 파스텔 지도로 폴백.
const KAKAO_JS_KEY = "c69d361f5f5e76519c75f9a795a235e0";
const KAKAO_SDK_SRC = "https://dapi.kakao.com/v2/maps/sdk.js?appkey=" + KAKAO_JS_KEY + "&autoload=false";
const KAKAO_FALLBACK_MSG = "카카오맵 도메인 등록 후 활성화됩니다 · 현재 기본 지도 표시";
const kk = {
  status: "idle",        // idle | loading | ready | failed
  error: "",
  map: null,
  overlays: new Map(),   // court id -> { overlay, btn }
  info: null,            // 선택 코트 안내 CustomOverlay
  me: null,              // 내 위치(기준점) CustomOverlay
  itemsSig: "",
  focusedSig: "",
  pendingFocus: false
};

function kakaoBanner(text, show) {
  const el = $("#ctKakaoBanner");
  if (!el) return;
  if (show && text) { el.textContent = text; el.hidden = false; }
  else { el.hidden = true; el.textContent = ""; }
}

function loadKakaoMaps() {
  return new Promise((resolve, reject) => {
    if (window.kakao && window.kakao.maps && typeof window.kakao.maps.load === "function") { resolve(); return; }
    let settled = false;
    const done = (fn, arg) => { if (settled) return; settled = true; clearTimeout(timer); fn(arg); };
    const timer = setTimeout(() => done(reject, new Error("카카오맵 SDK 시간 초과")), 7000);
    const sc = document.createElement("script");
    sc.src = KAKAO_SDK_SRC;
    sc.async = true;
    sc.setAttribute("data-kakao-sdk", "1");
    sc.onload = () => {
      if (!(window.kakao && window.kakao.maps && typeof window.kakao.maps.load === "function")) {
        done(reject, new Error("카카오맵 SDK 객체 없음")); return;
      }
      try {
        window.kakao.maps.load(() => done(resolve));
      } catch (e) { done(reject, e); }
    };
    sc.onerror = () => done(reject, new Error("카카오맵 SDK 로드 실패 (도메인 미등록 401 포함)"));
    document.head.appendChild(sc);
  });
}

function kakaoPos(c) {
  if (!window.kakao || !kakao.maps) return null;
  const ll = osmCourtLL(c);
  return ll ? new kakao.maps.LatLng(ll.lat, ll.lng) : null;
}

function kkPinClass(c, sel) {
  return "ct-pin kk-pin " + pinchClass(c) + (c.id === sel ? " sel" : "");
}

function ensureKakao() {
  if (kk.status !== "idle") return;
  const v = $("#courtsView");
  if (!v || v.hidden) return;            // 코트·예약 탭을 실제로 열었을 때만 SDK를 읽는다
  if (state.tab !== "courts" && state.tab !== "shops") return;
  activateKakao();
}

function activateKakao() {
  if (kk.status === "loading" || kk.status === "ready") return;
  kk.status = "loading";
  kk.error = "";
  loadKakaoMaps().then(() => {
    try {
      const box = $("#ctKakao");
      if (!box) throw new Error("카카오맵 컨테이너 없음");
      box.hidden = false;
      box.innerHTML = "";
      kk.map = new kakao.maps.Map(box, {
        center: new kakao.maps.LatLng(GEO.lat0, GEO.lng0),
        level: 8
      });
      const meEl = document.createElement("div");
      meEl.className = "ct-map-me ct-kk-me";
      meEl.id = "ctKakaoMe";
      meEl.innerHTML = "<i></i>";
      kk.me = new kakao.maps.CustomOverlay({ position: new kakao.maps.LatLng(GEO.lat0, GEO.lng0), content: meEl, xAnchor: 0.5, yAnchor: 0.5, zIndex: 4 });
      kk.status = "ready";
      kk.itemsSig = "";
      kk.focusedSig = "";
      state.mapMode = "kakao";
      const mapEl = $("#ctMap");
      if (mapEl) mapEl.classList.add("kakao-on");
      const mm = $("#ctMapMode");
      if (mm) mm.hidden = true;
      const osmEl = $("#ctOsm");
      if (osmEl) osmEl.hidden = true;
      kakaoBanner("", false);
      renderKakao(state.lastItems || []);
    } catch (e) {
      kakaoFail(e);
    }
  }).catch((e) => kakaoFail(e));
}

function kakaoFail(err) {
  kk.status = "failed";
  kk.error = String((err && err.message) || err || "");
  kk.map = null;
  const mapEl = $("#ctMap");
  if (mapEl) mapEl.classList.remove("kakao-on");
  const box = $("#ctKakao");
  if (box) { box.hidden = true; box.innerHTML = ""; }
  if (state.mapMode !== "osm") setMapMode("osm");
  kakaoBanner(KAKAO_FALLBACK_MSG, true);
  if (state.tab === "courts" || state.tab === "shops") renderOsm(state.lastItems || []);
}

function kakaoFitAll(items) {
  if (!kk.map || !window.kakao || !kakao.maps.LatLngBounds) return;
  const b = new kakao.maps.LatLngBounds();
  let n = 0;
  (items && items.length ? items : (DATA ? DATA.courts : [])).forEach((c) => {
    const ll = osmCourtLL(c);
    if (!ll) return;
    b.extend(new kakao.maps.LatLng(ll.lat, ll.lng)); n++;
  });
  if (n) kk.map.fitBounds(b);
}

function kakaoRenderMe() {
  if (!kk.map || !kk.me) return;
  if (!state.geo) { kk.me.setMap(null); return; }
  const pos = new kakao.maps.LatLng(state.geo.lat, state.geo.lng);
  kk.me.setPosition(pos);
  kk.me.setMap(kk.map);
}

function kakaoHideInfo() {
  if (kk.info) kk.info.setMap(null);
}

function kakaoShowInfo(c) {
  if (!kk.map || !window.kakao) return;
  const p = kakaoPos(c);
  if (!p) return;
  const n = navLinks(c);
  const d = courtDist(c);
  const sub = [kindLabel(c), isShop(c) ? "" : typeLabel(c), REGION_NAME[c.region] || "", d != null ? distText(d) : ""].filter(Boolean).join(" · ");
  const el = document.createElement("div");
  el.className = "ct-kk-info";
  el.innerHTML = "<b>" + esc(c.name) + "</b>" +
    '<span class="ct-kk-sub">' + esc(sub) + "</span>" +
    '<div class="ct-kk-actions">' +
      (n ? '<a class="ct-kk-nav" href="' + esc(n.kakaoTo) + '" target="_blank" rel="noopener">카카오맵 길찾기 ›</a>' : "") +
      '<button type="button" class="ct-kk-detail" data-open="' + esc(c.id) + '">상세' + (isShop(c) ? "·스토어" : "·예약") + "</button>" +
    "</div>";
  if (!kk.info) {
    kk.info = new kakao.maps.CustomOverlay({ position: p, content: el, xAnchor: 0.5, yAnchor: 1, zIndex: 10 });
    kk.info.setMap(kk.map);
  } else {
    kk.info.setPosition(p);
    kk.info.setContent(el);
    kk.info.setMap(kk.map);
  }
}

function kakaoSelect(id, opts) {
  state.selected = id;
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

function renderKakao(items) {
  if (!kk.map || !window.kakao) return false;
  if (state.tab !== "courts" && state.tab !== "shops") return false;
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
  const selItem = sel ? items.find((c) => c.id === sel) : null;
  if (selItem) kakaoShowInfo(selItem); else kakaoHideInfo();

  // 첫 렌더 · 탭/필터 변경 · 기준 위치 변경 → 시야 맞춤
  const fitSig = state.tab + "|" + items.map((c) => c.id).join(",");
  if (kk.pendingFocus && state.geo) {
    kk.pendingFocus = false;
    kk.focusedSig = fitSig;
    const near = nearestCourtKm(state.geo);
    kk.map.setLevel(near < 1.5 ? 4 : (near < 6 ? 6 : 8), { animate: false });
    kk.map.setCenter(new kakao.maps.LatLng(state.geo.lat, state.geo.lng));
  } else if (kk.focusedSig !== fitSig) {
    kk.focusedSig = fitSig;
    if (state.geo) {
      const near = nearestCourtKm(state.geo);
      kk.map.setLevel(near < 1.5 ? 4 : (near < 6 ? 6 : 8), { animate: false });
      kk.map.setCenter(new kakao.maps.LatLng(state.geo.lat, state.geo.lng));
    } else {
      kakaoFitAll(items);
    }
  }
  kakaoRenderMe();

  const mc = $("#ctMapCount");
  if (mc) {
    const nearOn = state.tab === "shops" ? state.shops.sortNear : state.sortNear;
    mc.textContent = "핀 " + items.filter((c) => osmCourtLL(c)).length + "곳" + (nearOn && state.geo ? " · 가까운 순(" + state.geoLabel + ")" : "") + " · 카카오맵";
  }
  return true;
}

function renderMap(items) {
  if (!DATA || !BOUNDS || !items) return;
  if (state.tab !== "courts" && state.tab !== "shops") return;
  if (state.mapMode === "kakao") return renderKakao(items);
  ensureKakao();
  if (state.mapMode === "osm") return renderOsm(items);
  return renderMapSimple(items);
}

function renderMapSimple(items) {
  const map = $("#ctMap"), svg = $("#ctMapSvg"), pinsEl = $("#ctMapPins");
  if (!map || !svg || !pinsEl) return;
  const W = map.clientWidth, H = map.clientHeight;
  if (W < 10 || H < 10) { state.mapPending = true; return; }
  state.mapPending = false;
  if (!mapView.initialized) { fitAll(items); mapView.initialized = true; }
  const vb = viewRect();
  svg.setAttribute("viewBox", [vb.left, vb.top, vb.spanW, vb.spanH].map((v) => v.toFixed(4)).join(" "));
  svg.setAttribute("preserveAspectRatio", "xMidYMid meet");
  const pxPerKm = W / vb.spanW;
  const unit = vb.spanW / W;
  const sel = state.selected;

  // 1) 격자
  let s = '<rect class="ct-map-bg" x="' + vb.left.toFixed(3) + '" y="' + vb.top.toFixed(3) + '" width="' + vb.spanW.toFixed(3) + '" height="' + vb.spanH.toFixed(3) + '"></rect>';
  const nw = unproj(vb.left, vb.top), se = unproj(vb.left + vb.spanW, vb.top + vb.spanH);
  const step = vb.spanW > 35 ? 0.05 : (vb.spanW > 14 ? 0.02 : 0.01);
  for (let la = Math.ceil(se.lat / step) * step; la <= nw.lat; la += step) {
    const y = proj(la, GEO.lng0).y;
    s += '<line class="ct-map-grid" x1="' + vb.left.toFixed(3) + '" x2="' + (vb.left + vb.spanW).toFixed(3) + '" y1="' + y.toFixed(3) + '" y2="' + y.toFixed(3) + '"></line>';
  }
  for (let lo = Math.ceil(nw.lng / step) * step; lo <= se.lng; lo += step) {
    const x = proj(GEO.lat0, lo).x;
    s += '<line class="ct-map-grid" y1="' + vb.top.toFixed(3) + '" y2="' + (vb.top + vb.spanH).toFixed(3) + '" x1="' + x.toFixed(3) + '" x2="' + x.toFixed(3) + '"></line>';
  }
  // 2) 권역 볼록껍질 + 라벨
  ["suwon", "hwaseong", "yongin"].forEach((reg) => {
    const hull = HULLS[reg];
    if (!hull || hull.length < 3) return;
    s += '<polygon class="ct-map-hull ct-hull-' + reg + '" points="' + hull.map((p) => p[0].toFixed(2) + "," + p[1].toFixed(2)).join(" ") + '"></polygon>';
  });
  ["suwon", "hwaseong", "yongin"].forEach((reg) => {
    const q = REGLABEL[reg]; if (!q) return;
    s += '<text class="ct-map-reg" x="' + q.x.toFixed(2) + '" y="' + q.y.toFixed(2) + '" font-size="' + (15 * unit).toFixed(3) + '" text-anchor="middle">' + REGION_NAME[reg] + '</text>';
  });
  // 3) 내 위치 기준 거리 동심원
  if (state.geo) {
    const g = proj(state.geo.lat, state.geo.lng);
    [1, 3, 5, 10].forEach((r) => {
      if (r * pxPerKm < 10) return;
      s += '<circle class="ct-map-ring" cx="' + g.x.toFixed(3) + '" cy="' + g.y.toFixed(3) + '" r="' + r + '" fill="none"></circle>';
      const lx = g.x + r * 0.7071 + 0.05, ly = g.y - r * 0.7071 - 0.06;
      s += '<text class="ct-map-ring-label" x="' + lx.toFixed(3) + '" y="' + ly.toFixed(3) + '" font-size="' + (10 * unit).toFixed(3) + '">' + r + 'km</text>';
    });
  }
  svg.innerHTML = s;

  // 4) 핀 (현재 탭의 필터 결과만)
  let pHtml = "";
  for (const c of items) {
    const p = PINS[c.id]; if (!p) continue;
    const sc = toScreen(p.x, p.y, vb);
    const off = sc.px < 0 || sc.px > W || sc.py < 0 || sc.py > H;
    const d = courtDist(c);
    const baseZ = d != null ? Math.max(10, 900 - Math.round(d * 10)) : 100;
    const z = c.id === sel ? 2000 : baseZ;
    const cls = "ct-pin " + pinchClass(c) + (c.id === sel ? " sel" : "");
    pHtml += '<button type="button" class="' + cls + '" data-pin="' + esc(c.id) + '"' +
      (off ? ' hidden' : '') +
      (d != null ? ' data-dist="' + d.toFixed(3) + '"' : "") +
      ' style="left:' + sc.px.toFixed(1) + 'px;top:' + sc.py.toFixed(1) + 'px;z-index:' + z + '"' +
      ' aria-pressed="' + (c.id === sel) + '" aria-label="' + esc(c.name) + (d != null ? " · " + distText(d) : "") + '"><i></i></button>';
  }
  pinsEl.innerHTML = pHtml;

  // 5) 내 위치(또는 기준점) 빨간 점(#e11d48)
  const me = $("#ctMapMe"), meLab = $("#ctMapMeLabel");
  if (state.geo && me && meLab) {
    const gp = proj(state.geo.lat, state.geo.lng);
    const sc = toScreen(gp.x, gp.y, vb);
    if (sc.px < -8 || sc.px > W + 8 || sc.py < -8 || sc.py > H + 8) { me.hidden = true; meLab.hidden = true; }
    else {
      me.hidden = false; me.dataset.kind = state.geoKind || "";
      me.style.left = sc.px.toFixed(1) + "px"; me.style.top = sc.py.toFixed(1) + "px";
      const lx = Math.max(44, Math.min(W - 44, sc.px)), ly = Math.min(H - 8, sc.py + 12);
      meLab.hidden = false; meLab.style.left = lx.toFixed(1) + "px"; meLab.style.top = ly.toFixed(1) + "px";
      meLab.textContent = state.geoLabel || "내 위치";
    }
  } else if (me) { me.hidden = true; if (meLab) meLab.hidden = true; }

  // 6) 선택된 핀 라벨
  const lab = $("#ctMapLabel");
  if (lab) {
    let c = null;
    if (sel) { for (const x of items) { if (x.id === sel) { c = x; break; } } }
    const p = c ? PINS[c.id] : null;
    if (c && p) {
      const sc = toScreen(p.x, p.y, vb);
      if (sc.px < 0 || sc.px > W || sc.py < 0 || sc.py > H) lab.hidden = true;
      else {
        const d = courtDist(c);
        const lx = Math.max(82, Math.min(W - 82, sc.px));
        const ly = Math.max(30, sc.py - 18);
        lab.hidden = false;
        lab.style.left = lx.toFixed(1) + "px"; lab.style.top = ly.toFixed(1) + "px";
        lab.textContent = c.name + (d != null ? " · " + distText(d) : "");
      }
    } else lab.hidden = true;
  }

  // 7) 축척
  const sb = $("#ctMapScale");
  if (sb) {
    const nice = [0.1, 0.2, 0.5, 1, 2, 3, 5, 10, 20, 30, 50];
    let pick = nice[0];
    for (const n of nice) { if (n * pxPerKm <= 92) pick = n; }
    sb.innerHTML = '<i style="width:' + (pick * pxPerKm).toFixed(1) + 'px"></i><span>' + pick + ' km</span>';
  }
  // 8) 지도 머리말 개수
  const mc = $("#ctMapCount");
  if (mc) {
    const nearOn = state.tab === "shops" ? state.shops.sortNear : state.sortNear;
    mc.textContent = "핀 " + items.filter((c) => PINS[c.id]).length + "곳" + (nearOn && state.geo ? " · 가까운 순(" + state.geoLabel + ")" : "");
  }
  return true;
}

// ── 1.9: 실제 도로 지도(OpenStreetMap) 슬리피 맵 ──────────────────────────
function mercX(lng, z) { return (lng + 180) / 360 * 256 * Math.pow(2, z); }
function mercY(lat, z) {
  const s = Math.sin(Math.max(-85.0511, Math.min(85.0511, lat)) * Math.PI / 180);
  return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * 256 * Math.pow(2, z);
}
function invMercX(x, z) { return x / (256 * Math.pow(2, z)) * 360 - 180; }
function invMercY(y, z) {
  const n = Math.PI - 2 * Math.PI * y / (256 * Math.pow(2, z));
  return 180 / Math.PI * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
}
function osmMetersPerPx(lat, z) { return 156543.03392 * Math.cos(lat * Math.PI / 180) / Math.pow(2, z); }
function osmCourtLL(c) {
  const p = PINS[c.id];
  if (p) return unproj(p.x, p.y);
  return c.lat != null && c.lng != null ? { lat: c.lat, lng: c.lng } : null;
}
function osmBoundsOf(items) {
  const cs = (items && items.length ? items : DATA.courts);
  let minLat = 90, maxLat = -90, minLng = 180, maxLng = -180, n = 0;
  cs.forEach((c) => {
    const ll = osmCourtLL(c); if (!ll) return;
    n++; minLat = Math.min(minLat, ll.lat); maxLat = Math.max(maxLat, ll.lat);
    minLng = Math.min(minLng, ll.lng); maxLng = Math.max(maxLng, ll.lng);
  });
  if (!n) return null;
  return { minLat: minLat, maxLat: maxLat, minLng: minLng, maxLng: maxLng };
}
function osmFitAll(items) {
  const { W, H } = mapBox();
  const b = osmBoundsOf(items);
  if (W < 10 || H < 10 || !b) return;
  let z = OSM_MAX_Z;
  for (; z >= OSM_MIN_Z; z--) {
    const x0 = mercX(b.minLng, z), x1 = mercX(b.maxLng, z);
    const y0 = mercY(b.maxLat, z), y1 = mercY(b.minLat, z);
    if ((x1 - x0) <= W * 0.86 && (y1 - y0) <= H * 0.86) break;
  }
  osm.z = Math.max(OSM_MIN_Z, Math.min(OSM_MAX_Z, z));
  osm.lat = (b.minLat + b.maxLat) / 2;
  osm.lng = (b.minLng + b.maxLng) / 2;
}
function osmFocusAroundGeo() {
  if (!state.geo) return false;
  const near = nearestCourtKm(state.geo);
  if (near > 25) return false;
  const { W } = mapBox();
  if (W < 10) return false;
  const targetM = Math.max(2500, Math.min(20000, near * 1000 * 4.5));
  let z = OSM_MAX_Z;
  for (; z > OSM_MIN_Z; z--) {
    if (W * osmMetersPerPx(state.geo.lat, z) >= targetM) break;
  }
  osm.z = Math.max(OSM_MIN_Z, Math.min(OSM_MAX_Z, z));
  osm.lat = state.geo.lat; osm.lng = state.geo.lng;
  return true;
}
function osmZoom(f) {
  const z = Math.round(osm.z + Math.log(f) / Math.LN2);
  osm.z = Math.max(OSM_MIN_Z, Math.min(OSM_MAX_Z, z));
  scheduleOsmRender();
}
function scheduleOsmRender() {
  if (osm.raf) return;
  osm.raf = requestAnimationFrame(() => { osm.raf = 0; if (state.mapMode === "osm") renderOsm(state.lastItems || []); });
}
function osmShowError(show) {
  const err = $("#ctOsmErr");
  if (!err) return;
  err.hidden = !show;
  osm.errShown = !!show;
}
function osmTileState() {
  const pending = osm.tilesReq - osm.tilesLoaded - osm.tilesFailed;
  osmShowError(osm.tilesReq > 0 && osm.tilesLoaded === 0 && osm.tilesFailed > 0 && pending <= 0);
}
function osmDrawTiles(W, H, left, top) {
  const box = $("#ctOsmTiles"); if (!box) return;
  const z = osm.z;
  if (osm.tileZ !== z) { box.innerHTML = ""; osm.tileEls = {}; osm.tileZ = z; osm.tilesReq = 0; osm.tilesLoaded = 0; osm.tilesFailed = 0; osmShowError(false); }
  const n = Math.pow(2, z);
  const x0 = Math.floor(left / 256), x1 = Math.floor((left + W - 1) / 256);
  const y0 = Math.max(0, Math.floor(top / 256)), y1 = Math.min(n - 1, Math.floor((top + H - 1) / 256));
  const keep = {};
  for (let ty = y0; ty <= y1; ty++) {
    for (let tx = x0; tx <= x1; tx++) {
      const wx = ((tx % n) + n) % n;
      const key = z + "/" + wx + "/" + ty;
      keep[key] = true;
      let img = osm.tileEls[key];
      if (!img) {
        img = document.createElement("img");
        img.className = "ct-osm-tile"; img.alt = ""; img.draggable = false; img.decoding = "async";
        img.setAttribute("data-tile", key);
        osm.tilesReq++;
        img.onload = () => { osm.tilesLoaded++; img.dataset.ok = "1"; osmTileState(); };
        img.onerror = () => { osm.tilesFailed++; img.dataset.ok = "0"; osmTileState(); };
        img.src = osmTileUrl(z, wx, ty);
        box.appendChild(img);
        osm.tileEls[key] = img;
      }
      img.style.left = (tx * 256 - left).toFixed(1) + "px";
      img.style.top = (ty * 256 - top).toFixed(1) + "px";
    }
  }
  Object.keys(osm.tileEls).forEach((k) => {
    if (keep[k]) return;
    const im = osm.tileEls[k];
    if (im.parentNode) im.parentNode.removeChild(im);
    delete osm.tileEls[k];
  });
  osmTileState();
}
function renderOsm(items) {
  if (!DATA || !BOUNDS || !items) return false;
  const map = $("#ctMap"), osmEl = $("#ctOsm");
  if (!map || !osmEl) return false;
  const W = map.clientWidth, H = map.clientHeight;
  if (W < 10 || H < 10) { state.mapPending = true; return false; }
  state.mapPending = false;
  if (!osm.init) { if (!osmFocusAroundGeo()) osmFitAll(items); osm.init = true; if (state.geo) osm.geoCentered = true; }
  const z = osm.z;
  const cx = mercX(osm.lng, z), cy = mercY(osm.lat, z);
  const left = cx - W / 2, top = cy - H / 2;
  osmDrawTiles(W, H, left, top);
  const toXY = (lat, lng) => ({ x: mercX(lng, z) - left, y: mercY(lat, z) - top });
  const sel = state.selected;

  // 핀 (현재 탭의 필터 결과만 — 코트 탭 57 / 샵 탭 22)
  let pHtml = "";
  for (const c of items) {
    const ll = osmCourtLL(c); if (!ll) continue;
    const xy = toXY(ll.lat, ll.lng);
    const off = xy.x < -14 || xy.x > W + 14 || xy.y < -14 || xy.y > H + 14;
    const d = courtDist(c);
    const baseZ = d != null ? Math.max(10, 900 - Math.round(d * 10)) : 100;
    const cls = "ct-pin " + pinchClass(c) + (c.id === sel ? " sel" : "");
    pHtml += '<button type="button" class="' + cls + '" data-pin="' + esc(c.id) + '"' + (off ? " hidden" : "") +
      (d != null ? ' data-dist="' + d.toFixed(3) + '"' : "") +
      ' style="left:' + xy.x.toFixed(1) + "px;top:" + xy.y.toFixed(1) + "px;z-index:" + (c.id === sel ? 2000 : baseZ) + '"' +
      ' aria-pressed="' + (c.id === sel) + '" aria-label="' + esc(c.name) + (d != null ? " · " + distText(d) : "") + '"><i></i></button>';
  }
  const pinsEl = $("#ctOsmPins");
  if (pinsEl) pinsEl.innerHTML = pHtml;

  // 내 위치(또는 기준점) — 빨간 점(#e11d48)
  const me = $("#ctOsmMe"), meLab = $("#ctOsmMeLabel");
  if (state.geo && me && meLab) {
    const xy = toXY(state.geo.lat, state.geo.lng);
    if (xy.x < -10 || xy.x > W + 10 || xy.y < -10 || xy.y > H + 10) { me.hidden = true; meLab.hidden = true; }
    else {
      me.hidden = false; me.dataset.kind = state.geoKind || "";
      me.style.left = xy.x.toFixed(1) + "px"; me.style.top = xy.y.toFixed(1) + "px";
      const lx = Math.max(44, Math.min(W - 44, xy.x)), ly = Math.min(H - 8, xy.y + 12);
      meLab.hidden = false; meLab.style.left = lx.toFixed(1) + "px"; meLab.style.top = ly.toFixed(1) + "px";
      meLab.textContent = state.geoLabel || "내 위치";
    }
  } else if (me) { me.hidden = true; if (meLab) meLab.hidden = true; }

  // 선택 핀 라벨
  const lab = $("#ctOsmLabel");
  if (lab) {
    let c = null;
    if (sel) { for (const x of items) { if (x.id === sel) { c = x; break; } } }
    const ll = c ? osmCourtLL(c) : null;
    if (c && ll) {
      const xy = toXY(ll.lat, ll.lng);
      if (xy.x < 0 || xy.x > W || xy.y < 0 || xy.y > H) lab.hidden = true;
      else {
        const d = courtDist(c);
        lab.hidden = false;
        lab.style.left = Math.max(82, Math.min(W - 82, xy.x)).toFixed(1) + "px";
        lab.style.top = Math.max(30, xy.y - 18).toFixed(1) + "px";
        lab.textContent = c.name + (d != null ? " · " + distText(d) : "");
      }
    } else lab.hidden = true;
  }

  // 축척
  const sb = $("#ctMapScale");
  if (sb) {
    const mpp = osmMetersPerPx(osm.lat, z);
    const niceM = [10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000];
    let pick = niceM[0];
    for (const n of niceM) { if (n / mpp <= 92) pick = n; }
    sb.innerHTML = '<i style="width:' + (pick / mpp).toFixed(1) + 'px"></i><span>' + (pick >= 1000 ? (pick / 1000) + " km" : pick + " m") + '</span>';
  }
  const mc = $("#ctMapCount");
  if (mc) {
    const nearOn = state.tab === "shops" ? state.shops.sortNear : state.sortNear;
    mc.textContent = "핀 " + items.filter((c) => PINS[c.id]).length + "곳" + (nearOn && state.geo ? " · 가까운 순(" + state.geoLabel + ")" : "") + " · 실제 도로 지도(OSM)";
  }
  return true;
}
function setMapMode(mode) {
  if (mode !== "osm" || APP_MODE !== "apk") mode = "simple";
  state.mapMode = mode;
  const map = $("#ctMap");
  if (map) map.classList.toggle("osm", mode === "osm");
  const osmEl = $("#ctOsm");
  if (osmEl) osmEl.hidden = mode !== "osm";
  document.querySelectorAll("#ctMapMode button").forEach((b) => b.setAttribute("aria-pressed", b.dataset.mapmode === mode ? "true" : "false"));
  if (mode === "osm" && DATA) {
    if (!osm.init) { if (!osmFocusAroundGeo()) osmFitAll(state.lastItems); osm.init = true; if (state.geo) osm.geoCentered = true; }
    renderOsm(state.lastItems || []);
  } else if (DATA) {
    renderMapSimple(state.lastItems || []);
  }
  return state.mapMode;
}
function osmRetry() {
  const box = $("#ctOsmTiles"); if (box) box.innerHTML = "";
  osm.tileEls = {}; osm.tileZ = null; osm.tilesReq = 0; osm.tilesLoaded = 0; osm.tilesFailed = 0; osmShowError(false);
  renderOsm(state.lastItems || []);
}
function bindOsmDrag() { /* 1.9: 통합 제스처 엔진(bindMapGestures)으로 대체 */ }

// ── 1.9: 지도 손 제스처(간편·실제 지도 공통) ───────────────────────────────
const DRAG_TAP_PX = 8;
const gest = { pts: new Map(), mode: null, start: null, moved: false, suppressClick: false };

function gestStart() {
  const map = $("#ctMap");
  if (!map) return;
  const W = map.clientWidth, H = map.clientHeight;
  if (W < 10 || H < 10) return;
  const rect = map.getBoundingClientRect();
  const pts = Array.from(gest.pts.values());
  const isOsm = state.mapMode === "osm";
  if (pts.length === 1) {
    if (state.mapMode !== "osm" && !mapView.initialized) fitAll(state.lastItems);
    gest.mode = "pan";
    gest.start = {
      x: pts[0].x, y: pts[0].y,
      cx: mapView.cx, cy: mapView.cy, span: mapView.span, spanInit: mapView.initialized,
      lat: osm.lat, lng: osm.lng, z: osm.z
    };
  } else if (pts.length >= 2) {
    const a = pts[0], b = pts[1];
    const mx = (a.x + b.x) / 2 - rect.left, my = (a.y + b.y) / 2 - rect.top;
    const d = Math.hypot(a.x - b.x, a.y - b.y) || 1;
    let anchor;
    if (isOsm) {
      const wx = mercX(osm.lng, osm.z) - W / 2 + mx, wy = mercY(osm.lat, osm.z) - H / 2 + my;
      anchor = { lng: invMercX(wx, osm.z), lat: invMercY(wy, osm.z) };
    } else {
      if (!mapView.initialized) fitAll(state.lastItems);
      const vb = viewRect();
      anchor = { x: vb.left + mx * vb.spanW / W, y: vb.top + my * vb.spanH / H };
    }
    gest.mode = "pinch";
    gest.moved = true;
    gest.start = { d0: d, z0: osm.z, span0: mapView.span, anchor: anchor };
  }
}
function gestDown(e) {
  if ((state.tab !== "courts" && state.tab !== "shops") || state.view === "swing") return;
  if (state.mapMode === "kakao") return;   // 카카오맵은 자체 드래그·핀치·휠을 쓴다
  if (e.pointerType === "mouse" && e.button !== 0) return;
  gest.suppressClick = false;
  const t = e.target;
  if (t && t.closest && t.closest(".ct-map-ctrl, .ct-osm-err")) return;
  if (state.mapMode !== "osm" && t && t.closest && t.closest(".ct-osm")) return;
  gest.pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (gest.pts.size > 2) return;
  gestStart();
}
function gestMove(e) {
  if (!gest.pts.has(e.pointerId) || !gest.start) return;
  gest.pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
  const map = $("#ctMap"); if (!map) return;
  const W = map.clientWidth, H = map.clientHeight;
  if (W < 10 || H < 10) return;
  const isOsm = state.mapMode === "osm";
  const pts = Array.from(gest.pts.values());
  const st = gest.start;
  if (gest.mode === "pan" && pts.length === 1) {
    const dx = pts[0].x - st.x, dy = pts[0].y - st.y;
    if (!gest.moved && Math.hypot(dx, dy) <= DRAG_TAP_PX) return;
    gest.moved = true;
    map.classList.add("dragging");
    if (isOsm) {
      osm.lng = invMercX(mercX(st.lng, st.z) - dx, st.z);
      osm.lat = Math.max(-85, Math.min(85, invMercY(mercY(st.lat, st.z) - dy, st.z)));
      osm.init = true;
      scheduleOsmRender();
    } else {
      if (!st.spanInit) { fitAll(state.lastItems); }
      const spanH = st.span * H / Math.max(1, W);
      mapView.cx = st.cx - dx * st.span / W;
      mapView.cy = st.cy - dy * spanH / H;
      mapView.span = st.span;
      mapView.initialized = true;
      scheduleSimpleRender();
    }
  } else if (gest.mode === "pinch" && pts.length >= 2) {
    const rect = map.getBoundingClientRect();
    const a = pts[0], b = pts[1];
    const mx = (a.x + b.x) / 2 - rect.left, my = (a.y + b.y) / 2 - rect.top;
    const d = Math.hypot(a.x - b.x, a.y - b.y) || 1;
    if (isOsm) {
      const factor = d / st.d0;
      const z1 = Math.max(OSM_MIN_Z, Math.min(OSM_MAX_Z, Math.round(st.z0 + Math.log(factor) / Math.LN2)));
      osm.z = z1;
      osm.lng = invMercX(mercX(st.anchor.lng, z1) - mx + W / 2, z1);
      osm.lat = Math.max(-85, Math.min(85, invMercY(mercY(st.anchor.lat, z1) - my + H / 2, z1)));
      osm.init = true;
      scheduleOsmRender();
    } else {
      const newSpan = Math.max(1.5, Math.min(120, st.span0 * st.d0 / d));
      const newSpanH = newSpan * H / Math.max(1, W);
      mapView.cx = st.anchor.x + (W / 2 - mx) * newSpan / W;
      mapView.cy = st.anchor.y + (H / 2 - my) * newSpanH / H;
      mapView.span = newSpan;
      mapView.initialized = true;
      scheduleSimpleRender();
    }
  }
}
function gestUp(e) {
  if (!gest.pts.has(e.pointerId)) return;
  gest.pts.delete(e.pointerId);
  const map = $("#ctMap");
  if (gest.pts.size === 0) {
    if (gest.moved) gest.suppressClick = true;
    gest.mode = null; gest.start = null; gest.moved = false;
    if (map) map.classList.remove("dragging");
  } else {
    gestStart();
    if (gest.moved) gest.suppressClick = true;
  }
}
function bindMapGestures() {
  const map = $("#ctMap");
  if (!map) return;
  map.addEventListener("pointerdown", gestDown);
  window.addEventListener("pointermove", gestMove);
  window.addEventListener("pointerup", gestUp);
  window.addEventListener("pointercancel", gestUp);
  map.addEventListener("click", (e) => {
    if (gest.suppressClick) { e.stopPropagation(); e.preventDefault(); gest.suppressClick = false; }
  }, true);
  map.addEventListener("wheel", (e) => {
    if (state.tab !== "courts" && state.tab !== "shops") return;
    if (state.mapMode === "kakao") return;
    e.preventDefault();
    const r = map.getBoundingClientRect();
    const sx = e.clientX - r.left, sy = e.clientY - r.top;
    const f = e.deltaY < 0 ? 1.5 : 1 / 1.5;
    if (state.mapMode === "osm") { osmZoomAt(f, sx, sy); scheduleOsmRender(); }
    else { simpleZoomAt(1 / f, sx, sy); scheduleSimpleRender(); }
  }, { passive: false });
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
  return '<a class="ct-btn primary" data-act="reserve" href="' + esc(c.reserve_url) + '"' + extAttrs() + '>' + esc(info.reserveLabel) + '</a>';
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
    if (c.reserve_url) h += '<p class="ct-book-hint">예약 페이지: <a href="' + esc(c.reserve_url) + '"' + extAttrs() + ' style="text-decoration:underline">미리 보기 ›</a></p>';
  } else if (info.status === "open") {
    h += '<span class="ct-badge green">' + (c.kind === "private" ? "상시·업체별 예약" : '예약 가능' + (info.openLabel ? ' · 오픈일 ' + esc(info.openLabel) + ' 지남' : '')) + '</span>';
    (info.detailLines || []).forEach((l) => { h += '<p class="ct-book-detail">' + esc(l) + '</p>'; });
    if (info.note) h += '<p class="ct-book-detail">' + esc(info.note) + '</p>';
    if (c.reserve_url) h += '<a class="ct-btn primary" data-act="reserve" href="' + esc(c.reserve_url) + '"' + extAttrs() + '>' + esc(info.reserveLabel) + '</a>';
    h += '<p class="ct-book-hint">' + esc(info.loginNote) + '</p>';
  } else if (info.status === "unknown") {
    h += '<span class="ct-badge amber">ℹ 공유누리 전환 · 오픈일 미확인</span>';
    (info.detailLines || []).forEach((l) => { h += '<p class="ct-book-detail">' + esc(l) + '</p>'; });
    if (info.note) h += '<p class="ct-book-detail">' + esc(info.note) + '</p>';
    if (c.reserve_url) h += '<a class="ct-btn primary" data-act="reserve" href="' + esc(c.reserve_url) + '"' + extAttrs() + '>예약 페이지 열기</a>';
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
    '<p class="ct-card-sub">' + esc([c.district && c.district !== "-" ? c.district : "", c.neighborhood].filter(Boolean).join(" · ")) + '</p></div>' +
    '<button type="button" class="ct-fav-btn" data-fav="' + esc(c.id) + '" aria-pressed="' + (fav ? "true" : "false") + '" aria-label="즐겨찾기">' + STAR_SVG + '</button></div>' +
    '<div class="ct-badges">' + distBadge + kindBadge(c) +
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
  const countEl = $("#ctCount");
  if (countEl) {
    let countSuffix = state.sortNear && state.geo ? " · 가까운 순(" + state.geoLabel + ")" : "";
    if (isBadWeather()) countSuffix += " · 우천/강풍 실내 우선" + (state.courts.indoorOnly ? " (실내만)" : "");
    countEl.textContent = "표시 " + items.length + "곳 / 전체 " + total + "곳" + countSuffix;
  }
  const listEl = $("#ctList");
  if (listEl) listEl.innerHTML = items.length ? items.map(cardHTML).join("") : '<div class="ct-empty"><p>조건에 맞는 코트가 없습니다</p><p class="ct-sub">검색어를 줄이거나 필터를 “전체”로 바꿔 보세요.</p></div>';
  const title = $("#ctMapTitle");
  if (title) title.textContent = "코트 지도";
  const legend = $("#ctMapLegend");
  if (legend) legend.innerHTML = '<span class="ct-leg-item public">🟢 공공</span><span class="ct-leg-item private">🔵 민간</span><span class="ct-leg-item off">⚪ 예약불가</span><span class="ct-leg-item me">🔴 내 위치</span>' +
    '<span class="ct-map-tip">핀을 누르면 상세·길안내가 열려요 · 손가락으로 드래그해 이동, 두 손가락으로 확대·축소 · 전체로 코트 ' + total + '곳 전체 보기</span>';
  renderMap(items);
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
  const countEl = $("#ctShopCount");
  if (countEl) countEl.textContent = "표시 " + items.length + "곳 / 전체 " + total + "곳" + (state.shops.sortNear && state.geo ? " · 가까운 순(" + state.geoLabel + ")" : "");
  const listEl = $("#ctShopList");
  if (listEl) listEl.innerHTML = items.length ? items.map(cardHTML).join("") : '<div class="ct-empty"><p>조건에 맞는 용품·스트링 샵이 없습니다</p><p class="ct-sub">검색어를 줄이거나 지역을 “전체”로 바꿔 보세요.</p></div>';
  const title = $("#ctMapTitle");
  if (title) title.textContent = "용품·스트링 샵 지도";
  const legend = $("#ctMapLegend");
  if (legend) legend.innerHTML = '<span class="ct-leg-item shop">🟠 용품·스트링</span><span class="ct-leg-item me">🔴 내 위치</span>' +
    '<span class="ct-map-tip">핀을 누르면 상세·길안내가 열려요 · 손가락으로 드래그해 이동, 두 손가락으로 확대·축소 · 전체로 용품·스트링 샵 ' + total + '곳 전체 보기</span>';
  renderMap(items);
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
      '<div class="ct-recs">' + recs.map((c) => '<a class="ct-rec" href="' + esc(c.reserve_url) + '"' + extAttrs() + '>' + esc(c.name) + '<span>추천 ›</span></a>').join("") + '</div></div>';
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
        '<a class="sh-mall" data-mall="' + esc(l.id) + '" href="' + esc(l.href) + '">' +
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
function coachCardHTML(p) {
  const c = coachCourt(p);
  const isCoach = p.kind === "coach";
  const title = isCoach ? p.name : p.academy;
  const sub = isCoach ? (p.academy + " · " + p.role) : ("소속 코치진(실명 미확인) · " + p.role);
  const avatar = esc(title.replace(/^\(/, "").slice(0, 1));
  const phoneTel = p.phone ? String(p.phone).replace(/[^0-9+]/g, "") : "";
  let h = '<article class="co-card ' + (isCoach ? "coach" : "academy") + '" data-co="' + esc(p.id) + '">';
  h += '<div class="co-head"><span class="co-avatar" aria-hidden="true">' + avatar + '</span>' +
    '<div class="co-titles"><h3 class="co-name">' + esc(title) + '</h3><p class="co-sub">' + esc(sub) + '</p></div>' +
    '<span class="co-region">' + esc(REGION_NAME[p.region] || "") + '</span></div>';
  h += '<dl class="co-facts">';
  h += '<dt>' + (isCoach ? "소속" : "구분") + '</dt><dd>' + esc(isCoach ? p.academy + " · " + p.role : p.role) + '</dd>';
  h += '<dt>지역</dt><dd>' + esc((REGION_NAME[p.region] || "") + " · " + p.area) + '</dd>';
  h += '<dt>레슨</dt><dd>' + esc(p.lesson || "미확인") + '</dd>';
  h += '<dt>요금</dt><dd>' + esc(p.fee || "미확인") + '</dd>';
  h += '<dt>운영</dt><dd>' + esc(p.hours || "미확인") + '</dd>';
  h += '<dt>경력·자격</dt><dd>' + esc(p.credential || "미확인") + '</dd>';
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
    h += '<a class="co-btn co-map-link" href="' + esc("https://map.kakao.com/link/search/" + encodeURIComponent(p.academy)) + '">카카오맵에서 위치 보기</a>';
  }
  h += '<button type="button" class="co-btn co-share-btn" data-co-share="' + esc(p.id) + '">카톡·친구 공유</button>';
  h += '</div></article>';
  return h;
}
function renderCoach() {
  const chipsEl = $("#coChips");
  if (chipsEl) {
    const s = state.coach;
    chipsEl.innerHTML = '<span class="ct-lbl">지역</span>' + REGIONS.map(([v, l]) => '<button type="button" class="ct-chip" data-sc="coach" data-g="region" data-v="' + v + '" aria-pressed="' + (s.region === v) + '">' + l + '</button>').join("");
  }
  const filtered = COACH_LIST.filter(coachMatches);
  const countEl = $("#coCount");
  if (countEl) countEl.textContent = "코치·아카데미 " + filtered.length + "곳 / 전체 " + COACH_LIST.length + "곳 · 공개 자료 기준";
  const listEl = $("#coList");
  if (listEl) listEl.innerHTML = filtered.length ? filtered.map(coachCardHTML).join("") : '<div class="ct-empty"><p>조건에 맞는 코치·아카데미가 없습니다</p><p class="ct-sub">지역을 “전체”로 바꾸거나 검색어를 줄여 보세요. (공개 자료 확인된 곳만 등록됩니다)</p></div>';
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
  if (c.reserve_url) lines.push((isShop(c) ? "스토어: " : "예약·상세: ") + c.reserve_url);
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
      '<a class="ct-ds-map-link" href="' + esc(n.kakaoMap) + '" target="_blank" rel="noopener">카카오맵에서 위치 크게 보기 ›</a>' +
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
  if (isShop(c) && c.reserve_url) h += '<a class="ct-btn primary" data-act="reserve" href="' + esc(c.reserve_url) + '"' + extAttrs() + '>상세·스토어 열기</a>';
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
        '<a class="ct-nav-btn kakao" data-nav="kakaomap" href="' + esc(n.kakaoTo) + '" target="_blank" rel="noopener">카카오맵 길찾기</a>' +
        '<a class="ct-nav-btn naver" data-nav="naver" href="' + esc(n.naver) + '" target="_blank" rel="noopener">네이버지도 길찾기</a>' +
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
function applyGeo(lat, lng, kind, label, presetKey) {
  state.geo = { lat: lat, lng: lng };
  state.geoKind = kind;
  state.geoLabel = label;
  state.presetKey = presetKey || null;
  state.sortNear = true;
  state.shops.sortNear = true;
  focusAroundGeo();
  osm.geoCentered = false;
  if (state.mapMode === "osm") { if (osmFocusAroundGeo()) osm.geoCentered = true; osm.init = true; }
  if (state.mapMode === "kakao") kk.pendingFocus = true;
  render();
}
function clearGeo() {
  state.geo = null; state.geoKind = null; state.presetKey = null; state.geoLabel = "";
  state.sortNear = false; state.shops.sortNear = false;
  document.querySelectorAll("#courtsView .ct-geo-msg").forEach((m) => { m.hidden = true; });
  render();
}
function clearCourtQuery() {
  state.courts.q = "";
  const q = $("#ctQ");
  if (q && q.value) q.value = "";
}
function requestGeo() {
  if (!navigator.geolocation) {
    geoMsg("이 기기에서는 위치를 쓸 수 없습니다. 기준 위치 칩(수원·화성·동탄·용인)을 골라 가까운 순으로 보세요.");
    return;
  }
  geoMsg("위치 권한을 허용하면 내 위치를 지도에 빨간 점으로 표시하고 가까운 순으로 정렬합니다…");
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      clearCourtQuery();
      applyGeo(pos.coords.latitude, pos.coords.longitude, "gps", "내 위치", null);
      geoMsg("현재 위치를 지도에 표시하고 가까운 순으로 정렬했습니다. 다시 누르면 위치를 새로 확인합니다.", "내 위치");
    },
    (err) => {
      if (err && err.code === 1) geoMsg("위치 권한이 거부되어 내 위치를 표시하지 못했습니다. 위치 권한을 켜거나 위 기준 위치(수원·화성·동탄·용인)나 동네·역 검색을 이용해 주세요.");
      else geoMsg("위치를 확인하지 못했습니다. 위 기준 위치(수원·화성·동탄·용인)나 동네·역 검색을 이용해 주세요.");
    },
    { enableHighAccuracy: false, timeout: 8000, maximumAge: 60000 }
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
  const isFind = name === "courts" || name === "shops";
  const fb = $("#ctFindBody");
  if (fb) fb.classList.toggle("on", isFind);
  const cb = $("#ctCourtsBody"), sb = $("#ctShopsBody");
  if (cb) cb.hidden = name !== "courts";
  if (sb) sb.hidden = name !== "shops";
  if (isFind && DATA) {
    // 탭마다 지도 핀·목록을 그 탭 전용으로 다시 그린다
    if (state.mapMode === "osm") { if (DATA) render(); }
    else render();
  } else if (name === "coach") {
    renderCoach();
  }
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
          renderCoach();
        } else if (sc === "shops") {
          if (g === "sortNear") {
            state.shops.sortNear = !state.shops.sortNear;
            if (state.shops.sortNear && !state.geo) geoMsg("기준 위치(수원·동탄·용인)나 내 위치를 먼저 고르면 가까운 순으로 정렬돼요.");
          } else {
            state.shops[g] = v;
          }
          render();
        } else {
          if (g === "sameDay") state.courts.sameDay = !state.courts.sameDay; else state.courts[g] = v;
          render();
        }
      } else if (t.dataset.mapmode) {
        setMapMode(t.dataset.mapmode);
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
      } else if (t.id === "ctGeoBtn" || t.id === "ctShopGeoBtn") {
        requestGeo();
      } else if (t.id === "ctOsmToSimple") {
        setMapMode("simple");
      } else if (t.id === "ctOsmRetry") {
        osmRetry();
      } else if (t.id === "ctFit") {
        if (state.mapMode === "kakao") { kk.focusedSig = state.tab + "|" + (state.lastItems || []).map((c) => c.id).join(","); kakaoFitAll(state.lastItems); }
        else if (state.mapMode === "osm") { osmFitAll(state.lastItems); osm.init = true; osm.geoCentered = true; renderOsm(state.lastItems || []); }
        else { fitAll(state.lastItems); renderMapSimple(state.lastItems || []); }
      } else if (t.id === "ctDetailClose") {
        closeDetail();
      } else if (t.getAttribute("role") === "tab" && t.id.indexOf("ctTab-") === 0) {
        switchCtTab(t.id.replace("ctTab-", ""));
      }
      return;
    }
    // 카드 본문(버튼·링크·details 가 아닌 곳)을 누르면 상세 시트
    const card = tgt.closest ? tgt.closest("#courtsView .ct-card") : null;
    if (card && card.dataset.id) {
      if (tgt.closest("a, details, summary, input, label")) return;
      openDetail(card.dataset.id);
    }
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" || e.key === "Esc") {
      const sh = $("#ctDetail");
      if (sh && !sh.hidden) closeDetail();
    }
  });
  const q = $("#ctQ");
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
  if (sq) sq.addEventListener("input", (e) => { state.shops.q = e.target.value.trim(); render(); });
  const cq = $("#coQ");
  if (cq) cq.addEventListener("input", (e) => { state.coach.q = e.target.value.trim(); renderCoach(); });
  const shq = $("#shQ");
  if (shq) {
    shq.addEventListener("input", (e) => setShoppingQuery(e.target.value, false));
    shq.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); setShoppingQuery(e.target.value, false); } });
  }
  const jf = $("#jnForm");
  if (jf) jf.addEventListener("submit", (e) => { e.preventDefault(); joinAddFromForm(); });
  window.addEventListener("resize", () => {
    if (DATA && (state.tab === "courts" || state.tab === "shops")) renderMap(state.lastItems);
  });
  bindMapGestures();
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
  const mm = $("#ctMapMode");
  if (mm && APP_MODE === "apk") mm.hidden = false;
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
    // 웹 PWA: 기본 지도는 OSM 파스텔(폴백) — 코트·예약 탭을 열면 카카오맵 SDK를 먼저 시도한다
    if (APP_MODE === "apk" && $("#ctOsm")) setMapMode("osm");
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
    geo: state.geo, geoKind: state.geoKind, geoLabel: state.geoLabel, presetKey: state.presetKey, sortNear: state.sortNear,
    selected: state.selected, span: mapView.span, cx: mapView.cx, cy: mapView.cy, mapInit: mapView.initialized,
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
  retryWeather: () => { ensureWeather(true); renderBookingBar(); },
  findPlaceHub: (q) => findPlaceHub(q),
  placeHubs: () => PLACE_HUBS.map((h) => Object.assign({}, h)),
  openMemos: () => loadOpenMemos(),
  clearOpenMemos: () => { try { localStorage.removeItem(OPEN_MEMO_KEY); } catch (e) { /* ignore */ } },
  showView: (typeof showView === "function" ? showView : null),
  switchCtTab, render, renderMap: () => renderMap(state.lastItems || []),
  renderJoin, renderShopping, renderCoach, setShoppingQuery, joinAddFromForm,
  openDetail, closeDetail, selectBase, requestGeo, clearGeo, zoomMap, fitAll,
  setMapMode, osmZoom, osmFitAll, osmRetry, osmZoomAt, simpleZoomAt,
  mapMode: () => state.mapMode,
  kakao: () => ({
    status: kk.status, error: kk.error, markers: kk.overlays ? kk.overlays.size : 0,
    hasMap: !!kk.map, selected: state.selected, itemsSig: kk.itemsSig,
    infoShown: !!(kk.info && kk.info.getMap && kk.info.getMap()),
    banner: (document.getElementById("ctKakaoBanner") || {}).textContent || "",
    bannerHidden: !!(document.getElementById("ctKakaoBanner") || {}).hidden,
    boxHidden: !!(document.getElementById("ctKakao") || {}).hidden,
    mapClass: (document.getElementById("ctMap") || {}).className || ""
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
  osm: () => ({
    mode: state.mapMode, z: osm.z, lat: osm.lat, lng: osm.lng, init: osm.init, geoCentered: osm.geoCentered,
    tileZ: osm.tileZ, tilesReq: osm.tilesReq, tilesLoaded: osm.tilesLoaded, tilesFailed: osm.tilesFailed, errShown: osm.errShown
  }),
  gesture: () => ({ mode: gest.mode, points: gest.pts.size, moved: gest.moved, suppressClick: gest.suppressClick }),
  navFallback: () => window.__navFallback || null,
  layouts: () => {
    const all = document.querySelectorAll("#ctMapPins .ct-pin");
    let vis = 0; for (const el of all) { if (!el.hidden) vis++; }
    const oall = document.querySelectorAll("#ctOsmPins .ct-pin");
    let ovis = 0; for (const el of oall) { if (!el.hidden) ovis++; }
    return {
      pins: all.length, pinsVisible: vis,
      osmPins: oall.length, osmPinsVisible: ovis,
      meVisible: !!(document.getElementById("ctMapMe") && !document.getElementById("ctMapMe").hidden),
      osmMeVisible: !!(document.getElementById("ctOsmMe") && !document.getElementById("ctOsmMe").hidden),
      sheetOpen: !!(document.getElementById("ctDetail") && !document.getElementById("ctDetail").hidden)
    };
  }
};
