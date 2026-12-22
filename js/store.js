// localStorage 저장. 규칙: 항목마다 키를 따로 쓴다(목록 전체를 한 키에 몰아넣지 않음).
// 페이지 로드 때 시작값을 덮어쓰지 않는다 — 읽기만 하고, 쓰기는 사용자가 조작할 때만.
const REC_PREFIX = "swing3d.rec.";
const MATCH_PREFIX = "swing3d.match.";
const PREF_PREFIX = "swing3d.pref.";
const SESS_PREFIX = "swing3d.sess.";
const LAST_ERROR_KEY = "swing3d.lastError";

export function readPref(k) {
  try { return localStorage.getItem(PREF_PREFIX + k); } catch (e) { return null; }
}
export function writePref(k, v) {
  try { localStorage.setItem(PREF_PREFIX + k, String(v)); } catch (e) { /* 저장 공간 없음 등은 무시 */ }
}

// 화면 설정(보기 모드·보조선)은 기기별·탭별 상태이므로 sessionStorage를 쓴다.
export function readSess(k) {
  try { return sessionStorage.getItem(SESS_PREFIX + k); } catch (e) { return null; }
}
export function writeSess(k, v) {
  try { sessionStorage.setItem(SESS_PREFIX + k, String(v)); } catch (e) { /* ignore */ }
}

export function listRecords() {
  const out = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key || key.indexOf(REC_PREFIX) !== 0) continue;
      try {
        const rec = JSON.parse(localStorage.getItem(key));
        if (rec && typeof rec === "object") { rec._key = key; out.push(rec); }
      } catch (e) { /* 망가진 값은 건너뜀 */ }
    }
  } catch (e) { /* localStorage 사용 불가 */ }
  out.sort((a, b) => (b.ts || 0) - (a.ts || 0));
  return out;
}

export function saveRecord(rec) {
  const ts = rec.ts || Date.now();
  let key = REC_PREFIX + ts;
  try {
    while (localStorage.getItem(key) !== null) key = REC_PREFIX + ts + "-" + Math.floor(Math.random() * 1000);
    localStorage.setItem(key, JSON.stringify(rec));
    return key;
  } catch (e) { return null; }
}
export function updateRecord(key, rec) {
  if (!key) return false;
  try { localStorage.setItem(key, JSON.stringify(rec)); return true; } catch (e) { return false; }
}
export function removeRecord(key) {
  try { localStorage.removeItem(key); } catch (e) { /* ignore */ }
}
export function clearRecords() {
  try {
    const keys = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.indexOf(REC_PREFIX) === 0) keys.push(k);
    }
    for (const k of keys) localStorage.removeItem(k);
  } catch (e) { /* ignore */ }
}
// ── 2.2 경기 분석 요약(영상 Blob 은 저장하지 않는다) ────────────────────────
export function listMatchRecords() {
  const out = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key || key.indexOf(MATCH_PREFIX) !== 0) continue;
      try {
        const rec = JSON.parse(localStorage.getItem(key));
        if (rec && typeof rec === "object") { rec._key = key; out.push(rec); }
      } catch (e) { /* 망가진 값은 건너뜀 */ }
    }
  } catch (e) { /* localStorage 사용 불가 */ }
  out.sort((a, b) => (b.ts || 0) - (a.ts || 0));
  return out;
}
export function saveMatchRecord(rec) {
  const ts = rec.ts || Date.now();
  let key = MATCH_PREFIX + ts;
  try {
    while (localStorage.getItem(key) !== null) key = MATCH_PREFIX + ts + "-" + Math.floor(Math.random() * 1000);
    localStorage.setItem(key, JSON.stringify(rec));
    return key;
  } catch (e) { return null; }
}
export function removeMatchRecord(key) {
  if (!key || key.indexOf(MATCH_PREFIX) !== 0) return false;
  try { localStorage.removeItem(key); return true; } catch (e) { return false; }
}
export function clearMatchRecords() {
  try {
    const keys = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.indexOf(MATCH_PREFIX) === 0) keys.push(k);
    }
    for (const k of keys) localStorage.removeItem(k);
  } catch (e) { /* ignore */ }
}

export function saveLastError(stage, message) {
  try { localStorage.setItem(LAST_ERROR_KEY, JSON.stringify({ ts: Date.now(), stage: stage, message: String(message).slice(0, 500) })); } catch (e) { /* ignore */ }
}
