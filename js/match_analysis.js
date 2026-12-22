// 경기 분석 — 순수 계산 모듈(DOM 없음).
//  - 호모그래피(4점 → 코트 평면): 직접 구현한 DLT + 부분 피벗 가우스 소거
//  - 발 중심(발목·발끝 중점) → 코트 좌표 트랙
//  - 이동 지표(거리·속도·좌우 편중·전후 분포·회복) · 규칙 태깅 · 규칙 기반 조언
//  - 1단계 빠른 스캔용 움직임 에너지 → 랠리 후보 구간
// 단일 카메라 영상에서 공·상대는 추정하지 않는다. 여기서 만드는 모든 수치는
// "본인 발 위치"에서만 나온다.
// ITF/테니스 코트 표준 치수(m). 단식 폭 8.23 · 복식 10.97 · 길이 23.77 · 서비스라인은 네트에서 6.40
// · 복식 복도(앨리) 1.37 · 네트 포스트는 복식 사이드라인 밖 0.914.
export const COURT = {
  SINGLE_W: 8.23, DOUBLE_W: 10.97, LENGTH: 23.77,
  SERVICE_FROM_NET: 6.40, ALLEY: 1.37, NET_POST: 0.914
};

export function courtWidth(mode) {
  return mode === "singles" ? COURT.SINGLE_W : COURT.DOUBLE_W;
}

// 화면에서 찍는 순서: 좌상 → 우상 → 우하 → 좌하.
// 코트 좌표: x 0..W(화면 왼쪽→오른쪽), y 0..L(화면 위=상대 베이스라인 쪽 → 화면 아래=내 베이스라인).
// 즉 아래쪽(가까운 쪽)을 내 진영으로 본다.
export function courtCorners(mode) {
  const W = courtWidth(mode), L = COURT.LENGTH;
  return [{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: L }, { x: 0, y: L }];
}

// ── 선형대수: n×n 가우스 소거(부분 피벗) ────────────────────────────────────
function solveLinear(A, b) {
  const n = b.length;
  const M = A.map((row, i) => row.slice().concat([b[i]]));
  for (let col = 0; col < n; col++) {
    let piv = col, best = Math.abs(M[col][col]);
    for (let r = col + 1; r < n; r++) {
      const v = Math.abs(M[r][col]);
      if (v > best) { best = v; piv = r; }
    }
    if (!(best > 1e-12)) return null; // 특이 행렬(점이 일직선 등)
    if (piv !== col) { const t = M[col]; M[col] = M[piv]; M[piv] = t; }
    const d = M[col][col];
    for (let r = col + 1; r < n; r++) {
      const f = M[r][col] / d;
      if (!f) continue;
      for (let c = col; c <= n; c++) M[r][c] -= f * M[col][c];
    }
  }
  const x = new Array(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = M[r][n];
    for (let c = r + 1; c < n; c++) s -= M[r][c] * x[c];
    x[r] = s / M[r][r];
  }
  return x;
}

// 4쌍의 대응점으로 3×3 호모그래피 H(평면 사영)를 푼다.
// src: [{x,y}] 이미지(정규화 0..1 좌표 권장) · dst: [{x,y}] 코트 좌표(m)
// 반환: 3×3 행렬(9원소 배열) 또는 null(퇴화). H[8] = 1.
export function computeHomography(src, dst) {
  if (!src || !dst || src.length < 4 || dst.length < 4) return null;
  const A = [], b = [];
  for (let i = 0; i < 4; i++) {
    const x = src[i].x, y = src[i].y, u = dst[i].x, v = dst[i].y;
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
  }
  const h = solveLinear(A, b);
  if (!h || h.some(v => !isFinite(v))) return null;
  return [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1];
}

// H로 점 변환: (x,y) → (u,v). w가 0에 가까우면 null.
export function applyH(H, x, y) {
  if (!H) return null;
  const w = H[6] * x + H[7] * y + H[8];
  if (Math.abs(w) < 1e-12) return null;
  return { x: (H[0] * x + H[1] * y + H[2]) / w, y: (H[3] * x + H[4] * y + H[5]) / w };
}

// ── 코트 좌표 → 탑뷰 픽셀 변환 ──────────────────────────────────────────────
export function makeTopView(cw, ch, mode, pad) {
  const W = courtWidth(mode === "singles" ? "singles" : "doubles"), L = COURT.LENGTH;
  const p = pad || {};
  const pl = p.left === undefined ? 24 : p.left, pr = p.right === undefined ? 24 : p.right;
  const pt = p.top === undefined ? 24 : p.top, pb = p.bottom === undefined ? 24 : p.bottom;
  // 네트 포스트가 양옆으로 0.9m 씩 튀어나오므로 그만큼 여유를 둔다
  const scale = Math.min((cw - pl - pr) / (W + 1.8), (ch - pt - pb) / L);
  const cwPx = W * scale, chPx = L * scale;
  const ox = pl + ((cw - pl - pr) - cwPx) / 2 + 0.9 * scale;
  const oy = pt + ((ch - pt - pb) - chPx) / 2;
  return {
    scale: scale, ox: ox, oy: oy, W: W, L: L, mode: mode === "singles" ? "singles" : "doubles",
    x: x => ox + x * scale, y: y => oy + y * scale,
    ix: px => (px - ox) / scale, iy: py => (py - oy) / scale
  };
}

// 코트 선분(코트 좌표, m). 바깥 테두리·서비스라인·센터 서비스라인·센터마크
export function courtLines(mode) {
  const singles = mode === "singles";
  const W = courtWidth(mode), L = COURT.LENGTH, mid = L / 2, sl = COURT.SERVICE_FROM_NET;
  const alley = singles ? 0 : COURT.ALLEY;
  const out = [];
  out.push([0, 0, W, 0], [W, 0, W, L], [W, L, 0, L], [0, L, 0, 0]);
  out.push([alley, mid - sl, W - alley, mid - sl], [alley, mid + sl, W - alley, mid + sl]);
  out.push([W / 2, mid - sl, W / 2, mid + sl]);
  out.push([W / 2, 0, W / 2, 0.22], [W / 2, L, W / 2, L - 0.22]);
  return out;
}
export function singlesLines(mode) {
  if (mode === "singles") return [];
  const W = courtWidth(mode), L = COURT.LENGTH, a = COURT.ALLEY;
  return [[a, 0, a, L], [W - a, 0, W - a, L]];
}

// ── 발 중심: 왼발·오른발의 발목(27·28)과 발끝(31·32)의 중점 ────────────────
export function footCenter(lm, minVis) {
  if (!lm) return null;
  const mv = minVis === undefined ? 0.2 : minVis;
  const ok = i => lm[i] && (lm[i].visibility === undefined ? 1 : lm[i].visibility) >= mv;
  const an = (ok(27) && ok(28)) ? { x: (lm[27].x + lm[28].x) / 2, y: (lm[27].y + lm[28].y) / 2 } : null;
  const toe = (ok(31) && ok(32)) ? { x: (lm[31].x + lm[32].x) / 2, y: (lm[31].y + lm[32].y) / 2 } : null;
  if (an && toe) return { x: (an.x + toe.x) / 2, y: (an.y + toe.y) / 2, part: "both" };
  if (toe) return { x: toe.x, y: toe.y, part: "toe" };
  if (an) return { x: an.x, y: an.y, part: "ankle" };
  const rest = [27, 28, 31, 32].filter(ok);
  if (!rest.length) return null;
  let sx = 0, sy = 0;
  for (const i of rest) { sx += lm[i].x; sy += lm[i].y; }
  return { x: sx / rest.length, y: sy / rest.length, part: "single" };
}

// 프레임 시계열 → 발 위치 트랙.
// frames: [{t, lm}] (lm = 정규화 영상 랜드마크 33개) · H: 3×3 호모그래피(없으면 상대 좌표 %)
// H가 있으면 코트 좌표(m), 없으면 화면 정규화 좌표 ×100 (0..100, %)
export function buildTrack(frames, H, opts) {
  const o = opts || {};
  const mode = o.mode === "singles" ? "singles" : "doubles";
  const calibrated = !!H;
  const W = courtWidth(mode), L = COURT.LENGTH;
  const minVis = o.minVis === undefined ? 0.2 : o.minVis;
  const points = [];
  for (let i = 0; i < (frames || []).length; i++) {
    const f = frames[i];
    const fc = footCenter(f.lm, minVis);
    const p = { t: f.t, ok: false, u: null, v: null, x: null, y: null, part: null };
    if (fc) {
      p.u = fc.x; p.v = fc.y; p.part = fc.part;
      if (calibrated) {
        const c = applyH(H, fc.x, fc.y);
        if (c && isFinite(c.x) && isFinite(c.y) && c.x > -8 && c.x < W + 8 && c.y > -10 && c.y < L + 10) {
          p.x = c.x; p.y = c.y; p.ok = true;
        }
      } else {
        p.x = Math.max(-20, Math.min(120, fc.x * 100));
        p.y = Math.max(-20, Math.min(120, fc.y * 100));
        p.ok = true;
      }
    }
    points.push(p);
  }
  return { calibrated: calibrated, mode: mode, unit: calibrated ? "m" : "%", W: W, L: L, points: points };
}

