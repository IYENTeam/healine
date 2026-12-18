const date = "2026-12-01";
const slot = (name: string, props: object) =>
  `\`\`\`healine-card\n${JSON.stringify({ name, props })}\n\`\`\``;
const plan = slot("workout_plan", {
  date,
  rows: [
    { exercise: "스쿼트", sets: 3, reps: 8, kg: 60, completedSets: 1 },
    {
      exercise: "루마니안 데드리프트",
      sets: 3,
      reps: 10,
      kg: 40,
      completedSets: 0,
    },
  ],
  sleepBasis: "가져온 수면 시간이 짧아 오늘은 중량을 유지해요.",
});
const nutrition = {
  date,
  status: "saved",
  kcal: 1550,
  carbs: 185,
  protein: 90,
  fat: 50,
};
const measured = {
  date,
  status: "measured",
  source: "테스트용 가져온 기록",
  minutes: 370,
  efficiency: 84,
  intensity: { suggestion: "중량 유지", reason: "기록된 수면 시간이 짧아요." },
};
const feedback = {
  exercise: "스쿼트",
  kg: 60,
  reps: 8,
  setNumber: 1,
  counted: true,
  nextSet: "60 kg × 8회",
  reason: "보고한 반복 수가 목표에 도달했어요.",
  observation: "마지막 두 번의 속도가 느려졌어요.",
};
export const preview = [
  "가상 데이터 · 정상 조합",
  plan,
  slot("sleep_summary", measured),
  slot("daily_nutrition", nutrition),
  "정상 조합 뒤 대화입니다.",
  "가상 데이터 · 미등록 이름",
  plan,
  slot("future_card", measured),
  slot("daily_nutrition", nutrition),
  "대체 뒤 대화입니다.",
  "가상 데이터 · 잘못된 속성",
  plan,
  slot("sleep_summary", { ...measured, minutes: "6시간" }),
  slot("daily_nutrition", nutrition),
  "대체 뒤 대화입니다.",
  "개별 상태",
  slot("set_feedback", feedback),
  slot("set_feedback", { ...feedback, counted: false, observation: null }),
  slot("daily_nutrition", {
    ...nutrition,
    status: "corrected",
    carbs: 202,
    kcal: 1618,
  }),
  slot("daily_nutrition", { date, status: "empty" }),
  slot("sleep_summary", {
    date,
    status: "example",
    source: "가상 데이터",
    minutes: 370,
    efficiency: 84,
  }),
  ...["unconnected", "empty", "failed"].map((status) =>
    slot("sleep_summary", { date, status }),
  ),
].join("\n");
