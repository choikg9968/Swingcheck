#!/usr/bin/env node
// SwingCheck 3.15 CI 자체 점검 — 외부 의존성 없이 Node 24+ 에서 실행 (node tests/ci_check.mjs)
//   1) 모든 JS 문법 검사 (node --check)
//   2) serve3d/data/*.bin 헤더·노트 수 일치 검사 (json buffer.knots × floatsPerFrame × 4 = bin 바이트)
//   3) 버전·문구 정합성 (3.15 · 시점 프리셋 6종 · 배속 0.08×~1.0× · 9동작 · 3.15 시점 잠금/마이 추세 표지)
//   4) 민감정보 0건 검사 (토큰·개인키·비밀번호 하드코딩)
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const fails = [];
const notes = [];
const ok = (cond, msg) => { if (!cond) fails.push(msg); };
const rel = (p) => path.relative(ROOT, p).replace(/\\/g, "/");
const walk = (dir, exts, out = []) => {
  for (const name of readdirSync(dir)) {
    if (name === ".git" || name === "node_modules" || name === "tests") continue;
    const p = path.join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p, exts, out);
    else if (exts.some((e) => name.endsWith(e))) out.push(p);
  }
  return out;
};

// ── 1) node --check ──────────────────────────────────────────────────────────
const jsFiles = [
  ...walk(path.join(ROOT, "js"), [".js"]),
  ...walk(path.join(ROOT, "serve3d", "js"), [".js"]),
  ...walk(path.join(ROOT, "tests"), [".mjs", ".js"]),
];
for (const f of jsFiles) {
  const r = spawnSync(process.execPath, ["--check", f], { encoding: "utf8" });
  ok(r.status === 0, `node --check 실패: ${rel(f)}\n${(r.stderr || "").slice(0, 400)}`);
}
notes.push(`node --check: ${jsFiles.length}개 JS 통과`);

// ── 2) .bin 헤더·노트 수 일치 ────────────────────────────────────────────────
const dataDir = path.join(ROOT, "serve3d", "data");
const strokes = ["fh", "bh2", "bh1", "fhv", "bhv", "sm", "fhs", "bhs", "serve_v42"];
const binRows = [];
for (const id of strokes) {
  const jp = path.join(dataDir, id + ".json"), bp = path.join(dataDir, id + ".bin");
  ok(existsSync(jp), `누락: ${id}.json`);
  ok(existsSync(bp), `누락: ${id}.bin`);
  if (!existsSync(jp) || !existsSync(bp)) continue;
  const meta = JSON.parse(readFileSync(jp, "utf8"));
  const buf = meta.buffer || {};
  const knots = buf.knots, pack = buf.floatsPerFrame;
  const size = statSync(bp).size;
  ok(Number.isInteger(knots) && knots > 100, `${id}: buffer.knots 이상 (${knots})`);
  ok(pack === 247, `${id}: floatsPerFrame 이 247 이 아님 (${pack})`);
  ok(size === knots * pack * 4, `${id}: .bin 크기 불일치 — size=${size} vs knots(${knots})×pack(${pack})×4=${knots * pack * 4}`);
  ok(buf.dtype === "float32le", `${id}: dtype 이 float32le 가 아님 (${buf.dtype})`);
  ok(buf.file === id + ".bin", `${id}: meta.buffer.file 불일치 (${buf.file})`);
  ok(meta.N === Math.round((meta.duration || 0) * (meta.fps || 0)), `${id}: N 과 duration×fps 불일치 (N=${meta.N})`);
  // 헤더(첫 4바이트)·마지막 노트 NaN/Inf 없음
  const f32 = new Float32Array(readFileSync(bp).buffer.slice(readFileSync(bp).byteOffset, readFileSync(bp).byteOffset + size));
  let bad = 0;
  for (let k = 0; k < knots; k++) for (let c = 0; c < pack; c++) if (!Number.isFinite(f32[k * pack + c])) bad++;
  ok(bad === 0, `${id}: .bin 에 NaN/Inf ${bad}개`);
  binRows.push(`${id}: knots=${knots} pack=${pack} bytes=${size} (${(size / 1024).toFixed(1)}KB) NaN=0`);
}
notes.push(".bin 헤더·노트 수 일치: " + binRows.length + "/9 스트로크");

