import { z } from "zod";
import { issueClientId, redirectAllowed } from "@/lib/oauth";

const schema = z.object({ redirect_uris: z.array(z.string().max(300)).min(1).max(3), client_name: z.string().max(80).default("MCP 클라이언트") });
export async function POST(req: Request) {
  const p = schema.safeParse(await req.json().catch(() => null));
  if (!p.success) return Response.json({ error: "invalid_client_metadata" }, { status: 400 });
  const { redirect_uris, client_name } = p.data;
  if (!redirect_uris.every(redirectAllowed)) return Response.json({ error: "invalid_redirect_uri" }, { status: 400 });
  return Response.json({
    client_id: await issueClientId({ redirect_uris, name: client_name }), client_name, redirect_uris,
    token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"],
  }, { status: 201, headers: { "Cache-Control": "no-store" } });
}
