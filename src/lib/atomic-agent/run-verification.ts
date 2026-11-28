export type RunStageEvidence = { stageId: string; status: string; requiredForGoal: boolean };

export function isCandidateRunAlreadyAttempted(status: string) {
  return ["running", "stopping", "finished", "failed", "stopped", "interrupted"].includes(status);
}

export function verifyRunOutcome(input: {
  status: string;
  stages: RunStageEvidence[];
  requiredResults: string[];
  artifactKinds: string[];
}) {
  const succeededStageIds = input.stages.filter((stage) => stage.status === "succeeded").map((stage) => stage.stageId);
  const failedStageIds = input.stages.filter((stage) => stage.status === "failed").map((stage) => stage.stageId);
  const skippedStageIds = input.stages.filter((stage) => stage.status === "skipped").map((stage) => stage.stageId);
  const missingRequiredStageIds = input.stages.filter((stage) => stage.requiredForGoal && stage.status !== "succeeded").map((stage) => stage.stageId);
  const artifactKinds = new Set(input.artifactKinds);
  const missingRequiredResults = input.requiredResults.filter((kind) => !artifactKinds.has(kind));
  const terminal = ["finished", "failed", "stopped", "interrupted"].includes(input.status);
  const complete = input.status === "finished" && missingRequiredStageIds.length === 0 && missingRequiredResults.length === 0;
  return { terminal, complete, outcome: complete ? "complete" as const : terminal ? "partial_or_failed" as const : "in_progress" as const, succeededStageIds, failedStageIds, skippedStageIds, missingRequiredStageIds, missingRequiredResults };
}
