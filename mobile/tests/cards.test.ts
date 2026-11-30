import assert from "node:assert/strict";
import { test } from "node:test";
import { GuueyJsonV1 } from "@guuey/config";
import { readFileSync } from "node:fs";
import { CARD_UNAVAILABLE, macroEnergy, parseReply } from "../src/cards";
import { mediaLink, proseParts } from "../src/links";

const date = "2026-12-01";
const slot = (name: string, props: object) =>
  `\`\`\`healine-card\n${JSON.stringify({ name, props })}\n\`\`\``;
const plan = slot("workout_plan", {
  date,
  rows: [{ exercise: "스쿼트", sets: 3, reps: 8, kg: 60, completedSets: 1 }],
  sleepBasis: "중량 유지",
});
const nutrition = slot("daily_nutrition", { date, status: "empty" });
const failed = { date, status: "failed" };

for (const [scenario, input, expected] of [
  [
    "valid failed sleep stays a card",
    slot("sleep_summary", failed),
    "sleep_summary",
  ],
  [
    "unknown name falls back in place",
    slot("new_sleep", failed),
    CARD_UNAVAILABLE,
  ],
  [
    "invalid props fall back in place",
    slot("sleep_summary", { ...failed, minutes: "6h" }),
    CARD_UNAVAILABLE,
  ],
  [
    "malformed JSON falls back in place",
    "```healine-card\nnope\n```",
    CARD_UNAVAILABLE,
  ],
  [
    "missing closing fence still allows the next card",
    "```healine-card\nnope",
    CARD_UNAVAILABLE,
  ],
]) {
  test(scenario, () =>
    assert.deepEqual(
      parseReply(["before", plan, input, nutrition, "after"].join("\n")).map(
        (block) => (block.kind === "card" ? block.card.name : block.text),
      ),
      ["before", "workout_plan", expected, "daily_nutrition", "after"],
    ),
  );
}

test("sleep states preserve data type and never allow intensity in examples", () => {
  const stats = { date, minutes: 370, efficiency: 84, source: "import" };
  const intensity = { suggestion: "유지", reason: "수면 시간" };
  for (const props of [
    { date, status: "empty" },
    { date, status: "unconnected" },
    failed,
    { ...stats, status: "measured", intensity },
    { ...stats, status: "example" },
  ]) {
    assert.deepEqual(parseReply(slot("sleep_summary", props)), [
      { kind: "card", card: { name: "sleep_summary", props } },
    ]);
  }
  for (const props of [
    { ...stats, status: "example", intensity },
    { ...stats, status: "measured", minutes: -1, intensity },
    { date: "2026-02-30", status: "failed" },
  ]) {
    assert.deepEqual(parseReply(slot("sleep_summary", props)), [
      { kind: "text", text: CARD_UNAVAILABLE },
    ]);
  }
});

test("set feedback supports unlinked sets without observation", () => {
  const props = {
    exercise: "스쿼트",
    kg: 60,
    reps: 8,
    setNumber: 1,
    counted: false,
    nextSet: "60 kg × 8회",
    reason: "보고한 반복 수",
    observation: null,
  };
  assert.deepEqual(parseReply(slot("set_feedback", props)), [
    { kind: "card", card: { name: "set_feedback", props } },
  ]);
});

test("corrected nutrition carries saved calories and grams; graph uses 4/4/9", () => {
  const props = {
    date,
    status: "corrected",
    kcal: 541,
    carbs: 10,
    protein: 10,
    fat: 80 / 9,
  };
  assert.deepEqual(parseReply(slot("daily_nutrition", props)), [
    { kind: "card", card: { name: "daily_nutrition", props } },
  ]);
  assert.deepEqual(
    macroEnergy(props.carbs, props.protein, props.fat),
    [0.25, 0.25, 0.5],
  );
  assert.equal(macroEnergy(0, 0, 0), null);
});

test("only configured HTTPS upload paths are opened", () => {
  const origin = "https://ptbook.example";
  const signed = `${origin}/upload?token=fake&kind=meal`;
  assert.equal(mediaLink(signed, origin), "meal");
  assert.equal(mediaLink(signed.replace("meal", "squat"), origin), "squat");
  for (const url of [
    signed.replace("https:", "http:"),
    signed.replace("/upload", "/other"),
    `${origin}/upload?kind=meal`,
    signed.replace("ptbook.example", "other.example"),
    signed.replace("ptbook.example", "user@ptbook.example"),
  ])
    assert.equal(mediaLink(url, origin), null);
  assert.deepEqual(proseParts(`업로드: <${signed}>`), [
    "업로드: <",
    signed,
    ">",
  ]);
});

test("the mobile agent config uses authenticated federation and excludes GGUI", () => {
  const doc = GuueyJsonV1.parse(
    JSON.parse(
      readFileSync(new URL("../agent/guuey.json", import.meta.url), "utf8"),
    ),
  );
  assert.equal(doc.agent?.auth, "required");
  assert.equal(doc.agent?.mcpServers?.ggui, false);
  assert.deepEqual(doc.agent?.mcpServers?.ptbook, {
    kind: "external",
    url: "https://ptbook-mcp.changeroa.workers.dev/mcp/",
    federate: true,
  });
});
