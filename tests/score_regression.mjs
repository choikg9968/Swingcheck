#!/usr/bin/env node
// SwingCheck 채점 회귀 테스트 — 외부 의존성 없이 Node 24+ 에서 실행 (node tests/score_regression.mjs)
//
// 목적: 점수·판정 로직(js/core.js · js/standard.js · js/phases.js)이 바뀌었을 때
//   "정상 영상은 높게, 경직/임팩트 오류/어깨 회전 부족은 낮게 + 원인 지표를 짚고 + 순위가 유지되는지"
//   를 결정론적으로(같은 입력 → 같은 숫자) 확인한다.
//
// 배경 이슈
//   #1 (2026-12-23) "선수 서브(정면 촬영) 37점" — 단안 3D 깊이 오차로 생긴 거짓 감점(sepLoad·kneeTrophy)을
//      화면 2D 대조로 '측정 참고(ref)' 처리해 해결. → 픽스처 serve_front_pro_30fps 로 회귀 방지.
//   #2 (2026-12-26) "표준동작이 부자연스럽다" — 3D 모션 리메이크(3.12·3.13)로 해결, 이 파일은 채점만 본다.
//
// 구성
//   A. 채점 수식 단위 검사 — judge() 경계, qualityOfValue() 곡선, evaluate() 점수·등급·바닥·측정 참고
//   B. 실영상 픽스처 — 정면 프로 서브(이슈 #1 재현), 측면 스톡 서브, 저장소 내장 실측 표준 서브
//   C. 합성 변형 — 표준 포핸드 기준 정상 / 경직 / 어깨 회전 부족 / 임팩트 오류, 실측 서브 임팩트 오류
//   D. 결정론 — 같은 입력 두 번 → 완전히 같은 결과
//
// 점수/판정 수치를 의도적으로 재보정하면 아래 "기대값" 상수만 갱신한다(회귀면 실패해야 정상).
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { evaluate, measure, judge, qualityOfValue, SCORE_CURVE, EDGE_TOL } from "../js/core.js";
import { STANDARD, bandOf, buildStandard } from "../js/standard.js";
import { analyzePhases, phaseIdxOf } from "../js/phases.js";
import { smoothFrames } from "../js/smooth.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
let pass = 0;
const fails = [];
const ok = (cond, msg) => { if (cond) pass++; else fails.push(msg); };
const eq = (a, b, msg) => ok(a === b, `${msg} — 기대 ${JSON.stringify(b)}, 실제 ${JSON.stringify(a)}`);
const near = (a, b, eps, msg) => ok(Math.abs(a - b) <= eps, `${msg} — 기대 ${b}±${eps}, 실제 ${a}`);
const caseLines = [];
const say = (line) => { caseLines.push(line); };

// ── 공용: 밴드 중앙값으로 이상적인 측정값 만들기 ─────────────────────────────
function idealValues(stroke) {
  const st = STANDARD[stroke];
  const v = {};
  for (const sp of st.specs) {
    const b = bandOf(sp);
    v[sp.k] = (b.lo + b.hi) / 2;
  }
  return v;
}
// 한 지표를 밴드 중앙에서 half의 d배만큼 옮긴 측정값
function shiftOne(stroke, key, d) {
  const st = STANDARD[stroke];
  const v = idealValues(stroke);
  const sp = st.specs.find(s => s.k === key);
  const b = bandOf(sp);
  const half = (b.hi - b.lo) / 2;
  v[key] = (b.lo + b.hi) / 2 + d * half;
  return v;
}
// 문서화된 점수 곡선(js/core.js SCORE_CURVE 주석)을 독립 계산 — 구현 대조용
function expectedScore(qs) {
  const mean = qs.reduce((a, b) => a + b, 0) / qs.length;
  const worst = Math.min(...qs);
  const raw = 100 * ((1 - SCORE_CURVE.wWorst) * mean + SCORE_CURVE.wWorst * worst);
  return Math.max(SCORE_CURVE.floor, Math.round(raw));
}
const qOfD = (d) => 1 / (1 + Math.pow(d, SCORE_CURVE.p) / 3);   // d = |값−중앙|/(밴드폭/2)

