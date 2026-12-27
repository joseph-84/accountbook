import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { appUrl } from "@/lib/config";
import { createMcpServer } from "@/lib/mcp";
import { bearerEmail } from "@/lib/oauth";

export async function POST(req: Request) {
  if (!(await bearerEmail(req)))
    return Response.json({ error: "unauthorized" }, {
      status: 401, headers: { "WWW-Authenticate": `Bearer resource_metadata="${appUrl()}/.well-known/oauth-protected-resource/mcp"` },
    });
  // 세션을 저장하지 않으므로 요청마다 새로 만든다.
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  const server = createMcpServer();
  await server.connect(transport);
  return transport.handleRequest(req);
}
const notAllowed = () => new Response(null, { status: 405, headers: { Allow: "POST" } });
export { notAllowed as GET, notAllowed as DELETE };
