import { NextResponse } from "next/server";
import { getActiveProvider } from "@/lib/llm/factory";
import { generateReverseQuery, ReverseQueryOutputError, ReverseQueryProviderError } from "@/lib/cross-modal/reverse-query";
import type { ParamToTextSnapshot } from "@/lib/param-to-text";

type CompactSegmentSnapshot = {
  schema: "am_stage_segment_llm_evidence_v1";
  segment: { id: string; startSeconds: number; endSeconds: number };
  contentPart?: { index: number; total: number };
  parameters: Array<Record<string, unknown>>;
  text_only_tags?: string[];
};

export const runtime = "nodejs";
export const maxDuration = 1800;

export async function POST(request: Request) {
  try {
    const contentLength = Number(request.headers.get("content-length") ?? 0);
    if (contentLength > 512_000) return NextResponse.json({ error: "Snapshot is too large." }, { status: 413 });
    const body = await request.json() as { snapshot?: ParamToTextSnapshot | CompactSegmentSnapshot; brief?: string };
    const snapshot = body.snapshot;
    if (!snapshot || !["param_to_text_snapshot_v1", "am_stage_segment_llm_evidence_v1"].includes(snapshot.schema) || !Array.isArray(snapshot.parameters)) {
      return NextResponse.json({ error: "Expected a parameter text snapshot or compact segment evidence." }, { status: 400 });
    }
    if (snapshot.parameters.length > 100) return NextResponse.json({ error: "Snapshot may contain at most 100 parameters." }, { status: 400 });
    const evidence: Array<Record<string, unknown>> = snapshot.schema === "am_stage_segment_llm_evidence_v1"
      ? snapshot.parameters.map((entry) => ({ ...entry }))
      : snapshot.parameters.slice(0, 40).map((entry) => ({
        technical_name: entry.technical_name,
        tags: entry.tags.slice(0, 8),
        keywords: entry.keywords.slice(0, 8),
        descriptions: entry.description_fragments.slice(0, 3),
        intensity: entry.intensity,
        normalized_position: entry.normalized_position,
        prevalence: entry.prevalence,
        similarity: entry.mean_similarity,
        recorded_values: entry.evidence.map((item) => ({ value: item.value, modality: item.modality, time_seconds: item.time_seconds, similarity: item.similarity })),
      }));
    if (snapshot.schema === "am_stage_segment_llm_evidence_v1" && snapshot.text_only_tags?.length) evidence.push({ text_only_tags: snapshot.text_only_tags });
    const providerContext = await getActiveProvider();
    const result = await generateReverseQuery(providerContext, {
      source_modality: "audio",
      primary_original_request: typeof body.brief === "string" ? body.brief.slice(0, 1200) : null,
      ranked_acoustic_evidence: evidence,
      ...(snapshot.schema === "am_stage_segment_llm_evidence_v1" ? { segment_context: { ...snapshot.segment, ...(snapshot.contentPart ? { chunkId: `${snapshot.contentPart.index}/${snapshot.contentPart.total}`, chunkIndex: snapshot.contentPart.index, chunkCount: snapshot.contentPart.total } : {}) } } : {}),
    }, request.signal, { allowPartial: true });
    return NextResponse.json({ reverse_query: result.reverse_query, provider: result.provider, model: result.model, request_diagnostics: result.request_diagnostics, generated_at: new Date().toISOString() });
  } catch (error) {
    const outputError = error instanceof ReverseQueryOutputError ? error : null;
    const providerError = error instanceof ReverseQueryProviderError ? error : null;
    const status = request.signal.aborted ? 499 : outputError?.category === "format" ? 502 : outputError ? 422 : providerError?.upstreamStatus ?? 503;
    const upstreamStatus = providerError?.upstreamStatus;
    const diagnostics = outputError?.diagnostics ?? providerError?.diagnostics;
    const rawResponse = outputError?.rawResponse;
    return NextResponse.json({
      error: error instanceof Error ? error.message : String(error),
      ...(diagnostics ? { request_diagnostics: diagnostics } : {}),
      ...(outputError ? { error_category: outputError.category } : {}),
      ...(typeof rawResponse === "string" ? {
        raw_response: rawResponse.slice(0, 64_000),
        raw_response_truncated: rawResponse.length > 64_000,
      } : {}),
      ...(upstreamStatus ? { upstreamStatus, retry_after_ms: providerError?.retryAfterMs } : {}),
    }, { status });
  }
}
