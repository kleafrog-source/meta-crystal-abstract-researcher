import { AtomicChatClient, isAllowedLocalBaseUrl, safeApiError } from "./client";
import { parseAtomicIntentDecision } from "./intent-contract";

export async function decideAutomationIntent(input: { text: string; runIds: string[]; model: string; baseUrl: string; apiKey?: string }) {
  if (!input.text.trim() || input.text.length > 4000) return { status: "missing_input" as const, reason: "User text must contain 1–4000 characters" };
  if (!input.runIds.length || input.runIds.length > 100) return { status: "missing_input" as const, reason: "Supply 1–100 known run IDs" };
  if (!input.model) return { status: "unavailable" as const, reason: "Decision model is not selected" };
  if (!isAllowedLocalBaseUrl(input.baseUrl)) return { status: "unavailable" as const, reason: "Decision endpoint must be a local HTTP(S) address" };
  const client = new AtomicChatClient(input.baseUrl, input.apiKey);
  const endpoint = `${client.baseUrl}/systemone`;
  const response = await fetch(endpoint, {
    method: "POST", headers: client.headers(), signal: AbortSignal.timeout(12000),
    body: JSON.stringify({ model: input.model, state: { user_message: input.text, known_run_ids: input.runIds }, questions: {
      intent: { type: "choice", instructions: "Choose only the applicable allowlisted operation. If ambiguous or outside the list choose clarify or unsupported.", criteria: { export_run_results: "Export results for a known run", clarify: "Request clarification", unsupported: "No supported operation" } },
      run_id: { type: "choice", instructions: "Choose the run ID the user clearly refers to. If not clear choose clarify.", criteria: Object.fromEntries(input.runIds.slice(0, 100).map((id) => [id, null]).concat([["clarify", "The referenced run is unclear"]])) },
    } }),
  });
  if (!response.ok) return { status: "unavailable" as const, reason: safeApiError(response.status, await response.text().catch(() => ""), "Laya Decision", "LAYA_DECISION_API_KEY or ATOMIC_CHAT_API_KEY") };
  const data = await response.json() as { answers?: Record<string, { choice?: unknown; confidence?: unknown }> };
  const intent = data.answers?.intent;
  const run = data.answers?.run_id;
  const confidence = typeof intent?.confidence === "number" ? intent.confidence : 0;
  if (intent?.choice === "clarify" || run?.choice === "clarify" || confidence < 0.65) return { status: "clarify" as const, reason: "Decision is ambiguous or has low confidence" };
  if (intent?.choice !== "export_run_results") return { status: "unsupported" as const, reason: "No allowlisted operation matched" };
  if (typeof run?.choice !== "string" || !input.runIds.includes(run.choice)) return { status: "missing_input" as const, reason: "Decision did not select a supplied run ID" };
  const contract = parseAtomicIntentDecision({ intent_id: "automation.export_run_results", confidence, params: { run_id: run.choice } });
  if (contract.status !== "accepted") return contract;
  return { ...contract, operation: "automation.run_results.export" as const, artifacts: ["result_bundle", "export_files"] as const };
}
