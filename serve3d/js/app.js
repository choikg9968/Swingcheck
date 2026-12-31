// 테니스 3D 프로 뷰어 — 전 스윙 통합 (strokes-3d-pro) — serve-3d-pro-v4.2 엔진 계승
// 포핸드 · 백핸드 · 포핸드 발리 · 백핸드 발리 · 스매시 — 실측 100Hz 광학 모캡(Tennis-MoCap, CC BY-SA 3.0) · 스윙별 200Hz(5ms) 노트 위
// 자연 3차 스플라인(C²)을 렌더 루프에서 임의 실수 t로 라이브 평가(0.01ms = 100kHz 가상 격자) · 0.4MB/스윙 · 180° 셔터 모션블러
//  · 상단 스윙 전환 바(한 페이지 · 전환 즉시) · 4단계(READY → TAKEBACK/TURN → CONTACT → FINISH) · 분리된 네온 레드 라켓(#ff2d55) · 네온 라임 공(#ccff00)
import * as THREE from "../../vendor/three.module.js";
import { loadHuman, createBodyInstance, applyPose, applyRightHand, applyGripWrap, applyLeftGrip, applyLeftHand, applyLeftCurl, applyHeadLook, createBodyMaterial, leftGripWeight, racketRadiusAt, racketArmAt, RACKET_DIM, solveTwoBoneIK } from "./rig.js";
import { buildSplineMotion, DIM, GRIP, RIG_UNIT_M, FLOOR_Y } from "./mocap.js";
import { STROKES, buildStages as buildStrokeStages } from "./strokes.js";
import { SRV, SRV_TOSS, srvSmoothSigma, buildRuntimeLuts, srvSmoothArmLut, srvTossRollLut, leftGripWeightLut, lutInfo } from "./serve_lut.js";

const D2R = Math.PI / 180;
const U = 1 / RIG_UNIT_M;                 // rig units per metre
const LIME_HEX = "#ccff00";
const RED = 0xff2d55, LIME = 0xccff00;

// 3.2: 비교 카드(표준 vs 내 스윙) 안에 넣을 때 — ?embed=1 이면 뷰어 크롬(전환 바·HUD설명·각도·독·출처)을 숨긴다
const QP = new URLSearchParams(location.search);
const EMBED = !!QP.get("embed");
if (EMBED) document.documentElement.classList.add("embed");
if (QP.get("bg") === "clear") document.documentElement.classList.add("embed-clear");

// 실제 테니스 코트 규격(m) — 베이스라인 x=0, 센터마크 z=0, 코트 안쪽 = +X
const COURT_M = {
  halfLen: 11.885, singlesHalf: 4.115, doublesHalf: 5.485,
  serviceFromBaseline: 11.885 - 6.40, baselineW: 0.10, lineW: 0.0508,
  centerMarkLen: 0.10, centerMarkW: 0.05,
};

let STAGES = [];

// 시점 프리셋: +X = 타겟(측면 화면의 오른쪽), +Z = 측면 카메라 방향.
const PRESETS = {
  side:  { label: "측면", deg: "0°",   az: 0 },
  diag:  { label: "대각", deg: "45°",  az: 45 },
  front: { label: "정면", deg: "90°",  az: 90 },
  back:  { label: "후면", deg: "180°", az: 180 },
};

// ── v3.11: 방송형 비주얼 상수 ────────────────────────────────────────────────
const CAM_MARGIN = 1.09;              // standalone 기본 프리셋 거리 +9% 여유 — 서브 토스·드롭에서 라켓 헤드가 화면 밖으로 잘리지 않게
const ORBIT_SWEEP_DEG = 6.0;          // 0..N 동안 총 6°(±3°) 방위각 스윕 — standalone 재생 중 · 정렬모드 아닐 때만
const COURT_SURFACE = { opacity: 0.55, alleyOpacity: 0.40, gridOpacity: 0.34 };   // v3.11 코트 바닥 톤 대비
const SHADOW_LOOK = { base: 1.0, min: 0.22, peakAlpha: 0.86, fade: 0.45, grow: 0.14 };   // v3.11 접지 그림자

const state = {
  ready: false, error: null,
  frame: 0, playing: false, speed: 0.15,
  az: PRESETS.side.az * D2R, el: 0.10, zoom: 1.0, panX: 0, panY: 0,
  preset: "side", dirty: true, clean: false,
  trajWide: false, trajWideK: 1, trajWideX: 0, focus: false,   // 3.13.1
  trajWideX0: 0,   // 3.13.1: 공 궤적 전체 보기 — 자동 fit (setTrajWide(on, zoomK, shiftX) 로 수동 배수 가능)
  shutter: true, shutterInfo: null,
  slowmo: false,                     // v3.8: 0.08× 임팩트 슬로모션 토글 (drop → contact 구간에서만 0.08× 로 부드럽게 감속)
  mirror: false, alignCfg: null,     // 3.3: 겹쳐 보기 좌우 반전 · 자동 정렬 설정
  orbitDeg: 0, camAzDeg: null,       // v3.11: 현재 적용된 오빗 방위각(도) · 실제 카메라 방위각(도)
  viewLock: null,                    // 3.15: 시점 자동 잠금 — { azDeg } 이 있으면 드래그 회전을 막고 이 방위각으로 고정(비교 카드의 '시점 잠금')
  size: { w: 1, h: 1, dpr: 1 },
  camTarget: new THREE.Vector3(0, 0.6, 0), camDist: 12, lock: null,
};
let motion = null, rig = null, bodyMat = null, groundY = FLOOR_Y;
let courtGroup = null, shadowMesh = null, racket = null, ball = null, ribbons = [], tossTube = null, launchTube = null, bounceRing = null;
let gltfAsset = null;
let strokeCache = {}, strokePromises = {}, currentStroke = null;
const kickerTextEl = document.getElementById("kickerText");
const cleanBadgeEl = document.getElementById("cleanBadge");

const canvas = document.getElementById("gl");
const hudEl = document.getElementById("hud");
const dockEl = document.getElementById("dock");
const anglesEl = document.getElementById("angles");
const svgLines = document.getElementById("ovLines");
const svgRings = document.getElementById("ovRings");
const svgCall = document.getElementById("ovCall");
const labelsEl = document.getElementById("labels");
const chipsEl = document.getElementById("chips");
const dotsEl = document.getElementById("dots");
const scrubEl = document.getElementById("scrub");
const timeEl = document.getElementById("timeRead");
const playBtn = document.getElementById("playBtn");
const speedsEl = document.getElementById("speeds");
const loadingEl = document.getElementById("loading");
const shutterBtn = document.getElementById("shutterBtn");
const shutter2d = document.getElementById("shutter2d");
const slowmoBtn = document.getElementById("slowmoBtn");
let shCtx = null;

let renderer, scene, camera;
const _v = new THREE.Vector3();
function v3(p) { return new THREE.Vector3(p.x, p.y, p.z || 0); }
function V3(p) { return new THREE.Vector3(p.x, p.y, p.z); }
function arr(v) { return [v.x, v.y, v.z]; }
function r1(x) { return Math.round(x * 10) / 10; }

// ── 텍스처/프롭 ──────────────────────────────────────────────────────────────
function glowTexture(rgb) {
  const c = document.createElement("canvas"); c.width = c.height = 128;
  const x = c.getContext("2d");
  const g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0.0, `rgba(${rgb},0.95)`);
  g.addColorStop(0.28, `rgba(${rgb},0.42)`);
  g.addColorStop(0.62, `rgba(${rgb},0.12)`);
  g.addColorStop(1.0, `rgba(${rgb},0)`);
  x.fillStyle = g; x.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
function stringTexture() {
  const c = document.createElement("canvas"); c.width = c.height = 256;
  const x = c.getContext("2d");
  x.clearRect(0, 0, 256, 256);
  x.strokeStyle = "rgba(255,226,235,0.95)"; x.lineWidth = 2.2;
  const n = 10;
  for (let i = 1; i < n; i++) {
    const p = (256 * i) / n;
    x.beginPath(); x.moveTo(p, 0); x.lineTo(p, 256); x.stroke();
    x.beginPath(); x.moveTo(0, p); x.lineTo(256, p); x.stroke();
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

// ── v3.12: 오버그립(화이트) 감김 텍스처 — 대각선 랩 심 + 은은한 음영 ──────────────────
function overgripTexture() {
  const c = document.createElement("canvas"); c.width = c.height = 256;
  const x = c.getContext("2d");
  x.fillStyle = "#f4f1e8"; x.fillRect(0, 0, 256, 256);
  // 대각선 랩(오버그립을 손잡이에 감은 결) — u 방향 한 바퀴(8주기)에 v로 128px 상승, 타일 경계에서도 연속
  for (let i = -8; i < 24; i++) {
    const x0 = i * 32;
    x.strokeStyle = "rgba(120,112,98,0.30)"; x.lineWidth = 2;
    x.beginPath(); x.moveTo(x0, 0); x.lineTo(x0 + 128, 256); x.stroke();
    x.strokeStyle = "rgba(255,255,255,0.55)"; x.lineWidth = 3;
    x.beginPath(); x.moveTo(x0 + 5, 0); x.lineTo(x0 + 133, 256); x.stroke();
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping; t.wrapT = THREE.RepeatWrapping; t.repeat.set(1, 3); t.anisotropy = 4;
  return t;
}

// ── v3.12: 반지름이 변하는 튜브(목 팔·브릿지) — Frenet 프레임으로 직접 생성 ──────────
function taperedTube(curve, radiusAt, tubularSeg, radialSeg) {
  const frames = curve.computeFrenetFrames(tubularSeg, false);
  const pos = [], norm = [], uv = [], idx = [];
  const P = new THREE.Vector3();
  for (let j = 0; j <= tubularSeg; j++) {
    const u = j / tubularSeg;
    curve.getPointAt(u, P);
    const r = radiusAt(u);
    const N = frames.normals[j], B = frames.binormals[j];
    for (let i = 0; i <= radialSeg; i++) {
      const v = i / radialSeg * Math.PI * 2;
      const cx = -Math.cos(v), cy = Math.sin(v);
      const nx = cx * N.x + cy * B.x, ny = cx * N.y + cy * B.y, nz = cx * N.z + cy * B.z;
      pos.push(P.x + r * nx, P.y + r * ny, P.z + r * nz);
      norm.push(nx, ny, nz);
      uv.push(j / tubularSeg, i / radialSeg);
    }
  }
  for (let j = 1; j <= tubularSeg; j++) for (let i = 1; i <= radialSeg; i++) {
    const a = (radialSeg + 1) * (j - 1) + (i - 1), b = (radialSeg + 1) * j + (i - 1);
    const c = (radialSeg + 1) * j + i, d = (radialSeg + 1) * (j - 1) + i;
    idx.push(a, b, d, b, c, d);
  }
  // 양끝 닫는 캡(위치·법선 복제한 팬) — 목 팔 시작부의 열린 관입이 보이지 않게
  const addCap = (j, P, r, sign) => {
    const T = frames.tangents[j].clone().multiplyScalar(sign);
    const N = frames.normals[j], B = frames.binormals[j];
    const base = pos.length / 3;
    pos.push(P.x, P.y, P.z); norm.push(T.x, T.y, T.z); uv.push(0.5, 0.5);
    for (let i = 0; i <= radialSeg; i++) {
      const v = i / radialSeg * Math.PI * 2;
      const cx = -Math.cos(v), cy = Math.sin(v);
      const nx = cx * N.x + cy * B.x, ny = cx * N.y + cy * B.y, nz = cx * N.z + cy * B.z;
      pos.push(P.x + r * nx, P.y + r * ny, P.z + r * nz); norm.push(T.x, T.y, T.z); uv.push(0.5, 0.5);
    }
    for (let i = 0; i < radialSeg; i++) {
      const a = base + 1 + i, b = base + 1 + i + 1;
      if (sign > 0) idx.push(base, b, a); else idx.push(base, a, b);
    }
  };
  const p0 = curve.getPointAt(0), p1 = curve.getPointAt(1);
  addCap(0, p0, radiusAt(0), -1);
  addCap(tubularSeg, p1, radiusAt(1), 1);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(norm, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  return geo;
}

// ── v3.12: 스트링 면 — 후프 타원 안쪽 + 목 브릿지 위로만 자른 격자(사각 리본) ─────────
function buildStringBed(R, RX, RY, CY) {
  const sRX = RX - 0.012, sRY = RY - 0.014;              // 후프 튜브 안쪽 가장자리에 닻
  const pos = [], idx = [];
  const W = 0.0036;                                       // 스트링 두께(≈2.0 mm)
  const addQuad = (p0, p1, p2, p3) => { const b = pos.length / 3; pos.push(...p0, ...p1, ...p2, ...p3); idx.push(b, b + 1, b + 2, b, b + 2, b + 3); };
  const bridgeTop = (x) => R.bridgeY + R.bridgeBow * Math.pow(x / R.bridgeHalf, 2) + R.bridgeR;
  // 메인 스트링(샤프트 방향 · x 일정): 브릿지 윗면(또는 타원 하단) → 타원 상단
  const nM = 21, xMax = sRX - 0.008;
  for (let i = 0; i < nM; i++) {
    const x = -xMax + (2 * xMax) * i / (nM - 1);
    const t = x / sRX; if (Math.abs(t) >= 0.999) continue;
    const h = sRY * Math.sqrt(1 - t * t);
    let yLo = CY - h, yHi = CY + h;
    if (Math.abs(x) < R.bridgeHalf) yLo = Math.max(yLo, bridgeTop(x) + 0.0025);
    if (yHi - yLo < 0.02) continue;
    addQuad([x - W / 2, yLo, 0], [x + W / 2, yLo, 0], [x + W / 2, yHi, 0], [x - W / 2, yHi, 0]);
  }
  // 크로스 스트링(폭 방향 · y 일정): 브릿지 위부터 타원 상단까지
  const y0 = R.bridgeY + R.bridgeBow + R.bridgeR + 0.006, nC = 19;
  const yTop = CY + sRY - 0.012;
  for (let i = 0; i < nC; i++) {
    const y = y0 + (yTop - y0) * i / (nC - 1);
    const t = (y - CY) / sRY; if (Math.abs(t) >= 0.999) continue;
    const h = sRX * Math.sqrt(1 - t * t);
    addQuad([-h, y - W / 2, 0], [h, y - W / 2, 0], [h, y + W / 2, 0], [-h, y + W / 2, 0]);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

function makeNeonRacket() {
  // 로컬 +Y = 샤프트(버트캡→헤드), +Z = 스트링 면 법선. 메시 원점 = 버트캡.
  // v3.12: 실제 테니스 라켓 실루엣 — 화이트 오버그립 + 다크 버트캡/칼라 + 오픈 V자 목(요크) +
  //        가로 브릿지 + 타원 후프(25×34 cm · 전체 0.685 m) + 브릿지 위 스트링 격자.
  const g = new THREE.Group();
  const R = RACKET_DIM;
  const RX = R.hoopRX, RY = R.hoopRY, CY = R.hoopCY;   // 후프 타원 — 튜브 y 스케일 보정값(외곽 0.25 × 0.34 m · 전체 0.685 m)
  // 매트/새틴 PBR — 장면의 3점 조명을 받아 빔 단면이 또렷하고, 자체 발광(emissive)으로 어느 각도에서도 읽힌다.
  const matFrame = new THREE.MeshStandardMaterial({ color: 0xf2334f, roughness: 0.42, metalness: 0.14, emissive: 0x8c1228, emissiveIntensity: 0.92 });
  const matGrip = new THREE.MeshStandardMaterial({ color: 0xf1eee4, map: overgripTexture(), roughness: 0.86, metalness: 0.02, emissive: 0x4a473f, emissiveIntensity: 0.70 });
  const matDark = new THREE.MeshStandardMaterial({ color: 0x232831, roughness: 0.52, metalness: 0.28, emissive: 0x0b0d12, emissiveIntensity: 0.85 });
  // v3.11 네온 글로우 완화 유지 — v3.12: 빔이 얇아진 만큼 후광은 더 옅게
  const matRedSoft = new THREE.MeshBasicMaterial({ color: RED, toneMapped: false, transparent: true, opacity: 0.06, blending: THREE.AdditiveBlending, depthWrite: false });
  const matString = new THREE.MeshBasicMaterial({ color: 0xffe1ea, transparent: true, opacity: 0.88, side: THREE.DoubleSide, depthWrite: false, toneMapped: false });

  // 1) 버트캡(다크 · 낮은 원통) + 화이트 오버그립(19 cm) + 다크 마감 테이프(칼라)
  const butt = new THREE.Mesh(new THREE.CylinderGeometry(R.buttR, R.buttR * 0.96, R.buttH, 20), matDark);
  butt.position.y = R.buttH / 2; g.add(butt);
  const buttLip = new THREE.Mesh(new THREE.TorusGeometry(R.buttR * 0.98, 0.0038, 6, 24), matDark);
  buttLip.rotation.x = Math.PI / 2; buttLip.position.y = R.buttH; g.add(buttLip);
  const gripLen = R.gripTop - R.buttH;
  const grip = new THREE.Mesh(new THREE.CylinderGeometry(R.gripR1, R.gripR0, gripLen, 24, 1, false), matGrip);
  grip.position.y = R.buttH + gripLen / 2; g.add(grip);
  const collarH = R.collarEnd - R.gripTop;
  const collar = new THREE.Mesh(new THREE.CylinderGeometry(R.collarR1, R.gripR1, collarH, 24), matDark);
  collar.position.y = R.gripTop + collarH / 2; g.add(collar);
  const collarTop = new THREE.Mesh(new THREE.TorusGeometry(R.collarR1, 0.0026, 6, 24), matDark);
  collarTop.rotation.x = Math.PI / 2; collarTop.position.y = R.collarEnd; g.add(collarTop);

  // 2) 오픈 V자 목(요크) — 두 팔이 칼라 위에서 갈라져 후프 아래 양옆으로 매끄럽게 합류
  const armRofY = (y) => { const u = Math.max(0, Math.min(1, (y - R.armY0) / (R.armY1 - R.armY0))); return R.armR0 + (R.armR1 - R.armR0) * u; };
  for (const s of [-1, 1]) {
    const pts = R.armPts.map(p => new THREE.Vector3(s * p[0], p[1], 0));
    pts[0] = new THREE.Vector3(s * R.armX0, R.armY0, 0);     // 칼라 바로 위에서 갈라져 나오는 V자 밀동
    pts.push(new THREE.Vector3(s * R.armJoin[0], R.armJoin[1], 0));
    const curve = new THREE.CatmullRomCurve3(pts, false, "centripetal", 0.5);
    const tmp = new THREE.Vector3();
    const arm = new THREE.Mesh(taperedTube(curve, (u) => { curve.getPointAt(u, tmp); return armRofY(tmp.y); }, 44, 14), matFrame); g.add(arm);
  }

  // 3) 가로 브릿지 — 목 창 위를 곱게 가로지르는 빔(가운데가 약간 아래로 처진 호)
  const bPts = [];
  for (let i = 0; i <= 6; i++) {
    const x = -R.bridgeHalf + (2 * R.bridgeHalf) * i / 6;
    bPts.push(new THREE.Vector3(x, R.bridgeY + R.bridgeBow * Math.pow(x / R.bridgeHalf, 2), 0));
  }
  const bCurve = new THREE.CatmullRomCurve3(bPts, false, "centripetal", 0.5);
  const bridge = new THREE.Mesh(taperedTube(bCurve, () => R.bridgeR, 24, 10), matFrame); g.add(bridge);

  // 4) 타원 후프(25 × 34 cm 외곽) + 옅은 소프트 글로우
  const hoop = new THREE.Mesh(new THREE.TorusGeometry(RX, R.tube, 14, 96), matFrame);
  hoop.position.y = CY; hoop.scale.set(1, R.hoopSY, 1); g.add(hoop);
  const hoopGlow = new THREE.Mesh(new THREE.TorusGeometry(RX, R.tube * 2.0, 8, 72), matRedSoft);
  hoopGlow.position.y = CY; hoopGlow.scale.set(1, R.hoopSY, 1); g.add(hoopGlow);

  // 5) 스트링 — 후프 안 + 브릿지 위로만 (목 창 안으로 새지 않는다)
  const bed = new THREE.Mesh(buildStringBed(R, RX, RY, CY), matString);
  bed.renderOrder = 2; g.add(bed);

  // 6) 하늘빛 옅은 헤일로
  const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture("255,45,85"), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.11, toneMapped: false }));
  glow.position.y = CY; glow.scale.set(0.84, 0.84, 1); g.add(glow);
  g.userData.glow = { haloOpacity: +glow.material.opacity.toFixed(3), haloScale: 0.84, softOpacity: +matRedSoft.opacity.toFixed(3),
    hoopGlowTube: +(R.tube * 2.0).toFixed(4), filmOpacity: 0, coreColor: "#" + new THREE.Color(0xf2334f).getHexString(),
    haloOpacity_310: 0.50, softOpacity_310: 0.22, filmOpacity_310: 0.14, hoopGlowTube_310: 0.046, haloScale_310: 1.05 };
  // v3.12 실측 치수(검증용) — 로컬 단위와 미터
  g.userData.dims = { totalLocal: +(R.total).toFixed(4), totalM: +(R.total * 0.5641216).toFixed(4), hoopW_M: +((RX + R.tube) * 2 * 0.5641216).toFixed(4), hoopL_M: +((RY + R.tube * R.hoopSY) * 2 * 0.5641216).toFixed(4),
    gripM: +((R.gripTop - R.buttH) * 0.5641216).toFixed(4), hoopCY: +CY.toFixed(4), bridgeY: R.bridgeY, windowBottomY: R.collarEnd, armJoinY: R.armJoin[1] };
  return g;
}

function makeBall() {
  const g = new THREE.Group();
  const m = new THREE.Mesh(new THREE.SphereGeometry(0.082, 22, 16), new THREE.MeshBasicMaterial({ color: LIME, toneMapped: false }));
  g.add(m);
  const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture("204,255,0"), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.7, toneMapped: false }));
  halo.scale.set(0.62, 0.62, 1); g.add(halo);
  return g;
}

class Ribbon {
  // 3.14: 매 프레임 지오메트리/버퍼를 새로 만들지 않는다 — 정적 pos/col 버퍼 + 정적 CatmullRomCurve3 를
  //       재사용하고, 프레임마다 정점 값만 채운 뒤 setDrawRange 로 활성 구간을 갱신한다.
  constructor(scene, M, width, alphaHead) {
    this.M = M; this.width = width; this.alphaHead = alphaHead;
    const n = M * 2;
    this.pos = new Float32Array(n * 3);
    this.col = new Float32Array(n * 4);
    const idx = [];
    for (let i = 0; i < M - 1; i++) {
      const a = i * 2, b = a + 1, c = a + 2, d = a + 3;
      idx.push(a, b, c, b, d, c);
    }
    this.geo = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(this.pos, 3);
    this.colAttr = new THREE.BufferAttribute(this.col, 4);
    this.geo.setAttribute("position", this.posAttr);
    this.geo.setAttribute("color", this.colAttr);
    this.geo.setIndex(idx);
    this.geo.setDrawRange(0, 0);
    this.mat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, toneMapped: false });
    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.renderOrder = 5;
    scene.add(this.mesh);
    this._res = [];
    for (let i = 0; i < M; i++) this._res.push(new THREE.Vector3());
    // 샘플 → 스무딩 포인트 풀 (Vector3 재사용) · 단일 커브 객체 재사용
    this._pool = [];
    this._sm = [];
    this._curve = new THREE.CatmullRomCurve3([], false, "centripetal", 0.5);
    this._tan = new THREE.Vector3(); this._view = new THREE.Vector3(); this._side = new THREE.Vector3(); this._p = new THREE.Vector3();
    this._cap = 0;
  }
  _ensureCap(n) {
    while (this._pool.length < n) this._pool.push(new THREE.Vector3());
    if (this._cap < n) this._cap = n;
  }
  // 샘플 배열(Vector3[])을 내부 풀로 복사 + 0.25/0.5/0.25 스무딩 (원본과 같은 식)
  _prep(samples) {
    const n = samples.length;
    this._ensureCap(n);
    const sm = this._sm;
    sm.length = n;
    for (let i = 0; i < n; i++) { const v = this._pool[i]; v.copy(samples[i]); sm[i] = v; }
    for (let i = 1; i < n - 1; i++) {
      sm[i].copy(samples[i - 1]).multiplyScalar(0.25).addScaledVector(samples[i], 0.5).addScaledVector(samples[i + 1], 0.25);
    }
    this._curve.points = sm;
    return n;
  }
  // v3.2: speeds(샘플별 정규화 헤드 속도 0..1)로 폭·투명도를 속도에 연동. v3.7: boost(0..1) 임팩트 강조.
  // 3.14: frac(0..1) — 곡선 파라미터 [0, frac] 구간만 그린다(전체 경로 리본 ribbons[2] 를 매 프레임 다시 만들지 않기 위함). 기본 1.
  update(samples, camPos, speeds, boost, frac) {
    const M = this.M;
    if (!samples || samples.length < 2) { this.mesh.visible = false; this.last = null; return; }
    const bt = Math.max(0, Math.min(1, boost || 0));
    const cR = 0.78 + 0.22 * bt, cG = 1.0 - 0.06 * bt, cB = 0.12 + 0.55 * bt;    // 라임 → 밝은 골드빛
    const wK = 1 + 0.30 * bt, aK = 1 + 0.55 * bt;
    let aMax = 0;
    const n = this._prep(samples);
    const curve = this._curve, tan = this._tan, view = this._view, side = this._side, p = this._p;
    const span = (frac === undefined) ? 1 : Math.max(0, Math.min(1, frac));
    const spdAt = (fi) => {
      if (!speeds) return 1;
      const i0 = Math.min(n - 1, Math.floor(fi)), i1 = Math.min(n - 1, i0 + 1), fu = fi - i0;
      return speeds[i0] * (1 - fu) + speeds[i1] * fu;
    };
    for (let i = 0; i < M; i++) {
      const u = i / (M - 1);
      const uu = u * span;
      curve.getPoint(uu, p);
      curve.getTangent(uu, tan).normalize();
      view.copy(camPos).sub(p).normalize();
      side.crossVectors(tan, view);
      if (side.lengthSq() < 1e-8) side.set(1, 0, 0);
      side.normalize();
      const v = Math.max(0, Math.min(1, spdAt(uu * (n - 1))));
      const accel = 0.16 + 0.84 * Math.pow(v, 1.25);              // 속도 → 가속감(느린 구간 감쇠)
      const w = this.width * (0.16 + 0.84 * Math.pow(u, 0.8)) * (0.35 + 0.75 * accel) * wK;
      const a = Math.min(1, this.alphaHead * Math.min(1, Math.max(0, u / 0.42)) * (0.25 + 0.75 * accel) * aK);
      if (a > aMax) aMax = a;
      const o = i * 6, o2 = o + 3;
      this.pos[o] = p.x - side.x * w * 0.5; this.pos[o + 1] = p.y - side.y * w * 0.5; this.pos[o + 2] = p.z - side.z * w * 0.5;
      this.pos[o2] = p.x + side.x * w * 0.5; this.pos[o2 + 1] = p.y + side.y * w * 0.5; this.pos[o2 + 2] = p.z + side.z * w * 0.5;
      const co = i * 8;   // (i*2 vertices) * 4 floats
      this.col[co] = cR; this.col[co + 1] = cG; this.col[co + 2] = cB; this.col[co + 3] = a;
      this.col[co + 4] = cR; this.col[co + 5] = cG; this.col[co + 6] = cB; this.col[co + 7] = a;
    }
    this.geo.setDrawRange(0, (M - 1) * 6);
    this.posAttr.needsUpdate = true; this.colAttr.needsUpdate = true;
    this.mesh.visible = true;
    this.last = { boost: bt, color: [cR, cG, cB], alphaMax: aMax, widthScale: wK };
  }
  hide() { this.mesh.visible = false; this.last = null; }
}

// ── 실제 규격 비율 코트 (베이스라인 x=0 · 센터마크 z=0 · 코트 안쪽 +X) ──────────
function buildCourt(gy) {
  const g = new THREE.Group();
  const yLine = gy + 0.004;
  const flat = (x0, x1, z0, z1, color, opacity, y, order) => {
    const w = (x1 - x0) * U, d = (z1 - z0) * U;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, toneMapped: false }));
    m.rotation.x = -Math.PI / 2;
    m.position.set((x0 + x1) / 2 * U, y, (z0 + z1) / 2 * U);
    m.renderOrder = (order === undefined ? 3 : order);
    g.add(m);
    return m;
  };
  const C = COURT_M;
  // ── v3.11: 코트 표면 톤 대대 — 안쪽 싱글 코트 슬레이트 판 + 복식 앨리(조금 더 어둡게)로 바닥 깊이와
  //   라인·그림자 대비를 살린다. (반투명 · depthWrite false · 맨 아래 렌더 순서 0)
  flat(0, C.halfLen, -C.singlesHalf, C.singlesHalf, 0x203e6a, COURT_SURFACE.opacity, gy + 0.0006, 0);          // 싱글 코트
  flat(0, C.halfLen, C.singlesHalf, C.doublesHalf, 0x112740, COURT_SURFACE.alleyOpacity, gy + 0.0005, 0);       // 듀스 앨리
  flat(0, C.halfLen, -C.doublesHalf, -C.singlesHalf, 0x112740, COURT_SURFACE.alleyOpacity, gy + 0.0005, 0);     // 애드 앨리
  // 아주 옅은 바닥 그리드(깊이감용) — v3.11 선·간격 톤을 한 단계 올림
  const grid = new THREE.GridHelper(34 * U, 68, 0x44618a, 0x1d2e44);
  grid.material.transparent = true; grid.material.opacity = COURT_SURFACE.gridOpacity; grid.material.depthWrite = false; grid.material.toneMapped = false;
  grid.position.set(0, gy + 0.001, 0); grid.renderOrder = 1; g.add(grid);

  // ── 강조 3요소: 베이스라인(두께 강조) · 센터마크 · 듀스 사이드라인 (선명한 흰색) ──
  flat(-C.baselineW / 2, C.baselineW / 2, -C.doublesHalf, C.doublesHalf, 0xffffff, 0.98, yLine + 0.004, 6);      // 베이스라인 (10 cm 폭)
  flat(0, C.centerMarkLen, -C.centerMarkW / 2, C.centerMarkW / 2, 0xffffff, 0.98, yLine + 0.004, 6);           // 센터마크 (10×5 cm)
  flat(0, C.halfLen, C.singlesHalf - C.lineW / 2, C.singlesHalf + C.lineW / 2, 0xffffff, 0.95, yLine + 0.003, 5); // 듀스 사이드라인(z=+4.115 m)

  // ── 보조 라인(같은 실제 비율, 은은하게): 애드 사이드라인 · 복식 사이드라인 · 서비스라인 · 센터서비스라인 · 네트 ──
  flat(0, C.halfLen, -C.singlesHalf - C.lineW / 2, -C.singlesHalf + C.lineW / 2, 0xdbe6f5, 0.42, yLine, 4);
  flat(0, C.halfLen, C.doublesHalf - C.lineW / 2, C.doublesHalf + C.lineW / 2, 0xdbe6f5, 0.34, yLine, 4);
  flat(0, C.halfLen, -C.doublesHalf + C.lineW / 2, -C.doublesHalf - C.lineW / 2 + 0.0001, 0xdbe6f5, 0.34, yLine, 4);
  flat(C.serviceFromBaseline - C.lineW / 2, C.serviceFromBaseline + C.lineW / 2, -C.singlesHalf, C.singlesHalf, 0xdbe6f5, 0.42, yLine, 4);
  flat(C.serviceFromBaseline, C.halfLen, -C.lineW / 2, C.lineW / 2, 0xdbe6f5, 0.42, yLine, 4);
  flat(C.halfLen - 0.03, C.halfLen + 0.03, -6.40, 6.40, 0xdbe6f5, 0.30, yLine, 4);

  // 이동형 접지 그림자 — v3.11 한층 진하게: 접지 시 또렷한 코어 + 부드러운 바깥 테두리
  const c = document.createElement("canvas"); c.width = c.height = 128;
  const x = c.getContext("2d");
  const rg = x.createRadialGradient(64, 64, 4, 64, 64, 62);
  rg.addColorStop(0, `rgba(0,0,0,${SHADOW_LOOK.peakAlpha})`); rg.addColorStop(0.52, "rgba(0,0,0,0.38)"); rg.addColorStop(1, "rgba(0,0,0,0)");
  x.fillStyle = rg; x.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  shadowMesh = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 1.9), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, opacity: SHADOW_LOOK.base }));
  shadowMesh.rotation.x = -Math.PI / 2; shadowMesh.position.y = gy + 0.002; shadowMesh.renderOrder = 2;
  shadowMesh.userData.look = { ...SHADOW_LOOK, base_310: 0.85, min_310: 0.18, peakAlpha_310: 0.62, fade_310: 0.35, grow_310: 0.10 };
  g.add(shadowMesh);
  return g;
}

// ── 시점/프레이밍 (v3.1: 프레임별 동적 프레이밍 — 인체·라켓·베이스라인이 화면 세로의 65~72%) ──
const TARGET_FILL = 0.70;                 // 기본 프레이밍: 콘텐츠(지면→머리/라켓 최상단)가 화면 H의 70%
const fit = { target: new THREE.Vector3(0, 0.65, 0), dist: 12, frames: null, cache: null };

const FIT_STEP = 10;                       // v4.0: fit cache on the 100Hz-equivalent grid (dense frame / 10)
function buildFitPoints() {
  const out = [];
  for (let g = 0; g * FIT_STEP <= motion.N; g++) {
    const fr = motion.frames[g * FIT_STEP]; const a = [];
    for (let k = 0; k < 33; k++) a.push(v3(fr.pts[k]));
    a.push(new THREE.Vector3(fr.pts[0].x, fr.pts[0].y + 0.26, fr.pts[0].z));   // 두상 꼭대기 여유
    const h = fr.racket.head, R = 0.30;                                          // 라켓 후프 반경 여유
    a.push(new THREE.Vector3(h[0] + R, h[1], h[2]), new THREE.Vector3(h[0] - R, h[1], h[2]),
      new THREE.Vector3(h[0], h[1] + R, h[2]), new THREE.Vector3(h[0], h[1] - R, h[2]),
      new THREE.Vector3(h[0], h[1], h[2] + R), new THREE.Vector3(h[0], h[1], h[2] - R));
    // 베이스라인(지면 기준): 골반 z 주변
    const hz = (fr.pts[23].z + fr.pts[24].z) / 2;
    for (const dz of [-0.5, 0, 0.5]) a.push(new THREE.Vector3(0, groundY + 0.02, hz + dz));
    a.push(new THREE.Vector3(0.22, groundY + 0.02, hz));
    out.push(a);
  }
  fit.frames = out;
  fit.cache = null;
}

function safeRect() {
  const W = state.size.w, H = state.size.h;
  if (state.clean || state.focus) return { l: 10, t: 10, r: W - 10, b: H - 10 };
  const hud = hudEl.getBoundingClientRect(), dock = dockEl.getBoundingClientRect(), ang = anglesEl.getBoundingClientRect();
  let l = 10, t = 10, r = W - 10, b = H - 10;
  if (W >= 640) {
    l = Math.max(12, hud.right + 14);
    t = Math.max(12, Math.min(hud.bottom, ang.bottom) + 4);
    b = Math.min(H - 12, dock.top - 6);
  } else {
    t = Math.max(10, Math.max(hud.bottom, ang.bottom) + 6);
    b = Math.min(H - 10, dock.top - 6);
    l = 8; r = W - 8;
  }
  if (b - t < 120) { t = 10; b = H - 10; }
  const pad = 12;
  return { l: l + pad, t: t + pad, r: r - pad, b: b - pad };
}

