// 2.7 전술 코칭 — 상황별 8종 정석(tactics_data.js) + 지금 이 프레임의 실측 발 데이터를 합쳐
//      한 줄 코치 멘트를 만드는 순수 계산 모듈(DOM 없음).
//  · 공·상대는 자동 인식하지 않는다. 사용자가 영상 순간을 보고 상황 버튼을 탭하면
//    "측정된 내 발 위치·구역·좌우 배분·회복률·검출 상태 + 전술 정석"을 합쳐 코칭한다.
//  · 발 검출률 < 40%면 단정하지 않고 문장 끝에 정직하게 "(발 데이터 참고)"를 붙인다.
import { TACTICS_DB, TACTICS_VERSION, TACTICS_PRINCIPLE } from "./tactics_data.js";

export const SITUATIONS = TACTICS_DB.situations || [];
export const SITUATION_IDS = SITUATIONS.map(s => s.id);
export { TACTICS_VERSION, TACTICS_PRINCIPLE };

export function situationById(id) {
  for (const s of SITUATIONS) if (s.id === id) return s;
  return null;
}

export function verdictLabel(v) { return v === "lose" ? "실점" : "득점"; }

function f1(v) { return (Math.round(v * 10) / 10).toFixed(1); }

// 현재 프레임 발 위치 → 전후 구역(코트 4점 m 캘리브레이션이면 실제 m 구역, 화면 %면 화면 기준)
//  key: front(전위·코트 안) / nml(노맨스랜드) / near(베이스라인 근처) / behind(베이스라인 뒤) / none(미검출)
export function zoneOf(ctx) {
  const c = ctx || {};
  const p = c.point;
  const cal = !!c.calibrated;
  const L = c.L || 23.77;
  if (!p || p.ok === false || typeof p.x !== "number" || typeof p.y !== "number" || !isFinite(p.x) || !isFinite(p.y)) {
    return { key: "none", ok: false };
  }
  if (cal) {
    const svc = L / 2 + 6.4;              // 서비스라인 18.285m
    const nearLo = L - 1.0, nearHi = L + 1.0;
    if (p.y < svc) return { key: "front", ok: true, x: p.x, y: p.y, dim: L / 2 - p.y };
    if (p.y < nearLo) return { key: "nml", ok: true, x: p.x, y: p.y };
    if (p.y <= nearHi) return { key: "near", ok: true, x: p.x, y: p.y, dim: Math.abs(p.y - L) };
    return { key: "behind", ok: true, x: p.x, y: p.y, dim: p.y - L };
  }
  // 화면 상대 좌표 % (위=네트/상대 쪽, 아래=내 베이스라인 쪽)
  if (p.y > 78) return { key: "behind", ok: true, x: p.x, y: p.y, dim: p.y };
  if (p.y > 58) return { key: "near", ok: true, x: p.x, y: p.y, dim: p.y };
  return { key: "front", ok: true, x: p.x, y: p.y, dim: p.y };
}

export function posSentence(z, ctx) {
  const c = ctx || {};
  const cal = !!c.calibrated;
  const L = c.L || 23.77;
  if (!z || !z.ok) return "이 순간 발 위치가 검출되지 않았어요.";
  if (cal) {
    if (z.key === "front") return "지금은 전위(네트 앞 " + f1(Math.abs(z.y - L / 2)) + "m)에 있어요.";
    if (z.key === "nml") return "지금은 노맨스랜드(서비스라인~베이스라인 사이)에 있어요.";
    if (z.key === "near") return "지금은 베이스라인 " + f1(Math.abs(z.y - L)) + "m " + (z.y > L ? "뒤" : "앞") + "에 있어요.";
    return "지금은 베이스라인 뒤 " + f1(z.y - L) + "m에서 버티고 있어요.";
  }
  if (z.key === "behind") return "지금은 화면 아래(베이스라인 쪽) " + Math.round(z.y) + "% 지점에 있어요.";
  if (z.key === "near") return "지금은 화면 아래(베이스라인 근처) " + Math.round(z.y) + "% 지점에 있어요.";
  return "지금은 코트 안(화면 위쪽) " + Math.round(z.y) + "% 지점에 있어요.";
}

