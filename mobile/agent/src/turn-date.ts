import { asSchema, jsonSchema, type ToolSet } from "ai";

const dateFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Seoul",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export function kstDate(now: Date) {
  const { year, month, day } = Object.fromEntries(
    dateFormat.formatToParts(now).map(({ type, value }) => [type, value]),
  );
  return `${year}-${month}-${day}`;
}

export async function withTurnDate(
  tools: ToolSet,
  today: string,
): Promise<ToolSet> {
  const entries = await Promise.all(
    Object.entries(tools).map(
      async ([name, tool]): Promise<[string, ToolSet[string]]> => {
        const schema = await asSchema(tool.inputSchema).jsonSchema;
        const execute = tool.execute;
        if (
          !execute ||
          !schema.properties ||
          !Object.hasOwn(schema.properties, "date")
        )
          return [name, tool];

        // Only the model-facing schema accepts omission. ptbook still gets a date.
        return [
          name,
          {
            ...tool,
            inputSchema: jsonSchema({
              ...schema,
              required: schema.required?.filter(
                (field: string) => field !== "date",
              ),
            }),
            execute: (input, options) => {
              if (
                typeof input !== "object" ||
                input === null ||
                Array.isArray(input)
              )
                throw new Error("Invalid ptbook tool input");
              return execute(
                Object.hasOwn(input, "date")
                  ? input
                  : { ...input, date: today },
                options,
              );
            },
          },
        ];
      },
    ),
  );
  return Object.fromEntries(entries);
}
