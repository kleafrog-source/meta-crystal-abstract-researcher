/** Stable, deliberately narrow bridge from natural language to app operations. */
export const ATOMIC_INTENTS = {
  "automation.export_run_results": {
    titleRu: "Экспортировать результаты запуска",
    titleEn: "Export run results",
    operation: "automation.run_results.export",
    required: ["run_id"],
    artifacts: ["result_bundle", "export_files"],
    preconditions: ["run_id exists", "run has exportable results"],
    examples: ["скинь все результаты по этому запуску", "export all results for this run"],
  },
} as const;

export type AtomicIntentDecision =
  | { status: "accepted"; intent_id: keyof typeof ATOMIC_INTENTS; params: { run_id: string }; confidence: number }
  | { status: "clarify" | "unsupported" | "missing_input"; reason: string };

export function parseAtomicIntentDecision(value: unknown): AtomicIntentDecision {
  if (!value || typeof value !== "object") return { status: "unsupported", reason: "Decision is not an object" };
  const item = value as Record<string, unknown>;
  if (typeof item.intent_id !== "string" || !Object.hasOwn(ATOMIC_INTENTS, item.intent_id)) return { status: "unsupported", reason: "Unknown intent" };
  const confidence = typeof item.confidence === "number" ? item.confidence : 0;
  if (!Number.isFinite(confidence) || confidence < 0.65) return { status: "clarify", reason: "Decision confidence is below threshold" };
  const params = item.params && typeof item.params === "object" ? item.params as Record<string, unknown> : {};
  if (typeof params.run_id !== "string" || !params.run_id.trim()) return { status: "missing_input", reason: "run_id is required" };
  return { status: "accepted", intent_id: "automation.export_run_results", params: { run_id: params.run_id.trim() }, confidence };
}
