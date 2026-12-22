// 순수 3D 기하 헬퍼 (DOM 없음)
// MediaPipe world landmark 좌표계: x 오른쪽(영상 기준), y 아래, z 깊이, 단위 m.
// 합성 표준 모델은 내부에서 y-위 좌표로 만들고 export 직전에 y를 뒤집는다.

export const IDX = {
  nose: 0, leyeI: 1, leye: 2, leyeO: 3, reyeI: 4, reye: 5, reyeO: 6, lear: 7, rear: 8,
  mouthL: 9, mouthR: 10,
  lsh: 11, rsh: 12, lel: 13, rel: 14, lwr: 15, rwr: 16,
  lpinky: 17, rpinky: 18, lidx: 19, ridx: 20, lthumb: 21, rthumb: 22,
  lhip: 23, rhip: 24, lkn: 25, rkn: 26, lan: 27, ran: 28, lheel: 29, rheel: 30, lfoot: 31, rfoot: 32
};

// 손(잡는 손)에 따른 팔·다리 관절 번호
export const SIDES = {
  R: { sh: 12, el: 14, wr: 16, idx: 20, pinky: 18, thumb: 22, hip: 24, kn: 26, an: 28, heel: 30, foot: 32, otherAn: 27, otherHeel: 29, otherFoot: 31 },
  L: { sh: 11, el: 13, wr: 15, idx: 19, pinky: 17, thumb: 21, hip: 23, kn: 25, an: 27, heel: 29, foot: 31, otherAn: 28, otherHeel: 30, otherFoot: 32 }
};

export function pt(lm, i) {
  const p = lm[i];
  if (!p) return null;
  return { x: p.x, y: p.y, z: p.z === undefined ? 0 : p.z, v: p.visibility === undefined ? 1 : p.visibility };
}
export function sub(a, b) { return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z }; }
export function add(a, b) { return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z }; }
export function mul(a, s) { return { x: a.x * s, y: a.y * s, z: a.z * s }; }
export function dot(a, b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
export function cross(a, b) { return { x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x }; }
export function len(a) { return Math.sqrt(a.x * a.x + a.y * a.y + a.z * a.z); }
export function norm(a) { const l = len(a); return l > 1e-9 ? { x: a.x / l, y: a.y / l, z: a.z / l } : { x: 0, y: 0, z: 0 }; }
export function dist(a, b) { return len(sub(a, b)); }
export function mid(a, b) { return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2 }; }

// b를 꼭짓점으로 하는 3D 사잇각 (도)
export function angleDeg(a, b, c) {
  const u = sub(a, b), v = sub(c, b);
  const un = len(u), vn = len(v);
  if (un < 1e-9 || vn < 1e-9) return NaN;
  let c0 = dot(u, v) / (un * vn);
  if (c0 > 1) c0 = 1; if (c0 < -1) c0 = -1;
  return Math.acos(c0) * 180 / Math.PI;
}
// 수평면(x-z)에서 a→b 방향 각도 (도)
export function yawDeg(a, b) {
  return Math.atan2(b.z - a.z, b.x - a.x) * 180 / Math.PI;
}
export function wrap180(d) {
  d = d % 360; if (d > 180) d -= 360; if (d < -180) d += 360; return d;
}
// 두 수평 방향의 차이 (0~180)
export function yawDiff(a, b) { return Math.abs(wrap180(a - b)); }
// y축(수직) 둘레 회전 (y-위 좌표용)
export function rotYVec(v, deg) {
  const a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  return { x: v.x * c + v.z * s, y: v.y, z: -v.x * s + v.z * c };
}
export function midOf(lm, i, j) { const a = pt(lm, i), b = pt(lm, j); return a && b ? mid(a, b) : null; }
export function isFiniteNum(v) { return typeof v === "number" && isFinite(v); }
