import { SignJWT, jwtVerify } from "jose";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { appUrl, DEMO_EMAIL, isAllowed, isDemo, secret } from "./config";
import { AppError } from "./errors";

export const SESSION_COOKIE = "ab_session";
export const LOGIN_COOKIE = "ab_login";
export const SESSION_DAYS = 30;

/** aud로 용도를 구분한다. 한 용도로 발급한 토큰은 다른 곳에서 통하지 않는다. */
export const sign = (aud: string, claims: Record<string, unknown>, expires: string | null) => {
  const t = new SignJWT(claims).setProtectedHeader({ alg: "HS256" }).setIssuer(appUrl()).setAudience(aud).setIssuedAt();
  if (expires) t.setExpirationTime(expires);
  return t.sign(secret());
};
export async function verify<T = Record<string, unknown>>(aud: string, token: string): Promise<T | null> {
  try {
    return (await jwtVerify(token, secret(), { issuer: appUrl(), audience: aud, algorithms: ["HS256"] })).payload as T;
  } catch { return null; }
}

export const cookieOptions = (maxAge: number) => ({
  httpOnly: true, sameSite: "lax" as const, secure: appUrl().startsWith("https://"), path: "/", maxAge,
});

/** 로그인한 이메일. 허용 목록에서 빠지면 기존 세션도 바로 막힌다. */
export async function sessionEmail(): Promise<string | null> {
  if (isDemo()) return DEMO_EMAIL;
  const raw = (await cookies()).get(SESSION_COOKIE)?.value;
  const p = raw ? await verify<{ email: string }>("session", raw) : null;
  return p && isAllowed(p.email) ? p.email : null;
}

/** 로그인하지 않았으면 로그인 화면(첫 화면)으로 보낸다. */
export async function requireEmail(): Promise<string> {
  return (await sessionEmail()) ?? redirect("/");
}

export function assertSameOrigin(req: Request) {
  if (req.headers.get("origin") !== new URL(appUrl()).origin) throw new AppError("허용되지 않은 요청입니다.", 403);
}

/** 로그인 후 돌아갈 곳은 이 앱 안의 경로만 허용한다. */
export function safeNext(next: string | null): string {
  if (!next || !next.startsWith("/")) return "/";
  try {
    const u = new URL(next, appUrl());
    return u.origin === new URL(appUrl()).origin ? u.pathname + u.search : "/";
  } catch { return "/"; }
}