// 목표 콘텐츠 박스: safe 안에서 세로 = TARGET_FILL*H(단 safe 높이의 98.5% 이내), 가로 = safe 폭
// ── 3.13.1: 궤적넓게 자동 맞춤 — 선수 전 프레임 + 공 궤적(전·후·토스·런치) + 라켓 헤드 궤적 전체가 화면에 꽉 차게 ──
const _wideFit = { ptsFor: null, pts: null, key: null, target: new THREE.Vector3(), d: 12 };
function wideFitPoints() {
  if (_wideFit.ptsFor === motion && _wideFit.pts) return _wideFit.pts;
  const pts = [];
  if (fit.frames) for (const arr of fit.frames) for (const p of arr) pts.push(p);
  // 선수 중심(공 궤적은 가까운 구간만 — 8~17m 먼 선분까지 넣으면 선수가 수 px 로 줄어든다)
  const pc = new THREE.Vector3(0, 0, 0), n0 = fit.frames ? fit.frames.length : 1;
  if (fit.frames) for (const arr of fit.frames) { const q = arr[Math.min(6, arr.length - 1)]; pc.x += q.x; pc.y += q.y; pc.z += q.z; }
  pc.multiplyScalar(1 / Math.max(1, n0));
  const near = (x, z) => Math.hypot(x - pc.x, z - pc.z) <= 3.4;
  const st = Math.max(1, Math.round(motion.N / 180));
  for (let f = 0; f <= motion.N; f += st) {
    const fr = motion.frames[f]; if (!fr) continue;
    const h = fr.racket && fr.racket.head;
    if (h) pts.push(new THREE.Vector3(h[0], h[1], h[2]));
    const b = fr.ballHeld || fr.ball;
    if (b && near(b[0], b[2])) pts.push(new THREE.Vector3(b[0], b[1], b[2]));
  }
  for (const arr of [motion.inLine, motion.outLine, motion.tossLine, motion.launchLine]) {
    if (!arr) continue;
    for (const q of arr) if (q && isFinite(q.x) && near(q.x, q.z)) pts.push(new THREE.Vector3(q.x, q.y, q.z));
  }
  _wideFit.ptsFor = motion; _wideFit.pts = pts;
  return pts;
}
function solveWideFit(az, el, w, h, box) {
  const key = [currentStroke, az.toFixed(4), el.toFixed(4), w, h, box.l | 0, box.t | 0, box.r | 0, box.b | 0].join("|");
  if (_wideFit.key === key) return _wideFit;
  const pts = wideFitPoints();
  let mnx = 1e9, mxx = -1e9, mny = 1e9, mxy = -1e9, mnz = 1e9, mxz = -1e9;
  for (const p of pts) { if (p.x < mnx) mnx = p.x; if (p.x > mxx) mxx = p.x; if (p.y < mny) mny = p.y; if (p.y > mxy) mxy = p.y; if (p.z < mnz) mnz = p.z; if (p.z > mxz) mxz = p.z; }
  const target = new THREE.Vector3((mnx + mxx) / 2, (mny + mxy) / 2, (mnz + mxz) / 2);
  const camDir = new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));
  const right = new THREE.Vector3(Math.cos(az), 0, -Math.sin(az));
  const upV = new THREE.Vector3().crossVectors(right, camDir.clone().negate()).normalize();
  const nx0 = (box.l / w) * 2 - 1, nx1 = (box.r / w) * 2 - 1;
  const ny0 = 1 - (box.b / h) * 2, ny1 = 1 - (box.t / h) * 2;
  const fx = Math.max(0.05, (nx1 - nx0) / 2), fy = Math.max(0.05, (ny1 - ny0) / 2);
  const fovT = Math.tan(camera.fov * D2R / 2);
  let d = 12, x0 = 0, x1 = 0, y0 = 0, y1 = 0;
  for (let outer = 0; outer < 4; outer++) {
    for (let it = 0; it < 14; it++) {
      camera.position.copy(target).addScaledVector(camDir, d);
      camera.lookAt(target); camera.updateMatrixWorld(true);
      x0 = 1e9; x1 = -1e9; y0 = 1e9; y1 = -1e9;
      for (const p of pts) {
        _v.copy(p).project(camera);
        if (_v.x < x0) x0 = _v.x; if (_v.x > x1) x1 = _v.x;
        if (_v.y < y0) y0 = _v.y; if (_v.y > y1) y1 = _v.y;
      }
      const scx = (x1 - x0) / (2 * fx), scy = (y1 - y0) / (2 * fy);
      const s = Math.max(scx, scy);
      if (Math.abs(s - 1) < 0.008) break;
      d = Math.max(0.5, d * Math.min(2, Math.max(0.5, s)));
    }
    const halfH = d * fovT, halfW = halfH * camera.aspect;
    const dx = ((x0 + x1) / 2) - ((nx0 + nx1) / 2), dy = ((y0 + y1) / 2) - ((ny0 + ny1) / 2);
    if (Math.abs(dx) < 0.02 && Math.abs(dy) < 0.02) break;
    target.addScaledVector(right, dx * halfW * 0.85).addScaledVector(upV, dy * halfH * 0.85);
  }
  _wideFit.key = key; _wideFit.target.copy(target); _wideFit.d = d;
  return _wideFit;
}

function fitBox() {
  const safe = safeRect(); const H = state.size.h;
  const safeH = safe.b - safe.t;
  const fillH = Math.min(EMBED ? 0.88 : TARGET_FILL, (safeH / H) * 0.985);   // 3.2 임베드(작은 박스)에서는 더 크게
  const wantH = fillH * H;
  const cy = (safe.t + safe.b) / 2;
  return { l: safe.l, r: safe.r, t: cy - wantH / 2, b: cy + wantH / 2, fillH };
}

function solveFitFrame(f, az, el, box) {
  const W = state.size.w, H = state.size.h;
  const camDir = new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));
  const right = new THREE.Vector3(Math.cos(az), 0, -Math.sin(az));
  const upV = new THREE.Vector3().crossVectors(right, camDir.clone().negate()).normalize();
  const nx0 = (box.l / W) * 2 - 1, nx1 = (box.r / W) * 2 - 1;
  const ny1 = 1 - (box.t / H) * 2, ny0 = 1 - (box.b / H) * 2;
  const pts = fit.frames[f];
  let cx = 0, cy = 0, cz = 0; for (const p of pts) { cx += p.x; cy += p.y; cz += p.z; }
  cx /= pts.length; cy /= pts.length; cz /= pts.length;
  const target = new THREE.Vector3(cx, cy, cz);
  let d = 14;
  for (let it = 0; it < 9; it++) {
    camera.position.copy(target).addScaledVector(camDir, d);
    camera.lookAt(target); camera.updateMatrixWorld(true);
    let xmin = 1e9, xmax = -1e9, ymin = 1e9, ymax = -1e9;
    for (const p of pts) {
      _v.copy(p).project(camera);
      if (_v.x < xmin) xmin = _v.x; if (_v.x > xmax) xmax = _v.x;
      if (_v.y < ymin) ymin = _v.y; if (_v.y > ymax) ymax = _v.y;
    }
    const s = Math.max((xmax - xmin) / (nx1 - nx0), (ymax - ymin) / (ny1 - ny0));
    const bcx = (xmin + xmax) / 2, bcy = (ymin + ymax) / 2;
    const ccx = (nx0 + nx1) / 2, ccy = (ny0 + ny1) / 2;
    const halfH = d * Math.tan(camera.fov * D2R / 2), halfW = halfH * camera.aspect;
    target.addScaledVector(right, (bcx - ccx) * halfW);
    target.addScaledVector(upV, (bcy - ccy) * halfH);
    d *= s;
    if (Math.abs(s - 1) < 0.002) break;
  }
  return { d, target };
}

// v4.1 시간 스무딩(C²): fit 캐시를 100Hz 격자로 두지 않고 연속 시간 fc = f / FIT_STEP 에서 평가.
//  · d(fc)  : 노트별 거리 캐시의 자연 3차 스플라인(연속 2차 미분)
//  · env    : 노트별 ±2 포락선(고정 배열) — 가우시안 가중(w(fc)) 합이라 fc에 대해 C∞
//  · target : 같은 가우시안 가중 합(C∞).  (v4.0은 Math.round(f/10)로 10ms 계단이었다)
function fitSplineMoments(y) {
  const L = y.length, M = new Float64Array(L);
  if (L < 3) return M;
  const nu = L - 2, cp = new Float64Array(nu);
  cp[0] = 0.25;
  let prev = (6 * (y[2] - 2 * y[1] + y[0])) / 4; M[1] = prev;
  for (let i = 1; i < nu; i++) {
    const den = 4 - cp[i - 1]; cp[i] = 1 / den;
    prev = (6 * (y[i + 2] - 2 * y[i + 1] + y[i]) - prev) / den; M[i + 1] = prev;
  }
  for (let i = nu - 2; i >= 0; i--) M[i + 1] -= cp[i] * M[i + 2];
  return M;
}
function fitSplineEval(y, M, x) {
  const L = y.length;
  const xx = Math.max(0, Math.min(L - 1, x));
  let i = Math.floor(xx); if (i > L - 2) i = L - 2;
  const u = xx - i, u1 = 1 - u;
  return u1 * y[i] + u * y[i + 1] + ((u1 * u1 * u1 - u1) * M[i] + (u * u * u - u) * M[i + 1]) / 6;
}
// 3.14: fitParamsAt — 매 프레임 새 Vector3/객체를 만들지 않고 모듈 스코프 결과 객체 재사용
const _fpTv = new THREE.Vector3(), _fpOut = { d: 0, target: _fpTv };
function fitParamsAt(f) {
  const c = fit.cache, arr = c.arr, N = arr.length - 1;      // cache knots = 100 Hz grid (f / FIT_STEP)
  const fc = Math.max(0, Math.min(N, f / FIT_STEP));          // continuous knot coordinate — no rounding step
  const K = 16, sig = 2.6;                                    // Gaussian tail cut at 1e-8 → no cutoff step
  const g0 = Math.max(0, Math.ceil(fc - K)), g1 = Math.min(N, Math.floor(fc + K));
  let sw = 0, sd = 0; const tv = _fpTv.set(0, 0, 0);
  for (let g = g0; g <= g1; g++) {
    const w = Math.exp(-0.5 * ((g - fc) / sig) ** 2);
    sd += w * c.env[g]; sw += w;
    tv.addScaledVector(arr[g].target, w);
  }
  _fpOut.d = Math.max(fitSplineEval(c.dArr, c.spD, fc), sd / sw);
  tv.divideScalar(sw);
  return _fpOut;
}

// v3.11: 은은한 카메라 오빗은 standalone 재생 중이면서 겹처보기 정렬(state.alignCfg) · lock 이 없을 때만 켜진다.
//        setAlign 이 활성 상태면 오빗을 0으로 엮게 잠가 3.3 자동 정렬 정확도를 보존한다.
function orbitActive() {
  return !EMBED && !!state.playing && !state.alignCfg && !state.lock && !state.fastFit && !!motion && motion.N > 0;
}

// 3.14: fitCamera 전용 재사용 임시 벡터 (다른 함수와 공유하지 않음)
const _fcDir = new THREE.Vector3(), _fcCamDir = new THREE.Vector3(), _fcRight = new THREE.Vector3(), _fcUpV = new THREE.Vector3();
const _fcNeg = new THREE.Vector3(), _fcCamDirO = new THREE.Vector3(), _fcTFinal = new THREE.Vector3(), _fcWideT = new THREE.Vector3();
function fitCamera() {
  if (!fit.frames || !camera) return;
  // 3.3: 좌우 반전(거울) — 반대쪽(+Z ↔ −Z)에서 보도록 방위각을 π만큼 돌린다
  // 3.15: 시점 자동 잠금이 켜져 있으면(겹쳐 보기 정렬 제외) 잠긴 방위각으로 카메라를 고정한다.
  const azBase = (!state.alignCfg && state.viewLock) ? state.viewLock.azDeg * D2R : state.az;
  const azEff = state.mirror ? azBase + Math.PI : azBase;
  if (state.lock) {
    const az0 = azEff, el0 = state.el;
    const dir = _fcDir.set(Math.sin(az0) * Math.cos(el0), Math.sin(el0), Math.cos(az0) * Math.cos(el0));
    camera.position.copy(state.lock.p).addScaledVector(dir, state.lock.dist);
    camera.lookAt(state.lock.p);
    camera.updateMatrixWorld(true);
    state.camTarget.copy(state.lock.p); state.camDist = state.lock.dist;
    state.orbitDeg = 0; state.camAzDeg = +(az0 / D2R).toFixed(3);
    return;
  }
  const f = Math.max(0, Math.min(motion.N, state.frame));      // v4.1: continuous virtual frame — no integer rounding
  let p;
  // 3.13.1: 궤적넓게 — 선수+공 궤적+라켓 헤드 궤적 전체를 화면에 꽉 채우는 자동 fit (az/el/화면 크기별 캐시)
  if (state.trajWide && !state.alignCfg) {
    const boxW = fitBox();
    const W = solveWideFit(azEff, state.el, state.size.w, state.size.h, boxW);
    p = { target: _fcWideT.copy(W.target), d: W.d / (CAM_MARGIN * state.trajWideK) };
  } else if (state.fastFit) {
    p = solveFitFrame(Math.max(0, Math.min(fit.frames.length - 1, Math.round(f / FIT_STEP))), azEff, state.el, fitBox());
  } else {
    const key = [azEff.toFixed(4), state.el.toFixed(4), state.size.w, state.size.h, state.clean ? 1 : 0].join("|");
    if (!fit.cache || fit.cache.key !== key) {
      const box = fitBox();
      const arr = [];
      for (let g = 0; g < fit.frames.length; g++) arr.push(solveFitFrame(g, azEff, state.el, box));
      const L = arr.length, dArr = new Float64Array(L), env = new Float64Array(L);
      for (let g = 0; g < L; g++) dArr[g] = arr[g].d;
      for (let g = 0; g < L; g++) { let e = 0; for (let h = Math.max(0, g - 2); h <= Math.min(L - 1, g + 2); h++) e = Math.max(e, dArr[h]); env[g] = e; }
      fit.cache = { key, arr, dArr, env, spD: fitSplineMoments(dArr) };
    }
    p = fitParamsAt(f);
  }
  fit.target.copy(p.target); fit.dist = p.d;
  const az = azEff, el = state.el;
  const camDir = _fcCamDir.set(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));
  const right = _fcRight.set(Math.cos(az), 0, -Math.sin(az));
  const upV = _fcUpV.crossVectors(right, _fcNeg.copy(camDir).negate()).normalize();
  // 3.3: 겹쳐 보기 자동 정렬이 켜져 있으면 — 고정 거리(dFixed)로 표준 피규어의 월드 크기를 일정하게 유지하고,
  //       매 프레임 엉덩이 중심 x · 발바닥 y가 목표(cx, footY)에 오도록 카메라 목표만 민다.
  if (state.alignCfg) {
    const A = state.alignCfg;
    const dA = Math.max(0.5, A.dFixed);
    camera.position.copy(p.target).addScaledVector(camDir, dA);
    camera.lookAt(p.target);
    camera.updateMatrixWorld(true);
    state.orbitDeg = 0; state.camAzDeg = +(azEff / D2R).toFixed(3);      // v3.11: 정렬 모드에서는 오빗 0 · 카메라 고정
    const frA = motion.sampleFrame(f);
    const projA = qq => { _v.copy(qq).project(camera); return { x: _v.x * 0.5 + 0.5, y: -_v.y * 0.5 + 0.5 }; };
    const hipA = projA(new THREE.Vector3((frA.pts[23].x + frA.pts[24].x) / 2, (frA.pts[23].y + frA.pts[24].y) / 2, (frA.pts[23].z + frA.pts[24].z) / 2));
    const fLA = projA(new THREE.Vector3(frA.pts[27].x, groundY, frA.pts[27].z));
    const fRA = projA(new THREE.Vector3(frA.pts[28].x, groundY, frA.pts[28].z));
    const botA = Math.max(fLA.y, fRA.y);
    const halfHA = dA * Math.tan(camera.fov * D2R / 2), halfWA = halfHA * camera.aspect;
    const tA = p.target.clone()
      .addScaledVector(right, 2 * (hipA.x - A.cx) * halfWA)
      .addScaledVector(upV, 2 * (A.footY - botA) * halfHA);
    state.camTarget.copy(tA); state.camDist = dA;
    camera.position.copy(tA).addScaledVector(camDir, dA);
    camera.lookAt(tA);
    camera.updateMatrixWorld(true);
    return;
  }
  const wideK = 1;       // 3.13.1: auto-fit 거리는 solveWideFit 에서 직접 계산
  const dZ = (p.d * CAM_MARGIN * wideK) / state.zoom;        // v3.11: +9% 거리 여유 (standalone 기본 프리셋)
  const halfH = dZ * Math.tan(camera.fov * D2R / 2), halfW = halfH * camera.aspect;
  const tFinal = _fcTFinal.copy(p.target).addScaledVector(right, -state.panX * halfW).addScaledVector(upV, -state.panY * halfH);
  if (state.trajWide && state.trajWideX) tFinal.x += state.trajWideX;
  // v3.11: 0..N 을 가로지르는 ±3°(총 6°) 오빗 — standalone 재생 중이고 정렬·lock 이 없을 때만
  const orbitDeg = orbitActive() ? ORBIT_SWEEP_DEG * (Math.max(0, Math.min(1, f / motion.N)) - 0.5) : 0;
  const azO = az + orbitDeg * D2R;
  const camDirO = orbitDeg === 0 ? camDir
    : _fcCamDirO.set(Math.sin(azO) * Math.cos(el), Math.sin(el), Math.cos(azO) * Math.cos(el));
  state.camTarget.copy(tFinal); state.camDist = dZ;
  state.orbitDeg = orbitDeg; state.camAzDeg = +(azO / D2R).toFixed(3);
  camera.position.copy(tFinal).addScaledVector(camDirO, dZ);
  camera.lookAt(tFinal);
  camera.updateMatrixWorld(true);
}

// 3.14: 모바일 DPR 상한 — 일반 2.0 · 모바일/저사양 감지 시 1.5 (모바일 GPU·발열 절감, 선명도 손실 최소)
function isLowPowerDevice() {
  try {
    const ua = navigator.userAgent || "";
    const scrMin = Math.min(window.screen && window.screen.width || 9999, window.screen && window.screen.height || 9999);
    const touchPhone = (navigator.maxTouchPoints || 0) > 0 && scrMin <= 820;
    const mobile = /Android|iPhone|iPad|iPod|Mobile/i.test(ua) || touchPhone;
    const lowMem = (typeof navigator.deviceMemory === "number" && navigator.deviceMemory <= 4) || (typeof navigator.hardwareConcurrency === "number" && navigator.hardwareConcurrency <= 4);
    return mobile || lowMem;
  } catch (e) { return false; }
}
function dprCapFor() { return isLowPowerDevice() ? 1.5 : 2.0; }
function resize() {
  const w = Math.max(2, window.innerWidth), h = Math.max(2, window.innerHeight);
  state.lowPower = isLowPowerDevice(); state.dprCap = dprCapFor();
  const dpr = Math.min(state.dprCap, window.devicePixelRatio || 1);
  state.size = { w, h, dpr };
  renderer.setPixelRatio(dpr);
  renderer.setSize(w, h, false);
  if (shutter2d) {
    const pw = Math.round(w * dpr), ph = Math.round(h * dpr);
    if (shutter2d.width !== pw || shutter2d.height !== ph) { shutter2d.width = pw; shutter2d.height = ph; }
    shCtx = shutter2d.getContext("2d");
  }
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  layoutLegend();
  fitCamera();
  state.dirty = true;
}

function projectPoint(p) {
  _v.copy(p).project(camera);
  return { x: (_v.x * 0.5 + 0.5) * state.size.w, y: (-_v.y * 0.5 + 0.5) * state.size.h, z: _v.z };
}

