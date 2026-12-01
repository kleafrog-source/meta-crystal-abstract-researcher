import { afterEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { beginAtomicAgentTurn, createTurnId, finishAtomicAgentTurn, getAtomicAgentTurn, isAtomicAgentTurnActive, listAtomicAgentTurns, recordAtomicAgentEvent } from "./turn-history";

const previousPath = process.env.MMSS_ATOMIC_AGENT_HISTORY_PATH;
const tempRoots: string[] = [];

async function useTempHistory() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mmss-agent-history-"));
  tempRoots.push(root);
  process.env.MMSS_ATOMIC_AGENT_HISTORY_PATH = path.join(root, "history.json");
}

afterEach(async () => {
  if (previousPath === undefined) delete process.env.MMSS_ATOMIC_AGENT_HISTORY_PATH;
  else process.env.MMSS_ATOMIC_AGENT_HISTORY_PATH = previousPath;
  await Promise.all(tempRoots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
});

describe("Atomic Agent turn history", () => {
  it("persists a completed reply and its artifact metadata", async () => {
    await useTempHistory();
    const turnId = createTurnId();
    const controller = new AbortController();
    expect(await beginAtomicAgentTurn({ turnId, sessionId: "mmss-session-1234", task: "Find the latest result", controller })).toBe(true);
    await recordAtomicAgentEvent(turnId, "turn_phase", JSON.stringify({ phase: "thinking" }), "thinking");
    const summary = JSON.stringify({ status: "too_large", runId: "run-1", artifactId: "artifact-1", downloadUrl: "http://127.0.0.1:3000/api/artifacts/run-1/artifacts/artifact-1" });
    await recordAtomicAgentEvent(turnId, "tool_result", JSON.stringify({ tool: "reply", status: "ok", summary }));
    await finishAtomicAgentTurn(turnId, "completed");

    const record = await getAtomicAgentTurn(turnId);
    expect(record?.status).toBe("completed");
    expect(record?.answer).toBe(summary);
    expect(record?.metadata).toEqual({ runId: "run-1", artifactId: "artifact-1", downloadUrl: "http://127.0.0.1:3000/api/artifacts/run-1/artifacts/artifact-1", tooLarge: true });
    expect(isAtomicAgentTurnActive()).toBe(false);
  });

  it("allows only one active turn and stores cancelled terminal status", async () => {
    await useTempHistory();
    const firstId = createTurnId();
    const secondId = createTurnId();
    expect(await beginAtomicAgentTurn({ turnId: firstId, sessionId: "mmss-session-1234", task: "first", controller: new AbortController() })).toBe(true);
    expect(await beginAtomicAgentTurn({ turnId: secondId, sessionId: "mmss-session-5678", task: "second", controller: new AbortController() })).toBe(false);
    await finishAtomicAgentTurn(firstId, "cancelled");
    expect((await listAtomicAgentTurns()).map((turn) => turn.status)).toEqual(["cancelled"]);
  });

  it("redacts credential-like text before saving it", async () => {
    await useTempHistory();
    const turnId = createTurnId();
    await beginAtomicAgentTurn({ turnId, sessionId: "mmss-session-1234", task: "Bearer abcdef0123456789", controller: new AbortController() });
    expect((await getAtomicAgentTurn(turnId))?.task).toBe("Bearer [redacted]");
    await finishAtomicAgentTurn(turnId, "cancelled");
  });

  it("server cancellation aborts the active request and persists a terminal state", async () => {
    await useTempHistory();
    const turnId = createTurnId(); const controller = new AbortController();
    await beginAtomicAgentTurn({ turnId, sessionId: "mmss-session-1234", task: "cancel me", controller });
    controller.signal.addEventListener("abort", () => { void finishAtomicAgentTurn(turnId, "cancelled"); }, { once: true });
    const result = await (await import("./turn-history")).cancelAtomicAgentTurn(turnId);
    expect(controller.signal.aborted).toBe(true);
    expect(result.record?.status).toBe("cancelled");
  });
});
