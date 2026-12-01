import { AtomicChatClient, isAllowedLocalBaseUrl, safeApiError } from "@/lib/atomic-chat/client";

export type AutomationScenarioCandidate = { id: string; title: string; acceptedInputs: string[] };
export type ScenarioDecision =
  | { status: "accepted"; scenarioId: string; confidence: number }
  | { status: "clarify" | "unsupported" | "missing_candidate" | "invalid_decision" | "unavailable"; reason: string };

function matchesInput(candidate: AutomationScenarioCandidate, hasAudio: boolean, hasBrief: boolean) {
  const accepted = new Set(candidate.acceptedInputs);
  if (hasAudio && !hasBrief) return accepted.has("audio") || accepted.has("audio_only") || accepted.has("assetId");
  if (!hasAudio && hasBrief) return accepted.has("brief") || accepted.has("brief_only");
  if (hasAudio && hasBrief) return accepted.has("audio_and_brief") || (accepted.has("audio") && accepted.has("brief")) || (accepted.has("assetId") && accepted.has("brief"));
  return accepted.has("empty");
}

const PRIMARY_SCENARIO_ORDER = ["audio_to_brief_stage2", "brief_to_stage2", "audio_and_brief_stage2"];

export function limitScenarioDecisionCandidates(
  candidates: AutomationScenarioCandidate[],
  proposedScenarioId: string,
  hasAudio: boolean,
  hasBrief: boolean,
  limit = 4,
): AutomationScenarioCandidate[] {
  const compatible = candidates.filter((candidate) => matchesInput(candidate, hasAudio, hasBrief));
  // When the caller proposes a scenario, Decision should compare it only with
  // the three supported primary workflows. Input-shape compatibility alone
  // admits dozens of unrelated legacy chains and bloats/weakens the decision.
  const decisionPool = proposedScenarioId
    ? compatible.filter((candidate) => candidate.id === proposedScenarioId || PRIMARY_SCENARIO_ORDER.includes(candidate.id))
    : compatible;
  const priority = new Map<string, number>([[proposedScenarioId, 0], ...PRIMARY_SCENARIO_ORDER.map((id, index) => [id, index + 1] as const)]);
  return decisionPool
    .map((candidate, index) => ({ candidate, index, priority: priority.get(candidate.id) ?? PRIMARY_SCENARIO_ORDER.length + 1 }))
    .sort((a, b) => a.priority - b.priority || a.index - b.index)
    .slice(0, Math.max(1, limit))
    .map(({ candidate }) => candidate);
}

export async function selectAutomationScenario(input: {
  text: string;
  candidates: AutomationScenarioCandidate[];
  proposedScenarioId?: string;
  hasAudio: boolean;
  hasBrief: boolean;
  model: string;
  baseUrl: string;
  apiKey?: string;
}): Promise<ScenarioDecision> {
  const text = input.text.trim();
  if (!text || text.length > 4000) return { status: "unsupported", reason: "User request must contain 1–4000 characters." };
  if (!input.model.trim()) return { status: "unavailable", reason: "Decision model is not selected." };
  if (!isAllowedLocalBaseUrl(input.baseUrl)) return { status: "unavailable", reason: "Decision endpoint must be a local HTTP(S) address." };
  const candidates = limitScenarioDecisionCandidates(input.candidates, input.proposedScenarioId ?? "", input.hasAudio, input.hasBrief);
  if (!candidates.length) return { status: "missing_candidate", reason: "No available Automation scenario accepts the supplied inputs." };

  const client = new AtomicChatClient(input.baseUrl, input.apiKey);
  const response = await fetch(`${client.baseUrl}/systemone`, {
    method: "POST",
    headers: client.headers(),
    signal: AbortSignal.timeout(12000),
    body: JSON.stringify({
      model: input.model,
      state: {
        user_message: text,
        has_audio: input.hasAudio,
        has_brief: input.hasBrief,
        candidate_scenario_ids: candidates.map((candidate) => candidate.id),
        candidates: candidates.map(({ id, title, acceptedInputs }) => ({ id, title, accepted_inputs: acceptedInputs })),
      },
      questions: {
        intent: {
          type: "choice",
          instructions: "Choose the requested operation. Never invent a scenario or run action. If intent or required input is unclear choose clarify; if outside this operation choose unsupported.",
          criteria: {
            "automation.run_audio_pipeline": "Run one supplied Automation scenario with an explicitly selected audio asset, after readiness preview.",
            clarify: "Ask the user for one material missing or ambiguous detail.",
            unsupported: "The request is not supported by the available Automation tools.",
          },
        },
        scenario_id: {
          type: "choice",
          instructions: "Choose only one compatible ID from the supplied candidates. If several materially different scenarios fit equally, choose clarify.",
          criteria: Object.fromEntries(candidates.map(({ id, title }) => [id, title]).concat([["clarify", "The scenario choice is ambiguous"]])),
        },
      },
    }),
  });
  if (!response.ok) return { status: "unavailable", reason: safeApiError(response.status, await response.text().catch(() => ""), "Laya Decision", "LAYA_DECISION_API_KEY or ATOMIC_CHAT_API_KEY") };
  const data = await response.json() as { answers?: Record<string, { choice?: unknown; confidence?: unknown }> };
  const intent = data.answers?.intent;
  const scenario = data.answers?.scenario_id;
  const intentConfidence = typeof intent?.confidence === "number" && Number.isFinite(intent.confidence) ? intent.confidence : 0;
  const scenarioConfidence = typeof scenario?.confidence === "number" && Number.isFinite(scenario.confidence) ? scenario.confidence : 0;
  if (intent?.choice === "clarify" || scenario?.choice === "clarify" || Math.min(intentConfidence, scenarioConfidence) < 0.65) {
    return { status: "clarify", reason: "Decision could not select a supported operation and scenario with sufficient confidence." };
  }
  if (intent?.choice !== "automation.run_audio_pipeline") return { status: "unsupported", reason: "Decision did not select the allowlisted audio pipeline operation." };
  if (typeof scenario?.choice !== "string" || !candidates.some((candidate) => candidate.id === scenario.choice)) {
    return { status: "invalid_decision", reason: "Decision selected a scenario outside the compatible application-supplied set." };
  }
  return { status: "accepted", scenarioId: scenario.choice, confidence: Math.min(intentConfidence, scenarioConfidence) };
}
