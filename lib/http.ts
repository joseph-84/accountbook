import { ZodError } from "zod";
import { assertSameOrigin, sessionEmail } from "./auth";
import { AppError } from "./errors";

export function errorMessage(e: unknown): { message: string; status: number } {
  if (e instanceof AppError) return { message: e.message, status: e.status };
  if (e instanceof ZodError) return { message: e.issues.map((i) => (i.code === "custom" || !i.path.length ? i.message : `${i.path.join(".")}: ${i.message}`)).join(", "), status: 400 };
  console.error(e);
  return { message: "처리하지 못했습니다. 잠시 후 다시 시도하세요.", status: 500 };
}

/** 로그인 확인 → (변경 요청이면) 출처 확인 → 처리 */
export async function api(req: Request, fn: () => Promise<unknown>): Promise<Response> {
  const headers = { "Cache-Control": "no-store" };
  try {
    if (!(await sessionEmail())) throw new AppError("로그인이 필요합니다.", 401);
    if (req.method !== "GET") assertSameOrigin(req);
    return Response.json(await fn(), { headers });
  } catch (e) {
    const { message, status } = errorMessage(e);
    return Response.json({ error: message }, { status, headers });
  }
}

export async function readBody(req: Request): Promise<unknown> {
  try { return await req.json(); } catch { throw new AppError("요청 형식이 잘못되었습니다."); }
}
