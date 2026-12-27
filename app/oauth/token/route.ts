import { exchange } from "@/lib/oauth";
export async function POST(req: Request) {
  const headers = { "Cache-Control": "no-store" };
  const tokens = await exchange(new URLSearchParams(await req.text()));
  return tokens ? Response.json(tokens, { headers }) : Response.json({ error: "invalid_grant" }, { status: 400, headers });
}