// ── 오버레이(SVG + 라벨) ─────────────────────────────────────────────────────
const labelPool = [];
function getLabel(i) {
  if (!labelPool[i]) {
    const el = document.createElement("div");
    el.className = "callout";
    labelsEl.appendChild(el);
    labelPool[i] = el;
  }
  return labelPool[i];
}
function resolveAnchor(spec, fr, ballPos) {
  if (typeof spec === "number") return v3(fr.pts[spec]);
  if (spec.mid) {
    const a = fr.pts[spec.mid[0]], b = fr.pts[spec.mid[1]];
    return new THREE.Vector3((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
  }
  if (spec.ball) return ballPos.clone();
  if (spec.racket) {   // v2.3: 라켓 헤드 중심 대신 후프 위(샤프트 연장 0.44) — 콜아웃 도트·리더가 라켓 면을 가리지 않는다
    const hd = fr.racket.head, sh = fr.racket.shaft;
    return new THREE.Vector3(hd[0] + sh[0] * 0.44, hd[1] + sh[1] * 0.44, hd[2] + sh[2] * 0.44);
  }
  return new THREE.Vector3();
}
function rectOverlap(a, b) {
  const w = Math.min(a.r, b.r) - Math.max(a.l, b.l);
  const h = Math.min(a.b, b.b) - Math.max(a.t, b.t);
  return w > 0 && h > 0 ? w * h : 0;
}
function edgePoint(cx, cy, w, h, tx, ty) {
  const dx = tx - cx, dy = ty - cy;
  if (!dx && !dy) return { x: cx, y: cy };
  const sx = dx !== 0 ? (w / 2) / Math.abs(dx) : 1e9;
  const sy = dy !== 0 ? (h / 2) / Math.abs(dy) : 1e9;
  const s = Math.min(sx, sy);
  return { x: cx + dx * s, y: cy + dy * s };
}

function updateOverlay(fr, ballPos, stage) {
  if (state.clean) {
    svgLines.innerHTML = ""; svgRings.innerHTML = ""; svgCall.innerHTML = "";
    for (const el of labelPool) el.style.display = "none";
    return;
  }
  const W = state.size.w, H = state.size.h;
  const k = Math.max(0.72, Math.min(1.55, Math.min(W, H) / 440));
  const pxU = (H / 2) / (Math.max(0.1, state.camDist) * Math.tan(camera.fov * D2R / 2));
  const safe = safeRect();
  const bounds = { l: safe.l, t: safe.t, r: safe.r, b: safe.b };
  const lines = [], rings = [], calls = [];

  if (stage.bones) {
    for (const [a, b] of stage.bones) {
      const pa = projectPoint(v3(fr.pts[a])), pb = projectPoint(v3(fr.pts[b]));
      lines.push(`<line x1="${pa.x.toFixed(1)}" y1="${pa.y.toFixed(1)}" x2="${pb.x.toFixed(1)}" y2="${pb.y.toFixed(1)}" stroke="${LIME_HEX}" stroke-width="${(5.4 * k).toFixed(1)}" stroke-linecap="round" opacity="0.96" filter="url(#glow)"/>`);
    }
    const set = new Set();
    for (const [a, b] of stage.bones) { set.add(a); set.add(b); }
    for (const j of set) {
      const p = projectPoint(v3(fr.pts[j]));
      lines.push(`<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${(3.2 * k).toFixed(1)}" fill="#f7ffd4" stroke="${LIME_HEX}" stroke-width="${(1.3 * k).toFixed(1)}"/>`);
    }
  }

  // v2.3: CONTACT 선버스트(라켓 헤드 위 노란 원·광선·글로우) 제거 — 라켓 프레임·스트링 면이 그대로 보인다
  // 3.3: 착지(LAND)·드롭 등 남아 있던 큰 라임 원(#ovRings)도 모두 제거 — 작은 텍스트 배지와 지시선만 남긴다
  //      (#ovRings 에는 어떤 원도 그리지 않는다 — rings 0개)

  const list = stage.callouts || [];
  const c11 = fr.pts[11], c12 = fr.pts[12], c23 = fr.pts[23], c24 = fr.pts[24];
  const bodyC = projectPoint(new THREE.Vector3((c11.x + c12.x + c23.x + c24.x) / 4, (c11.y + c12.y + c23.y + c24.y) / 4, (c11.z + c12.z + c23.z + c24.z) / 4));
  const avoid = [];
  if (stage.bones) {
    for (const [a, b2] of stage.bones) {
      for (const j of [a, b2]) { const p = projectPoint(v3(fr.pts[j])); avoid.push({ x: p.x, y: p.y, r: 7 * k }); }
    }
  }
  // 3.3: 링을 그리지 않으므로 링 자리 회피도 하지 않는다(배지·지시선만 몸/라켓을 피해 배치)
  if (fr.racket && fr.racket.head) {
    const hd = new THREE.Vector3(fr.racket.head[0], fr.racket.head[1], fr.racket.head[2]);
    const gp = new THREE.Vector3(fr.racket.grip[0], fr.racket.grip[1], fr.racket.grip[2]);
    const mid = hd.clone().add(gp).multiplyScalar(0.5);
    const pr = projectPoint(hd), pg = projectPoint(gp), pm = projectPoint(mid);
    avoid.push({ x: pr.x, y: pr.y, r: 0.36 * pxU });
    avoid.push({ x: pg.x, y: pg.y, r: 0.22 * pxU });
    avoid.push({ x: pm.x, y: pm.y, r: 0.22 * pxU });
  }
  const placed = [];
  const items = list.map((c, i) => {
    const el = getLabel(i);
    el.textContent = c.text;
    el.style.display = "block";
    const pa = projectPoint(resolveAnchor(c.at, fr, ballPos));
    return { el, spec: c, ax: pa.x, ay: pa.y, w: el.offsetWidth, h: el.offsetHeight, ring: (c.ringU || 0) * pxU, i };
  });
  for (const it of items) avoid.push({ x: it.ax, y: it.ay, r: it.ring + 8 * k });
  const hitsCircle = (rect, c) => rect.l < c.x + c.r && rect.r > c.x - c.r && rect.t < c.y + c.r && rect.b > c.y - c.r;
  const order = items.slice().sort((p, q) => q.ring - p.ring);
  for (const it of order) {
    const baseAng = Math.atan2(it.ay - bodyC.y, it.ax - bodyC.x);
    let best = null;
    const offs = [0, -24, 24, -50, 50, -80, 80, -115, 115, 150, -150, 180];
    for (let oi = 0; oi < offs.length; oi++) {
      const a = baseAng + offs[oi] * D2R;
      const gap = it.ring + 14 * k;
      const reach = gap + Math.abs(Math.cos(a)) * it.w / 2 + Math.abs(Math.sin(a)) * it.h / 2;
      const cx = it.ax + Math.cos(a) * reach, cy = it.ay + Math.sin(a) * reach;
      const rect = { l: cx - it.w / 2, t: cy - it.h / 2, r: cx + it.w / 2, b: cy + it.h / 2 };
      let out = 0;
      out += Math.max(0, bounds.l - rect.l) + Math.max(0, rect.r - bounds.r) + Math.max(0, bounds.t - rect.t) + Math.max(0, rect.b - bounds.b);
      let overlap = 0;
      for (const p of placed) overlap += rectOverlap(rect, p);
      let cover = 0;
      for (const av of avoid) if (hitsCircle(rect, av)) cover += 1;
      const score = out * 80 + overlap * 4 + cover * 900 + Math.abs(offs[oi]) * 0.6 + oi;
      if (!best || score < best.score) best = { score, cx, cy, rect, a };
      if (out === 0 && overlap === 0 && cover === 0 && Math.abs(offs[oi]) <= 30) break;
    }
    let cx = best.cx, cy = best.cy;
    cx = Math.max(bounds.l + it.w / 2, Math.min(bounds.r - it.w / 2, cx));
    cy = Math.max(bounds.t + it.h / 2, Math.min(bounds.b - it.h / 2, cy));
    const rect = { l: cx - it.w / 2, t: cy - it.h / 2, r: cx + it.w / 2, b: cy + it.h / 2 };
    placed.push(rect);
    it.el.style.transform = `translate(${(cx - it.w / 2).toFixed(1)}px, ${(cy - it.h / 2).toFixed(1)}px)`;
    const e = edgePoint(cx, cy, it.w, it.h, it.ax, it.ay);
    calls.push(`<line x1="${e.x.toFixed(1)}" y1="${e.y.toFixed(1)}" x2="${it.ax.toFixed(1)}" y2="${it.ay.toFixed(1)}" stroke="${LIME_HEX}" stroke-width="${(1.5 * k).toFixed(1)}" opacity="0.92"/>`);
    calls.push(`<circle cx="${it.ax.toFixed(1)}" cy="${it.ay.toFixed(1)}" r="${(2.8 * k).toFixed(1)}" fill="${LIME_HEX}"/>`);
  }
  for (let i = items.length; i < labelPool.length; i++) labelPool[i].style.display = "none";

  svgLines.innerHTML = lines.join("");
  svgRings.innerHTML = rings.join("");
  svgCall.innerHTML = calls.join("");
}

// ── UI ───────────────────────────────────────────────────────────────────────
function stageIndexForFrame(f) {
  // v3.7: 정수 range [a, b] 를 연속 가상 프레임에서 [a, b+1) 로 덮는다 —
  //       이전 f >= a && f <= b 는 재생 중 b 와 b+1 사이 소수 프레임이 모든 range 를 빠져나가 finish(5/5)로 튀었다.
  for (let i = 0; i < STAGES.length; i++) {
    const [a, b] = STAGES[i].range;
    if (f >= a && f < b + 1) return i;
  }
  return STAGES.length - 1;
}
let lastUIStage = -1;
function updateStageUI(idx) {
  if (idx === lastUIStage) return;
  lastUIStage = idx;
  const st = STAGES[idx];
  document.getElementById("badge").textContent = String(st.num);
  document.getElementById("stageTitle").textContent = st.en;
  const koEl = document.getElementById("stageKo");
  if (koEl) koEl.textContent = st.ko || "";
  document.getElementById("stageDesc").textContent = st.desc;
  Array.from(dotsEl.children).forEach((el, i) => el.classList.toggle("on", i === idx));
  Array.from(chipsEl.children).forEach((el, i) => el.classList.toggle("on", i === idx));
}
function buildChips() {
  chipsEl.innerHTML = "";
  dotsEl.innerHTML = STAGES.map(() => "<i></i>").join("");
  STAGES.forEach((st, i) => {
    const b = document.createElement("button");
    b.type = "button";
    b.innerHTML = `<b>${st.num}</b>${st.en}`;
    b.addEventListener("click", () => { setStage(i); });
    chipsEl.appendChild(b);
  });
  lastUIStage = -1;
}
function updateTransportUI() {
  playBtn.textContent = state.playing ? "❚❚" : "▶";
  Array.from(speedsEl.children).forEach(el => el.classList.toggle("on", Math.abs(parseFloat(el.dataset.speed) - state.speed) < 1e-6));
  scrubEl.value = (Math.round(state.frame * 100) / 100).toFixed(2);
  const tt = state.frame / (motion ? motion.fps : 1000);
  timeEl.textContent = tt.toFixed(5) + " s";                   // v4.1: live floating-point readout (10 µs)
  timeEl.title = "t = " + tt.toFixed(5) + " s · virtual frame " + state.frame.toFixed(2) + " / " + (motion ? motion.N : 0);
}
function setPresetActive(key) {
  state.preset = key;
  Array.from(anglesEl.children).forEach(el => el.classList.toggle("on", el.dataset.preset === key));
}
function clearPresetActive() { state.preset = null; Array.from(anglesEl.children).forEach(el => el.classList.remove("on")); }

function setStage(i) {
  i = Math.max(0, Math.min(STAGES.length - 1, i));
  state.playing = false; holdLeft = 0; state.frame = STAGES[i].frame; state.dirty = true;
  renderNow();
}
function setFrame(f) {
  holdLeft = 0;
  state.frame = Math.max(0, Math.min(motion ? motion.N : 0, f));
  state.dirty = true;
}

// 3.15: URL 로 여는 프리셋 계획 — 마이 탭 드릴 바로가기(동작·시점·배속 연결).
//   ?stroke=<id>&preset=<side|diag|front|back>&az=<도>&stage=<단계 키>&speed=<배속>&slowmo=1&play=1
function applyQueryPlan() {
  const preset = QP.get("preset");
  if (preset && PRESETS[preset]) { state.az = PRESETS[preset].az * D2R; state.el = 0.10; setPresetActive(preset); }
  const azq = parseFloat(QP.get("az"));
  if (isFinite(azq)) { state.az = azq * D2R; clearPresetActive(); }
  const sp = parseFloat(QP.get("speed"));
  if (isFinite(sp) && sp > 0) state.speed = sp;
  if (QP.get("slowmo") === "1") {
    state.slowmo = true;
    if (slowmoBtn) { slowmoBtn.classList.add("on"); slowmoBtn.setAttribute("aria-pressed", "true"); }
  }
  const stk = QP.get("stage");
  if (stk && STAGES.length) {
    const want = String(stk).toLowerCase();
    let i = STAGES.findIndex(s => s.key === want);
    if (i < 0 && (want === "impact" || want === "contact")) i = STAGES.findIndex(s => s.key === "contact");
    if (i < 0 && (want === "takeback" || want === "turn")) i = STAGES.findIndex(s => s.key === "takeback" || s.key === "turn");
    if (i < 0 && (want === "trophy" || want === "drop" || want === "load")) i = STAGES.findIndex(s => s.key === want || s.key === "trophy" || s.key === "drop" || s.key === "turn" || s.key === "takeback");
    if (i < 0 && want === "finish") i = STAGES.findIndex(s => s.key === "finish");
    if (i >= 0) { state.frame = STAGES[i].frame; state.playing = false; }
  }
  const zq = parseFloat(QP.get("zoom"));
  if (isFinite(zq) && zq > 0) state.zoom = Math.max(0.7, Math.min(2.4, zq));
  if (QP.get("play") === "1") state.playing = true;
  updateTransportUI();
}

// ── 렌더 ─────────────────────────────────────────────────────────────────────
const camPosTmp = new THREE.Vector3();

// v4.2 — 180° shutter motion blur: how many sub-frames and how wide (virtual frames) for the current playback speed.
//   real-time 60 fps frame step = motion.fps * speed / 60 virtual frames; a 180° shutter exposes half of that step.
//   0.15× / 0.25×: crisp (1 / 2 sub-frames) · 0.5×: 4 sub-frames · 1.0×: 14 sub-frames.
function shutterPlan() {
  if (!state.shutter || !motion) return { n: 1, winVF: 0 };
  const sp = state.speed;
  const adv = motion.fps * sp / 60.0;            // virtual frames advanced per displayed 60 fps frame
  const win = 0.5 * adv;                          // 180° shutter
  if (sp >= 0.9) return { n: 14, winVF: win };
  if (sp >= 0.45) return { n: 4, winVF: win };
  if (sp >= 0.2) return { n: 2, winVF: win };
  return { n: 1, winVF: 0 };
}

function renderNow() {
  if (!state.ready) return;
  // v2.1: SwiftShader WebGL 컨텍스트가 순간적으로 손실된 동안에도 리그 포즈·오버레이·측정치는 계속 갱신한다(GL 그리기만 건너뜀)
  //       → 검증 중 stale 포즈를 읽지 않는다.
  if (state.glLost) { renderSceneAt(state.frame, true); return; }
  const plan = shutterPlan();
  state.shutterInfo = { enabled: !!state.shutter, speed: state.speed, samples: plan.n, shutterDeg: plan.n > 1 ? 180 : 0, windowVF: +plan.winVF.toFixed(3), windowMs: +(plan.winVF).toFixed(3) };
  if (plan.n <= 1 || !shCtx) {
    if (shCtx) shCtx.clearRect(0, 0, shutter2d.width, shutter2d.height);
    renderSceneAt(state.frame, true);
    return;
  }
  // accumulate plan.n sub-frames spanning [f - win/2, f + win/2] (equal weights 1/n) on the 2D overlay canvas
  const f0 = state.frame;
  const pw = shutter2d.width, ph = shutter2d.height;
  shCtx.setTransform(1, 0, 0, 1, 0, 0);
  shCtx.globalCompositeOperation = "source-over";
  shCtx.globalAlpha = 1;
  shCtx.clearRect(0, 0, pw, ph);
  shCtx.globalCompositeOperation = "lighter";
  shCtx.globalAlpha = 1 / plan.n;
  for (let i = 0; i < plan.n; i++) {
    const fi = Math.max(0, Math.min(motion.N, f0 + plan.winVF * ((i + 0.5) / plan.n - 0.5)));
    renderSceneAt(fi, false);
    shCtx.drawImage(canvas, 0, 0, pw, ph);
  }
  shCtx.globalAlpha = 1;
  shCtx.globalCompositeOperation = "source-over";
  // center frame for DOM overlays / readout (gl canvas underneath is hidden by the 2D accumulation while shutter is on)
  renderSceneAt(f0, true);
  // keep the accumulated image on top: re-draw is not needed (2D canvas is a sibling above #gl)
}

// ── v3.5 서브 전용: 공 추적 시선 (READY → TOSS → TROPHY → DROP → CONTACT) + 코트 시선으로 C² 블렌드 아웃 ──────────
//  · READY(f0)·TOSS(f410)·TROPHY(f960)·DROP(f1256)·CONTACT(f1420)에서 머리 정면이 실제 렌더된 공(fr.ball)을 향한다.
//  · 흉추 프레임(fr.frame의 chestUp·shoRight) 기준 목 yaw ±85° · 상 +50° · 하 −45° 클램프 — 목이 어깨를 뚫거나 튀지 않는다.
//    (실측 모캡 머리 스스로 트로피에서 흉추 yaw −84°까지 돌아가므로 한계 85°는 모캡이 실제로 쓴 가동범위다.)
//  · v3.6: 7종 전체로 확장 — 들어오는 공 추적(READY→CONTACT) → CONTACT 후 조용한 눈(quiet-eye) 홀드 110ms →
//    FOLLOW-THROUGH/FINISH 구간에서 상대 코트(+X, 살짝 아래) 시선으로 smootherstep(C²) 블렌드 아웃.
//    서브도 같은 홀드(110ms)를 거친 뒤 코트 시선으로 블렌드한다. (v3.4에서 지운 v3.1 '+X 수평 고정 덮어쓰기'와 무관:
//    READY~CONTACT의 목표는 항상 공이다.)
const SERVE_GAZE = { yawMax: 85, upMax: 50, downMax: 45, neckShare: 0.40, holdMs: 110, blendMinMs: 160 };
const _sgCourt = new THREE.Vector3(1, -0.10, 0).normalize();
const _sgHead = new THREE.Vector3(), _sgBall = new THREE.Vector3(), _sgD = new THREE.Vector3();
const _sgF = new THREE.Vector3(), _sgR = new THREE.Vector3(), _sgU = new THREE.Vector3();
const _sgUp = new THREE.Vector3(0, 1, 0), _sgCurFwd = new THREE.Vector3(), _sgCurRight = new THREE.Vector3(), _sgTgtRight = new THREE.Vector3(), _sgCross = new THREE.Vector3();
const _sgRestRight = new THREE.Vector3(); let _sgRestHeadQInv = null;
const _sgQ = new THREE.Quaternion(), _sgQ0 = new THREE.Quaternion(), _sgQDes = new THREE.Quaternion(), _sgQA = new THREE.Quaternion(), _sgQR = new THREE.Quaternion();
const _sgQDelta = new THREE.Quaternion(), _sgQNeck = new THREE.Quaternion(), _sgI = new THREE.Quaternion();
const _sgN0 = new THREE.Quaternion(), _sgH0 = new THREE.Quaternion(), _sgN1 = new THREE.Quaternion(), _sgH1 = new THREE.Quaternion(), _sgSp = new THREE.Quaternion(), _sgTmpQ = new THREE.Quaternion();
const _sgD2 = new THREE.Vector3();
function smootherstep01(a, b, x) { if (a === b) return x >= b ? 1 : 0; const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * t * (t * (t * 6 - 15) + 10); }
function serveGazeSlerpDir(out, a, b, t) {          // 단위 방향 구면 보간 (t=0 → a, 1 → b)
  const d = Math.max(-1, Math.min(1, a.dot(b)));
  if (d > 0.99999) return out.copy(a).lerp(b, t).normalize();
  const om = Math.acos(d), so = Math.sin(om);
  const wa = Math.sin((1 - t) * om) / so, wb = Math.sin(t * om) / so;
  return out.copy(a).multiplyScalar(wa).addScaledVector(b, wb).normalize();
}
function applyServeGaze(rig, fr, f) {
  if (!rig || !rig.bones || !rig.bones.head || !rig.bones.neck_01 || !rig.rest || !rig.rest.head) return;
  const S = motion.meta && motion.meta.stages;
  if (!S || S.contact === undefined) return;          // 단계 키(contact·finish)가 있는 7종 전체
  const fC = S.contact, fF = S.finish === undefined ? S.contact + 30 : S.finish;
  // v3.6: CONTACT 후 110ms 조용한 눈 홀드 → FINISH(최소 홀드+160ms)까지 smootherstep 블렌드 아웃
  const holdF = fC + Math.round((SERVE_GAZE.holdMs / 1000) * motion.fps);
  const blendEnd = Math.max(fF, holdF + Math.round((SERVE_GAZE.blendMinMs / 1000) * motion.fps));
  const head = rig.bones.head, neck = rig.bones.neck_01;
  if (!_sgRestHeadQInv) {
    _sgRestRight.copy(rig.rest.upperarm_r.worldP).sub(rig.rest.upperarm_l.worldP).normalize();
    _sgRestHeadQInv = rig.rest.head.worldQ.clone().invert();
  }
  // 흉추 프레임 (실측 chestUp · shoRight) — 목 yaw/pitch 클램프의 기준
  const fcup = fr.frame && fr.frame.chestUp ? fr.frame.chestUp : [0, 1, 0];
  const fcsh = fr.frame && fr.frame.shoRight ? fr.frame.shoRight : [0, 0, 1];
  _sgU.set(fcup[0], fcup[1], fcup[2]).normalize();
  _sgR.set(fcsh[0], fcsh[1], fcsh[2]); _sgR.addScaledVector(_sgU, -_sgR.dot(_sgU));
  if (_sgR.lengthSq() < 1e-8) _sgR.set(0, 0, 1);
  _sgR.normalize();
  _sgF.crossVectors(_sgU, _sgR).normalize();
  // v3.6: 공이 아직 임팩트 존에 들어오지 않은 구간(6종: 입장 전 invis)에는 +X 코트 방향 응시 → 공 등장(contact-lead) 때 부드럽게 공 추적으로 합류
  const isServeGaze = S.trophy !== undefined;
  let wTrack = 1;
  if (!isServeGaze) {
    const bm = (motion.meta && motion.meta.ball) || {};
    const leadMs = ((bm.in && bm.in.lead) || 0.6) * 1000;
    const tVis = fC - leadMs;
    wTrack = smootherstep01(tVis, tVis + 80, f);
  }
  // 목표 방향: CONTACT(+조용한 눈 홀드)까지는 공 → 그 후 코트 시선으로 C² 블렌드 아웃
  const sBlend = f > holdF ? smootherstep01(holdF, blendEnd, f) : 0;
  for (let it = 0; it < 2; it++) {
    head.getWorldPosition(_sgHead);
    _sgBall.set(fr.ball[0], fr.ball[1], fr.ball[2]);
    _sgD.copy(_sgBall).sub(_sgHead);
    if (_sgD.lengthSq() < 1e-10) return;
    _sgD.normalize();
    if (wTrack < 1) { _sgD2.copy(_sgD); serveGazeSlerpDir(_sgD, _sgCourt, _sgD2, wTrack); }
    if (sBlend > 0) serveGazeSlerpDir(_sgD, _sgD, _sgCourt, sBlend);
    // 해부학 클램프 — 흉추 프레임 yaw ±85° · 상 +50° · 하 −45°
    const yaw = Math.atan2(_sgD.dot(_sgR), _sgD.dot(_sgF)) / D2R;
    const pitch = Math.asin(Math.max(-1, Math.min(1, _sgD.dot(_sgU)))) / D2R;
    const yc = Math.max(-SERVE_GAZE.yawMax, Math.min(SERVE_GAZE.yawMax, yaw)) * D2R;
    const pc = Math.max(-SERVE_GAZE.downMax, Math.min(SERVE_GAZE.upMax, pitch)) * D2R;
    _sgD.copy(_sgF).multiplyScalar(Math.cos(pc) * Math.cos(yc))
      .addScaledVector(_sgR, Math.cos(pc) * Math.sin(yc)).addScaledVector(_sgU, Math.sin(pc)).normalize();
    // 현재 머리 정면 → 목표 방향(최소 회전) 후, 머리 윗방향을 월드 수직에 맞춰 롤(귀선) 정렬
    _sgQ.copy(head.getWorldQuaternion(_sgQ));
    _sgCurFwd.copy(rig.headFwdLocal).applyQuaternion(_sgQ).normalize();
    _sgQA.setFromUnitVectors(_sgCurFwd, _sgD);
    _sgQ0.copy(_sgQA).multiply(_sgQ);
    _sgQR.copy(_sgQ0).multiply(_sgRestHeadQInv);
    _sgCurRight.copy(_sgRestRight).applyQuaternion(_sgQR);
    _sgCurRight.addScaledVector(_sgD, -_sgCurRight.dot(_sgD));
    _sgTgtRight.crossVectors(_sgD, _sgUp);
    if (_sgCurRight.lengthSq() > 1e-10 && _sgTgtRight.lengthSq() > 1e-10) {
      _sgCurRight.normalize(); _sgTgtRight.normalize();
      const rollAng = Math.atan2(_sgCross.crossVectors(_sgCurRight, _sgTgtRight).dot(_sgD), _sgCurRight.dot(_sgTgtRight));
      _sgQR.setFromAxisAngle(_sgD, rollAng);
      _sgQDes.copy(_sgQR).multiply(_sgQ0);
    } else { _sgQDes.copy(_sgQ0); }
    // 목 40% · 머리 100% 분배 (applyHeadLook 과 같은 방식)
    _sgTmpQ.copy(_sgQ).invert();
    _sgQDelta.copy(_sgQDes).multiply(_sgTmpQ);
    _sgQNeck.slerpQuaternions(_sgI, _sgQDelta, SERVE_GAZE.neckShare);
    neck.getWorldQuaternion(_sgN0); head.getWorldQuaternion(_sgH0);
    neck.parent.getWorldQuaternion(_sgSp);
    _sgN1.copy(_sgQNeck).multiply(_sgN0);
    _sgH1.copy(_sgQDelta).multiply(_sgH0);
    _sgTmpQ.copy(_sgSp).invert();
    neck.quaternion.copy(_sgTmpQ.multiply(_sgN1));
    _sgTmpQ.copy(_sgN1).invert();
    head.quaternion.copy(_sgTmpQ.multiply(_sgH1));
    rig.group.updateMatrixWorld(true);
  }
}

// ── v3.8: 서브 리본 속도 정규화 버스트 클램프 ───────────────────────────────────────
//   serve_v42 는 1390–1420 ms 에 헤드 가속도 스파이크(3499 m/s²)가 있어 정규화 속도가 1.0 으로 포화되며
//   리본 폭·알파가 급격히 팽창할 수 있다. 그 구간(버스트 창)에서만 소프트니(knee)로 완만하게 압축한다.
//   · v0 초과분은 v0 + (1−v0)·tanh((v−v0)/(1−v0)) 로 부드럽게 포화(연속·단조·기울기 1→0).
//   · 서브(meta.stages.toss 존재)에서만, 그리고 창(1370→1390 상승 / 1420→1450 해제)에서 smootherstep 으로 전개.
//   · CONTACT ±30 ms 코어 강조(impactBoost)는 그대로 유지한다.
const RIBBON_BURST = { v0: 0.70, w0: 1370, w1: 1390, w2: 1420, w3: 1450 };
function ribbonSpeedNorm(speed, fk) {
  const raw = Math.max(0, Math.min(1, speed / (motion.speedNorm || 26.0)));
  const st = motion.meta && motion.meta.stages;
  if (!st || st.toss === undefined) return raw;              // 서브 전용
  const w = smootherstep01(RIBBON_BURST.w0, RIBBON_BURST.w1, fk) * (1 - smootherstep01(RIBBON_BURST.w2, RIBBON_BURST.w3, fk));
  const v0 = RIBBON_BURST.v0;
  const soft = raw <= v0 ? raw : v0 + (1 - v0) * Math.tanh((raw - v0) / (1 - v0));
  const out = raw * (1 - w) + soft * w;
  state.ribbonClamp = { fk, raw: +raw.toFixed(4), soft: +soft.toFixed(4), w: +w.toFixed(3), out: +out.toFixed(4), v0 };
  return out;
}

// ═══════════════════════════════════════════════════════════════════════════
// v4.3 (2026-12-23) 서브 런타임 뷰 보정 — serve_v42.bin(441×247 float32)은 손대지 않는다
//   ① READY 준비 자세(0 ~ 0.24 s): 실측 모캡 왼손목은 스트링 베드 한가운데(샤프트 along 53 cm·면 ±4 cm)
//      에 있어 왼손이 그물을 뚫고 공도 요크(목)가 아닌 스트링 위(along 35 cm·z +2.6 cm)에 떠 보였다
//      (사용자 캡처 2026-12-23 21:11). 왼팔 2본 IK로 왼손목을 V자 목 바깥(along 30 cm·x −6.5 cm)에,
//      공을 요크 옆(along 37.5 cm·x −10.5 cm·z +1.5 cm)에 두고 — 손은 공 쪽을 향하고 손목은 자연스럽게 —
//      0.06 → 0.24 s smootherstep 으로 실측 모캡(토스 준비 동작)에 되돌린다. 토스 릴리스(0.41 s) 전에 완전히 모캡.
//   ② 스윙 궤적의 국소 꺾임(kink): 실측 오른팔 채널에는 0.24·0.41·0.70·0.96·1.10·1.26 s 에서 10 ms 만에
//      40~130° 방향 반전(가속 250~530 m/s²)이 박혀 있다 — 그 지점만 국소 가우시안 시간평활(σ 10~24 ms)로
//      둥글게 만든다. 컨택트 가속 구간(1.30~1.42 s)은 그대로 둔다.
//   ③ FINISH(컨택트 후): 실측 팔로스루는 랙헤드가 y −0.53 m(1.61 s) → +0.01 m(1.86 s) → −0.35 m(2.17 s) 로
//      3번 오르내리는 '출렁임'이 있다(사용자 지적 2026-12-23). 1.60 s 부터 시간 진행을 부드럽게 감속해
//      1.74 s(몸 앞 왼쪽 낮게 감긴 팔로스루 자세)에서 멈추고, 그 자세를 흉추 프레임 기준으로 고정한다 —
//      라켓암이 몸을 따라 조용히 정착하는 밸런스 피니시.
// ═══════════════════════════════════════════════════════════════════════════
// ═══════════════════════════════════════════════════════════════════════════
// 3.15.1 → 3.15.3: 왼손 요크(목) 그립 — 준비·유닛턴에서 왼손이 라켓 목을 감싸 쥔다
//   3.15.1 2차는 페더러 참조(8327)로 손을 펴서 '받치는' 모양이었고, 세오님이 레퍼런스 동영상
//   (2026-12-31 8420 · 54 s · 720×1280 · 29.84 fps · "그립체인지 포/백")을 주셔서 프레임 단위로 다시 맞췄다(3.15.3):
//   · 왼손은 라켓 목 칼라(그립 상단 19.0 cm ~ V자 갈라짐 20.4 cm)를 왼쪽에서 감싼다 — 손목 21.2 cm · 목 축 왼쪽 6.0 cm · 손목 굽힘 46°
//   · 손바닥은 목 너머(몸 반대쪽)에서 몸 쪽을 향하고(손등이 바깥), 손가락(중수골)은 전완과 따로 목을 가로질러 오른쪽(+R) 수평으로
//   · 검지~소지 네 손가락이 칼라 오른쪽을 감아 돌아 손끝이 앞-오른쪽에 온다 (영상 1.2 s · 15.5 s · 22.0 s)
//   · 엄지는 칼라 위 V자가 갈라지는 앞면을 가로질러 오른쪽으로 눕는다 (영상 0.5 s · 1.5 s · 15.5 s 공통)
//   · 왼팔 전완은 왼쪽 아래에서 가슴 앞으로 올라오고 팔꿈치 96° (몸 앞·왼쪽)
//   · 대상: 준비 구간에서 왼손이 라켓 목에 있는 모든 동작 — 목 그립 7종 + 투핸드 백핸드 bh2
//     (bh2 는 영상 50.6 → 51.6 s 처럼 목에서 손을 떼어 오른손 위 핸들로 내려가 함께 쥔다). 서브 토스만 그대로.
//   · 구간: 베이크된 왼손목이 목 범위(along 18~42 cm · 축에서 10 cm 이내)에 있는 동안 (σ 35 ms 평활)
//   · 왼팔은 로컬 2본 IK(yokePose), 손 방향은 요크 손 프레임(applyLeftHand), 손가락은 요크 감김(applyLeftCurl)
// ═══════════════════════════════════════════════════════════════════════════
const YOKE = {
  along: 0.48, x: 0.10, n: -0.05,   // 손목 목표: 목 방향 위치(3.15.3: 21.2 cm — 칼라 바로 위) · 왼쪽(+X) 오프셋 · 면 법선(+N) 오프셋 (rig 단위 · 1 = 44.07 cm)
  reach: 0.992, sig: 35,
  aMin: 0.40, aMax: 0.96, pMax: 0.22,
  pole: [-0.65, -0.60, 0.12],   // 팔꿈치 극: 흉추 프레임 (R 오른쪽 · U 위 · F 앞) — 왼쪽·아래·앞
  mMix: [0, 0.707, 0, 0.707],   // 중수골 방향 = [전완, -qX(목 가로질러 오른쪽), S(위), N(앞면)] 가중 합 — 3.15.3: 전완을 따르지 않고 목을 가로질러 오른쪽(+R) 수평(레퍼런스 영상)
  palmT: 0.045,                 // 손목 중심선 → 손바닥이 닿는 면 거리 (rig) — 손바닥은 이 거리로 목 팔에 1회 보정해 닿인다
  curl: { index: [46, 56, 32], middle: [49, 59, 34], ring: [50, 58, 33], pinky: [48, 55, 31], thumb: [25, 20, 15] },   // [MCP, PIP, DIP] 도 — 3.15.3: 칼라를 감는 네 손가락 · 앞면을 눕는 엄지(레퍼런스 영상)
  adduct: { index: -4, middle: 4, ring: 10, pinky: 14, thumb: -45 }   // 손가락 나란히(+ = 약지쪽) · 엄지는 -45° 모아 앞면을 가로지른다
};
const YOKE_REST_CURL = { index: [0, 0, 0], middle: [0, 0, 0], ring: [0, 0, 0], pinky: [0, 0, 0], thumb: [0, 0, 0] };
const YOKE_REST_ADDUCT = { index: 0, middle: 0, ring: 0, pinky: 0, thumb: 0 };
let yokeCurlOn = false;   // 요크 감김이 이번 프레임에 적용됐는지 — 끝난 뒤 손가락을 rest 로 되돌린다
const _ykHand = { m: [0, 0, 1], p: [0, 0, 1] };
let yokeW = null, yokeOn = true;
function buildYokeWeights(m) {
  const N = m.N, raw = new Float32Array(N + 1);
  for (let f = 0; f <= N; f++) {
    const fr = m.sampleAtTime(f / m.fps);
    if (!fr.racket) continue;
    const B = fr.racket.butt, S = fr.racket.shaft, q = fr.nominalPts[15];
    const rx = q.x - B[0], ry = q.y - B[1], rz = q.z - B[2];
    const along = rx * S[0] + ry * S[1] + rz * S[2];
    const perp = Math.hypot(rx - S[0] * along, ry - S[1] * along, rz - S[2] * along);
    raw[f] = (along >= YOKE.aMin && along <= YOKE.aMax && perp <= YOKE.pMax) ? 1 : 0;
  }
  // 제로위상 가우시안 평활 (σ 35 ms · 5 ms 간격 15탭)
  const K = 7, st = 5, wk = [];
  for (let k = -K; k <= K; k++) wk.push(Math.exp(-0.5 * Math.pow(k * st / YOKE.sig, 2)));
  const ws = wk.reduce((a, b) => a + b, 0);
  const out = new Float32Array(N + 1);
  for (let f = 0; f <= N; f++) {
    let acc = 0;
    for (let j = 0; j <= 2 * K; j++) { let ff = f + (j - K) * st; if (ff < 0) ff = 0; else if (ff > N) ff = N; acc += wk[j] * raw[ff]; }
    out[f] = acc / ws;
  }
  return out;
}
function yokeWeightAt(f) {
  if (!yokeW) return 0;
  let x = f; if (!(x > 0)) x = 0; else if (x > yokeW.length - 1) x = yokeW.length - 1;
  const i = Math.floor(x); if (i >= yokeW.length - 1) return yokeW[yokeW.length - 1];
  return yokeW[i] * (1 - (x - i)) + yokeW[i + 1] * (x - i);
}
const _ykS = new THREE.Vector3(), _ykN = new THREE.Vector3(), _ykX = new THREE.Vector3();
const _ykT = new THREE.Vector3(), _ykSho = new THREE.Vector3(), _ykPole = new THREE.Vector3(), _ykU = new THREE.Vector3(), _ykR = new THREE.Vector3(), _ykF = new THREE.Vector3();
const _ykElb = new THREE.Vector3(), _ykWr = new THREE.Vector3(), _ykDir = new THREE.Vector3();
const _ykA = new THREE.Vector3(), _ykP = new THREE.Vector3(), _ykC = new THREE.Vector3(), _ykD = new THREE.Vector3(), _ykFd = new THREE.Vector3(), _ykPc = new THREE.Vector3();
function yokePose(fr, w) {
  const rk = fr.racket, P = fr.nominalPts;
  if (!rk || !P || !P[11] || !P[13] || !P[15]) return 0;
  // 흉추 프레임 (R 오른쪽 · U 위 · F 앞)
  const U = _ykU.set(fr.frame.chestUp[0], fr.frame.chestUp[1], fr.frame.chestUp[2]).normalize();
  const R = _ykR.set(fr.frame.shoRight[0], fr.frame.shoRight[1], fr.frame.shoRight[2]);
  R.addScaledVector(U, -R.dot(U)).normalize();
  const F = _ykF.crossVectors(U, R).normalize();
  const S = _ykS.set(rk.shaft[0], rk.shaft[1], rk.shaft[2]).normalize();
  const N = _ykN.set(rk.normal[0], rk.normal[1], rk.normal[2]);
  N.addScaledVector(S, -N.dot(S)); if (N.lengthSq() < 1e-10) return 0; N.normalize();
  const X = _ykX.crossVectors(S, N).normalize();
  // 왼쪽 목 팔 쪽: 랙 +X 가 몸의 왼쪽(-R)을 향하면 +1, 반대면 −1 (발리 준비처럼 랙면이 돌아간 구간은 −X 쪽이 왼손 쪽).
  //   q 는 연속값(−1..1) — 랙이 몸과 나란한 순간(q=0)에는 손이 목 가운데를 지나며 부드럽게 반대쪽으로 넘어간다.
  const xl = -X.dot(R);
  const q = Math.max(-1, Math.min(1, xl / 0.22));
  const ww = w;
  if (ww <= 1e-4) return 0;
  // 손목 목표: 목 하단(along) 왼쪽(+X) 옆, 라켓 앞면 쪽(+N) — 손바닥이 목 앞면을 향하는 자리
  //   컷 스텝 홉(liftY): 몸(리그 그룹)이 liftY 만큼 올라가는데 라켓은 안 올라간다 — IK 는 리그 그룹 프레임에서 풀리므로 대상에서 liftY 를 빼어
  //   렌더된 손이 실제로 목에 닿게 한다.
  const T = _ykT.set(rk.butt[0], rk.butt[1], rk.butt[2])
    .addScaledVector(S, YOKE.along).addScaledVector(X, q * YOKE.x).addScaledVector(N, YOKE.n);
  const liftY = fr.liftY || 0;
  if (liftY) T.y -= liftY;
  const sho = _ykSho.set(P[11].x, P[11].y, P[11].z);
  const L1 = DIM.upperArm, L2 = DIM.foreArm, maxR = (L1 + L2) * YOKE.reach;
  // 팔꿈치 극(pole): 흉추 프레임 기준 왼쪽·아래·앞 — 팔꿈치가 몸 앞쪽에 편안하게 열린다
  const pole = _ykPole.set(0, 0, 0).addScaledVector(R, YOKE.pole[0]).addScaledVector(U, YOKE.pole[1]).addScaledVector(F, YOKE.pole[2]);
  const sc = DIM.racketScale;
  const mm = _ykDir, pp = _ykP;
  for (let pass = 0; pass < 2; pass++) {
    const dv = _ykFd.copy(T).sub(sho); const dist = dv.length();
    if (dist > maxR) T.copy(sho).addScaledVector(dv, maxR / dist);   // 도달 한계: 손목만 당김
    const ik = solveTwoBoneIK(sho, T, L1, L2, pole);
    _ykElb.copy(ik.elbow); _ykWr.copy(T);
    // 손 프레임: 전완을 거의 곧게 이어(손목 굽힘 최소) 목을 가로질러 오른쪽·살짝 위로
    const fdir = _ykFd.copy(_ykWr).sub(_ykElb).normalize();
    mm.set(0, 0, 0).addScaledVector(fdir, YOKE.mMix[0]).addScaledVector(X, -q * YOKE.mMix[1]).addScaledVector(S, YOKE.mMix[2]).addScaledVector(N, YOKE.mMix[3]).normalize();
    // 손바닥이 닿을 목 팔: 중수골 지점(palm)의 along 위치의 왼쪽 목 팔 중심을 향해 손바닥 법선(p)
    //   (pc 는 홀(liftY)을 되돌려 라켓과 같은 좌표에서 잰다)
    const pc = _ykPc.copy(_ykWr).addScaledVector(mm, 0.09);
    if (liftY) pc.y += liftY;
    const relB = _ykD.copy(pc).sub(_ykC.set(rk.butt[0], rk.butt[1], rk.butt[2]));
    const alRaw = relB.dot(S);
    const alLo = (RACKET_DIM.collarEnd - 0.02) * sc, alHi = (RACKET_DIM.armY1 - 0.02) * sc;
    const al = Math.max(alLo, Math.min(alHi, alRaw));
    const arm = racketArmAt(al / sc);
    const armC = _ykC.set(rk.butt[0], rk.butt[1], rk.butt[2]).addScaledVector(S, al).addScaledVector(X, q * arm.x * sc);
    const dTo = _ykD.copy(armC).sub(pc);
    const cur = dTo.length();
    pp.copy(dTo).addScaledVector(mm, -dTo.dot(mm));
    if (pp.lengthSq() < 1e-8) return 0; pp.normalize();
    // 손바닥 면이 목 팔에 살짝 닿도록 손목을 팔 쪽으로 당긴다 (1회 보정)
    const want = arm.r * sc + YOKE.palmT;
    if (pass === 0 && Math.abs(cur - want) > 0.002) { T.addScaledVector(pp, cur - want); continue; }
    break;
  }
  const lerp3 = (q, v) => { q.x += (v.x - q.x) * ww; q.y += (v.y - q.y) * ww; q.z += (v.z - q.z) * ww; };
  lerp3(P[13], _ykElb); lerp3(P[15], _ykWr);
  _ykHand.m[0] = mm.x; _ykHand.m[1] = mm.y; _ykHand.m[2] = mm.z;
  _ykHand.p[0] = pp.x; _ykHand.p[1] = pp.y; _ykHand.p[2] = pp.z;
  // 손끝 방향(pt19): 중수골 방향(m) — applyPose hand aim 용
  const hl = DIM.handLen;
  lerp3(P[19], _ykA.copy(_ykWr).addScaledVector(_ykDir, hl));
  lerp3(P[17], _ykA.copy(_ykWr).addScaledVector(_ykDir, hl * 0.8));
  lerp3(P[21], _ykA.copy(_ykWr).addScaledVector(_ykDir, hl * 0.45));
  return ww;
}

// ── 3.15.1: 포핸드 왼팔 — 테이크백~드롭의 '등 뒤로 뻗은 팔' 교정 (세오님 캡처 8313) ──────────────
//   기존 모캡 채널은 f400~1500 에서 왼팔이 몸 왼쪽 뒤로 50 cm 가까이 뻗어 팔꿈치가 165° 까지 펴졌다.
//   → 가슴 앞~왼쪽 어깨 옆의 자연스러운 균형 위치에 두었다가(팔꿈치 100~120°),
//     드롭→임팩트로 넘어가며 몸 왼쪽 옆으로 접히게(팔꿈치 70~85°) 흉추 프레임 키프레임으로 다시 놓는다.
//   키: [프레임, R(오른쪽+), U(위+), F(앞+)] cm — 중간어깨 원점.  f1 뒤에는 베이크된 모캡으로 되돌아간다.
const LEFTBAL = {
  fh: { f0: 300, f1: 1800, ramp0: 300, ramp1: 395, out0: 1620, out1: 1790, yokeEnd0: 290, yokeEnd1: 335,
    pole: [-0.45, -0.80, 0.25],
    keys: [[300, -5.7, 5.9, 35.2], [420, -18, -3, 30], [600, -18, -2, 32], [900, -19, -1, 34],
           [1200, -20, -3, 32], [1380, -23, -7, 28], [1500, -26, -11, 22], [1560, -28, -12, 20], [1650, -33, -11, 22]] }
};
const _hkOut = new Float64Array(3);   // 3.14 스타일: 프레임마다 배열을 새로 만들지 않는다
function hermiteKeys(t, keys) {
  const n = keys.length, out = _hkOut;
  if (t <= keys[0][0]) { out[0] = keys[0][1]; out[1] = keys[0][2]; out[2] = keys[0][3]; return out; }
  if (t >= keys[n - 1][0]) { const k = keys[n - 1]; out[0] = k[1]; out[1] = k[2]; out[2] = k[3]; return out; }
  let i = 0; while (i < n - 2 && t > keys[i + 1][0]) i++;
  const a = keys[i], b = keys[i + 1], pm = i > 0 ? keys[i - 1] : null, pn = i + 2 < n ? keys[i + 2] : null;
  const dt = b[0] - a[0], u = (t - a[0]) / dt, u2 = u * u, u3 = u2 * u;
  const h00 = 2 * u3 - 3 * u2 + 1, h10 = u3 - 2 * u2 + u, h01 = -2 * u3 + 3 * u2, h11 = u3 - u2;
  for (let k = 1; k <= 3; k++) {
    const ma = pm ? (b[k] - pm[k]) / (b[0] - pm[0]) : (b[k] - a[k]) / dt;   // Catmull-Rom 접선
    const mb = pn ? (pn[k] - a[k]) / (pn[0] - a[0]) : (b[k] - a[k]) / dt;
    out[k - 1] = h00 * a[k] + h10 * dt * ma + h01 * b[k] + h11 * dt * mb;
  }
  return out;
}
const _lbU = new THREE.Vector3(), _lbR = new THREE.Vector3(), _lbF = new THREE.Vector3(), _lbT = new THREE.Vector3(), _lbSho = new THREE.Vector3(), _lbDir = new THREE.Vector3(), _lbPole = new THREE.Vector3(), _lbDv = new THREE.Vector3();
const _lbHand = { m: [0, 0, 1], p: [0, 0, 1] };
function leftBalancePose(fr, f) {
  const spec = LEFTBAL[currentStroke];
  if (!spec || f < spec.f0 || f > spec.f1) return 0;
  const w = smootherstep01(spec.ramp0, spec.ramp1, f) * (1 - smootherstep01(spec.out0, spec.out1, f));
  if (w <= 1e-4) return 0;
  const P = fr.nominalPts;
  if (!P || !P[11] || !P[13] || !P[15] || !P[19]) return 0;
  const U = _lbU.set(fr.frame.chestUp[0], fr.frame.chestUp[1], fr.frame.chestUp[2]).normalize();
  const R = _lbR.set(fr.frame.shoRight[0], fr.frame.shoRight[1], fr.frame.shoRight[2]); R.addScaledVector(U, -R.dot(U)).normalize();
  const F = _lbF.crossVectors(U, R).normalize();
  const sho = _lbSho.set(P[11].x, P[11].y, P[11].z);
  const msx = (P[11].x + P[12].x) / 2, msy = (P[11].y + P[12].y) / 2, msz = (P[11].z + P[12].z) / 2;
  const k = hermiteKeys(f, spec.keys);
  const K = 100 * RIG_UNIT_M;   // cm → rig 단위
  const T = _lbT.set(msx, msy, msz).addScaledVector(R, k[0] / K).addScaledVector(U, k[1] / K).addScaledVector(F, k[2] / K);
  const L1 = DIM.upperArm, L2 = DIM.foreArm, maxR = (L1 + L2) * YOKE.reach;
  const dv = _lbDv.copy(T).sub(sho); const dist = dv.length();
  if (dist > maxR) T.copy(sho).addScaledVector(dv, maxR / dist);
  const pole = _lbPole.set(0, 0, 0).addScaledVector(R, spec.pole[0]).addScaledVector(U, spec.pole[1]).addScaledVector(F, spec.pole[2]);
  const ik = solveTwoBoneIK(sho, T, L1, L2, pole);
  _ykElb.copy(ik.elbow); _ykWr.copy(T);
  const lerp3 = (q, v) => { q.x += (v.x - q.x) * w; q.y += (v.y - q.y) * w; q.z += (v.z - q.z) * w; };
  lerp3(P[13], _ykElb); lerp3(P[15], _ykWr);
  // 손끝 방향(pt19): 전완 방향을 8할 따르는 편안한 손 (기존 손끝 방향 2할 유지)
  _lbDir.copy(_ykWr).sub(_ykElb).normalize().multiplyScalar(0.8)
    .addScaledVector(_lbPole.set(P[19].x - P[15].x, P[19].y - P[15].y, P[19].z - P[15].z).normalize(), 0.2).normalize();
  const hl = DIM.handLen;
  lerp3(P[19], _ykT.copy(_ykWr).addScaledVector(_lbDir, hl));
  lerp3(P[17], _ykT.copy(_ykWr).addScaledVector(_lbDir, hl * 0.8));
  lerp3(P[21], _ykT.copy(_ykWr).addScaledVector(_lbDir, hl * 0.45));
  // 손 프레임: 손은 전완을 곧게 잇고 손바닥은 아래·안쪽(몸 쪽)을 향한 편안한 모양
  const mm = _lbPole.copy(_ykWr).sub(_ykElb).normalize();
  const pp = _lbDir.set(0, 0, 0).addScaledVector(U, -0.85).addScaledVector(R, 0.35).addScaledVector(F, -0.20);
  pp.addScaledVector(mm, -pp.dot(mm)).normalize();
  _lbHand.m[0] = mm.x; _lbHand.m[1] = mm.y; _lbHand.m[2] = mm.z;
  _lbHand.p[0] = pp.x; _lbHand.p[1] = pp.y; _lbHand.p[2] = pp.z;
  return w;
}

// 3.14: 런타임 보정 LUT — switchStroke 에서 모션 로드 직후 1회 베이크한다.
//   serve: srvSmoothArm(오른팔·손·라켓 가우시안 평활) · srvTossRollAt(왼손 손바닥 롤) / 그 외 8종: leftGripWeightAt.
//   LUT 정의·원본 참조 구현·오차 실측은 ./serve_lut.js · tests/lut_error.mjs.
let runtimeLuts = null;
const SRV_ARM_PTS = { el: 14, wr: 16, ix: 20, pk: 18, th: 22 };
function srvSmoothArm(fr, t) { srvSmoothArmLut(runtimeLuts, fr, t); }

// ═══════════════════════════════════════════════════════════════════════════
// 3.13.1: 서브 READY(f0) → TOSS(410) 왼손 손바닥 토스 레이어 (구 v4.3 srvReadyHold 대체)
//   · 공: 측정 토스 궤적(ballHeld) 그대로. f0 부근만 요크(목) 안착 쪽으로 4.5/0.2/2.6 cm 이동.
//   · 왼손: 손바닥 법선 p 가 위를 향하고, 공 중심이 손바닥 정면(+p) K 위에 놓이도록 매 프레임 역산 IK.
//     f0~: 손바닥 위 → f80~380 공이 손끝 쪽으로 굴러가며 → f410 릴리즈(측정 자세와 연속).
//   · 릴리즈 후 f410~470 은 측정 왼팔로 짧게 블렌드.
const _svT = { init: false };
const _upV = new THREE.Vector3(0, 1, 0);
function srvTossInit() {
  if (_svT.init) return;
  const a0 = motion.sampleAtTime(0);
  const S0 = new THREE.Vector3(a0.racket.shaft[0], a0.racket.shaft[1], a0.racket.shaft[2]).normalize();
  const N0 = new THREE.Vector3(a0.racket.normal[0], a0.racket.normal[1], a0.racket.normal[2]);
  N0.addScaledVector(S0, -N0.dot(S0)).normalize();
  const X0 = new THREE.Vector3().crossVectors(S0, N0).normalize();
  const a1 = motion.sampleAtTime(SRV_TOSS.fEnd / motion.fps);
  const lift1 = a1.liftY || 0;
  const sh1 = new THREE.Vector3(a1.nominalPts[11].x, a1.nominalPts[11].y + lift1, a1.nominalPts[11].z);
  _svT.S0 = S0; _svT.N0 = N0; _svT.X0 = X0;
  _svT.m0 = new THREE.Vector3(S0.x, 0, S0.z).normalize();
  _svT.m1 = new THREE.Vector3(a1.ball[0] - sh1.x, a1.ball[1] - sh1.y, a1.ball[2] - sh1.z).normalize();
  _svT.init = true;
}
// 3.14: srvTossPoseAt — 매 프레임 임시 벡터를 새로 만들지 않고 전용 모듈 스코프 임시 객체를 재사용한다.
const _tpShoL = new THREE.Vector3(), _tpShoR = new THREE.Vector3(), _tpBall = new THREE.Vector3();
const _tpUB = new THREE.Vector3(), _tpM = new THREE.Vector3(), _tpP = new THREE.Vector3(), _tpAG = new THREE.Vector3();
const _tpRel = new THREE.Vector3(), _tpWrist = new THREE.Vector3(), _tpDvec = new THREE.Vector3();
const _tpSide = new THREE.Vector3(), _tpPole = new THREE.Vector3(), _tpIdx = new THREE.Vector3(), _tpLat = new THREE.Vector3();
const _tpPinky = new THREE.Vector3(), _tpThumb = new THREE.Vector3();
const _tpOut = { ball: _tpBall, wrist: _tpWrist, elbow: null, idx: _tpIdx, pinky: _tpPinky, thumb: _tpThumb, m: _tpM, p: _tpP, lift: 0 };
function srvTossPoseAt(f) {
  srvTossInit();
  const raw = motion.sampleAtTime(f / motion.fps);
  const lift = raw.liftY || 0;
  const shoL = _tpShoL.set(raw.nominalPts[11].x, raw.nominalPts[11].y + lift, raw.nominalPts[11].z);
  const shoR = _tpShoR.set(raw.nominalPts[12].x, raw.nominalPts[12].y + lift, raw.nominalPts[12].z);
  const ball = _tpBall.set(raw.ball[0], raw.ball[1], raw.ball[2]);
  const wd = 1 - smootherstep01(SRV_TOSS.fD0, SRV_TOSS.fD1, f);
  if (wd > 1e-4) ball.addScaledVector(_svT.S0, SRV_TOSS.dS * wd).addScaledVector(_svT.X0, SRV_TOSS.dX * wd).addScaledVector(_svT.N0, SRV_TOSS.dN * wd);
  const s = smootherstep01(0, 160, f);
  const uB = _tpUB.copy(ball).sub(shoL).normalize();
  const m = _tpM.copy(_svT.m0).lerp(uB, s).normalize();
  const p = _tpP.copy(_upV).addScaledVector(m, -_upV.dot(m)).normalize();
  const aG = _tpAG.crossVectors(p, m).normalize();
  const u = smootherstep01(SRV_TOSS.fRoll0, SRV_TOSS.fRoll1, f);
  const ub = smootherstep01(SRV_TOSS.fRoll1, SRV_TOSS.fEnd, f);
  const a = SRV_TOSS.a0 + (SRV_TOSS.a1 - SRV_TOSS.a0) * u;
  const b = SRV_TOSS.b0 + (SRV_TOSS.b1 - SRV_TOSS.b0) * ub + 0.03 * u * (1 - ub), c = SRV_TOSS.c0 * (1 - u);
  const rel = _tpRel.set(0, 0, 0).addScaledVector(m, a).addScaledVector(p, b).addScaledVector(aG, c);
  const wrist = _tpWrist.copy(ball).sub(rel);
  const dvec = _tpDvec.copy(wrist).sub(shoL); const dist = dvec.length();
  const maxR = (DIM.upperArm + DIM.foreArm) * 0.995;
  if (dist > maxR) wrist.copy(shoL).addScaledVector(dvec, maxR / dist);   // 손목만 한계로 (공 위치는 보존)
  const side = _tpSide.subVectors(shoL, shoR).normalize();
  const pole = _tpPole.set(0, -0.85, 0).addScaledVector(side, 0.50).normalize();
  const ik = solveTwoBoneIK(shoL, wrist, DIM.upperArm, DIM.foreArm, pole);
  const tipLen = DIM.handLen;
  const idx = _tpIdx.copy(wrist).addScaledVector(m, tipLen);
  const lat = _tpLat.crossVectors(m, _upV);
  if (lat.lengthSq() < 1e-6) lat.set(1, 0, 0);
  lat.normalize();
  const pinky = _tpPinky.copy(wrist).addScaledVector(m, tipLen * 0.8).addScaledVector(lat, 0.08);
  const thumb = _tpThumb.copy(wrist).addScaledVector(m, tipLen * 0.45).addScaledVector(lat, -0.12);
  _tpOut.elbow = ik.elbow; _tpOut.lift = lift;
  return _tpOut;
}
// 릴리즈 이후(410~1300): 손 방향은 측정 데이터(P19−P15)를 따르되, 손바닥 롤은 릴리즈 자세에서 평행이송해
//   applyPose 최소회전 롤이 만드는 180° 급반전(손바닥 뒤집힘)을 막는다. 1150→1300 에서 측정 롤로 블렌드.
// 3.14: srvTossRollAt — 200Hz LUT(쿼터니언 SLERP 보간) 조회 O(1). (원본 누적 루프는 serve_lut.js 의 srvTossRollRef)
function srvTossRollAt(f) { return srvTossRollLut(runtimeLuts, f); }
function srvTossPalm(fr, f) {
  if (f > 1300) return;
  const lift = fr.liftY || 0;
  const rawP = {};
  for (const i of [13, 15, 17, 19, 21]) rawP[i] = { x: fr.nominalPts[i].x, y: fr.nominalPts[i].y, z: fr.nominalPts[i].z };
  const setW = (i, v) => { fr.nominalPts[i] = { x: v.x, y: v.y - lift, z: v.z }; fr.pts[i] = { x: v.x, y: v.y, z: v.z }; };
  if (f <= SRV_TOSS.fEnd) {
    const P = srvTossPoseAt(f);
    setW(13, P.elbow); setW(15, P.wrist); setW(19, P.idx); setW(17, P.pinky); setW(21, P.thumb);
    fr.ball = [P.ball.x, P.ball.y, P.ball.z];
    fr.tossHand = { m: [P.m.x, P.m.y, P.m.z], p: [P.p.x, P.p.y, P.p.z], w: 1 };
    fr.tossCurl = smootherstep01(270, 360, f);
  } else {
    if (f <= SRV_TOSS.fOut1) {
      const w = smootherstep01(SRV_TOSS.fOut0, SRV_TOSS.fOut1, f);       // 0 → 1 (raw)
      const B = srvTossPoseAt(SRV_TOSS.fEnd);
      const bw = { 13: B.elbow, 15: B.wrist, 17: B.pinky, 19: B.idx, 21: B.thumb };
      for (const i of [13, 15, 17, 19, 21]) {
        const rw = new THREE.Vector3(rawP[i].x, rawP[i].y + lift, rawP[i].z);
        setW(i, bw[i].clone().lerp(rw, w));
      }
    }
    const wRoll = 1 - smootherstep01(1150, 1300, f);
    if (wRoll > 1e-4) {
      const R = srvTossRollAt(f);
      fr.tossHand = { m: [R.m.x, R.m.y, R.m.z], p: [R.p.x, R.p.y, R.p.z], w: wRoll };
      fr.tossCurl = 1;
    }
  }
}

// ── 3.14: 왼손 그립 가중치 — 1ms LUT 조회 O(1). (원본 σ45ms 가우시안 루프는 serve_lut.js 의 leftGripWeightRef)
function leftGripWeightAt(f) { return leftGripWeightLut(runtimeLuts, f); }

// ③ FINISH 출렁임 감쇠 — 흉추 프레임 기준 시간 정지(1.60 → 1.74 s 감속, 이후 고정)
function srvFinishWarp(t) {
  // s(t) = t0 + ∫0^τ (1 − smootherstep(x / D)) dx : 속도 1 에서 시작해 매끄럽게 0 으로 감속(과속 없음)
  //  τ=D 에서 s = t0 + D/2 (= 1.74 s) 로 멈추고, 그 뒤로는 그 시점 자세를 흉추 프레임에 고정한다.
  const F = SRV.finish;
  if (t <= F.t0) return t;
  const tau = Math.min(F.dur, t - F.t0), u = tau / F.dur;
  return F.t0 + tau - F.dur * (Math.pow(u, 6) - 3 * Math.pow(u, 5) + 2.5 * Math.pow(u, 4));
}
function srvChestBasis(fr, lift) {
  const U = new THREE.Vector3(fr.frame.chestUp[0], fr.frame.chestUp[1], fr.frame.chestUp[2]).normalize();
  const R = new THREE.Vector3(fr.frame.shoRight[0], fr.frame.shoRight[1], fr.frame.shoRight[2]);
  R.addScaledVector(U, -R.dot(U)).normalize();
  const F = new THREE.Vector3().crossVectors(U, R).normalize();
  const a = fr.nominalPts[11], b = fr.nominalPts[12];
  const o = new THREE.Vector3((a.x + b.x) / 2, (a.y + b.y) / 2 + lift, (a.z + b.z) / 2);
  return { o, F, R, U };
}
function srvMapPos(p, bS, bT) {
  const d = p.clone().sub(bS.o);
  return bT.o.clone().addScaledVector(bT.F, d.dot(bS.F)).addScaledVector(bT.R, d.dot(bS.R)).addScaledVector(bT.U, d.dot(bS.U));
}
function srvMapDir(v, bS, bT) {
  return new THREE.Vector3().addScaledVector(bT.F, v.dot(bS.F)).addScaledVector(bT.R, v.dot(bS.R)).addScaledVector(bT.U, v.dot(bS.U));
}
function srvFinishHold(fr, t) {
  const F = SRV.finish;
  if (t <= F.t0) return;
  const s = srvFinishWarp(t);
  let base;
  if (Math.abs(s - t) < 1e-9) base = fr;
  else { base = motion.sampleAtTime(s); srvSmoothArm(base, s); }
  const liftB = base.liftY || 0, liftT = fr.liftY || 0;
  const bS = srvChestBasis(base, liftB), bT = srvChestBasis(fr, liftT);
  const setW = (i, v) => { fr.nominalPts[i] = { x: v.x, y: v.y - liftT, z: v.z }; if (i === 14 || i === 16) fr.pts[i] = { x: v.x, y: v.y, z: v.z }; };
  for (const k in SRV_ARM_PTS) {
    const q = base.nominalPts[SRV_ARM_PTS[k]];
    const p = new THREE.Vector3(q.x, q.y + liftB, q.z);
    setW(SRV_ARM_PTS[k], srvMapPos(p, bS, bT));
  }
  const m = srvMapDir(new THREE.Vector3(base.hand.m[0], base.hand.m[1], base.hand.m[2]), bS, bT).normalize();
  const p = srvMapDir(new THREE.Vector3(base.hand.p[0], base.hand.p[1], base.hand.p[2]), bS, bT);
  p.addScaledVector(m, -p.dot(m)).normalize();
  fr.hand = { m: [m.x, m.y, m.z], p: [p.x, p.y, p.z] };
  const rk = base.racket;
  const butt = srvMapPos(new THREE.Vector3(rk.butt[0], rk.butt[1], rk.butt[2]), bS, bT);
  const head = srvMapPos(new THREE.Vector3(rk.head[0], rk.head[1], rk.head[2]), bS, bT);
  const sh = srvMapDir(new THREE.Vector3(rk.shaft[0], rk.shaft[1], rk.shaft[2]), bS, bT).normalize();
  const nm = srvMapDir(new THREE.Vector3(rk.normal[0], rk.normal[1], rk.normal[2]), bS, bT);
  nm.addScaledVector(sh, -nm.dot(sh)).normalize();
  fr.racket.butt = butt.toArray(); fr.racket.head = head.toArray();
  fr.racket.shaft = [sh.x, sh.y, sh.z]; fr.racket.normal = [nm.x, nm.y, nm.z];
  fr.shaft = sh.clone(); fr.face = nm.clone();
}

// 서브 뷰 프레임 — renderSceneAt · state() · 검증 API 가 모두 이 함수를 쓴다
function serveViewAt(f) {
  const t = f / motion.fps;
  const fr = motion.sampleAtTime(t);
  if (currentStroke !== "serve") return fr;
  srvSmoothArm(fr, t);
  srvTossPalm(fr, f);
  srvFinishHold(fr, t);
  return fr;
}
// 리본(랙헤드 잔상)용 — 뷰 보정된 랙헤드 경로를 5 ms 노트 격자에 미리 계산해 둔다
function buildServeViewRibbon(m) {
  const K = m.knots, stepMs = m.knotStepMs;
  const pos = new Float64Array(K * 3), spd = new Float64Array(K);
  for (let k = 0; k < K; k++) {
    const fr = serveViewAt(k * stepMs);           // virtual frame = ms
    const h = fr.racket.head;
    pos[k * 3] = h[0]; pos[k * 3 + 1] = h[1]; pos[k * 3 + 2] = h[2];
  }
  for (let k = 0; k < K; k++) {
    const a = Math.max(0, k - 1), b = Math.min(K - 1, k + 1), dt = (b - a) * stepMs / 1000;
    spd[k] = Math.hypot(pos[b * 3] - pos[a * 3], pos[b * 3 + 1] - pos[a * 3 + 1], pos[b * 3 + 2] - pos[a * 3 + 2]) / dt * RIG_UNIT_M;
  }
  m.viewHeadAtKnot = pos; m.viewSpeedAtKnot = spd;
  m.viewHeadAt = (f) => { const h = serveViewAt(f).racket.head; return [h[0], h[1], h[2]]; };
}

// 3.14: renderSceneAt 전용 재사용 임시 객체 (함수 안에서만 쓰고 다른 함수와 공유하지 않는다)
const _rsSg = new THREE.Vector3(), _rsNk = new THREE.Vector3(), _rsXk = new THREE.Vector3();
const _rsY = new THREE.Vector3(), _rsZ = new THREE.Vector3(), _rsX = new THREE.Vector3(), _rsM4 = new THREE.Matrix4();
const _rsBall = new THREE.Vector3();
// 리본 샘플 풀 — 매 프레임 Vector3 를 새로 만들지 않는다.
const _ribPool = [], _ribSamples = [], _ribSpeeds = [];
function ribSet(i, x, y, z) { let v = _ribPool[i]; if (!v) v = _ribPool[i] = new THREE.Vector3(); v.set(x, y, z); _ribSamples[i] = v; }
// 3.14: 라켓 전체 경로 리본(ribbons[2]) — 스트로크당 1회 전체 경로를 미리 계산해 두고, 프레임마다
//       visible fraction(0..1) 만 넘겨 정적 버퍼를 갱신한다(매 프레임 재샘플·재할당 없음).
function fullRibbonFor(m) {
  if (!m || !m.knots) return null;
  if (m._fullRib) return m._fullRib;
  const Sx = m.meta.stages || {};
  const fTk = (Sx.takeback !== undefined ? Sx.takeback : 0) - 80;
  const fFin = (Sx.finish !== undefined ? Sx.finish : m.N) + 220;
  const loF = Math.max(0, fTk), hiFinal = Math.min(m.N, fFin);
  const HK2 = (currentStroke === "serve" && m.viewHeadAtKnot) ? m.viewHeadAtKnot : m.headAtKnot;
  const SK2 = (currentStroke === "serve" && m.viewSpeedAtKnot) ? m.viewSpeedAtKnot : m.speedAtKnot;
  const samples = [], speeds = [];
  const kFrom = Math.max(0, Math.ceil(loF / 5)), kTo = Math.min(m.knots - 1, Math.floor(hiFinal / 5));
  for (let k = kFrom; k <= kTo; k += 2) {
    const o = k * 3;
    samples.push(new THREE.Vector3(HK2[o], HK2[o + 1], HK2[o + 2]));
    speeds.push(ribbonSpeedNorm(SK2[k], k * 5));
  }
  const hl2 = (currentStroke === "serve" && m.viewHeadAt) ? m.viewHeadAt(hiFinal) : m.headAt(hiFinal);
  samples.push(new THREE.Vector3(hl2[0], hl2[1], hl2[2])); speeds.push(speeds.length ? speeds[speeds.length - 1] : 0.5);
  m._fullRib = { loF, hiFinal, samples, speeds };
  return m._fullRib;
}

function renderSceneAt(f, ui) {
  const t = f / motion.fps;
  fitCamera();
  const fr = serveViewAt(f);
  let yw = 0, bw = 0;
  if (yokeOn && yokeW && motion.meta.leftGrip && fr.racket) {   // 3.15.1: 목(throat) 7동작 + 투핸드 백핸드 bh2 준비 구간
    yw = yokeWeightAt(f);
    const lb = LEFTBAL[currentStroke];
    if (lb) yw *= 1 - smootherstep01(lb.yokeEnd0, lb.yokeEnd1, f);   // 3.15.1: 포핸드는 균형 팔 레이어에 자리를 넘긴다
    if (yw > 1e-4) yw = yokePose(fr, yw);   // 3.15.1: 왼손 요크 그립 — 왼팔을 요크 바깥으로 (실효 가중치)
  }
  if (yokeOn) bw = leftBalancePose(fr, f);   // 3.15.1: 포핸드 테이크백~드롭 왼팔 균형 → 접힘
  applyPose(rig, fr.nominalPts, fr.frame);
  if (fr.liftY) { rig.group.position.y += fr.liftY; rig.group.updateMatrixWorld(true); }
  applyRightHand(rig, fr.hand, null);
  if (fr.tossHand) { applyLeftHand(rig, fr.tossHand, fr.tossHand.w); applyLeftCurl(rig, SRV_TOSS.curl, fr.tossCurl === undefined ? 1 : fr.tossCurl); }   // 3.13.1: 서브 토스 왼손 손바닥 방향 + 컵 손가락
  else if (yw > 1e-4) { applyLeftCurl(rig, YOKE.curl, yw, YOKE.adduct); yokeCurlOn = true; }   // 3.15.1: 요크 감김 손가락(3.15.3: 칼라를 감는 네 손가락 + 앞면을 눕는 엄지)
  else if (yokeCurlOn) { applyLeftCurl(rig, YOKE_REST_CURL, 1, YOKE_REST_ADDUCT); yokeCurlOn = false; }   // 요크 끝난 뒤 손가락을 rest 로 되돌림
  if (bw > 1e-4) applyLeftHand(rig, _lbHand, bw);   // 3.15.1: 포핸드 균형 팔 — 손바닥 아래·안쪽, 전완을 곧게 잇는 손
  if (fr.racket) {
    const Sg = _rsSg.set(fr.racket.shaft[0], fr.racket.shaft[1], fr.racket.shaft[2]).normalize();
    const Nk = _rsNk.set(fr.racket.normal[0], fr.racket.normal[1], fr.racket.normal[2]);
    const Xk = _rsXk.crossVectors(Sg, Nk).normalize();   // v3.12: 랙 로컬 +X(폭 방향) 월드 — 왼손 목 랩용
    applyGripWrap(rig, Sg, fr.racket.butt, fr.racket.grip, { racketScale: DIM.racketScale });
    // v2.1: 양손 백핸드(bh2) — 왼팔 연속 2-bone IK가 왼손을 핸들에 고정(포인트는 이미 베이크된 nominal pts에 포함), 여기서는
    //       왼손 방향 + 5손가락 감기를 적용한다. 손목↔핸들 거리 기반 가중치: 붙어 있으면 1(≤4.6 cm), 늦은 피니시 릴리스에서 0(≥7.0 cm).
    if (motion.meta.leftGrip) {
      // 3.13.1: (a) 랙의 핸들~목 범위(along) 밖이면 0 — 버트 뒤·축 연장선 오탐으로 손이 홱 돌던 문제 차단
      //         (b) 시간 제로위상 평활(σ 45 ms) — 랙이 스칠 때 가중치 급변 방지
      const wl = leftGripWeightAt(f);
      if (yw > 1e-4) {   // 3.15.1: 왼손 요크 그립 — 손 방향은 요크 프레임(applyLeftHand), 손가락은 감김(applyLeftCurl, 위에서 적용)
        applyLeftHand(rig, _ykHand, yw);
        // 3.15.1: 투핸드 백핸드 bh2 — 요크 그립에서 테이크백 핸들 그립으로 미끄러지듯 연속 블렌드 (yw 1→0 동안 그립 가중치 0→1)
        if (motion.meta.leftGrip.mode !== "throat" && wl > 1e-4) applyLeftGrip(rig, Sg, fr.racket.butt, { weight: wl * (1 - yw), racketScale: DIM.racketScale, throat: false, axisX: Xk });
      } else if (bw > 1e-4) {   // 3.15.1: 포핸드 균형 팔 — 왼손은 연결된 팔의 편안한 손(기존 목 그립 가중치 무시)
        /* applyLeftGrip 생략 */
      } else if (wl > 1e-4) applyLeftGrip(rig, Sg, fr.racket.butt, { weight: wl, racketScale: DIM.racketScale, throat: motion.meta.leftGrip.mode === "throat", axisX: Xk });
    }
  }
  // v3.4 P0: v3.1 시선 덮어쓰기(applyHeadLook weight 1 · bBall=0 → dLook=+X) 제거.
  //   그 호출은 실측 모캡 머리(applyPose가 세운 목·머리)를 항상 코트 수평(+X)으로 덮어써 7종 전 32개 단계에서
  //   머리 pitch≈0°·롤 최대 81°·시선–공 오차 최대 90°를 만들었다. 이제 머리는 모캡 실측 그대로다
  //   (서브 TROPHY: pitch +70.4°·롤 19.1°·시선오차 12.2° — 공을 올려다봄).
  //   ※ applyHeadLook 은 rig.js에 API로 남아 있지만 여기서는 호출하지 않는다.
  // v3.6: 7종 전체 — 공 추적 시선(READY→CONTACT) + 조용한 눈 홀드(110ms) + 코트 시선 블렌드 아웃.
  applyServeGaze(rig, fr, f);

  const rk = fr.racket;
  if (rk) {
    const Y = _rsY.set(rk.shaft[0], rk.shaft[1], rk.shaft[2]).normalize();
    const Z = _rsZ.set(rk.normal[0], rk.normal[1], rk.normal[2]);
    Z.addScaledVector(Y, -Z.dot(Y));
    if (Z.lengthSq() < 1e-8) { Z.set(0, 0, 1); Z.addScaledVector(Y, -Y.z); }
    Z.normalize();
    const X = _rsX.crossVectors(Y, Z).normalize();
    Z.crossVectors(X, Y).normalize();
    racket.quaternion.setFromRotationMatrix(_rsM4.makeBasis(X, Y, Z));
    racket.position.set(rk.butt[0], rk.butt[1], rk.butt[2]);
    racket.scale.setScalar(rk.scale || motion.meta.handGrip ? DIM.racketScale : DIM.racketScale);
    racket.visible = true;
  }

  const T_C = motion.meta.stages.contact / motion.fps;
  if (tossTube) {                                   // 3.13: 들어오는 공 궤적 — 시작부터 보이고, 임팩트 후에도 옅게 남아 전/후를 함께 본다
    const isToss = currentStroke === "serve" && !(motion.inLine && motion.inLine.length);
    const base = isToss ? 0.55 : 0.95;
    const fadeIn = Math.max(0, Math.min(1, t / 0.08));
    const fadeOut = Math.max(0.40, 1 - Math.max(0, t - T_C - 0.35) * 0.45);
    tossTube.material.uniforms.uOpacity.value = base * fadeIn * fadeOut;
    if (tossTube.material.uniforms.uShift) tossTube.material.uniforms.uShift.value = (t + motion.duration * 0.0) * 1.35;
    tossTube.visible = fadeIn * fadeOut > 0.02;
  }
  if (launchTube) {                                 // 3.13: 나가는 공 궤적 — 임팩트 직후부터 끝까지
    const fi = Math.max(0, Math.min(1, (t - T_C) / 0.06));
    launchTube.material.opacity = 0.95 * fi;
    launchTube.visible = fi > 0.02;
  }
  if (bounceRing) bounceRing.visible = !!(motion.bouncePoint && t >= motion.bouncePoint.t - 0.01);

  const bp = fr.ball;
  ball.position.set(bp[0], bp[1], bp[2]);
  ball.visible = fr.ballVisible !== false;

  // 이동형 그림자(골반 x,z 추적, 점프 높이에 따라 옅게) — v3.11: 접지 시 진하게 · 뜨면 옅게 + 살짝 커짐
  if (shadowMesh) {
    const hips = fr.pts[23], hips2 = fr.pts[24];
    const hx = (hips.x + hips2.x) / 2, hz = (hips.z + hips2.z) / 2, hy = (hips.y + hips2.y) / 2;
    const lift = Math.max(0, hy - (-0.45));
    shadowMesh.position.x = hx; shadowMesh.position.z = hz;
    shadowMesh.material.opacity = Math.max(SHADOW_LOOK.min, SHADOW_LOOK.base - lift * SHADOW_LOOK.fade);
    const s = 1 + lift * SHADOW_LOOK.grow; shadowMesh.scale.set(s, s, 1);
  }

  const st = STAGES[stageIndexForFrame(f)];
  const span = st.ribbon || 0;
  camPosTmp.copy(camera.position);
  // v3.7: 임팩트 타점 강조 — contactFrame ±30 ms 창에서 리본 심(ribbons[1])만 밝힌다 (창 안 최소 0.40 · 중심 1.0)
  const contactFrame = (motion.meta.stages && motion.meta.stages.contact !== undefined)
    ? motion.meta.stages.contact : motion.meta.contactFrame;
  const impactWinF = 0.030 * motion.fps;
  let impactBoost = 0;
  if (contactFrame !== undefined) {
    const dc = Math.abs(f - contactFrame);
    if (dc <= impactWinF) impactBoost = Math.max(0.40, 0.5 * (1 + Math.cos(Math.PI * dc / impactWinF)));
  }
  state.impactBoost = impactBoost;
  if (span > 0 && f > 1) {
    // v4.1: ribbon samples are the 5 ms knot head positions (precomputed) + the exact live point at f
    // 3.14: 샘플은 풀(_ribPool) 재사용 — new THREE.Vector3 없음.
    const hi = Math.min(motion.N, f);
    const lo = Math.max(0, f - span);
    let nS = 0;
    const step = 5, K = motion.knots;               // 5 ms = one spline knot
    const k0 = Math.ceil(lo / step), k1 = Math.floor(hi / step);
    const HK = (currentStroke === "serve" && motion.viewHeadAtKnot) ? motion.viewHeadAtKnot : motion.headAtKnot;
    const SK = (currentStroke === "serve" && motion.viewSpeedAtKnot) ? motion.viewSpeedAtKnot : motion.speedAtKnot;
    for (let k = Math.max(0, k0); k <= Math.min(K - 1, k1); k++) {
      const o = k * 3;
      ribSet(nS, HK[o], HK[o + 1], HK[o + 2]);
      _ribSpeeds[nS] = ribbonSpeedNorm(SK[k], k * step); nS++;
    }
    const hl = (currentStroke === "serve" && motion.viewHeadAt) ? motion.viewHeadAt(hi) : motion.headAt(hi);
    ribSet(nS, hl[0], hl[1], hl[2]);
    _ribSpeeds[nS] = nS > 0 ? _ribSpeeds[nS - 1] : 0; nS++;
    _ribSamples.length = nS;
    if (nS >= 2) {
      ribbons[0].update(_ribSamples, camPosTmp, _ribSpeeds);
      ribbons[1].update(_ribSamples, camPosTmp, _ribSpeeds, impactBoost);
    } else { ribbons[0].hide(); ribbons[1].hide(); }
  } else { ribbons[0].hide(); ribbons[1].hide(); state.ribbonClamp = null; }

  // 3.13: 라켓 궤적 전체 경로 리본 — 테이크백 → 드롭 → 임팩트(가속 구간 강조) → 피니시까지 한 줄로 보여준다
  // 3.14: 전체 경로는 스트로크당 1회 precompute(fullRibbonFor) — 프레임마다 fraction 만 넘겨 정적 버퍼 + setDrawRange 갱신.
  if (ribbons[2] && motion && motion.knots) {
    const full = fullRibbonFor(motion);
    const loF = full ? full.loF : 0;
    const hiF = full ? Math.min(full.hiFinal, f) : 0;
    if (full && f >= loF + 30 && hiF > loF + 30) {
      ribbons[2].update(full.samples, camPosTmp, full.speeds, impactBoost * 0.7, (hiF - loF) / Math.max(1e-6, full.hiFinal - loF));
    } else ribbons[2].hide();
  }

  if (ui) {
    updateStageUI(stageIndexForFrame(f));
    updateOverlay(fr, _rsBall.set(bp[0], bp[1], bp[2]), st);
    updateTransportUI();
  }
  if (!state.glLost) renderer.render(scene, camera);
}

// ── v3.1: 리타게팅 보정 레이어 ────────────────────────────────────────────────
//  · 어깨 소켓: GLB 해부학적 위치(쇄골 rest 방향 + 한계 클램프)로 밀착
//  · 오른팔+라켓: 테이크백→트로피→드랍 구간을 프로 서브 궤적으로 부드럽게 블렌딩(실측 타이밍 유지)
//  · 왼팔: 드랍·컨택트에서 가슴 앞 tuck
//  · 발: 실제 메시 솔(발바닥) 최저점이 지면 아래로 파고들지 않게 발목 회전 보정
const COS41 = Math.cos(41 * D2R), SIN41 = Math.sin(41 * D2R);
const GRIP_N_HAND = { m: 0.592, p: 0.432, z: -0.681 };
function smooth01(a, b, x) { if (a === b) return x >= b ? 1 : 0; const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); }
function v3n(a) { return new THREE.Vector3(a[0], a[1], a[2]); }
function orthoChest(frObj) {
  const U = v3n(frObj.chestUp).normalize();
  const R = v3n(frObj.shoRight); R.addScaledVector(U, -R.dot(U));
  if (R.lengthSq() < 1e-8) R.set(0, 0, 1);
  R.normalize();
  const F = new THREE.Vector3().crossVectors(U, R).normalize();
  return { F, R, U };
}
function toChest(v, b) { return [v.dot(b.F), v.dot(b.R), v.dot(b.U)]; }
function fromChest(c, b) { return new THREE.Vector3().addScaledVector(b.F, c[0]).addScaledVector(b.R, c[1]).addScaledVector(b.U, c[2]); }
function basisQuat(m, p, z) { return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(m, p, z)); }
// 라켓 프레임(S: 핸들 축, N: 면 법선) → 손 프레임(m: 손목→중수골, p: 손바닥 법선, z=m×p) 역변환
// (손 안 고정 그립: S_hand=(cos41,0,sin41), N_hand=(0.592,0.432,-0.681) in (m,p,z))
const _HF = (() => {
  const e1 = new THREE.Vector3(0.7547, 0, 0.6561).normalize();
  const e2 = new THREE.Vector3(0.592, 0.432, -0.681); e2.addScaledVector(e1, -e2.dot(e1)).normalize();
  const e3 = new THREE.Vector3().crossVectors(e1, e2);
  return { e1, e2, e3 };
})();
window.__dbgHFS = (s,n)=>{ const h=handFrameFromSN(new THREE.Vector3(s[0],s[1],s[2]), new THREE.Vector3(n[0],n[1],n[2])); return {m:h.m.toArray(),p:h.p.toArray(),z:h.z.toArray()}; };
function handFrameFromSN(S, N) {
  const E1 = S.clone().normalize();
  const E2 = N.clone(); E2.addScaledVector(E1, -E2.dot(E1)); E2.normalize();
  const E3 = new THREE.Vector3().crossVectors(E1, E2);
  const m = E1.clone().multiplyScalar(_HF.e1.x).addScaledVector(E2, _HF.e2.x).addScaledVector(E3, _HF.e3.x).normalize();
  const p = E1.clone().multiplyScalar(_HF.e1.y).addScaledVector(E2, _HF.e2.y).addScaledVector(E3, _HF.e3.y).normalize();
  const z = E1.clone().multiplyScalar(_HF.e1.z).addScaledVector(E2, _HF.e2.z).addScaledVector(E3, _HF.e3.z).normalize();
  return { m, p, z };
}

