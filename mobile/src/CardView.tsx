import { createContext, useContext, type ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
import { macroEnergy, type Card } from "./cards";

export const light = {
  background: "#f5f5ef",
  surface: "#fffef9",
  text: "#1a2621",
  muted: "#535f57",
  line: "#d2d9d0",
  accent: "#246550",
  soft: "#e5eee4",
};
export const dark: typeof light = {
  background: "#151d19",
  surface: "#202c25",
  text: "#f3f5eb",
  muted: "#b5c3b6",
  line: "#47584b",
  accent: "#a8dcb8",
  soft: "#304538",
};
export const Theme = createContext(light);

export function Body({
  children,
  tone = "text",
}: {
  children: ReactNode;
  tone?: "text" | "muted" | "accent";
}) {
  const colors = useContext(Theme);
  return <Text style={[styles.body, { color: colors[tone] }]}>{children}</Text>;
}

function Shell({
  title,
  status,
  children,
}: {
  title: string;
  status: string;
  children: ReactNode;
}) {
  const colors = useContext(Theme);
  return (
    <View
      style={[
        styles.card,
        { backgroundColor: colors.surface, borderColor: colors.line },
      ]}
    >
      <Text
        accessibilityRole="header"
        style={[styles.title, { color: colors.text }]}
      >
        {title}
      </Text>
      <View style={[styles.badge, { backgroundColor: colors.soft }]}>
        <Body tone="accent">{status}</Body>
      </View>
      {children}
    </View>
  );
}

function Track({
  segments,
}: {
  segments: { fraction: number; color: string }[];
}) {
  const { line } = useContext(Theme);
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.track, { backgroundColor: line }]}
    >
      {segments
        .filter(({ fraction }) => fraction > 0)
        .map(({ fraction, color }) => (
          <View
            key={color}
            style={{
              width: `${Math.min(1, fraction) * 100}%`,
              backgroundColor: color,
            }}
          />
        ))}
    </View>
  );
}

const shortDate = (date: string) => date.slice(5).replace("-", ".");
const sleepStatus = {
  unconnected: [
    "미연결",
    "연결된 수면 계정이 없어요. 계정 연결 상태를 확인해 주세요.",
  ],
  empty: [
    "기록 없음",
    "이 날짜에 가져온 수면 기록이 없어요. 기록이 있는 다른 날짜를 확인해 보세요.",
  ],
  failed: [
    "조회 실패",
    "지금 수면 기록을 불러올 수 없어요. 잠시 뒤 수면 요약을 다시 요청해 주세요.",
  ],
} as const;

