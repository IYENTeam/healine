import { z } from "zod";

const date = z.iso.date();
const label = z.string().trim().min(1).max(120);
const detail = z.string().trim().min(1).max(500);
const count = z.number().int().nonnegative().max(999);
const positive = count.min(1);
const kg = z.number().nonnegative().max(2000);
const grams = z.number().nonnegative().max(10000);
const pct = z.number().min(0).max(100);
const row = z.strictObject({
  exercise: label,
  sets: positive,
  reps: positive,
  kg: kg.nullable(),
  completedSets: count,
});
const plan = z.strictObject({
  date,
  rows: z.array(row).min(1).max(24),
  sleepBasis: detail,
});
const feedback = z.strictObject({
  exercise: label,
  kg,
  reps: positive,
  setNumber: positive,
  counted: z.boolean(),
  nextSet: label,
  reason: detail,
  observation: detail.nullable(),
});
const nutrition = z.discriminatedUnion("status", [
  z.strictObject({ date, status: z.literal("empty") }),
  z.strictObject({
    date,
    status: z.enum(["saved", "corrected"]),
    kcal: z.number().nonnegative().max(100000),
    carbs: grams,
    protein: grams,
    fat: grams,
  }),
]);
const sleepStats = {
  date,
  source: label,
  minutes: z.number().int().min(0).max(1440).nullable(),
  efficiency: pct.nullable(),
};
const sleep = z.discriminatedUnion("status", [
  z.strictObject({
    ...sleepStats,
    status: z.literal("measured"),
    intensity: z.strictObject({ suggestion: label, reason: detail }).nullable(),
  }),
  z.strictObject({ ...sleepStats, status: z.literal("example") }),
  z.strictObject({ date, status: z.enum(["unconnected", "empty", "failed"]) }),
]);
const cardSchema = z.discriminatedUnion("name", [
  z.strictObject({ name: z.literal("workout_plan"), props: plan }),
  z.strictObject({ name: z.literal("set_feedback"), props: feedback }),
  z.strictObject({ name: z.literal("daily_nutrition"), props: nutrition }),
  z.strictObject({ name: z.literal("sleep_summary"), props: sleep }),
]);
export type Card = z.infer<typeof cardSchema>;
export type Block =
  { kind: "card"; card: Card } | { kind: "text"; text: string };
export const CARD_UNAVAILABLE = "이 카드를 이 화면에서 표시할 수 없어요.";

// One fenced block is one slot. A broken JSON item cannot swallow a later card.
export function parseReply(reply: string): Block[] {
  const blocks: Block[] = [];
  let prose: string[] = [];
  let card: string[] | null = null;
  const flushText = () => {
    const text = prose.join("\n").trim();
    if (text) blocks.push({ kind: "text", text });
    prose = [];
  };
  for (const line of reply.split(/\r?\n/)) {
    if (line.trim() === "```healine-card") {
      flushText();
      if (card !== null) blocks.push({ kind: "text", text: CARD_UNAVAILABLE });
      card = [];
    } else if (card !== null && line.trim() === "```") {
      blocks.push(parseSlot(card.join("\n")));
      card = null;
    } else if (card !== null) {
      card.push(line);
    } else {
      prose.push(line);
    }
  }
  if (card !== null) blocks.push({ kind: "text", text: CARD_UNAVAILABLE });
  flushText();
  return blocks;
}

function parseSlot(payload: string): Block {
  if (payload.length <= 16000) {
    try {
      const result = cardSchema.safeParse(JSON.parse(payload));
      if (result.success) return { kind: "card", card: result.data };
    } catch {
      /* Malformed JSON is local to this slot. */
    }
  }
  return { kind: "text", text: CARD_UNAVAILABLE };
}

export function macroEnergy(carbs: number, protein: number, fat: number) {
  const values = [carbs * 4, protein * 4, fat * 9];
  const total = values.reduce((sum, value) => sum + value, 0);
  return total > 0 ? values.map((value) => value / total) : null;
}
