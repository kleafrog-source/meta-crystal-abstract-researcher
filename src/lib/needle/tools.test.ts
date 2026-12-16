import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createPreview: vi.fn(),
  getCatalog: vi.fn(),
  enrichMeta: vi.fn((meta: unknown) => meta),
  findArtifact: vi.fn(),
  getDoc: vi.fn(),
  searchArtifact: vi.fn(),
}));

vi.mock("@/lib/am-stage-automation/executor", () => ({ createPreview: mocks.createPreview }));
vi.mock("@/lib/run-inspector/catalog", () => ({ getCatalog: mocks.getCatalog, enrichMeta: mocks.enrichMeta, findArtifact: mocks.findArtifact }));
vi.mock("@/lib/run-inspector/doc", () => ({ getDoc: mocks.getDoc, searchArtifact: mocks.searchArtifact }));

import { executeNeedleReadOrPrepare, getNeedleToolCatalog, needleSchemas } from "@/lib/needle/tools";

describe("Needle's restricted tool catalog", () => {
  beforeEach(() => vi.clearAllMocks());

  it("exposes exactly the five approved tools and strict schemas", () => {
    const catalog = getNeedleToolCatalog();
    expect(catalog.map((tool) => tool.name)).toEqual([
      "prepare_automation_scenario", "start_automation_scenario", "list_run_artifacts", "read_artifact_paths", "search_artifact",
    ]);
    expect(needleSchemas.search_artifact.safeParse({ q: "error" }).success).toBe(false);
    expect(needleSchemas.search_artifact.safeParse({ id: "artifact-1", q: "error", extra: true }).success).toBe(false);
  });

  it("routes a prepare request to the universal scenario preview", async () => {
    mocks.createPreview.mockResolvedValue({ blockers: [], warnings: [], scenario: { id: "scenario-x" }, estimates: { stageCount: 3 } });
    await executeNeedleReadOrPrepare("prepare_automation_scenario", { scenarioId: "scenario-x", inputs: { brief: "test" } });
    expect(mocks.createPreview).toHaveBeenCalledWith({ scenarioId: "scenario-x", inputs: { brief: "test" }, overrides: undefined });
  });

  it("routes a latest-run content search through metadata discovery, then the exact artifact", async () => {
    const artifact = { id: "artifact-1", runId: "run-1", kind: "brief", actionId: "brief.combine", bankId: null, descriptionBrief: "latest" };
    mocks.getCatalog.mockResolvedValue({ artifacts: [artifact] });
    mocks.findArtifact.mockResolvedValue(artifact);
    mocks.getDoc.mockReturnValue({ data: { message: "error found" } });
    mocks.searchArtifact.mockReturnValue([{ path: "data.message", match: "value", preview: "error found", type: "string" }]);

    await executeNeedleReadOrPrepare("list_run_artifacts", { runId: "run-1", limit: 10 });
    await executeNeedleReadOrPrepare("search_artifact", { id: "artifact-1", q: "error" });

    expect(mocks.getCatalog).toHaveBeenCalledTimes(1);
    expect(mocks.findArtifact).toHaveBeenCalledWith("artifact-1");
    expect(mocks.searchArtifact).toHaveBeenCalledWith(expect.anything(), "error", expect.objectContaining({ limit: 20 }));
    expect(mocks.getCatalog.mock.invocationCallOrder[0]).toBeLessThan(mocks.findArtifact.mock.invocationCallOrder[0]);
  });
});
