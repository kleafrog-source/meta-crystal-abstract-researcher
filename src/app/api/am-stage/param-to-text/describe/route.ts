import { NextResponse } from "next/server";
import { getActiveProvider } from "@/lib/llm/factory";
import type { ParamToTextSnapshot } from "@/lib/param-to-text";
import { estimateTextRequestTokens, getTextRequestBudget } from "@/lib/am-stage-automation/text-request-budget";

type CompactSegmentSnapshot = {
  schema: "am_stage_segment_llm_evidence_v1";
  segment: { id: string; startSeconds: number; endSeconds: number };
  contentPart?: { index: number; total: number };
  parameters: Array<Record<string, unknown>>;
  text_only_tags?: string[];
};

export const runtime = "nodejs";

const RAW_RESPONSE_LIMIT = 64_000;
const rawResponseFields = (raw: string) => ({
  raw_response: raw.slice(0, RAW_RESPONSE_LIMIT),
  raw_response_truncated: raw.length > RAW_RESPONSE_LIMIT,
});

export async function POST(request: Request) {
  let safeRequestDiagnostics: Record<string, unknown> | undefined;
  let requestStartedAt: number | undefined;
  try {
    const contentLength = Number(request.headers.get("content-length") ?? 0);
    if (contentLength > 512_000) return NextResponse.json({ error: "Snapshot is too large." }, { status: 413 });
    const body = await request.json() as { snapshot?: ParamToTextSnapshot | CompactSegmentSnapshot };
    const snapshot = body.snapshot;
    if (!snapshot || !["param_to_text_snapshot_v1", "am_stage_segment_llm_evidence_v1"].includes(snapshot.schema) || !Array.isArray(snapshot.parameters)) {
      return NextResponse.json({ error: "Expected a parameter text snapshot or compact segment evidence." }, { status: 400 });
    }
    if (snapshot.parameters.length > 100) return NextResponse.json({ error: "Snapshot may contain at most 100 parameters." }, { status: 400 });
    const compact = snapshot.schema === "am_stage_segment_llm_evidence_v1";
    const allowedEvidence = compact ? {
      segment: snapshot.segment,
      parameters: snapshot.parameters,
      ...(snapshot.text_only_tags?.length ? { text_only_tags: snapshot.text_only_tags } : {}),
    } : {
      tags: Array.isArray(snapshot.tags_only) ? snapshot.tags_only.map((item) => String(item)) : [],
      fragments: Array.isArray(snapshot.ranked_fragments) ? snapshot.ranked_fragments.map(({ technical_name, kind, text, intensity }) => ({ technical_name, kind, text, intensity })) : [],
      parameters: snapshot.parameters.map((entry) => ({ technical_name: String(entry.technical_name), intensity: entry.intensity, unit: entry.unit, value_mean: entry.value_mean, value_min: entry.value_min, value_max: entry.value_max, prevalence: entry.prevalence, mean_similarity: entry.mean_similarity, descriptions: entry.description_fragments })),
    };
    const { provider, settings } = await getActiveProvider();
    const system = "Write a cautious, concise draft audio description using only the supplied evidence. Do not infer genre, instruments, mood, production details, or causes unless the evidence explicitly states them. Describe uncertain traits as approximate. Never add facts that are absent. Recorded parameter values are source evidence, not catalog defaults and not proof that a value was selected. Return only a JSON object with at least one non-empty string field: description_natural_en or description_natural_ru. Include both only when each can be supported; a single language is a valid result.";
    const userContent = JSON.stringify(allowedEvidence);
    const outputTokenBudget = 600;
    const budget = await getTextRequestBudget({ providerId: provider.id, provider, settings, outputTokens: outputTokenBudget, signal: request.signal });
    const estimatedInputTokens = estimateTextRequestTokens(system, userContent);
    if (estimatedInputTokens + outputTokenBudget > budget.contextTokens) {
      safeRequestDiagnostics = { provider: provider.id, requestedModel: settings.chatModel, inputCharacters: system.length + userContent.length, estimatedInputTokens, outputTokenBudget, contextBudgetTokens: budget.contextTokens, contextBudgetBasis: budget.basis, credentialsPersisted: false };
      return NextResponse.json({ error: `Description input exceeds the conservative model context budget (${estimatedInputTokens} estimated input + ${outputTokenBudget} output tokens; ${budget.contextTokens}; ${budget.basis}). Split the segment evidence before calling the model.`, request_diagnostics: safeRequestDiagnostics }, { status: 413 });
    }
    const startedAt = Date.now();
    requestStartedAt = startedAt;
    safeRequestDiagnostics = { provider: provider.id, requestedModel: settings.chatModel, inputCharacters: system.length + userContent.length, inputBytes: Buffer.byteLength(JSON.stringify({ system, userContent }), "utf8"), estimatedInputTokens, tokenEstimateMethod: "characters-divided-by-four", outputTokenBudget, contextBudgetTokens: budget.contextTokens, contextBudgetBasis: budget.basis, credentialsPersisted: false, ...(compact ? { segment: (snapshot as CompactSegmentSnapshot).segment } : {}) };
    const result = await provider.chat([
      { role: "system", content: system },
      { role: "user", content: userContent },
    ], { model: settings.chatModel, temperature: 0.2, topP: 0.8, maxTokens: outputTokenBudget, format: "json", signal: request.signal });
    let parsed: { description_natural_en?: unknown; description_natural_ru?: unknown };
    try {
      parsed = JSON.parse(result.text) as { description_natural_en?: unknown; description_natural_ru?: unknown };
    } catch {
      return NextResponse.json({
        error: "The configured model did not return a valid description JSON object.",
        error_category: "format",
        request_diagnostics: { ...safeRequestDiagnostics, actualModel: result.model, durationMs: Date.now() - startedAt, ...(result.usage ? { usage: result.usage } : {}) },
        ...rawResponseFields(result.text),
      }, { status: 502 });
    }
    const descriptionEn = typeof parsed.description_natural_en === "string" ? parsed.description_natural_en.trim() : "";
    const descriptionRu = typeof parsed.description_natural_ru === "string" ? parsed.description_natural_ru.trim() : "";
    if (!descriptionEn && !descriptionRu) {
      return NextResponse.json({
        error: "The configured model returned no non-empty description field.",
        error_category: "invalid",
        request_diagnostics: { ...safeRequestDiagnostics, actualModel: result.model, durationMs: Date.now() - startedAt, ...(result.usage ? { usage: result.usage } : {}) },
        ...rawResponseFields(result.text),
      }, { status: 502 });
    }
    const segment = compact ? (snapshot as CompactSegmentSnapshot).segment : undefined;
    const contentPart = compact ? (snapshot as CompactSegmentSnapshot).contentPart : undefined;
    return NextResponse.json({
      ...(descriptionEn ? { description_natural_en: descriptionEn } : {}),
      ...(descriptionRu ? { description_natural_ru: descriptionRu } : {}),
      warnings: [!descriptionEn ? "English description was not returned; Russian description is retained." : "", !descriptionRu ? "Russian description was not returned; English description is retained." : ""].filter(Boolean),
      provider: result.provider,
      model: result.model,
      request_diagnostics: { provider: result.provider, requestedModel: result.requestedModel ?? settings.chatModel, actualModel: result.model, inputCharacters: system.length + userContent.length, inputBytes: Buffer.byteLength(JSON.stringify({ system, userContent }), "utf8"), estimatedInputTokens, tokenEstimateMethod: "characters-divided-by-four", outputTokenBudget, contextBudgetTokens: budget.contextTokens, contextBudgetBasis: budget.basis, durationMs: Date.now() - startedAt, ...(result.usage ? { usage: result.usage } : {}), ...(segment ? { segment: { ...segment, ...(contentPart ? { chunkId: `${contentPart.index}/${contentPart.total}`, chunkIndex: contentPart.index, chunkCount: contentPart.total } : {}) } } : {}), credentialsPersisted: false },
      generated_at: new Date().toISOString(),
    });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : String(error), ...(safeRequestDiagnostics ? { request_diagnostics: { ...safeRequestDiagnostics, ...(requestStartedAt ? { durationMs: Date.now() - requestStartedAt } : {}) } } : {}) }, { status: 503 });
  }
}
