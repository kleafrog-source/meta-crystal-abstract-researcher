import { timingSafeEqual } from "node:crypto";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { createMmssMcpServer } from "@/lib/atomic-agent/mmss-tools";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function authorized(request: Request) {
  const expected = process.env.ATOMIC_AGENT_MCP_KEY;
  const supplied = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  if (!expected || !supplied) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(supplied);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function handle(request: Request) {
  if (!authorized(request)) return new Response("Unauthorized", { status: 401 });
  const profile = new URL(request.url).searchParams.get("profile") === "actions" ? "actions" : "read";
  // Stateless server/transport instances are intentionally created per request.
  const server = createMmssMcpServer(profile);
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true, maxRequestBodySize: 1_000_000 });
  await server.connect(transport);
  try { return await transport.handleRequest(request); }
  finally { await transport.close(); await server.close(); }
}

export const GET = handle;
export const POST = handle;
export const DELETE = handle;