// ── v3.2: 과도한 수동 키프레임(R_KEYS) 제거 — 실측 100Hz 모캡 방향을 그대로 사용 ──
//   · 어깨 소켓: 실측 견갑 방향 + 해부학 한계 소프트 캡(트로피 tilt 30°대 자연 허용)
//   · 오른팔: 실측 u/v/손프레임 그대로 → 관성·탄력·위상차(골반→흉추→어깨→팔꿈치→손목→라켓) 보존
//   · 왼팔(토스팔): 실측 곡선 위에 C2 매끄러운 미세 보정만 (트로피 부근 살짝 굽힘 · 가슴 앞 감김)
const SOCK = { up: 12, down: 8, blend: 0.03, k: 0.22 };       // restElev 기준 상한/하한(도), rest 블렌드, 초과분 완충
const WRIST = { devRad: 20, devUln: 35, k: 0.25 };            // 손목 편차 소프트 한계(도): 척측(radial) 20 · 요측(ulnar) 35, 초과분 완충
// ── v3.3 드랍 딥닝: v3.2 의 46° 손목 비틀림(DROP_DEG)을 벨 안 회전 블렌드로 교체 ─────────
//   c=드랍 프레임, hl/hr=좌우 반폭(프레임) — f114~139 에서만 0 이 아니다(트로피 96·컨택트 141·피니시 영향 0).
//   u/v/s 는 f127 월드 기준 목표 자세 → f127 측정 자세에서의 회전(Qa·Qh)을 벨 가중 w 로 slerp.
//   목표: 어꿈치 어깨 높이(어깨 외회전) · 전완 아래로 · 손목 익스텐션(−19°) · 샤프트 수직 아래(약간 뒤).
const DROP_V33 = { c: 127, hl: 13, hr: 13, u: [-0.82, 0.05, 0.58], v: [-0.40, -0.62, -0.68], s: [-0.06, -1.00, -0.06], rho: 30 };
const L_BEND = { u: [-0.02, -0.42, 0.90], v: [0.20, -0.20, 0.90] };  // 트로피 부근 왼팔: 살짝 굽힌 토스팔 (흉추 프레임 [F,R,U])
const L_BEND_AMT = 0.80;
const L_TUCK = { u: [0.16, 0.10, -0.98], v: [0.38, 0.82, 0.30] };     // 드랍~컨택트 가슴 앞 감김 (흉추 프레임)
function smoother01(a, b, x) { if (a === b) return x >= b ? 1 : 0; const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * t * (t * (t * 6 - 15) + 10); }
function gaussBell(f, c, w) { const d = (f - c) / w; return Math.exp(-0.5 * d * d); }
function softCap(x, lo, hi, k) { if (x > hi) { const e = x - hi; return hi + (e * k) / (1 + e * 0.6); } if (x < lo) { const e = lo - x; return lo - (e * k) / (1 + e * 0.6); } return x; }
// v3.3 코사인 벨: 중심 c 에서 1, c−hl / c+hr 에서 0 (C1 연속, 양 끝 미분 0)
function dropBellV33(f) { const d = f - DROP_V33.c; if (d < -DROP_V33.hl || d >= DROP_V33.hr) return 0; return 0.5 * (1 + Math.cos(Math.PI * d / (d < 0 ? DROP_V33.hl : DROP_V33.hr))); }
function qAxisAngleV33(q) {
  let w = q.w, x = q.x, y = q.y, z = q.z;
  if (w < 0) { w = -w; x = -x; y = -y; z = -z; }
  w = Math.max(-1, Math.min(1, w));
  const ang = 2 * Math.acos(w), s = Math.sqrt(Math.max(0, 1 - w * w));
  const axis = s > 1e-9 ? new THREE.Vector3(x / s, y / s, z / s) : new THREE.Vector3(1, 0, 0);
  return { axis, ang };
}
function buildDropBlendV33(motion) {
  const fr = motion.frames[DROP_V33.c], n = fr.nominal;
  const um = v3n(n.armR[0]).normalize(), vm = v3n(n.armR[1]).normalize();
  const ut = v3n(DROP_V33.u).normalize(), vt = v3n(DROP_V33.v).normalize();
  // 1) 상완 회전 um→ut + 전완 정렬 ψ(ut 축)
  const ax1 = new THREE.Vector3().crossVectors(um, ut), s1 = ax1.length(), c1 = um.dot(ut);
  const q1 = s1 > 1e-9 ? new THREE.Quaternion().setFromAxisAngle(ax1.normalize(), Math.atan2(s1, c1)) : new THREE.Quaternion();
  const v1 = vm.clone().applyQuaternion(q1);
  const a1 = v1.clone().addScaledVector(ut, -v1.dot(ut)).normalize();
  const a2 = vt.clone().addScaledVector(ut, -vt.dot(ut)).normalize();
  const psi = Math.atan2(new THREE.Vector3().crossVectors(a1, a2).dot(ut), a1.dot(a2));
  const q2 = new THREE.Quaternion().setFromAxisAngle(ut, psi);
  const qA = q2.clone().multiply(q1);
  // 2) 목표 손 프레임: v3.1 중립 손(m=v) 에서 샤프트 S 방향, 샤프트 축 롤 rho = 손목 익스텐션
  const S = v3n(DROP_V33.s).normalize();
  const perp = S.clone().addScaledVector(vt, -S.dot(vt)).normalize();
  const mD = vt.clone(), zD = perp.clone(), pD = new THREE.Vector3().crossVectors(zD, mD).normalize();
  const SD = mD.clone().multiplyScalar(COS41).addScaledVector(zD, SIN41).normalize();
  let ND = mD.clone().multiplyScalar(GRIP_N_HAND.m).addScaledVector(pD, GRIP_N_HAND.p).addScaledVector(zD, GRIP_N_HAND.z);
  ND.addScaledVector(SD, -ND.dot(SD)).normalize();
  const hT = handFrameFromSN(SD, ND);
  const qR = new THREE.Quaternion().setFromAxisAngle(SD, DROP_V33.rho * D2R);
  const mT = hT.m.clone().applyQuaternion(qR).normalize(), pT = hT.p.clone().applyQuaternion(qR).normalize();
  // 3) 손 회전: 측정 손 프레임(f127) → 목표 손 프레임
  const hm = v3n(fr.hand.m).normalize(), hp0 = v3n(fr.hand.p);
  const hp = hp0.clone().addScaledVector(hm, -hp0.dot(hm)).normalize();
  const zm = new THREE.Vector3().crossVectors(hm, hp), zt = new THREE.Vector3().crossVectors(mT, pT);
  const Bm = new THREE.Matrix4().makeBasis(hm, hp, zm), Bt = new THREE.Matrix4().makeBasis(mT, pT, zt);
  const qH = new THREE.Quaternion().setFromRotationMatrix(Bt.multiply(Bm.transpose()));
  const A = qAxisAngleV33(qA), H = qAxisAngleV33(qH);
  return { axisA: A.axis, angA: A.ang, axisH: H.axis, angH: H.ang, degA: A.ang / D2R, degH: H.ang / D2R };
}
// ── v3.6 READY(f0) → TOSS(f41) → TAKEBACK → TROPHY(f96) → 드랍(f114): 오른팔·라켓 전 구간 궤적 ──────────
//   v3.5 는 f0~114 를 키 자세(상완 방향 u, 전완 방향 v, 손 프레임 쿼터니언 q)의 비균일 Catmull-Rom(에르미트)
//   궤적으로 이었으나 ① READY(f0)에서 랙켓 헤드가 얼굴 앞 +44° 위로 들려 있었고 ② 면 법선이 S 에 수직인 '엣지 노멀'
//   (N·X=0, +Z 고정)로만 계산돼 구간마다 스트링 면이 정면(화면)을 향하거나 위아래로 요동쳤다.
//   v3.6 은 키마다 **면 법선 N(elev,az) 목표**를 직접 지정해 S 에 수직 정사영 → handFrameFromSN(S,N) 로 손 프레임 쿼터니언을 만든다:
//   READY(랙켓 헤드 아래·무릎 높이, 면은 왼쪽 -Z·약간 아래) → TOSS(면이 법면 아래-왼쪽) → TAKEBACK(손목 아래 확인 'waiter check'
//   → 오른쪽으로 말아 올림) → TROPHY(샤프트 78°·귀 옆 0.48 m, 면은 오른쪽+하늘쪽 +Z/+Y·N·X≈-0.13) → f114 드랍 벨 시작.
//   적용: 실제 자세 = slerp(실측, 목표, w(f)). w(f)=1 (f<=A=114) → f>=114 는 v3.3 실측 + 드랍 벨·컨택트·피니시와 비트 동일.
const EARLY_V36 = {
  A: 114, D: 114,  // w=1 (f<=A) → 코사인으로 0 (f=D=드랍 벨 시작)
  keys: [
    { f: 0, u: [-0.28244, -0.52124, 0.80532], v: [0.11773, -0.83273, -0.54102], q: [0.71719, -0.05455, 0.38378, -0.57911] },
    { f: 10, u: [-0.16668, -0.55382, 0.81578], v: [0.12547, -0.85127, -0.50950], q: [0.71521, -0.07566, 0.37542, -0.58465] },
    { f: 18, u: [-0.06595, -0.58106, 0.81118], v: [0.10421, -0.88495, -0.45387], q: [0.69447, -0.13722, 0.38049, -0.59506] },
    { f: 24, u: [-0.01027, -0.59569, 0.80315], v: [0.07364, -0.92151, -0.38131], q: [0.64895, -0.22169, 0.38541, -0.61740] },
    { f: 29, u: [0.15699, -0.58004, 0.79932], v: [-0.04139, -0.96380, -0.26338], q: [0.57978, -0.30759, 0.40180, -0.63859] },
    { f: 33, u: [0.22417, -0.59158, 0.77446], v: [-0.08907, -0.98322, -0.15922], q: [0.53421, -0.36718, 0.42235, -0.63357] },
    { f: 37, u: [0.23734, -0.60482, 0.76017], v: [-0.10664, -0.99347, -0.04068], q: [0.57625, -0.33833, 0.41410, -0.61805] },
    { f: 41, u: [0.18445, -0.66838, 0.72059], v: [-0.03022, -0.98527, 0.16833], q: [0.63754, -0.26831, 0.38848, -0.60880] },
    { f: 46, u: [0.17610, -0.54433, 0.82018], v: [0.01298, -0.99861, 0.05112], q: [0.63129, -0.24575, 0.36984, -0.63585] },
    { f: 52, u: [0.20522, -0.49099, 0.84665], v: [-0.08410, -0.99568, -0.03926], q: [0.63759, -0.23623, 0.28827, -0.67422] },
    { f: 58, u: [0.46696, -0.59885, 0.65064], v: [-0.52217, -0.85276, -0.01233], q: [0.67744, -0.18969, 0.09745, -0.70398] },
    { f: 61, u: [0.50512, -0.71976, 0.47624], v: [-0.71895, -0.68990, 0.08449], q: [0.57220, -0.25218, 0.03268, -0.77970] },
    { f: 64, u: [0.40162, -0.90766, 0.12184], v: [-0.82524, -0.47814, 0.30060], q: [0.46192, -0.25074, -0.06530, -0.84823] },
    { f: 70, u: [-0.71346, -0.54220, -0.44384], v: [-0.25811, -0.45467, 0.85244], q: [0.43915, -0.21223, -0.34873, -0.80031] },
    { f: 76, u: [-0.78305, -0.46323, -0.41503], v: [-0.47583, -0.02112, 0.87928], q: [0.31219, -0.25768, -0.54790, -0.73208] },
    { f: 82, u: [-0.87471, -0.27768, -0.39722], v: [-0.46846, 0.27434, 0.83981], q: [0.17702, -0.28262, -0.72710, -0.60010] },
    { f: 88, u: [-0.92196, -0.23140, -0.31055], v: [-0.35245, 0.77429, 0.52560], q: [0.03655, -0.37390, -0.81242, -0.44591] },
    { f: 92, u: [-0.95136, -0.07037, -0.29993], v: [-0.17533, 0.86536, 0.46948], q: [-0.01285, -0.47311, -0.79661, -0.37606] },
    { f: 96, u: [-0.98484, 0.13917, -0.10351], v: [0.11346, 0.89879, 0.42343], q: [-0.00700, -0.55946, -0.75116, -0.35031] },
    { f: 104, u: [-0.94005, -0.16748, -0.29708], v: [-0.16807, 0.88675, 0.43062], q: [0.09233, -0.48232, -0.84203, -0.22321] },
    { f: 109, u: [-0.73054, -0.49421, -0.47124], v: [-0.45825, 0.79390, 0.39966], q: [0.18794, -0.38577, -0.89904, -0.08714] },
    { f: 114, u: [-0.46499, -0.69359, -0.55019], v: [-0.67480, 0.65360, 0.34270], q: [0.27109, -0.28065, -0.91967, 0.04423] },
  ],
};
const _V36 = (() => {
  const K = EARLY_V36.keys, ts = K.map(k => k.f), us = [], vs = [], qs = [];
  let prev = null;
  for (const k of K) {
    us.push(k.u); vs.push(k.v);
    let q = k.q.slice();
    if (prev && prev[0] * q[0] + prev[1] * q[1] + prev[2] * q[2] + prev[3] * q[3] < 0) q = q.map(x => -x); // 쿼터니언 반구 정렬
    qs.push(q); prev = q;
  }
  return { ts, us, vs, qs };
})();
function v36Weight(f) {
  if (f <= EARLY_V36.A) return 1;
  if (f >= EARLY_V36.D) return 0;
  return 0.5 * (1 + Math.cos(Math.PI * (f - EARLY_V36.A) / (EARLY_V36.D - EARLY_V36.A)));
}
function crEvalV36(ts, vals, t) {
  const k = ts.length;
  if (t <= ts[0]) return vals[0].slice();
  if (t >= ts[k - 1]) return vals[k - 1].slice();
  let i = 0;
  while (i < k - 2 && t > ts[i + 1]) i++;
  const t0 = ts[i], t1 = ts[i + 1], p0 = vals[i], p1 = vals[i + 1];
  const pm = i > 0 ? vals[i - 1] : null, p2 = i + 2 < k ? vals[i + 2] : null;
  const h = t1 - t0, tt = (t - t0) / h, n = p0.length, out = new Array(n);
  const h00 = 2 * tt * tt * tt - 3 * tt * tt + 1, h10 = tt * tt * tt - 2 * tt * tt + tt;
  const h01 = -2 * tt * tt * tt + 3 * tt * tt, h11 = tt * tt * tt - tt * tt;
  for (let j = 0; j < n; j++) {
    const m0 = pm ? (p1[j] - pm[j]) / (t1 - ts[i - 1]) : (p1[j] - p0[j]) / h;
    const m1 = p2 ? (p2[j] - p0[j]) / (ts[i + 2] - t0) : (p1[j] - p0[j]) / h;
    out[j] = h00 * p0[j] + h10 * h * m0 + h01 * p1[j] + h11 * h * m1;
  }
  return out;
}
const _v35q = new THREE.Quaternion();
function v36Sample(f) {
  const ts = _V36.ts;
  const u = crEvalV36(ts, _V36.us, f), v = crEvalV36(ts, _V36.vs, f), q = crEvalV36(ts, _V36.qs, f);
  const ql = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  return { u: new THREE.Vector3(u[0], u[1], u[2]).normalize(), v: new THREE.Vector3(v[0], v[1], v[2]).normalize(),
    q: new THREE.Quaternion(q[1] / ql, q[2] / ql, q[3] / ql, q[0] / ql).normalize() };  // THREE.Quaternion(x,y,z,w) 순서
}
function armWeightR(f) { return 0; }   // v3.3: 수동 키 오버라이드 없음
function armWeightL(f) { return smoother01(108, 128, f) * (1 - smoother01(150, 170, f)); }       // 가슴 앞 감김
function leftBendWeight(f) { return smoother01(66, 86, f) * (1 - smoother01(104, 120, f)); }     // 트로피 부근 살짝 굽힘

