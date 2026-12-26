// 2D 뼈대에서 스윙 국면(7단계)을 추정한다.
// 기존 사이트(review/js_phases.js)의 개선판을 옮겨 왔다:
//  - 테이크백 시작 폴백을 '최대 1.2초 전'으로 자르고(MAX_TAKE), 최소 0.30초를 보장
//  - 정지 판정 바닥(하위 20% 분위×1.5)을 넣어 지터로 "정지 구간 없음"이 되지 않게
// 여기에 검출 신뢰도(confidence)와 임팩트 수동 보정을 더했다.
import { IDX } from "./geom.js";
import { findSwingCandidates, refineServeImpact } from "./impact.js";
import { STROKE_BASE } from "./standard.js";

export const PHASES = [
  { key: "ready", label: "준비" },
  { key: "start", label: "유닛턴·테이크백" },
  { key: "load", label: "백스윙(라켓 드롭)" },
  { key: "drop", label: "가속" },
  { key: "impact", label: "임팩트" },
  { key: "follow", label: "팔로우스루" },
  { key: "finish", label: "마무리" }
];

// ── 7단계 표시 이름 (단일 출처) ─────────────────────────────────────────
// 테니스 코칭에서 쓰는 단계 이름이다. 인덱스 0~6은 detectPhases가 내는 국면 인덱스와
// 그대로 대응한다(판정·지표는 인덱스만 쓰므로 이 표를 바꿔도 판정은 바뀌지 않는다).
// 칩·타임라인 눈금·현재 단계 표시·3D 뷰 라벨이 모두 이 표만 참조한다.
export const PHASE_LABELS = {
  forehand: ["스플릿스텝", "유닛턴·테이크백", "백스윙(라켓 드롭)", "가속", "임팩트", "팔로우스루", "마무리"],
  backhand: ["스플릿스텝", "유닛턴·테이크백", "백스윙(라켓 드롭)", "가속", "임팩트", "팔로우스루", "마무리"],
  serve: ["준비", "테이크백·토스", "트로피 자세", "라켓 드랍", "임팩트", "팔로우스루", "마무리"],
  volley: ["스플릿스텝", "테이크백", "백스윙 최소화", "전방 스윙", "임팩트", "팔로우스루", "마무리·회복"]
};

// 단계별 한 줄 포인트(칩을 누르면 이 문장이 뜬다)
export const PHASE_NOTES = {
  forehand: [
    "상대 타구에 맞춰 짧게 호핑해 와이드 스탠스로 내려앉는 스플릿스텝 — 무릎을 굽히고 몸을 낮춘 채 라켓을 앞에",
    "어깨와 골반을 함께 돌리며 라켓을 옆·뒤로 빼는 구간",
    "라켓 헤드가 등 뒤로 떨어지며 손목이 풀리는 구간",
    "골반→어깨→팔 순서로 라켓을 앞으로 가속하는 구간",
    "라켓 면이 공에 닿는 순간 — 팔이 뻗고 몸통이 공 위로 덮임",
    "임팩트 뒤 라켓이 목표 방향으로 계속 나아가는 구간",
    "라켓을 정리하고 다음 공을 위해 균형을 되찾는 자세"
  ],
  backhand: [
    "상대 타구에 맞춰 짧게 호핑해 와이드 스탠스로 내려앉는 스플릿스텝 — 무릎을 굽히고 몸을 낮춘 채 라켓을 앞에",
    "어깨를 돌려 라켓을 반대쪽으로 빼는 유닛턴 구간",
    "라켓 헤드가 아래로 떨어지며 타점을 향해 준비하는 구간",
    "앞발로 체중을 옮기며 라켓을 앞으로 미는 구간",
    "양팔을 앞으로 뻗어 공을 맞히는 순간",
    "라켓이 어깨 높이까지 따라 올라가는 구간",
    "균형을 잡고 복귀 자세로 돌아오는 구간"
  ],
  serve: [
    "스탠스와 그립을 잡고 토스를 준비하는 자세",
    "공을 위로 던지며 라켓을 뒤로 빼는 구간",
    "라켓을 등 뒤로 세우고 무릎을 굽혀 힘을 모으는 자세",
    "팔꿈치를 올리고 라켓 헤드를 등 뒤로 떨어뜨리는 구간",
    "머리 위 가장 높은 지점에서 팔을 뻗어 공을 맞히는 순간",
    "라켓이 몸 반대쪽으로 내려오며 회전이 이어지는 구간",
    "발을 착지하고 균형을 잡는 자세"
  ],
  volley: [
    "상대 타구에 맞춰 짧게 호핑해 와이드 스탠스로 내려앉는 스플릿스텝 — 컨티넨탈 그립 라켓을 세워 앞에",
    "라켓을 몸 옆으로 짧게 빼는 구간",
    "라켓을 크게 돌리지 않고 몸 앞에서 기다리는 구간",
    "몸 앞에서 라켓을 곧게 밀어내는 구간",
    "라켓 면을 단단히 세워 공을 맞히는 순간",
    "짧게 앞으로 밀고 끝나는 구간",
    "바로 다음 동작을 위해 중심을 되찾는 구간"
  ]
};