// 위치 지터를 줄이는 짧은 중심 이동평균(±windowSec, 검출된 점만)
export function smoothTrack(track, windowSec) {
  const w = windowSec === undefined ? 0.25 : windowSec;
  const pts = track.points || [];
  const out = [];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    if (!p.ok) { out.push(Object.assign({}, p)); continue; }
    let sx = p.x, sy = p.y, c = 1;
    for (let d = -1; d <= 1; d += 2) {
      const j = i + d;
      if (j < 0 || j >= pts.length) continue;
      const q = pts[j];
      if (!q.ok) continue;
      if (Math.abs(q.t - p.t) > w) continue;
      sx += q.x; sy += q.y; c++;
    }
    out.push(Object.assign({}, p, { x: sx / c, y: sy / c }));
  }
  return { calibrated: track.calibrated, mode: track.mode, unit: track.unit, W: track.W, L: track.L, points: out };
}

// 회복 기준점(home).
//  - 단식: 베이스라인 정중앙 X = 4.115m (가로 50%)
//  - 복식: 담당 반코트 중앙 — 듀스(우측) X = 8.2275m(75%) · 애드(좌측) X = 2.7425m(25%)
//  - 건너뛰기(상대 좌표 %): 화면 가로 50%(단식) / 75%·25%(복식), 세로 85% 지점
export function homePosition(mode, calibrated, side) {
  const singles = mode === "singles";
  const ad = side === "ad";
  if (calibrated) {
    const W = courtWidth(mode), L = COURT.LENGTH;
    if (singles) return { x: W / 2, y: L };
    return { x: ad ? W * 0.25 : W * 0.75, y: L };
  }
  if (singles) return { x: 50, y: 85 };
  return { x: ad ? 25 : 75, y: 85 };
}
export function defaultHome(mode, calibrated, side) { return homePosition(mode, calibrated, side); }

// 화면에 그대로 쓰는 회복 기준 설명(한 줄)
export function homeLabel(mode, calibrated, side) {
  const singles = mode === "singles";
  const ad = side === "ad";
  if (singles) {
    return calibrated ? "단식 · 베이스라인 정중앙(X 4.115m · 50%)" : "단식 · 화면 가로 50% 지점";
  }
  if (calibrated) return ad ? "복식 애드(좌측) 담당 반코트 중앙(X 2.743m · 25%)" : "복식 듀스(우측) 담당 반코트 중앙(X 8.228m · 75%)";
  return ad ? "복식 애드(좌측) · 화면 가로 25% 지점" : "복식 듀스(우측) · 화면 가로 75% 지점";
}
export function refNote(mode, calibrated, side) {
  const singles = mode === "singles";
  return "회복 기준 · " + homeLabel(mode, calibrated, side) +
    " — 전술 원칙(단식=베이스라인 정중앙 회복, 복식=담당 반코트 중앙 회복)에 따른 측정 기준" +
    (calibrated ? "" : " · 화면 기준");
}

function quantile(arr, q) {
  const a = arr.slice().sort((x, y) => x - y);
  if (!a.length) return 0;
  const pos = (a.length - 1) * q;
  const lo = Math.floor(pos), hi = Math.ceil(pos);
  return a[lo] + (a[hi] - a[lo]) * (pos - lo);
}

// ── 이동 지표 ───────────────────────────────────────────────────────────────
export function computeMetrics(track, opts) {
  const o = opts || {};
  const calibrated = !!track.calibrated;
  const mode = o.mode === "singles" || track.mode === "singles" ? "singles" : "doubles";
  const W = courtWidth(mode), L = COURT.LENGTH;
  const unit = calibrated ? "m" : "%";
  const pts = track.points || [];
  const ok = pts.filter(p => p.ok);
  const N = pts.length, nOk = ok.length;
  const side = mode === "singles" ? null : (o.side === "ad" ? "ad" : "deuce");
  const res = {
    valid: false, calibrated: calibrated, mode: mode, side: side, unit: unit, W: W, L: L,
    N: N, nOk: nOk, okRatio: N ? nOk / N : 0,
    home: o.home || homePosition(mode, calibrated, side)
  };
  if (nOk < 3) return res;
  const U = calibrated ? 1 : 100 / W; // 1m 상당 단위(상대 모드는 % 기준으로 환산한 눈금)
  res.U = U;

  // 총 이동 거리·평균 속도 (검출된 프레임 사이, 0.7초 넘는 끊김은 이어 세지 않음)
  let dist = 0, dur = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    if (!a.ok || !b.ok) continue;
    const dt = b.t - a.t;
    if (dt <= 0 || dt > 0.7) continue;
    dist += Math.hypot(b.x - a.x, b.y - a.y);
    dur += dt;
  }
  res.totalDist = dist;
  res.dur = dur;
  res.avgSpeed = dur > 0 ? dist / dur : 0;

  // 최대 이동 속도: 0.3초 창의 변위/시간 (한 프레임 지터에 덜 흔들린다)
  const winSec = 0.3;
  let maxSp = 0, maxSpT = null;
  for (let i = 0; i < pts.length; i++) {
    if (!pts[i].ok) continue;
    let j = i + 1;
    while (j < pts.length && pts[j].t - pts[i].t < winSec) j++;
    if (j >= pts.length) break;
    if (!pts[j].ok) continue;
    const dt = pts[j].t - pts[i].t;
    if (dt <= 0 || dt > winSec * 2.2) continue;
    const sp = Math.hypot(pts[j].x - pts[i].x, pts[j].y - pts[i].y) / dt;
    if (sp > maxSp) { maxSp = sp; maxSpT = pts[j].t; }
  }
  res.maxSpeed = maxSp;
  res.maxSpeedT = maxSpT;

  // 좌우 편중: 코트(또는 화면) 폭을 3등분한 비율 — 화면에서 보는 좌/우 기준
  const latW = calibrated ? W : 100;
  let l = 0, c = 0, r = 0;
  for (const p of ok) {
    const x = Math.min(latW, Math.max(0, p.x));
    if (x < latW / 3) l++; else if (x > 2 * latW / 3) r++; else c++;
  }
  res.lat = { left: l / nOk * 100, center: c / nOk * 100, right: r / nOk * 100 };

  // 전후 분포: 베이스라인 뒤 / 베이스라인 근처(3m) / 네트 쪽
  // 상대 모드(건너뛰기)는 화면 세로 3등분: 아래(가까운 쪽=베이스라인 쪽) / 가운데 / 위(네트 쪽)
  // (미터 캘리브레이션에서는 zones 가 4구역으로 더 정확히 나눠 준다)
  let behind = 0, near = 0, net = 0;
  for (const p of ok) {
    if (calibrated) {
      if (p.y > L + 0.2) behind++;
      else if (p.y > L - 3.0) near++;
      else net++;
    } else {
      if (p.y > 78) behind++;
      else if (p.y > 58) near++;
      else net++;
    }
  }
  res.depth = { behind: behind / nOk * 100, near: near / nOk * 100, net: net / nOk * 100 };

  // 전후 구역 체류 비율 — 코트 길이 23.77m 기준, 내 코트 쪽(네트 11.885m ~ 베이스라인 23.77m):
  //   전위(네트 앞: 네트~서비스라인) / 노맨스랜드(서비스라인~베이스라인 1m 앞) /
  //   베이스라인 근처(베이스라인 ±1m) / 베이스라인 뒤(수비 구역: 베이스라인 +1m 밖)
  //   미터 캘리브레이션일 때만 계산한다(상대 좌표 %에서는 구역을 지어내지 않는다).
  if (calibrated) {
    const svc = L / 2 + COURT.SERVICE_FROM_NET; // 18.285m\.
    const nearLo = L - 1.0, nearHi = L + 1.0;     // 22.77 ~ 24.77m
    let zFront = 0, zNml = 0, zNear = 0, zBehind = 0;
    for (const p of ok) {
      if (p.y < svc) zFront++;
      else if (p.y < nearLo) zNml++;
      else if (p.y <= nearHi) zNear++;
      else zBehind++;
    }
    res.zones = {
      front: zFront / nOk * 100, noMansLand: zNml / nOk * 100,
      nearBaseline: zNear / nOk * 100, behindBaseline: zBehind / nOk * 100,
      edges: { serviceLine: svc, nearLo: nearLo, nearHi: nearHi }
    };
  } else {
    res.zones = null; // 건너뛰기(상대 %): 미터 구역은 코트 4점 설정 시 계산
  }

  // 코트 안 진입 비율: 사이드라인 안 + 베이스라인 앞(라인 포함)에서 머문 프레임 비율
  {
    let inside = 0;
    for (const p of ok) {
      const xIn = calibrated ? (p.x >= 0 && p.x <= W) : (p.x >= 0 && p.x <= 100);
      const yIn = calibrated ? (p.y <= L + 0.1) : (p.y <= 85);
      if (xIn && yIn) inside++;
    }
    res.insideCourt = inside / nOk * 100;
  }

  // 복식: 담당 반코트 기준 좌우 편차 + 바깥쪽 이탈(센터 통로가 열린 비율 ~ 복도 폭 1.37m 이상 바깥)
  if (mode === "doubles") {
    const outThr = 1.37 * U;
    const hx0 = res.home.x;
    let out = 0, devSum = 0, outSum = 0;
    for (const p of ok) {
      const outward = side === "ad" ? (hx0 - p.x) : (p.x - hx0); // +면 바깥쪽
      devSum += Math.abs(p.x - hx0);
      outSum += outward;
      if (outward > outThr) out++;
    }
    res.doublesTactic = {
      side: side, lateralDevMean: devSum / nOk, outwardMean: outSum / nOk,
      centerOpenPct: out / nOk * 100
    };
  } else {
    res.doublesTactic = null;
  }

  // 중앙(기준 위치)과의 편차
  const home = res.home;
  let dSum = 0, dMax = 0;
  const dev = ok.map(p => {
    const d = Math.hypot(p.x - home.x, p.y - home.y);
    dSum += d; if (d > dMax) dMax = d;
    return d;
  });
  res.centerDevMean = dSum / nOk;
  res.centerDevMax = dMax;

  // 회복: 이동 정점(국소 최대) 이후 2.5초 내 중앙 쪽으로 되돌아온 비율
  const K = ok.length;
  const big = 0.8 * U;       // 의미 있는 이동 진폭 0.8m 상당
  const win = 1.0;
  const recs = [];
  let lastPeakT = -1e9;
  for (let i = 1; i < K - 1; i++) {
    const ti = ok[i].t, di = dev[i];
    if (ti - lastPeakT < 1.5) continue;
    let isMax = true;
    for (let j = 0; j < K; j++) {
      if (j === i) continue;
      if (Math.abs(ok[j].t - ti) <= win && dev[j] > di) { isMax = false; break; }
    }
    if (!isMax) continue;
    let dBase = di;
    for (let j = 0; j < K; j++) if (ok[j].t < ti && ok[j].t >= ti - 2.5 && dev[j] < dBase) dBase = dev[j];
    if (di - dBase < big) continue;
    let dAfter = di, found = false;
    for (let j = 0; j < K; j++) {
      if (ok[j].t > ti && ok[j].t <= ti + 2.5 && dev[j] < dAfter) { dAfter = dev[j]; found = true; }
    }
    if (!found) continue; // 정점 이후 관측이 없으면 회복을 판정하지 않는다
    const ratio = Math.max(0, Math.min(1, (di - dAfter) / Math.max(di - dBase, 1e-6)));
    recs.push({ peakT: ti, dPeak: di, dBase: dBase, dAfter: dAfter, ratio: ratio });
    lastPeakT = ti;
  }
  res.recovery = {
    count: recs.length,
    ratio: recs.length ? recs.reduce((s, x) => s + x.ratio, 0) / recs.length : null,
    episodes: recs
  };
  res.valid = true;
  return res;
}

