import { describe, expect, it, vi, afterEach } from "vitest";
import { selectAutomationScenario } from "./scenario-decision";

const candidates = [
  { id: "audio_to_brief_stage2", title: "Audio → Brief → Stage 2", acceptedInputs: ["audio"] },
  { id: "brief_to_stage2", title: "Brief → Stage 2", acceptedInputs: ["brief"] },
];

describe("Atomic Agent scenario decision boundary", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("returns only a supplied compatible scenario selected by typed Decision", async () => {
    vi.stubGlobal("fetch", vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      expect(body.state.candidate_scenario_ids).toEqual(["audio_to_brief_stage2"]);
      expect(body.questions.scenario_id.type).toBe("choice");
      return new Response(JSON.stringify({ answers: {
        intent: { choice: "automation.run_audio_pipeline", confidence: 0.91 },
        scenario_id: { choice: "audio_to_brief_stage2", confidence: 0.88 },
      } }), { status: 200 });
    }));
    await expect(selectAutomationScenario({
      text: "process this audio through the full pipeline",
      candidates,
      hasAudio: true,
      hasBrief: false,
      model: "laya",
      baseUrl: "http://127.0.0.1:1337/v1",
    })).resolves.toMatchObject({ status: "accepted", scenarioId: "audio_to_brief_stage2" });
  });

  it("rejects a scenario not supplied by the application", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ answers: {
      intent: { choice: "automation.run_audio_pipeline", confidence: 1 },
      scenario_id: { choice: "invented_scenario", confidence: 1 },
    } }), { status: 200 })));
    await expect(selectAutomationScenario({ text: "run it", candidates, hasAudio: true, hasBrief: false, model: "laya", baseUrl: "http://localhost:1337/v1" })).resolves.toMatchObject({ status: "invalid_decision" });
  });

  it("asks for clarification when intent or confidence is ambiguous", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ answers: {
      intent: { choice: "clarify", confidence: 0.9 },
      scenario_id: { choice: "clarify", confidence: 0.9 },
    } }), { status: 200 })));
    await expect(selectAutomationScenario({ text: "do something with my files", candidates, hasAudio: true, hasBrief: false, model: "laya", baseUrl: "http://localhost:1337/v1" })).resolves.toMatchObject({ status: "clarify" });
  });

  it("does not call Decision when no audio-compatible scenario is available", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(selectAutomationScenario({ text: "process audio", candidates: [candidates[1]], hasAudio: true, hasBrief: false, model: "laya", baseUrl: "http://localhost:1337/v1" })).resolves.toMatchObject({ status: "missing_candidate" });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