// ── 1.5: 단계 캡션 큐 (영어 짧은 큐 + 한국어 한 줄) ────────────────────────
// 인덱스 0~6은 PHASE_LABELS·detectPhases의 국면 인덱스와 그대로 대응한다.
// 캡션은 표시용 문구일 뿐 판정·점수·기준 밴드에는 쓰지 않는다.
// 서브 큐 7개는 1.5 브리프에 적힌 문구 그대로이고, 나머지 종목은 그 종목의 단계 뜻에 맞춰 썼다.
export const PHASE_CUES = {
  serve: [
    { en: "Loose arms", ko: "어깨 힘 빼기" },
    { en: "Arms drop together", ko: "양팔을 함께 떨어뜨리기" },
    { en: "Trophy pose", ko: "라켓 들고 도리깨 세우기" },
    { en: "Racket drop", ko: "라켓을 등 뒤로" },
    { en: "Reach up", ko: "위로 뻗어 타점" },
    { en: "Follow through", ko: "끝까지 휘두르기" },
    { en: "Land balanced", ko: "균형 잡고 착지" }
  ],
  forehand: [
    { en: "Split step", ko: "호핑 → 착지 · 몸 낮추고 라켓 앞에" },
    { en: "Turn and take back", ko: "어깨와 골반 함께 돌리기" },
    { en: "Racket drop", ko: "라켓 헤드를 등 뒤로 떨어뜨리기" },
    { en: "Accelerate", ko: "골반 먼저, 라켓은 나중" },
    { en: "Contact in front", ko: "몸 앞에서 공 맞히기" },
    { en: "Follow through", ko: "끝까지 휘둘러 감기" },
    { en: "Finish balanced", ko: "라켓 정리하고 균형 잡기" }
  ],
  backhand: [
    { en: "Split step", ko: "호핑 → 착지 · 몸 낮추고 라켓 앞에" },
    { en: "Turn the shoulder", ko: "어깨를 돌려 라켓을 옆으로" },
    { en: "Racket drop", ko: "라켓 헤드 아래로 떨어뜨리기" },
    { en: "Drive forward", ko: "앞발로 체중 옮기며 밀기" },
    { en: "Reach out", ko: "양팔 뻗어 몸 앞에서 타점" },
    { en: "Follow through", ko: "어깨 높이까지 따라 올리기" },
    { en: "Finish balanced", ko: "균형 잡고 복귀" }
  ],
  volley: [
    { en: "Split step", ko: "호핑 → 착지 · 라켓 세워 앞에" },
    { en: "Short take back", ko: "라켓을 짧게 옆으로" },
    { en: "No big swing", ko: "크게 돌리지 않고 몸 앞에" },
    { en: "Punch forward", ko: "몸 앞에서 곧게 밀기" },
    { en: "Firm contact", ko: "라켓 면 세워 단단히 맞히기" },
    { en: "Short follow through", ko: "짧게 앞으로 밀고 끝내기" },
    { en: "Recover ready", ko: "중심 잡고 다음 동작 준비" }
  ]
};
// 3.2: 7종 id(fh·bh2·bh1·serve·fhv·bhv·sm) → 같은 가족의 단계 이름/문장을 쓴다
PHASE_LABELS.sm = ["스플릿스텝", "테이크백", "라켓 드롭", "가속", "임팩트", "팔로우스루", "마무리"];
PHASE_NOTES.sm = [
  "상대 타구에 맞춰 짧게 호핑해 와이드 스탠스로 내려앉는 스플릿스텝 — 양손 라켓을 앞에 들고 공을 올려다본다",
  "라켓을 등 뒤로 넘기며 어깨를 크게 돌리는 구간",
  "라켓 헤드가 등 뒤로 떨어지며 손목이 젖혀지는 구간",
  "팔꿈치를 먼저 올리며 머리 위로 가속하는 구간",
  "머리 위 가장 높은 지점에서 팔을 뻗어 공을 내려찍는 순간",
  "라켓이 몸 반대쪽 아래로 따라 내려오는 구간",
  "균형을 잡고 다음 공을 준비하는 자세"
];
PHASE_CUES.sm = [
  { en: "Split step", ko: "호핑 → 착지 · 공 올려다보기" },
  { en: "Turn and take back", ko: "라켓을 등 뒤로 넘기기" },
  { en: "Racket drop", ko: "라켓 헤드를 등 뒤로 떨어뜨리기" },
  { en: "Elbow up", ko: "팔꿈치 먼저 올리기" },
  { en: "High contact", ko: "머리 위 높은 타점" },
  { en: "Follow through", ko: "아래로 따라 내리기" },
  { en: "Finish balanced", ko: "균형 잡고 다음 공 준비" }
];
function phaseFam(stroke) { return PHASE_LABELS[stroke] ? stroke : (STROKE_BASE[stroke] || "forehand"); }
export function phaseCue(i, stroke) {
  const t = PHASE_CUES[phaseFam(stroke)] || PHASE_CUES.forehand;
  return t[Math.max(0, Math.min(t.length - 1, i | 0))];
}

