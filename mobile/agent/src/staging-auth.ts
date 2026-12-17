import {
  createRemoteJWKSet,
  errors,
  jwtVerify,
  SignJWT,
  type JWTVerifyGetKey,
} from "jose";

const googleKeys = createRemoteJWKSet(
  new URL("https://www.googleapis.com/oauth2/v3/certs"),
);
const audience = "https://ptbook-staging.changeroa.workers.dev/mcp/";
const issuer = "healine-auth-staging";

type Env = {
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_ALLOWED_EMAIL?: string;
  PTBOOK_STAGING_JWT_SECRET?: string;
  PTBOOK_STAGING_ALLOWED_SUB?: string;
};

export function stagingAuth(keys: JWTVerifyGetKey = googleKeys) {
  return {
    async fetch(request: Request, env: Env): Promise<Response> {
      const respond = (status: number, body: object = {}) =>
        Response.json(body, {
          status,
          headers: { "Cache-Control": "no-store" },
        });
      if (
        request.method !== "POST" ||
        new URL(request.url).pathname !== "/v1/session"
      )
        return respond(404);
      const token = /^Bearer ([\x21-\x7e]{1,8192})$/.exec(
        request.headers.get("Authorization") ?? "",
      )?.[1];
      if (!token) return respond(401);
      const {
        GOOGLE_CLIENT_ID,
        GOOGLE_ALLOWED_EMAIL,
        PTBOOK_STAGING_JWT_SECRET,
        PTBOOK_STAGING_ALLOWED_SUB,
      } = env;
      if (
        !GOOGLE_CLIENT_ID ||
        !GOOGLE_ALLOWED_EMAIL ||
        !PTBOOK_STAGING_JWT_SECRET ||
        !PTBOOK_STAGING_ALLOWED_SUB
      )
        return respond(503);
      const key = new TextEncoder().encode(PTBOOK_STAGING_JWT_SECRET);
      if (key.length < 32) return respond(503);

      try {
        const { payload } = await jwtVerify(token, keys, {
          algorithms: ["RS256"],
          issuer: ["https://accounts.google.com", "accounts.google.com"],
          audience: GOOGLE_CLIENT_ID,
          requiredClaims: ["sub", "iat", "exp"],
        });
        if (
          payload.aud !== GOOGLE_CLIENT_ID ||
          (payload.azp !== undefined && payload.azp !== GOOGLE_CLIENT_ID) ||
          !payload.sub ||
          !payload.exp
        )
          return respond(401);
        if (
          payload.email_verified !== true ||
          payload.email !== GOOGLE_ALLOWED_EMAIL ||
          payload.sub !== PTBOOK_STAGING_ALLOWED_SUB
        )
          return respond(403);
        const subject = `google:${payload.sub}`;
        const now = Math.floor(Date.now() / 1000);
        const mcpBearer = await new SignJWT({ scope: "ptbook:mcp" })
          .setProtectedHeader({ alg: "HS256", typ: "JWT" })
          .setIssuer(issuer)
          .setAudience(audience)
          .setSubject(payload.sub)
          .setIssuedAt(now)
          .setExpirationTime(Math.min(now + 900, payload.exp))
          .sign(key);
        return respond(200, { subject, mcpBearer });
      } catch (error) {
        if (
          error instanceof errors.JOSEError &&
          !(error instanceof errors.JWKSTimeout)
        )
          return respond(401);
        return respond(503);
      }
    },
  };
}

export default stagingAuth();
