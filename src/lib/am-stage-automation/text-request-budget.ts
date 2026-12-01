import type { LLMProvider, LLMProviderId } from "@/lib/llm/types";
import type { LLMSettings } from "@/lib/llm/factory";

export interface TextRequestBudget {
  contextTokens: number;
  outputTokens: number;
  maximumPayloadCharacters: number;
  tokenEstimateMethod: "characters-divided-by-four";
  basis: string;
}

export async function getTextRequestBudget(input: {
  providerId: LLMProviderId;
  settings: LLMSettings;
  outputTokens: number;
  provider?: LLMProvider;
  signal?: AbortSignal;
  fixedPromptCharacters?: number;
}): Promise<TextRequestBudget> {
  let contextTokens = input.providerId === "freellmapi" ? 8192 : 4096;
  let basis = input.providerId === "freellmapi"
    ? "conservative 8192-token budget; FreeLLMAPI model-specific context metadata is unavailable"
    : "conservative 4096-token budget; runtime context is not explicitly configured";

  if (input.providerId === "ollama" && input.provider) {
    const model = input.settings.chatModel.trim();
    if (model) {
      const response = await fetch(`${input.settings.ollamaUrl.replace(/\/+$/u, "")}/api/show`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ model }), signal: input.signal,
      }).catch(() => null);
      const details = response?.ok ? await response.json().catch(() => ({})) as { model_info?: Record<string, unknown> } : {};
      const declared = Object.entries(details.model_info ?? {}).find(([key, value]) => /context_length$/u.test(key) && typeof value === "number")?.[1];
      if (typeof declared === "number") {
        contextTokens = Math.min(4096, declared);
        basis = `Ollama model metadata ${declared} tokens; conservatively capped at 4096 because runtime num_ctx is not explicitly set`;
      }
    }
  }

  const fixedPromptCharacters = input.fixedPromptCharacters ?? 3000;
  const availableInputTokens = contextTokens - input.outputTokens;
  const maximumPayloadCharacters = availableInputTokens * 4 - fixedPromptCharacters;
  if (availableInputTokens <= 0 || maximumPayloadCharacters < 1000) {
    throw new Error(`Text request cannot fit the configured output budget (${input.outputTokens} tokens) into the available context (${contextTokens}; ${basis}).`);
  }
  return { contextTokens, outputTokens: input.outputTokens, maximumPayloadCharacters, tokenEstimateMethod: "characters-divided-by-four", basis };
}

export function estimateTextRequestTokens(system: string, userContent: string): number {
  return Math.ceil((system.length + userContent.length) / 4);
}
