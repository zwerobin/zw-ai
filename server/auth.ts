// Verifies Microsoft Entra access tokens for this app (single tenant).
// The browser gets the token via MSAL for the scope api://<clientId>/access_as_user.
import { createRemoteJWKSet, jwtVerify, type JWTPayload } from "jose";
import { config } from "./config";

export interface AuthUser {
  /** Entra object id (stable per person) */
  id: string;
  name: string;
  email: string;
}

export class AuthError extends Error {}

const { tenantId, clientId } = config.entra;
const jwks = tenantId
  ? createRemoteJWKSet(new URL(`https://login.microsoftonline.com/${tenantId}/discovery/v2.0/keys`))
  : undefined;

// v2 tokens (accessTokenAcceptedVersion=2) and v1 tokens differ in issuer and audience.
const issuers = [`https://login.microsoftonline.com/${tenantId}/v2.0`, `https://sts.windows.net/${tenantId}/`];
const audiences = [clientId, `api://${clientId}`];

export async function verifyToken(token: string): Promise<AuthUser> {
  if (config.devAuth) {
    const email = token.trim().toLowerCase();
    if (!email.includes("@")) throw new AuthError("DEV_AUTH: token must be an email");
    return { id: `dev:${email}`, name: email.split("@")[0]!, email };
  }
  let payload: JWTPayload & Record<string, unknown>;
  try {
    ({ payload } = await jwtVerify(token, jwks!, { issuer: issuers, audience: audiences, algorithms: ["RS256"] }));
  } catch {
    throw new AuthError("Invalid or expired login");
  }
  if (payload.tid !== tenantId) throw new AuthError("Only the company tenant may sign in");
  const scopes = String(payload.scp ?? "").split(" ");
  if (!scopes.includes("access_as_user")) throw new AuthError("Token lacks the access_as_user scope");
  const id = String(payload.oid ?? "");
  if (!id) throw new AuthError("Token has no user id");
  const email = String(payload.preferred_username ?? payload.upn ?? payload.email ?? "").toLowerCase();
  return { id, name: String(payload.name ?? email), email };
}

export function bearer(request: Request): string {
  const header = request.headers.get("authorization") ?? "";
  if (!header.startsWith("Bearer ")) throw new AuthError("Login required");
  return header.slice(7);
}
