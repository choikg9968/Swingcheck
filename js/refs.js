// 3.15: 스윙별 참고 영상(REF_YT) 아웃링크 — 3.13에서 app.js 안에 있던 표를 단일 출처로 분리.
// 영상은 앱에 복제·임베드하지 않고, 외부(YouTube · Essential Tennis)로 새 탭에서 열리는 링크만 둔다.
export const REF_YT = {
  serve: { url: "https://www.youtube.com/watch?v=mKXtVQnqhB4", title: "페더러 서브 슬로모션 · https://www.youtube.com/watch?v=mKXtVQnqhB4 · https://www.youtube.com/watch?v=HV-kblzEnak" },
  fh: { url: "https://www.youtube.com/watch?v=EFY460oquXw", title: "페더러 포핸드 슬로모션 · https://www.youtube.com/watch?v=ganuXlG2MBU · https://www.youtube.com/watch?v=lXJGRz1nep8" },
  bh2: { url: "https://www.youtube.com/watch?v=6WyMFz4ynl4", title: "조코비치 투핸드 백 · https://www.youtube.com/watch?v=AJxDQ9Zs8pM" },
  bh1: { url: "https://www.youtube.com/watch?v=5_SnJPl4cz4", title: "원핸드 백 정면·측면·후면 · https://www.youtube.com/watch?v=MTP99IHemNA" },
  fhv: { url: "https://www.youtube.com/watch?v=5hVzOCpLNec", title: "발리 전용 슬로모션 · https://www.essentialtennis.com/roger-federer-volleys-in-super-slow-motion/" },
  bhv: { url: "https://www.youtube.com/watch?v=5hVzOCpLNec", title: "발리 전용 슬로모션 · https://www.essentialtennis.com/roger-federer-volleys-in-super-slow-motion/" },
  sm: { url: "https://www.youtube.com/watch?v=tEqL6hvXNXY", title: "스매시 전용 슬로모션 · https://www.essentialtennis.com/roger-federer-overhead-full-slow-motion/" },
  fhs: { url: "https://www.youtube.com/watch?v=lXJGRz1nep8&t=668s", title: "TennisUnleashed — 포핸드 슬라이스 11:08 · https://www.youtube.com/watch?v=GsHLxNBaakU&t=1606s · https://www.youtube.com/watch?v=ganuXlG2MBU" },
  bhs: { url: "https://www.youtube.com/watch?v=a8duoNtR6RU&t=295s", title: "페더러 백핸드 슬라이스 4:55 · https://www.youtube.com/watch?v=-CXrTTip_Bw&t=299s · https://www.youtube.com/watch?v=lXJGRz1nep8&t=668s" }
};

export function refYtOf(stroke) {
  return REF_YT[stroke] || null;
}
