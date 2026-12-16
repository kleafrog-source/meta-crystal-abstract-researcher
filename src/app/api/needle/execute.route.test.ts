import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ startAutomation: vi.fn() }));
vi.mock("@/lib/am-stage-automation/executor", () => ({ startAutomation: mocks.startAutomation }));

import { POST as executePost } from "@/app/api/needle/execute/route";
import { POST as confirmPost } from "@/app/api/needle/confirm/route";
import { clearPendingNeedleApprovalsForTests } from "@/lib/needle/approvals";

function request(body: unknown) {
  return new Request("http://localhost/api/needle/execute", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
}

describe("Needle start approval interceptor", () => {
  beforeEach(() => { vi.clearAllMocks(); clearPendingNeedleApprovalsForTests(); });

  it("does not start a run for an immediate start request; it returns pending approval", async () => {
    const response = await executePost(request({ userApproved: true, toolId: "app:start_automation_scenario", arguments: { scenarioId: "scenario-x", inputs: { brief: "test" } } }));
    const body = await response.json();
    expect(response.status).toBe(202);
    expect(body.status).toBe("pending_approval");
    expect(body.commandId).toMatch(/^needle:/);
    expect(mocks.startAutomation).not.toHaveBeenCalled();
  });

  it("rejects reusing a pending approval with changed inputs", async () => {
    const proposed = await executePost(request({ userApproved: true, toolId: "app:start_automation_scenario", arguments: { scenarioId: "scenario-x", inputs: { brief: "original" } } }));
    const approval = await proposed.json();
    const response = await confirmPost(request({
      userConfirmed: true,
      toolId: approval.toolId,
      commandId: approval.commandId,
      approvalToken: approval.approvalToken,
      arguments: { scenarioId: "scenario-x", inputs: { brief: "changed" } },
    }));
    expect(response.status).toBe(409);
    expect(mocks.startAutomation).not.toHaveBeenCalled();
  });

  it("requires explicit confirmation and then consumes the exact approval once", async () => {
    const proposed = await executePost(request({ userApproved: true, toolId: "app:start_automation_scenario", arguments: { scenarioId: "scenario-x", inputs: { brief: "exact" } } }));
    const approval = await proposed.json();
    mocks.startAutomation.mockResolvedValue({ id: "run-1", status: "running", scenarioId: "scenario-x", title: "Needle: scenario-x" });
    const payload = { toolId: approval.toolId, commandId: approval.commandId, approvalToken: approval.approvalToken, arguments: approval.arguments };
    const denied = await confirmPost(request({ userConfirmed: false, ...payload }));
    expect(denied.status).toBe(403);
    expect(mocks.startAutomation).not.toHaveBeenCalled();
    const confirmed = await confirmPost(request({ userConfirmed: true, ...payload }));
    expect(confirmed.status).toBe(200);
    expect(mocks.startAutomation).toHaveBeenCalledWith(expect.objectContaining({ commandId: approval.commandId, scenarioId: "scenario-x", inputs: { brief: "exact" } }));
    const replay = await confirmPost(request({ userConfirmed: true, ...payload }));
    expect(replay.status).toBe(409);
    expect(mocks.startAutomation).toHaveBeenCalledTimes(1);
  });
});
