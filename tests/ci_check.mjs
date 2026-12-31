#!/usr/bin/env node
// SwingCheck 3.15 CI 자체 점검 — 외부 의존성 없이 Node 24+ 에서 실행 (node tests/ci_check.mjs)
//   1) 모든 JS 문법 검사 (node --check)
//   2) serve3d/data/*.bin 헤더·노트 수 일치 검사 (json buffer.knots × floatsPerFrame × 4 = bin 바이트)
//   3) 버전·문구 정합성 (3.15.3 · 시점 프리셋 6종 · 배속 0.08×~1.0× · 9동작 · 3.15 시점 잠금/마이 추세 표지 · 3.15.1 왼손 요크/추세 빈 상태)
//   4) 민감정보 0건 검사 (토큰·개인키·비밀번호 하드코딩)
//   5) human.glb 구조·리그 지문 검사 (53본 이름 · 바인드 자세 지문 · 정점/인덱스 형식 · 경량화 상태 · 오프라인 의존성)
//   ※ 채점 회귀(점수·순위)는 tests/score_regression.mjs 가 따로 담당하고, 이 파일이 아래 1b) 단계에서 실행한다(CI 는 기존처럼 node tests/ci_check.mjs 한 줄).
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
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

// ── 1b) 채점 회귀 테스트 (tests/score_regression.mjs) ─────────────────────────
// 채점 수식(judge 경계·q 곡선·바닥·측정 참고) + 실영상 픽스처(이슈 #1 정면 프로 서브 등)
// + 합성 변형(경직·어깨 회전 부족·임팩트 오류)의 점수·순위 회귀. 별도 프로세스로 돌려 결과만 모은다.
{
  const r = spawnSync(process.execPath, [path.join(ROOT, "tests", "score_regression.mjs")], { encoding: "utf8", timeout: 120000 });
  const out = (r.stdout || "").trim().split(/\r?\n/).filter(Boolean);
  const lastLine = out[out.length - 1] || "";
  ok(r.status === 0, `채점 회귀 테스트 실패 (tests/score_regression.mjs)\n${(r.stdout || "").slice(-1200)}\n${(r.stderr || "").slice(-600)}`);
  notes.push("채점 회귀: " + (lastLine.match(/\d+건 모두 통과/) ? lastLine.replace(/^PASS — /, "") : lastLine.slice(0, 90)));
}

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
ok(idx.includes("SwingCheck 3.15.3"), "index.html 버전이 3.15.3 이 아님");
ok(idx.includes('<span class="s3d-ver">v3.15.3</span>'), "index.html 표준 3D 배지가 v3.15.3 이 아님");
ok(fbjs.includes('"SwingCheck 3.15.3 (웹 PWA)"'), "feedback.js 폴백 버전이 3.15.3 이 아님");
ok(readme.includes("SwingCheck 3.15.3"), "README 버전이 3.15.3 이 아님");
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
ok(idx.includes("style.css?v=3.15.3") && s3d.includes("style.css?v=3.15.3") && s3d.includes("app.js?v=3.15.3"), "캐시 무효화 ?v=3.15.3 없음");
ok(idx.includes("app.js?v=3.15.3") && idx.includes("v30.js?v=3.15.3") && v30.includes("v=3.15.3") && trendjs.includes("v=3.15.3") && !idx.includes("?v=3.14") && !idx.includes("?v=3.15\"") && !/v=3\.15\.1(?!\d)/.test(idx + s3d + v30 + trendjs), "3.15.3 캐시버스팅/iframe v=3.15.3 없음(또는 3.15.1 잔존)");
// 3.15 기능 표지 — 시점 자동 잠금 비교 · 반투명 오버레이 · 마이 탭 추세/약점 드릴
ok(idx.includes('id="cmpViewLock"') && idx.includes('id="cmpOvOpacity"') && idx.includes("id=\"cmpMode\""), "3.15 시점 잠금 토글/오버레이 슬라이더 UI 없음");
ok(playerjs.includes("LOCK_AZ") && playerjs.includes("setViewLock") && playerjs.includes("view.lock"), "3.15 시점 자동 잠금(player.js) 없음");
ok(s3dApp.includes("setViewLock") && s3dApp.includes("viewLock") && s3dApp.includes("gotoStageKey"), "3.15 뷰어 시점 잠금·단계 이동 API 없음");
ok(idx.includes('id="myTrendCard"') && idx.includes('id="myTrend"'), "3.15 마이 탭 추세 카드 없음");
ok(existsSync(path.join(ROOT, "js", "trend.js")) && v30.includes("trend.js") && v30.includes("renderMyTrend") && v30.includes("data-drill-3d"), "3.15 마이 탭 추세 모듈 연결 없음");
ok(trendjs.includes("REF_YT") && trendjs.includes("data-drill-3d") && trendjs.includes("trend-empty") && trendjs.includes("REF_YT") && !/https?:\/\/(cdn|unpkg|jsdelivr|cdnjs)/i.test(trendjs), "3.15 추세 그래프(자체 SVG·빈 상태·드릴·외부 CDN 없음) 확인 실패");
ok(appjs.includes("recordTrend") && appjs.includes("phases") && appjs.includes("weak"), "3.15 기록 스냅샷(metrics/phases/weak) 없음");
// 3.15.1 기능 표지 — 왼손 요크 그립(8동작 공통) · 포핸드 테이크백 왼팔 균형 · 마이 탭 0/1건 안내
ok(s3dApp.includes("buildYokeWeights") && s3dApp.includes("yokePose") && s3dApp.includes("YOKE") && s3dApp.includes("yokeWeightAt"), "3.15.1 왼손 요크 그립 레이어 없음");
ok(s3dApp.includes("leftBalancePose") && s3dApp.includes("LEFTBAL") && s3dApp.includes("hermiteKeys") && s3dApp.includes("applyLeftHand(rig, _lbHand"), "3.15.1 포핸드 왼팔 균형 레이어 없음");
ok(s3dApp.includes("applyLeftCurl(rig, YOKE.curl") && s3dApp.includes("YOKE.adduct") && s3dApp.includes("YOKE.mMix") && readFileSync(path.join(ROOT, "serve3d", "js", "rig.js"), "utf8").includes("addAxisL"), "3.15.1 왼손 요크 받침 손가락(applyLeftCurl 반굽힘·adduct) 옵션 없음");
ok(s3dApp.includes("wl * (1 - yw)") && s3dApp.includes('id !== "serve" && motion.meta.leftGrip) ? buildYokeWeights'), "3.15.1 bh2 요크 받침 → 테이크백 핸들 그립 연속 블렌드 없음");
ok(s3dApp.includes("setYoke") && s3dApp.includes("yokeInfo") && s3dApp.includes("setYokeCfg"), "3.15.1 뷰어 요크 검증 API 없음");
// 3.15.3 표지 — 레퍼런스 동영상(그립체인지 포/백) 기준 왼손 요크 감싸 쥐기: 손목 21.2 cm(along 0.48) · 목 가로질러 오른쪽(mMix 0/0.707/0/0.707) · 칼라를 감는 손가락 curl · 엄지 -45° 모음
ok(s3dApp.includes("along: 0.48, x: 0.10, n: -0.05") && s3dApp.includes("mMix: [0, 0.707, 0, 0.707]") && s3dApp.includes("curl: { index: [46, 56, 32]") && s3dApp.includes("thumb: -45 }"), "3.15.3 왼손 요크 감싸 쥐기(레퍼런스 영상) 설정 없음");
ok(trendjs.includes("trend-howto") && trendjs.includes("trend-one") && trendjs.includes("한 번 더 분석하기") && trendjs.includes("분석 1회만 저장하면 추세 그래프가 열려요") && trendjs.includes("trendError"), "3.15.1 마이 탭 0/1건 안내·오류 방어 없음");
ok(readFileSync(path.join(ROOT, "style.css"), "utf8").includes(".trend-howto") && readFileSync(path.join(ROOT, "style.css"), "utf8").includes(".trend-one"), "3.15.1 추세 빈 상태 CSS 없음");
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
notes.push("버전·문구 정합성: 3.15.3 · 프리셋 6종 · 0.08×~1.0× · 9동작 · 시점 잠금/추세/요크 표지 OK");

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

