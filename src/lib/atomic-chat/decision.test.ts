import { afterEach, describe, expect, it, vi } from "vitest";
import { decideAutomationIntent } from "./decision";
import { isAllowedLocalBaseUrl } from "./client";

describe("Atomic Decision endpoint boundary", () => {
  it("allows loopback endpoints and rejects remote or credentialed URLs", () => {
    expect(isAllowedLocalBaseUrl("http://127.0.0.1:3859/v1")).toBe(true);
    expect(isAllowedLocalBaseUrl("https://example.com/v1")).toBe(false);
    expect(isAllowedLocalBaseUrl("http://user:pass@localhost/v1")).toBe(false);
  });
  it("sends one typed allowlist question and validates the returned run against supplied IDs", async () => {
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { questions: Record<string, unknown> };
      expect(body.questions.intent).toMatchObject({ type: "choice" });
      return new Response(JSON.stringify({ answers: { intent: { choice: "export_run_results", confidence: 0.9 }, run_id: { choice: "run-1", confidence: 0.8 } } }), { headers: { "content-type": "application/json" } });
    });
    vi.stubGlobal("fetch", fetchMock);
    await expect(decideAutomationIntent({ text: "export results", runIds: ["run-1"], model: "laya-multilingual", baseUrl: "http://127.0.0.1:3859/v1" })).resolves.toMatchObject({ status: "accepted", params: { run_id: "run-1" } });
  });
  it("does not accept a model-selected run outside the supplied set", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ answers: { intent: { choice: "export_run_results", confidence: 1 }, run_id: { choice: "foreign", confidence: 1 } } }))));
    await expect(decideAutomationIntent({ text: "export results", runIds: ["known"], model: "laya", baseUrl: "http://localhost:3859/v1" })).resolves.toMatchObject({ status: "missing_input" });
  });
  afterEach(() => vi.unstubAllGlobals());
});
