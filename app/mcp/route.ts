import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { userFromBearer } from "@/lib/auth";
import { buildMcpServer } from "@/lib/mcp/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Twiggy MCP endpoint: Streamable HTTP, stateless, per-user bearer auth.
 * Get a token via POST /api/eval/token (tests) or POST /api/tokens (signed-in user).
 */
async function handle(req: Request): Promise<Response> {
  const user = await userFromBearer(req);
  if (!user) {
    return new Response(JSON.stringify({
      jsonrpc: "2.0", id: null,
      error: { code: -32001, message: "Unauthorized: provide Authorization: Bearer <token>. Get a test token from POST /api/eval/token." },
    }), { status: 401, headers: { "content-type": "application/json" } });
  }
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined, // stateless: works on serverless
    enableJsonResponse: true,
  });
  const server = buildMcpServer(user);
  await server.connect(transport);
  return transport.handleRequest(req);
}

export const POST = handle;
export const GET = handle;
export const DELETE = handle;

export const preferredRegion = "sin1"; // next to Neon (Singapore)
