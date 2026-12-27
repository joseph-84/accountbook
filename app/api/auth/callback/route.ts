import { createRemoteJWKSet, jwtVerify } from "jose";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { cookieOptions, LOGIN_COOKIE, safeNext, SESSION_COOKIE, SESSION_DAYS, sign, verify } from "@/lib/auth";
import { appUrl, env, isAllowed } from "@/lib/config";

const jwks = createRemoteJWKSet(new URL("https://www.googleapis.com/oauth2/v3/certs"));
const back = (reason: string) => {
  const res = NextResponse.redirect(`${appUrl()}/?error=${reason}`);
  res.cookies.delete(LOGIN_COOKIE);
  return res;
};

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const raw = (await cookies()).get(LOGIN_COOKIE)?.value;
  const login = raw ? await verify<{ state: string; nonce: string; verifier: string; next: string }>("login", raw) : null;
  if (!login || !q.get("code") || q.get("state") !== login.state) return back("login");
  try {
    const r = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST", cache: "no-store", signal: AbortSignal.timeout(15_000),
      body: new URLSearchParams({
        grant_type: "authorization_code", code: q.get("code")!, code_verifier: login.verifier,
        client_id: env("GOOGLE_CLIENT_ID"), client_secret: env("GOOGLE_CLIENT_SECRET"), redirect_uri: `${appUrl()}/api/auth/callback`,
      }),
    });
    if (!r.ok) { console.error("google token", r.status); return back("login"); }
    const { payload } = await jwtVerify((await r.json()).id_token, jwks, {
      issuer: ["https://accounts.google.com", "accounts.google.com"], audience: env("GOOGLE_CLIENT_ID"),
    });
    if (payload.nonce !== login.nonce) return back("login");
    if (payload.email_verified !== true || !isAllowed(String(payload.email))) return back("denied");
    const res = NextResponse.redirect(new URL(safeNext(login.next), appUrl()));
    res.cookies.delete(LOGIN_COOKIE);
    res.cookies.set(SESSION_COOKIE, await sign("session", { email: payload.email }, `${SESSION_DAYS}d`), cookieOptions(SESSION_DAYS * 86400));
    return res;
  } catch (e) { console.error("login", e); return back("login"); }
}
