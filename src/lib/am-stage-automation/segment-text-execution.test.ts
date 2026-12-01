import { describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { NodeRequestError } from "./node-retry";
import { executeSegmentTextNodes, SEGMENT_TEXT_PROVIDER_TIMEOUT_MS } from "./segment-text-execution";
import { beginNodeRetryCycle } from "./reverse-query-checkpoint";

const nodes = [1, 2, 3].map((number) => ({ id: `node-${number}`, startSeconds: number * 10, endSeconds: number * 10 + 5, snapshot: { number } }));

describe("executeSegmentTextNodes", () => {
  it("allows one text provider request to use the full persisted 180-second node budget", () => {
    expect(SEGMENT_TEXT_PROVIDER_TIMEOUT_MS).toBe(180_000);
  });

  it("persists each successful node and resumes it without another request", async () => {
    const checkpoints: Array<Record<string, unknown>> = [];
    const request = vi.fn(async (node: (typeof nodes)[number]) => {
      if (node.id === "node-2") throw new NodeRequestError("malformed model response", 502, undefined, "format", { rawResponse: "{truncated", rawResponseSha256: "safe-hash", rawResponseBytes: 10 });
      return { query: node.id };
    });
    const firstController = new AbortController();
    const common = {
      actionId: "text_features.reverse_query",
      segments: nodes,
      sampleLimit: 3,
      inputArtifactId: "snapshot-1",
      promptRouteVersion: "test-v1",
      payloadFor: (node: (typeof nodes)[number]) => ({ snapshot: node.snapshot, brief: "brief" }),
      signal: firstController.signal,
      persist: async (checkpoint: Record<string, unknown>) => { checkpoints.push(checkpoint); },
      progress: async (event: Record<string, unknown>) => { if (event.phase === "retry_wait") firstController.abort(); },
    };

    await expect(executeSegmentTextNodes({ ...common, priorCheckpoints: [], request })).rejects.toMatchObject({ name: "AbortError" });
    expect(request.mock.calls.filter(([node]) => node.id === "node-1")).toHaveLength(1);
    expect(checkpoints.find((checkpoint) => checkpoint.segmentId === "node-1" && checkpoint.status === "succeeded")).toMatchObject({ result: { query: "node-1" } });
    expect(checkpoints.find((checkpoint) => checkpoint.segmentId === "node-2" && checkpoint.status === "stopped")).toMatchObject({ retryErrors: [{ details: { rawResponse: "{truncated", rawResponseSha256: "safe-hash" } }] });

    const resumedRequest = vi.fn(async (node: (typeof nodes)[number]) => ({ query: `${node.id}-resumed` }));
    const resumed = await executeSegmentTextNodes({ ...common, signal: new AbortController().signal, progress: async () => {}, priorCheckpoints: checkpoints, request: resumedRequest });
    expect(resumedRequest.mock.calls.map(([node]) => node.id)).toEqual(["node-2", "node-3"]);
    expect(resumed.results.map((item) => item.result)).toEqual([{ query: "node-1" }, { query: "node-2-resumed" }, { query: "node-3-resumed" }]);
  });

  it("marks unselected nodes and records a stopped in-flight node", async () => {
    const controller = new AbortController();
    const checkpoints: Array<Record<string, unknown>> = [];
    const result = await executeSegmentTextNodes({
      actionId: "text_features.reverse_query", segments: nodes, sampleLimit: 1, priorCheckpoints: [], inputArtifactId: null, promptRouteVersion: "test-v1",
      payloadFor: (node) => node.snapshot,
      request: async (_node, _payload, signal) => { controller.abort(); signal.throwIfAborted(); return null; },
      signal: controller.signal,
      persist: async (checkpoint) => { checkpoints.push(checkpoint); }, progress: async () => {},
    }).catch((error) => error);
    expect(result).toMatchObject({ name: "AbortError" });
    expect(checkpoints.at(-1)).toMatchObject({ segmentId: "node-1", status: "stopped" });
  });

  it("does not save a late provider result as a succeeded node after stop", async () => {
    const controller = new AbortController();
    const checkpoints: Array<Record<string, unknown>> = [];
    let markStarted!: () => void;
    let release!: (value: { text: string }) => void;
    const started = new Promise<void>((resolve) => { markStarted = resolve; });
    const lateResponse = new Promise<{ text: string }>((resolve) => { release = resolve; });
    const execution = executeSegmentTextNodes({
      actionId: "text_features.reverse_query", segments: nodes.slice(0, 1), sampleLimit: 1, priorCheckpoints: [], inputArtifactId: "snapshot-1", promptRouteVersion: "test-v1",
      payloadFor: (node) => node.snapshot,
      request: async () => { markStarted(); return lateResponse; },
      signal: controller.signal,
      persist: async (checkpoint) => { checkpoints.push(checkpoint); }, progress: async () => {},
    });
    await started;
    controller.abort();
    release({ text: "late provider response" });
    await expect(execution).rejects.toMatchObject({ name: "AbortError" });
    expect(checkpoints.some((checkpoint) => checkpoint.status === "succeeded")).toBe(false);
    expect(checkpoints.at(-1)).toMatchObject({ segmentId: "node-1", status: "stopped" });
  });

  it("runs one explicit finite retry cycle while keeping total attempts cumulative", async () => {
    const payload = { snapshot: nodes[0].snapshot };
    const newFingerprint = createHash("sha256").update(JSON.stringify({ actionId: "text_features.reverse_query", chunkId: "whole", payload, promptRouteVersion: "new" })).digest("hex");
    const failed = beginNodeRetryCycle({
      nodeKey: "text_features.reverse_query:node-1", segmentId: "node-1", inputFingerprint: "old", status: "failed", attemptsUsed: 4,
      requestDiagnostics: { promptRouteVersion: "old" },
    }, newFingerprint, "Parser corrected; retry this node only.", "2026-11-09T00:00:00.000Z");
    const checkpoints: Array<Record<string, unknown>> = [];
    const progress: Array<Record<string, unknown>> = [];
    const request = vi.fn(async () => ({ text: "usable" }));
    await executeSegmentTextNodes({
      actionId: "text_features.reverse_query", segments: nodes.slice(0, 1), sampleLimit: 1, priorCheckpoints: [failed],
      inputArtifactId: "snapshot", promptRouteVersion: "new", payloadFor: (node) => ({ snapshot: node.snapshot }), request,
      signal: new AbortController().signal, persist: async (checkpoint) => { checkpoints.push(checkpoint); }, progress: async (event) => { progress.push(event); },
    });
    expect(request).toHaveBeenCalledTimes(1);
    expect(progress[0]).toMatchObject({ attempt: 1, totalAttempts: 5, retryLimit: 4, retryCycle: 2 });
    expect(checkpoints.at(-1)).toMatchObject({ status: "succeeded", attemptsUsed: 5, cycleAttemptsUsed: 1, currentRetryCycle: 2, retryReason: "Parser corrected; retry this node only." });
  });

  it("saves bounded chunks independently and never repeats an ambiguous model request", async () => {
    const checkpoints: Array<Record<string, unknown>> = [];
    const requests = vi.fn(async (_node: (typeof nodes)[number], payload: unknown) => {
      if ((payload as { chunkId: string }).chunkId === "chunk-1") return { text: "first piece" };
      throw new NodeRequestError("provider returned an invalid response", 422, undefined, "invalid", { provider: "freellmapi", requestHash: "safe-hash" });
    });
    const common = {
      actionId: "text_features.reverse_query", segments: nodes.slice(0, 1), sampleLimit: 1, priorCheckpoints: [] as Record<string, unknown>[],
      inputArtifactId: "snapshot", promptRouteVersion: "compact-v2", payloadFor: () => ({}),
      payloadChunksFor: () => [{ id: "chunk-1", payload: { chunkId: "chunk-1" } }, { id: "chunk-2", payload: { chunkId: "chunk-2" } }],
      retryMode: "at_most_once" as const, request: requests,
      signal: new AbortController().signal, persist: async (checkpoint: Record<string, unknown>) => { checkpoints.push(checkpoint); }, progress: async () => {},
    };
    await expect(executeSegmentTextNodes(common)).rejects.toMatchObject({ name: "NodeOutcomeUnknownError" });
    expect(requests).toHaveBeenCalledTimes(2);
    expect(checkpoints.find((item) => item.nodeKey === "text_features.reverse_query:node-1:chunk-1" && item.status === "succeeded")).toMatchObject({ result: { text: "first piece" } });
    expect(checkpoints.at(-1)).toMatchObject({ nodeKey: "text_features.reverse_query:node-1:chunk-2", status: "outcome_unknown", requestDiagnostics: { chunkId: "chunk-2", chunkIndex: 2, chunkCount: 2, segmentStartSeconds: 10, segmentEndSeconds: 15 }, lastErrorDetails: { provider: "freellmapi", requestHash: "safe-hash" } });
    const replay = vi.fn(async () => ({ text: "must not run" }));
    await expect(executeSegmentTextNodes({ ...common, priorCheckpoints: checkpoints, request: replay })).rejects.toMatchObject({ name: "NodeOutcomeUnknownError" });
    expect(replay).not.toHaveBeenCalled();
  });

  it("retries one completed transient HTTP failure, but does not replay a timed-out request on Continue", async () => {
    const checkpoints: Array<Record<string, unknown>> = [];
    let callCount = 0;
    const base = {
      actionId: "text_features.reverse_query", segments: nodes.slice(0, 1), sampleLimit: 1,
      priorCheckpoints: [] as Record<string, unknown>[], inputArtifactId: "snapshot", promptRouteVersion: "retry-v1",
      payloadFor: (node: (typeof nodes)[number]) => ({ snapshot: node.snapshot }), retryMode: "transient_http_once" as const,
      signal: new AbortController().signal,
      persist: async (checkpoint: Record<string, unknown>) => { checkpoints.push(checkpoint); }, progress: async () => {},
    };
    const result = await executeSegmentTextNodes({
      ...base,
      request: async () => {
        callCount += 1;
        if (callCount === 1) throw new NodeRequestError("gateway returned HTTP 502", 502, undefined, "http");
        return { text: "usable after one transient HTTP response" };
      },
    });
    expect(callCount).toBe(2);
    expect(result.results[0]?.result).toEqual({ text: "usable after one transient HTTP response" });
    expect(checkpoints.filter((item) => item.status === "retrying")).toHaveLength(3);
    expect(checkpoints.at(-1)).toMatchObject({ status: "succeeded", attemptsUsed: 2 });

    const unknownCheckpoint = {
      ...checkpoints.at(-2), status: "outcome_unknown", attemptsUsed: 1, cycleAttemptsUsed: 1,
      lastError: "Node request timed out before its late response could be accepted.",
    } as Record<string, unknown>;
    const replay = vi.fn(async () => ({ text: "must not replay timeout" }));
    await expect(executeSegmentTextNodes({ ...base, priorCheckpoints: [unknownCheckpoint], request: replay })).rejects.toMatchObject({ name: "NodeOutcomeUnknownError" });
    expect(replay).not.toHaveBeenCalled();
  });

  it("continues only a saved HTTP 5xx outcome once without rerunning earlier successful segments", async () => {
    const payload = { snapshot: nodes[0].snapshot };
    const fingerprint = createHash("sha256").update(JSON.stringify({ actionId: "text_features.reverse_query", chunkId: "whole", payload, promptRouteVersion: "continue-v1" })).digest("hex");
    const prior = { nodeKey: "text_features.reverse_query:node-1", segmentId: "node-1", inputFingerprint: fingerprint, status: "outcome_unknown", attemptsUsed: 1, cycleAttemptsUsed: 1, elapsedMs: 20, cycleElapsedMs: 20, lastError: "FreeLLMAPI chat completion returned HTTP 502", requestDiagnostics: {} };
    const checkpoints: Array<Record<string, unknown>> = [];
    const request = vi.fn(async () => ({ text: "continued after confirmed HTTP 502" }));
    const result = await executeSegmentTextNodes({
      actionId: "text_features.reverse_query", segments: nodes, sampleLimit: 1, priorCheckpoints: [prior], inputArtifactId: "snapshot", promptRouteVersion: "continue-v1",
      payloadFor: (node) => ({ snapshot: node.snapshot }), retryMode: "transient_http_once", request,
      signal: new AbortController().signal, persist: async (checkpoint) => { checkpoints.push(checkpoint); }, progress: async () => {},
    });
    expect(request).toHaveBeenCalledTimes(1);
    expect(result.results.filter((item) => item.status === "succeeded")).toHaveLength(1);
    expect(checkpoints.at(-1)).toMatchObject({ status: "succeeded", attemptsUsed: 2 });
  });
});
