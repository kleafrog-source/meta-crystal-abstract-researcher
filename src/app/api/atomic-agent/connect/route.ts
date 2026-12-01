import { NextResponse } from "next/server";
import { atomicAgentRequest } from "@/lib/atomic-agent/runtime-client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const mcpKey = process.env.ATOMIC_AGENT_MCP_KEY;
  if (!mcpKey || mcpKey.length < 32) return NextResponse.json({ error: "Set a 32-character ATOMIC_AGENT_MCP_KEY on the MMSS server before connecting MCP." }, { status: 503 });
  try {
    const origin = new URL(request.url).origin;
    const originUrl = new URL(origin);
    if (originUrl.protocol !== "http:" || !new Set(["127.0.0.1", "localhost", "[::1]"]).has(originUrl.hostname)) return NextResponse.json({ error: "MCP registration is restricted to the local MMSS application." }, { status: 400 });
    const currentResponse = await atomicAgentRequest("api/config");
    if (!currentResponse.ok) return NextResponse.json({ error: `Could not read Atomic Agent config (HTTP ${currentResponse.status}).` }, { status: currentResponse.status });
    const payload = await currentResponse.json() as { config?: { mcp?: { servers?: unknown[] } } };
    const servers = Array.isArray(payload.config?.mcp?.servers) ? payload.config!.mcp!.servers as Array<Record<string, unknown>> : [];
    const readServer = { name: "mmss-knowledge", enabled: true, trust: "pure_read", enabledTools: ["search_knowledge", "list_audio_candidates", "list_scenarios", "list_recent_runs", "get_run_status", "wait_run_update", "run_inspector_list_artifacts", "run_inspector_search_artifact", "run_inspector_read_paths", "find_latest_flowmusic_timeline", "select_result_intent"], description: "Read-only MMSS scenarios, audio candidates, Run Inspector artifact metadata/content and typed Decision previews.", transport: { kind: "streamable_http", url: `${origin}/api/atomic-agent/mcp?profile=read`, headers: { Authorization: `Bearer ${mcpKey}` } } };
    const actionsServer = { name: "mmss-automation", enabled: true, trust: "approval_gated", approval: "ask", enabledTools: ["import_audio_candidate", "prepare_audio_run", "start_prepared_audio_run"], description: "MMSS audio import, preview and Automation run start. Every call requires explicit Atomic Agent approval.", transport: { kind: "streamable_http", url: `${origin}/api/atomic-agent/mcp?profile=actions`, headers: { Authorization: `Bearer ${mcpKey}` } } };
    const nextServers = [...servers.filter((server) => server.name !== "mmss-knowledge" && server.name !== "mmss-automation"), readServer, actionsServer];
    const updated = await atomicAgentRequest("api/config", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mcp: { servers: nextServers } }) });
    if (!updated.ok) return NextResponse.json({ error: `Atomic Agent rejected MCP configuration (HTTP ${updated.status}).` }, { status: updated.status });
    return NextResponse.json({ configured: true, restartRequired: true, message: "MCP servers were added to Atomic Agent config. Restart the Atomic Agent serve process to connect them; existing MCP servers were preserved." });
  } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Atomic Agent MCP connection failed." }, { status: 502 }); }
}
