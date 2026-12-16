import { beforeEach, describe, expect, it, vi } from "vitest";

const { chat, loadProviderForModelListing } = vi.hoisted(() => ({
  chat: vi.fn(),
  loadProviderForModelListing: vi.fn(),
}));

vi.mock("@/lib/llm/factory", () => ({
  loadLLMSettings: vi.fn(),
  loadProviderForModelListing,
}));

import { executeAutomationAction } from "./adapters";
import type { AutomationAdapterContext, AutomationStageDefinition } from "./contracts";

const stage: AutomationStageDefinition = {
  stageId: "phantom.brief.prepare",
  actionId: "phantom.brief.prepare",
  title: "Prepare phantom window Briefs",
  role: "llm",
  inputBindings: [],
  outputDefinitions: [{ port: "result", kind: "phantom-window-briefs", required: true }],
  settings: { requested: {}, effective: {}, origin: "scenario_default" },
  requiredForGoal: true,
  failurePolicy: "fail_run",
  allowedFallbacks: [],
  available: true,
};

const context = (): AutomationAdapterContext => ({
  runId: "run-phantom",
  stageId: stage.stageId,
  attemptId: "attempt-phantom",
  signal: new AbortController().signal,
  inputs: {
    brief: "A slow, atmospheric piano passage.",
    workspaceSnapshot: { phantomAudio: { durationSeconds: 2, windowCount: 2, maxWindowSeconds: 1 } },
  },
  settings: {},
  resolvedInputs: {},
  priorNodeCheckpoints: [],
  persistNodeCheckpoint: vi.fn(),
  onProgress: vi.fn(),
});

describe("phantom.brief.prepare provider model selection", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    chat.mockResolvedValue({ text: JSON.stringify({ windows: [
      { id: "phantom-window-01", brief: "A slow, atmospheric piano opening." },
      { id: "phantom-window-02", brief: "The piano grows brighter and more resonant." },
    ] }), provider: "freellmapi", model: "router-model", actualModel: "router-model" });
    loadProviderForModelListing.mockResolvedValue({
      provider: { id: "freellmapi", chat },
      settings: { provider: "freellmapi", chatModel: "auto", freeLLMApiModel: "auto" },
    });
  });

  it("uses the active provider's resolved chat model instead of a stale model from another provider", async () => {
    const result = await executeAutomationAction(stage, context());

    expect(loadProviderForModelListing).toHaveBeenCalledOnce();
    expect(chat).toHaveBeenCalledOnce();
    expect(chat.mock.calls[0]?.[1]).toMatchObject({ model: "auto" });
    expect(result.artifacts[0]).toMatchObject({
      kind: "phantom-window-briefs",
      modelBinding: { provider: "freellmapi", model: "router-model" },
      data: { windows: [
        { id: "phantom-window-01", brief: "A slow, atmospheric piano opening." },
        { id: "phantom-window-02", brief: "The piano grows brighter and more resonant." },
      ] },
    });
  });
});
