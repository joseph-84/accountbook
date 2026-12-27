import { createHash, randomUUID } from "node:crypto";
import { sign, verify } from "./auth";
import { appUrl, isAllowed, mcpRedirectHosts } from "./config";

export const mcpUrl = () => `${appUrl()}/mcp`;
export const SCOPE = "ledger";
export type AuthRequest = { client_id: string; redirect_uri: string; code_challenge: string; state?: string };
type Client = { redirect_uris: string[]; name: string };

const loopback = (h: string) => h === "localhost" || h === "127.0.0.1";

/** 등록할 수 있는 콜백 주소: 허용한 호스트의 https, 또는 내 컴퓨터(loopback)의 http */
export function redirectAllowed(uri: string): boolean {
  try {
    const u = new URL(uri);
    if (u.username || u.password || u.hash || !mcpRedirectHosts().includes(u.hostname)) return false;
    return u.protocol === "https:" || (u.protocol === "http:" && loopback(u.hostname));
  } catch { return false; }
}
function sameRedirect(a: string, b: string) {
  if (a === b) return true;
  const x = new URL(a), y = new URL(b);
  if (!loopback(x.hostname)) return false;
  x.port = y.port = ""; // RFC 8252: loopback은 포트가 달라도 된다
  return x.href === y.href;
}

// DB가 없으므로 클라이언트 등록 정보 자체를 서명해 client_id로 쓴다.
export const issueClientId = (c: Client) => sign("oauth-client", c, null);

export async function checkAuthRequest(p: URLSearchParams): Promise<{ request: AuthRequest; clientName: string } | { error: string }> {
  const client = await verify<Client>("oauth-client", p.get("client_id") ?? "");
  if (!client) return { error: "등록되지 않은 클라이언트입니다." };
  const redirect_uri = p.get("redirect_uri") ?? "";
  if (!redirectAllowed(redirect_uri) || !client.redirect_uris.some((r) => sameRedirect(r, redirect_uri)))
    return { error: "허용되지 않은 콜백 주소입니다." };
  if (p.get("response_type") !== "code") return { error: "지원하지 않는 요청 방식입니다." };
  const code_challenge = p.get("code_challenge") ?? "";
  if (p.get("code_challenge_method") !== "S256" || !/^[\w-]{43}$/.test(code_challenge)) return { error: "PKCE(S256)가 필요합니다." };
  const resource = p.get("resource");
  if (resource && resource.replace(/\/$/, "") !== mcpUrl()) return { error: "대상 서버 주소가 다릅니다." };
  return { request: { client_id: p.get("client_id")!, redirect_uri, code_challenge, state: p.get("state") ?? undefined }, clientName: client.name };
}

export const issueCode = (r: AuthRequest, email: string) =>
  sign("oauth-code", { email, client_id: r.client_id, redirect_uri: r.redirect_uri, code_challenge: r.code_challenge, jti: randomUUID() }, "2m");

const usedCodes = new Map<string, number>();

async function issueTokens(email: string, client_id: string) {
  return {
    access_token: await sign(mcpUrl(), { email, client_id }, "1h"), token_type: "Bearer", expires_in: 3600, scope: SCOPE,
    refresh_token: await sign("oauth-refresh", { email, client_id }, "90d"),
  };
}

export async function exchange(p: URLSearchParams) {
  const client_id = p.get("client_id") ?? "";
  if (p.get("grant_type") === "authorization_code") {
    const c = await verify<AuthRequest & { email: string; jti: string }>("oauth-code", p.get("code") ?? "");
    const challenge = createHash("sha256").update(p.get("code_verifier") ?? "").digest("base64url");
    if (!c || c.client_id !== client_id || c.redirect_uri !== p.get("redirect_uri") || c.code_challenge !== challenge || !isAllowed(c.email))
      return null;
    const now = Date.now();
    for (const [k, at] of usedCodes) if (now - at > 180_000) usedCodes.delete(k);
    if (usedCodes.has(c.jti)) return null;
    usedCodes.set(c.jti, now);
    return issueTokens(c.email, client_id);
  }
  if (p.get("grant_type") === "refresh_token") {
    const r = await verify<{ email: string; client_id: string }>("oauth-refresh", p.get("refresh_token") ?? "");
    if (!r || r.client_id !== client_id || !isAllowed(r.email)) return null;
    return issueTokens(r.email, client_id);
  }
  return null;
}

export async function bearerEmail(req: Request): Promise<string | null> {
  const m = /^Bearer (.+)$/i.exec(req.headers.get("authorization") ?? "");
  const p = m ? await verify<{ email: string }>(mcpUrl(), m[1]) : null;
  return p && isAllowed(p.email) ? p.email : null;
}
