import { Agent } from "agents";
import { experimental_createMCPClient } from "@ai-sdk/mcp";
import { createOpenAI } from "@ai-sdk/openai";
import { generateText, stepCountIs, type ModelMessage } from "ai";
import prompt from "../coach.md";
import {
  handleTurn,
  mcpUrl,
  modelBaseUrl,
  result,
  type GatewayEnv,
} from "./gateway";
import { fetchMcp } from "./mcp-fetch";
import { applySleepResults } from "./sleep-cards";
import { kstDate, withTurnDate } from "./turn-date";

const toolNames = [
  "get_workout_plan",
  "get_today_plan",
  "get_recent_sets",
  "log_set",
  "set_feedback",
  "get_daily_nutrition",
  "estimate_meal",
  "correct_meal",
  "get_sleep",
  "create_upload_link",
  "analyze_meal_photo",
  "analyze_squat_video",
];

type Turn = {
  input: string;
  threadId: string;
  clientMessageId: string;
  mcpBearer: string;
};
type Receipt = { input: string; text?: string };

export class HealineCoach extends Agent<GatewayEnv> {
  private busy = false;

  override async alarm() {
    await this.ctx.storage.deleteAll();
  }

  override async onRequest(request: Request) {
    if (request.method !== "POST" || new URL(request.url).pathname !== "/turn")
      return result(404, { error: "not_found" });
    if (this.busy) return result(409, { error: "turn_in_progress" });
    this.busy = true;
    try {
      const today = kstDate(new Date());
      const turn = await request.json<Turn>();
      const { input, threadId, clientMessageId } = turn;
      const key = `turn:${clientMessageId}`;
      const previous = await this.ctx.storage.get<Receipt>(key);
      if (previous) {
        return previous.input === input && previous.text
          ? result(200, { threadId, text: previous.text })
          : result(409, { error: "turn_already_attempted" });
      }
      const url = mcpUrl(this.env.PTBOOK_MCP_URL);
      const apiKey = this.env.HEALINE_MODEL_API_KEY;
      const modelId = this.env.HEALINE_MODEL;
      const baseURL = modelBaseUrl(this.env.HEALINE_MODEL_BASE_URL);
      if (!url || !apiKey || !modelId || baseURL === null)
        return result(503, { error: "coach_not_configured" });
      const history =
        (await this.ctx.storage.get<ModelMessage[]>("history")) ?? [];
      // Record the attempt before calling tools; an interrupted write is not retried.
      await this.ctx.storage.put(key, { input });
      await this.ctx.storage.setAlarm(Date.now() + 24 * 60 * 60 * 1000);
      const signal = AbortSignal.timeout(90_000);
      const mcp = await experimental_createMCPClient({
        transport: {
          type: "http",
          url,
          headers: { Authorization: `Bearer ${turn.mcpBearer}` },
          fetch: fetchMcp(signal),
        },
      });
      try {
        const available = await mcp.tools();
        const selected = Object.fromEntries(
          toolNames
            .filter((name) => name in available)
            .map((name) => [name, available[name]]),
        );
        const tools = await withTurnDate(selected, today);
        const messages: ModelMessage[] = [
          ...history,
          { role: "user", content: input },
        ];
        const answer = await generateText({
          model: createOpenAI({
            apiKey,
            ...(baseURL ? { baseURL } : {}),
          }).responses(modelId),
          system: `Today in Asia/Seoul is ${today}.\n\n${prompt}`,
          messages,
          tools,
          providerOptions: { openai: { store: false } },
          stopWhen: stepCountIs(8),
          maxRetries: 0,
          maxOutputTokens: 3000,
          abortSignal: signal,
        });
        const draft = answer.text.trim();
        if (answer.finishReason !== "stop" || !draft || draft.length > 100_000)
          return result(502, { error: "incomplete_reply" });
        const text = applySleepResults(
          draft,
          today,
          answer.steps.flatMap((step) => step.toolResults),
        );
        if (text.length > 100_000)
          return result(502, { error: "incomplete_reply" });
        await this.ctx.storage.put({
          [key]: { input, text },
          history: [...messages, { role: "assistant", content: text }].slice(
            -8,
          ),
        });
        return result(200, { threadId, text });
      } finally {
        await mcp.close().catch(() => {});
      }
    } catch {
      return result(502, { error: "coach_unavailable" });
    } finally {
      this.busy = false;
    }
  }
}

export default { fetch: handleTurn } satisfies ExportedHandler<GatewayEnv>;
