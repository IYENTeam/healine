import { safeHttps } from "./links";

const endpoint = safeHttps(process.env.EXPO_PUBLIC_HEALINE_AGENT_URL ?? "");
const issuer = safeHttps(process.env.EXPO_PUBLIC_OIDC_ISSUER ?? "");
const clientId = process.env.EXPO_PUBLIC_OIDC_CLIENT_ID?.trim();
export const googleClientId = process.env.EXPO_PUBLIC_GOOGLE_CLIENT_ID?.trim();
export const stagingEndpoint =
  googleClientId &&
  endpoint?.href ===
    "https://healine-agent-staging.changeroa.workers.dev/v1/coach/turn"
    ? endpoint.href
    : null;

export async function verifyStagingSession(
  endpoint: string,
  bearer: string,
  signal: AbortSignal,
) {
  const response = await fetch(new URL("./session", endpoint), {
    method: "POST",
    headers: { Authorization: `Bearer ${bearer}` },
    redirect: "error",
    credentials: "omit",
    cache: "no-store",
    signal,
  });
  if (response.status === 401 || response.status === 403)
    throw new SessionRejected();
  if (!response.ok || (await response.json()).authenticated !== true)
    throw new Error("Staging login unavailable");
}

export const config =
  endpoint?.pathname === "/v1/coach/turn" &&
  !endpoint.search &&
  issuer &&
  clientId
    ? {
        endpoint: endpoint.href,
        issuer: issuer.href.replace(/\/$/, ""),
        clientId,
      }
    : null;
export const mediaOrigin =
  safeHttps(process.env.EXPO_PUBLIC_PTBOOK_MEDIA_ORIGIN ?? "")?.origin ?? "";

export class SessionRejected extends Error {}

export async function askCoach({
  endpoint,
  token,
  input,
  threadId,
  clientMessageId,
  signal,
  onThread,
  fetchTurn,
}: {
  endpoint: string;
  token: string;
  input: string;
  threadId: string | null;
  clientMessageId: string;
  signal: AbortSignal;
  onThread: (id: string) => void;
  fetchTurn: typeof fetch;
}) {
  const response = await fetchTurn(endpoint, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ input, threadId, clientMessageId }),
    signal,
    redirect: "error",
    credentials: "omit",
  });
  if (response.status === 401 || response.status === 403)
    throw new SessionRejected();
  if (
    !response.ok ||
    !response.headers.get("content-type")?.includes("application/json")
  )
    throw new Error("Coach turn failed");
  const reply = await response.json();
  if (
    typeof reply?.threadId !== "string" ||
    !reply.threadId ||
    (threadId && reply.threadId !== threadId) ||
    typeof reply.text !== "string" ||
    !reply.text.trim() ||
    reply.text.length > 100_000
  )
    throw new Error("Turn ended without a complete reply");
  onThread(reply.threadId);
  return reply.text as string;
}
