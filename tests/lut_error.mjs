// 3.14: 런타임 보정 LUT vs 원본 함수 최대 오차 실측 (Node 24, DOM 없음)
//   node tests/lut_error.mjs            → 요약 출력 (JSON 은 --json=path 로 저장)
//   대상: serve_v42 (srvSmoothArm · srvTossRollAt) · bh2 (leftGripWeightAt)
//   궤적 기하(라켓 헤드·손·공)는 원본과의 오차를 rig unit / 도(deg) / 가중치로 잰다.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import * as THREE from "../vendor/three.module.js";
import { buildSplineMotion, RIG_UNIT_M } from "../serve3d/js/mocap.js";
import {
  buildRuntimeLuts, srvSmoothArmRef, srvSmoothArmLut, srvSmoothSigma,
  srvTossRollRef, srvTossRollLut, leftGripWeightRef, leftGripWeightLut,
  lutInfo,
} from "../serve3d/js/serve_lut.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DATA = path.join(HERE, "..", "serve3d", "data");
const arg = process.argv.find((a) => a.startsWith("--json="));
const outPath = arg ? arg.slice(7) : "";

function loadMotion(name, isServe) {
  const meta = JSON.parse(readFileSync(path.join(DATA, name + ".json"), "utf8"));
  if (isServe) { meta.id = "serve"; meta.ko = meta.ko || "서브"; meta.en = meta.en || "SERVE"; }
  const buf = readFileSync(path.join(DATA, name + ".bin"));
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  return buildSplineMotion(meta, ab);
}
const deg = (a, b) => Math.acos(Math.max(-1, Math.min(1, a.dot(b) / (a.length() * b.length() + 1e-18)))) * 180 / Math.PI;

// ── serve: srvSmoothArm ──────────────────────────────────────────────────────
function checkServe() {
  const m = loadMotion("serve_v42", true);
  const lut = buildRuntimeLuts(m);
  const N = m.N, fps = m.fps;
  let maxPos = 0, maxPosAt = -1, maxVecDeg = 0, maxVecDegAt = -1, maxHandDeg = 0, maxRacket = 0, checked = 0;
  const vA = new THREE.Vector3(), vB = new THREE.Vector3();
  for (let f = 0; f <= N; f++) {
    const t = f / fps;
    if (!(srvSmoothSigma(t) > 0.0012)) continue;
    const frA = m.sampleAtTime(t); srvSmoothArmRef(m, frA, t);
    const frB = m.sampleAtTime(t); srvSmoothArmLut(lut, frB, t);
    checked++;
    for (const i of [14, 16, 18, 20, 22]) {
      const a = frA.nominalPts[i], b = frB.nominalPts[i];
      const d = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
      if (d > maxPos) { maxPos = d; maxPosAt = f; }
    }
    for (const i of [14, 16]) {
      const a = frA.pts[i], b = frB.pts[i];
      maxPos = Math.max(maxPos, Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z));
    }
    for (const [ka, kb] of [[frA.hand.m, frB.hand.m], [frA.hand.p, frB.hand.p], [frA.racket.shaft, frB.racket.shaft], [frA.racket.normal, frB.racket.normal]]) {
      const d = deg(vA.set(...ka), vB.set(...kb));
      if (d > maxVecDeg) { maxVecDeg = d; maxVecDegAt = f; }
    }
    for (const k of ["butt", "head"]) {
      const a = frA.racket[k], b = frB.racket[k];
      maxRacket = Math.max(maxRacket, Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]));
    }
  }
  return { checkedFrames: checked, maxPosRig: maxPos, maxPosM: maxPos * RIG_UNIT_M, maxPosAtFrame: maxPosAt, maxPosCm: maxPos * RIG_UNIT_M * 100,
    maxVecDeg, maxVecDegAtFrame: maxVecDegAt, maxRacketRig: maxRacket, maxRacketCm: maxRacket * RIG_UNIT_M * 100 };
}

// ── serve: srvTossRollAt ─────────────────────────────────────────────────────
function checkTossRoll() {
  const m = loadMotion("serve_v42", true);
  const lut = buildRuntimeLuts(m);
  let maxM = 0, maxP = 0, maxAt = -1, maxAtKnot = 0;
  for (let f = 0; f <= m.N; f++) {
    const a = srvTossRollRef(m, f), b = srvTossRollLut(lut, f);
    const dm = deg(a.m, b.m), dpp = deg(a.p, b.p);
    if (dm > maxM) { maxM = dm; maxAt = f; }
    if (dpp > maxP) maxP = dpp;
    if (f % 5 === 0) maxAtKnot = Math.max(maxAtKnot, dm, dpp);
  }
  return { maxMDeg: maxM, maxPDeg: maxP, maxAtFrame: maxAt, maxAtKnotDeg: maxAtKnot };
}

// ── leftGripWeightAt (양손 grips: bh2 · bh1 · fh) ──────────────────────────
function checkLeftGrip(name) {
  const m = loadMotion(name, false);
  const lut = buildRuntimeLuts(m);
  let maxW = 0, maxAt = -1, maxAtKnot = 0, min = 1, max = 0;
  for (let f = 0; f <= m.N; f++) {
    const a = leftGripWeightRef(m, f), b = leftGripWeightLut(lut, f);
    if (f % 50 === 0) { min = Math.min(min, a); max = Math.max(max, a); }
    const d = Math.abs(a - b);
    if (d > maxW) { maxW = d; maxAt = f; }
    if (f % 5 === 0) maxAtKnot = Math.max(maxAtKnot, d);
  }
  return { maxWeightErr: maxW, maxAtFrame: maxAt, maxAtKnot: maxAtKnot, weightRange: [+min.toFixed(4), +max.toFixed(4)], lutInfo: lutInfo(lut) };
}

const t0 = performance.now();
const out = {
  hz: 200,
  serve_v42: { lutInfo: lutInfo(buildRuntimeLuts(loadMotion("serve_v42", true))), smoothArm: checkServe(), tossRoll: checkTossRoll() },
  leftGrip: { bh2: checkLeftGrip("bh2"), bh1: checkLeftGrip("bh1"), fh: checkLeftGrip("fh") },
  elapsedMs: +(performance.now() - t0).toFixed(0),
};
if (outPath) writeFileSync(outPath, JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
