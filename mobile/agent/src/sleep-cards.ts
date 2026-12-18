import { z } from "zod";

const dateSchema = z.iso.date();
const inputSchema = z.object({ date: dateSchema.optional() });
const resultSchema = z.object({
  content: z.tuple([z.object({ type: z.literal("text"), text: z.string() })]),
});
const sleepEnvelope = z.discriminatedUnion("ok", [
  z.object({
    ok: z.literal(true),
    meta: z.object({ source: z.string() }),
    data: z.object({
      date: dateSchema,
      totalMinutes: z.number().int().min(0).max(1440).nullable(),
      efficiencyPct: z.number().min(0).max(100).nullable(),
    }),
  }),
  z.object({ ok: z.literal(false), error: z.object({ code: z.string() }) }),
]);
function readJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

type SleepProps = { date: string } & (
  | { status: "empty" | "unconnected" | "failed" }
  | {
      status: "example";
      source: string;
      minutes: number | null;
      efficiency: number | null;
    }
);
type ToolResult = { toolName: string; input: unknown; output: unknown };

function authoritativeProps(
  date: string,
  output: unknown,
): SleepProps | undefined {
  const result = resultSchema.safeParse(output);
  const envelope =
    result.success &&
    sleepEnvelope.safeParse(readJson(result.data.content[0].text));
  if (!envelope || !envelope.success) return { date, status: "failed" };
  const body = envelope.data;
  if (!body.ok) {
    const code = body.error.code;
    return {
      date,
      status:
        code === "NOT_FOUND"
          ? "empty"
          : code === "NOT_CONNECTED"
            ? "unconnected"
            : "failed",
    };
  }
  if (body.data.date !== date) return { date, status: "failed" };
  // The staging fixture is never personal data, including during a rolling update.
  if (body.meta.source === "synthetic_staging_fixture") {
    return {
      date,
      status: "example",
      source: body.meta.source,
      minutes: body.data.totalMinutes,
      efficiency: body.data.efficiencyPct,
    };
  }
}

const sleepSlot = z.object({
  name: z.literal("sleep_summary"),
  props: z.object({ date: dateSchema }),
});
const encode = (props: SleepProps) =>
  JSON.stringify({ name: "sleep_summary", props });

export function applySleepResults(
  text: string,
  today: string,
  results: readonly ToolResult[],
): string {
  const byDate = new Map<string, SleepProps>();
  for (const { toolName, input, output } of results) {
    if (toolName !== "get_sleep") continue;
    const parsed = inputSchema.safeParse(input);
    if (!parsed.success) continue;
    const date = parsed.data.date ?? today;
    const props = authoritativeProps(date, output);
    if (props) byDate.set(date, props);
    else byDate.delete(date);
  }
  if (!byDate.size) return text;

  const used = new Set<string>();
  const lines = text.split(/\r?\n/);
  let start = -1;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]?.trim();
    if (line === "```healine-card") {
      start = i;
    } else if (start >= 0 && line === "```") {
      const slot = sleepSlot.safeParse(
        readJson(lines.slice(start + 1, i).join("\n")),
      );
      const props = slot.success && byDate.get(slot.data.props.date);
      if (props) {
        lines.splice(start + 1, i - start - 1, encode(props));
        i = start + 2;
        used.add(props.date);
      }
      start = -1;
    }
  }
  for (const [date, props] of byDate) {
    if (!used.has(date))
      lines.push("", "```healine-card", encode(props), "```");
  }
  return lines.join("\n");
}