// ── 3) 버전·문구 정합성 ──────────────────────────────────────────────────────
const idx = readFileSync(path.join(ROOT, "index.html"), "utf8");
const s3d = readFileSync(path.join(ROOT, "serve3d", "index.html"), "utf8");
const fbjs = readFileSync(path.join(ROOT, "js", "feedback.js"), "utf8");
const readme = readFileSync(path.join(ROOT, "README.md"), "utf8");
const v30 = readFileSync(path.join(ROOT, "js", "v30.js"), "utf8");
const s3dApp = readFileSync(path.join(ROOT, "serve3d", "js", "app.js"), "utf8");
const appjs = readFileSync(path.join(ROOT, "js", "app.js"), "utf8");
const playerjs = readFileSync(path.join(ROOT, "js", "player.js"), "utf8");
const trendjs = readFileSync(path.join(ROOT, "js", "trend.js"), "utf8");
ok(idx.includes("SwingCheck 3.15"), "index.html 버전이 3.15 가 아님");
ok(idx.includes('<span class="s3d-ver">v3.15</span>'), "index.html 표준 3D 배지가 v3.15 가 아님");
ok(fbjs.includes('"SwingCheck 3.15 (웹 PWA)"'), "feedback.js 폴백 버전이 3.15 가 아님");
ok(readme.includes("SwingCheck 3.15"), "README 버전이 3.15 가 아님");
ok(!/3\.13\.1/.test(idx + fbjs + readme), "3.13.1 잔존 문구가 있음");
ok(idx.includes("시점 프리셋 6종"), "index.html 에 시점 프리셋 6종 문구 없음");
ok(idx.includes("0.08×~1.0×"), "index.html 에 배속 0.08×~1.0× 문구 없음");
ok(s3d.includes("시점 프리셋 6종"), "serve3d/index.html 에 시점 프리셋 6종 문구 없음");
ok(s3d.includes("0.08×~1.0×"), "serve3d/index.html 에 배속 0.08×~1.0× 문구 없음");
// 시점 프리셋 버튼 6개 (측면·대각·정면·후면 + 궤적넓게 + 집중 보기)
const angBlock = (s3d.match(/<nav id="angles"[\s\S]*?<\/nav>/) || [""])[0];
const angBtns = (angBlock.match(/<button/g) || []).length;
ok(angBtns === 6, `serve3d 시점 프리셋 버튼이 6개가 아님 (${angBtns})`);
ok(s3d.includes('data-speed="0.15"') && s3d.includes('data-speed="1"') && s3d.includes('id="slowmoBtn"') && s3d.includes("0.08×"), "serve3d 배속 버튼·0.08× 슬로모 확인 실패");
// 3.14 기능 표지
ok(s3dApp.includes("serve_lut.js") && existsSync(path.join(ROOT, "serve3d", "js", "serve_lut.js")), "serve3d 3.14 LUT 모듈 연결 없음");
ok(s3dApp.includes("showFallback2D") && s3d.includes("inapp"), "3.14 WebGL 2D 폴백/inapp 처리 없음");
ok(s3dApp.includes("setDrawRange") && s3dApp.includes("dprCapFor") && s3dApp.includes("_fullRib"), "3.14 리본 정적 버퍼·DPR 상한 처리 없음");
ok(v30.includes("swingcheck:weather") && v30.includes("has-result"), "3.14 날씨 공유/데스크톱 레이아웃 훅 없음");
ok(idx.includes("style.css?v=3.15") && s3d.includes("style.css?v=3.15") && s3d.includes("app.js?v=3.15"), "캐시 무효화 ?v=3.15 없음");
ok(v30.includes("v=3.15") && !idx.includes("?v=3.14"), "3.15 캐시버스팅/iframe v=3.15 없음");
// 3.15 기능 표지 — 시점 자동 잠금 비교 · 반투명 오버레이 · 마이 탭 추세/약점 드릴
ok(idx.includes('id="cmpViewLock"') && idx.includes('id="cmpOvOpacity"') && idx.includes("id=\"cmpMode\""), "3.15 시점 잠금 토글/오버레이 슬라이더 UI 없음");
ok(playerjs.includes("LOCK_AZ") && playerjs.includes("setViewLock") && playerjs.includes("view.lock"), "3.15 시점 자동 잠금(player.js) 없음");
ok(s3dApp.includes("setViewLock") && s3dApp.includes("viewLock") && s3dApp.includes("gotoStageKey"), "3.15 뷰어 시점 잠금·단계 이동 API 없음");
ok(idx.includes('id="myTrendCard"') && idx.includes('id="myTrend"'), "3.15 마이 탭 추세 카드 없음");
ok(existsSync(path.join(ROOT, "js", "trend.js")) && v30.includes("trend.js") && v30.includes("renderMyTrend") && v30.includes("data-drill-3d"), "3.15 마이 탭 추세 모듈 연결 없음");
ok(trendjs.includes("REF_YT") && trendjs.includes("data-drill-3d") && trendjs.includes("trend-empty") && trendjs.includes("REF_YT") && !/https?:\/\/(cdn|unpkg|jsdelivr|cdnjs)/i.test(trendjs), "3.15 추세 그래프(자체 SVG·빈 상태·드릴·외부 CDN 없음) 확인 실패");
ok(appjs.includes("recordTrend") && appjs.includes("phases") && appjs.includes("weak"), "3.15 기록 스냅샷(metrics/phases/weak) 없음");
// 9동작 — serve3d STROKES 목록(9종) + 분석 탭 기본 버튼 7개(+세부 선택 bh1·bhv·fhv 는 JS 가 생성)
const strokesJs = readFileSync(path.join(ROOT, "serve3d", "js", "strokes.js"), "utf8");
const strokeIds = [...strokesJs.matchAll(/\{ id: "([a-z0-9]+)"/g)].map((m) => m[1]);
ok(strokeIds.length === 9 && new Set(strokeIds).size === 9, `serve3d STROKES 가 9종이 아님 (${strokeIds.length}: ${strokeIds.join(",")})`);
const baseStrokeBtns = (idx.match(/class="stroke-btn/g) || []).length;
ok(baseStrokeBtns === 7 && idx.includes('id="strokeSub"') && appjs.includes('"L"'), `스윙 선택 UI 확인 실패 (기본 ${baseStrokeBtns}개 + 세부 선택)`);
// LUT·mocap 3.14 표지
const mocap = readFileSync(path.join(ROOT, "serve3d", "js", "mocap.js"), "utf8");
ok(mocap.includes("Catmull-Rom 3차"), "mocap.js 공 궤적 Catmull-Rom 표지 없음");
ok(appjs.includes("loadModel") && !/prefetch|preload.*pose_landmarker/i.test(idx), "분석 모델 지연 로드 확인 실패(사전 로드 흔적)");
notes.push("버전·문구 정합성: 3.15 · 프리셋 6종 · 0.08×~1.0× · 9동작 · 시점 잠금/추세 표지 OK");

// ── 4) 민감정보 0건 ──────────────────────────────────────────────────────────
// 기준: 비밀값 하드코딩(토큰·개인키·비밀번호). 카카오 JavaScript 키(KAKAO_JS_KEY)는 웹 공개용 앱 키로 코드에 넣는 것이 정상 → 제외.
const textFiles = [
  "index.html", "style.css", "README.md", "manifest.json", "courts.json", "standard_motion.json",
  ...walk(path.join(ROOT, "js"), [".js"]).map(rel),
  ...walk(path.join(ROOT, "serve3d"), [".js", ".html", ".css", ".json"]).map(rel),
  ...walk(path.join(ROOT, "tests"), [".mjs", ".js"]).map(rel),
];
const SECRET_PATTERNS = [
  ["private-key", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ["aws-access-key", /\bAKIA[0-9A-Z]{16}\b/],
  ["github-token", /\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}\b|\bgithub_pat_[A-Za-z0-9_]{40,}\b/],
  ["openai-key", /\bsk-[A-Za-z0-9_-]{20,}\b/],
  ["google-api-key", /\bAIza[0-9A-Za-z_-]{35}\b/],
  ["slack-token", /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/],
  ["jwt", /\beyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/],
  ["hardcoded-secret", /(?:password|passwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token)\s*[:=]\s*["'][A-Za-z0-9_\-+/=]{16,}["']/i],
];
const secretHits = [];
for (const f of textFiles) {
  const p = path.join(ROOT, f);
  if (!existsSync(p)) continue;
  const txt = readFileSync(p, "utf8");
  for (const [name, re] of SECRET_PATTERNS) {
    const lines = txt.split(/\r?\n/);
    lines.forEach((ln, i) => {
      if (re.test(ln)) {
        if (name === "hardcoded-secret" && /KAKAO_JS_KEY|c69d361f|appkey=/.test(ln)) return;   // 공개 JS 앱 키
        secretHits.push(`${f}:${i + 1} [${name}] ${ln.trim().slice(0, 100)}`);
      }
    });
  }
  // 개인 연락처(사용자 본인 전화·주민번호 형태) 유출 금지 — 패턴은 문자열 결합으로 만들어 검사 파일 자체에 리터럴이 남지 않게 한다.
  const userPhone = new RegExp(["010", "7300", "4783"].join("-"));
  if (userPhone.test(txt) || txt.includes("7300" + "-" + "4783")) secretHits.push(`${f}: 사용자 전화번호 흔적`);
  if (/\b\d{6}-[1-4]\d{6}\b/.test(txt)) secretHits.push(`${f}: 주민등록번호 형태 문자열`);
}
ok(secretHits.length === 0, "민감정보 의심 " + secretHits.length + "건:\n  " + secretHits.slice(0, 10).join("\n  "));
notes.push(`민감정보 검사: ${textFiles.length}개 파일 · 0건`);

// ── 출력 ─────────────────────────────────────────────────────────────────────
console.log("SwingCheck 3.15 CI check");
for (const n of notes) console.log("  · " + n);
console.log("  · .bin: " + binRows.slice(0, 2).join(" | ") + " …");
if (fails.length) {
  console.error("\nFAIL " + fails.length + "건:");
  for (const f of fails) console.error("  ✗ " + f);
  process.exit(1);
}
console.log("\nPASS — 모든 검사 통과");
