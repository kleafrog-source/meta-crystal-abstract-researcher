import { buildSelectedSegmentBriefPrompt, type SelectedSegmentBriefInput } from "./combine-segment-texts";

export interface BriefPromptChunk {
  index: number;
  segments: SelectedSegmentBriefInput[];
  trackDraft?: { sessionId: string; language: "en" | "ru"; text: string; snapshotUpdatedAt: string };
  prompt: string;
}

/** Greedy, ordered packing. It never removes a segment or shortens source text. */
export function packBriefPromptChunks(input: {
  segments: SelectedSegmentBriefInput[];
  maximumPromptCharacters: number;
  trackDraft?: BriefPromptChunk["trackDraft"];
}): BriefPromptChunk[] {
  const { segments, maximumPromptCharacters, trackDraft } = input;
  if (!Number.isFinite(maximumPromptCharacters) || maximumPromptCharacters < 1) throw new Error("Brief prompt budget must be a positive character count.");
  if (!segments.length) {
    const prompt = buildSelectedSegmentBriefPrompt([], trackDraft);
    if (prompt.length > maximumPromptCharacters) throw new Error("The selected saved track description alone exceeds the Brief context budget; it was not truncated.");
    return [{ index: 1, segments: [], ...(trackDraft ? { trackDraft } : {}), prompt }];
  }
  const chunks: BriefPromptChunk[] = [];
  let current: SelectedSegmentBriefInput[] = [];
  const flush = () => {
    if (!current.length) return;
    const index = chunks.length;
    const chunkDraft = index === 0 ? trackDraft : undefined;
    const prompt = buildSelectedSegmentBriefPrompt(current, chunkDraft);
    chunks.push({ index: index + 1, segments: current, ...(chunkDraft ? { trackDraft: chunkDraft } : {}), prompt });
    current = [];
  };
  for (const segment of segments) {
    const candidate = [...current, segment];
    const candidatePrompt = buildSelectedSegmentBriefPrompt(candidate, chunks.length === 0 ? trackDraft : undefined);
    if (candidatePrompt.length > maximumPromptCharacters) {
      if (!current.length) throw new Error(`Brief evidence for ${segment.id} exceeds the per-request context budget; source text was not truncated.`);
      flush();
      const singlePrompt = buildSelectedSegmentBriefPrompt([segment], chunks.length === 0 ? trackDraft : undefined);
      if (singlePrompt.length > maximumPromptCharacters) throw new Error(`Brief evidence for ${segment.id} exceeds the per-request context budget; source text was not truncated.`);
      current = [segment];
    } else current = candidate;
  }
  flush();
  return chunks.map((chunk, index) => ({ ...chunk, index: index + 1 }));
}