// ── 5) human.glb 구조 · 53본 리그 지문 ─────────────────────────────────────
// 3.15.1 경량화(용접·UV 제거·u16 인덱스·법선 int8) 후에도 리그(스켈레톤)는 바이트 단위로 같아야 한다.
// 리그 지문 = skin.joints 순서의 노드 TRS/계층 JSON + inverseBindMatrices 바이트의 SHA-256.
const GLB_PATH = path.join(ROOT, "models", "human.glb");
const GLB_SIZE_MAX = 3100000;                         // 경량화 전 4,994,820 → 현재 2,588,044
const GLB_SKEL_FP = "2070cd9f28e64d29e0e1fe7d19635f5e5772ad43b1c3571df2938a4f456dda7b";
const GLB_VERTS = 53514, GLB_TRIS = 107024;
ok(existsSync(GLB_PATH), "누락: models/human.glb");
if (existsSync(GLB_PATH)) {
  const gbuf = readFileSync(GLB_PATH);
  ok(gbuf.length <= GLB_SIZE_MAX, `human.glb 가 너무 큼 (${gbuf.length} B > ${GLB_SIZE_MAX})`);
  ok(gbuf.readUInt32LE(0) === 0x46546C67 && gbuf.readUInt32LE(4) === 2 && gbuf.readUInt32LE(8) === gbuf.length, "human.glb 헤더(magic/버전/길이) 불일치");
  const jlen = gbuf.readUInt32LE(12);
  ok(gbuf.readUInt32LE(16) === 0x4E4F534A, "human.glb 첫 청크가 JSON 이 아님");
  let gj = null;
  try { gj = JSON.parse(gbuf.subarray(20, 20 + jlen).toString("utf8")); } catch (e) { ok(false, "human.glb JSON 청크 파싱 실패: " + e.message); }
  if (gj) {
    const binOff = 20 + jlen + 8;
    const gbin = gbuf.subarray(binOff);
    ok(gj.meshes && gj.meshes.length === 1 && gj.meshes[0].primitives.length === 1, `human.glb 메시/프리미티브 수 (${gj.meshes && gj.meshes.length})`);
    const prim = gj.meshes[0].primitives[0];
    const A = prim.attributes, acc = gj.accessors;
    ok(Object.keys(A).sort().join(",") === "JOINTS_0,NORMAL,POSITION,WEIGHTS_0", `human.glb 속성 구성이 다름 (${Object.keys(A).join(",")}) — TEXCOORD_0 없음(재질에 map 없음)`);
    const posA = acc[A.POSITION];
    ok(posA.componentType === 5126 && posA.type === "VEC3" && posA.count === GLB_VERTS, `POSITION accessor (float32 VEC3 × ${GLB_VERTS}) 불일치`);
    ok(Array.isArray(posA.min) && Array.isArray(posA.max) && Math.abs(posA.min[1] - 0.00072479) < 1e-6 && Math.abs(posA.max[1] - 1.6810489) < 1e-6, "POSITION min/max(키 ~1.681m) 불일치");
    ok(acc[A.NORMAL].componentType === 5120 && acc[A.NORMAL].normalized === true && acc[A.NORMAL].count === GLB_VERTS, "NORMAL(int8 정규화) 불일치");
    ok(acc[A.WEIGHTS_0].componentType === 5126 && acc[A.WEIGHTS_0].count === GLB_VERTS, "WEIGHTS_0(float32 — 스키닝 비트 동일) 불일치");
    ok(acc[A.JOINTS_0].componentType === 5121 && acc[A.JOINTS_0].count === GLB_VERTS, "JOINTS_0(uint8) 불일치");
    ok(acc[prim.indices].componentType === 5123 && acc[prim.indices].count === GLB_TRIS * 3, `인덱스(u16 × ${GLB_TRIS * 3}) 불일치`);
    ok(!gj.animations || gj.animations.length === 0, "human.glb 에 애니메이션이 생김");
    ok(!gj.images && !gj.textures && !gj.samplers, "human.glb 에 텍스처/이미지가 생김");
    ok(gj.buffers.length === 1 && !gj.buffers[0].uri && gj.buffers[0].byteLength <= gbin.length, "human.glb 버퍼가 외부 URI 이거나 길이 불일치");
    ok(JSON.stringify(gj.extensionsUsed || []) === JSON.stringify(["KHR_mesh_quantization"]) && JSON.stringify(gj.extensionsRequired || []) === JSON.stringify(["KHR_mesh_quantization"]), `human.glb 확장 선언 불일치 (${JSON.stringify(gj.extensionsUsed)})`);
    // 53본 리그 — rig.js 의 BONES + FINGERS_R + FINGERS_L 이 전부 glb 노드에 있고, skin joints 와 1:1
    const skin = gj.skins && gj.skins[0];
    ok(skin && skin.joints.length === 53, `human.glb skin joints 수가 53 이 아님 (${skin && skin.joints.length})`);
    if (skin) {
      const jointNames = skin.joints.map(i => gj.nodes[i].name);
      const rigSrc = readFileSync(path.join(ROOT, "serve3d", "js", "rig.js"), "utf8");
      const arrNames = (name) => { const m = rigSrc.match(new RegExp("const " + name + " = \\[([\\s\\S]*?)\\];")); return m ? [...m[1].matchAll(/"([a-z0-9_]+)"/g)].map(x => x[1]) : []; };
      const rigBones = [...arrNames("BONES"), ...arrNames("FINGERS_R"), ...arrNames("FINGERS_L")];
      ok(rigBones.length === 52, `rig.js 본 목록 파싱 실패 (${rigBones.length})`);
      const missing = rigBones.filter(n => !jointNames.includes(n));
      ok(missing.length === 0, `rig.js 본이 human.glb 에 없음: ${missing.join(",")}`);
      const extra = jointNames.filter(n => !rigBones.includes(n));
      ok(extra.length === 1 && extra[0] === "Root", `skin joints 에 예상 밖 본: ${extra.join(",")}`);
      ok(skin.inverseBindMatrices !== undefined && acc[skin.inverseBindMatrices].count === 53, "inverseBindMatrices(53) 없음");
      const ibA = acc[skin.inverseBindMatrices], ibV = gj.bufferViews[ibA.bufferView];
      const ibOff = (ibV.byteOffset || 0) + (ibA.byteOffset || 0);
      const skNodes = skin.joints.map(i => { const n = gj.nodes[i]; const o = {}; for (const k of ["name", "rotation", "translation", "scale", "matrix", "children"]) if (k in n) o[k] = n[k]; return o; });
      const h = createHash("sha256"); h.update(JSON.stringify(skNodes)); h.update(gbin.subarray(ibOff, ibOff + ibV.byteLength));
      const fp = h.digest("hex");
      ok(fp === GLB_SKEL_FP, `human.glb 스켈레톤 지문이 달라짐 — ${fp} (기대 ${GLB_SKEL_FP})`);
    }
    notes.push(`human.glb: ${gbuf.length} B · 정점 ${GLB_VERTS} · 삼각형 ${GLB_TRIS} · 53본 지문 OK (${GLB_SKEL_FP.slice(0, 12)}…)`);
  }
  // 오프라인 의존성 — 3D 뷰어는 CDN·DRACO/Meshopt 원격 디코더 없이 로컬 vendor 만 쓴다
  const s3dFiles = [...walk(path.join(ROOT, "serve3d"), [".js", ".html"]), path.join(ROOT, "serve3d", "index.html")];
  for (const f of s3dFiles) {
    const t = readFileSync(f, "utf8");
    ok(!/<script[^>]+src="https?:/i.test(t) && !/\bfrom\s+"https?:/i.test(t) && !/DRACOLoader|MeshoptDecoder/.test(t), `${rel(f)}: 외부 스크립트/CDN·원격 디코더 의존 발견`);
  }
  ok(readFileSync(path.join(ROOT, "serve3d", "js", "rig.js"), "utf8").includes("../../vendor/GLTFLoader.js"), "rig.js 가 로컬 vendor GLTFLoader 를 쓰지 않음");
}

// ── 출력 ─────────────────────────────────────────────────────────────────────
console.log("SwingCheck 3.15.3 CI check");
for (const n of notes) console.log("  · " + n);
console.log("  · .bin: " + binRows.slice(0, 2).join(" | ") + " …");
if (fails.length) {
  console.error("\nFAIL " + fails.length + "건:");
  for (const f of fails) console.error("  ✗ " + f);
  process.exit(1);
}
console.log("\nPASS — 모든 검사 통과");
