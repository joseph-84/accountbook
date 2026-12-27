import { assertSameOrigin, sessionEmail, sign, verify } from "@/lib/auth";
import { appUrl } from "@/lib/config";
import { type AuthRequest, checkAuthRequest, issueCode } from "@/lib/oauth";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const page = (body: string, status = 200) => new Response(`<!doctype html><html lang="ko"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>가계부 연결</title><style>
:root{color-scheme:light dark}body{font:16px/1.6 system-ui,sans-serif;max-width:26rem;margin:12vh auto;padding:0 20px}
h1{font-size:1.4rem}button{font:inherit;padding:.7rem 1.2rem;border-radius:8px;border:1px solid #8886;margin-right:8px;cursor:pointer}
button[value=yes]{background:#17614c;color:#fff;border-color:#17614c}</style>${body}</html>`,
  { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });

export async function GET(req: Request) {
  const url = new URL(req.url);
  const r = await checkAuthRequest(url.searchParams);
  if ("error" in r) return page(`<h1>연결할 수 없습니다</h1><p>${esc(r.error)}</p>`, 400);
  const email = await sessionEmail();
  if (!email) return Response.redirect(`${appUrl()}/api/auth/login?next=${encodeURIComponent(url.pathname + url.search)}`, 302);
  // 화면에 보여준 요청과 승인하는 요청이 같도록 서명해서 넘긴다.
  const ticket = await sign("oauth-consent", { ...r.request, email }, "10m");
  return page(`<h1>가계부에 연결할까요?</h1>
<p><b>${esc(r.clientName)}</b>이(가) 가계부 내역을 조회하고, 추가하고, 수정할 수 있게 됩니다.</p>
<p>로그인 계정: ${esc(email)}<br>연결 대상: ${esc(new URL(r.request.redirect_uri).host)}</p>
<form method="post"><input type="hidden" name="ticket" value="${esc(ticket)}">
<button name="ok" value="yes">연결 허용</button><button name="ok" value="no">취소</button></form>`);
}

export async function POST(req: Request) {
  try { assertSameOrigin(req); } catch { return page("<h1>허용되지 않은 요청입니다</h1>", 403); }
  const form = await req.formData(), email = await sessionEmail();
  const t = await verify<AuthRequest & { email: string }>("oauth-consent", String(form.get("ticket") ?? ""));
  if (!t || !email || t.email !== email) return page("<h1>요청이 만료되었습니다</h1><p>처음부터 다시 연결해 주세요.</p>", 400);
  const to = new URL(t.redirect_uri);
  if (form.get("ok") === "yes") to.searchParams.set("code", await issueCode(t, email));
  else to.searchParams.set("error", "access_denied");
  if (t.state) to.searchParams.set("state", t.state);
  return new Response(null, { status: 303, headers: { Location: to.href, "Cache-Control": "no-store" } });
}