// ── 움직임 구간 규칙 태깅 ───────────────────────────────────────────────────
export const TAG_META = {
  split: { label: "스플릿스텝", short: "스플릿", color: "#7c3aed", desc: "잠깐 정지 → 급출발" },
  side: { label: "사이드스텝", short: "사이드", color: "#0d9488", desc: "좌우 횡이동" },
  back: { label: "백페달", short: "백페달", color: "#d97706", desc: "뒤로 물러남(후퇴)" },
  recover: { label: "회복 이동", short: "회복", color: "#15803d", desc: "중앙 복귀" }
};

function smooth3(arr) {
  const n = arr.length;
  const out = new Array(n).fill(0);
  for (let i = 0; i < n; i++) {
    let s = 0, c = 0;
    for (let d = -1; d <= 1; d++) {
      const k = i + d;
      if (k < 0 || k >= n) continue;
      s += arr[k]; c++;
    }
    out[i] = c ? s / c : 0;
  }
  return out;
}

export function tagMovement(track, metrics, opts) {
  const o = opts || {};
  const calibrated = !!track.calibrated;
  const mode = metrics.mode || track.mode || "doubles";
  const W = courtWidth(mode), home = metrics.home || homePosition(mode, calibrated, metrics.side);
  const pts = track.points || [];
  const n = pts.length;
  const U = calibrated ? 1 : 100 / W;
  // 문턱값(속도, m/s 상당): 느림 0.25 · 이동 0.6 · 급출발 1.6
  const vSlow = 0.25 * U, vMove = 0.6 * U, vBurst = 1.6 * U;

  // 중심 차분 속도(±0.35초 안의 검출점)
  const vel = new Array(n).fill(null);
  for (let i = 0; i < n; i++) {
    if (!pts[i].ok) continue;
    let a = -1, b = -1;
    for (let k = i - 1; k >= 0; k--) { if (pts[i].t - pts[k].t > 0.35) break; if (pts[k].ok) { a = k; break; } }
    for (let k = i + 1; k < n; k++) { if (pts[k].t - pts[i].t > 0.35) break; if (pts[k].ok) { b = k; break; } }
    if (a >= 0 && b >= 0) {
      const dt = pts[b].t - pts[a].t;
      if (dt > 1e-6) vel[i] = { x: (pts[b].x - pts[a].x) / dt, y: (pts[b].y - pts[a].y) / dt };
    } else if (b >= 0) {
      const dt = pts[b].t - pts[i].t;
      if (dt > 1e-6) vel[i] = { x: (pts[b].x - pts[i].x) / dt, y: (pts[b].y - pts[i].y) / dt };
    } else if (a >= 0) {
      const dt = pts[i].t - pts[a].t;
      if (dt > 1e-6) vel[i] = { x: (pts[i].x - pts[a].x) / dt, y: (pts[i].y - pts[a].y) / dt };
    }
  }
  const speed = vel.map(v => v ? Math.hypot(v.x, v.y) : 0);
  const sp = smooth3(speed);
  const label = new Array(n).fill(null);

  // 1) 스플릿스텝: 0.2초 이상 느린 구간 뒤 0.75초 안에 급출발(>= vBurst)
  for (let i = 0; i < n; i++) {
    if (!(sp[i] < vSlow) || !pts[i].ok) continue;
    let j = i;
    while (j + 1 < n && sp[j + 1] < vSlow && pts[j + 1].ok) j++;
    const runT = pts[j].t - pts[i].t;
    if (runT >= 0.2) {
      let burst = false;
      for (let k = j + 1; k < n && pts[k].t - pts[j].t <= 0.75; k++) {
        if (pts[k].ok && sp[k] >= vBurst) { burst = true; break; }
      }
      if (burst) {
        // 정지 구간의 마지막 0.5초(준비 동작)만 스플릿스텝으로 표시
        let k = j;
        while (k >= i && pts[j].t - pts[k].t <= 0.5) { label[k] = "split"; k--; }
        label[j] = "split";
      }
    }
    i = j;
  }

  // 2) 나머지 이동 구간 분류
  for (let i = 0; i < n; i++) {
    if (label[i] || !pts[i].ok || !vel[i]) continue;
    const s = sp[i];
    if (s < vMove) continue;
    const v = vel[i];
    const hx = home.x - pts[i].x, hy = home.y - pts[i].y;
    const dh = Math.hypot(hx, hy);
    const towardHome = dh > 1e-6 ? (v.x * hx + v.y * hy) / (s * dh) : 0;
    if (towardHome > 0.6 && dh > 0.6 * U) label[i] = "recover";      // 기준 위치(중앙) 쪽으로 복귀
    else if (v.y / s > 0.5) label[i] = "back";                          // +y = 네트에서 멀어지는 후퇴
    else if (Math.abs(v.x) / s > 0.72) label[i] = "side";              // 좌우 횡이동
    // 네트 쪽 전진은 요청된 4개 태그 밖이라 태그하지 않는다
  }

  // 3) 같은 태그를 이어 붙여 구간으로(0.25초 이하의 짧은 끊김은 이어 붙임)
  const raw = [];
  let cur = null;
  for (let i = 0; i < n; i++) {
    const lb = label[i];
    if (cur) {
      if (lb === cur.type) { cur.i1 = i; cur.t1 = pts[i].t; continue; }
      if (lb === null && pts[i].t - cur.t1 <= 0.25) continue;
      raw.push(cur); cur = null;
    }
    if (lb && pts[i].ok) cur = { type: lb, i0: i, i1: i, t0: pts[i].t, t1: pts[i].t };
  }
  if (cur) raw.push(cur);

  const segs = [];
  for (const s of raw) {
    if (s.t1 - s.t0 < 0.2) continue;
    // 구간 평균 속도·이동량
    let vx = 0, vy = 0, c = 0;
    for (let i = s.i0; i <= s.i1; i++) if (vel[i]) { vx += vel[i].x; vy += vel[i].y; c++; }
    const dx = pts[s.i1].x - pts[s.i0].x, dy = pts[s.i1].y - pts[s.i0].y;
    const meta = TAG_META[s.type];
    segs.push({
      k: segs.length, type: s.type, label: meta.label, short: meta.short, color: meta.color,
      i0: s.i0, i1: s.i1, t0: s.t0, t1: s.t1, dur: s.t1 - s.t0,
      meanSpeed: c ? Math.hypot(vx / c, vy / c) : 0, dx: dx, dy: dy
    });
  }

  const counts = { split: 0, side: 0, back: 0, recover: 0 };
  for (const s of segs) counts[s.type] = (counts[s.type] || 0) + 1;

  // 정지 → 출발 기회 수: (스플릿스텝 수) + (정지 뒤 바로 시작한 이동 구간 수)
  let fastStarts = 0;
  for (const s of segs) {
    if (s.type === "split") continue;
    let quiet = false;
    for (let k = s.i0 - 1; k >= 0 && pts[s.i0].t - pts[k].t <= 0.4; k--) {
      if (pts[k].ok && sp[k] < vSlow) { quiet = true; break; }
    }
    if (quiet) fastStarts++;
  }
  const splitSteps = counts.split || 0;
  const totalOpp = splitSteps + fastStarts;

  return {
    segments: segs, labels: label, counts: counts,
    splitSteps: splitSteps, fastStarts: fastStarts,
    splitRatio: totalOpp ? splitSteps / totalOpp : null,
    vSlow: vSlow, vMove: vMove, vBurst: vBurst
  };
}

