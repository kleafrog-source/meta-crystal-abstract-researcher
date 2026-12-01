import type { ParamToTextSnapshot } from "@/lib/param-to-text";

export interface SegmentTextContext {
  id: string;
  startSeconds: number;
  endSeconds: number;
}

export interface CompactSegmentTextSnapshot {
  schema: "am_stage_segment_llm_evidence_v1";
  segment: SegmentTextContext;
  parameters: Array<{
    technical_name: string;
    unit: string | null;
    recorded_values: Array<{ value: number | string; modality: string; time_seconds: number; support_seconds: number; similarity: number }>;
    recorded_summary: { min: number | string | null; max: number | string | null; mean: number | null; last: number | string | null };
    tags: string[];
    keywords: string[];
    descriptions: string[];
  }>;
  text_only_tags?: string[];
  contentPart?: { index: number; total: number };
}

export function compactSegmentTextSnapshot(snapshot: ParamToTextSnapshot, segment: SegmentTextContext): CompactSegmentTextSnapshot {
  return {
    schema: "am_stage_segment_llm_evidence_v1",
    segment: { id: segment.id, startSeconds: segment.startSeconds, endSeconds: segment.endSeconds },
    parameters: snapshot.parameters.map((entry) => ({
      technical_name: entry.technical_name,
      unit: entry.unit,
      recorded_values: entry.evidence.map((item) => ({
        value: item.value,
        modality: item.modality,
        time_seconds: item.time_seconds,
        support_seconds: item.support_seconds,
        similarity: item.similarity,
      })),
      recorded_summary: { min: entry.value_min, max: entry.value_max, mean: entry.value_mean, last: entry.value_last },
      tags: [...entry.tags],
      keywords: [...entry.keywords],
      descriptions: [...entry.description_fragments],
    })),
    ...(snapshot.tags_only.length ? { text_only_tags: [...snapshot.tags_only] } : {}),
  };
}

function splitTextWithoutLoss(text: string, maximumJsonStringChars: number): string[] {
  if (JSON.stringify(text).length <= maximumJsonStringChars) return [text];
  const characters = Array.from(text);
  const chunks: string[] = [];
  let start = 0;
  while (start < characters.length) {
    let encodedLength = 2; // JSON string quotes.
    let end = start;
    let lastSpace = -1;
    while (end < characters.length) {
      const character = characters[end];
      const encodedCharacterLength = JSON.stringify(character).length - 2;
      if (encodedLength + encodedCharacterLength > maximumJsonStringChars) break;
      encodedLength += encodedCharacterLength;
      if (character === " ") lastSpace = end;
      end += 1;
    }
    if (end === start) throw new Error("A text value cannot fit in the available JSON request budget.");
    let chunkEnd = end;
    const fittingLength = end - start;
    if (end < characters.length && lastSpace - start >= Math.floor(fittingLength * 0.6)) chunkEnd = lastSpace + 1;
    chunks.push(characters.slice(start, chunkEnd).join(""));
    start = chunkEnd;
  }
  return chunks;
}

function splitOversizedParameter(snapshot: CompactSegmentTextSnapshot, parameter: CompactSegmentTextSnapshot["parameters"][number], maximumChars: number) {
  const base = { ...parameter, tags: [] as string[], keywords: [] as string[], descriptions: [] as string[] };
  const envelope = JSON.stringify({ ...snapshot, parameters: [base], contentPart: undefined }).length - JSON.stringify(base).length;
  const fixedLength = JSON.stringify(base).length;
  const textChunkBudget = maximumChars - envelope - fixedLength - 128;
  if (textChunkBudget < 1) throw new Error(`Parameter ${parameter.technical_name} identity and recorded values exceed the text-model request budget.`);
  const textParts = [
    ...parameter.tags.flatMap((text) => splitTextWithoutLoss(text, textChunkBudget).map((part) => ({ kind: "tags" as const, text: part }))),
    ...parameter.keywords.flatMap((text) => splitTextWithoutLoss(text, textChunkBudget).map((part) => ({ kind: "keywords" as const, text: part }))),
    ...parameter.descriptions.flatMap((text) => splitTextWithoutLoss(text, textChunkBudget).map((part) => ({ kind: "descriptions" as const, text: part }))),
  ];
  const parts = textParts.map((item, index) => ({
    ...base,
    recorded_values: index === 0 ? parameter.recorded_values : [],
    recorded_summary: index === 0 ? parameter.recorded_summary : { min: null, max: null, mean: null, last: null },
    [item.kind]: [item.text],
  }));
  if (!parts.length) parts.push(parameter);
  const oversized = parts.map((part) => envelope + JSON.stringify(part).length).filter((length) => length > maximumChars);
  if (oversized.length) throw new Error(`Parameter ${parameter.technical_name} has an indivisible value larger than the text-model request budget (${oversized.join(", ")} > ${maximumChars}).`);
  return parts;
}

/** Split only when necessary. Parameter identities and typed evidence values remain intact. */
export function splitSegmentTextSnapshot(snapshot: CompactSegmentTextSnapshot, maximumChars = 9_000): CompactSegmentTextSnapshot[] {
  if (!Number.isFinite(maximumChars) || maximumChars < 1_000) throw new Error("Segment text request budget must be at least 1,000 characters.");
  // Keep enough room for the contentPart envelope added after packing.
  const payloadBudget = maximumChars - 64;
  const base = { ...snapshot, parameters: [], text_only_tags: undefined, contentPart: undefined };
  const rows = snapshot.parameters.flatMap((parameter) => {
    const row = { ...base, parameters: [parameter] };
    return JSON.stringify(row).length <= payloadBudget ? [parameter] : splitOversizedParameter(base, parameter, payloadBudget);
  });
  const parts: CompactSegmentTextSnapshot[] = [];
  let current: CompactSegmentTextSnapshot["parameters"] = [];
  for (const row of rows) {
    const candidate = { ...base, parameters: [...current, row], contentPart: undefined };
    if (current.length && JSON.stringify(candidate).length > payloadBudget) {
      parts.push({ ...base, parameters: current });
      current = [row];
    } else current.push(row);
    if (JSON.stringify({ ...base, parameters: current, contentPart: undefined }).length > payloadBudget) {
      throw new Error(`Segment ${snapshot.segment.id} evidence exceeds the per-request budget without a safe split.`);
    }
  }
  if (current.length || !parts.length) parts.push({ ...base, parameters: current });
  const tags = snapshot.text_only_tags ?? [];
  const tagPayloadLimit = payloadBudget - JSON.stringify({ ...base, parameters: [], text_only_tags: undefined }).length - 128;
  if (tagPayloadLimit < 1) throw new Error(`Segment ${snapshot.segment.id} metadata exceeds the per-request budget.`);
  const tagChunks = tags.flatMap((tag) => splitTextWithoutLoss(tag, tagPayloadLimit));
  for (const tag of tagChunks) {
    const target = parts.find((part) => JSON.stringify({ ...part, text_only_tags: [...(part.text_only_tags ?? []), tag], contentPart: undefined }).length <= payloadBudget);
    if (target) target.text_only_tags = [...(target.text_only_tags ?? []), tag];
    else parts.push({ ...base, parameters: [], text_only_tags: [tag] });
  }
  const completed = parts.map((part, index) => ({ ...part, contentPart: { index: index + 1, total: parts.length } }));
  if (completed.some((part) => JSON.stringify(part).length > maximumChars)) throw new Error(`Segment ${snapshot.segment.id} contains indivisible metadata larger than the request budget.`);
  return completed;
}