// ── A. 채점 수식 단위 검사 ───────────────────────────────────────────────────
function sectionA() {
  // A1. judge() 경계 — EDGE_TOL(밴드 반폭의 15%) 안쪽은 '경계'(edge), 넘으면 이탈(flag)
  const band = { lo: 100, hi: 140 };          // half = 20
  const jMid = judge(120, band);
  eq(jMid.status, "ok", "judge 중앙");
  eq(jMid.flag, false, "judge 중앙 flag");
  const jEdgeIn = judge(100 - EDGE_TOL * 20 * 0.99, band);
  eq(jEdgeIn.status, "edge", "judge 경계 허용 안쪽(14.85% 반폭)");
  eq(jEdgeIn.flag, false, "judge 경계 허용 안쪽 flag=false");
  const jEdgeOut = judge(100 - EDGE_TOL * 20 - 0.5, band);
  eq(jEdgeOut.status, "low", "judge 경계 허용 밖(15.1% 반폭)");
  eq(jEdgeOut.flag, true, "judge 경계 허용 밖 flag=true");
  eq(jEdgeOut.dir, 0, "judge low dir");
  const jHigh = judge(140 + 10, band);
  eq(jHigh.status, "high", "judge 상단 초과");
  eq(jHigh.dir, 1, "judge high dir");
  near(jHigh.severity, 0.5, 1e-12, "judge severity (10/20=0.5)");
  const jNa = judge(NaN, band);
  eq(jNa.status, "na", "judge NaN");
  eq(jNa.flag, false, "judge NaN flag");
  ok(EDGE_TOL === 0.15, `EDGE_TOL 이 0.15 가 아님 (${EDGE_TOL})`);

  // A2. qualityOfValue() 곡선 — q(0)=1, q(±half)=0.75, q(±2half)=3/19, q(±3half)=1/28
  near(qualityOfValue(120, 120, 20), 1, 1e-12, "q(중앙)=1");
  near(qualityOfValue(100, 120, 20), 0.75, 1e-12, "q(−half)=0.75");
  near(qualityOfValue(140, 120, 20), 0.75, 1e-12, "q(+half)=0.75");
  near(qualityOfValue(80, 120, 20), 3 / 19, 1e-12, "q(−2half)=3/19");
  near(qualityOfValue(160, 120, 20), 3 / 19, 1e-12, "q(+2half)=3/19");
  near(qualityOfValue(60, 120, 20), 1 / 28, 1e-12, "q(−3half)=1/28");
  near(qualityOfValue(120 - 7, 120, 20), qualityOfValue(120 + 7, 120, 20), 1e-15, "q 대칭");
  ok(qualityOfValue(100, 120, 20) < qualityOfValue(110, 120, 20) && qualityOfValue(110, 120, 20) < qualityOfValue(119, 120, 20), "q 중앙에서 멀수록 감소");
  ok(qualityOfValue(NaN, 120, 20) === null, "q(NaN)=null");
  ok(SCORE_CURVE.floor === 20 && SCORE_CURVE.wWorst === 0.5 && SCORE_CURVE.p === 4, "SCORE_CURVE 상수 20/0.5/4");

  // A3. evaluate() — 9종 전부: 모든 지표가 밴드 중앙이면 100점·아주 좋아요·이탈 0
  for (const stroke of Object.keys(STANDARD)) {
    const rep = evaluate(stroke, idealValues(stroke));
    eq(rep.score, 100, `${stroke} 이상값 점수`);
    eq(rep.grade, "아주 좋아요", `${stroke} 이상값 등급`);
    eq(rep.flagged.length, 0, `${stroke} 이상값 이탈 수`);
    eq(rep.rows.length, STANDARD[stroke].specs.length, `${stroke} 행 수`);
    ok(rep.rows.every(r => r.status === "ok" && r.q === 1), `${stroke} 모든 행 ok·q=1`);
    ok(rep.quality && rep.quality.n === STANDARD[stroke].specs.length, `${stroke} quality.n`);
  }
  say("A. 수식 · 9종 이상값 100점 · judge 경계 15% · q 곡선 1/0.75/0.158/0.036");

  // A4. 한 지표만 벗어난 경우 — 점수는 문서화된 곡선과 일치, 이탈 목록·top 이 그 지표
  {
    const st = STANDARD.serve, n = st.specs.length;
    const v1 = shiftOne("serve", "shoulderElev", -1.5);        // sev=0.5 (low)
    const r1 = evaluate("serve", v1);
    eq(r1.flagged.length, 1, "serve shoulderElev −1.5half 이탈 수");
    eq(r1.top && r1.top.k, "shoulderElev", "serve top 지표");
    eq(r1.top.dir, 0, "serve top 방향 low");
    const q = qOfD(1.5);
    const exp1 = expectedScore(Array(n - 1).fill(1).concat([q]));
    eq(r1.score, exp1, "serve −1.5half 점수(곡선 독립계산)");
    eq(r1.score, 65, "serve −1.5half 황금값 65");          // 보완 필요 구간
    eq(r1.grade, "보완 필요", "serve −1.5half 등급");

    const vEdge = shiftOne("serve", "shoulderElev", -1.0);     // 밴드 하한 경계 → ok, q=0.75, 이탈 아님
    const rEdge = evaluate("serve", vEdge);
    eq(rEdge.flagged.length, 0, "serve 경계값(1.0half) 이탈 0");
    eq(rEdge.score, expectedScore(Array(n - 1).fill(1).concat([0.75])), "serve 경계값 점수");
    eq(rEdge.score, 86, "serve 경계값 황금값 86");
    eq(rEdge.grade, "좋아요", "serve 경계값 등급");

    const vWorst = shiftOne("serve", "elbowImpact", -2.5);
    const rWorst = evaluate("serve", vWorst);
    eq(rWorst.flagged.length, 1, "serve elbowImpact −2.5half 이탈 1");
    eq(rWorst.top.k, "elbowImpact", "serve elbowImpact top");
    eq(rWorst.score, expectedScore(Array(n - 1).fill(1).concat([qOfD(2.5)])), "serve −2.5half 점수(곡선)");
    eq(rWorst.grade, "기준과 차이 큼", "serve −2.5half 등급(<60)");

    // 여러 지표 이탈 시 가장 심한 것(severity 최대)이 top
    const vMany = shiftOne("serve", "shoulderElev", -1.2);
    const sp2 = st.specs.find(s => s.k === "elbowImpact"), b2 = bandOf(sp2);
    vMany.elbowImpact = (b2.lo + b2.hi) / 2 + 2.0 * ((b2.hi - b2.lo) / 2);
    const rMany = evaluate("serve", vMany);
    eq(rMany.flagged.length, 2, "serve 두 지표 이탈 수");
    eq(rMany.top.k, "elbowImpact", "serve 두 지표 중 top = 더 심한 쪽(sev 1.0)");
    ok(rMany.flagged[0].severity >= rMany.flagged[1].severity, "flagged severity 내림차순");
  }

  // A5. 점수 바닥(20) · 측정 불가(0) · 측정 참고(ref) 제외
  {
    const st = STANDARD.forehand, n = st.specs.length;
    const vBad = {};
    for (const sp of st.specs) {
      const b = bandOf(sp); const half = (b.hi - b.lo) / 2;
      vBad[sp.k] = (b.lo + b.hi) / 2 + 8 * half;               // 전 지표 크게 벗어남
    }
    const rBad = evaluate("forehand", vBad);
    eq(rBad.score, 20, "전 지표 이탈 → 바닥 20점");
    eq(rBad.grade, "기준과 차이 큼", "바닥 등급");
    eq(rBad.flagged.length, n, "전 지표 이탈 수");

    const rNone = evaluate("forehand", {});
    eq(rNone.score, 0, "측정값 없음 → 0점");
    eq(rNone.grade, "측정 불가", "측정값 없음 등급");
    ok(rNone.quality === null, "측정값 없음 quality null");
    eq(rNone.flagged.length, 0, "측정값 없음 이탈 0");

    // conf[k]='low' → status 'ref', flag false, q null, 점수에서 제외(거짓 감점 금지)
    const vRef = idealValues("serve");
    const spK = STANDARD.serve.specs.find(s => s.k === "kneeTrophy"), bK = bandOf(spK);
    vRef.kneeTrophy = bK.lo - 3 * ((bK.hi - bK.lo) / 2);       // 끔찍한 값이지만 측정 참고
    vRef.conf = { kneeTrophy: "low" };
    const rRef = evaluate("serve", vRef);
    const rowK = rRef.rows.find(r => r.k === "kneeTrophy");
    eq(rowK.status, "ref", "측정 참고 row.status");
    eq(rowK.flag, false, "측정 참고 flag=false");
    ok(rowK.q === null, "측정 참고 q=null");
    eq(rRef.flagged.length, 0, "측정 참고는 이탈 목록 제외");
    eq(rRef.score, 100, "측정 참고는 점수 제외 → 남은 8지표 100점");
    ok(rRef.quality.n === STANDARD.serve.specs.length - 1, "측정 참고 quality.n = 8");

    // conf 가 있지만 'low' 가 아니면 그대로 판정
    vRef.conf = { kneeTrophy: "high" };
    const rConf = evaluate("serve", vRef);
    eq(rConf.flagged.length >= 1, true, "conf != low 는 정상 판정");
    ok(rConf.rows.find(r => r.k === "kneeTrophy").status === "low", "conf != low → status low");
  }
  say("A. 보완 필요 65 · 경계 86 · 바닥 20 · 측정 불가 0 · 측정 참고 제외 OK");
}