export function CardView({ card }: { card: Card }) {
  const colors = useContext(Theme);
  switch (card.name) {
    case "workout_plan": {
      const { date, rows, sleepBasis } = card.props;
      const target = rows.reduce((sum, row) => sum + row.sets, 0);
      const done = rows.reduce((sum, row) => sum + row.completedSets, 0);
      const complete = rows.every((row) => row.completedSets >= row.sets);
      return (
        <Shell
          title="운동 계획"
          status={complete ? "완료" : done > 0 ? "진행 중" : "시작 전"}
        >
          <Body tone="muted">
            {shortDate(date)} · 저장된 계획 · {done}/{target}세트 완료
          </Body>
          {rows.map((row, index) => (
            <View key={index} style={styles.section}>
              <Body>{row.exercise}</Body>
              <Body tone="muted">
                {row.sets}세트 × {row.reps}회 ·{" "}
                {row.kg === null
                  ? "중량 미정"
                  : row.kg === 0
                    ? "맨몸"
                    : `${row.kg} kg`}
              </Body>
              <Track
                segments={[
                  {
                    fraction: row.completedSets / row.sets,
                    color: colors.accent,
                  },
                ]}
              />
              <Body tone="muted">
                {row.completedSets}/{row.sets}세트 완료
                {row.completedSets === 0 ? " · 시작 전" : ""}
              </Body>
            </View>
          ))}
          <Body tone="accent">수면 반영</Body>
          <Body>{sleepBasis}</Body>
        </Shell>
      );
    }
    case "set_feedback": {
      const p = card.props;
      return (
        <Shell
          title="세트 피드백"
          status={p.counted ? "계획에 1세트 반영" : "계획 미연결 · 진행 미반영"}
        >
          <Body>
            {p.kg} kg × {p.reps}회
          </Body>
          <Body tone="muted">
            {p.exercise} · {p.setNumber}세트 기록
          </Body>
          <Body tone="accent">다음 세트 · {p.nextSet}</Body>
          <Body>{p.reason}</Body>
          <Body tone="muted">
            {p.observation
              ? `관찰: ${p.observation}`
              : "관찰 없음 · 확인된 자세 관찰 기록이 없어요."}
          </Body>
        </Shell>
      );
    }
    case "daily_nutrition": {
      const p = card.props;
      return (
        <Shell
          title="오늘 누적 영양"
          status={
            p.status === "empty"
              ? "기록 없음"
              : p.status === "corrected"
                ? "식사 수정 반영"
                : "저장된 합계"
          }
        >
          <Body tone="muted">{shortDate(p.date)} · 한국 시간(KST)</Body>
          {p.status === "empty" ? (
            <Body>
              오늘 기록한 식사가 없어요. 기록을 추가하면 합계를 보여 드릴게요.
            </Body>
          ) : (
            <>
              <Text style={[styles.metric, { color: colors.text }]}>
                {p.kcal.toLocaleString("ko-KR")} kcal
              </Text>
              <MacroBreakdown grams={[p.carbs, p.protein, p.fat]} />
            </>
          )}
        </Shell>
      );
    }
    case "sleep_summary": {
      const p = card.props;
      if (p.status === "measured" || p.status === "example") {
        return (
          <Shell
            title="수면 요약"
            status={p.status === "measured" ? "실측" : "예시"}
          >
            <Body tone="muted">{shortDate(p.date)} · 기록 날짜</Body>
            <Body tone="muted">
              출처: {p.status === "example" ? "설명용 가상 데이터" : p.source}
            </Body>
            <View style={styles.wrap}>
              <View>
                <Body tone="muted">수면 시간</Body>
                <Body>
                  {p.minutes === null
                    ? "기록 없음"
                    : `${Math.floor(p.minutes / 60)}시간 ${p.minutes % 60}분`}
                </Body>
              </View>
              <View>
                <Body tone="muted">수면 효율</Body>
                <Body>
                  {p.efficiency === null ? "기록 없음" : `${p.efficiency}%`}
                </Body>
              </View>
            </View>
            {p.status === "example" ? (
              <Body tone="muted">강도 제안에 사용하지 않아요.</Body>
            ) : p.intensity ? (
              <>
                <Body tone="accent">오늘 강도 · {p.intensity.suggestion}</Body>
                <Body>{p.intensity.reason}</Body>
              </>
            ) : (
              <Body tone="muted">강도를 제안할 근거가 충분하지 않아요.</Body>
            )}
          </Shell>
        );
      }
      const [status, hint] = sleepStatus[p.status];
      return (
        <Shell title="수면 요약" status={status}>
          <Body tone="muted">{shortDate(p.date)} · 조회 날짜</Body>
          <Body>수면 수치를 표시할 수 없어요.</Body>
          <Body tone="muted">{hint}</Body>
        </Shell>
      );
    }
  }
}

function MacroBreakdown({ grams }: { grams: [number, number, number] }) {
  const fractions = macroEnergy(...grams);
  const names = ["탄수화물", "단백질", "지방"];
  const colors = ["#6a9b75", "#b06137", "#54828d"];
  return (
    <>
      <Body tone="accent">에너지 비율</Body>
      {fractions ? (
        <Track
          segments={fractions.map((fraction, i) => ({
            fraction,
            color: colors[i],
          }))}
        />
      ) : null}
      <View style={styles.wrap}>
        {names.map((name, i) => (
          <View key={name}>
            <Body>{name}</Body>
            <Body tone="muted">
              {grams[i]} g
              {fractions ? ` · ${Math.round(fractions[i] * 100)}%` : ""}
            </Body>
          </View>
        ))}
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  body: { fontSize: 15 },
  title: { fontSize: 20, fontWeight: "700" },
  metric: { fontSize: 28, fontWeight: "700" },
  card: { borderWidth: 1, borderRadius: 18, padding: 15, gap: 8 },
  badge: {
    alignSelf: "flex-start",
    maxWidth: "100%",
    borderRadius: 14,
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  section: { gap: 4, marginVertical: 3 },
  track: {
    height: 7,
    borderRadius: 7,
    overflow: "hidden",
    flexDirection: "row",
  },
  wrap: { flexDirection: "row", flexWrap: "wrap", gap: 14 },
});
