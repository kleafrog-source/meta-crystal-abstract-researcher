import { beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { POST } from "./route";

const { decideMock, settingsMock } = vi.hoisted(() => ({ decideMock: vi.fn(), settingsMock: vi.fn() }));
vi.mock("@/lib/db", () => ({ db: { automationRun: { findMany: vi.fn() } } }));
vi.mock("@/lib/llm/factory", () => ({ loadLLMSettings: settingsMock }));
vi.mock("@/lib/atomic-chat/decision", () => ({ decideAutomationIntent: decideMock }));

describe("Atomic decision API preconditions", () => {
  beforeEach(() => { vi.clearAllMocks(); });
  it("only sends existing finished run IDs to the decision client", async () => {
    vi.mocked(db.automationRun.findMany).mockResolvedValue([{ id: "finished-run" }] as never);
    settingsMock.mockResolvedValue({ atomicDecisionBaseUrl: "http://127.0.0.1:3859/v1", atomicDecisionModel: "laya" });
    decideMock.mockResolvedValue({ status: "clarify", reason: "ambiguous" });
    const response = await POST(new Request("http://localhost/api/atomic-chat/decision", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: "send results", runIds: ["finished-run", "unknown"] }) }));
    expect(response.status).toBe(200);
    expect(decideMock).toHaveBeenCalledWith(expect.objectContaining({ runIds: ["finished-run"] }));
  });
  it("does not call the model when no finished run exists", async () => {
    vi.mocked(db.automationRun.findMany).mockResolvedValue([] as never);
    const response = await POST(new Request("http://localhost/api/atomic-chat/decision", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: "send results", runIds: ["unknown"] }) }));
    expect((await response.json()).status).toBe("missing_input");
    expect(decideMock).not.toHaveBeenCalled();
  });
});