// ── B. 실영상 픽스처 ─────────────────────────────────────────────────────────
function loadFixture(gzName) {
  const raw = JSON.parse(gunzipSync(readFileSync(path.join(ROOT, "tests", "fixtures", gzName))).toString("utf8"));
  return {
    W: raw.W, H: raw.H, fps: raw.fps, duration: raw.duration,
    frames: raw.frames.map(f => ({
      t: f.t,
      wlm: f.wlm ? f.wlm.map(q => ({ x: q[0], y: q[1], z: q[2], visibility: q[3] })) : null,
      lm: f.lm ? f.lm.map(q => ({ x: q[0], y: q[1], visibility: q[2] })) : null,
    })),
  };
}
// 영상 픽스처 → 7국면 검출 → 측정 → 채점 (앱의 recomputeAll 과 같은 순서)
function runVideo(doc, stroke, hand) {
  const frames = smoothFrames(doc.frames);
  const a = analyzePhases(frames, doc.W, doc.H, hand, stroke, null, {});
  ok(!a.error && !a.blocked, `${stroke} 국면 검출 실패: ${a.error || JSON.stringify(a.detection || {}).slice(0, 120)}`);
  if (a.error || a.blocked) return null;
  const phases = a.phases.map(p => p.key);
  const idx = phaseIdxOf(a.phases);
  const values = measure(frames, idx, hand, stroke, { W: doc.W, H: doc.H });
  const report = evaluate(stroke, values);
  return { a, phases, idx, values, report, frames };
}
const rowStatus = (rep, k) => (rep.rows.find(r => r.k === k) || {}).status;
const flagKeys = (rep) => rep.flagged.map(f => f.k);