// ── 발바닥(솔) 샘플 수집: foot/ball 본이 지배하는 메시 정점 중 바닥에 가까운 것 (발끝/뒤꿈치 분류) ──
function collectSoleSamples(rig, groundY) {
  let sm = null;
  rig.group.traverse(o => { if (o.isSkinnedMesh) sm = o; });
  if (!sm || !sm.geometry || !sm.geometry.attributes.skinIndex) return null;
  const g = sm.geometry, pos = g.attributes.position, J = g.attributes.skinIndex, W = g.attributes.skinWeight;
  const bones = sm.skeleton.bones;
  const s = rig.scale, off = rig.rootOffsetComp;
  const want = { foot_l: "L", ball_l: "L", foot_r: "R", ball_r: "R" };
  const ankleRestZ = { L: rig.rest.foot_l.worldP.z * s + off.z, R: rig.rest.foot_r.worldP.z * s + off.z };
  const cand = { L: [], R: [] };
  for (let i = 0; i < pos.count; i++) {
    let bi = 0, bw = 0;
    for (let k = 0; k < 4; k++) { const w = W.getComponent(i, k); if (w > bw) { bw = w; bi = J.getComponent(i, k); } }
    const side = want[bones[bi] ? bones[bi].name : ""];
    if (!side) continue;
    const ry = pos.getY(i) * s + off.y;
    if (ry > groundY + 0.09) continue;
    const rz = pos.getZ(i) * s + off.z;
    cand[side].push([ry, i, rz > ankleRestZ[side] ? 1 : 0]);
  }
  const out = { sm, L: [], R: [], toe: { L: [], R: [] }, heel: { L: [], R: [] } };
  for (const side of ["L", "R"]) {
    cand[side].sort((a, b) => a[0] - b[0]);
    const pick = cand[side].slice(0, 140);
    out[side] = pick.map(a => a[1]);
    out.toe[side] = pick.filter(a => a[2] === 1).map(a => a[1]);
    out.heel[side] = pick.filter(a => a[2] === 0).map(a => a[1]);
  }
  return out;
}
const _sv = new THREE.Vector3();
function soleYOf(sole, side, list) {
  const sm = sole.sm; let minY = 1e9, minI = -1;
  for (const i of list) {
    sm.applyBoneTransform(i, _sv.fromBufferAttribute(sm.geometry.attributes.position, i));
    _sv.applyMatrix4(sm.matrixWorld);
    if (_sv.y < minY) { minY = _sv.y; minI = i; }
  }
  return minY;
}
function soleStats(sole, side) {
  const all = soleYOf(sole, side, sole[side]);
  return { min: +all.toFixed(4), toe: +soleYOf(sole, side, sole.toe[side]).toFixed(4), heel: +soleYOf(sole, side, sole.heel[side]).toFixed(4) };
}
// 루트 수직 리프트 곡선: 프레임별 결손(솔 최저점이 지면 아래)을 덮는 매끄러운 상승 오프셋
function computeLiftCurve(deficits) {
  const N = deficits.length - 1, W = 5;
  const env = new Array(N + 1).fill(0);
  for (let f = 0; f <= N; f++) { let m = 0; for (let g = Math.max(0, f - W); g <= Math.min(N, f + W); g++) m = Math.max(m, deficits[g]); env[f] = m; }
  const lift = new Array(N + 1).fill(0);
  const sig = 4, K = 12;
  for (let f = 0; f <= N; f++) {
    let sw = 0, sv = 0;
    for (let g = Math.max(0, f - K); g <= Math.min(N, f + K); g++) { const w = Math.exp(-0.5 * ((g - f) / sig) ** 2); sw += w; sv += w * env[g]; }
    lift[f] = Math.max(deficits[f], sv / sw) + 0.0015;
  }
  for (let f = 0; f <= N; f++) if (deficits[f] <= 0 && env[f] <= 0) lift[f] = Math.max(0, lift[f] - 0.0015);
  return lift;
}

// ── v3.1: 실측 모캡 프레임을 리그에 한 번 구워 실제 뼈 위치·라켓·공을 확정 ──────
function bakeActual(motion) {
  const map = { 11: "upperarm_l", 12: "upperarm_r", 13: "lowerarm_l", 14: "lowerarm_r", 15: "hand_l", 16: "hand_r",
    23: "thigh_l", 24: "thigh_r", 25: "calf_l", 26: "calf_r", 27: "foot_l", 28: "foot_r", 31: "ball_l", 32: "ball_r",
    19: "index_03_l", 17: "pinky_03_l", 21: "thumb_03_l", 20: "index_03_r", 18: "pinky_03_r", 22: "thumb_03_r" };
  const clavLen = rig.rest.upperarm_l.worldP.distanceTo(rig.rest.clavicle_l.worldP) * rig.scale;
  // GLB 해부학적 소켓 방향(흉추 프레임, 왼쪽 기준 [out, up, fwd]) — rest: upperarm−clavicle
  const restDelta = rig.rest.upperarm_l.worldP.clone().sub(rig.rest.clavicle_l.worldP).multiplyScalar(rig.scale);
  const restElev = Math.asin(Math.max(-1, Math.min(1, restDelta.clone().normalize().y)));
  let sole = collectSoleSamples(rig, groundY);
  const footFixLog = [];
  const handBasisR = (mIn, pIn) => {
    const m = mIn.clone().normalize();
    const p = pIn.clone(); p.addScaledVector(m, -p.dot(m));
    if (p.lengthSq() < 1e-8) p.copy(new THREE.Vector3(0, 1, 0)); p.normalize();
    const z = new THREE.Vector3().crossVectors(m, p).normalize();
    return { m, p, z, q: basisQuat(m, p, z) };
  };
  // v3.7: 드랍 벨 미사용 (오른팔 궤적은 V37_ARM 테이블로 직접 구동)
  for (const fr of motion.frames) {
    const n = fr.nominal, f = fr.idx;
    // pass 1: 척추 자세 적용 → 쇄골 베이스 위치 읽기
    applyPose(rig, n.pts, n.frame);
    const clavL = rig.bones.clavicle_l.getWorldPosition(new THREE.Vector3());
    const clavR = rig.bones.clavicle_r.getWorldPosition(new THREE.Vector3());
    const chest = orthoChest(n.frame);
    // ── v3.2 어깨 소켓: 실측 견갑 방향 그대로(거울 대칭 가정 없음 → shoulder-over-shoulder 기울기 보존)
    //    해부학 한계(restElev 기준 상한/하한)만 C1 소프트 캡 — 트로피 기울기 28~34° 자연 허용 ──
    const sockDir = (shoDirWorld, sign) => {
      const d = shoDirWorld.clone().normalize();
      const elev = Math.asin(Math.max(-1, Math.min(1, d.dot(chest.U))));
      const rel = elev - restElev;
      const eC = restElev + softCap(rel, -SOCK.down * D2R, SOCK.up * D2R, SOCK.k);
      const axis = new THREE.Vector3().crossVectors(d, chest.U);
      if (axis.lengthSq() > 1e-8 && Math.abs(eC - elev) > 1e-6) {
        axis.normalize();
        d.applyQuaternion(new THREE.Quaternion().setFromAxisAngle(axis, eC - elev));
      }
      const restOut = new THREE.Vector3().addScaledVector(chest.R, -sign * 0.983).addScaledVector(chest.U, -0.181).addScaledVector(chest.F, -0.034).normalize();
      return d.lerp(restOut, SOCK.blend).normalize();
    };
    const shoDirLw = v3n(n.shoDirL), shoDirRw = v3n(n.shoDirR);
    const sockL = sockDir(shoDirLw, +1), sockR = sockDir(shoDirRw, -1);
    const shoL = clavL.clone().addScaledVector(sockL, clavLen);
    const shoR = clavR.clone().addScaledVector(sockR, clavLen);
    if (f === 96 || f === 141) { window.__sockDbg = window.__sockDbg || {}; window.__sockDbg[f] = { clavL: arr(clavL), clavR: arr(clavR), sockL: arr(sockL), sockR: arr(sockR), shoL: arr(shoL), shoR: arr(shoR), dirL: n.shoDirL, dirR: n.shoDirR, chestUp: n.frame.chestUp, shoRight: n.frame.shoRight }; }
    // ── v3.7 오른팔 + 라켓: f0~142 전 구간을 미리 계산한 해부학적 궤적(프레임별 u·v·손 프레임 q)으로 직접 구동 ──
    //    기존 v3.6 Catmull-Rom 키 보간(오버슈트·팔꿈치 되꺾임·f114 단절)과 v3.3 드랍 벨(위상 되돌림)을 완전히 대체.
    //    f126(드랍 바닥)으로 부드럽게 감속 → f126~142 구간은 실측 컨택트 궤적을 매끄러운 가속도 곡선으로 재배치(피크 f141 31.9 m/s).
    //    f143~220(피니시)은 v3.3 실측 모션 그대로.
    const uR = v3n(n.armR[0]).normalize(), vR = v3n(n.armR[1]).normalize();
    let hf = handBasisR(v3n(fr.hand.m), v3n(fr.hand.p));            // m, p, z, q — 손 프레임
    if (f <= V40_LAST) {
      const T = V40_ARM[f];
      uR.set(T.u[0], T.u[1], T.u[2]).normalize();
      vR.set(T.v[0], T.v[1], T.v[2]).normalize();
      _v35q.set(T.q[1], T.q[2], T.q[3], T.q[0]).normalize();
      hf.m.set(1, 0, 0).applyQuaternion(_v35q);
      hf.p.set(0, 1, 0).applyQuaternion(_v35q);
      hf.z.crossVectors(hf.m, hf.p).normalize();
      hf.q.copy(_v35q);
    }
    const elR = shoR.clone().addScaledVector(uR, DIM.upperArm);
    const wrR = elR.clone().addScaledVector(vR, DIM.foreArm);
    let nFace = fr.face.clone();
    // v3.2 손목 편차 소프트 리밋: 전완 되돌이 방향(wr→elbow)이 손 프레임에서 손바닥 법선(p) 축 둘레로
    // 과도하게 꺽인 구간(READY·피니시)에서 손+라켓을 부드럽게 되돌린다 → 버트캡이 전완을 뚫지 않음.
    // (v3.3: 드랍 벨 안에서는 목표 손 프레임 자체가 한계 안(척측 −4°·익스텐션 −19°)이라 클램프가 거의 작동하지 않고,
    //  READY·FINISH 클램프는 v3.2 와 완전히 동일하다.)
    {
      const fd = elR.clone().sub(wrR).normalize();
      for (let it = 0; it < 3; it++) {
        const cm = fd.dot(hf.m), cp = fd.dot(hf.p), cz = fd.dot(hf.z);
        const dev = Math.atan2(cz, Math.hypot(cm, cp));
        const devC = softCap(dev, -WRIST.devRad * D2R, WRIST.devUln * D2R, WRIST.k);
        const phi = dev - devC;            // 되돌릴 각(rad)
        if (Math.abs(phi) < 1e-4) break;
        const q = new THREE.Quaternion().setFromAxisAngle(hf.p, phi);
        hf.m.applyQuaternion(q); hf.z.applyQuaternion(q); nFace.applyQuaternion(q);
        hf.m.normalize(); hf.z.normalize();
        hf.z.crossVectors(hf.m, hf.p).normalize();
      }
    }
    const sBlend = hf.m.clone().multiplyScalar(COS41).addScaledVector(hf.z, SIN41).normalize();
    const nBlend = nFace.clone(); nBlend.addScaledVector(sBlend, -nBlend.dot(sBlend)); nBlend.normalize();
    // ── v3.2 왼팔(토스팔): 실측 곡선 + C2 매끄러운 보정 (트로피 부근 살짝 굽힘 → 가슴 앞 감김) ──
    const uLm = v3n(n.armL[0]).normalize(), vLm = v3n(n.armL[1]).normalize();
    const hLm = v3n(n.armL[2]).normalize();
    let uL = uLm.clone(), vL = vLm.clone(), hL = hLm.clone();
    const wBend = leftBendWeight(f) * L_BEND_AMT;
    if (wBend > 1e-4) {
      // 위팔은 실측 방향 유지(약간만 보정), 전완을 몸 안쪽(머리 위)으로 부드럽게 굽혀 막대 느낌 제거
      const uB = fromChest(L_BEND.u, chest).normalize(), vB = fromChest(L_BEND.v, chest).normalize();
      uL.lerp(uB, wBend).normalize();
      vL.lerp(vB, wBend).normalize();
      hL.lerp(vB, wBend * 0.8).normalize();
    }
    const wL = armWeightL(f);
    if (wL > 1e-4) {
      const uT = fromChest(L_TUCK.u, chest).normalize(), vT = fromChest(L_TUCK.v, chest).normalize();
      uL.lerp(uT, wL).normalize();
      vL.lerp(vT, wL).normalize();
      hL.lerp(vT, wL).normalize();
    }
    const elL = shoL.clone().addScaledVector(uL, DIM.upperArm);
    const wrL = elL.clone().addScaledVector(vL, DIM.foreArm);
    const tipL = wrL.clone().addScaledVector(hL, DIM.handLen);
    // 손가락 근사(오버레이용)
    const up0 = shoL.clone().add(shoR).multiplyScalar(0.5).sub(V3(n.pts[23])).normalize();
    const hp = (wr, dir, sideSign) => {
      let lat = new THREE.Vector3().crossVectors(dir, up0);
      if (lat.lengthSq() < 1e-6) lat.set(sideSign, 0, 0);
      lat.normalize();
      return { pinky: wr.clone().addScaledVector(dir, DIM.handLen * 0.80).addScaledVector(lat, -0.10 * sideSign),
               index: wr.clone().addScaledVector(dir, DIM.handLen), thumb: wr.clone().addScaledVector(dir, 0.16).addScaledVector(lat, 0.16 * sideSign) };
    };
    const hrR = hp(wrR, vR, +1), hlL = hp(wrL, hL, -1);
    const put = (i, v) => { n.pts[i] = { x: v.x, y: v.y, z: v.z }; };
    put(11, shoL); put(12, shoR); put(13, elL); put(14, elR); put(15, wrL); put(16, wrR);
    put(17, hlL.pinky); put(18, hrR.pinky); put(19, hlL.index); put(20, hrR.index); put(21, hlL.thumb); put(22, hrR.thumb);
    // pass 2: 실제 리그 적용
    applyPose(rig, n.pts, n.frame);
    // 오른손 방향(블렌드된 손 프레임) + 손가락 감기(핸들 둘레 랩)
    const qm = hf.m, qp = hf.p, qz = hf.z;
    const S = qm.clone().multiplyScalar(COS41).addScaledVector(qz, SIN41).normalize();
    const Nf = qm.clone().multiplyScalar(GRIP_N_HAND.m).addScaledVector(qp, GRIP_N_HAND.p).addScaledVector(qz, GRIP_N_HAND.z);
    Nf.addScaledVector(S, -Nf.dot(S)).normalize();
    applyRightHand(rig, { m: [qm.x, qm.y, qm.z], p: [qp.x, qp.y, qp.z] }, null);
    const wrist = rig.bones.hand_r.getWorldPosition(new THREE.Vector3());
    const aG = new THREE.Vector3().crossVectors(qp, qm).normalize();
    const G = wrist.clone().addScaledVector(qm, GRIP.alongPalm).addScaledVector(aG, GRIP.across).addScaledVector(qp, GRIP.outPalm);
    const butt = G.clone().addScaledVector(S, -GRIP.fromButt);
    const head = butt.clone().addScaledVector(S, DIM.racketHeadY * DIM.racketScale);
    applyGripWrap(rig, S, butt, G, { racketScale: DIM.racketScale });
    const wp = n2 => rig.bones[n2] ? rig.bones[n2].getWorldPosition(new THREE.Vector3()) : null;
    const pts = fr.nominal.pts.map(p => ({ x: p.x, y: p.y, z: p.z }));
    for (const k2 in map) { const v = wp(map[k2]); if (v) pts[k2] = { x: v.x, y: v.y, z: v.z }; }
    for (const [iA, iT, iH] of [[27, 31, 29], [28, 32, 30]]) {
      const A = v3(pts[iA]), T = v3(pts[iT]);
      const d = T.clone().sub(A).normalize();
      const h = A.clone().addScaledVector(d, -0.10); h.y += 0.06;
      pts[iH] = { x: h.x, y: h.y, z: h.z };
    }
    fr.pts = pts;
    for (const [iA, iT, key] of [[27, 31, "tipL"], [28, 32, "tipR"]]) {
      const A = v3(pts[iA]), T = v3(pts[iT]);
      const d = T.clone().sub(A).normalize();
      const tip = T.clone().addScaledVector(d, 0.1545);
      fr[key] = [tip.x, tip.y, tip.z];
      fr[key + "Dir"] = [d.x, d.y, d.z];
    }
    // 솔 최저점(실제 메시: 발끝·뒤꿈치 분리)
    fr.soleStats = { L: soleStats(sole, "L"), R: soleStats(sole, "R") };
    fr.soleMin = { L: fr.soleStats.L.min, R: fr.soleStats.R.min };
    fr.deficit = Math.max(0, groundY - Math.min(fr.soleStats.L.min, fr.soleStats.R.min,
      fr.soleStats.L.toe, fr.soleStats.R.toe, fr.soleStats.L.heel, fr.soleStats.R.heel));
    // left hand dir
    const wl = v3(pts[15]), il = v3(pts[19]);
    const dl = il.clone().sub(wl); if (dl.lengthSq() < 1e-9) dl.set(0, 1, 0); dl.normalize();
    fr.handDirL = dl;
    fr.ballHeld = [il.x + dl.x * 0.07, il.y + dl.y * 0.07 + 0.02, il.z + dl.z * 0.07];
    // 손 프레임·라켓 6DoF 저장(샘플링용)
    fr.hand = { m: [qm.x, qm.y, qm.z], p: [qp.x, qp.y, qp.z] };
    fr.shaft = S.clone();
    fr.face = Nf.clone();
    fr.racket = { grip: arr(G), butt: arr(butt), head: arr(head), shaft: arr(S), normal: arr(Nf), scale: DIM.racketScale };
    fr.wristR = arr(wrist);
    fr.socket = { shoL: arr(shoL), shoR: arr(shoR) };
  }
  // ── 전 프레임 발끝·뒤꿈치 최저점 >= groundY 보장: 루트 수직 리프트 적용 ──
  const lift = computeLiftCurve(motion.frames.map(fr => fr.deficit));
  for (const fr of motion.frames) {
    const dy = lift[fr.idx];
    fr.liftY = dy;
    if (dy > 0) {
      const up = (p) => { p.y += dy; };
      for (const p of fr.pts) up(p);
      fr.tipL[1] += dy; fr.tipR[1] += dy;
      fr.racket.grip[1] += dy; fr.racket.butt[1] += dy; fr.racket.head[1] += dy;
      fr.wristR[1] += dy; fr.ballHeld[1] += dy;
      fr.socket.shoL[1] += dy; fr.socket.shoR[1] += dy;
      for (const k of ["L", "R"]) { fr.soleStats[k].min += dy; fr.soleStats[k].toe += dy; fr.soleStats[k].heel += dy; fr.soleMin[k] += dy; }
    }
    fr.soleStats.L.min -= groundY; fr.soleStats.R.min -= groundY;
    fr.soleStats.L.toe -= groundY; fr.soleStats.R.toe -= groundY;
    fr.soleStats.L.heel -= groundY; fr.soleStats.R.heel -= groundY;
    fr.soleMin.L -= groundY; fr.soleMin.R -= groundY;
  }
  motion.liftCurve = lift;
  // ── v3.3 컨택트 프레임 정렬: 속도 피크 pk(141) 는 그대로, CONTACT 단계는 그 이후 '샤프트가 수직을 지나
  //    앞(+X)으로 기울기 시작한 첫 프레임'(=142) → 히어로 컨택트 프레임이 거의 수직·약간 앞(+13°).
  const pc33 = pickContactV33(motion.frames, motion.fps);
  motion.meta.peakFrame = pc33.pk; motion.meta.contactFrame = pc33.ct;
  // 공: TOSS 릴리스 → 포물선(중력 g) → CONTACT 라켓 헤드 + 면 법선 → +X 직선 발사
  const iToss = motion.meta.stages.toss, iContact = pc33.ct;
  const a = motion.frames[iToss], c = motion.frames[iContact];
  const release = new THREE.Vector3(a.ballHeld[0], a.ballHeld[1], a.ballHeld[2]);
  const contact = new THREE.Vector3(c.racket.head[0], c.racket.head[1], c.racket.head[2])
    .addScaledVector(new THREE.Vector3(c.racket.normal[0], c.racket.normal[1], c.racket.normal[2]), 0.10);
  const T = (iContact - iToss) / motion.fps;
  const g = 9.81 / RIG_UNIT_M;
  const vy = (contact.y - release.y) / T + 0.5 * g * T;
  const apexDt = vy / g, apexY = release.y + vy * vy / (2 * g);
  const tRel = iToss / motion.fps, tContact = iContact / motion.fps;
  function heldPos(t) {
    const x = Math.max(0, Math.min(motion.N, t * motion.fps));
    const i = Math.min(motion.N - 1, Math.floor(x)), u = x - i;
    const A = motion.frames[i].ballHeld, B = motion.frames[i + 1].ballHeld;
    return [A[0] + (B[0] - A[0]) * u, A[1] + (B[1] - A[1]) * u, A[2] + (B[2] - A[2]) * u];
  }
  motion.ballAt = function (t) {
    if (t <= tRel) return { pos: heldPos(t), visible: true };
    if (t <= tContact) {
      const tau = t - tRel, s = tau / T;
      return { pos: [release.x + (contact.x - release.x) * s, release.y + vy * tau - 0.5 * g * tau * tau, release.z + (contact.z - release.z) * s], visible: true };
    }
    const k = t - tContact;
    return { pos: [contact.x + 9.0 * k, contact.y - 2.0 * k - 0.5 * g * k * k, contact.z], visible: k <= 0.22 };
  };
  motion.tossLine = [];
  for (let i = 0; i <= 48; i++) {
    const tau = (i / 48) * T;
    motion.tossLine.push({ x: release.x + (contact.x - release.x) * (i / 48), y: release.y + vy * tau - 0.5 * g * tau * tau, z: release.z + (contact.z - release.z) * (i / 48) });
  }
  motion.launchLine = [];
  for (let i = 0; i <= 14; i++) {
    const s = i / 14;
    motion.launchLine.push({ x: contact.x + 1.55 * s, y: contact.y - 0.09 * s, z: contact.z });
  }
  motion.meta.ball = { release: arr(release), contact: arr(contact), vy, g, apexY, apexDt, T,
    releaseHeightM: (release.y - groundY) * RIG_UNIT_M, apexHeightM: (apexY - groundY) * RIG_UNIT_M, contactHeightM: (contact.y - groundY) * RIG_UNIT_M };
}

// ── v4.0/v4.1: 헤드 속도 피크(pk)·컨택트(ct) — 단계 그리드는 100Hz 모캡 격자(1000Hz의 10프레임) 유지, 속도는 100Hz 등가 중심차분 ──────
function pickContactV33(F, fps, headPre, shaftOf) {
  const len = headPre ? headPre.length : F.length;
  const grid = Math.max(1, Math.round(fps / 100));          // v4.0: 1000Hz → 10 (stage grid stays the 100Hz mocap cadence)
  const head = headPre || F.map(fr => new THREE.Vector3(fr.racket.head[0], fr.racket.head[1], fr.racket.head[2]));
  const sp = head.map((h, i) => {
    const a = head[Math.max(0, i - 1)], b = head[Math.min(len - 1, i + 1)];
    return b.clone().sub(a).length() / (((Math.min(len - 1, i + 1) - Math.max(0, i - 1)) / fps)) * RIG_UNIT_M;
  });
  // stage-grid (100Hz-equivalent) central-difference speeds — identical definition to v3.7
  const sp100 = new Array(len).fill(0);
  for (let i = grid; i <= len - 1 - grid; i += grid) {
    sp100[i] = head[i + grid].clone().sub(head[i - grid]).length() / ((2 * grid) / fps) * RIG_UNIT_M;
  }
  let pk = grid; for (let i = grid; i <= len - 1 - grid; i += grid) if (sp100[i] > sp100[pk]) pk = i;
  let ct = pk;
  const shaftAtI = shaftOf || ((i) => F[i].racket.shaft);
  for (let i = pk; i <= Math.min(len - 1, pk + 3 * grid); i += grid) {
    const s = shaftAtI(i);
    if (s[0] >= 0.10 && s[1] > 0.90) { ct = i; break; }
  }
  let pkI = 0; for (let i = 1; i < sp.length; i++) if (sp[i] > sp[pkI]) pkI = i;
  return { pk, ct, sp, sp100, grid, peakInst: { speed: sp[pkI], frame: pkI } };
}

// 실측 프레임(리그에 구운 실제 좌표)에서 단계별 수치를 다시 잰다.
// v4.1: 2,201 가상 1ms 프레임을 한 번만 훑으며(각 프레임 = C² 스플라인 라이브 평가 1회) 필요한 시계열을 모두 모은다.
function measure(motion, groundY) {
  const fps = motion.fps, S = motion.meta.stages, N = motion.N, nF = N + 1;
  const ang3 = (a, b, c) => {
    const u = a.clone().sub(b), v = c.clone().sub(b);
    return Math.acos(Math.max(-1, Math.min(1, u.dot(v) / (u.length() * v.length() + 1e-12)))) / D2R;
  };
  const P = (fr, i) => new THREE.Vector3(fr.pts[i].x, fr.pts[i].y, fr.pts[i].z);
  const kneeL = new Array(nF), kneeR = new Array(nF), elbowL = new Array(nF), elbowR = new Array(nF), shTilt = new Array(nF);
  const head = new Array(nF), tipLx = new Float64Array(nF), tipRx = new Float64Array(nF);
  for (let i = 0; i < nF; i++) {
    const fr = motion.sampleFrame(i);
    kneeL[i] = ang3(P(fr, 23), P(fr, 25), P(fr, 27));
    kneeR[i] = ang3(P(fr, 24), P(fr, 26), P(fr, 28));
    elbowL[i] = ang3(P(fr, 11), P(fr, 13), P(fr, 15));
    elbowR[i] = ang3(P(fr, 12), P(fr, 14), P(fr, 16));
    const sl = P(fr, 12).sub(P(fr, 11));
    shTilt[i] = Math.atan2(Math.abs(sl.y), Math.hypot(sl.x, sl.z)) / D2R;
    head[i] = new THREE.Vector3(fr.racket.head[0], fr.racket.head[1], fr.racket.head[2]);
    tipLx[i] = fr.tipL[0]; tipRx[i] = fr.tipR[0];
  }
  const pc = pickContactV33(null, fps, head, (i) => motion.sampleFrame(i).racket.shaft);
  const sp = pc.sp, pk = pc.pk, ct = pc.ct;
  let drop = S.trophy, dmin = 1e9;
  for (let i = S.trophy; i <= pk; i++) if (head[i].y < dmin) { dmin = head[i].y; drop = i; }
  const mTo = (y) => (y - groundY) * RIG_UNIT_M;
  const bm = motion.meta.ball;
  const cm = (x) => x * RIG_UNIT_M * 100;
  let stanceMax = -1e9, stanceFrame = 0;
  for (let i = 0; i <= S.trophy; i++) if (tipLx[i] > stanceMax) { stanceMax = tipLx[i]; stanceFrame = i; }
  let stanceMaxR = -1e9;
  for (let i = 0; i <= S.trophy; i++) if (tipRx[i] > stanceMaxR) stanceMaxR = tipRx[i];
  const _fc = {};
  const frAt = (i) => (_fc[i] || (_fc[i] = motion.sampleFrame(i)));
  const shaftAt = (i) => { const s = frAt(i).racket.shaft; const n = Math.hypot(s[0], s[1], s[2]) || 1; return { tiltFromVert: +(Math.acos(Math.max(-1, Math.min(1, s[1] / n))) / D2R).toFixed(1), fwdTilt: +(Math.atan2(s[0], s[1]) / D2R).toFixed(1), x: +(s[0] / n).toFixed(3), y: +(s[1] / n).toFixed(3), z: +(s[2] / n).toFixed(3) }; };
  const nAt = (i) => frAt(i).racket.normal.map(v => +v.toFixed(3));
  // v3.4 트로피 지표: 라켓 샤프트 상방각·팔꿈치 굴곡·라켓/손 ↔ 오른어깨·오른귀 거리
  const tr = S.trophy, shoRTr = P(frAt(tr), 12), earRTr = P(frAt(tr), 8), wrTr = P(frAt(tr), 16), elTr = P(frAt(tr), 14), headTr = head[tr];
  const shaftTr = shaftAt(tr);
  const trophyGeo = {
    shaftDegHoriz: +(90 - shaftTr.tiltFromVert).toFixed(1), fwdTilt: shaftTr.fwdTilt, shaft: shaftTr,
    elbowJoint: +elbowR[tr].toFixed(1), elbowFlexion: +(180 - elbowR[tr]).toFixed(1),
    elbowAboveShoR_m: +((elTr.y - shoRTr.y) * RIG_UNIT_M).toFixed(3),
    headToShoR_m: +(headTr.distanceTo(shoRTr) * RIG_UNIT_M).toFixed(3), headToEarR_m: +(headTr.distanceTo(earRTr) * RIG_UNIT_M).toFixed(3),
    wristToShoR_m: +(wrTr.distanceTo(shoRTr) * RIG_UNIT_M).toFixed(3), wristToEarR_m: +(wrTr.distanceTo(earRTr) * RIG_UNIT_M).toFixed(3),
    faceNormal: nAt(tr), headHeight_M: +mTo(headTr.y).toFixed(2), wristHeight_M: +mTo(wrTr.y).toFixed(2), elbowHeight_M: +mTo(elTr.y).toFixed(2),
  };
  return {
    frames: { toss: S.toss, trophy: S.trophy, drop, contact: ct, finish: S.finish, peak: pk },
    knee: { trophyL: +kneeL[S.trophy].toFixed(1), trophyR: +kneeR[S.trophy].toFixed(1), flexL: +(180 - kneeL[S.trophy]).toFixed(1), flexR: +(180 - kneeR[S.trophy]).toFixed(1),
            minL: +Math.min(...kneeL).toFixed(1), minR: +Math.min(...kneeR).toFixed(1) },
    elbow: { tossL: +elbowL[S.toss].toFixed(1), trophyL: +elbowL[S.trophy].toFixed(1), trophyR: +elbowR[S.trophy].toFixed(1), dropR: +elbowR[drop].toFixed(1), contactR: +elbowR[ct].toFixed(1), peakR: +elbowR[pk].toFixed(1) },
    shoulderTilt: { toss: +shTilt[S.toss].toFixed(1), trophy: +shTilt[S.trophy].toFixed(1), drop: +shTilt[drop].toFixed(1), contact: +shTilt[ct].toFixed(1), peak: +shTilt[pk].toFixed(1), finish: +shTilt[S.finish].toFixed(1) },
    head: { peakSpeed: +pc.sp100[pk].toFixed(2), peakFrame: pk, maxY: +head[pk].y.toFixed(3), maxY_M: +mTo(head[pk].y).toFixed(2),
            dropY: +head[drop].y.toFixed(3), dropY_M: +mTo(head[drop].y).toFixed(2), dropPos: head[drop].toArray().map(v => +v.toFixed(3)),
            contactY_M: +mTo(head[ct].y).toFixed(2), contactSpeed: +pc.sp100[ct].toFixed(2),
            peakInstSpeed: +pc.peakInst.speed.toFixed(2), peakInstFrame: pc.peakInst.frame },
    shaft: { peak: shaftAt(pk), contact: shaftAt(ct), drop: shaftAt(drop), trophy: shaftTr, contactNormal: nAt(ct), peakNormal: nAt(pk) },
    trophy: trophyGeo,
    ball: { releaseM: +bm.releaseHeightM.toFixed(2), apexM: +bm.apexHeightM.toFixed(2), contactM: +mTo(bm.contact[1]).toFixed(2), apexT: +(S.toss / fps + bm.apexDt).toFixed(3) },
    foot: { stanceClearCm: +(-cm(stanceMax)).toFixed(1), stanceFrame, stanceClearRcm: +(-cm(stanceMaxR)).toFixed(1),
            landingInsideCm: +cm(tipLx[S.finish]).toFixed(1), landingShoeXM: +cm(tipLx[S.finish]).toFixed(1) },
  };
}


