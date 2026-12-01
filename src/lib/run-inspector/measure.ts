import type { NodeType } from "@/lib/run-inspector/types";

const sizeCache = new WeakMap<object, number>();

export function nodeType(value: unknown): NodeType {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  switch (typeof value) {
    case "object":
      return "object";
    case "string":
      return "string";
    case "number":
      return "number";
    case "boolean":
      return "boolean";
    default:
      return "null";
  }
}

/** Serialized byte weight of a value, memoized per container identity. */
export function measure(value: unknown): number {
  if (value === null) return 4;
  if (typeof value === "string") return value.length + 2;
  if (typeof value === "number" || typeof value === "boolean") return String(value).length;
  if (typeof value !== "object") return 4;
  const cached = sizeCache.get(value as object);
  if (cached !== undefined) return cached;
  let size = 0;
  try {
    size = JSON.stringify(value)?.length ?? 0;
  } catch {
    size = 0;
  }
  sizeCache.set(value as object, size);
  return size;
}

export function childCount(value: unknown): number | null {
  if (Array.isArray(value)) return value.length;
  if (value !== null && typeof value === "object") return Object.keys(value as object).length;
  return null;
}

export function preview(value: unknown, max = 140): string {
  if (value === null) return "null";
  if (value === undefined) return "undefined";
  if (typeof value === "string") {
    const flat = value.replace(/\s+/g, " ").trim();
    return flat.length <= max ? flat : `${flat.slice(0, max)}…`;
  }
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  const text = JSON.stringify(value) ?? "";
  return text.length <= max ? text : `${text.slice(0, max)}…`;
}

export function isContainer(value: unknown): boolean {
  return value !== null && typeof value === "object";
}

export function asRecord(value: unknown): Record<string, unknown> | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}