export function phaseLabels(stroke) {
  return PHASE_LABELS[phaseFam(stroke)] || PHASE_LABELS.forehand;
}
export function phaseLabel(i, stroke) {
  const t = phaseLabels(stroke);
  return t[Math.max(0, Math.min(t.length - 1, i | 0))];
}
export function phaseNote(i, stroke) {
  const t = PHASE_NOTES[phaseFam(stroke)] || PHASE_NOTES.forehand;
  return t[Math.max(0, Math.min(t.length - 1, i | 0))];
}

const HAND_IDX = {
  R: { sh: 12, el: 14, wr: 16, hip: 24, kn: 26, an: 28 },
  L: { sh: 11, el: 13, wr: 15, hip: 23, kn: 25, an: 27 }
};
function p2d(lm, i, W, H) { const p = lm[i]; return { x: p.x * W, y: p.y * H, v: p.visibility === undefined ? 1 : p.visibility }; }
function d2(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }
function angle2(a, b, c) {
  const v1 = { x: a.x - b.x, y: a.y - b.y }, v2 = { x: c.x - b.x, y: c.y - b.y };
  const n = Math.hypot(v1.x, v1.y) * Math.hypot(v2.x, v2.y); if (n === 0) return NaN;
  return Math.acos(Math.max(-1, Math.min(1, (v1.x * v2.x + v1.y * v2.y) / n))) * 180 / Math.PI;
}
function mid2(a, b) { return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; }
function tl2d(lm, W, H) {
  return d2(mid2(p2d(lm, IDX.lsh, W, H), p2d(lm, IDX.rsh, W, H)), mid2(p2d(lm, IDX.lhip, W, H), p2d(lm, IDX.rhip, W, H)));
}

// 손목 2D 속도 시계열 (몸통길이/초)
export function series(frames, hand, W, H) {
  const ix = HAND_IDX[hand] || HAND_IDX.R, out = [];
  for (const f of frames) {
    if (!f || !f.lm) { out.push(null); continue; }
    const w = p2d(f.lm, ix.wr, W, H);
    out.push({ t: f.t, tl: tl2d(f.lm, W, H), wx: w.x, wy: w.y, wv: w.v, speed: 0 });
  }
  for (let i = 1; i < out.length - 1; i++) {
    const a = out[i - 1], b = out[i + 1], c = out[i];
    if (!a || !b || !c || !(c.tl > 0)) continue;
    const dt = b.t - a.t; if (dt <= 0) continue;
    c.speed = Math.hypot(b.wx - a.wx, b.wy - a.wy) / dt / c.tl;
  }
  const sm = out.map((c, i) => {
    if (!c) return 0; let s = 0, n = 0;
    for (let k = -1; k <= 1; k++) { const q = out[i + k]; if (q) { s += q.speed; n++; } }
    return n ? s / n : 0;
  });
  return { raw: out, sm: sm };
}