function buildStages(meta) { return buildStrokeStages(meta); }

function buildStagesServeUnused(data, M) {
  const S = M.frames, N = data.meta.N;
  const bm = M.ball;
  const rng = (a, b) => [a, b];
  return [
    { key: "toss", num: 1, en: "TOSS", frame: S.toss, range: rng(0, Math.round((S.toss + S.trophy) / 2)), ribbon: 0,
      desc: "토스 손이 공을 떠나 보냅니다 — 실측 왼손 감속 프레임에서 릴리스.",
      bones: [[11, 13], [13, 15], [15, 19]],
      rings: [],
      callouts: [
        { text: `TOSS ARM ${r1(M.elbow.tossL)}°`, at: { mid: [13, 15] } },
        { text: `RELEASE ${bm.releaseM.toFixed(2)} m`, at: { ball: true }, ringU: 0.22 },
      ] },
    { key: "trophy", num: 2, en: "TROPHY", frame: S.trophy, range: rng(Math.round((S.toss + S.trophy) / 2) + 1, Math.round((S.trophy + S.drop) / 2)), ribbon: 0,
      desc: `무릎 최대 굴곡(좌 ${r1(M.knee.flexL)}° · 우 ${r1(M.knee.flexR)}°) · 라켓 샤프트 ${r1(M.trophy.shaftDegHoriz)}° 상방 — 공은 정점에서 멈춥니다.`,
      bones: [[11, 13], [13, 15], [15, 19], [12, 14], [14, 16]],
      rings: [],
      callouts: [
        { text: `KNEE FLEX L${r1(M.knee.flexL)}°·R${r1(M.knee.flexR)}°`, at: 25, ringU: 0.30 },
        { text: `SHOULDER TILT ${r1(M.shoulderTilt.trophy)}°`, at: 12, ringU: 0.16 },
        { text: `BALL APEX ${bm.apexM.toFixed(2)} m`, at: { ball: true }, ringU: 0.22 },
      ] },
    { key: "drop", num: 3, en: "RACKET DROP", frame: S.drop, range: rng(Math.round((S.trophy + S.drop) / 2) + 1, Math.round((S.drop + S.contact) / 2)), ribbon: Math.max(80, S.drop - S.trophy),
      desc: `라켓 헤드가 등 뒤 최저점(${M.head.dropY_M.toFixed(2)} m) — 손목을 젖힌 채 팔이 코일링합니다.`,
      bones: [[12, 14], [14, 16]],
      rings: [],
      callouts: [
        { text: `ELBOW ${r1(M.elbow.dropR)}°`, at: 14, ringU: 0.24 },
        { text: `HEAD LOW ${M.head.dropY_M.toFixed(2)} m`, at: { racket: true }, ringU: 0.24 },
      ] },
    { key: "contact", num: 4, en: "CONTACT", frame: S.contact, range: rng(Math.round((S.drop + S.contact) / 2) + 1, Math.round((S.contact + S.finish) / 2)), ribbon: Math.max(80, S.contact - S.drop),
      sunburst: { at: { racket: true } },
      desc: `라켓 헤드 최고속 ${M.head.peakSpeed} m/s · 최고점 ${M.head.maxY_M.toFixed(2)} m — 샤프트가 수직을 지나 앞(+${M.shaft.contact.fwdTilt}°)으로 기울는 컨택트, 면 법선 +X(타겟).`,
      bones: [[12, 14], [14, 16]],
      rings: [],
      callouts: [
        { text: `HEAD ${M.head.peakSpeed} m/s · ${M.head.maxY_M.toFixed(2)} m`, at: { racket: true }, ringU: 0.26 },
        { text: `FULL REACH ${r1(M.elbow.contactR)}°`, at: { mid: [14, 16] } },
      ] },
    { key: "finish", num: 5, en: "FINISH", frame: S.finish, range: rng(Math.round((S.contact + S.finish) / 2) + 1, N), ribbon: 46,
      desc: `왼발이 베이스라인 안 ${M.foot.landingInsideCm} cm에 착지 — 오른발이 뒤로 차오르며 마무리.`,
      bones: [[12, 14], [14, 16]],
      rings: [],
      ribbon: 460,
      callouts: [
        { text: `LAND +${M.foot.landingInsideCm} cm INSIDE`, at: { mid: [27, 31] }, ringU: 0.28 },
        { text: "FINISH ACROSS", at: { mid: [14, 16] } },
      ] },
  ];
}

// ── 스윙 로딩 / 전환 (한 페이지 · 전환 즉시) ────────────────────────────────
// 3.1/3.2 통합: 서브 v4.2 데이터 파일은 원본 이름(serve_v42.*) 그대로 둔다.
const STROKE_FILE = { serve: "serve_v42" };
async function loadStrokeData(id) {
  if (strokeCache[id]) return strokeCache[id];
  if (!strokePromises[id]) {
    strokePromises[id] = (async () => {
      const fb = STROKE_FILE[id] || id;
      const [meta, buf] = await Promise.all([
        // 2026-12-23: 기본 브라우저 캐시 사용(no-store 제거) — 같은 방문에서 3D 뷰어 → 비교 뷰어를 열어도 .bin/.json 2.11MB를 다시 받지 않는다.
        fetch(`./data/${fb}.json`).then(r => { if (!r.ok) throw new Error(`${fb}.json ${r.status}`); return r.json(); }),
        fetch(`./data/${fb}.bin`).then(r => { if (!r.ok) throw new Error(`${fb}.bin ${r.status}`); return r.arrayBuffer(); }),
      ]);
      // 서브 v4.2 메타에는 id/ko/en 이 없다 — 7종 스위처용 이름을 붙이고,
      // serve-3d-pro-v42 처럼 렌더 리그에서 measure() 로 단계 프레임을 다시 잰다.
      if (id === "serve") {
        meta.id = "serve"; meta.ko = meta.ko || "서브"; meta.en = meta.en || "SERVE";
        if (!meta.source) meta.source = { short: "Tennis-MoCap OptiTrack 100Hz · CC BY-SA 3.0", license: "CC BY-SA 3.0" };
      }
      const m = buildSplineMotion(meta, buf);
      if (id === "serve") {
        const M = measure(m, groundY);
        m.meta.measured = M;
        m.meta.stages = Object.assign({}, M.frames);
        const KMAP = { "TOSS": "toss", "TROPHY": "trophy", "RACKET DROP": "drop", "CONTACT": "contact", "FINISH": "finish" };
        m.keys.forEach(k => { const kk = KMAP[k.name]; if (kk) k.t = m.meta.stages[kk] / m.fps; });
      }
      const stages = buildStrokeStages(meta);
      const data = { id, meta, motion: m, stages };
      strokeCache[id] = data;
      return data;
    })();
  }
  return strokePromises[id];
}

function buildStrokeBar() {
  const bar = document.getElementById("strokes");
  if (!bar) return;
  bar.innerHTML = "";
  for (const s of STROKES) {
    const b = document.createElement("button");
    b.type = "button"; b.dataset.stroke = s.id;
    b.innerHTML = `${s.ko}<small>${s.en}</small>`;
    b.addEventListener("click", () => { switchStroke(s.id).catch(e => console.error(e)); });
    bar.appendChild(b);
  }
}

function refStrokeDef() {
  return STROKES.find(x => x.id === currentStroke) || null;
}
function updateRefLink() {
  const el = document.getElementById("refVideoLink");
  if (!el) return;
  const def = refStrokeDef();
  const refs = (def && def.refs) || [];
  const row = document.getElementById("refRow");
  if (!refs.length) { el.hidden = true; el.removeAttribute("href"); if (row) row.hidden = true; return; }
  el.hidden = false; if (row) row.hidden = false;
  el.href = refs[0].url;
  el.target = "_blank"; el.rel = "noopener noreferrer";
  el.textContent = "📺 참고 영상 보기";
  el.title = refs.map(r => r.label + " — " + r.url).join("\n");
  el.dataset.refs = refs.map(r => r.url).join(" ");
}

function updateKicker() {
  const mt = motion.meta, src = mt.source || {};
  const isSlice = currentStroke === "fhs" || currentStroke === "bhs";
  const ver = currentStroke === "serve" ? "v4.3" : (isSlice ? "v1.0" : "v2.4.1");
  document.title = `${mt.ko} — 3D 표준 9종 뷰어 · C² 연속 스플라인 · 180° 셔터 모션블러`;
  if (kickerTextEl) kickerTextEl.textContent = `${mt.ko} · ${ver} · ${src.short || "Tennis-MoCap OptiTrack 100Hz · CC BY-SA 3.0"} · C² CONTINUOUS · 180° SHUTTER`;
  updateRefLink();
  updateBallLegend();
}

// ── 3.13.1: 집중 보기(설명·패널 숨김, 캔버스만) + 범례를 dock 바로 위에 배치 ──
function layoutLegend() {
  const box = document.getElementById("ballLegend");
  if (!box) return;
  if (document.documentElement.classList.contains("embed")) return;
  const d = document.getElementById("dock");
  const h = (d && !state.focus) ? d.getBoundingClientRect().height : 0;
  box.style.bottom = Math.round(h + 10) + "px";
}
function setFocusView(on) {
  state.focus = !!on;
  document.body.classList.toggle("focus", state.focus);
  const fb = document.getElementById("focusBtn");
  if (fb) { fb.classList.toggle("on", state.focus); fb.setAttribute("aria-pressed", state.focus ? "true" : "false"); }
  layoutLegend();
  resize(); fitCamera(); renderNow();
}

// ── 3.13: 공 궤적 범례(들어오는 공/나가는 공/라켓 궤적) ──
const BALL_KIND_KO = { topspin: "탑스핀", slice: "슬라이스(백스핀)", volley: "발리(펀치)", smash: "스매시", serve: "서브" };
function updateBallLegend() {
  const box = document.getElementById("ballLegend");
  if (!box || !motion) return;
  const bp = motion.ballPath;
  box.hidden = false;
  layoutLegend();
  const eIn = document.getElementById("blIn"), eOut = document.getElementById("blOut");
  if (eIn) eIn.textContent = currentStroke === "serve" ? "토스 상승 → 낙하" : (bp && bp.entryDeg != null ? `바운드 후 상승 진입 ${bp.entryDeg}°` : "임팩트 전");
  if (eOut) eOut.textContent = bp && bp.launchDeg != null ? `${BALL_KIND_KO[bp.kind] || ""} ${bp.launchDeg > 0 ? "+" : ""}${bp.launchDeg}° · ${bp.speedOut} m/s` : "임팩트 후";
}

function buildGuideTubes() {
  if (tossTube) { scene.remove(tossTube); tossTube.geometry.dispose(); tossTube.material.dispose(); tossTube = null; }
  if (launchTube) { scene.remove(launchTube); launchTube.geometry.dispose(); launchTube.material.dispose(); launchTube = null; }
  if (bounceRing) { scene.remove(bounceRing); bounceRing.geometry.dispose(); bounceRing.material.dispose(); bounceRing = null; }
  const inLine = motion.inLine || motion.tossLine || [];
  const outLine = motion.outLine || motion.launchLine || [];
  const bp = motion.ballPath || null;
  const isTossIn = currentStroke === "serve" && !(motion.inLine && motion.inLine.length);
  if (inLine.length >= 2) {
    const curve = new THREE.CatmullRomCurve3(inLine.map(q => new THREE.Vector3(q.x, q.y, q.z)));
    // 3.13: 들어오는 공(임팩트 전) — 청록(#38bdf8) 점선(대시) · 진행 방향으로 흐르는 대시
    const inMat = new THREE.ShaderMaterial({
      uniforms: { uColor: { value: new THREE.Color(0x38bdf8) }, uOpacity: { value: 0.0 }, uDashes: { value: isTossIn ? 0 : 30 }, uShift: { value: 0 } },
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, side: THREE.DoubleSide,
      vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `uniform vec3 uColor; uniform float uOpacity; uniform float uDashes; uniform float uShift; varying vec2 vUv;
        void main(){ float dash = uDashes > 0.5 ? step(0.46, fract(vUv.x * uDashes - uShift)) : 1.0;
          float a = uOpacity * (0.30 + 0.70 * dash); gl_FragColor = vec4(uColor * a, 1.0); }`
    });
    tossTube = new THREE.Mesh(new THREE.TubeGeometry(curve, 96, isTossIn ? 0.011 : 0.015, 6, false), inMat);
    tossTube.frustumCulled = false;
    scene.add(tossTube);
  }
  if (outLine.length >= 2) {
    const lcurve = new THREE.CatmullRomCurve3(outLine.map(q => new THREE.Vector3(q.x, q.y, q.z)));
    // 3.13: 나가는 공(임팩트 후) — 앰버(#ffb020) 실선
    launchTube = new THREE.Mesh(
      new THREE.TubeGeometry(lcurve, 120, 0.013, 6, false),
      new THREE.MeshBasicMaterial({ color: 0xffb020, transparent: true, opacity: 0.0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false })
    );
    launchTube.frustumCulled = false;
    launchTube.visible = false;
    scene.add(launchTube);
  }
  if (motion.bouncePoint && motion.bouncePoint.pos) {
    const bpt = motion.bouncePoint.pos;
    bounceRing = new THREE.Mesh(
      new THREE.RingGeometry(0.11, 0.19, 28),
      new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false, toneMapped: false })
    );
    bounceRing.rotation.x = -Math.PI / 2;
    bounceRing.position.set(bpt[0], groundY + 0.008, bpt[2]);
    bounceRing.visible = false;
    scene.add(bounceRing);
  }
  updateBallLegend();
}

async function switchStroke(id) {
  const data = await loadStrokeData(id);
  state.playing = false; state.lock = null; state.frame = 0; holdLeft = 0;
  state.zoom = 1; state.panX = 0; state.panY = 0;
  currentStroke = id;
  motion = data.motion;
  STAGES = data.stages;
  runtimeLuts = buildRuntimeLuts(motion);   // 3.14: 런타임 보정 LUT 1회 베이크 (O(1) 조회)
  yokeCurlOn = false;
  // 3.15.1: 왼손 요크 그립 가중치 — 서브(토스) 제외 8동작: 목 그립 7종 + 투핸드 백핸드 bh2 준비 구간(테이크백에서 핸들 그립으로 넘어간다)
  yokeW = (id !== "serve" && motion.meta.leftGrip) ? buildYokeWeights(motion) : null;
  if (id === "serve" && motion.knots && !motion.viewHeadAtKnot) buildServeViewRibbon(motion);
  fit.frames = null; fit.cache = null;
  buildFitPoints();
  buildGuideTubes();
  buildChips();
  updateKicker();
  Array.from(document.querySelectorAll("#strokes button")).forEach(b => b.classList.toggle("on", b.dataset.stroke === id));
  if (scrubEl) { scrubEl.max = String(motion.N); scrubEl.step = "0.01"; }
  lastUIStage = -1;
  resize();          // → fitCamera() + state.dirty
  renderNow();
  return id;
}

// ═══════════════════════════════════════════════════════════════════════════
// 3.14: WebGL 미지원/생성 실패 시 2D 스켈레톤 폴백 뷰
//   · 무한 로딩 스피너 대신 루트 standard_motion.json(서브 실측 3D world 121프레임)을 읽어
//     깔끔한 2D Canvas 스켈레톤으로 그린다. 재생/일시정지 버튼 + 안내 1줄.
// ═══════════════════════════════════════════════════════════════════════════
const FB_EDGES = [[0, 1], [1, 2], [2, 3], [3, 7], [0, 4], [4, 5], [5, 6], [6, 8], [9, 10], [11, 12], [11, 13], [13, 15], [15, 17], [15, 19], [15, 21], [17, 19], [12, 14], [14, 16], [16, 18], [16, 20], [16, 22], [18, 20], [11, 23], [12, 24], [23, 24], [23, 25], [24, 26], [25, 27], [26, 28], [27, 29], [28, 30], [29, 31], [30, 32], [27, 31], [28, 32]];
const fb = { canvas: null, ctx: null, frames: null, fps: 40, dur: 3, playing: false, t0: 0, last: 0, W: 0, H: 0, scale: 1, cx: 0, cy: 0, started: false };
function fbRaw(p) { return [p[0] + 0.28 * (p[2] || 0), p[1]]; }
function fbProject(p) { const q = fbRaw(p); return [fb.cx + q[0] * fb.scale, fb.cy + q[1] * fb.scale]; }
function fbFit() {
  if (!fb.frames) return;
  let mnx = 1e9, mxx = -1e9, mny = 1e9, mxy = -1e9;
  for (const fr of fb.frames) { const w = fr.wlm || fr.lm; if (!w) continue; for (const p of w) { const q = fbRaw(p); if (q[0] < mnx) mnx = q[0]; if (q[0] > mxx) mxx = q[0]; if (q[1] < mny) mny = q[1]; if (q[1] > mxy) mxy = q[1]; } }
  const rw = fb.W * 0.84, rh = fb.H * 0.62;
  const bw = Math.max(1e-3, mxx - mnx), bh = Math.max(1e-3, mxy - mny);
  fb.scale = Math.min(rw / bw, rh / bh);
  fb.cx = fb.W / 2 - ((mnx + mxx) / 2) * fb.scale; fb.cy = fb.H * 0.45 - ((mny + mxy) / 2) * fb.scale;
}
function fbDraw(t) {
  const ctx = fb.ctx; if (!ctx || !fb.frames) return;
  const W = fb.W, H = fb.H;
  ctx.clearRect(0, 0, W, H);
  // 배경(다크 스튜디오) + 바닥선
  const g = ctx.createRadialGradient(W / 2, H * 0.38, 10, W / 2, H * 0.38, Math.max(W, H) * 0.75);
  g.addColorStop(0, "#1c2632"); g.addColorStop(0.5, "#0d141d"); g.addColorStop(1, "#05070b");
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  const n = fb.frames.length;
  const idx = Math.max(0, Math.min(n - 1, Math.floor(t * fb.fps) % n));
  const fr = fb.frames[idx]; const w = fr.wlm || fr.lm; if (!w) return;
  const pos = w.map(p => fbProject(p));
  // 바닥 그림자
  let footX = 0, footY = -1e9; for (const i of [27, 28, 29, 30, 31, 32]) { if (pos[i]) { footX += pos[i][0] / 6; footY = Math.max(footY, pos[i][1]); } }
  ctx.save(); ctx.strokeStyle = "rgba(168,208,255,.28)"; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.moveTo(W * 0.08, footY + 2); ctx.lineTo(W * 0.92, footY + 2); ctx.stroke();
  const sh = ctx.createRadialGradient(footX, footY + 2, 2, footX, footY + 2, Math.min(W, H) * 0.16);
  sh.addColorStop(0, "rgba(0,0,0,.55)"); sh.addColorStop(1, "rgba(0,0,0,0)"); ctx.fillStyle = sh;
  ctx.beginPath(); ctx.ellipse(footX, footY + 2, Math.min(W, H) * 0.16, Math.min(W, H) * 0.035, 0, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
  // 뼈대
  ctx.save();
  ctx.lineCap = "round"; ctx.lineJoin = "round";
  ctx.shadowColor = "rgba(204,255,0,.75)"; ctx.shadowBlur = 10;
  ctx.strokeStyle = "#ccff00"; ctx.lineWidth = Math.max(2.5, Math.min(W, H) * 0.007);
  for (const [a, b] of FB_EDGES) {
    if (!pos[a] || !pos[b]) continue;
    ctx.beginPath(); ctx.moveTo(pos[a][0], pos[a][1]); ctx.lineTo(pos[b][0], pos[b][1]); ctx.stroke();
  }
  ctx.shadowBlur = 0;
  ctx.fillStyle = "#f7ffd4";
  for (let i = 0; i < pos.length; i++) {
    if (i >= 11 && i <= 22) continue;          // 손가락 점은 생략(깔끔하게)
    const r = (i === 0 || i === 11 || i === 12 || i === 23 || i === 24 || i === 25 || i === 26 || i === 27 || i === 28) ? 4.5 : 3;
    ctx.beginPath(); ctx.arc(pos[i][0], pos[i][1], r, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
}
function showFallback2D(reason) {
  if (state.fallback2d) return;
  state.fallback2d = true; state.error = String(reason || "WebGL 사용 불가");
  document.body.classList.add("fb2d");
  if (loadingEl) loadingEl.classList.add("hide");
  const app = document.getElementById("app");
  const cv = document.createElement("canvas"); cv.id = "fb2d"; cv.setAttribute("role", "img"); cv.setAttribute("aria-label", "2D 스켈레톤 폴백 — 서브 표준 동작");
  const vig = document.getElementById("vignette");
  app.insertBefore(cv, vig || null);
  fb.canvas = cv; fb.ctx = cv.getContext("2d");
  const ui = document.createElement("div"); ui.id = "fbUi"; ui.setAttribute("role", "region"); ui.setAttribute("aria-label", "2D 스켈레톤 폴백");
  ui.innerHTML = '<p id="fbNote">WebGL을 쓸 수 없어 2D 스켈레톤으로 보여 드려요 · 서브 준비 → 임팩트 → 마무리</p><button type="button" id="fbPlay" aria-label="재생/일시정지" aria-pressed="true">❚❚</button>';
  app.appendChild(ui);
  const noteEl = ui.querySelector("#fbNote"), playEl = ui.querySelector("#fbPlay");
  const setPlay = (on) => { fb.playing = !!on; playEl.textContent = fb.playing ? "❚❚" : "▶"; playEl.setAttribute("aria-pressed", fb.playing ? "true" : "false"); if (fb.playing) fb.t0 = performance.now() - fb.last * 1000; };
  playEl.addEventListener("click", () => setPlay(!fb.playing));
  const fitAll = () => {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    fb.W = Math.max(2, window.innerWidth); fb.H = Math.max(2, window.innerHeight);
    cv.width = Math.round(fb.W * dpr); cv.height = Math.round(fb.H * dpr);
    fb.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    fbFit(); fbDraw(fb.last);
  };
  window.addEventListener("resize", fitAll);
  fetch("../standard_motion.json").then(r => { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); }).then(j => {
    const m = j && j.motions && (j.motions.serve || j.motions[Object.keys(j.motions)[0]]);
    if (!m || !Array.isArray(m.frames) || !m.frames.length) throw new Error("프레임 없음");
    fb.frames = m.frames; fb.fps = m.fps || 40; fb.dur = m.frames.length / fb.fps;
    fitAll();
    setPlay(true);
    fb.last = 0.9; fbDraw(fb.last);
    if (!fb.started) {
      fb.started = true;
      const loop = (now) => {
        requestAnimationFrame(loop);
        if (!fb.playing) return;
        fb.last = ((now - fb.t0) / 1000) % fb.dur;
        fbDraw(fb.last);
      };
      requestAnimationFrame(loop);
    }
  }).catch(() => { if (noteEl) noteEl.textContent = "2D 스켈레톤 데이터를 불러오지 못했어요 — 인터넷 연결을 확인해 주세요"; });
}

// ── 초기화 ───────────────────────────────────────────────────────────────────
async function init() {
  try {
    // 3.14: WebGL 컨텍스트를 먼저 확인 — 미지원/차단이면 무한 스피너 대신 2D 스켈레톤 폴백.
    const probe = document.createElement("canvas");
    const glProbe = probe.getContext("webgl2") || probe.getContext("webgl") || probe.getContext("experimental-webgl");
    if (!glProbe) throw new Error("WebGL context unavailable");
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "high-performance", preserveDrawingBuffer: true });   // 180° shutter sub-frame accumulation needs preserveDrawingBuffer
  } catch (e) {
    // 3.14: WebGL 미지원/생성 실패 → 2D Canvas 스켈레톤 폴백 뷰 (standard_motion.json)
    showFallback2D(String((e && e.message) || e));
    return;
  }
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  // GPU 컨텍스트 손실(모바일 백그라운드 전환·메모리 압박) 대응: 손실 시 렌더 루프를 멈추고, 복구되면 다시 그린다
  renderer.domElement.addEventListener("webglcontextlost", (e) => { e.preventDefault(); state.glLost = true; });
  renderer.domElement.addEventListener("webglcontextrestored", () => { state.glLost = false; try { resize(); renderNow(); } catch (err) {} });

  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(28, 1, 0.1, 200);

  // v3.11: 방송용 3점 조명 — 매트 슬레이트 PBR(휴먼 바디) 전용. 조명이 없는 MeshBasicMaterial(코트·라켓·공·리본)에는 영향 없다.
  const keyLight = new THREE.DirectionalLight(0xeaf2ff, 3.2); keyLight.position.set(-2.2, 4.2, 3.4); scene.add(keyLight);
  const fillLight = new THREE.DirectionalLight(0x8fb6ff, 1.0); fillLight.position.set(3.2, 1.6, -2.6); scene.add(fillLight);
  const rimLight = new THREE.DirectionalLight(0xa9ccff, 0.8); rimLight.position.set(1.2, 2.4, -4.0); scene.add(rimLight);
  const hemiLight = new THREE.HemisphereLight(0xbcd6ff, 0x0a1220, 1.25); scene.add(hemiLight);

  gltfAsset = await loadHuman("../models/human.glb");
  bodyMat = createBodyMaterial();
  rig = createBodyInstance(gltfAsset, bodyMat, scene);
  window.__rig = rig;
  groundY = (typeof rig.soleY === "number" && isFinite(rig.soleY)) ? rig.soleY : FLOOR_Y;

  courtGroup = buildCourt(groundY);
  scene.add(courtGroup);

  racket = makeNeonRacket();
  scene.add(racket);
  ball = makeBall();
  scene.add(ball);

  ribbons = [
    new Ribbon(scene, 64, 0.15, 0.30),
    new Ribbon(scene, 64, 0.052, 0.98),
    new Ribbon(scene, 96, 0.020, 0.44),      // 3.13: 라켓 궤적 전체 경로(테이크백→드롭→임팩트→피니시) 옅은 리본
  ];

  buildStrokeBar();
  bindEvents();
  window.addEventListener("resize", resize);

  const first = new URLSearchParams(location.search).get("stroke") || STROKES[0].id;
  await switchStroke(STROKES.some(s => s.id === first) ? first : STROKES[0].id);
  state.ready = true;
  loadingEl.classList.add("hide");
  applyQueryPlan();   // 3.15: 마이 탭 드릴 바로가기 — ?stroke=…&preset=…&stage=…&speed=…&slowmo=1&play=1
  resize();
  renderNow();
  // 나머지 스윙은 백그라운드에서 미리 받아 둔다 → 전환 0 지연
  setTimeout(() => { for (const s of STROKES) if (s.id !== currentStroke) loadStrokeData(s.id).catch(e => console.warn(e)); }, 60);
}

// ── 이벤트 ───────────────────────────────────────────────────────────────────
let drag = null;
function bindEvents() {
  canvas.addEventListener("pointerdown", e => {
    if (state.viewLock) return;   // 3.15: 시점 자동 잠금 중에는 끌어도 회전하지 않는다(잠금 해제 후 자유 회전)
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
    try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
  });
  canvas.addEventListener("pointermove", e => {
    if (!drag || drag.id !== e.pointerId) return;
    if (state.viewLock) { drag = null; return; }
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    drag.x = e.clientX; drag.y = e.clientY;
    state.lock = null;
    state.az -= dx * 0.0085;
    state.el = Math.max(-0.12, Math.min(0.72, state.el + dy * 0.004));
    clearPresetActive();
    state.fastFit = true; fitCamera(); state.fastFit = false;
    renderNow();
  });
  const end = e => { if (drag && drag.id === e.pointerId) drag = null; };
  canvas.addEventListener("pointerup", end);
  canvas.addEventListener("pointercancel", end);
  canvas.addEventListener("wheel", e => {
    e.preventDefault();
    state.zoom = Math.max(0.7, Math.min(2.4, state.zoom * (1 - e.deltaY * 0.0012)));
    fitCamera(); renderNow();
  }, { passive: false });

  Array.from(anglesEl.children).forEach(btn => {
    btn.addEventListener("click", () => {
      if (btn.id === "trajWideBtn") {                    // 3.13: 공 궤적 전체 보기 토글
        state.trajWide = !state.trajWide;
        btn.classList.toggle("on", state.trajWide);
        btn.setAttribute("aria-pressed", state.trajWide ? "true" : "false");
        fitCamera(); renderNow();
        return;
      }
      if (btn.id === "focusBtn") { setFocusView(!state.focus); return; }
      const key = btn.dataset.preset;
      if (!key || !PRESETS[key]) return;
      state.az = PRESETS[key].az * D2R;
      state.el = 0.10;
      state.zoom = 1; state.panX = 0; state.panY = 0;
      setPresetActive(key);
      fitCamera(); renderNow();
    });
  });

  const fxb = document.getElementById("focusExit");
  if (fxb) fxb.addEventListener("click", () => setFocusView(false));

  playBtn.addEventListener("click", () => {
    state.playing = !state.playing;
    holdLeft = 0;
    if (state.playing && state.frame >= motion.N) state.frame = 0;
    updateTransportUI();
  });
  Array.from(speedsEl.children).forEach(btn => {
    btn.addEventListener("click", () => {
      state.speed = parseFloat(btn.dataset.speed);
      updateTransportUI();
      renderNow();                                      // 3.1: 배속을 바꾸면 정지 상태에서도 180° 셔터 블러 서브프레임이 바로 보이게
    });
  });
  if (shutterBtn) shutterBtn.addEventListener("click", () => {
    state.shutter = !state.shutter;
    shutterBtn.classList.toggle("on", state.shutter);
    shutterBtn.textContent = state.shutter ? "◉ 180°" : "○ 180°";
    renderNow();
  });
  if (slowmoBtn) slowmoBtn.addEventListener("click", () => {
    state.slowmo = !state.slowmo;
    slowmoBtn.classList.toggle("on", state.slowmo);
    slowmoBtn.setAttribute("aria-pressed", state.slowmo ? "true" : "false");
    renderNow();
  });
  scrubEl.addEventListener("input", () => {
    state.playing = false;
    setFrame(parseFloat(scrubEl.value));
    renderNow();
  });
  window.addEventListener("keydown", e => {
    if (e.key === " ") { e.preventDefault(); playBtn.click(); }
    else if (e.key === "ArrowRight") { state.playing = false; setFrame(Math.min(motion.N, state.frame + (e.shiftKey ? 1 : 10))); renderNow(); }
    else if (e.key === "ArrowLeft") { state.playing = false; setFrame(Math.max(0, state.frame - (e.shiftKey ? 1 : 10))); renderNow(); }
    else if (/^[1-9]$/.test(e.key)) { const si = parseInt(e.key, 10) - 1; if (si < STAGES.length) setStage(si); }
  });
}

let lastTs = 0;
const HOLD_SEC = 0.4;                 // v3.7: 피니시 밸런스 홀드 — 마지막 프레임(motion.N)을 0.4 s 보여준 뒤 0 으로 루프
let holdLeft = 0;                     // 남은 홀드 시간(s)
// v3.8: 0.08× 임팩트 슬로모션 — drop → contact 구간에서만 배속에 0.08× 를 smootherstep 으로 부드럽게 적용
//   (fh 60 ms · bh1 50 ms · bh2 40 ms · serve drop 1256 → contact 1420). 4단계(발리·스매치)는 contact−60 ms 부터.
const SLOWMO_RATE = 0.08, SLOWMO_RAMP_MS = 30;
function slowmoWindow() {
  if (!motion) return null;
  const st = (motion.meta && motion.meta.stages) || {};
  if (st.contact === undefined) return null;
  return { drop: st.drop !== undefined ? st.drop : Math.max(0, st.contact - 60), contact: st.contact };
}
function slowmoMultiplier(f) {
  if (!state.slowmo) return 1;
  const w = slowmoWindow(); if (!w) return 1;
  const k = smootherstep01(w.drop - SLOWMO_RAMP_MS, w.drop, f) * (1 - smootherstep01(w.contact, w.contact + SLOWMO_RAMP_MS, f));
  return 1 - (1 - SLOWMO_RATE) * k;
}
function tick(ts) {
  requestAnimationFrame(tick);
  const dt = lastTs ? Math.min(0.05, (ts - lastTs) / 1000) : 0;
  lastTs = ts;
  if (!state.ready) return;
  if (state.playing) {
    if (holdLeft > 0) {
      holdLeft = Math.max(0, holdLeft - dt);
      state.frame = holdLeft > 0 ? motion.N : 0;       // 홀드가 끝나면 깔끔하게 0 으로
    } else {
      state.frame += dt * motion.fps * state.speed * slowmoMultiplier(state.frame);
      if (state.frame >= motion.N) { state.frame = motion.N; holdLeft = HOLD_SEC; }
    }
    state.dirty = true;
  }
  if (state.dirty) { state.dirty = false; renderNow(); }
}

