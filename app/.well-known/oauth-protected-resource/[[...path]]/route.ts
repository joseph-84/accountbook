import { appUrl } from "@/lib/config";
import { mcpUrl, SCOPE } from "@/lib/oauth";
export const dynamic = "force-dynamic";
export const GET = () => Response.json({
  resource: mcpUrl(), authorization_servers: [appUrl()], scopes_supported: [SCOPE], bearer_methods_supported: ["header"],
});
