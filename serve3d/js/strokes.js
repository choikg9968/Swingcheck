// strokes-3d-pro-v2.4 + 3.12 + 3.13 통합: 9종(서브 v4.3 + 6개 스윙 v2.4.1 + 슬라이스 2종 v1.0)
//   5단계(SPLIT STEP → TAKEBACK → RACKET DROP → CONTACT → FINISH): 포핸드 · 투핸드 백 · 원핸드 백
//   4단계(SPLIT STEP → TURN → CONTACT → FINISH): 포핸드 발리 · 백핸드 발리 · 스매시
//   서브 v4.3: 6단계(READY 준비 → TOSS → TROPHY → RACKET DROP → CONTACT → FINISH) — serve-3d-pro-v42 의 단계 정의 그대로
//   3.12 (2026-12-26): 6개 스윙 첫 단계를 SPLIT STEP(스플릿스텝)으로 — 360 ms 호핑 + 착지(와이드·무릎 굽힘·양손 라켓 앞·왼손 요크) 후 유닛턴.
//   v2.3: 라켓 헤드 노란 원(링)·CONTACT 선버스트 제거(6개 스윙 + 서브 동일) — 라켓 프레임·스트링 면이 그대로 보인다
//   ko: 비교 카드(표준 vs 내 스윙) 임베드 HUD용 짧은 한국어 단계명
// 모든 수치는 meta.measured (리그에 구운 실측 프레임에서 다시 잰 값)에서 채운다.
// 3.13: 참고 영상은 외부 아웃링크(YouTube · Essential Tennis)만 — 영상은 앱에 복제·임베드하지 않는다.
const YT = (id, t) => "https://www.youtube.com/watch?v=" + id + (t ? "&t=" + t + "s" : "");
export const STROKES = [
  { id: "serve", ko: "서브", en: "SERVE", refs: [
    { label: "페더러 서브 슬로모션", url: YT("mKXtVQnqhB4") },
    { label: "서브 3D 분석", url: YT("G8GCLfQ0VkY") },
    { label: "롤랑가로스 2019 슬로모션", url: YT("HV-kblzEnak") } ] },
  { id: "fh", ko: "포핸드", en: "FOREHAND", refs: [
    { label: "페더러 포핸드 슬로모션", url: YT("EFY460oquXw") },
    { label: "포핸드 코트레벨 영상", url: YT("ganuXlG2MBU") },
    { label: "TennisUnleashed 11:08 전 종목", url: YT("lXJGRz1nep8") } ] },
  { id: "bh2", ko: "투핸드 백", en: "2H BACKHAND", refs: [
    { label: "조코비치 투핸드 백", url: YT("6WyMFz4ynl4") },
    { label: "투핸드 백 슬로모션", url: YT("AJxDQ9Zs8pM") } ] },
  { id: "bh1", ko: "원핸드 백", en: "1H BACKHAND", refs: [
    { label: "원핸드 백 정면·측면·후면", url: YT("5_SnJPl4cz4") },
    { label: "페더러 원핸드 백 슬로모션", url: YT("MTP99IHemNA") } ] },
  { id: "fhv", ko: "포핸드 발리", en: "FH VOLLEY", refs: [
    { label: "발리 전용 슬로모션", url: YT("5hVzOCpLNec") },
    { label: "Essential Tennis — 페더러 발리 슬로모션", url: "https://www.essentialtennis.com/roger-federer-volleys-in-super-slow-motion/" } ] },
  { id: "bhv", ko: "백핸드 발리", en: "BH VOLLEY", refs: [
    { label: "발리 전용 슬로모션", url: YT("5hVzOCpLNec") },
    { label: "Essential Tennis — 페더러 발리 슬로모션", url: "https://www.essentialtennis.com/roger-federer-volleys-in-super-slow-motion/" } ] },
  { id: "sm", ko: "스매시", en: "SMASH", refs: [
    { label: "스매시 전용 슬로모션", url: YT("tEqL6hvXNXY") },
    { label: "Essential Tennis — 페더러 오버헤드 슬로모션", url: "https://www.essentialtennis.com/roger-federer-overhead-full-slow-motion/" } ] },
  { id: "fhs", ko: "포핸드 슬라이스", en: "FH SLICE", refs: [
    { label: "TennisUnleashed — 포핸드 슬라이스 (11:08 에서 재생)", url: YT("lXJGRz1nep8", 668) },
    { label: "Essential Tennis — 포핸드 슬라이스 (26:46 에서 재생)", url: YT("GsHLxNBaakU", 1606) },
    { label: "포핸드 코트레벨", url: YT("ganuXlG2MBU") } ] },
  { id: "bhs", ko: "백핸드 슬라이스", en: "BH SLICE", refs: [
    { label: "페더러 백핸드 슬라이스 (Love Tennis 4:55 에서 재생)", url: YT("a8duoNtR6RU", 295) },
    { label: "페더러 백핸드 슬라이스 (Love Tennis 4:59 에서 재생)", url: YT("-CXrTTip_Bw", 299) },
    { label: "TennisUnleashed — 백핸드 슬라이스 (11:08 에서 재생)", url: YT("lXJGRz1nep8", 668) } ] },
];

