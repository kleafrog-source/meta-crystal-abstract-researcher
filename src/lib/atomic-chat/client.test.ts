import { afterEach, describe, expect, it, vi } from "vitest";
import { AtomicChatClient, AtomicChatProvider, safeApiError } from "./client";

describe("Atomic Chat client", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("uses bearer auth for models/chat and never includes the key in errors", async () => {
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      expect(new Headers(init?.headers).get("authorization")).toBe("Bearer private-token");
      return new Response(JSON.stringify({ data: [{ id: "qwen" }] }), { headers: { "content-type": "application/json" } });
    });
    vi.stubGlobal("fetch", fetchMock);
    const client = new AtomicChatClient("http://localhost:1337/v1", "private-token");
    await expect(client.listModels()).resolves.toEqual([{ id: "qwen", name: "qwen" }]);
    expect(safeApiError(401, "private-token: denied")).not.toContain("private-token");
    expect(safeApiError(401, "ignored", "Laya Decision", "LAYA_DECISION_API_KEY")).toContain("LAYA_DECISION_API_KEY");
  });
  it("calls embeddings only when explicitly requested", async () => {
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => new Response(JSON.stringify({ data: [{ embedding: [1, 2] }] }), { headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);
    const client = new AtomicChatClient("http://localhost:1337/v1", "key");
    await expect(client.embed("hello", "embed-id")).resolves.toEqual([1, 2]);
    expect(String(fetchMock.mock.calls[0][0])).toBe("http://localhost:1337/v1/embeddings");
  });
  it("supports normal chat and streaming completions", async () => {
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => init?.body && String(init.body).includes('"stream":true')
      ? new Response("data: {\"choices\":[{\"delta\":{\"content\":\"hello\"}}]}\n\ndata: [DONE]\n\n", { headers: { "content-type": "text/event-stream" } })
      : new Response(JSON.stringify({ model: "chat-q", choices: [{ message: { content: "hello" } }] }), { headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);
    const provider = new AtomicChatProvider("http://localhost:1337/v1", "chat-q", "key");
    await expect(provider.chat([{ role: "user", content: "hi" }])).resolves.toMatchObject({ text: "hello", model: "chat-q", provider: "atomic-chat" });
    let delta = "";
    await expect(provider.chatStream([{ role: "user", content: "hi" }], {}, (chunk) => { delta += chunk.textDelta; })).resolves.toMatchObject({ text: "hello" });
    expect(delta).toBe("hello");
  });
  it("keeps the general embedding-provider path on Ollama when Atomic is the text provider", async () => {
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => new Response(JSON.stringify({ embedding: [0.1, 0.2] }), { headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);
    const provider = new AtomicChatProvider("http://localhost:1337/v1", "chat-q", "key", "current-embed");
    await expect(provider.embed("hello")).resolves.toEqual([0.1, 0.2]);
    expect(String(fetchMock.mock.calls[0][0])).toBe("http://localhost:11434/api/embeddings");
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body)).model).toBe("current-embed");
  });
});
