import type { ArtifactOverview, OverviewMeta } from "@/lib/run-inspector/types";
import { joinIndex, joinKey, resolvePath } from "@/lib/run-inspector/path";

import { asRecord, childCount, measure, nodeType, preview } from "./measure";

export function buildOverview(meta: OverviewMeta, doc: unknown): ArtifactOverview {
  const root = asRecord(doc) ?? {};
  const settings = flattenSettings(root.effectiveSettings);
  const warnings = Array.isArray(root.warnings) ? root.warnings.map((item) => preview(item, 400)) : [];

  const descriptionValue = root.description;
  const description = descriptionValue === undefined || descriptionValue === null
    ? null
    : {
        path: "description",
        preview: preview(descriptionValue, 900),
        isObject: nodeType(descriptionValue) === "object",
      };

  const sections = meta.topLevelKeys.map((key) => {
    const value = root[key];
    return {
      key,
      path: joinKey("", key),
      type: nodeType(value),
      size: meta.sectionBytes[key] ?? measure(value),
      childCount: childCount(value),
    };
  });

  let segments: ArtifactOverview["segments"] = null;
  if (meta.segmentPath && meta.segmentCount !== null) {
    const resolved = resolvePath(doc, meta.segmentPath);
    if (resolved.ok && Array.isArray(resolved.value)) {
      const array = resolved.value;
      const sampleCount = Math.min(array.length, 8);
      const sample = Array.from({ length: sampleCount }, (_, index) => {
        const item = array[index];
        const record = asRecord(item);
        const label =
          (record && (asString(record.id) ?? asString(record.segmentId) ?? asString(record.name))) ??
          `#${index + 1}`;
        return {
          index,
          path: joinIndex(meta.segmentPath as string, index),
          label,
          size: measure(item),
        };
      });
      segments = {
        path: meta.segmentPath,
        count: array.length,
        itemType: array.length > 0 ? nodeType(array[0]) : "null",
        sample,
      };
    }
  }

  const text = findText(root);

  return {
    meta,
    settings,
    refs: {
      inputRefs: toStringArray(root.inputRefs),
      sourceAssetRefs: toStringArray(root.sourceAssetRefs),
      segmentRefs: Array.isArray(root.segmentRefs) ? root.segmentRefs.length : 0,
      hasAudioRange: Boolean(root.audioRange),
    },
    description,
    warnings: { total: warnings.length, items: warnings.slice(0, 60) },
    sections,
    segments,
    text,
  };
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function toStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => (typeof item === "string" ? item : JSON.stringify(item))).slice(0, 50);
}

function flattenSettings(value: unknown): Array<{ key: string; value: string }> {
  const record = asRecord(value);
  if (!record) return [];
  const out: Array<{ key: string; value: string }> = [];
  for (const [key, raw] of Object.entries(record)) {
    if (raw === null || raw === undefined) {
      out.push({ key, value: "—" });
    } else if (typeof raw === "string") {
      out.push({ key, value: raw });
    } else if (typeof raw === "number" || typeof raw === "boolean") {
      out.push({ key, value: String(raw) });
    } else {
      out.push({ key, value: preview(raw, 160) });
    }
  }
  return out;
}

function findText(root: Record<string, unknown>): ArtifactOverview["text"] {
  const candidates: Array<[string, unknown]> = [
    ["data.text", asRecord(root.data)?.text],
    ["text", root.text],
    ["data.brief", asRecord(root.data)?.brief],
  ];
  for (const [path, value] of candidates) {
    if (typeof value === "string" && value.trim().length > 0) {
      return { path, chars: value.length, preview: preview(value, 1200) };
    }
  }
  return null;
}