export function isServeMeta(meta) {
  return !!meta && (meta.id === "serve" || (!meta.id && meta.measured && meta.measured.frames && !meta.measured.stages));
}

const r1 = (x) => Math.round(x * 10) / 10;
const f2 = (x) => (Math.round(x * 100) / 100).toFixed(2);

const STAGE_KO = { split: "스플릿스텝", ready: "준비", takeback: "테이크백", turn: "턴", toss: "토스", trophy: "트로피", drop: "라켓 드롭", contact: "임팩트", finish: "마무리" };
function withKo(arr, tk) {
  for (const s of arr) { if (!s.ko) s.ko = s.key === "takeback" ? (tk || STAGE_KO.takeback) : (STAGE_KO[s.key] || ""); }
  return arr;
}

export function buildStages(meta) {
  if (isServeMeta(meta)) return buildServeStages(meta);
  const S = meta.stages, M = meta.measured, st = M.stages, N = meta.N, fps = meta.fps;
  const id = meta.id;
  const isVolley = id === "fhv" || id === "bhv";
  const isSmash = id === "sm";
  const isSlice = id === "fhs" || id === "bhs";
  const isBh = id === "bh2" || id === "bh1" || id === "bhs";
  const five = S.drop !== undefined && st.drop;
  const mid = (a, b) => Math.round((a + b) / 2);
  const dt = S.contact - S.takeback;
  const peak = M.peak.speed100;
  const cspd = M.head.contactSpeed;
  const faceDeg = Math.round(Math.acos(Math.max(-1, Math.min(1, M.head.faceDotX || 0))) * 180 / Math.PI);
  const bonesR = [[12, 14], [14, 16]];
  const bonesR_L = [[12, 14], [14, 16], [11, 13], [13, 15]];
  const bonesTK = isBh ? [[11, 13], [13, 15], [12, 14], [14, 16]] : bonesR;

  const S0 = (S.split !== undefined) ? S.split : S.ready;          // 3.12: 6개 스윙 첫 단계 = SPLIT STEP (이전 데이터는 READY)
  const st0 = st.split || st.ready || {};
  const splitStep = (S.split !== undefined);
  const split = {
    key: splitStep ? "split" : "ready", num: 1, en: splitStep ? "SPLIT STEP" : "READY", frame: S0,
    range: [0, mid(S0, S.takeback)], ribbon: 0,
    desc: splitStep
      ? (isVolley
        ? `스플릿스텝 착지 — 짧게 호핑해 어깨너비 넘는 스탠스로 내려앉아 무릎을 굽히고 몸을 낮춘다. 컨티넨탈 그립 라켓을 몸 앞에 세우고 왼손은 목(요크)을 잡는다 — 라켓 헤드 ${f2(st0.headY_M)} m · 오른팔꿈치 ${r1(st0.elbowR)}° · 무릎 좌 ${r1(st0.kneeL)}°·우 ${r1(st0.kneeR)}°.`
        : isSmash
          ? `스플릿스텝 착지 — 짧게 호핑해 내려앉으며 양손으로 라켓을 몸 앞에 들고 공을 올려다본다. 여기서 바로 옆으로 돌아 스매시 준비 — 라켓 헤드 ${f2(st0.headY_M)} m · 무릎 좌 ${r1(st0.kneeL)}°·우 ${r1(st0.kneeR)}°.`
          : (id === "bh2"
            ? `스플릿스텝 착지 — 짧게 호핑해 와이드 스탠스로 내려앉고 무릎을 굽혀 몸을 낮춘다. 양손으로 핸들을 잡고(왼손이 오른손 위) 공을 기다린다 — 라켓 헤드 ${f2(st0.headY_M)} m · 오른팔꿈치 ${r1(st0.elbowR)}°·왼팔꿈치 ${r1(st0.elbowL)}° · 무릎 좌 ${r1(st0.kneeL)}°·우 ${r1(st0.kneeR)}°.`
            : `스플릿스텝 착지 — 짧게 호핑해 와이드 스탠스로 내려앉아 무릎을 굽히고 몸을 낮춘다. 양손 라켓을 몸 앞에 두고(왼손은 목) 여기서 유닛턴으로 — 라켓 헤드 ${f2(st0.headY_M)} m · 오른팔꿈치 ${r1(st0.elbowR)}° · 무릎 좌 ${r1(st0.kneeL)}°·우 ${r1(st0.kneeR)}°.`))
      : (isVolley
        ? `앞발을 딛고 라켓을 몸 앞에 세운 준비 자세 — 라켓 헤드 ${f2(st0.headY_M)} m · 오른팔꿈치 ${r1(st0.elbowR)}° · 무릎 좌 ${r1(st0.kneeL)}°·우 ${r1(st0.kneeR)}°.`
        : isSmash
          ? `옆으로 서서 라켓을 들고 공을 올려다보는 준비 자세 — 라켓 헤드 ${f2(st0.headY_M)} m · 무릎 좌 ${r1(st0.kneeL)}°·우 ${r1(st0.kneeR)}°.`
          : (id === "bh2"
            ? `양손으로 핸들을 잡은 준비 자세(왼손이 오른손 바로 위) — 라켓 헤드 ${f2(st0.headY_M)} m · 오른팔꿈치 ${r1(st0.elbowR)}°·왼팔꿈치 ${r1(st0.elbowL)}° · 무릎 좌 ${r1(st0.kneeL)}°·우 ${r1(st0.kneeR)}°.`
            : `어깨너비 스탠스로 라켓을 몸 앞에 — 라켓 헤드 ${f2(st0.headY_M)} m · 오른팔꿈치 ${r1(st0.elbowR)}° · 무릎 좌 ${r1(st0.kneeL)}°·우 ${r1(st0.kneeR)}°.`)),
    bones: bonesR,
    rings: [],
    callouts: [
      { text: splitStep ? `SPLIT STEP · LANDING ${f2(st0.headY_M)} m` : `RACKET HEAD ${f2(st0.headY_M)} m`, at: { racket: true }, ringU: 0.26 },
      { text: `ELBOW ${r1(st0.elbowR)}°`, at: 14, ringU: 0.20 },
    ],
  };

  const tkEn = (isVolley || isSmash) ? "TURN" : "TAKEBACK";
  const sTb = st.takeback;
  const shaftUp = sTb.shaft ? Math.round(Math.acos(Math.max(-1, Math.min(1, sTb.shaft.y))) * 180 / Math.PI) : null;
  const takeback = {
    // v3.7: 5단계 스윙은 테이크백 끝 = mid(takeback, drop) (이전 −1 이 중간 프레임을 비워 stageIndexForFrame 이 finish 로 튀었다)
    key: "takeback", num: 2, en: tkEn, frame: S.takeback, range: [mid(S0, S.takeback) + 1, five ? mid(S.takeback, S.drop) : mid(S.takeback, S.contact)],
    ribbon: five ? Math.min(240, Math.round((S.takeback - S0) * 0.55)) : Math.min(220, Math.round(dt * 0.35)),
    desc: isVolley
      ? `어깨를 돌려 라켓을 세운다(짧은 테이크백) — 라켓 헤드 ${f2(sTb.headY_M)} m · 어깨 기울기 ${r1(sTb.shTilt)}° · 오른팔꿈치 ${r1(sTb.elbowR)}°.`
      : isSmash
        ? `라켓을 등 뒤로 넘기며 어깨를 크게 돌린다 — 라켓 헤드 ${f2(sTb.headY_M)} m · 어깨 기울기 ${r1(sTb.shTilt)}° · 무릎 굽힘 좌 ${r1(M.knee.flexTB_L)}°·우 ${r1(M.knee.flexTB_R)}°.`
        : five
          ? (isSlice
            ? `높은 백스윙 — 라켓 헤드를 ${f2(sTb.headY_M)} m까지 어깨 위로 세워 올림(샤프트 수직에서 ${shaftUp}°) · 라켓 면을 연 채로 · 오른팔꿈치 ${r1(sTb.elbowR)}°${id === "bhs" ? " (높은 엘보 · 왼손은 목 파지)" : " · 왼손은 목에서 떼어 반대팔 균형"} · 무릎 굽힘 좌 ${r1(M.knee.flexTB_L)}°·우 ${r1(M.knee.flexTB_R)}°.`
            : `${id === "bh2" ? "양손 그립" : "높은 루프"} 테이크백 — 어깨 회전 ${r1(sTb.shTurn)}°·힙 코일, 라켓 헤드를 ${f2(sTb.headY_M)} m까지 세워 올림(샤프트 수직에서 ${shaftUp}°, 팁 UP) · 오른팔꿈치 ${r1(sTb.elbowR)}°${id === "bh2" ? `·왼팔꿈치 ${r1(sTb.elbowL)}°` : ""} · 무릎 굽힘 좌 ${r1(M.knee.flexTB_L)}°·우 ${r1(M.knee.flexTB_R)}°.`)
          : `어깨를 돌려 라켓을 뒤로 뺀다 — 라켓 헤드 ${f2(sTb.headY_M)} m · 어깨 기울기 ${r1(sTb.shTilt)}° · 무릎 굽힘 좌 ${r1(M.knee.flexTB_L)}°·우 ${r1(M.knee.flexTB_R)}°.`,
    bones: bonesTK,
    rings: [],
    callouts: five
      ? [
          { text: `TAKEBACK ${f2(sTb.headY_M)} m · TIP UP`, at: { racket: true }, ringU: 0.26 },
          { text: `SHOULDER TURN ${r1(sTb.shTurn)}°`, at: 12, ringU: 0.16 },
          { text: `ELBOW ${r1(sTb.elbowR)}°`, at: 14, ringU: 0.22 },
        ]
      : [
          { text: `${tkEn} ${f2(sTb.headY_M)} m`, at: { racket: true }, ringU: 0.26 },
          { text: `SHOULDER TILT ${r1(sTb.shTilt)}°`, at: 12, ringU: 0.16 },
          { text: `ELBOW ${r1(sTb.elbowR)}°`, at: 14, ringU: 0.22 },
        ],
  };

  const contact = {
    key: "contact", num: five ? 4 : 3, en: "CONTACT", frame: S.contact,
    range: [five ? mid(S.drop, S.contact) + 1 : mid(S.takeback, S.contact) + 1, mid(S.contact, S.finish)],
    ribbon: Math.max(120, dt),
    desc: isSlice
      ? `슬라이스 임팩트 — 높은 곳에서 낮게 깎는 하이-투-로우 컷, 열린 라켓 면으로 공 아래를 친다 · 라켓 헤드 접촉 속도 ${f2(cspd)} m/s(구간 최고 ${f2(peak)} m/s) · 접촉 높이 ${f2(M.head.contactY_M)} m(허리 아래) · 오른팔꿈치 ${r1(st.contact.elbowR)}°${id === "bhs" ? `·왼팔꿈치 ${r1(st.contact.elbowL)}°` : ""} · 면 법선 타겟 +X(${faceDeg}°).`
      : isSmash
      ? `높은 접촉 — 라켓 헤드 접촉 속도 ${f2(cspd)} m/s(구간 최고 ${f2(peak)} m/s) · 접촉 높이 ${f2(M.head.contactY_M)} m(헤드 최고 ${f2(M.head.maxY_M)} m) · 오른팔꿈치 ${r1(st.contact.elbowR)}° · 면 법선 타겟 +X(${faceDeg}°).`
      : isBh
        ? `${id === "bh1" ? "원핸드 임팩트 — 오른팔을 뻗어 단단한 손목으로" : "양손 임팩트"} — 라켓 헤드 접촉 속도 ${f2(cspd)} m/s(구간 최고 ${f2(peak)} m/s) · 접촉 높이 ${f2(M.head.contactY_M)} m · 오른팔꿈치 ${r1(st.contact.elbowR)}°·왼팔꿈치 ${r1(st.contact.elbowL)}° · 면 법선 타겟 +X(${faceDeg}°).`
        : `임팩트 — 라켓 헤드 접촉 속도 ${f2(cspd)} m/s(구간 최고 ${f2(peak)} m/s) · 접촉 높이 ${f2(M.head.contactY_M)} m · 어깨 기울기 ${r1(st.contact.shTilt)}° · 오른팔꿈치 ${r1(st.contact.elbowR)}° · 면 법선 타겟 +X(${faceDeg}°).`,
    bones: isBh ? bonesR_L : bonesR,
    rings: [],
    callouts: [
      { text: `CONTACT HEAD ${f2(cspd)} m/s`, at: { racket: true }, ringU: 0.28 },
      { text: `CONTACT ${f2(M.head.contactY_M)} m`, at: 16, ringU: 0.20 },
      { text: `FACE +X ${faceDeg}°`, at: { mid: [14, 16] } },
    ],
  };

  const finish = {
    key: "finish", num: five ? 5 : 4, en: "FINISH", frame: S.finish, range: [mid(S.contact, S.finish) + 1, N],
    ribbon: Math.min(460, Math.round((S.finish - S.takeback) * 0.9)),
    desc: isSlice
      ? `라켓이 앞으로 길게 뻗어 나가며 마무리(어깨 위로 감지 않는다) · 반대팔은 뒤로 펴 균형 · 라켓 헤드 ${f2(st.finish.headY_M)} m · 오른팔꿈치 ${r1(st.finish.elbowR)}° · 무릎 좌 ${r1(st.finish.kneeL)}°·우 ${r1(st.finish.kneeR)}°.`
      : isVolley
      ? `라켓이 앞으로 뻗어 나가며 마무리 — 라켓 헤드 ${f2(st.finish.headY_M)} m · 무릎 좌 ${r1(st.finish.kneeL)}°·우 ${r1(st.finish.kneeR)}°.`
      : isSmash
        ? `오른쪽 아래로 내려찍으며 마무리 — 라켓 헤드 ${f2(st.finish.headY_M)} m · 무릎 좌 ${r1(st.finish.kneeL)}°·우 ${r1(st.finish.kneeR)}°.`
          : id === "bh1"
          ? `라켓이 어깨 위로 높게 쓸어 올라가며 마무리 — 왼팔(반대팔)은 한 평면으로 뒤(−X)·밖으로 뻗어균형(팔꿈치 150–168° 잠금) · 라켓 헤드 ${f2(st.finish.headY_M)} m · 오른팔꿈치 ${r1(st.finish.elbowR)}°·왼팔꿈치 ${r1(st.finish.elbowL)}° · 무릎 좌 ${r1(st.finish.kneeL)}°·우 ${r1(st.finish.kneeR)}°.`
          : (id === "bh2"
            ? `양손으로 핸들을 끝까지 잡고 라켓이 오른어깨 위로 감기며 마무리(컴팩트 투핸드 피니시) — 라켓 헤드 ${f2(st.finish.headY_M)} m · 어깨 회전 ${r1(st.finish.shTurn)}° · 왼팔꿈치 ${r1(st.finish.elbowL)}° · 무릎 좌 ${r1(st.finish.kneeL)}°·우 ${r1(st.finish.kneeR)}°.`
            : `라켓이 몸 반대쪽 위로 감기며 마무리 — 라켓 헤드 ${f2(st.finish.headY_M)} m · 어깨 회전 ${r1(st.finish.shTurn)}° · 무릎 좌 ${r1(st.finish.kneeL)}°·우 ${r1(st.finish.kneeR)}°.`),
    bones: isBh ? bonesR_L : bonesR,
    rings: [],
    callouts: [
      { text: `FINISH ${f2(st.finish.headY_M)} m`, at: { racket: true }, ringU: 0.26 },
      { text: `KNEE L${r1(st.finish.kneeL)}°·R${r1(st.finish.kneeR)}°`, at: 25, ringU: 0.20 },
    ],
  };

  const tkKo = (isVolley || isSmash) ? "턴" : "테이크백";
  if (!five) return withKo([split, takeback, contact, finish], tkKo);

  // ── 3단계: RACKET DROP (볼 아래로 라켓 헤드가 떨어지는 슬롯) ──
  const sDr = st.drop;
  const belowWrist = +(sDr.wristY_M - sDr.headY_M).toFixed(2);
  const buttFwd = sDr.shaft ? -sDr.shaft.x : 0;                 // 샤프트가 뒤(−X)로 기울수록 버트캡이 앞(+X)을 향한다
  const dtDrop = S.contact - S.drop;
  const vsContact = sDr.headY_M <= M.head.contactY_M
    ? `접촉 높이(${f2(M.head.contactY_M)} m)보다 ${f2(M.head.contactY_M - sDr.headY_M)} m 아래`
    : `접촉 높이(${f2(M.head.contactY_M)} m)보다 ${f2(sDr.headY_M - M.head.contactY_M)} m 위(릴리스 직전 최저점)`;
  const drop = {
    key: "drop", num: 3, en: "RACKET DROP", frame: S.drop,
    range: [mid(S.takeback, S.drop) + 1, mid(S.drop, S.contact)],
    ribbon: Math.max(90, Math.round(S.drop - S.takeback)),
    bones: isBh ? bonesR_L : bonesR,
    rings: [],
    desc: isSlice
      ? `하이-투-로우 컷의 내려오는 구간 — 라켓 헤드가 ${f2(sDr.headY_M)} m(접촉 ${f2(M.head.contactY_M)} m보다 ${f2(Math.max(0, sDr.headY_M - M.head.contactY_M))} m 위) · 손목(${f2(sDr.wristY_M)} m)보다 ${f2(Math.max(0, belowWrist))} m 아래 · 면은 열린 채 유지 · 오른팔꿈치 ${r1(sDr.elbowR)}° · 접촉 ${Math.round(dtDrop)} ms 전.`
      : `라켓 헤드가 ${f2(sDr.headY_M)} m까지 떨어지는 슬롯 — ${vsContact} · 손목(${f2(sDr.wristY_M)} m)보다 ${f2(Math.max(0, belowWrist))} m 아래 · 버트캡이 앞(+X)을 향함(샤프트 앞기울기 ${Math.round(buttFwd * 100)}%) · 어깨 회전 ${r1(sDr.shTurn)}° · 오른팔꿈치 ${r1(sDr.elbowR)}°${id === "bh2" ? `·왼팔꿈치 ${r1(sDr.elbowL)}° (양손 고정)` : ""} · 접촉 ${Math.round(dtDrop)} ms 전.`,
    callouts: [
      { text: `DROP ${f2(sDr.headY_M)} m${sDr.headY_M <= M.head.contactY_M ? " · BELOW BALL" : " · SLOT"}`, at: { racket: true }, ringU: 0.24 },
      { text: `BUTT CAP FWD`, at: 16, ringU: 0.18 },
      { text: `CONTACT −${Math.round(dtDrop)} ms`, at: { racket: true }, ringU: 0.30 },
    ],
  };
  return withKo([split, takeback, drop, contact, finish], tkKo);
}