// ── 규칙 기반 코칭 조언(측정값만 근거로 쓴다) ───────────────────────────────
function fmt1(v) { return (Math.round(v * 10) / 10).toFixed(1); }
function unitSpeed(m) { return m.calibrated ? "m/s" : "%/s"; }
function unitLen(m) { return m.calibrated ? "m" : "%"; }

export function coachAdvice(m, tags) {
  const out = [];
  if (!m || !m.valid) return out;
  const lat = m.lat, uL = unitLen(m);
  const place = m.mode === "singles" ? "베이스라인 중앙"
    : (m.side === "ad" ? "애드(좌측) 담당 반코트 중앙" : "듀스(우측) 담당 반코트 중앙");
  const z = m.zones || null;
  const recTxt = (m.recovery && m.recovery.count) ? Math.round(m.recovery.ratio * 100) + "%" : "측정 불가";
  const spPct = (tags && tags.splitRatio !== null) ? Math.round(tags.splitRatio * 100) + "%" : "–";
  const zTxt = z ? ("전위 " + Math.round(z.front) + "% · 노맨스랜드 " + Math.round(z.noMansLand) +
    "% · 베이스라인 근처 " + Math.round(z.nearBaseline) + "% · 베이스라인 뒤 " + Math.round(z.behindBaseline) + "%") : "";

  // 0) 노맨스랜드 체류 경고 (미터 캘리브레이션에서만)
  if (z && z.noMansLand >= 25) {
    out.push({ key: "nml", tone: "warn", title: "노맨스랜드 체류 " + Math.round(z.noMansLand) + "%",
      line: "친 뒤 전위로 붙거나 베이스라인으로 확실히 물러나세요. 서비스라인과 베이스라인 사이 어정쩡한 위치에서는 양쪽 공을 다 놓치기 쉬워요.",
      basis: zTxt + " (" + m.nOk + "프레임)" });
  }

  // 1) 전술 조언 — 단식 / 복식
  if (m.mode === "singles") {
    const rec = (m.recovery && m.recovery.count) ? m.recovery.ratio : null;
    const inside = Math.round(m.insideCourt || 0);
    const weak = (rec !== null && rec < 0.5) || m.centerDevMean > 1.8 * (m.U || 1) || inside < 50;
    const basis = "중앙 회복률 " + recTxt + " · 평균 중앙 편차 " + fmt1(m.centerDevMean) + uL +
      " · 코트 안 진입 " + inside + "% · 스플릿스텝 비율 " + spPct + (z ? " · " + zTxt : "");
    out.push({ key: "tactic_singles", tone: weak ? "warn" : "good", title: "단식 전술 — 중앙 회복 · 코트 안 대기",
      line: weak
        ? "상대 코너로 밀어낸 뒤 반대 코너를 막으려면 베이스라인 정중앙으로 먼저 복귀하세요. 코트 안(베이스라인 앞)에서 기다리고, 상대 타점 순간 스플릿스텝으로 첫발을 준비하세요."
        : "중앙 복귀와 코트 안 대기가 안정적입니다. 코너→중앙→반대 코너 전환을 유지하고, 스플릿스텝 비율(" + spPct + ")을 계속 지키세요.",
      basis: basis + (z ? "" : " · 미터 구역은 코트 4점 설정 시 정확 계산") });
  } else if (m.mode === "doubles" && m.doublesTactic) {
    const dt = m.doublesTactic;
    const sideTxt = m.side === "ad" ? "애드(좌측)" : "듀스(우측)";
    const openPct = Math.round(dt.centerOpenPct);
    const backPct = z ? Math.round(z.nearBaseline + z.behindBaseline) : Math.round(m.depth.behind + m.depth.near);
    const basis = "담당 반코트(" + sideTxt + ") 편차 평균 " + fmt1(dt.lateralDevMean) + uL +
      " · 바깥쪽 치우침(센터 통로 열림) " + openPct + "%" +
      (z ? " · 전위 " + Math.round(z.front) + "% · 후위 " + backPct + "% · 노맨스랜드 " + Math.round(z.noMansLand) + "%"
        : " · 화면 아래(후위) " + backPct + "% · 가운데 " + Math.round(m.depth.near) + "% · 위(전위) " + Math.round(m.depth.net) + "%") +
      " · 스플릿스텝 비율 " + spPct + (z ? "" : " · 미터 구역은 코트 4점 설정 시 정확 계산");
    let line, tone = "good";
    if (openPct >= 15) {
      tone = "warn";
      line = "바깥쪽으로 치우쳐 센터 통로가 열렸습니다(이탈 " + openPct + "%). 한 걸음 안쪽(센터 쪽)으로 서서 파트너와 간격을 좁히세요.";
    } else if (z && z.noMansLand >= 25) {
      tone = "warn";
      line = "노맨스랜드 체류 " + Math.round(z.noMansLand) + "% — 친 뒤 전위로 붙거나 베이스라인으로 확실히 물러나세요.";
    } else if (z && (z.front + z.noMansLand) < 15) {
      line = "두 사람 모두 후위에 머물기 쉬운 위치입니다(전위 " + Math.round(z.front) + "%). 친 뒤 한 명이 전위로 올라가 압박하세요.";
    } else {
      line = "담당 반코트 중앙과 전후 위치가 균형적입니다. 바깥으로 벌어지지 않게 유지하고, 파트너와 같은 공을 동시에 치지 않도록 겹침을 주의하세요.";
    }
    out.push({ key: "tactic_doubles", tone: tone, title: "복식 전술 — 담당 구역 " + sideTxt + " 반코트", line: line, basis: basis });
  }

  // 2) 좌우 편중
  const sideKey = lat.right >= lat.left ? "right" : "left";
  const bigP = Math.max(lat.left, lat.right), smallP = Math.min(lat.left, lat.right);
  if (bigP - smallP >= 15 && bigP >= 45) {
    out.push({
      key: "lat", tone: "warn",
      title: (sideKey === "right" ? "우측(화면 오른쪽)" : "좌측(화면 왼쪽)") + " 치우침이 큼",
      line: "랠리 후 " + place + "으로 한 걸음 더 회복하세요.",
      basis: "좌 " + Math.round(lat.left) + "% · 중앙 " + Math.round(lat.center) + "% · 우 " + Math.round(lat.right) + "% (" + m.nOk + "프레임)"
    });
  }

  // 3) 스플릿스텝 비율
  if (tags && tags.splitRatio !== null && (tags.splitSteps + tags.fastStarts) >= 2) {
    const pct = Math.round(tags.splitRatio * 100);
    const basis = "정지→급출발 " + (tags.splitSteps + tags.fastStarts) + "회 중 스플릿스텝 " + tags.splitSteps + "회 (" + pct + "%)";
    if (tags.splitRatio < 0.5) {
      out.push({ key: "split", tone: "warn", title: "급출발 전 스플릿스텝 비율이 낮음",
        line: "상대 임팩트 타이밍에 잔발 점프(스플릿스텝)를 넣어 첫발을 빠르게.", basis: basis });
    } else {
      out.push({ key: "split", tone: "good", title: "스플릿스텝 습관 좋음",
        line: "지금처럼 정지 뒤 잔발 점프로 첫발을 빠르게 가져가세요.", basis: basis });
    }
  }

  // 4) 회복 — 단식은 전술 조언과 별도로 회복 수치를 한 번 더 짚는다
  if (m.mode === "singles") {
    if (m.recovery && m.recovery.count > 0) {
      const pct = Math.round(m.recovery.ratio * 100);
      const basis = "이동 정점 " + m.recovery.count + "회 · 정점 뒤 2.5초 내 중앙 복귀율 " + pct +
        "% · 평균 중앙 편차 " + fmt1(m.centerDevMean) + uL;
      if (m.recovery.ratio < 0.5) {
        out.push({ key: "recover", tone: "warn", title: "이동 후 중앙 회복이 부족",
          line: "이동 정점 뒤 " + place + "까지 반걸음 더 돌아오세요.", basis: basis });
      } else {
        out.push({ key: "recover", tone: "good", title: "회복 이동 양호",
          line: "이동 뒤 " + place + "으로 잘 돌아옵니다. 다음 스플릿스텝을 바로 준비하세요.", basis: basis });
      }
    } else {
      out.push({ key: "recover", tone: "info", title: "크게 벗어난 이동 정점이 없음",
        line: "기준 위치(" + place + ")에서 크게 벗어났다 돌아오는 구간이 뚜렷하지 않았어요.",
        basis: "평균 중앙 편차 " + fmt1(m.centerDevMean) + uL + " · 최대 " + fmt1(m.centerDevMax) + uL });
    }
  }

  // 5) 건너뛰기(상대 %) 모드의 전후 분포 — 미터 구역을 만들 수 없을 때만
  if (!z) {
    const behind = Math.round(m.depth.behind);
    if (behind >= 30) {
      out.push({ key: "depth", tone: "warn", title: "화면 아래쪽(베이스라인 쪽) 체류가 많음",
        line: "한 걸음 앞에서 스플릿스텝으로 기다리세요.",
        basis: "화면 아래 22% " + behind + "% (" + m.nOk + "프레임) · 코트 4점 설정 시 전위/노맨스랜드 구역을 미터로 계산" });
    }
  }

  // 6) 첫발 속도(빠르면 칭찬, 자리가 있으면)
  const fastT = 3.2 * (m.U || 1);
  if (out.length < 5 && m.maxSpeed >= fastT) {
    out.push({ key: "speed", tone: "good", title: "첫발 속도 좋음",
      line: "빠른 첫발을 유지하세요.", basis: "최대 이동 속도(0.3초 창) " + fmt1(m.maxSpeed) + " " + unitSpeed(m) });
  }

  if (!out.length) {
    out.push({ key: "ok", tone: "info", title: "뚜렷한 패턴 이탈 없음",
      line: "측정된 범위에서 큰 좌우 치우침·회복 부족이 보이지 않았어요.",
      basis: "좌 " + Math.round(lat.left) + "% · 중앙 " + Math.round(lat.center) + "% · 우 " + Math.round(lat.right) +
        "% · 평균 중앙 편차 " + fmt1(m.centerDevMean) + uL });
  }
  return out.slice(0, 5);
}

