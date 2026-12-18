import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { fetchMcp } from "../src/mcp-fetch";

test("MCP requests reject redirects without contacting their destination", async (t) => {
  const paths: (string | undefined)[] = [];
  const server = createServer((request, response) => {
    paths.push(request.url);
    if (request.url === "/mcp/") {
      response.writeHead(307, { Location: "/redirected" }).end();
    } else {
      response.end("ok");
    }
  });
  t.after(() => server.close());
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const origin = `http://127.0.0.1:${address.port}`;
  const send = fetchMcp(AbortSignal.timeout(5_000));
  await assert.rejects(
    send(`${origin}/mcp/`, {
      method: "POST",
      headers: { Authorization: "Bearer fixture" },
    }),
    /Unexpected ptbook MCP redirect/,
  );
  assert.deepEqual(paths, ["/mcp/"]);
  assert.equal(await (await send(`${origin}/ok`)).text(), "ok");
});
