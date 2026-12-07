import assert from "node:assert/strict";
import { test } from "node:test";
import { askCoach, SessionRejected } from "../src/coach";
import { parseReply } from "../src/cards";

const input = {
  endpoint: "https://coach.example/v1/coach/turn",
  token: "test-id-token",
  input: "수면을 보여 주세요",
  threadId: "thread-1",
  clientMessageId: "request-1",
  signal: new AbortController().signal,
  onThread: (_id: string | null) => {},
};
test("Healine replies preserve thread identity and card slots", async () => {
  const reply =
    '안내\n```healine-card\n{"name":"sleep_summary","props":{"date":"2026-12-01","status":"failed"}}\n```\n마무리';
  const threads: (string | null)[] = [];
  const result = await askCoach({
    ...input,
    onThread: (id) => threads.push(id),
    fetchTurn: async (url, init) => {
      assert.equal(url, "https://coach.example/v1/coach/turn");
      assert.equal(
        new Headers(init?.headers).get("Authorization"),
        "Bearer test-id-token",
      );
      assert.equal(init?.redirect, "error");
      assert.equal(init?.credentials, "omit");
      assert.deepEqual(JSON.parse(String(init?.body)), {
        input: input.input,
        threadId: input.threadId,
        clientMessageId: input.clientMessageId,
      });
      return Response.json({ threadId: input.threadId, text: reply });
    },
  });
  assert.deepEqual(threads, ["thread-1"]);
  assert.equal(result, reply);
  assert.deepEqual(
    parseReply(result).map((block) => block.kind),
    ["text", "card", "text"],
  );
});

test("an incomplete reply is not accepted as a successful turn", async () => {
  await assert.rejects(
    askCoach({
      ...input,
      fetchTurn: async () => Response.json({ threadId: input.threadId }),
    }),
    /without a complete reply/,
  );
});

test("authentication refusal does not retry anonymously", async () => {
  let attempts = 0;
  await assert.rejects(
    askCoach({
      ...input,
      fetchTurn: async () => {
        attempts++;
        return new Response(null, { status: 401 });
      },
    }),
    SessionRejected,
  );
  assert.equal(attempts, 1);
});
