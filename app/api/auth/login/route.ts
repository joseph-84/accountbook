import { createHash, randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { cookieOptions, LOGIN_COOKIE, safeNext, sign } from "@/lib/auth";
import { appUrl, env } from "@/lib/config";

export const dynamic = "force-dynamic";
export async function GET(req: Request) {
  const rnd = () => randomBytes(32).toString("base64url");
  const state = rnd(), nonce = rnd(), verifier = rnd();
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id: env("GOOGLE_CLIENT_ID"), redirect_uri: `${appUrl()}/api/auth/callback`, response_type: "code",
    scope: "openid email", state, nonce, prompt: "select_account",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256",
  }).toString();
  const res = NextResponse.redirect(url);
  const next = safeNext(new URL(req.url).searchParams.get("next"));
  // next에 MCP 연결 요청이 들어오면 길어서, 쿠키 한도(4KB)를 넘지 않는지 확인한다.
  const token = await sign("login", { state, nonce, verifier, next: next.length > 2000 ? "/" : next }, "10m");
  res.cookies.set(LOGIN_COOKIE, token, cookieOptions(600));
  return res;
}
