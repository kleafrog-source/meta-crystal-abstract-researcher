import { afterEach, describe, expect, it, vi } from "vitest";
import { GET } from "./route";

describe("Atomic role model discovery", () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
  it("keeps embedding as a manual role and filters Decision by advertised capability", async () => {
    vi.stubEnv("ATOMIC_CHAT_API_KEY", "secret-test-token");
    const fetchMock = vi.fn(async (url: RequestInfo | URL) => String(url).includes(":3859")
      ? new Response(JSON.stringify({ data: [{ id: "laya", architecture: { output_modalities: ["decisions"] } }, { id: "chat-only", architecture: { output_modalities: ["text"] } }] }), { headers: { "content-type": "application/json" } })
      : new Response(JSON.stringify({ data: [{ id: "qwen", owned_by: "llamacpp", architecture: { output_modalities: ["text"] } }, { id: "cloud", owned_by: "openrouter", architecture: { output_modalities: ["text"] } }, { id: "decision-only", owned_by: "local", architecture: { output_modalities: ["decisions"] } }] }), { headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);
    const response = await GET(new Request("http://localhost/api/atomic-chat/models"));
    const body = await response.json();
    expect(body.roles.llm.models.map((model: { id: string }) => model.id)).toEqual(["qwen"]);
    expect(body.roles.decision.models.map((model: { id: string }) => model.id)).toEqual(["laya"]);
    expect(body.roles.embedding.status).toBe("manual");
    expect(JSON.stringify(body)).not.toContain("secret-test-token");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("reports an unverified local model list as reachable instead of unsupported", async () => {
    vi.stubEnv("ATOMIC_CHAT_API_KEY", "secret-test-token");
    const fetchMock = vi.fn(async (url: RequestInfo | URL) => String(url).includes(":3859")
      ? new Response(JSON.stringify({ data: [{ id: "laya" }] }), { headers: { "content-type": "application/json" } })
      : new Response(JSON.stringify({ data: [{ id: "AtomicChat/qwen35-4b-Q4_K_M" }] }), { headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);
    const response = await GET(new Request("http://localhost/api/atomic-chat/models"));
    const body = await response.json();
    expect(body.roles.llm.status).toBe("available_unverified");
    expect(body.roles.llm.models).toEqual([]);
    expect(body.roles.llm.message).toContain("Укажите model ID вручную");
    expect(body.roles.decision.status).toBe("manual");
    expect(body.roles.decision.models).toEqual([]);
    expect(body.roles.decision.message).toContain("список текстовых и облачных моделей не используется");
  });

  it("uses the Atomic Chat credential when Decision shares the Atomic endpoint", async () => {
    vi.stubEnv("ATOMIC_CHAT_API_KEY", "atomic-valid-token");
    vi.stubEnv("LAYA_DECISION_API_KEY", "laya-other-server-token");
    const seenAuthorization: string[] = [];
    const fetchMock = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      seenAuthorization.push(new Headers(init?.headers).get("authorization") ?? "");
      const isDecision = String(url).includes("/systemone");
      return new Response(JSON.stringify({ data: [{ id: isDecision ? "laya" : "qwen", architecture: { output_modalities: [isDecision ? "decisions" : "text"] } }] }), { headers: { "content-type": "application/json" } });
    });
    vi.stubGlobal("fetch", fetchMock);
    await GET(new Request("http://localhost/api/atomic-chat/models?atomicBaseUrl=http%3A%2F%2F127.0.0.1%3A1337%2Fv1&decisionBaseUrl=http%3A%2F%2F127.0.0.1%3A1337%2Fv1"));
    expect(seenAuthorization).toEqual(["Bearer atomic-valid-token", "Bearer atomic-valid-token"]);
  });
});