// ── 2.6: 코치 총평(좋은 점 / 나쁜 점 / 다음 연습 포인트) ─────────────────────
//  · 이 구간에서 잰 발 위치·이동 수치만 근거로 만든다(공·상대 추정 없음).
//  · 발 검출률 < 40%면 lowConf=true — 강점·약점을 단정하지 않고 '참고/판단 보류'로 안내한다.
export function coachSummary(m, tags, opts) {
  const o = opts || {};
  const calibrated = !!m.calibrated;
  const nOk = (o.nOk !== undefined ? o.nOk : m.nOk) || 0;
  const N = (o.N !== undefined ? o.N : m.N) || 0;
  const ratio = (m.okRatio !== undefined ? m.okRatio : (N ? nOk / N : 0)) || 0;
  const pct = Math.round(ratio * 100);
  const lowConf = ratio < 0.4;
  const U = m.U || 1;
  const uL = calibrated ? "m" : "%";
  const uS = calibrated ? "m/s" : "%/s";
  const uLs = calibrated ? " m" : "%";
  const f1 = v => (Math.round(v * 10) / 10).toFixed(1);
  const place = m.mode === "singles" ? "베이스라인 정중앙"
    : (m.side === "ad" ? "애드(좌측) 담당 반코트 중앙" : "듀스(우측) 담당 반코트 중앙");
  const z = m.zones || null;
  const zTxt = z ? ("전위 " + Math.round(z.front) + "% · 노맨스랜드 " + Math.round(z.noMansLand) +
    "% · 베이스라인 근처 " + Math.round(z.nearBaseline) + "% · 베이스라인 뒤 " + Math.round(z.behindBaseline) + "%") : "";
  const lat = m.lat || { left: 0, center: 0, right: 0 };
  const rec = (m.recovery && m.recovery.count > 0 && m.recovery.ratio !== null && m.recovery.ratio !== undefined) ? m.recovery : null;
  const recPct = rec ? Math.round(rec.ratio * 100) : null;
  const dt = m.doublesTactic || null;
  const maxSide = Math.max(lat.left, lat.right), minSide = Math.min(lat.left, lat.right);
  const moves = (tags && tags.splitRatio !== null && tags.splitRatio !== undefined) ? ((tags.splitSteps || 0) + (tags.fastStarts || 0)) : 0;
  const good = [], bad = [], drills = [];

  // ✅ 좋은 점 (데이터로 확인된 강점 1~2줄)
  if (rec && recPct >= 50) good.push({
    title: "이동 후 중앙 회복률 " + recPct + "%",
    line: "이동한 뒤 기준 위치(" + place + ")로 잘 돌아와요. 회복 습관이 잡혀 있어요.",
    basis: "이동 정점 " + rec.count + "회 · 정점 뒤 2.5초 내 복귀율 " + recPct + "% (기준 50%)"
  });
  if (z && z.noMansLand < 25) good.push({
    title: "노맨스랜드(중간 지대) 체류 " + Math.round(z.noMansLand) + "%",
    line: "서비스라인과 베이스라인 사이 어정쩡한 위치에 오래 머물지 않아요.", basis: zTxt
  });
  if (m.insideCourt >= 50) good.push({
    title: "코트 안 대기 " + Math.round(m.insideCourt) + "%",
    line: "베이스라인 앞(코트 안)에서 기다려 다음 공에 빨리 반응할 수 있어요.",
    basis: "사이드라인 안 · 베이스라인 앞 체류 " + Math.round(m.insideCourt) + "% (" + nOk + "프레임)"
  });
  if (maxSide - minSide < 15 && maxSide < 45) good.push({
    title: "좌우 쏠림 적음",
    line: "한쪽으로 치우치지 않고 " + (lat.center >= 50 ? "중앙 위주로" : "고르게") + " 자리를 잡아요.",
    basis: "좌 " + Math.round(lat.left) + "% · 중앙 " + Math.round(lat.center) + "% · 우 " + Math.round(lat.right) + "%"
  });
  if (moves >= 2 && tags.splitRatio >= 0.5) good.push({
    title: "스플릿스텝 비율 " + Math.round(tags.splitRatio * 100) + "%",
    line: "정지 뒤 잔발 점프로 첫발을 빠르게 가져가요.",
    basis: "정지→급출발 " + moves + "회 중 스플릿스텝 " + (tags.splitSteps || 0) + "회"
  });
  if (m.maxSpeed >= 3.2 * U) good.push({
    title: "첫발 속도 좋음",
    line: "첫발이 빠릅니다 — 최대 " + f1(m.maxSpeed) + " " + uS + ".",
    basis: "0.3초 창 최대 이동 속도"
  });
  if (z && z.front >= 15) good.push({
    title: "전위(네트 앞) 압박 " + Math.round(z.front) + "%",
    line: "네트 쪽으로 올라가는 적극적인 이동이 있어요.", basis: zTxt
  });
  if (m.centerDevMean <= 1.0 * U) good.push({
    title: "기준 위치 유지 양호",
    line: "기준 위치에서 평균 " + f1(m.centerDevMean) + uLs + " 안에서 움직여요.",
    basis: "평균 중앙 편차 " + f1(m.centerDevMean) + uLs
  });

  // ⚠️ 나쁜 점 / 아쉬운 점 (실제 측정 수치 기반 규칙)
  if (rec && recPct < 50) {
    bad.push({
      title: "타구 후 중앙 복귀가 느려요",
      line: "중앙 회복률 " + recPct + "% (기준 50% 미만) — 반대쪽 코너가 열려 있어요. 이동 뒤 " + place + "까지 반걸음 더 돌아오세요.",
      basis: "이동 정점 " + rec.count + "회 · 정점 뒤 2.5초 내 복귀율 " + recPct + "% · 평균 중앙 편차 " + f1(m.centerDevMean) + uLs
    });
    drills.push("복귀 드릴 — 코너로 1~2스텝 이동한 뒤 2.5초 안에 " + place + "까지 2스텝으로 돌아와 스플릿스텝 (10회 반복).");
  }
  if (z && z.noMansLand >= 30) {
    bad.push({
      title: "중간 지대(노맨스랜드) 체류 비율이 높아요",
      line: "노맨스랜드 체류 " + Math.round(z.noMansLand) + "% — 친 뒤엔 전위로 붙거나 베이스라인으로 확실히 물러나세요.",
      basis: zTxt + " (" + nOk + "프레임)"
    });
    drills.push("친 뒤 이동을 '전위로 올라가기' 아니면 '베이스라인 뒤 1m로 물러나기' 둘 중 하나로 정하고, 서비스라인~베이스라인 사이에서 멈추지 않기.");
  }
  if (m.insideCourt < 15) {
    bad.push({
      title: "베이스라인 뒤에서만 방어적으로 대응해요",
      line: "코트 안(베이스라인 앞) 진입 " + Math.round(m.insideCourt) + "% — 한 걸음 앞에서 스플릿스텝으로 기다리세요.",
      basis: "코트 안(사이드라인 안 · 베이스라인 앞) 체류 비율 " + Math.round(m.insideCourt) + "% (" + nOk + "프레임)"
    });
    drills.push("베이스라인에서 반걸음~한 걸음 앞에 서서 스플릿스텝으로 버티는 드릴 10회.");
  }
  if (dt && dt.centerOpenPct >= 15) {
    bad.push({
      title: "센터 통로가 열려 있어요",
      line: "바깥쪽 이탈 " + Math.round(dt.centerOpenPct) + "% — 담당 반코트 중앙 쪽으로 한 걸음 안쪽으로 서서 파트너와 간격을 좁히세요.",
      basis: "담당 반코트(" + (m.side === "ad" ? "애드·좌측" : "듀스·우측") + ") 편차 평균 " + f1(dt.lateralDevMean) + uLs + " · 바깥 1.37m 초과 체류 " + Math.round(dt.centerOpenPct) + "%"
    });
    drills.push("파트너와 간격 확인 — 담당 반코트 중앙에서 바깥으로 1.37m(복도 폭) 넘게 벌어지지 않게 한 걸음 안쪽으로 서기.");
  }
  if (maxSide - minSide >= 15 && maxSide >= 45) {
    const sideTxt = lat.right >= lat.left ? "우측(화면 오른쪽)" : "좌측(화면 왼쪽)";
    bad.push({
      title: sideTxt + " 치우침이 있어요",
      line: "좌 " + Math.round(lat.left) + "% · 중앙 " + Math.round(lat.center) + "% · 우 " + Math.round(lat.right) + "% — 랠리 후 " + place + "으로 한 걸음 더 복귀하세요.",
      basis: "좌우 3등분 체류 비율 (" + nOk + "프레임)"
    });
    drills.push("좌우로 이동한 뒤 " + place + "로 돌아오는 왕복 스텝 드릴 10회.");
  }
  if (moves >= 2 && tags.splitRatio < 0.5) {
    bad.push({
      title: "급출발 전 스플릿스텝이 부족해요",
      line: "스플릿스텝 비율 " + Math.round(tags.splitRatio * 100) + "% — 상대 타점 순간 잔발 점프가 없으면 첫발이 늦어요.",
      basis: "정지→급출발 " + moves + "회 중 스플릿스텝 " + (tags.splitSteps || 0) + "회"
    });
    drills.push("상대 임팩트 순간 '잔발 점프 → 첫발' 스플릿스텝 20회.");
  }
  if (z && z.behindBaseline >= 50) {
    bad.push({
      title: "베이스라인 뒤 체류가 많아요",
      line: "베이스라인 뒤 체류 " + Math.round(z.behindBaseline) + "% — 수비적으로만 대응하기 쉬워요. 한 걸음 앞에서 기다려 보세요.",
      basis: zTxt
    });
  }
  if (!z && m.depth && m.depth.behind >= 30) {
    bad.push({
      title: "화면 아래(베이스라인 쪽) 체류가 많아요",
      line: "화면 아래 구간 체류 " + Math.round(m.depth.behind) + "% — 한 걸음 앞에서 스플릿스텝으로 기다리세요.",
      basis: "화면 세로 분포 · 아래 " + Math.round(m.depth.behind) + "% · 가운데 " + Math.round(m.depth.near) + "% · 위(네트 쪽) " + Math.round(m.depth.net) + "%"
    });
    drills.push("베이스라인에서 한 걸음 앞으로 나와 기다리는 스플릿스텝 10회.");
  }

  // 발 검출률 < 40%: 과장하지 않고 '참고/판단 보류' 명시
  if (lowConf) {
    if (!good.length) good.push({
      title: "판단 보류 — 강점을 단정하기 어려워요",
      line: "발 검출률이 " + pct + "%(" + nOk + "/" + N + "프레임)로 낮아 좋은 점을 확정하지 않아요. 정밀(풀) 모델이나 더 가까운 구간으로 다시 분석해 보세요.",
      basis: "기준 40% 미만 · 검출된 " + nOk + "프레임만으로 계산"
    });
    drills.unshift("정밀(풀) 모델로 다시 분석하거나 카메라에 더 가까운 랠리 구간(5~15초)을 골라 다시 분석하기.");
  }
  if (!bad.length) bad.push({
    title: "측정된 범위에서 뚜렷한 약점은 보이지 않아요",
    line: lowConf ? "다만 발 검출률이 낮아 수치 자체의 신뢰도가 떨어져요." : "회복·자리·스플릿스텝이 고른 편이에요. 지금 패턴을 유지하세요.",
    basis: lowConf ? "발 검출률 " + pct + "% (기준 40% 미만)" : "측정 항목 모두 기준 안"
  });
  if (!good.length) good.push({
    title: "아직 두드러진 강점은 안 보여요",
    line: "아래 '나쁜 점'과 연습 포인트를 먼저 고치면 바로 좋아져요.", basis: "측정 항목 " + nOk + "프레임"
  });
  if (!drills.length) drills.push("코너 → 중앙 → 반대 코너 전환 드릴 10회 — 코너로 스텝한 뒤 반드시 " + place + "으로 복귀한 다음 스플릿스텝.");
  return {
    target: "가까운 선수 1명", lowConf: lowConf, okRatio: ratio, pct: pct, nOk: nOk, N: N,
    good: good.slice(0, 2), bad: bad.slice(0, 3), drills: drills.slice(0, 2),
    note: lowConf
      ? "발 검출률이 40% 미만이라 좋은 점·나쁜 점은 '참고' 수준이며 단정하지 않았어요(판단 보류). 정밀(풀) 모델로 다시 분석하면 더 믿을 수 있어요."
      : "모든 항목은 이 구간에서 측정된 발 위치·이동 수치에만 근거합니다. 공·상대는 분석하지 않아요."
  };
}

