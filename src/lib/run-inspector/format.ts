export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  const units = ["КБ", "МБ", "ГБ"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const digits = value >= 100 ? 0 : value >= 10 ? 1 : 2;
  return `${value.toFixed(digits)} ${units[unit]}`;
}

export function formatNumber(value: number): string {
  return new Intl.NumberFormat("ru-RU").format(value);
}

export function formatDateTime(ms: number): string {
  if (!Number.isFinite(ms)) return "—";
  return new Intl.DateTimeFormat("ru-RU", {
    dateStyle: "short",
    timeStyle: "short",
  }).format(new Date(ms));
}

export function shortId(id: string, head = 8): string {
  if (id.length <= head) return id;
  return id.slice(0, head);
}

export function clampText(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max)}…`;
}

/** Compact one-line preview for arbitrary values, safe for React keys/text. */
export function previewOf(value: unknown, max = 160): string {
  if (value === null) return "null";
  if (value === undefined) return "undefined";
  if (typeof value === "string") return clampText(value.replace(/\s+/g, " ").trim(), max);
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  try {
    const json = JSON.stringify(value);
    return clampText(json ?? "", max);
  } catch {
    return "[unserializable]";
  }
}
