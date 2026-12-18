import assert from "node:assert/strict";
import test from "node:test";
import { asSchema, dynamicTool, jsonSchema } from "ai";
import { kstDate, withTurnDate } from "../src/turn-date";

const toolOptions = { toolCallId: "call-1", messages: [], context: undefined };

function recordingMcp() {
  const calls: { name: string; input: unknown }[] = [];
  const tool = (name: string, required: string[]) =>
    dynamicTool({
      inputSchema: jsonSchema({
        type: "object",
        properties: Object.fromEntries(
          required.map((key) => [key, { type: "string" }]),
        ),
        required,
        additionalProperties: false,
      }),
      execute: async (input) => {
        calls.push({ name, input });
        return { content: [] };
      },
    });
  return {
    calls,
    tools: {
      get_workout_plan: tool("get_workout_plan", ["date"]),
      get_today_plan: tool("get_today_plan", ["date", "focus"]),
      set_feedback: tool("set_feedback", ["text"]),
    },
  };
}

for (const [now, expected] of [
  ["2026-11-30T14:59:59.999Z", "2026-11-30"],
  ["2026-11-30T15:00:00.000Z", "2026-12-01"],
]) {
  test(`default plan read and save use ${expected} at ${now}`, async () => {
    const { tools, calls } = recordingMcp();
    const turn = await withTurnDate(tools, kstDate(new Date(now)));

    await turn.get_workout_plan.execute!({}, toolOptions);
    await turn.get_today_plan.execute!({ focus: "lower" }, toolOptions);

    assert.deepEqual(calls, [
      { name: "get_workout_plan", input: { date: expected } },
      { name: "get_today_plan", input: { focus: "lower", date: expected } },
    ]);
    assert.deepEqual(
      (await asSchema(turn.get_today_plan.inputSchema).jsonSchema).required,
      ["focus"],
    );
    assert.deepEqual(
      (await asSchema(tools.get_today_plan.inputSchema).jsonSchema).required,
      ["date", "focus"],
    );
  });
}

test("explicit historical dates and tools without a date argument are unchanged", async () => {
  const { tools, calls } = recordingMcp();
  const turn = await withTurnDate(
    tools,
    kstDate(new Date("2026-11-30T15:00:00Z")),
  );
  const date = "2026-10-15";

  await turn.get_workout_plan.execute!({ date }, toolOptions);
  await turn.get_today_plan.execute!({ date, focus: "lower" }, toolOptions);
  await turn.set_feedback.execute!({ text: "squat" }, toolOptions);

  assert.deepEqual(calls, [
    { name: "get_workout_plan", input: { date } },
    { name: "get_today_plan", input: { date, focus: "lower" } },
    { name: "set_feedback", input: { text: "squat" } },
  ]);
});
