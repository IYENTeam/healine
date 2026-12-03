# IYEN-45: Synthetic sleep sharing trial

This trial runs only on loopback, in one process, and never loads healine configuration, API credentials, or health records. It is not part of the production entry point or deployment. Run from `mcp/`:

```sh
uv sync --locked
uv run python -m synthetic_sleep.server
```

Open the one-time synthetic owner link printed in the console. The page shows the recipient, read-only access, query window, and expiration before approval. Run a local MCP Streamable HTTP client against the printed `/mcp` URL with `Authorization: Bearer <printed client key>`. Give the key only to that client; it is a local bearer credential, not a proof of client identity if copied. Never publish the link or key.

Call `get_my_sleep_summary` with an empty argument object. The tool returns only the synthetic daily sleep totals for the current UTC date and the preceding six dates. It accepts no account, field, raw-record, or date selector. A connection expires 15 minutes after trial startup. Disconnect in the browser and call the tool again without reinitializing your MCP session; the call is refused. Expiry likewise blocks a fresh call without needing to reconnect. Restart the trial to start over with fresh credentials.

```sh
uv run pytest -q tests/test_synthetic_sleep.py
```

The integration test runs the actual HTTP server and MCP SDK client, checks scope and consent, and reuses the same MCP session across revocation or expiry. The expiry test advances the trial clock to the exact cutoff. This trial does not verify commercial agents, production OAuth, or how an external client retains or deletes data it has already received.