// ── 2.8: 자동 해설 스토리 — 분석이 끝나면 버튼 없이도 바로 보이는 시간순 코치 해설 ──────
//  · 입력: 분석 결과(result) — 감지된 이동 태그 segments · 회복률 · 구역 · 좌우 편중 · 검출률
//  · 출력: 헤드라인 · 시간순 장면 리스트(최대 6) · 종합 한 줄 결론 + 연습 드릴
//  · 공·상대는 쓰지 않는다(측정된 발 움직임만).
const COMMENTARY_LINES = {
  split: "잘 짚었어요! 다음 공 반응 준비 타이밍이 좋아요.",
  side: "옆으로 이동했어요. 타구 후 중앙 복귀까지 확인해 보세요.",
  back: "뒤로 물러났어요. 한 걸음 앞에서 기다리면 다음 공에 더 빨리 반응해요.",
  recover: "기준 위치로 복귀 중이에요. 돌아온 뒤 바로 스플릿스텝을 준비하세요."
};
export function commentaryCoachLine(type) {
  return COMMENTARY_LINES[type] || "발 움직임이 감지됐어요. 위치와 자세를 확인해 보세요.";
}
export function buildCommentary(result) {
  const r = result || {};
  const m = r.metrics || {};
  const t0 = Number(r.t0) || 0;
  const t1 = Number(r.t1) || t0;
  const dur = Math.max(0, t1 - t0);
  const rawSegs = ((r.tags && r.tags.segments) || r.segments || []).slice()
    .sort((a, b) => (Number(a.t0) || 0) - (Number(b.t0) || 0));
  const ratio = (m.okRatio !== undefined) ? m.okRatio : (r.okRatio !== undefined ? r.okRatio : 1);
  const pct = Math.round(Math.max(0, Math.min(1, ratio)) * 100);
  const lowConf = ratio < 0.4;
  const MAX_SCENES = 6;
  let picks = rawSegs.map((s, i) => ({ s: s, i: i }));
  if (picks.length > MAX_SCENES) {
    // 장면이 6개를 넘으면 전체를 고르게 덮도록 시간순으로 6개만 고른다(첫·마지막 포함)
    const step = (picks.length - 1) / (MAX_SCENES - 1);
    const out = [];
    for (let k = 0; k < MAX_SCENES; k++) { const i = Math.round(k * step); out.push({ s: rawSegs[i], i: i }); }
    picks = out;
  }
  const items = picks.map((p, k) => {
    const s = p.s;
    const meta = TAG_META[s.type] || { label: s.label || s.type || "움직임", color: s.color || "#0d9488" };
    const t = Math.round(Math.max(0, (Number(s.t0) || 0) - t0) * 10) / 10;
    const time = t.toFixed(1) + "초";
    const label = s.label || meta.label;
    const text = commentaryCoachLine(s.type);
    const head = time + " · " + label;
    return {
      k: k, i: p.i, t: t, time: time, type: s.type || null, label: label, color: s.color || meta.color,
      dur: (s.dur !== undefined) ? s.dur : Math.max(0, (Number(s.t1) || 0) - (Number(s.t0) || 0)),
      head: head, text: text, line: head + " — " + text
    };
  });
  const headline = "총 " + dur.toFixed(1) + "초 구간에서 움직임 장면 " + rawSegs.length + "개를 분석했어요." +
    (lowConf ? " · 검출률 낮음(" + pct + "%) 참고용" : "");

  // 종합 한 줄 결론 + 연습 드릴 — 회복률·구역·좌우 편중·검출률에서 가장 중요한 1가지
  const calibrated = !!r.calibrated;
  const mode = m.mode || r.mode || "doubles";
  const side = m.side || r.side || "deuce";
  const place = mode === "singles" ? "베이스라인 정중앙"
    : (side === "ad" ? "애드(좌측) 담당 반코트 중앙" : "듀스(우측) 담당 반코트 중앙");
  const z = m.zones || null;
  const lat = m.lat || { left: 0, center: 0, right: 0 };
  const rec = (m.recovery && m.recovery.count > 0 && m.recovery.ratio !== null && m.recovery.ratio !== undefined) ? m.recovery : null;
  const recPct = rec ? Math.round(rec.ratio * 100) : null;
  const tg = r.tags || {};
  const splitRatio = (tg.splitRatio !== undefined && tg.splitRatio !== null) ? tg.splitRatio : (m.splitRatio !== undefined ? m.splitRatio : null);
  const moves = (splitRatio !== null) ? ((tg.splitSteps !== undefined ? tg.splitSteps : (m.splitSteps || 0)) + (tg.fastStarts !== undefined ? tg.fastStarts : (m.fastStarts || 0))) : 0;
  const maxSide = Math.max(lat.left, lat.right), minSide = Math.min(lat.left, lat.right);
  const dt = m.doublesTactic || null;
  let concl;
  if (lowConf) {
    concl = { key: "lowconf", title: "발 검출률이 낮아 참고용이에요",
      text: "발 검출률 " + pct + "%(기준 40% 미만) — 수치는 참고만 하고, 정밀(풀) 모델이나 더 가까운 구간으로 다시 분석해 보세요.",
      drill: "정밀(풀) 모델로 다시 분석하거나 카메라에 더 가까운 5~15초 구간을 골라 다시 분석하기." };
  } else if (rec && recPct < 50) {
    concl = { key: "recover", title: "타구 후 중앙 복귀가 가장 먼저예요",
      text: "중앙 회복률 " + recPct + "%(기준 50% 미만) — 이동한 뒤 " + place + "까지 반걸음 더 돌아오세요.",
      drill: "코너로 1~2스텝 이동 → 2.5초 안에 " + place + "까지 2스텝으로 복귀하고 스플릿스텝 (10회)." };
  } else if (z && z.noMansLand >= 30) {
    concl = { key: "nml", title: "중간 지대(노맨스랜드) 체류가 많아요",
      text: "노맨스랜드 체류 " + Math.round(z.noMansLand) + "% — 친 뒤엔 전위로 붙거나 베이스라인으로 확실히 물러나세요.",
      drill: "친 뒤 이동을 '전위로 올라가기' 아니면 '베이스라인 뒤 1m로 물러나기' 둘 중 하나로 정하고, 서비스라인~베이스라인 사이에서 멈추지 않기." };
  } else if (dt && dt.centerOpenPct >= 15) {
    concl = { key: "center", title: "센터 통로가 열려 있어요",
      text: "바깥쪽 이탈 " + Math.round(dt.centerOpenPct) + "% — 담당 반코트 중앙 쪽으로 한 걸음 안쪽으로 서서 파트너와 간격을 좁히세요.",
      drill: "파트너와 간격 확인 — 담당 반코트 중앙에서 바깥으로 1.37m(복도 폭) 넘게 벌어지지 않게 한 걸음 안쪽으로 서기." };
  } else if (maxSide - minSide >= 15 && maxSide >= 45) {
    const sideTxt = lat.right >= lat.left ? "우측(화면 오른쪽)" : "좌측(화면 왼쪽)";
    concl = { key: "lat", title: sideTxt + " 치우침이 있어요",
      text: "좌 " + Math.round(lat.left) + "% · 중앙 " + Math.round(lat.center) + "% · 우 " + Math.round(lat.right) + "% — 랠리 후 " + place + "으로 한 걸음 더 복귀하세요.",
      drill: "좌우로 이동한 뒤 " + place + "로 돌아오는 왕복 스텝 드릴 10회." };
  } else if (moves >= 2 && splitRatio < 0.5) {
    concl = { key: "split", title: "급출발 전 스플릿스텝이 부족해요",
      text: "스플릿스텝 비율 " + Math.round(splitRatio * 100) + "% — 상대 타점 순간 잔발 점프가 없으면 첫발이 늦어요.",
      drill: "상대 임팩트 순간 '잔발 점프 → 첫발' 스플릿스텝 20회." };
  } else if (z && z.behindBaseline >= 50) {
    concl = { key: "behind", title: "베이스라인 뒤 체류가 많아요",
      text: "베이스라인 뒤 체류 " + Math.round(z.behindBaseline) + "% — 수비적으로만 대응하기 쉬워요. 한 걸음 앞에서 기다려 보세요.",
      drill: "베이스라인에서 반걸음~한 걸음 앞에 서서 스플릿스텝으로 버티는 드릴 10회." };
  } else if (!z && m.depth && m.depth.behind >= 30) {
    concl = { key: "behind", title: "화면 아래(베이스라인 쪽) 체류가 많아요",
      text: "화면 아래 구간 체류 " + Math.round(m.depth.behind) + "% — 한 걸음 앞에서 스플릿스텝으로 기다리세요.",
      drill: "베이스라인에서 한 걸음 앞으로 나와 기다리는 스플릿스텝 10회." };
  } else {
    const bits = [];
    if (recPct !== null) bits.push("중앙 회복률 " + recPct + "%");
    if (z) bits.push("노맨스랜드 " + Math.round(z.noMansLand) + "%");
    if (m.insideCourt !== undefined) bits.push("코트 안 대기 " + Math.round(m.insideCourt) + "%");
    concl = { key: "ok", title: "지금은 고른 편이에요",
      text: (bits.length ? bits.join(" · ") + " — " : "") + "뚜렷한 약점 없이 고른 편이에요. 지금 패턴을 유지하세요.",
      drill: "코너 → 중앙 → 반대 코너 전환 드릴 10회 — 코너로 스텝한 뒤 반드시 " + place + "으로 복귀한 다음 스플릿스텝." };
  }
  return {
    dur: +dur.toFixed(2), durText: dur.toFixed(1) + "초", headline: headline, lowConf: lowConf, pct: pct,
    count: rawSegs.length, shown: items.length, sceneCount: rawSegs.length,
    items: items, conclusion: concl, drill: concl.drill,
    empty: rawSegs.length ? "" : "뚜렷한 이동 태그가 없어요 — 준비·정지 구간으로 보여요.",
    calibrated: calibrated, mode: mode, side: side
  };
}