// ── 서브 v4.2 단계 (serve-3d-pro-v42/js/app.js buildStages 그대로) ──────────────
export function buildServeStages(meta) {
  const M = meta.measured, S = M.frames, N = meta.N;
  const bm = M.ball;
  const rng = (a, b) => [a, b];
  return withKo([
    // 2026-12-23 v4.3: READY(준비) 단계 추가 — 0 ~ 토스 릴리스(S.toss=410) 전까지는 토스가 아직 일어나지 않은 자세다.
    //   그 전에는 TOSS 단계의 "토스 손이 공을 떠나 보냅니다 / TOSS ARM·RELEASE" 콜아웃이 참이 아니어서
    //   t=0.000 s(준비 자세)에 릴리스 수치가 뜨던 문제를 없앴다. 왼손이 공을 라켓 요크(목) 바깥에 대고 있는 자세.
    { key: "ready", num: 1, en: "READY", frame: 0, range: rng(0, Math.max(0, S.toss - 1)), ribbon: 0,
      desc: "스탠스와 그립을 잡고 왼손으로 공을 라켓 요크(목) 바깥에 대고 토스를 준비하는 자세 — 오른손은 핸들, 왼손 손가락이 공을 감쌉니다.",
      bones: [[11, 13], [13, 15], [15, 19]],
      rings: [],
      callouts: [
        { text: "BALL ON YOKE", at: { ball: true }, ringU: 0.22 },
        { text: "GRIP READY", at: 16, ringU: 0.16 },
      ] },
    { key: "toss", num: 2, en: "TOSS", frame: S.toss, range: rng(S.toss, Math.round((S.toss + S.trophy) / 2)), ribbon: 0,
      desc: "토스 손이 공을 떠나 보냅니다 — 실측 왼손 감속 프레임에서 릴리스.",
      bones: [[11, 13], [13, 15], [15, 19]],
      rings: [],
      callouts: [
        { text: `TOSS ARM ${r1(M.elbow.tossL)}°`, at: { mid: [13, 15] } },
        { text: `RELEASE ${bm.releaseM.toFixed(2)} m`, at: { ball: true }, ringU: 0.22 },
      ] },
    { key: "trophy", num: 3, en: "TROPHY", frame: S.trophy, range: rng(Math.round((S.toss + S.trophy) / 2) + 1, Math.round((S.trophy + S.drop) / 2)), ribbon: 0,
      desc: `무릎 최대 굴곡(좌 ${r1(M.knee.flexL)}° · 우 ${r1(M.knee.flexR)}°) · 라켓 샤프트 ${r1(M.trophy.shaftDegHoriz)}° 상방 — 공은 정점에서 멈춥니다.`,
      bones: [[11, 13], [13, 15], [15, 19], [12, 14], [14, 16]],
      rings: [],
      callouts: [
        { text: `KNEE FLEX L${r1(M.knee.flexL)}°·R${r1(M.knee.flexR)}°`, at: 25, ringU: 0.30 },
        { text: `SHOULDER TILT ${r1(M.shoulderTilt.trophy)}°`, at: 12, ringU: 0.16 },
        { text: `BALL APEX ${bm.apexM.toFixed(2)} m`, at: { ball: true }, ringU: 0.22 },
      ] },
    { key: "drop", num: 4, en: "RACKET DROP", frame: S.drop, range: rng(Math.round((S.trophy + S.drop) / 2) + 1, Math.round((S.drop + S.contact) / 2)), ribbon: Math.max(80, S.drop - S.trophy),
      desc: `라켓 헤드가 등 뒤 최저점(${M.head.dropY_M.toFixed(2)} m) — 손목을 젖힌 채 팔이 코일링합니다.`,
      bones: [[12, 14], [14, 16]],
      rings: [],
      callouts: [
        { text: `ELBOW ${r1(M.elbow.dropR)}°`, at: 14, ringU: 0.24 },
        { text: `HEAD LOW ${M.head.dropY_M.toFixed(2)} m`, at: { racket: true }, ringU: 0.24 },
      ] },
    { key: "contact", num: 5, en: "CONTACT", frame: S.contact, range: rng(Math.round((S.drop + S.contact) / 2) + 1, Math.round((S.contact + S.finish) / 2)), ribbon: Math.max(80, S.contact - S.drop),
      desc: `라켓 헤드 최고속 ${M.head.peakSpeed} m/s · 최고점 ${M.head.maxY_M.toFixed(2)} m — 샤프트가 수직을 지나 앞(+${M.shaft.contact.fwdTilt}°)으로 기울는 컨택트, 면 법선 +X(타겟).`,
      bones: [[12, 14], [14, 16]],
      rings: [],
      callouts: [
        { text: `HEAD ${M.head.peakSpeed} m/s · ${M.head.maxY_M.toFixed(2)} m`, at: { racket: true }, ringU: 0.26 },
        { text: `FULL REACH ${r1(M.elbow.contactR)}°`, at: { mid: [14, 16] } },
      ] },
    { key: "finish", num: 6, en: "FINISH", frame: S.finish, range: rng(Math.round((S.contact + S.finish) / 2) + 1, N),
      desc: `왼발이 베이스라인 안 ${M.foot.landingInsideCm} cm에 착지 — 오른발이 뒤로 차오르며 마무리.`,
      bones: [[12, 14], [14, 16]],
      rings: [],
      ribbon: 460,   // v3.7: 중복 선언 ribbon: 46 제거 (마지막 460 만 유효하던 죽은 키)
      callouts: [
        { text: `LAND +${M.foot.landingInsideCm} cm INSIDE`, at: { mid: [27, 31] }, ringU: 0.40 },
        { text: "FINISH ACROSS", at: { mid: [14, 16] } },
      ] },
  ]);
}
