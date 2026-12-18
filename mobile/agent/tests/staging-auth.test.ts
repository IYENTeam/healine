import assert from "node:assert/strict";
import test from "node:test";
import { generateKeyPair, jwtVerify, SignJWT } from "jose";
import { stagingAuth } from "../src/staging-auth.js";

const { publicKey, privateKey } = await generateKeyPair("RS256");
const untrusted = await generateKeyPair("RS256");
const handler = stagingAuth(async () => publicKey);
const env = {
  GOOGLE_CLIENT_ID: "staging-client",
  GOOGLE_ALLOWED_EMAIL: "tester@example.com",
  PTBOOK_STAGING_ALLOWED_SUB: "staging-tester",
  PTBOOK_STAGING_JWT_SECRET: "local-test-signing-key-only-not-a-real-secret",
};
const now = Math.floor(Date.now() / 1000);
const claims = {
  iss: "https://accounts.google.com",
  aud: env.GOOGLE_CLIENT_ID,
  sub: env.PTBOOK_STAGING_ALLOWED_SUB,
  email: env.GOOGLE_ALLOWED_EMAIL,
  email_verified: true,
  iat: now,
  exp: now + 3600,
};
const sign = (overrides = {}, key = privateKey) =>
  new SignJWT({ ...claims, ...overrides })
    .setProtectedHeader({ alg: "RS256" })
    .sign(key);
const send = (token?: string, config = env) =>
  handler.fetch(
    new Request("https://healine-auth.internal/v1/session", {
      method: "POST",
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    }),
    config,
  );

test("allowed GIS identity receives a short, subject-scoped ptbook credential", async () => {
  const res = await send(await sign());
  assert.equal(res.status, 200);
  const session = (await res.json()) as { subject: string; mcpBearer: string };
  assert.equal(session.subject, `google:${claims.sub}`);
  const { payload } = await jwtVerify(
    session.mcpBearer,
    new TextEncoder().encode(env.PTBOOK_STAGING_JWT_SECRET),
    {
      algorithms: ["HS256"],
      issuer: "healine-auth-staging",
      audience: "https://ptbook-staging.changeroa.workers.dev/mcp/",
    },
  );
  assert.equal(payload.sub, claims.sub);
  assert.equal(payload.scope, "ptbook:mcp");
  assert.ok(payload.exp! - payload.iat! <= 900);
});

test("invalid Google identity fails before any session credential is issued", async () => {
  assert.equal((await send()).status, 401);
  for (const override of [
    { aud: "other" },
    { iss: "other" },
    { exp: now - 1 },
  ]) {
    assert.equal((await send(await sign(override))).status, 401);
  }
  assert.equal((await send(await sign({}, untrusted.privateKey))).status, 401);
  for (const override of [
    { email_verified: false },
    { email: "different@example.com" },
    { sub: "other" },
  ]) {
    assert.equal((await send(await sign(override))).status, 403);
  }
  assert.equal(
    (await send(await sign(), { ...env, PTBOOK_STAGING_JWT_SECRET: "" }))
      .status,
    503,
  );
});