// "이 순간" 카드: 그 순간의 태그에 맞는 한 줄 조언
export function adviceForTag(type, m, seg) {
  const uL = unitLen(m || { calibrated: true });
  const uS = unitSpeed(m || { calibrated: true });
  if (type === "split") {
    return { title: "스플릿스텝 — 잠깐 정지 → 급출발",
      line: "무게중심을 발 앞꿈치에 두고, 상대 타점 순간 가볍게 잔발 점프로 첫발을 준비하세요.",
      basis: "정지 구간 " + (seg ? fmt1(seg.dur) + "초" : "–") + " 뒤 급출발" };
  }
  if (type === "side") {
    return { title: "사이드스텝 — 좌우 횡이동",
      line: "발을 교차하지 말고 어깨를 네트 쪽으로 유지한 채 옆으로 밀듯 이동하세요.",
      basis: seg ? "횡이동 " + fmt1(Math.abs(seg.dx)) + uL + " · 평균 속도 " + fmt1(seg.meanSpeed) + " " + uS : "" };
  }
  if (type === "back") {
    return { title: "백페달 — 뒤로 물러나는 구간",
      line: "몸을 돌리지 말고 옆으로 열린 자세로 물러나 다음 타점을 준비하세요.",
      basis: seg ? "후퇴 " + fmt1(Math.abs(seg.dy)) + uL + " · 평균 속도 " + fmt1(seg.meanSpeed) + " " + uS : "" };
  }
  if (type === "recover") {
    const place = m && m.mode === "doubles"
      ? (m.side === "ad" ? "애드(좌측) 담당 반코트 중앙" : "듀스(우측) 담당 반코트 중앙")
      : "베이스라인 정중앙";
    return { title: "회복 이동 — 기준 위치(" + place + ")로 복귀",
      line: place + "까지 마저 돌아와 다음 스플릿스텝을 준비하세요.",
      basis: seg ? "기준 위치 쪽 이동 " + fmt1(Math.hypot(seg.dx, seg.dy)) + uL + " · 평균 속도 " + fmt1(seg.meanSpeed) + " " + uS : "" };
  }
  return { title: "정지 또는 약한 움직임 — 준비 구간",
    line: "이 구간에서는 뚜렷한 이동 태그가 없어요. 발 위치와 자세만 확인하세요.",
    basis: "이동 태그 없음" };
}