export function findImpact(sr, minVis) {
  let best = -1, bv = -1;
  for (let i = 0; i < sr.raw.length; i++) {
    const c = sr.raw[i];
    if (!c || c.wv < (minVis || 0.5)) continue;
    if (sr.sm[i] > bv) { bv = sr.sm[i]; best = i; }
  }
  return best;
}

// 로딩 시점 추정에 쓰는 2D 지표 (무릎 최소각 시점 = 로딩)
function loadTimeBefore(frames, hand, W, H, imp) {
  const ix = HAND_IDX[hand] || HAND_IDX.R;
  if (!frames[imp] || !frames[imp].lm) return NaN;
  const dt = frames.length > 1 && frames[1].t > frames[0].t ? frames[1].t - frames[0].t : 1 / 15;
  const cut = Math.max(1, Math.round(0.12 / dt));
  let kmin = Infinity, ki = -1;
  for (let i = Math.max(0, imp - Math.round(1.4 / dt)); i <= imp - cut; i++) {
    const f = frames[i]; if (!f || !f.lm) continue;
    const a = angle2(p2d(f.lm, ix.hip, W, H), p2d(f.lm, ix.kn, W, H), p2d(f.lm, ix.an, W, H));
    if (isFinite(a) && a < kmin) { kmin = a; ki = i; }
  }
  if (ki < 0) return NaN;
  return frames[imp].t - frames[ki].t;
}

// 서브 타점: 손목 속도 최고점 앞 0.5초 ~ 뒤 0.2초 안에서 손목이 가장 높은 프레임
export function serveImpact(frames, W, H, hand, imp) {
  const sr = series(frames, hand, W, H);
  const fps = frames.length > 1 && frames[1].t > frames[0].t ? 1 / (frames[1].t - frames[0].t) : 15;
  let best = imp, by = Infinity;
  const hi = Math.min(frames.length - 1, imp + Math.round(0.2 * fps));
  for (let i = Math.max(0, imp - Math.round(0.5 * fps)); i <= hi; i++) {
    const c = sr.raw[i]; if (!c || c.wv < 0.3) continue;
    if (c.wy < by) { by = c.wy; best = i; }
  }
  return best;
}

// 2026-12-23: 혼합 밀도 프레임(긴 영상 정밀 재샘플) 대응 — 구간 안의 이웃 프레임 간격 중앙값으로 fps를 잡는다.
export function localFps(frames, lo, hi) {
  const a = Math.max(1, Math.round(lo || 0)), b = Math.min((frames ? frames.length : 1) - 1, Math.round(hi == null ? frames.length - 1 : hi));
  const dts = [];
  for (let i = a; i <= b; i++) {
    const dt = frames[i] && frames[i - 1] ? frames[i].t - frames[i - 1].t : 0;
    if (dt > 0.001 && dt < 3) dts.push(dt);
  }
  if (!dts.length) return (frames && frames.length > 1 && frames[1].t > frames[0].t) ? 1 / (frames[1].t - frames[0].t) : 15;
  dts.sort((x, y) => x - y);
  return 1 / dts[dts.length >> 1];
}