function sectionB() {
  // B1. 정면 프로 서브 픽스처 — 이슈 #1("선수 서브 37점") 회귀 방지
  {
    const doc = loadFixture("serve_front_pro_30fps.json.gz");
    const r = runVideo(doc, "serve", "R");
    ok(r, "정면 프로 서브 파이프라인");
    if (r) {
      eq(r.phases.join(","), "ready,start,load,drop,impact,follow,finish", "정면 프로 서브 7국면");
      eq(r.a.imp, 116, "정면 프로 서브 임팩트 프레임");
      eq(r.report.score, 78, "정면 프로 서브 점수(황금값)");
      eq(r.report.grade, "좋아요", "정면 프로 서브 등급");
      eq(r.report.flagged.length, 0, "정면 프로 서브 거짓 이탈 0");
      ok(r.report.score >= 70 && r.report.score < 90, `정면 프로 서브 점수 범위 70~89 (${r.report.score})`);
      // 깊이 추정이 불안정한 지표(2D 대조 불일치·오버헤드 체중 이동)는 '측정 참고'로 빠지고 점수에서 제외된다
      for (const k of ["kneeTrophy", "kneeImpact", "sepLoad", "weightShift"]) {
        eq(rowStatus(r.report, k), "ref", `정면 프로 서브 ${k} 상태 ref`);
        ok(!flagKeys(r.report).includes(k), `정면 프로 서브 ${k} 이탈 목록에 없음`);
      }
      eq(rowStatus(r.report, "shoulderElev"), "ok", "정면 프로 서브 어깨 거상 ok");
      eq(rowStatus(r.report, "elbowImpact"), "ok", "정면 프로 서브 팔꿈치 각도 ok");

      // 2D 대조를 빼면(같은 프레임에서 lm 만 제거) 예전처럼 거짓 감점이 살아난다 → 2D 신뢰도 장치가 이 점수를 지킨다.
      const noLm = r.frames.map(f => ({ ...f, lm: null }));
      const rNo2D = evaluate("serve", measure(noLm, r.idx, "R", "serve", {}));
      ok(rNo2D.score < 50, `2D 대조 없으면 거짓 감점으로 점수 급락 (${rNo2D.score})`);
      ok(flagKeys(rNo2D).includes("sepLoad") && flagKeys(rNo2D).includes("kneeTrophy"), "2D 대조 없으면 sepLoad·kneeTrophy 거짓 이탈");
      ok(r.report.score - rNo2D.score >= 30, `2D 대조 보호 효과 ≥30점 (${rNo2D.score} → ${r.report.score})`);
      say(`B. 정면 프로 서브(이슈 #1): ${rNo2D.score}(2D 대조 없음) → ${r.report.score} ${r.report.grade} · 이탈 0 · ref 4`);
    }
  }

  // B2. 측면 스톡 서브 픽스처 — 정상 실영상
  {
    const doc = loadFixture("serve_side_stock_30fps.json.gz");
    const r = runVideo(doc, "serve", "R");
    ok(r, "측면 스톡 서브 파이프라인");
    if (r) {
      eq(r.a.imp, 58, "측면 스톡 서브 임팩트 프레임");
      eq(r.report.score, 92, "측면 스톡 서브 점수(황금값)");
      eq(r.report.grade, "아주 좋아요", "측면 스톡 서브 등급");
      eq(r.report.flagged.length, 0, "측면 스톡 서브 이탈 0");
      eq(rowStatus(r.report, "wristHeight"), "ok", "측면 스톡 서브 손목 높이 ok");
      eq(rowStatus(r.report, "sepLoad"), "ok", "측면 스톡 서브 어깨-골반 회전차 ok");
      eq(rowStatus(r.report, "kneeImpact"), "ref", "측면 스톡 서브 타점 무릎 굴곡 ref");
      eq(rowStatus(r.report, "weightShift"), "ref", "측면 스톡 서브 체중 이동 ref(오버헤드)");
      ok(r.report.score >= 85, `측면 스톡 서브 점수 ≥85 (${r.report.score})`);
      say(`B. 측면 스톡 서브: ${r.report.score} ${r.report.grade} · 이탈 0 · ref 2`);
    }
  }

  // B3. 저장소 내장 실측 표준 서브(standard_motion.json · 40fps) — 같은 표준이 스스로 높은 점수
  {
    const doc = JSON.parse(readFileSync(path.join(ROOT, "standard_motion.json"), "utf8"));
    const m = doc.motions.serve;
    const frames = m.frames.map(f => ({ t: f.t, wlm: f.wlm.map(q => ({ x: q[0], y: q[1], z: q[2], visibility: 1 })), lm: null }));
    const rep = evaluate("serve", measure(frames, m.phaseIdx, "R", "serve", {}));
    eq(rep.score, 89, "실측 표준 서브 점수(황금값)");
    eq(rep.grade, "좋아요", "실측 표준 서브 등급");
    eq(rep.flagged.length, 0, "실측 표준 서브 이탈 0");
    say(`B. 실측 표준 서브(standard_motion.json): ${rep.score} ${rep.grade}`);
    // B4. 순위: 스톡(92) > 실측 표준(89) > 정면 프로(78) — 모두 '좋아요' 이상
    const front = evaluate("serve", measure(smoothFrames(loadFixture("serve_front_pro_30fps.json.gz").frames), [86, 91, 107, 113, 116, 132, 141], "R", "serve", { W: 1280, H: 720 }));
    ok(92 > rep.score && rep.score > front.score, `실서브 순위 스톡(92) > 표준(${rep.score}) > 정면프로(${front.score})`);
    ok(front.score >= 70, "정면 프로 서브 ≥70");
  }
}