// ── 검증/스크린샷용 API ──────────────────────────────────────────────────────
function shoeTipAt(frame) {
  const f = Math.round(frame), fr = motion.frames[Math.max(0, Math.min(motion.N, f))];
  return { left: fr.tipL, right: fr.tipR };
}
// v2.1: 손바닥 피부 정점(hand_l / hand_r 지배) ↔ 핸들 원통 표면 거리 — 그립 밀착도 검증
let _palmIdx = null;
function palmSampleIdx() {
  if (_palmIdx) return _palmIdx;
  let sm = null; rig.group.traverse(o => { if (o.isSkinnedMesh) sm = o; });
  const g = sm.geometry, pos = g.attributes.position, J = g.attributes.skinIndex, W = g.attributes.skinWeight;
  const bones = sm.skeleton.bones;
  const out = { sm, L: [], R: [] };
  for (let i = 0; i < pos.count; i++) {
    let bi = 0, bw = 0;
    for (let k = 0; k < 4; k++) { const w = W.getComponent(i, k); if (w > bw) { bw = w; bi = J.getComponent(i, k); } }
    const nm = bones[bi] ? bones[bi].name : "";
    if (nm === "hand_l") out.L.push(i); else if (nm === "hand_r") out.R.push(i);
  }
  _palmIdx = out; return out;
}
const _pgv = new THREE.Vector3();
function palmGapOf(side, B, S) {
  const P = palmSampleIdx(), sm = P.sm, idx = P[side];
  const scale = DIM.racketScale;
  const handleR = (along) => {
    const y = along / scale;
    if (y < 0.02) return 0.034 * scale;
    let r = (0.031 - (0.031 - 0.026) * ((Math.max(0.01, Math.min(0.51, y)) - 0.01) / 0.50)) * scale;
    for (const ry of [0.055, 0.17, 0.285, 0.40]) if (Math.abs(y - ry) < 0.014) r = Math.max(r, 0.0335 * scale);
    return r;
  };
  let mn = 1e9, mnAbs = 1e9;
  for (const i of idx) {
    sm.applyBoneTransform(i, _pgv.fromBufferAttribute(sm.geometry.attributes.position, i));
    _pgv.applyMatrix4(sm.matrixWorld);
    const rel = _pgv.clone().sub(B); const al = rel.dot(S);
    const d = rel.addScaledVector(S, -al).length() - handleR(al);
    if (d < mn) mn = d;
    if (Math.abs(d) < mnAbs) mnAbs = Math.abs(d);
  }
  return { min: mn, minAbs: mnAbs, n: idx.length };
}
// ── 3.3: 겹쳐 보기 자동 정렬 — 표준 3D 피규어(머리 꼭대기~발)를 영상 속 선수 박스에 맞춘다 ─────
//  target = { hFrac, footY, cx, mirror, azDeg? }  (0~1 정규화 · iframe 박스 = 영상 박스 비율)
//   hFrac: 피규어 키(머리 꼭대기→발바닥) / 박스 높이 · footY: 발바닥 y / 박스 높이 · cx: 엉덩이 중심 x / 박스 폭
//   2026-12-23: azDeg(도) — 영상에서 자동 판정한 카메라 방위각(우측면 0 · 정면 90 · 좌측면 180 · 후면 270).
//   지정하지 않으면 기존처럼 측면(0°) 기준.
function figureScreenBox() {
  if (!motion || !camera) return null;
  const fr = motion.sampleFrame(state.frame);
  const proj = p => { _v.copy(p).project(camera); return { x: _v.x * 0.5 + 0.5, y: -_v.y * 0.5 + 0.5 }; };
  const headTop = proj(new THREE.Vector3(fr.pts[0].x, fr.pts[0].y + 0.26, fr.pts[0].z));
  const footL = proj(new THREE.Vector3(fr.pts[27].x, groundY, fr.pts[27].z));
  const footR = proj(new THREE.Vector3(fr.pts[28].x, groundY, fr.pts[28].z));
  const hip = proj(new THREE.Vector3((fr.pts[23].x + fr.pts[24].x) / 2, (fr.pts[23].y + fr.pts[24].y) / 2, (fr.pts[23].z + fr.pts[24].z) / 2));
  let xl = 1e9, xr = -1e9;
  for (let k = 0; k < 33; k++) { const q = proj(v3(fr.pts[k])); if (q.x < xl) xl = q.x; if (q.x > xr) xr = q.x; }
  const top = headTop.y, bottom = Math.max(footL.y, footR.y);
  return { top: +top.toFixed(4), bottom: +bottom.toFixed(4), height: +(bottom - top).toFixed(4),
           hipX: +hip.x.toFixed(4), footX: +((footL.x + footR.x) / 2).toFixed(4), xl: +xl.toFixed(4), xr: +xr.toFixed(4), W: state.size.w, H: state.size.h };
}
function computeAlign(target) {
  if (!motion || !camera || !target) { state.alignCfg = null; return null; }
  const hFrac = Math.max(0.04, Math.min(0.98, +target.hFrac || 0.7));
  const footY = Math.max(0.02, Math.min(1.05, +target.footY || 0.9));
  const cx = Math.max(0.02, Math.min(0.98, +target.cx || 0.5));
  const mirror = !!target.mirror;
  const azDeg = isFinite(Number(target.azDeg)) ? Number(target.azDeg) : 0;
  const el = isFinite(Number(target.el)) ? Number(target.el) : 0.10;
  const saveFrame = state.frame;
  const oldCfg = state.alignCfg;
  state.playing = false; state.lock = null; state.alignCfg = null;
  // 기준 자세: 방위각 azDeg(기본 측면 0°) · el 0.10 · 확대/이동 0
  state.az = azDeg * D2R; state.el = el; state.mirror = mirror; state.zoom = 1; state.panX = 0; state.panY = 0;
  const N = motion.N;
  const samples = STAGES.map(s => Math.max(0, Math.min(N, s.frame)));
  samples.push(0, Math.round(N * 0.5));
  const boxes = [], worlds = [];
  const tanHalf = Math.tan(camera.fov * D2R / 2);
  for (const f of samples) {
    state.frame = f; fitCamera();
    const b = figureScreenBox();
    if (b && isFinite(b.top) && isFinite(b.bottom) && b.height > 0.01) {
      boxes.push(b);
      worlds.push(b.height * 2 * state.camDist * tanHalf);   // 이 프레임 표준 피규어의 월드 높이(렌즈 단위)
    }
  }
  if (!boxes.length) { state.frame = saveFrame; state.alignCfg = oldCfg; fitCamera(); renderNow(); return null; }
  const med = k => { const a = boxes.map(b => b[k]).sort((x, y) => x - y); return a[a.length >> 1]; };
  const top0 = med("top"), bot0 = med("bottom"), hip0 = med("hipX");
  const h0 = bot0 - top0;
  const wSorted = worlds.slice().sort((x, y) => x - y);
  const hWorld = wSorted[wSorted.length >> 1];
  // 고정 카메라 거리: 표준 피규어의 월드 높이(중앙값)가 화면 높이의 hFrac이 되도록
  const dFixed = Math.max(2, hWorld / (2 * hFrac * tanHalf));
  state.alignCfg = { hFrac: hFrac, footY: footY, cx: cx, mirror: mirror, azDeg: azDeg, el: el, dFixed: +dFixed.toFixed(4),
    base: { top: +top0.toFixed(4), bottom: +bot0.toFixed(4), hipX: +hip0.toFixed(4), height: +h0.toFixed(4), worldHeight: +hWorld.toFixed(4) } };
  state.frame = saveFrame;
  fitCamera();
  const outBox = figureScreenBox();
  renderNow();
  return { cfg: state.alignCfg, box: outBox, W: state.size.w, H: state.size.h };
}
window.__pro = {
  ready: () => state.ready,
  error: () => state.error,
  fallback2d: () => !!state.fallback2d,
  lut: () => lutInfo(runtimeLuts),
  glLost: () => !!state.glLost,
  strokes: () => STROKES.map(s => ({ id: s.id, ko: s.ko, en: s.en })),
  stroke: () => currentStroke,
  setStroke(id) { return switchStroke(id).then(() => currentStroke); },
  setBadge(html) { if (cleanBadgeEl) cleanBadgeEl.innerHTML = html || ""; renderNow(); return true; },
  stages: () => STAGES.map(s => ({ key: s.key, num: s.num, en: s.en, ko: s.ko || "", frame: s.frame, range: s.range, ribbon: s.ribbon || 0, desc: s.desc })),
  setStage(i) { setStage(i); return state.frame; },
  setFrame(f) { state.playing = false; setFrame(f); renderNow(); return state.frame; },
  setPreset(key) {
    if (!PRESETS[key]) return false;
    state.lock = null;
    state.az = PRESETS[key].az * D2R; state.el = 0.10; state.zoom = 1; state.panX = 0; state.panY = 0;
    setPresetActive(key); fitCamera(); renderNow(); return true;
  },
  setAz(azDeg, el) {
    state.lock = null;
    state.az = azDeg * D2R; if (el !== undefined) state.el = el;
    clearPresetActive(); fitCamera(); renderNow(); return true;
  },
  setFocus(on) { setFocusView(!!on); return state.focus; },
  setTrajWide(on, zoomK, shiftX) {
    state.trajWide = !!on;
    if (zoomK !== undefined) state.trajWideK = zoomK;
    if (shiftX !== undefined) state.trajWideX = shiftX;
    const b = document.getElementById("trajWideBtn");
    if (b) { b.classList.toggle("on", state.trajWide); b.setAttribute("aria-pressed", state.trajWide ? "true" : "false"); }
    fitCamera(); renderNow(); return state.trajWide;
  },
  ballPath() {
    if (!motion) return null;
    const bp = motion.ballPath || null;
    return bp ? { ...bp, bounce: motion.bouncePoint ? { t: +motion.bouncePoint.t.toFixed(3), pos: motion.bouncePoint.pos.map(v => +v.toFixed(4)) } : null,
      bounceYawOk: true, legend: (document.getElementById("ballLegend") || {}).textContent || null } : null;
  },
  refVideo() { const el = document.getElementById("refVideoLink"); return el && !el.hidden ? { href: el.getAttribute("href"), target: el.getAttribute("target"), rel: el.getAttribute("rel"), text: el.textContent, title: el.title } : null; },
  focus(p, dist, azDeg, el) {
    if (azDeg !== undefined) state.az = azDeg * D2R;
    if (el !== undefined) state.el = el;
    state.lock = { p: new THREE.Vector3(p[0], p[1], p[2]), dist: dist || 3 };
    state.zoom = 1; state.panX = 0; state.panY = 0;
    clearPresetActive(); fitCamera(); renderNow(); return true;
  },
  unlock() { state.lock = null; fitCamera(); return true; },
  // 3.3: 겹쳐 보기 자동 정렬·좌우 반전 API
  setAlign(target) { return computeAlign(target); },
  clearAlign() { if (state.alignCfg) { state.alignCfg = null; fitCamera(); renderNow(); } return true; },
  figureBox() { return figureScreenBox(); },
  alignCfg() { return state.alignCfg ? JSON.parse(JSON.stringify(state.alignCfg)) : null; },
  setMirror(on) {
    const m = !!on;
    if (state.alignCfg) return computeAlign(Object.assign({}, state.alignCfg, { mirror: m }));
    state.mirror = m; fitCamera(); renderNow(); return state.mirror;
  },
  setView(o) {
    state.lock = null;
    const v = o || {};
    if (v.azDeg !== undefined) state.az = v.azDeg * D2R;
    if (v.el !== undefined) state.el = v.el;
    if (v.zoom !== undefined) state.zoom = v.zoom;
    if (v.panX !== undefined) state.panX = v.panX;
    if (v.panY !== undefined) state.panY = v.panY;
    clearPresetActive(); fitCamera(); renderNow(); return true;
  },
  // 3.15: 시점 자동 잠금 — { on, azDeg }. on=true 면 카메라를 azDeg 로 맞추고 드래그 회전을 막는다. on=false 면 수동 회전 가능.
  setViewLock(o) {
    const v = (typeof o === "object" && o) ? o : { on: !!o };
    const on = v.on !== false;
    if (!on) { state.viewLock = null; return { on: false, azDeg: +(state.az / D2R).toFixed(2) }; }
    const azDeg = isFinite(Number(v.azDeg)) ? Number(v.azDeg) : +(state.az / D2R);
    state.viewLock = { azDeg: azDeg };
    state.lock = null;
    state.az = azDeg * D2R;
    fitCamera(); renderNow();
    return { on: true, azDeg: azDeg };
  },
  viewLock() { return state.viewLock ? { on: true, azDeg: state.viewLock.azDeg } : { on: false, azDeg: null }; },
  // 3.15.1: 왼손 요크 그립 검증 — 가중치·렌더된 왼손목 위치(라켓 로컬 along/x/n, cm)·손목 굽힘·팔꿈치 각
  setYoke(on) { yokeOn = !!on; renderNow(); return yokeOn; },
  setYokeCfg(o) { if (o && typeof o === "object") Object.assign(YOKE, o); renderNow(); return Object.assign({}, YOKE); },
  yokeInfo(frame) {
    const f = Math.max(0, Math.min(motion.N, frame === undefined ? state.frame : frame));
    state.playing = false; state.frame = f; renderNow();
    const fr = motion.sampleAtTime(f / motion.fps), rk = fr.racket;
    const S = new THREE.Vector3(rk.shaft[0], rk.shaft[1], rk.shaft[2]).normalize();
    const N = new THREE.Vector3(rk.normal[0], rk.normal[1], rk.normal[2]); N.addScaledVector(S, -N.dot(S)).normalize();
    const X = new THREE.Vector3().crossVectors(S, N).normalize();
    const B = new THREE.Vector3(rk.butt[0], rk.butt[1], rk.butt[2]);
    const bp = n => rig.bones[n].getWorldPosition(new THREE.Vector3());
    const wl = bp("hand_l"), el = bp("lowerarm_l"), sh = bp("upperarm_l");
    const rel = wl.clone().sub(B); const al = rel.dot(S); const perp = rel.clone().addScaledVector(S, -al).length();
    const elbow = Math.acos(Math.max(-1, Math.min(1, sh.clone().sub(el).normalize().dot(wl.clone().sub(el).normalize())))) * 180 / Math.PI;
    const m = bp("middle_01_l").sub(wl).normalize();
    const a = bp("pinky_01_l").sub(bp("index_01_l")); a.addScaledVector(m, -a.dot(m)).normalize();
    const p = new THREE.Vector3().crossVectors(m, a).normalize().negate();
    const v = wl.clone().sub(el).normalize();
    const bend = Math.acos(Math.max(-1, Math.min(1, m.dot(v)))) * 180 / Math.PI;
    // 흉추 프레임(가슴 오른쪽 R · 위 U · 앞 F) 기준 손목·팔꿈치 위치 cm (중간어깨 원점)
    const Uc = new THREE.Vector3(fr.frame.chestUp[0], fr.frame.chestUp[1], fr.frame.chestUp[2]).normalize();
    const Rc = new THREE.Vector3(fr.frame.shoRight[0], fr.frame.shoRight[1], fr.frame.shoRight[2]); Rc.addScaledVector(Uc, -Rc.dot(Uc)).normalize();
    const Fc = new THREE.Vector3().crossVectors(Uc, Rc).normalize();
    const ms = new THREE.Vector3((fr.nominalPts[11].x + fr.nominalPts[12].x) / 2, (fr.nominalPts[11].y + fr.nominalPts[12].y) / 2, (fr.nominalPts[11].z + fr.nominalPts[12].z) / 2);
    const chest = (p) => { const q = p.clone().sub(ms).multiplyScalar(RIG_UNIT_M * 100); return [+q.dot(Rc).toFixed(1), +q.dot(Uc).toFixed(1), +q.dot(Fc).toFixed(1)]; };
    return { frame: f, yokeW: yokeW ? +yokeWeightAt(f).toFixed(3) : 0, on: yokeOn, chestWrist: chest(wl), chestElbow: chest(el), chestSho: chest(sh),
      wrist: { along_cm: +(al * RIG_UNIT_M * 100).toFixed(1), x_cm: +(rel.dot(X) * RIG_UNIT_M * 100).toFixed(1), n_cm: +(rel.dot(N) * RIG_UNIT_M * 100).toFixed(1), perp_cm: +(perp * RIG_UNIT_M * 100).toFixed(1) },
      elbowDeg: +elbow.toFixed(1), wristBendDeg: +bend.toFixed(1),
      forearmLocal: [v.dot(X), v.dot(S), v.dot(N)].map(x => +x.toFixed(3)),
      mLocal: [m.dot(X), m.dot(S), m.dot(N)].map(x => +x.toFixed(3)),
      pLocal: [p.dot(X), p.dot(S), p.dot(N)].map(x => +x.toFixed(3)),
      palmN: p.toArray().map(x => +x.toFixed(3)), handM: m.toArray().map(x => +x.toFixed(3)) };
  },
  // 3.15: 단계 키로 이동(마이 탭 드릴 바로가기) — 'takeback' · 'trophy' · 'drop' · 'contact' · 'finish' …
  gotoStageKey(key) {
    if (!key || !STAGES.length) return null;
    const want = String(key).toLowerCase();
    const alias = { takeback: ["takeback", "turn", "trophy"], trophy: ["trophy", "turn", "takeback", "drop"], load: ["trophy", "drop", "takeback", "turn"],
      drop: ["drop", "trophy", "takeback", "turn"], contact: ["contact"], impact: ["contact"], finish: ["finish", "contact"] };
    const list = alias[want] || [want];
    for (const k of list) {
      const i = STAGES.findIndex(s => s.key === k);
      if (i >= 0) { setStage(i); return { key: STAGES[i].key, idx: i, frame: STAGES[i].frame }; }
    }
    return null;
  },
  setSlowmo(on) {
    state.slowmo = !!on;
    if (slowmoBtn) { slowmoBtn.classList.toggle("on", state.slowmo); slowmoBtn.setAttribute("aria-pressed", state.slowmo ? "true" : "false"); }
    renderNow(); return state.slowmo;
  },
  play(on) { state.playing = !!on; if (!state.playing) holdLeft = 0; updateTransportUI(); return state.playing; },
  setSpeed(s) { state.speed = s; updateTransportUI(); renderNow(); return state.speed; },
  setShutter(on) { state.shutter = !!on; if (shutterBtn) { shutterBtn.classList.toggle("on", state.shutter); shutterBtn.textContent = state.shutter ? "◉ 180°" : "○ 180°"; } renderNow(); return state.shutter; },
  shutterInfo() { return state.shutterInfo; },
  resetUI() { state.lock = null; state.zoom = 1; state.panX = 0; state.panY = 0; state.el = 0.10; },
  setClean(on) {
    state.clean = !!on;
    const app = document.getElementById("app");
    if (app) app.classList.toggle("clean", state.clean);
    fitCamera(); renderNow();
    return state.clean;
  },
  setTime(t) { state.playing = false; setFrame(clampN(t * motion.fps)); renderNow(); return state.frame; },
  spline() {
    return { version: motion.meta.version, knots: motion.knots, knotFps: motion.knotFps, knotStepMs: motion.knotStepMs, order: motion.order,
      continuous: motion.continuous, fps: motion.fps, N: motion.N, duration: motion.duration, binaryBytes: motion.Y.byteLength,
      bytesPerKnot: motion.meta.buffer.floatsPerFrame * 4, virtualSubStepMs: motion.meta.virtual.subStepMs, virtualSubGridHz: motion.meta.virtual.subGridHz };
  },
  // v4.1: exact floating-point sample of the shipped C² evaluation (no rounding) — used by the 100 kHz C² proof
  sampleExact(t) {
    const tt = Math.max(0, Math.min(motion.duration, t));
    const fr = motion.sampleAtTime(tt);
    return { t: tt, head: fr.racket.head.slice(), wristR: [fr.pts[16].x, fr.pts[16].y, fr.pts[16].z],
      nose: [fr.pts[0].x, fr.pts[0].y, fr.pts[0].z],
      pelvis: [(fr.pts[23].x + fr.pts[24].x) / 2, (fr.pts[23].y + fr.pts[24].y) / 2, (fr.pts[23].z + fr.pts[24].z) / 2],
      shaft: fr.shaft.toArray(), normal: fr.face.toArray(), liftY: fr.liftY, ball: fr.ball.slice() };
  },
  // v4.1: JS-side C² check on the 100,000 Hz grid (0.01 ms) — racket head + wristR, computed in-browser from the shipped spline
  c2Grid(t0, t1, dtMs) {
    const dt = dtMs / 1000, n = Math.round((t1 - t0) / dt) + 1, M2 = RIG_UNIT_M;
    const chans = { head: [225, 226, 227], wristR: [48, 49, 50], wristL: [45, 46, 47] };   // v2.1: 왼손목(베이크 pts[15]) 포함
    const out = {};
    for (const name in chans) {
      const [cx, cy, cz] = chans[name];
      const P = new Float64Array(n * 3);
      for (let k = 0; k < n; k++) { const t = t0 + k * dt; P[k * 3] = motion.evalChannel(t, cx) * M2; P[k * 3 + 1] = motion.evalChannel(t, cy) * M2; P[k * 3 + 2] = motion.evalChannel(t, cz) * M2; }
      let angMax = 0, angSum = 0, angN = 0, angP95 = 0, aMax = 0, daMax = 0, spMax = 0;
      const angs = [];
      let vx = 0, vy = 0, vz = 0, px = 0, py = 0, pz = 0, ax = 0, ay = 0, az = 0, haveV = false;
      for (let k = 0; k < n; k++) {
        const x = P[k * 3], y = P[k * 3 + 1], z = P[k * 3 + 2];
        if (k > 0) {
          const nvx = (x - px) / dt, nvy = (y - py) / dt, nvz = (z - pz) / dt;
          const sp = Math.hypot(nvx, nvy, nvz); if (sp > spMax) spMax = sp;
          if (haveV) {
            const s0 = Math.hypot(vx, vy, vz);
            const dot = (vx * nvx + vy * nvy + vz * nvz) / (s0 * sp + 1e-12);
            const ang = Math.acos(Math.max(-1, Math.min(1, dot))) * 180 / Math.PI;
            if (s0 > 1 && sp > 1) { angs.push(ang); angSum += ang; angN++; if (ang > angMax) angMax = ang; }
            const nax = (nvx - vx) / dt, nay = (nvy - vy) / dt, naz = (nvz - vz) / dt;
            const am = Math.hypot(nax, nay, naz); if (am > aMax) aMax = am;
            if (k > 2) { const da = Math.hypot(nax - ax, nay - ay, naz - az); if (da > daMax) daMax = da; }
            ax = nax; ay = nay; az = naz;
          }
          vx = nvx; vy = nvy; vz = nvz; haveV = true;
        }
        px = x; py = y; pz = z;
      }
      angs.sort((a, b) => a - b);
      angP95 = angs.length ? angs[Math.floor(angs.length * 0.95)] : 0;
      out[name] = { samples: n, angMeanDeg: angN ? angSum / angN : 0, angP95Deg: angP95, angMaxDeg: angMax, accelMax_mps2: aMax, accelStepJumpMax_mps2: daMax, speedMax_mps: spMax };
    }
    return out;
  },
  // v4.1: camera framing continuity probe (continuous fit params along the 0.15× 60 fps schedule)
  camSeries(t0, t1, dtMs) {
    const dt = dtMs / 1000, out = [];
    for (let t = t0; t <= t1 + 1e-12; t += dt) { state.playing = false; state.frame = clampN(t * motion.fps); fitCamera(); out.push([state.camDist, state.camTarget.x, state.camTarget.y, state.camTarget.z]); }
    return out;
  },
  info() {
    return { stroke: currentStroke, ko: motion.meta.ko, en: motion.meta.en, fps: motion.fps, N: motion.N, duration: motion.duration,
      meta: motion.meta, keys: motion.keys, source: motion.meta.source, metrics: motion.meta.metrics,
      ball: motion.meta.ball, contactPoint: motion.meta.contactPoint, court: COURT_M, unitsPerMeter: U, rigUnitM: RIG_UNIT_M, floorY: groundY };
  },
  keyMetrics() { return motion.keys.map(k => { const i = Math.round(k.t * motion.fps); const p = poseMetrics(motion.frames[i]); return { name: k.name, t: k.t, frame: i, ...p }; }); },
  metrics(frame) { return poseMetrics(motion.sampleAtTime((frame === undefined ? state.frame : frame) / motion.fps)); },
  stageFrame(i) { return STAGES[i].frame; },
  // v3.1 그립 검증: 실제 렌더 상태(applyGripWrap 반영)에서 손가락 관절·손끝의 핸들 축 거리/중심선 반경 비교
  gripCheck(frame) {
    const f = Math.max(0, Math.min(motion.N, Math.round(frame === undefined ? state.frame : frame)));
    state.playing = false; state.frame = f; renderNow();
    const fr = motion.frames[f], rk = fr.racket;
    const S = new THREE.Vector3(rk.shaft[0], rk.shaft[1], rk.shaft[2]).normalize();
    const G = new THREE.Vector3(rk.grip[0], rk.grip[1], rk.grip[2]);
    const B = new THREE.Vector3(rk.butt[0], rk.butt[1], rk.butt[2]);
    const scale = DIM.racketScale;
    const throatMode = !!(motion.meta.leftGrip && motion.meta.leftGrip.mode === "throat");
    const handleR = (along) => racketRadiusAt(along, scale, throatMode);
    const meas = (p) => { const rel = p.clone().sub(B); const al = rel.dot(S); return { along: +al.toFixed(3), dist: +(rel.addScaledVector(S, -al).length()).toFixed(3), handleR: +handleR(al).toFixed(3) }; };
    const fingers = {}, fingerToAxis = {};
    let tipClear = { min: 1e9, max: -1e9 };
    for (const fn of Object.keys(rig.fingers || {})) {
      const F = rig.fingers[fn]; const out = {};
      const p3 = rig.bones[F.names[2]];
      const q3 = p3.getWorldQuaternion(new THREE.Quaternion());
      const tipDir = rig.fingerAim[F.names[2]].clone().applyQuaternion(q3).normalize();
      const tipPos = p3.getWorldPosition(new THREE.Vector3()).addScaledVector(tipDir, F.L[2]);
      const j3 = meas(p3.getWorldPosition(new THREE.Vector3())); const tp = meas(tipPos);
      const j2 = meas(rig.bones[F.names[1]].getWorldPosition(new THREE.Vector3()));
      out["02"] = j2; out["03"] = j3; out["tip"] = tp; out.rf = F.rf;
      out.clear03 = +(j3.dist - j3.handleR).toFixed(3);      // 손가락 중심선 여유(>= rf 근처면 밀착, <0 관통)
      out.clearTip = +(tp.dist - tp.handleR).toFixed(3);
      out.gapTipPad = +(tp.dist - tp.handleR - F.rf).toFixed(3);   // 패드 표면 기준 틈새(0≈밀착)
      fingers[fn] = out;
      fingerToAxis[F.names[2]] = j3.dist;
      tipClear.min = Math.min(tipClear.min, out.clearTip); tipClear.max = Math.max(tipClear.max, out.clearTip);
    }
    const wrist = rig.bones.hand_r.getWorldPosition(new THREE.Vector3());
    const wm = meas(wrist);
    return { frame: f, wristToAxis: wm.dist, wristAlongHandle: wm.along, fingerToAxis, fingers,
      tipClearMin: +tipClear.min.toFixed(3), tipClearMax: +tipClear.max.toFixed(3),
      buttCapAlong: +(B.clone().sub(G).dot(S)).toFixed(3), grip: rk.grip, head: rk.head, shaft: rk.shaft, normal: rk.normal };
  },
  // v2.1: 왼손 그립 검증(양손 백핸드) — 실제 렌더 상태(applyLeftGrip 후)에서 왼손 5손가락·손목·손바닥을 핸들 기준으로 잰다.
  gripCheckL(frame) {
    const f = Math.max(0, Math.min(motion.N, Math.round(frame === undefined ? state.frame : frame)));
    state.playing = false; state.frame = f; renderNow();
    const fr = motion.frames[f], rk = fr.racket;
    const S = new THREE.Vector3(rk.shaft[0], rk.shaft[1], rk.shaft[2]).normalize();
    const B = new THREE.Vector3(rk.butt[0], rk.butt[1], rk.butt[2]);
    const scale = DIM.racketScale;
    const throatMode = !!(motion.meta.leftGrip && motion.meta.leftGrip.mode === "throat");
    const handleR = (along) => racketRadiusAt(along, scale, throatMode);
    const meas = (p) => { const rel = p.clone().sub(B); const al = rel.dot(S); return { along: +al.toFixed(3), dist: +(rel.addScaledVector(S, -al).length()).toFixed(3), handleR: +handleR(al).toFixed(3) }; };
    const fingers = {};
    let tipClear = { min: 1e9, max: -1e9 }, gapAbsMax = 0;
    for (const fn of Object.keys(rig.fingersL || {})) {
      const F = rig.fingersL[fn]; const out = {};
      const p3 = rig.bones[F.names[2]];
      const q3 = p3.getWorldQuaternion(new THREE.Quaternion());
      const tipDir = rig.fingerAimL[F.names[2]].clone().applyQuaternion(q3).normalize();
      const tipPos = p3.getWorldPosition(new THREE.Vector3()).addScaledVector(tipDir, F.L[2]);
      const j3 = meas(p3.getWorldPosition(new THREE.Vector3())); const tp = meas(tipPos);
      const j2 = meas(rig.bones[F.names[1]].getWorldPosition(new THREE.Vector3()));
      out["02"] = j2; out["03"] = j3; out["tip"] = tp; out.rf = F.rf;
      out.clear03 = +(j3.dist - j3.handleR).toFixed(3);
      out.clearTip = +(tp.dist - tp.handleR).toFixed(3);
      out.gapTipPad = +(tp.dist - tp.handleR - F.rf).toFixed(3);
      fingers[fn] = out;
      tipClear.min = Math.min(tipClear.min, out.clearTip); tipClear.max = Math.max(tipClear.max, out.clearTip);
      gapAbsMax = Math.max(gapAbsMax, Math.abs(out.gapTipPad));
    }
    const wl = rig.bones.hand_l.getWorldPosition(new THREE.Vector3());
    const wr = rig.bones.hand_r.getWorldPosition(new THREE.Vector3());
    const wmL = meas(wl), wmR = meas(wr);
    const pg = palmGapOf("L", B, S), pgr = palmGapOf("R", B, S);
    // v2.1: 손바닥 중심(오른손 GRIP 모델과 동일: 손목 + m·0.09 + aG·0.02 + p·0.06) ↔ 핸들 축 거리
    const palmCenter = (side) => {
      const s = side.toLowerCase();
      const wp = (n) => rig.bones[n].getWorldPosition(new THREE.Vector3());
      const m = wp("middle_01_" + s).sub(wp("hand_" + s)).normalize();
      const a = wp("pinky_01_" + s).sub(wp("index_01_" + s)); a.addScaledVector(m, -a.dot(m)).normalize();
      const p = new THREE.Vector3().crossVectors(m, a).normalize();
      if (s === "l") p.negate();          // 왼손은 손잡이 리그의 거울상 — 교차곱 방향이 반대
      const aG = new THREE.Vector3().crossVectors(p, m).normalize();
      return wp("hand_" + s).addScaledVector(m, 0.09).addScaledVector(aG, 0.02).addScaledVector(p, 0.06);
    };
    const pcL = meas(palmCenter("L")), pcR = meas(palmCenter("R"));
    const relL = wl.clone().sub(B); relL.addScaledVector(S, -relL.dot(S));
    const relR = wr.clone().sub(B); relR.addScaledVector(S, -relR.dot(S));
    return { frame: f, wristToAxis: wmL.dist, wristAlongHandle: wmL.along, wristRToAxis: wmR.dist, wristR_along: wmR.along,
      alongDiff: +(wmL.along - wmR.along).toFixed(3), wristSep: +wl.distanceTo(wr).toFixed(4),
      azDeltaDeg: +(Math.atan2(new THREE.Vector3().crossVectors(relL, relR).dot(S), relL.dot(relR)) * 180 / Math.PI).toFixed(1),
      palmCenterToAxisL: pcL.dist, palmCenterAlongL: pcL.along, palmCenterToAxisR: pcR.dist, palmCenterAlongR: pcR.along,
      palmGapL_min: +pg.min.toFixed(4), palmGapL_minAbs: +pg.minAbs.toFixed(4), palmGapR_min: +pgr.min.toFixed(4),
      fingers, tipClearMin: +tipClear.min.toFixed(3), tipClearMax: +tipClear.max.toFixed(3), padGapAbsMax: +gapAbsMax.toFixed(4) };
  },
  // 3.12.1: 왼손 목(요크) 랩 관통 검사 — 손가락 관절(01/02/03)·손끝·손바닥 중심을 "그 손가락이 감싸는 V자 목 팔"의
  //   중심선(racketArmAt)까지 거리로 재서 (팔 반지름 + 손가락 반지름) 대비 여유(clear > 0 = 관통 없음)를 돌려준다.
  //   (gripCheckL 의 handleR 은 목 엔벨롭(축→팔 바깥면) 기준이라 한쪽 팔을 감는 throat 랩에는 관통을 과대평가한다.)
  gripCheckLThroat(frame) {
    const f = Math.max(0, Math.min(motion.N, Math.round(frame === undefined ? state.frame : frame)));
    state.playing = false; state.frame = f; renderNow();
    const fr = motion.frames[f], rk = fr.racket;
    const S = new THREE.Vector3(rk.shaft[0], rk.shaft[1], rk.shaft[2]).normalize();
    const B = new THREE.Vector3(rk.butt[0], rk.butt[1], rk.butt[2]);
    const Nk = new THREE.Vector3(rk.normal[0], rk.normal[1], rk.normal[2]);
    const Xk = new THREE.Vector3().crossVectors(S, Nk).normalize();
    const scale = DIM.racketScale;
    const R = RACKET_DIM;
    const throatMode = !!(motion.meta.leftGrip && motion.meta.leftGrip.mode === "throat");
    const meas = (p, rf) => {
      const rel = p.clone().sub(B); const al = rel.dot(S); const localY = al / scale;
      const perpV = rel.clone().addScaledVector(S, -al);
      if (localY >= R.collarEnd && localY <= R.armY1) {   // 3.12.1: throat 모드/ik 모드 모두 V자 목 구간은 목 팔 기준
        const a = racketArmAt(localY);
        const side = rel.dot(Xk) >= 0 ? 1 : -1;
        const c = B.clone().addScaledVector(S, al).addScaledVector(Xk, side * a.x * scale);
        const d = p.distanceTo(c) - (a.r + rf) * scale;
        return { along: +al.toFixed(3), clear: +d.toFixed(4), ref: "arm", armX: +(a.x * scale).toFixed(4), armR: +(a.r * scale).toFixed(4) };
      }
      const hr = racketRadiusAt(al, scale, throatMode);
      return { along: +al.toFixed(3), clear: +(perpV.length() - hr - rf).toFixed(4), ref: "axis", armX: 0, armR: +hr.toFixed(4) };
    };
    const fingers = {}; let clearMin = 1e9, clearMax = -1e9, argmin = null;
    for (const fn of Object.keys(rig.fingersL || {})) {
      const F = rig.fingersL[fn]; const out = { rf: F.rf };
      for (let k = 0; k < 3; k++) {
        out["0" + (k + 1)] = meas(rig.bones[F.names[k]].getWorldPosition(new THREE.Vector3()), F.rf);
      }
      const p3 = rig.bones[F.names[2]];
      const q3 = p3.getWorldQuaternion(new THREE.Quaternion());
      const tipDir = rig.fingerAimL[F.names[2]].clone().applyQuaternion(q3).normalize();
      const tipPos = p3.getWorldPosition(new THREE.Vector3()).addScaledVector(tipDir, F.L[2]);
      out.tip = meas(tipPos, F.rf);
      for (const k of ["01", "02", "03", "tip"]) {
        if (out[k].clear < clearMin) { clearMin = out[k].clear; argmin = fn + "." + k; }
        if (out[k].clear > clearMax) clearMax = out[k].clear;
      }
      fingers[fn] = out;
    }
    // 손바닥 중심(손목 + m·0.09 + aG·0.02 + p·0.06, 왼손 rf=0) — 관통 검사는 손가락과 동일 기준
    const wp = (n) => rig.bones[n].getWorldPosition(new THREE.Vector3());
    const m = wp("middle_01_l").sub(wp("hand_l")).normalize();
    const a = wp("pinky_01_l").sub(wp("index_01_l")); a.addScaledVector(m, -a.dot(m)).normalize();
    const p = new THREE.Vector3().crossVectors(m, a).normalize(); p.negate();
    const aG = new THREE.Vector3().crossVectors(p, m).normalize();
    const palmC = wp("hand_l").addScaledVector(m, 0.09).addScaledVector(aG, 0.02).addScaledVector(p, 0.06);
    const palm = meas(palmC, 0);
    const wl = wp("hand_l");
    return { frame: f, mode: throatMode ? "throat" : "ik", wrist: meas(wl, 0), palm, clearMin: +clearMin.toFixed(4), clearMax: +clearMax.toFixed(4), argmin, fingers };
  },
  // v2.1: 프레임 구간 왼손-핸들 시계열(긴 구간 검증용) — 렌더된 리그의 손목·팔꿈치 본 위치를 잰다
  leftHandSeries(lo, hi, step) {
    lo = lo === undefined ? 0 : lo; hi = hi === undefined ? motion.N : hi; step = step || 10;
    const rows = [];
    for (let f = lo; f <= hi; f += step) {
      const ff = Math.max(0, Math.min(motion.N, Math.round(f)));
      state.playing = false; state.frame = ff; renderNow();
      const fr = motion.frames[ff], rk = fr.racket;
      const S = new THREE.Vector3(rk.shaft[0], rk.shaft[1], rk.shaft[2]).normalize();
      const B = new THREE.Vector3(rk.butt[0], rk.butt[1], rk.butt[2]);
      const wl = rig.bones.hand_l.getWorldPosition(new THREE.Vector3());
      const wr = rig.bones.hand_r.getWorldPosition(new THREE.Vector3());
      const elL = rig.bones.lowerarm_l.getWorldPosition(new THREE.Vector3());
      const elR = rig.bones.lowerarm_r.getWorldPosition(new THREE.Vector3());
      const enL = rig.bones.upperarm_l.getWorldPosition(new THREE.Vector3()).sub(elL).normalize();
      const wrnL = wl.clone().sub(elL).normalize();
      const elbowL = Math.acos(Math.max(-1, Math.min(1, enL.dot(wrnL)))) * 180 / Math.PI;
      const relL = wl.clone().sub(B); const aL = relL.dot(S); relL.addScaledVector(S, -aL);
      const relR = wr.clone().sub(B); const aR = relR.dot(S); relR.addScaledVector(S, -aR);
      rows.push({ f: ff, perpL: +(relL.length() * 44.072).toFixed(2), alongL: +(aL * 44.072).toFixed(2), alongDiff: +((aL - aR) * 44.072).toFixed(2),
        wristSep: +(wl.distanceTo(wr) * 44.072).toFixed(2), elbowL: +elbowL.toFixed(1), wristL: wl.toArray().map(v => +(v * 44.072).toFixed(1)),
        elbowLPos: elL.toArray().map(v => +(v * 44.072).toFixed(1)), shoLPos: rig.bones.upperarm_l.getWorldPosition(new THREE.Vector3()).toArray().map(v => +(v * 44.072).toFixed(1)) });
    }
    return rows;
  },
  // v2.2: 왼손 프레임(손목 비틀림·굽힘·손바닥 법선) — 렌더된 리그의 hand_l 본에서 직접
  handFrameL(frame) {
    const f = Math.max(0, Math.min(motion.N, Math.round(frame === undefined ? state.frame : frame)));
    state.playing = false; state.frame = f; renderNow();
    const bp = n => rig.bones[n].getWorldPosition(new THREE.Vector3());
    const wr = bp("hand_l"), el = bp("lowerarm_l");
    const m = bp("middle_01_l").sub(wr).normalize();
    const a = bp("pinky_01_l").sub(bp("index_01_l")); a.addScaledVector(m, -a.dot(m)).normalize();
    const p = new THREE.Vector3().crossVectors(m, a).normalize().negate();      // 왼손 거울상
    const v = wr.clone().sub(el).normalize();                                    // 전완 방향(팔꿈치→손목)
    const bend = Math.acos(Math.max(-1, Math.min(1, m.dot(v)))) * 180 / Math.PI;
    const q = rig.bones.hand_l.getWorldQuaternion(new THREE.Quaternion());
    return { q: [q.x, q.y, q.z, q.w], forearmDir: [v.x, v.y, v.z], palmNormal: [p.x, p.y, p.z],
      handDir: [m.x, m.y, m.z], wristBendDeg: +bend.toFixed(2) };
  },
  debugBones(frame) {
    const f = Math.max(0, Math.min(motion.N, Math.round(frame === undefined ? state.frame : frame)));
    const fr = motion.frames[f];
    applyPose(rig, fr.nominal.pts, fr.nominal.frame);
    applyRightHand(rig, fr.hand);
    const out = {};
    for (const n of ["pelvis", "spine_01", "spine_02", "spine_03", "clavicle_l", "clavicle_r", "upperarm_l", "upperarm_r", "neck_01", "head", "hand_r"]) {
      if (rig.bones[n]) { const p = rig.bones[n].getWorldPosition(new THREE.Vector3()); out[n] = [+p.x.toFixed(3), +p.y.toFixed(3), +p.z.toFixed(3)]; }
    }
    out._midSho = [+((fr.nominal.pts[11].x + fr.nominal.pts[12].x) / 2).toFixed(3), +((fr.nominal.pts[11].y + fr.nominal.pts[12].y) / 2).toFixed(3), +((fr.nominal.pts[11].z + fr.nominal.pts[12].z) / 2).toFixed(3)];
    out._shoL = fr.nominal.pts[11]; out._shoR = fr.nominal.pts[12]; out._hips = fr.nominal.pts[23];
    return out;
  },
  raw(f) {
    const i = Math.max(0, Math.min(motion.N, Math.round(f === undefined ? state.frame : f)));
    const fr = motion.frames[i], n = fr.nominal;
    return { idx: i, frame: n.frame, hand: { m: fr.hand.m, p: fr.hand.p }, shaft: fr.racket.shaft, face: fr.racket.normal,
      shoL: n.pts[11], shoR: n.pts[12], elR: n.pts[14], wrR: n.pts[16], racket: fr.racket, bakedHand: fr.hand, sock: fr.socket,
      nominalPts: n.pts, pts: fr.pts, liftY: fr.liftY, ballHeld: fr.ballHeld, tipL: fr.tipL, tipR: fr.tipR };
  },
  // v3.3: 오른손목 편차(dev)·굴곡(flex) 프로필 — READY/FINISH 클램프 동일성 확인용
  wristProfile(lo, hi, step) {
    lo = lo === undefined ? 0 : lo; hi = hi === undefined ? motion.N : hi; step = step || 1;
    const out = [];
    for (let f = lo; f <= hi; f += step) {
      const fr = motion.frames[Math.max(0, Math.min(motion.N, Math.round(f)))];
      const m = new THREE.Vector3(fr.hand.m[0], fr.hand.m[1], fr.hand.m[2]).normalize();
      const p0 = new THREE.Vector3(fr.hand.p[0], fr.hand.p[1], fr.hand.p[2]);
      const p = p0.addScaledVector(m, -p0.dot(m)).normalize();
      const z = new THREE.Vector3().crossVectors(m, p).normalize();
      const el = new THREE.Vector3(fr.pts[14].x, fr.pts[14].y, fr.pts[14].z), wr = new THREE.Vector3(fr.pts[16].x, fr.pts[16].y, fr.pts[16].z);
      const fd = el.sub(wr).normalize();
      const dev = Math.atan2(fd.dot(z), Math.hypot(fd.dot(m), fd.dot(p))) / D2R;
      const flex = Math.atan2(-fd.dot(p), Math.hypot(fd.dot(m), fd.dot(z))) / D2R;
      const S = new THREE.Vector3(fr.racket.shaft[0], fr.racket.shaft[1], fr.racket.shaft[2]).normalize();
      out.push({ f, dev: +dev.toFixed(1), flex: +flex.toFixed(1), fwdTilt: +(Math.atan2(S.x, S.y) / D2R).toFixed(1), tiltFromVert: +(Math.acos(Math.max(-1, Math.min(1, S.y))) / D2R).toFixed(1) });
    }
    return out;
  },
  // v4.0: 라켓(샤프트·후프) ↔ 스킨 메시 최소 거리. 코어(몸통·머리·다리·오른팔/어깨·왼 위팔) / 왼손·왼 전완(READY에서 라켓목을 잡는 손 — 의도된 접촉) / 오른 전완 분리 보고
  clipCheck(lo, hi, step) {
    lo = lo === undefined ? 100 : lo; hi = hi === undefined ? 150 : hi; step = step || 1;
    let sm = null; rig.group.traverse(o => { if (o.isSkinnedMesh) sm = o; });
    const g = sm.geometry, pos = g.attributes.position, J = g.attributes.skinIndex, W = g.attributes.skinWeight;
    const bones = sm.skeleton.bones;
    const coreSet = new Set(["pelvis", "spine_01", "spine_02", "spine_03", "neck_01", "head", "thigh_l", "thigh_r", "calf_l", "calf_r", "clavicle_l", "clavicle_r", "upperarm_l", "upperarm_r"]);
    const leftHandSet = new Set(["lowerarm_l", "hand_l"]);
    const coreIdx = [], foreIdx = [], handLIdx = [];
    for (let i = 0; i < pos.count; i++) {
      let bi = 0, bw = 0;
      for (let k = 0; k < 4; k++) { const w = W.getComponent(i, k); if (w > bw) { bw = w; bi = J.getComponent(i, k); } }
      const nm = bones[bi] ? bones[bi].name : "";
      if (nm === "lowerarm_r") { if (i % 2 === 0) foreIdx.push(i); continue; }
      if (leftHandSet.has(nm)) { if (i % 2 === 0) handLIdx.push(i); continue; }
      if (!coreSet.has(nm)) continue;
      const st = nm === "head" ? 8 : (nm === "spine_03" ? 3 : 2);
      if (i % st === 0) coreIdx.push(i);
    }
    const v = new THREE.Vector3();
    const collect = (idx) => { const pts = []; for (const i of idx) { sm.applyBoneTransform(i, v.fromBufferAttribute(pos, i)); v.applyMatrix4(sm.matrixWorld); pts.push(v.x, v.y, v.z); } return pts; };
    const out = { range: [lo, hi], minBody: 1e9, minBodyFrame: -1, minBodyPart: null, minFore: 1e9, minForeFrame: -1, minHandL: 1e9, minHandLFrame: -1, frames: [] };
    for (let f = lo; f <= hi; f += step) {
      state.playing = false; state.frame = f; renderNow();
      const fr = motion.frames[f], rk = fr.racket;
      const B = new THREE.Vector3(rk.butt[0], rk.butt[1], rk.butt[2]);
      const S = new THREE.Vector3(rk.shaft[0], rk.shaft[1], rk.shaft[2]).normalize();
      const N = new THREE.Vector3(rk.normal[0], rk.normal[1], rk.normal[2]);
      N.addScaledVector(S, -N.dot(S)).normalize();
      const X = new THREE.Vector3().crossVectors(S, N).normalize();
      const sc = DIM.racketScale;
      const headC = B.clone().addScaledVector(S, 0.86 * sc);
      const samples = [];
      for (const t of [0.46, 0.54, 0.62, 0.70]) samples.push(["shaft", B.clone().addScaledVector(S, t * sc)]);
      const RX = 0.185 * sc, RY = 0.185 * 1.35 * sc;
      for (let a = 0; a < 16; a++) { const th = a / 16 * Math.PI * 2; samples.push(["hoop", headC.clone().addScaledVector(X, RX * Math.cos(th)).addScaledVector(S, RY * Math.sin(th))]); }
      samples.push(["hoop", headC.clone()]);
      const body = collect(coreIdx), fore = collect(foreIdx), handL = collect(handLIdx);
      let mb = 1e9, mbf = "", mfo = 1e9, mhl = 1e9;
      for (const [tag, p] of samples) {
        for (let i = 0; i < body.length; i += 3) { const d = Math.hypot(p.x - body[i], p.y - body[i + 1], p.z - body[i + 2]); if (d < mb) { mb = d; mbf = tag; } }
        for (let i = 0; i < fore.length; i += 3) { const d = Math.hypot(p.x - fore[i], p.y - fore[i + 1], p.z - fore[i + 2]); if (d < mfo) mfo = d; }
        for (let i = 0; i < handL.length; i += 3) { const d = Math.hypot(p.x - handL[i], p.y - handL[i + 1], p.z - handL[i + 2]); if (d < mhl) mhl = d; }
      }
      if (mb < out.minBody) { out.minBody = mb; out.minBodyFrame = f; out.minBodyPart = mbf; }
      if (mfo < out.minFore) { out.minFore = mfo; out.minForeFrame = f; }
      if (mhl < out.minHandL) { out.minHandL = mhl; out.minHandLFrame = f; }
      out.frames.push({ f, body: +mb.toFixed(4), fore: +mfo.toFixed(4), handL: +mhl.toFixed(4) });
    }
    out.minBody = +out.minBody.toFixed(4); out.minFore = +out.minFore.toFixed(4); out.minHandL = +out.minHandL.toFixed(4);
    out.minBody_m = +(out.minBody * RIG_UNIT_M).toFixed(4); out.minFore_m = +(out.minFore * RIG_UNIT_M).toFixed(4); out.minHandL_m = +(out.minHandL * RIG_UNIT_M).toFixed(4);
    return out;
  },
  // v2.1: 왼팔(전완→손) 메시 ↔ 코어(몸통·머리·다리·상완) 메시 최소 거리 — 반대팔 카운터밸런스·양손 그립에서 몸통 관통 없음 확인
  leftArmClip(lo, hi, step) {
    lo = lo === undefined ? 0 : lo; hi = hi === undefined ? motion.N : hi; step = step || 10;
    let sm = null; rig.group.traverse(o => { if (o.isSkinnedMesh) sm = o; });
    const g = sm.geometry, pos = g.attributes.position, J = g.attributes.skinIndex, W = g.attributes.skinWeight;
    const bones = sm.skeleton.bones;
    const coreSet = new Set(["pelvis", "spine_01", "spine_02", "spine_03", "neck_01", "head", "thigh_l", "thigh_r", "calf_l", "calf_r", "clavicle_l", "clavicle_r", "upperarm_l", "upperarm_r"]);
    const armSet = new Set(["lowerarm_l", "hand_l", "index_01_l", "index_02_l", "index_03_l", "middle_01_l", "middle_03_l", "ring_01_l", "pinky_01_l", "thumb_01_l", "thumb_03_l"]);
    const coreIdx = [], armIdx = [];
    for (let i = 0; i < pos.count; i++) {
      let bi = 0, bw = 0;
      for (let k = 0; k < 4; k++) { const w = W.getComponent(i, k); if (w > bw) { bw = w; bi = J.getComponent(i, k); } }
      const nm = bones[bi] ? bones[bi].name : "";
      if (coreSet.has(nm)) { const st = nm === "head" ? 8 : (nm === "spine_03" ? 3 : 2); if (i % st === 0) coreIdx.push(i); }
      else if (armSet.has(nm) && i % 2 === 0) armIdx.push(i);
    }
    const v = new THREE.Vector3();
    const collect = (idx) => { const pts = []; for (const i of idx) { sm.applyBoneTransform(i, v.fromBufferAttribute(pos, i)); v.applyMatrix4(sm.matrixWorld); pts.push(v.x, v.y, v.z); } return pts; };
    const out = { range: [lo, hi], min: 1e9, minFrame: -1, frames: [] };
    for (let f = lo; f <= hi; f += step) {
      state.playing = false; state.frame = f; renderNow();
      const body = collect(coreIdx), arm = collect(armIdx);
      let mb = 1e9;
      for (let i = 0; i < arm.length; i += 3) for (let j = 0; j < body.length; j += 3) {
        const d = Math.hypot(arm[i] - body[j], arm[i + 1] - body[j + 1], arm[i + 2] - body[j + 2]);
        if (d < mb) mb = d;
      }
      out.frames.push({ f, d: +mb.toFixed(4) });
      if (mb < out.min) { out.min = mb; out.minFrame = f; }
    }
    out.min = +out.min.toFixed(4); out.min_m = +(out.min * RIG_UNIT_M).toFixed(4);
    return out;
  },
  compare(frame) {
    // v4.1: accepts a floating-point virtual frame (0.01 ms steps) — exact spline evaluation, no rounding
    const f = Math.max(0, Math.min(motion.N, frame === undefined ? state.frame : frame));
    const fr = motion.sampleFrame(f);
    const nm = fr.nominal.pts, ac = fr.pts;
    const out = {};
    for (const k of [0, 8, 11, 12, 13, 14, 15, 16, 19, 20, 23, 24, 25, 26, 27, 28, 31, 32]) {
      out[k] = { nom: [nm[k].x, nm[k].y, nm[k].z].map(v => +v.toFixed(3)), act: [ac[k].x, ac[k].y, ac[k].z].map(v => +v.toFixed(3)) };
    }
    return { frame: f, wristR_actual: fr.wristR, racket: fr.racket, hand: fr.hand, joints: out };
  },
  footAt(frame) {
    const fr = motion.frames[Math.max(0, Math.min(motion.N, Math.round(frame === undefined ? state.frame : frame)))];
    return { tipL: fr.tipL, tipR: fr.tipR, heelL: fr.pts[29], heelR: fr.pts[30], soleMin: fr.soleMin, soleStats: fr.soleStats, liftY: fr.liftY, groundY,
      tipLRel: +(fr.tipL[1] - groundY).toFixed(4), tipRRel: +(fr.tipR[1] - groundY).toFixed(4),
      baselineX: 0, centerMarkZ: 0,
      leftX: fr.tipL[0], rightX: fr.tipR[0],
      leftInsideCm: fr.tipL[0] * 100 * RIG_UNIT_M, rightInsideCm: fr.tipR[0] * 100 * RIG_UNIT_M };
  },
  soleAll() {
    const out = { minAll: 1e9, minFrame: -1, minSide: null, belowZero: 0, liftMax: 0, worst: null, stages: {} };
    for (const fr of motion.frames) {
      const s = fr.soleStats, keys = { "L.min": s.L.min, "R.min": s.R.min, "L.toe": s.L.toe, "R.toe": s.R.toe, "L.heel": s.L.heel, "R.heel": s.R.heel };
      for (const k in keys) {
        if (keys[k] < out.minAll) { out.minAll = keys[k]; out.minFrame = fr.idx; out.minSide = k; }
        if (keys[k] < -1e-4) out.belowZero++;
      }
      out.liftMax = Math.max(out.liftMax, fr.liftY || 0);
    }
    for (const k of ["ready", "takeback", "contact", "finish"]) {
      const f = motion.meta.stages[k]; if (f === undefined) continue; const fr = motion.frames[f];
      out.stages[k] = { frame: f, soleL: fr.soleStats.L, soleR: fr.soleStats.R, lift: +fr.liftY.toFixed(4) };
    }
    out.minAll = +out.minAll.toFixed(4); out.liftMax = +out.liftMax.toFixed(4);
    return out;
  },
  court() {
    const C = COURT_M;
    return { baselineX: 0, centerMarkZ: 0, baselineWidthM: C.baselineW, baselineZ: [-C.doublesHalf * U, C.doublesHalf * U],
      deuceSidelineZ: C.singlesHalf * U, deuceSidelineZ_m: C.singlesHalf, deuceSidelineX: [0, C.halfLen * U],
      singlesHalfM: C.singlesHalf, doublesHalfM: C.doublesHalf, halfLenM: C.halfLen, serviceLineX_m: C.serviceFromBaseline,
      unitsPerMeter: U };
  },
  // v3.11: 방송형 비주얼 업그레이드 진단 — 매트 PBR 바디·프레넬 림·조명·라켓 글로우·코트 표면·접지 그림자·카메라 여유/오빗
  visual() {
    const hex = (c) => "#" + (c && c.getHexString ? c.getHexString() : "000000");
    return {
      body: bodyMat ? {
        type: bodyMat.type, color: hex(bodyMat.color), roughness: bodyMat.roughness, metalness: bodyMat.metalness,
        emissive: hex(bodyMat.emissive), wireframe: !!bodyMat.wireframe, transparent: !!bodyMat.transparent, opacity: bodyMat.opacity,
        rim: bodyMat.userData && bodyMat.userData.rim ? {
          color: hex(bodyMat.userData.rim.uRimColor.value), strength: bodyMat.userData.rim.uRimStrength.value,
          power: bodyMat.userData.rim.uRimPower.value, patched: typeof bodyMat.onBeforeCompile === "function"
        } : null,
        look: bodyMat.userData && bodyMat.userData.look ? { ...bodyMat.userData.look } : null
      } : null,
      lights: scene ? scene.children.filter(o => o.isLight).map(l => ({ type: l.type, color: hex(l.color), intensity: l.intensity, position: l.position.toArray().map(v => +v.toFixed(2)) })) : [],
      racketGlow: racket && racket.userData && racket.userData.glow ? { ...racket.userData.glow } : null,
      shadow: shadowMesh ? { opacity: +shadowMesh.material.opacity.toFixed(3), scale: +shadowMesh.scale.x.toFixed(3), look: shadowMesh.userData.look ? { ...shadowMesh.userData.look } : null } : null,
      court: { surfaceOpacity: COURT_SURFACE.opacity, alleyOpacity: COURT_SURFACE.alleyOpacity, gridOpacity: COURT_SURFACE.gridOpacity },
      cam: { margin: CAM_MARGIN, orbitSweepDeg: ORBIT_SWEEP_DEG, orbitActive: orbitActive(), orbitDeg: +(state.orbitDeg || 0).toFixed(3),
        camAzDeg: state.camAzDeg === null ? null : +state.camAzDeg.toFixed(3), standalone: !EMBED, align: !!state.alignCfg }
    };
  },
  // v4.3: 서브 런타임 뷰 보정(serveViewAt)이 적용된 프레임 — 렌더에 실제로 쓰이는 값(검증용)
  viewFrame(f) {
    const ff = Math.max(0, Math.min(motion.N, f === undefined ? state.frame : f));
    const fr = currentStroke === "serve" ? serveViewAt(ff) : motion.sampleAtTime(ff / motion.fps);
    const lift = fr.liftY || 0;
    const W = (i) => { if (i <= 22) { const q = fr.nominalPts[i]; return [q.x, q.y + lift, q.z]; } const p = fr.pts[i]; return [p.x, p.y, p.z]; };
    return { frame: ff, t: ff / motion.fps, racket: JSON.parse(JSON.stringify(fr.racket)), hand: JSON.parse(JSON.stringify(fr.hand)),
      ball: fr.ball.slice(), shaft: fr.shaft.toArray(), face: fr.face.toArray(), liftY: lift,
      world: { 11: W(11), 12: W(12), 13: W(13), 14: W(14), 15: W(15), 16: W(16), 17: W(17), 18: W(18), 19: W(19), 20: W(20), 21: W(21), 22: W(22), 27: W(27), 28: W(28) },
      srv: { hold: SRV.hold, finish: SRV.finish, bells: SRV.smooth.bells, sigma: +srvSmoothSigma(ff / motion.fps).toFixed(5), warpS: +srvFinishWarp(ff / motion.fps).toFixed(4) } };
  },
  // 3.13.1: 서브 토스 — 왼손 손바닥·공 접촉 및 공·손 ↔ 라켓 관통 계측 (렌더된 리그 + 스킨 메시, rig 단위)
  serveTossCheck(frame) {
    const f = Math.max(0, Math.min(motion.N, Math.round(frame === undefined ? state.frame : frame)));
    state.playing = false; state.frame = f; renderNow();
    const bp = n => rig.bones[n].getWorldPosition(new THREE.Vector3());
    const wr = bp("hand_l"), el = bp("lowerarm_l"), sh = bp("upperarm_l");
    const m = bp("middle_01_l").sub(wr).normalize();
    const a = bp("pinky_01_l").sub(bp("index_01_l")); a.addScaledVector(m, -a.dot(m)).normalize();
    const p = new THREE.Vector3().crossVectors(m, a).normalize().negate();
    const aG = new THREE.Vector3().crossVectors(p, m).normalize();
    const palmC = wr.clone().addScaledVector(m, 0.09).addScaledVector(aG, 0.02).addScaledVector(p, 0.06);
    const vf = serveViewAt(f);
    const ball = new THREE.Vector3(vf.ball[0], vf.ball[1], vf.ball[2]);
    const rel = ball.clone().sub(palmC);
    const elb = Math.acos(Math.max(-1, Math.min(1, sh.clone().sub(el).normalize().dot(wr.clone().sub(el).normalize())))) / D2R;
    const bend = Math.acos(Math.max(-1, Math.min(1, m.dot(wr.clone().sub(el).normalize())))) / D2R;
    // 라켓 표본 (핸들~목 엔벨롭 원통 + 후프 링)
    const B = new THREE.Vector3(vf.racket.butt[0], vf.racket.butt[1], vf.racket.butt[2]);
    const S = new THREE.Vector3(vf.racket.shaft[0], vf.racket.shaft[1], vf.racket.shaft[2]).normalize();
    const N = new THREE.Vector3(vf.racket.normal[0], vf.racket.normal[1], vf.racket.normal[2]);
    N.addScaledVector(S, -N.dot(S)).normalize();
    const X = new THREE.Vector3().crossVectors(S, N).normalize();
    const sc = DIM.racketScale;
    const samples = [];
    for (let y = 0.01; y <= Math.min(0.36, RACKET_DIM.armY1); y += 0.02) {     // 핸들·칼라
      const al = y * sc; samples.push([B.clone().addScaledVector(S, al), racketRadiusAt(al, sc, false)]);
    }
    for (let y = RACKET_DIM.collarEnd; y <= RACKET_DIM.armY1 + 0.001; y += 0.02) {   // V자 목 두 팔(각각 원통)
      const al = y * sc; const arm = racketArmAt(y);
      for (const sg of [-1, 1]) samples.push([B.clone().addScaledVector(S, al).addScaledVector(X, sg * arm.x * sc), arm.r * sc]);
    }
    const cy = RACKET_DIM.hoopCY * sc, RX = RACKET_DIM.hoopRX * sc, RY = RACKET_DIM.hoopRY * sc, tube = RACKET_DIM.tube * sc;
    for (let i = 0; i < 40; i++) { const th = i / 40 * Math.PI * 2; samples.push([B.clone().addScaledVector(S, cy + RY * Math.sin(th)).addScaledVector(X, RX * Math.cos(th)), tube]); }
    for (let i = 0; i < 12; i++) { const u = (i + 0.5) / 12; samples.push([B.clone().addScaledVector(S, RACKET_DIM.bridgeY * sc).addScaledVector(X, (u * 2 - 1) * RACKET_DIM.bridgeHalf * sc), RACKET_DIM.bridgeR * sc]); }
    let ballRk = 1e9;
    for (const [c, r] of samples) ballRk = Math.min(ballRk, ball.distanceTo(c) - r - 0.082);
    // 스킨 정점 (왼손 5손가락 + hand_l)
    let sm = null; rig.group.traverse(o => { if (o.isSkinnedMesh) sm = o; });
    const g = sm.geometry, pos = g.attributes.position, J = g.attributes.skinIndex, W = g.attributes.skinWeight, bones = sm.skeleton.bones;
    const v = new THREE.Vector3();
    let dmin = 1e9, dorsMin = 1e9, palmMin = 1e9, handRk = 1e9, palmSideMin = 1e9;
    const re = /^(hand_l|(index|middle|ring|pinky|thumb)_0[123]_l)$/;
    for (let i = 0; i < pos.count; i++) {
      let bi = 0, bw = 0;
      for (let k = 0; k < 4; k++) { const w = W.getComponent(i, k); if (w > bw) { bw = w; bi = J.getComponent(i, k); } }
      const nm = bones[bi] ? bones[bi].name : "";
      if (!re.test(nm)) continue;
      sm.applyBoneTransform(i, v.fromBufferAttribute(pos, i)); v.applyMatrix4(sm.matrixWorld);
      const d = v.distanceTo(ball);
      if (d < dmin) dmin = d;
      const side = v.clone().sub(palmC).dot(p);
      if (side >= 0) { palmMin = Math.min(palmMin, d); if (v.clone().sub(palmC).dot(m) < 0.12) palmSideMin = Math.min(palmSideMin, d); } else dorsMin = Math.min(dorsMin, d);
      for (const [c, r] of samples) { const dd = v.distanceTo(c) - r; if (dd < handRk) handRk = dd; }
    }
    return { frame: f, palmUp: +p.y.toFixed(3), palm: p.toArray().map(x => +x.toFixed(3)), handDir: m.toArray().map(x => +x.toFixed(3)),
      ball: ball.toArray().map(x => +x.toFixed(3)), wrist: wr.toArray().map(x => +x.toFixed(3)),
      ballRelPalmP_cm: +(rel.dot(p) * RIG_UNIT_M * 100).toFixed(2), ballRelPalmM_cm: +(rel.dot(m) * RIG_UNIT_M * 100).toFixed(2),
      ballSkinGap_cm: +((dmin - 0.082) * RIG_UNIT_M * 100).toFixed(2), palmSideGap_cm: +((palmMin - 0.082) * RIG_UNIT_M * 100).toFixed(2), dorsalGap_cm: +((dorsMin - 0.082) * RIG_UNIT_M * 100).toFixed(2),
      uprightPalmGap_cm: +((palmSideMin - 0.082) * RIG_UNIT_M * 100).toFixed(2),
      ballToRacket_cm: +(ballRk * RIG_UNIT_M * 100).toFixed(2), handToRacket_cm: +(handRk * RIG_UNIT_M * 100).toFixed(2),
      elbowDeg: +elb.toFixed(1), wristBendDeg: +bend.toFixed(1) };
  },
  state() {
    const i = stageIndexForFrame(state.frame);
    const fr = motion ? (currentStroke === "serve" ? serveViewAt(state.frame) : motion.sampleAtTime(state.frame / motion.fps)) : null;
    return {
      frame: state.frame, t: state.frame / (motion ? motion.fps : 1000), virtualFrame: state.frame, stage: i, stageKey: STAGES[i].key, az: state.az / D2R, el: state.el,
      zoom: state.zoom, camDist: state.camDist, camTarget: state.camTarget.toArray(), mirror: state.mirror,
      orbitDeg: +(state.orbitDeg || 0).toFixed(3), orbitSweepDeg: ORBIT_SWEEP_DEG, camMargin: CAM_MARGIN,
      camAzDeg: state.camAzDeg === null ? null : +state.camAzDeg.toFixed(3), standalone: !EMBED, align: !!state.alignCfg,
      size: state.size, playing: state.playing, speed: state.speed, fps: motion ? motion.fps : null, N: motion ? motion.N : null,
      holdLeft: +holdLeft.toFixed(3), holdSec: HOLD_SEC, impactBoost: +(state.impactBoost || 0).toFixed(3),
      slowmo: !!state.slowmo, slowmoMult: +slowmoMultiplier(state.frame).toFixed(4), slowmoRate: SLOWMO_RATE,
      ribbonClamp: state.ribbonClamp ? { ...state.ribbonClamp } : null,
      labels: labelPool.filter(el => el.style.display !== "none").map(el => el.textContent),
      calls: svgCall.childElementCount, rings: svgRings.childElementCount, lines: svgLines.childElementCount,
      racketVisible: racket ? racket.visible : false, ballVisible: ball ? ball.visible : false,
      tossTube: tossTube ? [tossTube.visible, +tossTube.material.uniforms.uOpacity.value.toFixed(3)] : null, launchTube: launchTube ? [launchTube.visible, +launchTube.material.opacity.toFixed(3)] : null,
      bounceRing: bounceRing ? [bounceRing.visible, +bounceRing.material.opacity.toFixed(2)] : null, trajWide: !!state.trajWide, ballPathKind: motion.ballPath ? motion.ballPath.kind : null,
      racketHead: fr ? fr.racket.head.map(v => +v.toFixed(4)) : null,
      racketShaft: fr ? fr.shaft.toArray().map(v => +v.toFixed(4)) : null,
      racketNormal: fr ? fr.face.toArray().map(v => +v.toFixed(4)) : null,
      ball: fr ? fr.ball.map(v => +v.toFixed(4)) : null,
      groundY, bodyTris: renderer && renderer.info ? renderer.info.render.triangles : 0, drawCalls: renderer && renderer.info ? renderer.info.render.calls : 0,
      dprCap: state.dprCap || null, lowPower: state.lowPower === undefined ? null : state.lowPower, fallback2d: !!state.fallback2d,
      viewLock: state.viewLock ? { on: true, azDeg: state.viewLock.azDeg } : null,
      presets: Object.keys(PRESETS).map(k => ({ key: k, az: PRESETS[k].az }))
    };
  },
  // v3.7: 리본 임팩트 강조 상태(심 ribbons[1] 의 색·알파·boost) + 현재 프레임의 단계 인덱스(연속 프레임 대응)
  ribbonInfo() {
    const cf = (motion.meta.stages && motion.meta.stages.contact !== undefined) ? motion.meta.stages.contact : motion.meta.contactFrame;
    const pack = (r) => r ? { visible: r.mesh.visible, ...(r.last || {}) } : null;
    return { contactFrame: cf, windowMs: 30, frame: state.frame, boost: +(state.impactBoost || 0).toFixed(3), halo: pack(ribbons[0]), core: pack(ribbons[1]), full: ribbons[2] ? pack(ribbons[2]) : null,
      burstClamp: state.ribbonClamp ? { ...state.ribbonClamp } : null, burst: { ...RIBBON_BURST } };
  },
  // v3.8: 슬로모션 배수 스냅샷(현재 프레임 · 구간 [drop .. contact] · 램프 ±30 ms)
  slowmoInfo() {
    const w = slowmoWindow();
    const out = { slowmo: !!state.slowmo, rate: SLOWMO_RATE, rampMs: SLOWMO_RAMP_MS, window: w, multAtFrame: +slowmoMultiplier(state.frame).toFixed(4), samples: [] };
    if (w) {
      for (let f = Math.max(0, w.drop - 40); f <= Math.min(motion.N, w.contact + 40); f += 10) out.samples.push([f, +slowmoMultiplier(f).toFixed(4)]);
      const inWin = (w.drop + w.contact) / 2;
      out.multInWindow = +slowmoMultiplier(inWin).toFixed(4);
      out.multBefore = +slowmoMultiplier(Math.max(0, w.drop - 60)).toFixed(4);
      out.multAfter = +slowmoMultiplier(Math.min(motion.N, w.contact + 60)).toFixed(4);
    }
    return out;
  },
  stageAt(f) { const i = stageIndexForFrame(f); return { index: i, key: STAGES[i].key, num: STAGES[i].num }; },
  project(x, y, z) { return projectPoint(new THREE.Vector3(x, y, z)); },
  // v3.1: 현재 프레임의 화면 채움 비율(캐릭터: 지면/발→머리·라켓 최상단) + 프레이밍 진단
  frameFit(frame) {
    const f = Math.max(0, Math.min(motion.N, Math.round(frame === undefined ? state.frame : frame)));
    state.playing = false; state.frame = f; renderNow();
    const W = state.size.w, H = state.size.h, fr = motion.frames[f];
    const py = (p) => { _v.copy(p).project(camera); return (-_v.y * 0.5 + 0.5) * H; };
    const px = (p) => { _v.copy(p).project(camera); return (_v.x * 0.5 + 0.5) * W; };
    let top = 1e9, topWho = "";
    for (let k = 0; k < 33; k++) { const y = py(v3(fr.pts[k])); if (y < top) { top = y; topWho = "j" + k; } }
    const hd = { x: fr.pts[0].x, y: fr.pts[0].y + 0.26, z: fr.pts[0].z }; const yH = py(v3(hd)); if (yH < top) { top = yH; topWho = "headtop"; }
    const rh = fr.racket.head, R = 0.30;
    for (const q of [[rh[0] + R, rh[1], rh[2]], [rh[0] - R, rh[1], rh[2]], [rh[0], rh[1] + R, rh[2]], [rh[0], rh[1] - R, rh[2]], [rh[0], rh[1], rh[2] + R], [rh[0], rh[1], rh[2] - R]]) { const y = py(new THREE.Vector3(q[0], q[1], q[2])); if (y < top) { top = y; topWho = "racket"; } }
    // 캐릭터 최저점: 양발(솔)과 지면(베이스라인은 제외)
    const hz = (fr.pts[23].z + fr.pts[24].z) / 2, hx = (fr.pts[23].x + fr.pts[24].x) / 2;
    let bot = -1e9;
    for (const p of [[fr.pts[27].x, groundY, fr.pts[27].z], [fr.pts[28].x, groundY, fr.pts[28].z], [hx, groundY, hz]]) bot = Math.max(bot, py(new THREE.Vector3(p[0], p[1], p[2])));
    // 콘텐츠 박스(프레이밍이 맞춘 대상: 베이스라인 포함)
    let cb = -1e9, ct = 1e9;
    for (const p of fit.frames[Math.max(0, Math.min(fit.frames.length - 1, Math.round(f / FIT_STEP)))]) { const y = py(p); ct = Math.min(ct, y); cb = Math.max(cb, y); }
    return { frame: f, topPx: Math.round(top), bottomPx: Math.round(bot), topWho, figFrac: +((bot - top) / H).toFixed(3), contentFrac: +((cb - ct) / H).toFixed(3), H, W, camDist: +state.camDist.toFixed(2) };
  },
  // v3.4: 머리 자세(렌더된 리그 뼈) — v3.1 덮어쓰기 제거 후 실측 모캡 머리를 그대로 잰다.
  //   pitch(+위) · yaw(0=+X 코트, + = +Z 듀스) · roll(귀선, + = 오른귀 위) · gaze(머리 정면 ↔ 공) — pass2 감사와 같은 정의.
  headPose(frame) {
    const f = Math.max(0, Math.min(motion.N, Math.round(frame === undefined ? state.frame : frame)));
    state.playing = false; state.frame = f; renderNow();
    const fr = motion.sampleAtTime(f / motion.fps);
    const hq = rig.bones.head.getWorldQuaternion(new THREE.Quaternion());
    const fwd = rig.headFwdLocal.clone().applyQuaternion(hq).normalize();
    const restRight = rig.rest.upperarm_r.worldP.clone().sub(rig.rest.upperarm_l.worldP).normalize();
    const restUp = rig.rest.head.worldP.clone().sub(rig.rest.neck_01.worldP).normalize();
    const dh = hq.clone().multiply(rig.rest.head.worldQ.clone().invert());
    const hRight = restRight.applyQuaternion(dh).normalize();
    const hUp = restUp.applyQuaternion(dh).normalize();
    const hp = rig.bones.head.getWorldPosition(new THREE.Vector3());
    const dBall = new THREE.Vector3(fr.ball[0] - hp.x, fr.ball[1] - hp.y, fr.ball[2] - hp.z).normalize();
    const ang = (a, b) => Math.acos(Math.max(-1, Math.min(1, a.dot(b)))) / D2R;
    return { frame: f, stroke: currentStroke, fwd: arr(fwd).map(v => +v.toFixed(3)), headRight: arr(hRight).map(v => +v.toFixed(3)), headUp: arr(hUp).map(v => +v.toFixed(3)),
      pitch: +(Math.asin(Math.max(-1, Math.min(1, fwd.y))) / D2R).toFixed(1), yaw: +(Math.atan2(fwd.z, fwd.x) / D2R).toFixed(1),
      roll: +(Math.asin(Math.max(-1, Math.min(1, hRight.y))) / D2R).toFixed(1), upTilt: +(Math.acos(Math.max(-1, Math.min(1, hUp.y))) / D2R).toFixed(1),
      upFwd: +(Math.atan2(hUp.x, Math.max(1e-9, hUp.y)) / D2R).toFixed(1), gazeErr: +ang(fwd, dBall).toFixed(1),
      ball: fr.ball.map(v => +v.toFixed(3)), headPos: [hp.x, hp.y, hp.z].map(v => +v.toFixed(3)) };
  },
  // v3.1: 시선(머리 정면) 진단 — v3.4: 덮어쓰기 제거 후 머리는 실측 그대로
  gaze(frame) {
    const f = Math.max(0, Math.min(motion.N, Math.round(frame === undefined ? state.frame : frame)));
    state.playing = false; state.frame = f; renderNow();
    const fr = motion.sampleAtTime(f / motion.fps);
    const hq = rig.bones.head.getWorldQuaternion(new THREE.Quaternion());
    const fwd = rig.headFwdLocal.clone().applyQuaternion(hq).normalize();
    const hp = rig.bones.head.getWorldPosition(new THREE.Vector3());
    const dBall = new THREE.Vector3(fr.ball[0] - hp.x, fr.ball[1] - hp.y, fr.ball[2] - hp.z).normalize();
    const dFace = new THREE.Vector3(1, 0, 0);
    const ang = (a, b) => Math.acos(Math.max(-1, Math.min(1, a.dot(b)))) / D2R;
    return { frame: f, fwd: arr(fwd).map(v => +v.toFixed(3)), ballDir: arr(dBall).map(v => +v.toFixed(3)),
      errBall: +ang(fwd, dBall).toFixed(1), errFaceX: +ang(fwd, dFace).toFixed(1) };
  },
  safe() { const r = safeRect(); return { l: Math.round(r.l), t: Math.round(r.t), r: Math.round(r.r), b: Math.round(r.b), W: state.size.w, H: state.size.h, fracH: +((r.b - r.t) / state.size.h).toFixed(3) }; },
  render() { renderNow(); return true; }
};

