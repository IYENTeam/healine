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

function setup(mcpBearer = "scoped-test-token") {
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
          assert.equal(body.mcpBearer, mcpBearer);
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

test("an auth service redirect never opens a coaching session", async () => {
  const { env, routes } = setup();
  let redirectMode: RequestInit["redirect"];
  env.HEALINE_AUTH = {
    fetch: async (_url: string, init: RequestInit) => {
      redirectMode = init.redirect;
      return Response.redirect("https://redirect.example/session", 307);
    },
  } as unknown as Fetcher;

  const response = await handleTurn(request(), env);
  assert.equal(redirectMode, "manual");
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: "auth_unavailable" });
  assert.deepEqual(routes, []);
});

test("desktop staging uses exact-origin CORS and delegates Google authorization to the auth binding", async () => {
  const { env, routes } = setup();
  const webOrigin = "http://localhost:8081";
  const seen: Array<string | null> = [];
  env.HEALINE_AUTH = {
    fetch: async (_url: string, init: RequestInit) => {
      const bearer = new Headers(init.headers).get("Authorization");
      seen.push(bearer);
      if (bearer === "Bearer invalid")
        return new Response(null, { status: 401 });
      if (bearer === "Bearer denied")
        return new Response(null, { status: 403 });
      assert.equal(bearer, "Bearer google-id-fixture");
      return Response.json({
        subject: "allowed-subject",
        mcpBearer: "scoped-test-token",
      });
    },
  } as unknown as Fetcher;
  env.HEALINE_STAGING_WEB_ORIGIN = webOrigin;
  const send = (
    path: string,
    bearer: string | null = "google-id-fixture",
    origin = webOrigin,
    method = "POST",
    hostname = "healine-agent-staging.changeroa.workers.dev",
  ) => {
    const headers = new Headers({
      Origin: origin,
      "Content-Type": "application/json",
    });
    if (bearer) headers.set("Authorization", `Bearer ${bearer}`);
    return handleTurn(
      new Request(`https://${hostname}/v1/coach/${path}`, {
        method,
        headers,
        body:
          method === "POST"
            ? JSON.stringify({
                input: "Show a plan",
                threadId: null,
                clientMessageId: id,
              })
            : undefined,
      }),
      env,
    );
  };
  for (const path of ["session", "turn"]) {
    const preflight = await send(path, null, webOrigin, "OPTIONS");
    assert.equal(preflight.status, 204);
    assert.equal(
      preflight.headers.get("Access-Control-Allow-Origin"),
      webOrigin,
    );
    assert.match(
      preflight.headers.get("Access-Control-Allow-Headers")!,
      /Authorization/,
    );
  }
  const otherOrigin = await send(
    "turn",
    null,
    "https://other.example",
    "OPTIONS",
  );
  assert.equal(otherOrigin.status, 403);
  assert.equal(otherOrigin.headers.get("Access-Control-Allow-Origin"), null);
  assert.equal(
    (await send("session", null, webOrigin, "POST", "coach.example")).status,
    404,
  );
  assert.deepEqual(seen, []);
  assert.equal((await send("turn", null)).status, 401);
  const invalid = await send("session", "invalid");
  assert.equal(invalid.status, 401);
  assert.equal(invalid.headers.get("Access-Control-Allow-Origin"), webOrigin);
  assert.equal((await send("turn", "denied")).status, 403);
  const login = await send("session");
  assert.deepEqual(await login.json(), { authenticated: true });
  assert.deepEqual(routes, []);
  const coaching = await send("turn");
  assert.equal(coaching.headers.get("Access-Control-Allow-Origin"), webOrigin);
  assert.deepEqual(await coaching.json(), { threadId: id, text: "A plan" });
  assert.deepEqual(routes, [JSON.stringify(["allowed-subject", id])]);
  delete env.HEALINE_MODEL_API_KEY;
  assert.equal((await send("session")).status, 200);
  assert.equal((await send("turn")).status, 503);
  delete env.HEALINE_AUTH;
  assert.equal((await send("session")).status, 503);
});
