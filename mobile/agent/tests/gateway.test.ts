import assert from "node:assert/strict";
import { test } from "node:test";
import { handleTurn, mcpUrl, type GatewayEnv } from "../src/gateway";

const id = "47ec8231-1ff1-4dd6-8613-854a603455a4";
function request(
  body = { input: "Show a plan", threadId: null, clientMessageId: id },
  token = "mobile-test",
) {
  return new Request("https://coach.example/v1/coach/turn", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
}

function setup() {
  const routes: string[] = [];
  const env = {
    HEALINE_MODEL: "fake-model",
    HEALINE_MODEL_API_KEY: "test-key",
    PTBOOK_MCP_URL: "https://ptbook.example/mcp/",
    HEALINE_DB: {},
    HEALINE_MEDIA: {},
    HEALINE_AUTH: {
      fetch: async (_url: string, init: RequestInit) => {
        const token = new Headers(init.headers).get("Authorization");
        return Response.json({
          subject: token,
          mcpBearer: "scoped-test-token",
        });
      },
    },
    HEALINE_COACH: {
      idFromName: (key: string) => {
        routes.push(key);
        return key;
      },
      get: () => ({
        fetch: async (_url: string, init: RequestInit) => {
          const body = JSON.parse(String(init.body));
          assert.equal(body.mcpBearer, "scoped-test-token");
          return Response.json({ threadId: body.threadId, text: "A plan" });
        },
      }),
    },
  } as unknown as GatewayEnv;
  return { env, routes };
}

test("unconfigured staging does not open a DO or fall back to an operator credential", async () => {
  const { env, routes } = setup();
  delete env.HEALINE_AUTH;
  assert.equal((await handleTurn(request(), env)).status, 503);
  assert.deepEqual(routes, []);
  assert.equal(mcpUrl("https://ptbook-staging.invalid/mcp/"), null);
  assert.equal(mcpUrl("http://ptbook.example/mcp/"), null);
});

test("a verified subject scopes the DO even when two users supply the same thread", async () => {
  const { env, routes } = setup();
  const a = await handleTurn(request(), env);
  assert.deepEqual(await a.json(), { threadId: id, text: "A plan" });
  assert.equal(
    (await handleTurn(request(undefined, "other-test"), env)).status,
    200,
  );
  assert.deepEqual(routes, [
    JSON.stringify(["Bearer mobile-test", id]),
    JSON.stringify(["Bearer other-test", id]),
  ]);
});

test("invalid bodies and denied sessions do not reach the DO", async () => {
  const { env, routes } = setup();
  assert.equal(
    (
      await handleTurn(
        request({ input: " ", threadId: null, clientMessageId: id }),
        env,
      )
    ).status,
    400,
  );
  env.HEALINE_AUTH = {
    fetch: async () => new Response(null, { status: 403 }),
  } as unknown as Fetcher;
  assert.equal((await handleTurn(request(), env)).status, 403);
  assert.deepEqual(routes, []);
});