// 좌우 배분(측정값) — 한쪽 편중이면 "우측 편중 62%라 반대쪽 각이 열려 있어요." 식으로
export function biasSentence(lat) {
  if (!lat) return "";
  const l = Math.round(lat.left || 0), c = Math.round(lat.center || 0), r = Math.round(lat.right || 0);
  const maxP = Math.max(r, l);
  if (maxP >= 55) {
    const side = r >= l ? "우측" : "좌측";
    return side + " 편중 " + maxP + "%라 반대쪽 각이 열려 있어요.";
  }
  return "좌우 배분은 좌 " + l + "%·중앙 " + c + "%·우 " + r + "%로 고른 편이에요.";
}

export function recSentence(m) {
  const rec = m && m.recovery;
  if (rec && rec.count > 0 && rec.ratio !== null && rec.ratio !== undefined) {
    const pct = Math.round(rec.ratio * 100);
    return pct >= 50 ? "중앙 회복률은 " + pct + "%로 잘 돌아오는 편이에요."
      : "중앙 회복률은 " + pct + "%로 복귀가 조금 느린 편이에요.";
  }
  return "이 구간엔 뚜렷한 이동 정점이 없어 회복률은 따로 측정되지 않았어요.";
}

// 상황별 "지금 위치 + 정석" 조언 한 문장
export function adviceSentence(id, z, ctx) {
  const c = ctx || {};
  const key = z && z.ok ? z.key : "none";
  const dt = c.metrics && c.metrics.doublesTactic;
  const openTail = (dt && dt.centerOpenPct >= 15) ? " 센터 통로 열림 " + Math.round(dt.centerOpenPct) + "% — 한 걸음 안쪽으로 서세요." : "";
  switch (id) {
    case "short_ball":
      if (key === "front") return "코트 안에서 잘 기다리고 있어요 — 짧은 공이 오면 그대로 들어가 깊게 어프로치하고 네트로 붙으세요.";
      if (key === "nml") return "노맨스랜드에 있으면 짧은 공에 들어가다 멈칫해요 — 코트 안이나 베이스라인 뒤 중 하나로 확실히 서세요.";
      if (key === "near") return "공이 짧아지면 한두 발 더 앞으로 — 크로스오버 스텝으로 들어가 깊게 어프로치하세요.";
      if (key === "behind") return "짧은 공에 들어가는 첫발이 늦어요 — 상대가 밀려 있으면 미리 두 걸음 앞으로 당겨 서세요.";
      return "짧은 공은 서비스라인 앞으로 두 걸음 들어가 깊게 어프로치하는 게 정석이에요.";
    case "deep_attack":
      if (key === "behind") return "높고 깊게(네트 위 3m 이상) 중앙으로 넘기며 시간을 버세요.";
      if (key === "near") return "한 걸음 더 물러나 높고 깊게 — 그리고 바로 중앙으로 복귀하세요.";
      if (key === "nml") return "깊은 공인데 자리가 어중간해요 — 베이스라인 뒤로 한 걸음 물러나 높고 깊게 보내세요.";
      if (key === "front") return "깊은 공엔 앞 자리를 비워 주세요 — 한 걸음 물러나 높고 깊게 보낸 뒤 중앙으로 돌아오세요.";
      return "높고 깊게 중앙으로 넘겨 시간을 버는 게 수비 정석이에요.";
    case "cross_net":
      if (key === "front") return "전위에 있어요 — 대각 공이 오면 센터라인을 넘어 두 발 더, 대각선 앞으로 나가며 포칭하세요.";
      if (key === "none") return "전위는 서비스라인과 네트 중간·센터에 서서 대각 공이 오면 대각선 앞으로 두 발 넘어가 포칭해요.";
      return "전위 자리가 아니에요 — 서비스라인과 네트 중간·센터 쪽으로 올라가 각을 줄이세요." + openTail;
    case "dtl_net":
      if (key === "front") return "전위에 있어요 — 직선이 열리면 앨리 쪽 1~2스텝, 머리 위로 지나가면 'SWITCH!' 외치고 45°로 빠지세요.";
      if (key === "none") return "전위는 직선 각이 보이면 앨리 쪽으로 붙고, 로브엔 'SWITCH!' 후 45° 서비스라인으로 빠져요.";
      return "전위 자리가 아니면 앨리 커버가 늦어요 — 서비스라인 부근으로 올라와 앨리·센터의 저울을 맞추세요." + openTail;
    case "volley":
      if (key === "front") return "발리 칠 자리예요 — 라켓을 가슴 앞에 세우고 반대발을 내디디며 짧게 펀치하세요.";
      if (key === "near") return "서비스라인 부근이면 한 걸음 더 앞으로 — 네트와 1~1.5m 거리에서 스플릿스텝.";
      if (key === "behind") return "발리가 나올 공엔 아직 뒤예요 — 서비스라인~네트 중간까지 올라가 스플릿스텝으로 기다리세요.";
      if (key === "nml") return "노맨스랜드에선 발리가 어려워요 — 네트 가까이 올라가거나 물러나세요.";
      return "라켓을 가슴 앞에 세우고 반대발을 내디디며 짧게 펀치 — 발리는 스윙이 아니에요.";
    case "smash":
      if (key === "front") return "전위에서 로브가 오면 바로 옆돌기 — 비타격 손으로 공을 가리키며 크로스오버 스텝으로 물러나세요.";
      if (key === "behind") return "뒤로 빠진 자리예요 — 옆돌기·비타격 손 가리키기, 깊은 로브는 한 번 바운드 시킨 뒤 오버헤드로 처리하세요.";
      if (key === "near" || key === "nml") return "로브가 오면 옆으로 돌아서서 비타격 손으로 공을 가리키고 2~3걸음 뒤로 — 높으면 한 번 바운드 시켜도 좋아요.";
      return "로브가 보이면 첫 두 걸음에 옆돌기 — 라켓 세우고 비타격 손으로 공을 가리키며 뒤로 이동하세요.";
    case "lob":
      if (key === "front") return "전위면 로브가 머리 위로 지나가게 두지 말고 'SWITCH!' 외치며 45°로 서비스라인(중앙 T)까지 빠지세요.";
      if (key === "behind") return "후위에서 로브를 받는 자리예요 — 높고 깊게 크로스로 보내고, 상대가 물러서면 둘 다 서비스라인으로 올라오세요.";
      if (key === "near" || key === "nml") return "로브를 받는 자리예요 — 반원으로 돌아 공 뒤에 서서 크로스로 높고 깊게 넘기세요.";
      return "머리 위 로브는 스위치 — 전위는 45° 서비스라인으로, 파트너는 반원으로 돌아 크로스 로브를 받아쳐요.";
    case "serve_plus1":
      if (key === "front") return "첫발이 코트 안으로 잘 들어와 있어요 — 예측한 리턴을 포핸드로 빈 곳에 공격하세요.";
      if (key === "near") return "서비스라인 부근이면 한 걸음 더 앞으로 — 사선 스플릿스텝 후 첫 공을 공략하세요.";
      if (key === "behind") return "서브·리턴 뒤 첫발이 아직 뒤예요 — 서브면 라인 안으로 두 스텝, 리턴이면 두 걸음 들어와 스플릿스텝.";
      if (key === "nml") return "노맨스랜드에 머물면 첫 공이 어려워요 — 서브 후엔 앞으로, 리턴 후엔 두 걸음 들어가세요.";
      return "서브·리턴 다음 첫 공이 점수를 가릅니다 — 첫발을 앞으로 밀고 예측한 곳으로 들어가세요.";
    default:
      return "";
  }
}