// ── C. 합성 변형 ─────────────────────────────────────────────────────────────
const cloneFrames = (fs) => fs.map(f => ({ ...f, wlm: f.wlm ? f.wlm.map(p => ({ ...p })) : f.wlm, lm: f.lm ? f.lm.map(p => ({ ...p })) : f.lm }));

// 경직: 모든 프레임을 첫 프레임(준비 자세) 쪽으로 k 배로 축소 — 스윙 진폭이 줄어든 "뻣뻣한" 동작
function stiffen(frames, k) {
  const base = frames[0].wlm;
  return cloneFrames(frames).map(f => ({
    ...f, wlm: f.wlm.map((p, j) => ({
      ...p, x: base[j].x + k * (p.x - base[j].x), y: base[j].y + k * (p.y - base[j].y), z: base[j].z + k * (p.z - base[j].z),
    })),
  }));
}
// 어깨 회전 부족: ready→load 구간에서 상체(어깨선)의 수평 회전(yaw)을 ready 기준 k 배로 억제
function reduceShoulderTurn(frames, phaseIdx, k) {
  const out = cloneFrames(frames);
  const yawOf = (f) => Math.atan2(f.wlm[12].z - f.wlm[11].z, f.wlm[12].x - f.wlm[11].x);
  const yR = yawOf(frames[phaseIdx[0]]);
  const upper = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22];
  for (let i = 0; i < out.length; i++) {
    const f = out[i];
    const y = yawOf(f);
    const w = Math.max(0, Math.min(1, (i - phaseIdx[0]) / Math.max(1, phaseIdx[2] - phaseIdx[0])));
    const ty = yR + k * (y - yR);
    const d = (y - ty) * w;                   // +Y 축 회전량(라디안)
    const cx = (f.wlm[11].x + f.wlm[12].x) / 2, cz = (f.wlm[11].z + f.wlm[12].z) / 2;
    const c = Math.cos(d), s = Math.sin(d);
    for (const j of upper) {
      const p = f.wlm[j]; const dx = p.x - cx, dz = p.z - cz;
      p.x = cx + c * dx + s * dz; p.z = cz - s * dx + c * dz;
    }
  }
  return out;
}
function shiftImpact(phaseIdx, d) {
  const idx = phaseIdx.slice();
  idx[4] = Math.max(idx[2] + 1, Math.min(idx[5] - 1, idx[4] + d));
  return idx;
}