// 무게중심 기반 포즈 지표(검증용) — 실제 리그 관절 좌표(fr.pts)
function poseMetrics(pose) {
  const P = i => new THREE.Vector3(pose.pts[i].x, pose.pts[i].y, pose.pts[i].z);
  const angDeg = (a, b, c) => {
    const u = a.clone().sub(b), v = c.clone().sub(b);
    const cs = Math.max(-1, Math.min(1, u.dot(v) / (u.length() * v.length() + 1e-12)));
    return Math.acos(cs) / D2R;
  };
  const shoL = P(11), shoR = P(12), elL = P(13), elR = P(14), wrL = P(15), wrR = P(16);
  const shLine = shoR.clone().sub(shoL);
  const shTilt = Math.atan2(Math.abs(shLine.y), Math.hypot(shLine.x, shLine.z)) / D2R;
  const rk = pose.racket;
  return { elbowL: +angDeg(shoL, elL, wrL).toFixed(1), elbowR: +angDeg(shoR, elR, wrR).toFixed(1),
    kneeL: +angDeg(P(23), P(25), P(27)).toFixed(1), kneeR: +angDeg(P(24), P(26), P(28)).toFixed(1),
    shoulderTiltDeg: +shTilt.toFixed(1),
    racketHead: rk ? rk.head.map(v => +v.toFixed(3)) : null,
    racketShaftDir: rk ? rk.shaft.map(v => +v.toFixed(3)) : null,
    racketNormalDir: rk ? rk.normal.map(v => +v.toFixed(3)) : null,
    ball: pose.ball ? pose.ball.map(v => +v.toFixed(3)) : null,
    wristR: pose.pts[16] ? [+pose.pts[16].x.toFixed(3), +pose.pts[16].y.toFixed(3), +pose.pts[16].z.toFixed(3)] : null };
}

function clampN(v) { return Math.max(0, Math.min(motion ? motion.N : 0, v)); }

requestAnimationFrame(tick);
init().catch(e => {
  const msg = String((e && e.stack) || e);
  // 3.14: 초기화 중 WebGL 관련 실패도 2D 스켈레톤 폴백으로
  if (/webgl|context/i.test(msg) && !state.ready && !state.fallback2d) { showFallback2D(msg); console.warn(e); return; }
  state.error = msg;
  const t = document.getElementById("loadingText");
  if (t) t.textContent = "불러오기 실패: " + state.error;
  console.error(e);
});
