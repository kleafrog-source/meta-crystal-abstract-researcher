import { beforeEach, describe, expect, it, vi } from "vitest";

const atomicAgentRequestMock = vi.fn();
vi.mock("@/lib/atomic-agent/runtime-client", () => ({ atomicAgentRequest: atomicAgentRequestMock }));

describe("POST /api/atomic-agent/connect", () => {
  beforeEach(() => {
    atomicAgentRequestMock.mockReset();
    atomicAgentRequestMock
      .mockResolvedValueOnce(Response.json({ config: { mcp: { servers: [] } } }))
      .mockResolvedValueOnce(Response.json({ ok: true }));
    process.env.ATOMIC_AGENT_MCP_KEY = "x".repeat(32);
  });

  it("publishes Run Inspector read tools and removes superseded whole-artifact tools", async () => {
    const { POST } = await import("./route");
    const response = await POST(new Request("http://127.0.0.1:3000/api/atomic-agent/connect", { method: "POST" }));
    expect(response.status).toBe(200);

    const patchCall = atomicAgentRequestMock.mock.calls[1];
    const body = JSON.parse(String(patchCall?.[1]?.body)) as { mcp: { servers: Array<{ name: string; enabledTools: string[] }> } };
    const knowledge = body.mcp.servers.find((server) => server.name === "mmss-knowledge");
    expect(knowledge?.enabledTools).toContain("select_result_intent");
    expect(knowledge?.enabledTools).toContain("run_inspector_list_artifacts");
    expect(knowledge?.enabledTools).toContain("run_inspector_search_artifact");
    expect(knowledge?.enabledTools).toContain("run_inspector_read_paths");
    expect(knowledge?.enabledTools).not.toContain("list_run_artifacts");
    expect(knowledge?.enabledTools).not.toContain("read_run_artifact");
    expect(knowledge?.enabledTools).not.toContain("prepare_audio_run");
  });
});
