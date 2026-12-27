import { createHash } from "node:crypto";
import { beforeEach, expect, it, vi } from "vitest";
import { safeNext, sign } from "@/lib/auth";
import { bearerEmail, checkAuthRequest, exchange, issueClientId, issueCode, redirectAllowed } from "@/lib/oauth";

const cb = "https://claude.ai/api/mcp/auth_callback", verifier = "v".repeat(50);
const code_challenge = createHash("sha256").update(verifier).digest("base64url");
beforeEach(() => {
  vi.stubEnv("APP_URL", "https://book.example.com"); vi.stubEnv("SESSION_SECRET", "x".repeat(40)); vi.stubEnv("ALLOWED_EMAILS", "a@example.com");
});
const bearer = (t: string) => new Request("https://book.example.com/mcp", { headers: { authorization: `Bearer ${t}` } });

it("전체 흐름, 코드 재사용 차단, 갱신, 허용 목록 제외", async () => {
  const client_id = await issueClientId({ redirect_uris: [cb], name: "Claude" });
  const p = new URLSearchParams({ client_id, redirect_uri: cb, response_type: "code", code_challenge, code_challenge_method: "S256" });
  const r = await checkAuthRequest(p);
  if ("error" in r) throw new Error(r.error);
  const code = await issueCode(r.request, "a@example.com");
  const form = (o = {}) => new URLSearchParams({ grant_type: "authorization_code", client_id, redirect_uri: cb, code, code_verifier: verifier, ...o });
  expect(await exchange(form({ code_verifier: "wrong" }))).toBeNull();
  const t = (await exchange(form()))!;
  expect(await exchange(form())).toBeNull();
  expect(await bearerEmail(bearer(t.access_token))).toBe("a@example.com");
  expect(await bearerEmail(bearer(t.refresh_token))).toBeNull();
  const refresh = new URLSearchParams({ grant_type: "refresh_token", client_id, refresh_token: t.refresh_token });
  expect(await exchange(refresh)).not.toBeNull();
  vi.stubEnv("ALLOWED_EMAILS", "b@example.com");
  expect(await exchange(refresh)).toBeNull(); expect(await bearerEmail(bearer(t.access_token))).toBeNull();
});
it("세션 토큰은 MCP에서 통하지 않는다", async () => {
  expect(await bearerEmail(bearer(await sign("session", { email: "a@example.com" }, "1h")))).toBeNull();
});
it("콜백 주소와 로그인 후 이동 경로 제한", () => {
  expect(redirectAllowed(cb)).toBe(true); expect(redirectAllowed("http://localhost:1234/cb")).toBe(true);
  for (const u of ["http://claude.ai/x", "https://claude.ai.evil.com/x", "https://claude.ai@evil.com/", "javascript:alert(1)"]) expect(redirectAllowed(u)).toBe(false);
  for (const u of ["//evil.com", "/\\evil.com", "https://evil.com", null]) expect(safeNext(u)).toBe("/");
  expect(safeNext("/oauth/authorize?a=1")).toBe("/oauth/authorize?a=1");
});