function sectionC() {
  const o = buildStandard("forehand", "R");
  const norm = evaluate("fh", measure(o.frames, o.phaseIdx, "R", "fh", {}));
  eq(norm.score, 98, "합성 표준 포핸드 정상 점수(황금값)");
  eq(norm.grade, "아주 좋아요", "합성 표준 포핸드 등급");
  eq(norm.flagged.length, 0, "합성 표준 포핸드 이탈 0");

  // C1. 경직된 모션 — 점수 급락, 어깨 회전·회전차·팔꿈치가 원인으로 지목
  const stiff = evaluate("fh", measure(stiffen(o.frames, 0.45), o.phaseIdx, "R", "fh", {}));
  eq(stiff.score, 34, "경직(k=0.45) 포핸드 점수(황금값)");
  eq(stiff.grade, "기준과 차이 큼", "경직(k=0.45) 등급");
  ok(stiff.flagged.length >= 2, `경직(k=0.45) 이탈 ≥2 (${stiff.flagged.length})`);
  eq(stiff.top && stiff.top.k, "shoulderTurn", "경직(k=0.45) top = 어깨 회전");
  eq(stiff.top.dir, 0, "경직(k=0.45) 어깨 회전 부족 방향(low)");
  ok(flagKeys(stiff).includes("sepLoad") && flagKeys(stiff).includes("elbowImpact"), "경직(k=0.45) sepLoad·elbowImpact 이탈 포함");
  ok(norm.score - stiff.score >= 50, `정상(${norm.score}) − 경직(${stiff.score}) ≥ 50`);
  // 경직이 심할수록 더 낮다
  const st06 = evaluate("fh", measure(stiffen(o.frames, 0.6), o.phaseIdx, "R", "fh", {}));
  ok(stiff.score < st06.score && st06.score < norm.score, `경직 순위: k0.45(${stiff.score}) < k0.6(${st06.score}) < 정상(${norm.score})`);

  // C2. 어깨 회전 부족 — shoulderTurn·sepLoad 가 low 로 지목, 점수 하락
  const sh = evaluate("fh", measure(reduceShoulderTurn(o.frames, o.phaseIdx, 0.5), o.phaseIdx, "R", "fh", {}));
  eq(sh.score, 40, "어깨 회전 부족(k=0.5) 점수(황금값)");
  eq(rowStatus(sh, "shoulderTurn"), "low", "어깨 회전 부족 shoulderTurn low");
  eq(rowStatus(sh, "sepLoad"), "low", "어깨 회전 부족 sepLoad low");
  ok(flagKeys(sh).includes("shoulderTurn"), "어깨 회전 부족 이탈 목록에 shoulderTurn");
  ok(sh.score < norm.score - 40, `어깨 회전 부족(${sh.score}) < 정상(${norm.score}) − 40`);

  // C3. 임팩트 오류 — 타점 국면이 10프레임 어긋나면 타점 지표가 무너진다
  const impEarly = evaluate("fh", measure(o.frames, shiftImpact(o.phaseIdx, -10), "R", "fh", {}));
  eq(impEarly.score, 45, "임팩트 −10프레임 포핸드 점수(황금값)");
  eq(impEarly.top && impEarly.top.k, "elbowImpact", "임팩트 −10프레임 top = 팔꿈치 각도");
  eq(impEarly.top.dir, 0, "임팩트 −10프레임 팔꿈치 각도 low");
  ok(impEarly.score < norm.score - 40, `임팩트 오류(${impEarly.score}) < 정상(${norm.score}) − 40`);
  const impLate = evaluate("fh", measure(o.frames, shiftImpact(o.phaseIdx, 10), "R", "fh", {}));
  eq(impLate.score, 43, "임팩트 +10프레임 포핸드 점수(황금값)");
  ok(flagKeys(impLate).includes("elbowImpact") && flagKeys(impLate).includes("wristHeight"), "임팩트 +10프레임 elbowImpact·wristHeight 이탈");
  // 5프레임(약 0.17초) 정도의 작은 어긋남은 아직 치명적이지 않다(순위: 정상 > ±5 > ±10)
  const impE5 = evaluate("fh", measure(o.frames, shiftImpact(o.phaseIdx, -5), "R", "fh", {}));
  const impL5 = evaluate("fh", measure(o.frames, shiftImpact(o.phaseIdx, 5), "R", "fh", {}));
  ok(norm.score > impE5.score && norm.score > impL5.score && impE5.score > impEarly.score && impL5.score > impLate.score,
    `임팩트 어긋남 순위: 정상(${norm.score}) > ±5(${impE5.score}/${impL5.score}) > ±10(${impEarly.score}/${impLate.score})`);

  // C4. 실측 서브에서도 같은 원리 — 임팩트 +5프레임(0.17초) 어긋나면 손목 높이·어깨 거상이 이탈
  {
    const doc = loadFixture("serve_side_stock_30fps.json.gz");
    const r = runVideo(doc, "serve", "R");
    const bad = evaluate("serve", measure(r.frames, shiftImpact(r.idx, 5), "R", "serve", { W: doc.W, H: doc.H }));
    eq(bad.score, 36, "임팩트 +5프레임 스톡 서브 점수(황금값)");
    eq(bad.top && bad.top.k, "wristHeight", "임팩트 +5프레임 서브 top = 손목 높이");
    eq(bad.top.dir, 0, "임팩트 +5프레임 서브 손목 높이 low");
    ok(bad.score < r.report.score - 40, `서브 임팩트 오류(${bad.score}) ≪ 정상(${r.report.score})`);
    // 경직 변형: 실측 서브도 점수 급락 + 원인 지표
    const st = evaluate("serve", measure(stiffen(r.frames, 0.55), r.idx, "R", "serve", { W: doc.W, H: doc.H }));
    eq(st.score, 38, "경직(k=0.55) 스톡 서브 점수(황금값)");
    ok(flagKeys(st).includes("wristHeight") && flagKeys(st).includes("sepLoad") && flagKeys(st).includes("kneeTrophy"), "경직 서브 이탈: wristHeight·sepLoad·kneeTrophy");
    say(`C. 표준 포핸드 정상 ${norm.score} → 경직 ${stiff.score} → 어깨 회전 부족 ${sh.score} → 임팩트 오류 ${impEarly.score}/${impLate.score} (순위 유지)`);
    say(`C. 스톡 서브 정상 ${r.report.score} → 경직 ${st.score} → 임팩트 오류 ${bad.score}`);
  }
}

