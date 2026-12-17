import assert from "node:assert/strict";
import test from "node:test";
import { parseReply } from "../../src/cards";
import { applySleepResults } from "../src/sleep-cards";

const today = "2026-12-17";
const fixtureDate = "2026-11-07";
const slot = (name: string, props: object) =>
  ["```healine-card", JSON.stringify({ name, props }), "```"].join("\n");
const sleepResult = (body: object, input: object = {}) => ({
  toolName: "get_sleep",
  input,
  output: { content: [{ type: "text", text: JSON.stringify(body) }] },
});

test("replaces the fixture card in place, without marking it personal or changing adjacent slots", () => {
  const nutrition = slot("daily_nutrition", { date: today, status: "empty" });
  const draft = [
    "Summary",
    slot("sleep_summary", { date: fixtureDate, status: "unconnected" }),
    nutrition,
    "Next",
  ].join("\n");
  const props = {
    date: fixtureDate,
    status: "example",
    source: "synthetic_staging_fixture",
    minutes: 320,
    efficiency: 88,
  };
  const reply = applySleepResults(draft, today, [
    sleepResult(
      {
        ok: true,
        meta: { source: "synthetic_staging_fixture", dataMode: "sample" },
        data: { date: fixtureDate, totalMinutes: 320, efficiencyPct: 88 },
      },
      { date: fixtureDate },
    ),
  ]);
  assert.equal(
    reply,
    ["Summary", slot("sleep_summary", props), nutrition, "Next"].join("\n"),
  );
  assert.deepEqual(parseReply(reply)[1], {
    kind: "card",
    card: { name: "sleep_summary", props },
  });
});

for (const [code, status] of [
  ["NOT_FOUND", "empty"],
  ["NOT_CONNECTED", "unconnected"],
  ["UPSTREAM_ERROR", "failed"],
]) {
  test(`maps ${code} to ${status} for the turn's KST date even without a draft card`, () => {
    const reply = applySleepResults("Summary", today, [
      sleepResult({ ok: false, error: { code } }),
    ]);
    assert.deepEqual(parseReply(reply)[1], {
      kind: "card",
      card: { name: "sleep_summary", props: { date: today, status } },
    });
  });
}

test("leaves measured cards and turns without a current sleep result alone", () => {
  const draft = slot("sleep_summary", {
    date: today,
    status: "measured",
    minutes: 320,
    efficiency: 88,
    source: "healine_d1_dump",
    intensity: null,
  });
  const measured = sleepResult({
    ok: true,
    meta: { source: "healine_d1_dump" },
    data: { date: today, totalMinutes: 320, efficiencyPct: 88 },
  });
  assert.equal(applySleepResults(draft, today, [measured]), draft);
  assert.equal(applySleepResults(draft, today, []), draft);
});