// ── 1단계 빠른 스캔: 프레임 차분 → 랠리 후보 구간 ───────────────────────────
export function rgbaToGray(rgba) {
  const n = rgba.length >> 2;
  const g = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const j = i << 2;
    g[i] = (rgba[j] * 77 + rgba[j + 1] * 150 + rgba[j + 2] * 29) >> 8;
  }
  return g;
}
export function frameDiff(prev, cur) {
  if (!prev || !cur || prev.length !== cur.length || !cur.length) return 0;
  let s = 0;
  for (let i = 0; i < cur.length; i++) { const d = cur[i] - prev[i]; s += d < 0 ? -d : d; }
  return s / cur.length;
}

// times: 샘플 시각(초), energies: 인접 샘플 평균 픽셀 차이(0..255)
export function segmentsFromEnergy(times, energies, opts) {
  const o = opts || {};
  const n = Math.min(times.length, energies.length);
  const out = { candidates: [], threshold: 0, quiet: 0 };
  if (n < 3) return out;
  const e = energies.slice(0, n);
  const sm = e.map((v, i) => (e[Math.max(0, i - 1)] + 2 * v + e[Math.min(n - 1, i + 1)]) / 4);
  const quiet = quantile(sm.slice(1), 0.25);
  const hi = quantile(sm.slice(1), 0.95);
  const thr = quiet + Math.max(0.28 * (hi - quiet), o.minDelta === undefined ? 1.2 : o.minDelta);
  const gap = o.gapSec === undefined ? 0.9 : o.gapSec;
  const minDur = o.minDur === undefined ? 1.0 : o.minDur;
  const pad = o.pad === undefined ? 0.25 : o.pad;
  const frontPad = o.frontPad === undefined ? 0 : Math.max(0, o.frontPad);   // 2.8: 후보 앞쪽 여유(서브 준비 구간 포함)
  const maxDur = o.maxDur === undefined ? Infinity : o.maxDur;               // 2.8: 후보 최대 길이 상한(초)
  const tEnd = times[n - 1];
  let runs = [], cur = null;
  for (let i = 1; i < n; i++) {
    if (sm[i] > thr) {
      if (!cur) cur = { a: i - 1, b: i, sum: 0, cnt: 0 };
      cur.b = i; cur.sum += sm[i]; cur.cnt++;
    } else if (cur && times[i] - times[cur.b] > gap) {
      runs.push(cur); cur = null;
    }
  }
  if (cur) runs.push(cur);
  const cands = [];
  for (const r of runs) {
    const a = Math.max(0, times[r.a] - pad), b = Math.min(tEnd, times[r.b] + pad);
    if (b - a < minDur) continue;
    cands.push({ t0: +a.toFixed(2), t1: +b.toFixed(2), dur: +(b - a).toFixed(2), mean: +(r.sum / Math.max(1, r.cnt)).toFixed(2) });
  }
  // 붙어 있는 후보 합치기
  const merged = [];
  for (const c of cands) {
    const last = merged[merged.length - 1];
    if (last && c.t0 - last.t1 <= gap) {
      last.t1 = Math.max(last.t1, c.t1); last.dur = +(last.t1 - last.t0).toFixed(2);
      last.mean = +((last.mean + c.mean) / 2).toFixed(2);
    } else merged.push(c);
  }
  // 2.8: 합친 뒤 후보마다 '앞쪽 frontPad초 여유'를 붙인다 — t0 = max(0, rawT0 - frontPad).
  //      최대 길이(maxDur) 상한을 넘으면 앞쪽 여유부터 줄여 랠리 끝은 그대로 둔다.
  for (const c of merged) {
    c.rawT0 = c.t0; c.rawT1 = c.t1;
    let a = Math.max(0, c.t0 - frontPad);
    const b = c.t1;
    if (b - a > maxDur) a = Math.max(0, b - maxDur);
    c.t0 = +a.toFixed(2); c.t1 = +b.toFixed(2); c.dur = +(b - a).toFixed(2);
  }
  out.candidates = merged;
  out.frontPad = frontPad;
  out.threshold = +thr.toFixed(2);
  out.quiet = +quiet.toFixed(2);
  out.smoothed = sm;
  return out;
}
