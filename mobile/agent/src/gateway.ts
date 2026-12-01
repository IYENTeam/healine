import { z } from "zod";

export const turn = z.strictObject({
  input: z.string().trim().min(1).max(4000),
  threadId: z.uuid().nullable(),
  clientMessageId: z.uuid(),
});

const session = z.strictObject({
  subject: z.string().min(1).max(512),
  mcpBearer: z
    .string()
    .regex(/^[\x21-\x7e]+$/)
    .max(8192),
});

export interface GatewayEnv {
  HEALINE_AUTH?: Fetcher;
  HEALINE_STAGING_WEB_ORIGIN?: string;
  HEALINE_OWNER_TOKEN?: string;
  PTBOOK_HEALINE_OWNER_TOKEN?: string;
  PTBOOK_OWNER_SUB?: string;
  HEALINE_MODEL?: string;
  HEALINE_MODEL_API_KEY?: string;
  PTBOOK_MCP_URL?: string;
  HEALINE_DB?: D1Database;
  HEALINE_MEDIA?: R2Bucket;
  HEALINE_COACH: DurableObjectNamespace;
}

export function result(status: number, body: object) {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

export function mcpUrl(value?: string) {
  if (!value) return null;
  const url = URL.parse(value);
  if (
    !url ||
    url.protocol !== "https:" ||
    url.pathname !== "/mcp/" ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.hostname.endsWith(".invalid")
  )
    return null;
  return url.href;
}

const agentOrigin = "https://healine-agent-staging.changeroa.workers.dev";
const ptbookStaging = "https://ptbook-staging.changeroa.workers.dev/mcp/";
const tokenPattern = /^[!-~]{32,8192}$/;

async function tokenMatches(received: string, expected: string) {
  const digest = async (value: string) =>
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)),
    );
  const [left, right] = await Promise.all([digest(received), digest(expected)]);
  let difference = 0;
  for (let i = 0; i < left.length; i++) difference |= left[i] ^ right[i];
  return difference === 0;
}

export async function handleTurn(
  request: Request,
  env: GatewayEnv,
): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;
  if (path === "/health" && request.method === "GET")
    return result(200, { service: "healine-agent" });
  const login = path === "/v1/coach/session";
  if (!login && path !== "/v1/coach/turn")
    return result(404, { error: "not_found" });
  const staging =
    url.origin === agentOrigin && env.HEALINE_STAGING_WEB_ORIGIN !== undefined;
  if (login && !staging) return result(404, { error: "not_found" });
  if (!staging) return handleCoach(request, env, false, false);

  const origin = URL.parse(env.HEALINE_STAGING_WEB_ORIGIN ?? "");
  if (
    !origin ||
    origin.origin !== env.HEALINE_STAGING_WEB_ORIGIN ||
    (origin.protocol !== "https:" &&
      !(
        origin.protocol === "http:" &&
        ["localhost", "127.0.0.1"].includes(origin.hostname)
      )) ||
    request.headers.get("Origin") !== origin.origin
  )
    return result(403, { error: "origin_not_allowed" });

  const response =
    request.method === "OPTIONS"
      ? new Response(null, {
          status: 204,
          headers: {
            "Access-Control-Allow-Methods": "POST",
            "Access-Control-Allow-Headers": "Authorization, Content-Type",
            "Cache-Control": "no-store",
          },
        })
      : await handleCoach(request, env, true, login);
  const headers = new Headers(response.headers);
  headers.set("Access-Control-Allow-Origin", origin.origin);
  headers.append("Vary", "Origin");
  return new Response(response.body, { status: response.status, headers });
}

async function handleCoach(
  request: Request,
  env: GatewayEnv,
  staging: boolean,
  login: boolean,
) {
  if (request.method !== "POST") return result(404, { error: "not_found" });
  const authorization = request.headers.get("Authorization");
  if (!authorization || !/^Bearer [\x21-\x7e]{1,8192}$/.test(authorization))
    return result(401, { error: "unauthorized" });
  if (
    (!staging && !env.HEALINE_AUTH) ||
    !env.HEALINE_MODEL_API_KEY ||
    !env.HEALINE_MODEL ||
    !env.HEALINE_DB ||
    !env.HEALINE_MEDIA ||
    !mcpUrl(env.PTBOOK_MCP_URL)
  )
    return result(503, { error: "coach_not_configured" });

  try {
    let identity: z.infer<typeof session>;
    if (staging) {
      const ownerToken = env.HEALINE_OWNER_TOKEN ?? "";
      const mcpBearer = env.PTBOOK_HEALINE_OWNER_TOKEN ?? "";
      const owner = session.safeParse({
        subject: env.PTBOOK_OWNER_SUB,
        mcpBearer,
      });
      if (
        !owner.success ||
        !tokenPattern.test(ownerToken) ||
        !tokenPattern.test(mcpBearer) ||
        ownerToken === mcpBearer ||
        mcpUrl(env.PTBOOK_MCP_URL) !== ptbookStaging
      )
        return result(503, { error: "coach_not_configured" });
      if (!(await tokenMatches(authorization.slice(7), ownerToken)))
        return result(401, { error: "unauthorized" });
      identity = owner.data;
    } else {
      const auth = await env.HEALINE_AUTH!.fetch(
        "https://healine-auth.internal/v1/session",
        {
          method: "POST",
          headers: { Authorization: authorization },
          redirect: "manual",
          signal: AbortSignal.timeout(5000),
        },
      );
      if (auth.status === 401 || auth.status === 403)
        return result(auth.status, { error: "unauthorized" });
      // A 3xx is an auth failure; never send the bearer to its Location.
      if (!auth.ok) return result(503, { error: "auth_unavailable" });
      identity = session.parse(await auth.json());
    }
    if (login) return result(200, { authenticated: true });
    const body = turn.safeParse(await readLimitedJson(request));
    if (!body.success) return result(400, { error: "invalid_turn" });
    const threadId = body.data.threadId ?? body.data.clientMessageId;
    const id = env.HEALINE_COACH.idFromName(
      JSON.stringify([identity.subject, threadId]),
    );
    return await env.HEALINE_COACH.get(id).fetch(
      "https://coach.internal/turn",
      {
        method: "POST",
        body: JSON.stringify({
          ...body.data,
          threadId,
          mcpBearer: identity.mcpBearer,
        }),
      },
    );
  } catch {
    return result(502, { error: "coach_unavailable" });
  }
}

async function readLimitedJson(request: Request): Promise<unknown> {
  if (!request.headers.get("Content-Type")?.startsWith("application/json"))
    return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return JSON.parse(text + decoder.decode());
      bytes += value.byteLength;
      if (bytes > 32_768) return null;
      text += decoder.decode(value, { stream: true });
    }
  } catch {
    return null;
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