// a = {imp, tImpact, loadToImpact}. 반환: 7개 {key,label,idx,t}
// seg: 후보 스윙 구간 {lo, hi} — 한 클립에 스윙이 여럿일 때 다른 스윙으로 국면이 넘어가지 않게 자른다.
export function detectPhases(frames, W, H, hand, imp, loadToImpact, stroke, seg) {
  const sr = series(frames, hand, W, H), n = frames.length;
  const S = seg || {};
  const segLo = Math.max(0, isFinite(S.lo) ? S.lo : 0);
  const segHi = Math.min(n - 1, isFinite(S.hi) ? S.hi : n - 1);
  const fps = localFps(frames, segLo, segHi);
  const ok = i => i >= 0 && i < n && frames[i] && frames[i].lm && sr.raw[i];
  const near = t => {
    let b = imp, bd = Infinity;
    for (let i = 0; i < n; i++) { const d = Math.abs(frames[i].t - t); if (ok(i) && d < bd) { bd = d; b = i; } }
    return b;
  };
  const F = s => Math.max(1, Math.round(s * fps));
  let pk = imp;
  for (let i = imp; i < Math.min(segHi + 1, imp + F(0.5)); i++) if (ok(i) && sr.sm[i] > sr.sm[pk]) pk = i;
  const peak = sr.sm[pk] || 1;
  const lt = loadToImpact;
  let load = (isFinite(lt) && lt > 0) ? near(frames[imp].t - lt) : Math.max(0, imp - F(0.5));
  if (load >= imp) load = Math.max(0, imp - F(0.2));
  // 걸어 들어오는 장면, 잘못 잡힌 뼈대 제외: 로딩 위치 근처에 머무는 구간만 사용
  function hipC(lm) { return { x: (lm[23].x + lm[24].x) / 2, y: (lm[23].y + lm[24].y) / 2 }; }
  const ref = ok(load) ? hipC(frames[load].lm) : null;
  const tl = ok(load) ? sr.raw[load].tl / W : 0.2;
  const stay = i => ok(i) && ref && Math.hypot(hipC(frames[i].lm).x - ref.x, (hipC(frames[i].lm).y - ref.y) * H / W) < 0.7 * tl;
  let first = load;
  while (first > segLo && stay(first - 1) && frames[load].t - frames[first - 1].t <= 4) first--;
  let last = segHi; while (last > imp && !ok(last)) last--;
  // 테이크백 시작: 로딩에서 최대 MAX_TAKE(0.9초) 전까지만 거슬러 가며,
  // 0.2초 이상 손목이 거의 멈춰 있던 구간이 끝나는 프레임
  // 3.3: 0% (1/7 준비)는 '활동 시작(active swing onset)'에 붙인다 — 오래 서 있거나 공을 바닥에 튀기는 구간까지 끌고 가지 않는다
  const MAX_TAKE = 0.9, need = F(0.2);
  const scanLo = Math.max(first, load - F(MAX_TAKE), segLo);
  const smv = []; for (let i = 0; i < n; i++) if (ok(i)) smv.push(sr.sm[i]);
  smv.sort((x, y) => x - y);
  const floor = smv.length ? smv[Math.floor(smv.length * 0.2)] * 1.5 : 0;
  const still = Math.max(0.08 * peak, Math.min(0.25 * peak, floor));
  let start = -1, quiet = 0;
  for (let i = load - F(0.35); i >= scanLo; i--) {
    if (!ok(i)) continue;
    if (sr.sm[i] < still) { quiet++; if (quiet >= need) { start = i + quiet; break; } } else quiet = 0;
  }
  if (start < 0) start = scanLo;
  else if (start > load - F(0.3)) start = load - F(0.3);
  start = Math.max(start, scanLo);
  // 3.3: 활동 시작 — 손목 속도가 이 스윙 최고치의 18%를 넘기 시작하는 지점을 거슬러 찾는다.
  //      뚜렷한 정지 구간이 없으면(서 있는 동안에도 손목이 조금씩 움직임) 로딩 0.5초 전을 활동 시작으로 본다.
  const actTh = 0.18 * peak;
  let onset = start;
  {
    let quietAct = 0, found = -1;
    const actLo = Math.max(segLo, load - F(MAX_TAKE));
    for (let i = load - F(0.15); i >= actLo; i--) {
      if (!ok(i)) continue;
      if (sr.sm[i] < actTh) { quietAct++; if (quietAct >= F(0.12)) { found = i + quietAct; break; } } else quietAct = 0;
    }
    onset = found >= 0 ? Math.min(start, found) : Math.min(start, load - F(0.5));
  }
  onset = Math.max(segLo, Math.min(onset, start, load - 1));
  const ready = Math.max(segLo, onset - F(0.15));
  // 가속: 로딩 0.1초 뒤부터 손목 속도가 최고치의 45%를 처음 넘는 프레임
  let drop = -1;
  for (let i = load + F(0.1); i < imp; i++) if (ok(i) && sr.sm[i] >= 0.45 * peak) { drop = i; break; }
  if (drop < 0) drop = Math.round(load + 0.6 * (imp - load));
  drop = Math.min(Math.max(drop, load + 1), Math.max(load + 1, imp - 1));
  let follow = -1;
  for (let i = pk + 1; i <= last; i++) {
    if (ok(i) && sr.sm[i] < 0.35 * peak && frames[i].t >= frames[imp].t + 0.25) { follow = i; break; }
  }
  if (follow < 0) follow = near(Math.min(frames[last].t, frames[imp].t + 0.35));
  let finish = -1;
  for (let i = follow + 1; i <= last; i++) {
    if (ok(i) && sr.sm[i] < 0.12 * peak && frames[i].t >= frames[follow].t + 0.3) { finish = i; break; }
  }
  if (finish < 0) finish = near(Math.min(frames[last].t, frames[follow].t + 0.5));
  const ids = [ready, start, load, drop, imp, follow, finish];
  for (let k = 1; k < ids.length; k++) {
    const lim = k < 4 ? Math.max(0, imp - (4 - k)) : last;
    if (ids[k] <= ids[k - 1] && k !== 4) ids[k] = Math.min(ids[k - 1] + 1, lim);
    if (ids[k] < ids[k - 1]) ids[k] = ids[k - 1];
  }
  return PHASES.map((p, j) => ({ key: p.key, label: phaseLabel(j, stroke), note: phaseNote(j, stroke), idx: ids[j], t: frames[ids[j]].t }));
}

