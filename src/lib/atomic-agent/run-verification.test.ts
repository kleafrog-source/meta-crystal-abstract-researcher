import { describe, expect, it } from "vitest";
import { isCandidateRunAlreadyAttempted, verifyRunOutcome } from "./run-verification";

const finished = { status: "finished", stages: [{ stageId: "brief", status: "succeeded", requiredForGoal: true }, { stageId: "timeline", status: "succeeded", requiredForGoal: true }], requiredResults: ["brief", "flowmusic-timeline"], artifactKinds: ["brief", "flowmusic-timeline"] };

describe("Atomic Agent run evidence contract", () => {
  it("accepts only a finished run with every required stage and artifact", () => {
    expect(verifyRunOutcome(finished)).toMatchObject({ terminal: true, complete: true, outcome: "complete", missingRequiredResults: [] });
  });

  it("reports failed or skipped required stages as partial instead of complete", () => {
    expect(verifyRunOutcome({ ...finished, status: "failed", stages: [{ stageId: "brief", status: "succeeded", requiredForGoal: true }, { stageId: "timeline", status: "failed", requiredForGoal: true }] })).toMatchObject({ complete: false, outcome: "partial_or_failed", failedStageIds: ["timeline"], missingRequiredStageIds: ["timeline"] });
    expect(verifyRunOutcome({ ...finished, status: "finished", stages: [{ stageId: "brief", status: "succeeded", requiredForGoal: true }, { stageId: "timeline", status: "skipped", requiredForGoal: true }] })).toMatchObject({ complete: false, skippedStageIds: ["timeline"] });
  });

  it("does not call a run complete when required artifacts are missing", () => {
    expect(verifyRunOutcome({ ...finished, artifactKinds: ["brief"] })).toMatchObject({ complete: false, missingRequiredResults: ["flowmusic-timeline"] });
  });

  it("marks an active same-candidate run as already attempted to prevent duplicate starts", () => {
    expect(isCandidateRunAlreadyAttempted("running")).toBe(true);
    expect(isCandidateRunAlreadyAttempted("stopping")).toBe(true);
    expect(isCandidateRunAlreadyAttempted("finished")).toBe(true);
    expect(isCandidateRunAlreadyAttempted("failed")).toBe(true);
    expect(isCandidateRunAlreadyAttempted("queued")).toBe(false);
  });
});
