import { describe, expect, it } from "vitest";
import { summarizeScenarioCatalog } from "./catalog-summary";

const scenario = (id: string, title = id) => ({
  id,
  title,
  description: `${title} description`,
  version: 1,
  definition: { acceptedInputs: ["audio_only"], requiredResults: ["brief"], stages: [{ actionId: `${id}.stage` }] },
});

describe("Atomic Agent scenario catalog summary", () => {
  it("returns the three primary scenarios in the intended order by default", () => {
    const result = summarizeScenarioCatalog([
      scenario("other", "An unrelated route"),
      scenario("audio_and_brief_stage2"),
      scenario("brief_to_stage2"),
      scenario("audio_to_brief_stage2"),
    ]);

    expect(result.totalScenarioCount).toBe(4);
    expect(result.matchedScenarioCount).toBe(4);
    expect(result.scenarios.map((item) => item.id)).toEqual([
      "audio_to_brief_stage2",
      "brief_to_stage2",
      "audio_and_brief_stage2",
    ]);
    expect(result.scenarios[0]).toMatchObject({ stageCount: 1, stageIds: ["audio_to_brief_stage2.stage"] });
  });

  it("searches other scenarios by query without default-primary filtering", () => {
    const result = summarizeScenarioCatalog([
      scenario("audio_to_brief_stage2"),
      scenario("custom-route", "Vocal allocation custom"),
      scenario("another-custom", "Vocal allocation backup"),
    ], "vocal allocation");

    expect(result.totalScenarioCount).toBe(3);
    expect(result.matchedScenarioCount).toBe(2);
    expect(result.scenarios.map((item) => item.id)).toEqual(["another-custom", "custom-route"]);
  });
});
