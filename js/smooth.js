// 좌표 시계열 스무딩 — 사비츠키-골레이(창 5, 차수 2).
//
// 1.1까지는 손목 '속도'에만 3점 이동평균을 걸었고, 각도·스켈레톤은 프레임 원값을 그대로 썼다.
// 프레임 단위 추정 흔들림(지터)이 각도에 그대로 실려 임팩트·국면 경계가 흔들리므로,
// 여기서 랜드마크 좌표(lm·wlm)를 시간축으로 한 번 매끄럽게 만든 뒤 검출·측정에 넘긴다.
//
//  - 창 5, 차수 2 계수: [-3, 12, 17, 12, -3] / 35 (경계는 그 자리에서 쓸 수 있는 점만으로 다시 계산)
//  - 자세가 없는 프레임(null)은 이웃한 유효 프레임 값으로 채워 계산하고, 결과는 다시 null로 되돌린다.
//    (검출 실패 프레임을 가짜 자세로 채우지 않는다)
//  - visibility와 t는 그대로 둔다.
const SG = [-3, 12, 17, 12, -3];
const SG_DIV = 35;

function smoothChannel(vals, okIdx) {
  // vals: number|null, okIdx: 유효 인덱스 목록(오름차순)
  const n = vals.length;
  if (!okIdx.length) return vals.slice();
  const num = i => (i >= 0 && i < n && typeof vals[i] === "number") ? vals[i] : null;
  // null 자리는 앞뒤 유효 값(없으면 한쪽)으로 채운다
  const filled = new Array(n);
  for (let i = 0; i < n; i++) {
    const own = num(i);
    if (own !== null) { filled[i] = own; continue; }
    let a = null, b = null;
    for (let k = okIdx.length - 1; k >= 0; k--) if (okIdx[k] < i) { a = num(okIdx[k]); break; }
    for (let k = 0; k < okIdx.length; k++) if (okIdx[k] > i) { b = num(okIdx[k]); break; }
    filled[i] = (a === null) ? b : (b === null ? a : (a + b) / 2);
  }
  const out = new Array(n);
  for (let i = 0; i < n; i++) {
    if (vals[i] === null || vals[i] === undefined) { out[i] = vals[i]; continue; }
    let s = 0, w = 0;
    for (let k = -2; k <= 2; k++) {
      const j = i + k;
      if (j < 0 || j >= n) continue;
      // 경계에서 모자란 점은 가장 가까운 점으로 대신한다(대칭 반사)
      const jj = j < 0 ? 0 : (j >= n ? n - 1 : j);
      if (num(jj) === null) continue;
      s += SG[k + 2] * filled[jj];
      w += SG[k + 2];
    }
    out[i] = w !== 0 ? s / w : vals[i];
  }
  return out;
}

// frames: [{t, lm:[{x,y,z,visibility}], wlm:[{x,y,z,visibility}]}] → 같은 모양의 새 배열(좌표만 스무딩)
export function smoothFrames(frames) {
  if (!frames || !frames.length) return frames;
  const out = frames.map(f => f ? { t: f.t, lm: f.lm ? f.lm.map(q => (q ? Object.assign({}, q) : q)) : f.lm,
                                    wlm: f.wlm ? f.wlm.map(q => (q ? Object.assign({}, q) : q)) : f.wlm } : f);
  const ok = [];
  for (let i = 0; i < out.length; i++) if (out[i] && out[i].lm && out[i].lm[0]) ok.push(i);
  if (ok.length < 3) return out;

  // 2D 랜드마크: x, y, z 세 채널
  const LM_N = 33;
  for (let li = 0; li < LM_N; li++) {
    for (const ch of ["x", "y", "z"]) {
      const vals = out.map(f => (f && f.lm && f.lm[li] && typeof f.lm[li][ch] === "number") ? f.lm[li][ch] : null);
      const sm = smoothChannel(vals, ok);
      for (let i = 0; i < out.length; i++) {
        const q = out[i] && out[i].lm && out[i].lm[li];
        if (q && sm[i] !== null && sm[i] !== undefined) q[ch] = sm[i];
      }
    }
  }
  // 3D world 랜드마크: 있는 프레임만
  const wOk = [];
  for (let i = 0; i < out.length; i++) if (out[i] && out[i].wlm && out[i].wlm[0]) wOk.push(i);
  if (wOk.length >= 3) {
    for (let li = 0; li < LM_N; li++) {
      for (const ch of ["x", "y", "z"]) {
        const vals = out.map(f => (f && f.wlm && f.wlm[li] && typeof f.wlm[li][ch] === "number") ? f.wlm[li][ch] : null);
        const sm = smoothChannel(vals, wOk);
        for (let i = 0; i < out.length; i++) {
          const q = out[i] && out[i].wlm && out[i].wlm[li];
          if (q && sm[i] !== null && sm[i] !== undefined) q[ch] = sm[i];
        }
      }
    }
  }
  return out;
}

// 각도 시계열의 지터(프레임 간 변화량의 표준편차, 도). 검증·보고용 수치.
export function jitterOf(values) {
  const v = [];
  for (const x of values) if (typeof x === "number" && isFinite(x)) v.push(x);
  if (v.length < 4) return null;
  const d = [];
  for (let i = 1; i < v.length; i++) d.push(v[i] - v[i - 1]);
  const m = d.reduce((s, x) => s + x, 0) / d.length;
  const vr = d.reduce((s, x) => s + (x - m) * (x - m), 0) / d.length;
  return { jitter: Math.sqrt(vr), meanAbs: d.reduce((s, x) => s + Math.abs(x), 0) / d.length, n: v.length };
}
