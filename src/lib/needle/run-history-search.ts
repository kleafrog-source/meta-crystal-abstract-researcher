import { db } from "@/lib/db";
import { searchArtifact } from "@/lib/run-inspector/doc";

function parseJson(value: string | null | undefined): unknown {
  if (!value) return null;
  try { return JSON.parse(value) as unknown; } catch { return null; }
}

/** Search persisted Run, plan, stage, attempt, and event data without exposing whole records. */
export async function searchNeedleRunHistory(query: string, runId?: string) {
  const rows = await db.automationRun.findMany({
    ...(runId ? { where: { id: runId } } : {}),
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      title: true,
      status: true,
      scenarioId: true,
      createdAt: true,
      startedAt: true,
      finishedAt: true,
      currentStageId: true,
      lastErrorSummary: true,
      resultAssessmentJson: true,
      plan: { select: { documentJson: true } },
      stages: {
        orderBy: { orderIndex: "asc" },
        select: {
          stageId: true,
          actionId: true,
          status: true,
          successfulAttemptId: true,
          orderIndex: true,
          attempts: {
            orderBy: { attemptNumber: "desc" },
            select: { id: true, attemptNumber: true, status: true, startedAt: true, finishedAt: true, errorJson: true, metricsJson: true },
          },
        },
      },
      events: {
        orderBy: { sequence: "asc" },
        select: { sequence: true, type: true, stageId: true, attemptId: true, occurredAt: true, payloadJson: true },
      },
    },
  });

  const results: Array<{
    runId: string;
    title: string;
    status: string;
    scenarioId: string | null;
    createdAt: Date;
    finishedAt: Date | null;
    matches: ReturnType<typeof searchArtifact>;
  }> = [];

  for (const run of rows) {
    const searchable = {
      id: run.id,
      title: run.title,
      status: run.status,
      scenarioId: run.scenarioId,
      createdAt: run.createdAt,
      startedAt: run.startedAt,
      finishedAt: run.finishedAt,
      currentStageId: run.currentStageId,
      lastErrorSummary: run.lastErrorSummary,
      resultAssessment: parseJson(run.resultAssessmentJson),
      plan: parseJson(run.plan.documentJson),
      stages: run.stages.map((stage) => ({
        stageId: stage.stageId,
        actionId: stage.actionId,
        status: stage.status,
        successfulAttemptId: stage.successfulAttemptId,
        orderIndex: stage.orderIndex,
        attempts: stage.attempts.map((attempt) => ({
          id: attempt.id,
          attemptNumber: attempt.attemptNumber,
          status: attempt.status,
          startedAt: attempt.startedAt,
          finishedAt: attempt.finishedAt,
          error: parseJson(attempt.errorJson),
          metrics: parseJson(attempt.metricsJson),
        })),
      })),
      events: run.events.map((event) => ({
        sequence: event.sequence,
        type: event.type,
        stageId: event.stageId,
        attemptId: event.attemptId,
        occurredAt: event.occurredAt,
        payload: parseJson(event.payloadJson),
      })),
    };
    const matches = searchArtifact(searchable, query, { limit: 8, nodeBudget: 50_000, maxDepth: 18 });
    if (matches.length) {
      results.push({ runId: run.id, title: run.title, status: run.status, scenarioId: run.scenarioId, createdAt: run.createdAt, finishedAt: run.finishedAt, matches });
    }
  }

  return results;
}
