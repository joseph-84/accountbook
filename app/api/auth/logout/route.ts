import { NextResponse } from "next/server";
import { assertSameOrigin, SESSION_COOKIE } from "@/lib/auth";
import { appUrl } from "@/lib/config";

export async function POST(req: Request) {
  try { assertSameOrigin(req); } catch { return new Response(null, { status: 403 }); }
  const res = NextResponse.redirect(`${appUrl()}/`, 303);
  res.cookies.delete(SESSION_COOKIE);
  return res;
}