export function phaseIdxOf(phases) { return phases.map(p => p.idx); }

// 전체 분석: 다중 신호 임팩트 후보 + 7국면 + 검출률 + 신뢰도.
//  opts.candidate : 후보 목록에서 분석할 스윙 번호(0부터). 없으면 점수가 가장 높은 후보.
//  impOverride    : 사용자가 '임팩트 시점' 슬라이더로 고른 프레임(현재 후보 안에서만)
//  opts.segment   : 직접 구간을 지정하고 싶을 때 {lo, hi}
export function analyzePhases(frames, W, H, hand, stroke, impOverride, opts) {
  const o = opts || {};
  const n = frames.length;
  const found = frames.filter(f => f && f.lm).length;
  if (n < 4) return { error: "영상에서 프레임을 충분히 읽지 못했습니다." };
  const ratio = found / n;
  const detection = {
    found: found, total: n, ratio: ratio,
    state: ratio >= 0.7 ? "ok" : "low"
  };
  // 사람이 절반 넘게 안 잡힌 영상은 자세를 만들어 내지 않고 멈춘다(원인은 화면에서 안내한다).
  if (ratio < 0.5) {
    return {
      blocked: true, detection: detection, found: found, total: n,
      error: "사람을 찾은 프레임이 " + found + "/" + n + " 입니다. 전신이 보이고 밝은 영상이 필요합니다."
    };
  }
  const candRes = findSwingCandidates(frames, hand, W, H, stroke);
  let list = candRes.list;
  if (!list.length) {
    return { error: "임팩트(손목 최고 속도)를 찾지 못했습니다. 손목이 화면 안에 있는지 확인하세요.", detection: detection };
  }
  // 2026-12-23: 구조적으로 스윙이라 볼 수 없는 후보(영상 첫머리의 준비 동작·공 바운스·스플릿 스텝 등)를 거른다.
  //  후보마다 그 구간만 놓고 국면을 배치해 보고, 임팩트까지 '준비(ready)→임팩트'와 '로딩(load)→임팩트'가
  //  최소한의 길이를 갖춘 후보만 남긴다(예: 5초 서브 영상 첫 0.2초의 손목 움직임이 두 번째 스윙으로 잡던 문제).
  //  모두 걸러지면 원래 목록을 그대로 둔다(최고점 후보는 항상 분석한다).
  {
    const base = STROKE_BASE[stroke] || stroke;
    const needReady = base === "volley" ? 0.2 : 0.35;
    const plaus = [];
    for (let k = 0; k < list.length; k++) {
      const sel = list[k];
      const sg = { lo: k > 0 ? Math.floor((list[k - 1].idx + sel.idx) / 2) : 0,
        hi: k + 1 < list.length ? Math.floor((sel.idx + list[k + 1].idx) / 2) : n - 1 };
      let okSwing = true;
      try {
        const ltk = loadTimeBefore(frames, hand, W, H, sel.idx);
        const phk = detectPhases(frames, W, H, hand, sel.idx, ltk, stroke, sg);
        okSwing = (phk[4].t - phk[0].t) >= needReady - 1e-9 && (phk[4].t - phk[2].t) >= 0.2 - 1e-9;
      } catch (e) { okSwing = true; }
      if (okSwing) plaus.push(sel);
    }
    if (plaus.length) list = plaus;
  }
  // 분석할 후보: 지정이 없으면 점수 최고(동점이면 이른 쪽)
  let ci = 0;
  if (typeof o.candidate === "number" && o.candidate >= 0 && o.candidate < list.length) ci = o.candidate | 0;
  else {
    for (let k = 1; k < list.length; k++) if (list[k].score > list[ci].score + 1e-9) ci = k;
  }
  const sel = list[ci];
  // 후보 구간: 이웃 후보와의 중간 지점까지
  const seg = o.segment && isFinite(o.segment.lo) && isFinite(o.segment.hi) ? o.segment : {
    lo: ci > 0 ? Math.floor((list[ci - 1].idx + sel.idx) / 2) : 0,
    hi: ci + 1 < list.length ? Math.floor((sel.idx + list[ci + 1].idx) / 2) : n - 1
  };
  // 2026-12-23: 서브 자동 임팩트는 점수 피크가 아니라 그 뒤에 팔을 위로 뻗은 '정점'으로 보정한다.
  // (레그 드라이브·라켓 드랍의 속도 스파이크가 타점보다 0.1~0.2초 먼저 잡히던 문제)
  const impScorePeak = sel.idx;
  let impAuto = impScorePeak;
  if (stroke === "serve" || STROKE_BASE[stroke] === "serve") {
    const refined = refineServeImpact(candRes.feat, impScorePeak, seg, {});
    if (isFinite(refined) && refined >= seg.lo && refined <= seg.hi) impAuto = refined;
  }
  const imp = (impOverride !== undefined && impOverride !== null)
    ? Math.max(seg.lo, Math.min(seg.hi, Math.round(impOverride)))
    : impAuto;
  const sr = series(frames, hand, W, H);
  const lt = loadTimeBefore(frames, hand, W, H, imp);
  const phases = detectPhases(frames, W, H, hand, imp, lt, stroke, seg);
  // 신뢰도 판단
  const reasons = [];
  const foundRatio = ratio;
  if (foundRatio < 0.8) reasons.push("사람 인식 프레임이 " + Math.round(foundRatio * 100) + "%");
  const c = sr.raw[imp];
  if (!c || c.wv < 0.5) reasons.push("임팩트 부근 손목 가시성이 낮음");
  if (imp <= seg.lo + 1 || imp >= seg.hi - 1) reasons.push("손목 속도 최고점이 영상 끝에 붙음");
  const fps = localFps(frames, Math.max(0, imp - 20), Math.min(n - 1, imp + 20));
  // 임팩트 부근(±0.15초)의 최고 속도와, 그 주변(±0.5초) 밖 영상 전체의 최고 속도를 비교한다.
  const nearWin = Math.round(0.15 * fps), farWin = Math.round(0.5 * fps);
  let localPeak = 0;
  for (let i = Math.max(0, imp - nearWin); i <= Math.min(sr.sm.length - 1, imp + nearWin); i++) if (sr.sm[i] > localPeak) localPeak = sr.sm[i];
  let outsideMax = 0;
  for (let i = 0; i < sr.sm.length; i++) { if (Math.abs(i - imp) > farWin && sr.sm[i] > outsideMax) outsideMax = sr.sm[i]; }
  if (outsideMax > 0 && localPeak / outsideMax < 1.15) reasons.push("손목 속도 최고점이 주변과 뚜렷하게 구분되지 않음");
  if (phases[2].idx >= imp || phases[1].idx >= phases[2].idx) reasons.push("백스윙 국면을 앞뒤로 나누지 못함");
  const dur = frames[frames.length - 1].t - frames[0].t;
  if (dur < 0.6) reasons.push("영상이 너무 짧음(" + dur.toFixed(1) + "초)");
  return {
    imp: imp, impAuto: impAuto, impScorePeak: impScorePeak, tImpact: frames[imp].t, phases: phases,
    confidence: { level: reasons.length === 0 ? "high" : "low", reasons: reasons },
    found: found, total: n, detection: detection,
    candidates: list.map(x => ({ idx: x.idx, t: x.t, score: Math.round(x.score * 1000) / 1000 })),
    candidateIndex: ci, segment: seg,
    signals: { weights: candRes.signals ? candRes.signals.weights : null, fps: candRes.fps }
  };
}
