import {
  invokeTurn,
  toInvokeUrl,
  type InvokeTransport,
} from "@guuey/agent-client";
import { safeHttps } from "./links";

const endpoint = safeHttps(process.env.EXPO_PUBLIC_GUUEY_ENDPOINT ?? "");
const issuer = safeHttps(process.env.EXPO_PUBLIC_OIDC_ISSUER ?? "");
const clientId = process.env.EXPO_PUBLIC_OIDC_CLIENT_ID?.trim();
export const config =
  endpoint && issuer && clientId
    ? {
        endpoint: endpoint.href,
        issuer: issuer.href.replace(/\/$/, ""),
        clientId,
      }
    : null;
export const mediaOrigin =
  safeHttps(
    process.env.EXPO_PUBLIC_PTBOOK_MEDIA_ORIGIN ??
      "https://ptbook-mcp.changeroa.workers.dev",
  )?.origin ?? "";

function transport(token: string, fetchStream: typeof fetch): InvokeTransport {
  return async function* ({ url, body, signal }) {
    const response = await fetchStream(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "text/event-stream",
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      signal,
      redirect: "error",
      credentials: "omit",
    });
    if (response.status === 401 || response.status === 403)
      throw new SessionRejected();
    if (
      !response.ok ||
      !response.body ||
      !response.headers.get("content-type")?.includes("text/event-stream")
    ) {
      throw new Error("Unable to open coach stream");
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        yield decoder.decode(value, { stream: true });
      }
      yield decoder.decode();
    } finally {
      await reader.cancel().catch(() => {});
      reader.releaseLock();
    }
  };
}

export class SessionRejected extends Error {}

export async function askCoach({
  endpoint,
  token,
  input,
  threadId,
  clientMessageId,
  signal,
  onThread,
  fetchStream,
}: {
  endpoint: string;
  token: string;
  input: string;
  threadId: string | null;
  clientMessageId: string;
  signal: AbortSignal;
  onThread: (id: string | null) => void;
  fetchStream: typeof fetch;
}) {
  let text = "";
  const body = { input, ...(threadId ? { threadId } : {}), clientMessageId };
  for await (const event of invokeTurn(
    { url: toInvokeUrl(endpoint), body, signal },
    transport(token, fetchStream),
  )) {
    if (event.kind === "session" && event.threadId) onThread(event.threadId);
    if (event.kind === "message") {
      text = event.assistantText;
      if (text.length > 100_000) throw new Error("Reply too long");
      if (
        event.agEvents.some(
          (item) => item.type === "turn.done" && item.outcome !== "ok",
        )
      ) {
        throw new Error("Turn did not complete successfully");
      }
    }
    if (event.kind === "profile-link" || event.kind === "error")
      throw new Error("Coach turn failed");
    if (event.kind === "done") {
      if (event.threadClosed) onThread(null);
      if (
        ["error", "failed", "cancelled", "paused"].includes(
          event.stopReason ?? "",
        ) ||
        !text.trim()
      )
        break;
      return text;
    }
  }
  throw new Error("Turn ended without a complete reply");
}
