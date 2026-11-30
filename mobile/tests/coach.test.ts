import assert from "node:assert/strict";
import { test } from "node:test";
import { askCoach, SessionRejected } from "../src/coach";
import { parseReply } from "../src/cards";

const input = {
  endpoint: "https://coach.example",
  token: "test-id-token",
  input: "수면을 보여 주세요",
  threadId: "thread-1",
  clientMessageId: "request-1",
  signal: new AbortController().signal,
  onThread: (_id: string | null) => {},
};
const frame = (event: string, data: unknown) =>
  `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

function stream(frames: string) {
  const bytes = new TextEncoder().encode(frames);
  return new Response(
    new ReadableStream({
      start(controller) {
        for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
        controller.close();
      },
    }),
    { headers: { "Content-Type": "text/event-stream" } },
  );
}

test("Guuey SSE preserves Unicode, thread identity, and card slots across chunks", async () => {
  const reply =
    '안내\n```healine-card\n{"name":"sleep_summary","props":{"date":"2026-12-01","status":"failed"}}\n```\n마무리';
  const threads: (string | null)[] = [];
  const result = await askCoach({
    ...input,
    onThread: (id) => threads.push(id),
    fetchStream: async (url, init) => {
      assert.equal(url, "https://coach.example/agent/invoke");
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
      return stream(
        frame("session", { threadId: "thread-1" }) +
          frame("message", { type: "text.delta", delta: reply }) +
          frame("done", { stopReason: "end_turn" }),
      );
    },
  });
  assert.deepEqual(threads, ["thread-1"]);
  assert.equal(result, reply);
  assert.deepEqual(
    parseReply(result).map((block) => block.kind),
    ["text", "card", "text"],
  );
});

test("an interrupted stream never presents partial content as a successful reply", async () => {
  await assert.rejects(
    askCoach({
      ...input,
      fetchStream: async () =>
        stream(frame("message", { type: "text.delta", delta: "partial" })),
    }),
    /without a complete reply/,
  );
});

test("authentication refusal does not retry anonymously", async () => {
  let attempts = 0;
  await assert.rejects(
    askCoach({
      ...input,
      fetchStream: async () => {
        attempts++;
        return new Response(null, { status: 401 });
      },
    }),
    SessionRejected,
  );
  assert.equal(attempts, 1);
});