// 좌우가 중요한 상황(깊은 공·짧은 공·대각/직선 전위)에만 좌우 배분 문장을 붙인다.
const BIAS_IDS = { short_ball: 1, deep_attack: 1, cross_net: 1, dtl_net: 1 };

// 실측 연동 한 줄 — ctx: {tRel, verdict, calibrated, mode, side, W, L, point, metrics, lowConf}
export function buildLiveLine(sit, ctx) {
  const c = ctx || {};
  const m = c.metrics || {};
  const tRel = Math.max(0, Number(c.tRel) || 0);
  const time = f1(tRel) + "초";
  const ratio = (c.lowConf !== undefined) ? (c.lowConf ? 0 : 1) : (m.okRatio !== undefined ? m.okRatio : 1);
  const lowConf = (c.lowConf !== undefined) ? !!c.lowConf : (ratio < 0.4);
  const z = zoneOf(c);
  const parts = [posSentence(z, c)];
  if (sit && BIAS_IDS[sit.id] && m.lat) parts.push(biasSentence(m.lat));
  const adv = adviceSentence(sit ? sit.id : "", z, c);
  if (adv) parts.push(adv);
  parts.push(recSentence(m));
  let text = time + " " + (sit ? sit.title : "상황") + " — " + parts.join(" ");
  if (lowConf) text += " (발 데이터 참고)";
  return {
    time: time, timeSec: tRel, situation: sit ? sit.id : null, label: sit ? sit.label : "",
    verdict: c.verdict === "lose" ? "lose" : "win", verdictLabel: verdictLabel(c.verdict),
    lowConf: lowConf, zone: z.key, text: text
  };
}