// ── D. 결정론 ────────────────────────────────────────────────────────────────
function sectionD() {
  const doc = loadFixture("serve_front_pro_30fps.json.gz");
  const r1 = runVideo(doc, "serve", "R");
  const r2 = runVideo(doc, "serve", "R");
  ok(JSON.stringify(r1.report) === JSON.stringify(r2.report), "결정론: 같은 입력 두 번 → 같은 report");
  ok(JSON.stringify(r1.idx) === JSON.stringify(r2.idx), "결정론: 같은 국면 인덱스");
  const o = buildStandard("forehand", "R");
  ok(JSON.stringify(evaluate("fh", measure(o.frames, o.phaseIdx, "R", "fh", {}))) === JSON.stringify(evaluate("fh", measure(o.frames, o.phaseIdx, "R", "fh", {}))), "결정론: 합성 표준 포핸드");
}

// ── 실행 ─────────────────────────────────────────────────────────────────────
sectionA();
sectionB();
sectionC();
sectionD();

console.log("SwingCheck 채점 회귀 테스트");
for (const l of caseLines) console.log("  · " + l);
console.log(`  · 검사 ${pass + fails.length}건`);
if (fails.length) {
  console.error("\nFAIL " + fails.length + "건:");
  for (const f of fails) console.error("  ✗ " + f);
  process.exit(1);
}
console.log("\nPASS — 채점 회귀 " + pass + "건 모두 통과");
