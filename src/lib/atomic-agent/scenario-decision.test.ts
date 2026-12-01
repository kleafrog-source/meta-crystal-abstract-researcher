import { describe, expect, it } from "vitest";
import { limitScenarioDecisionCandidates } from "./scenario-decision";

const candidates = [
  ...Array.from({ length: 50 }, (_, index) => ({ id: `legacy-${index}`, title: `Legacy ${index}`, acceptedInputs: ["audio_only"] })),
  { id: "audio_to_brief_stage2", title: "Audio → reconstructed Brief → Stage-2", acceptedInputs: ["audio_only"] },
  { id: "audio_and_brief_stage2", title: "Audio + Brief → Stage-2", acceptedInputs: ["audio_and_brief"] },
  { id: "brief_to_stage2", title: "Brief → Stage-2", acceptedInputs: ["brief_only"] },
];

describe("Laya scenario candidate context", () => {
  it("keeps the proposed primary scenario and excludes unrelated legacy chains", () => {
    const selected = limitScenarioDecisionCandidates(candidates, "audio_to_brief_stage2", true, false);

    expect(selected).toHaveLength(1);
    expect(selected[0]?.id).toBe("audio_to_brief_stage2");
  });

  it("offers only the compatible primary workflow when the audio and Brief are both present", () => {
    const selected = limitScenarioDecisionCandidates(candidates, "audio_to_brief_stage2", true, true);

    expect(selected.map((candidate) => candidate.id)).toEqual(["audio_and_brief_stage2"]);
  });

  it("retains a compatible non-primary proposed scenario", () => {
    const selected = limitScenarioDecisionCandidates(candidates, "legacy-12", true, false);
    expect(selected[0]?.id).toBe("legacy-12");
    expect(selected.length).toBeLessThanOrEqual(4);
  });
});
