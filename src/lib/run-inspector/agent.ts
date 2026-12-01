import type { ArtifactMeta, Catalog, RunMeta } from "@/lib/run-inspector/types";

export interface ProjectionBudget {
  maxChars: number;
  maxString: number;
  maxItems: number;
  depth: number;
}

export function defaultBudget(overrides: Partial<ProjectionBudget> = {}): ProjectionBudget {
  return {
    maxChars: 12_000,
    maxString: 800,
    maxItems: 40,
    depth: 3,
    ...overrides,
  };
}

export interface FittedProjection {
  value: unknown;
  /** Serialized length of the returned value, in characters. */
  used: number;
  truncated: boolean;
  omitted: string[];
}

/**
 * Project a value into a hard character budget.
 *
 * The projection is written as JSON text with incremental accounting, so the
 * result is guaranteed to fit `maxChars` (closing brackets are reserved).
 * Rules an agent can rely on:
 *  - containers deeper than `depth` collapse to `"[…N]"` / `"{…N}"` and are
 *    reported in `omitted`;
 *  - arrays keep at most `maxItems` entries, objects at most `maxItems * 2` keys,
 *    followed by a `"…"` marker that names the remainder;
 *  - strings longer than `maxString` are cut with `"…"`;
 *  - any cut sets `truncated: true`.
 */
export function projectWithinBudget(value: unknown, budget: ProjectionBudget): FittedProjection {
  const cap = Math.max(80, budget.maxChars);
  // Reserve room so the container closing token always fits.
  const limit = cap - 16;
  const out: string[] = [];
  let length = 0;
  let truncated = false;
  const omitted: string[] = [];

  const push = (text: string): void => {
    out.push(text);
    length += text.length;
  };
  const rewind = (count: number, toLength: number): void => {
    out.length = count;
    length = toLength;
  };

  const write = (node: unknown, depth: number): boolean => {
    if (length >= limit) return false;

    if (node === null) {
      if (length + 4 > limit) return false;
      push("null");
      return true;
    }

    const kind = typeof node;
    if (kind === "string") {
      let text = node as string;
      if (text.length > budget.maxString) {
        text = `${text.slice(0, budget.maxString)}…`;
        truncated = true;
      }
      const frag = JSON.stringify(text);
      if (length + frag.length > limit) return false;
      push(frag);
      return true;
    }
    if (kind === "number" || kind === "boolean") {
      const frag = String(node);
      if (length + frag.length > limit) return false;
      push(frag);
      return true;
    }

    const isArray = Array.isArray(node);
    const entries: Array<[string, unknown]> | unknown[] = isArray
      ? (node as unknown[])
      : Object.entries(node as Record<string, unknown>);
    const total = entries.length;

    if (depth >= budget.depth) {
      const marker = isArray ? `"[…${total}]"` : `"{…${total}}"`;
      if (length + marker.length > limit) return false;
      omitted.push(isArray ? `array(${total})` : `object(${total})`);
      push(marker);
      truncated = true;
      return true;
    }

    if (length + 1 > limit) return false;
    push(isArray ? "[" : "{");

    const maxEntries = Math.min(total, budget.maxItems * (isArray ? 1 : 2));
    let written = 0;

    for (let index = 0; index < maxEntries; index += 1) {
      const snapshotCount = out.length;
      const snapshotLength = length;
      if (written > 0) push(",");

      let child: unknown;
      if (isArray) {
        child = (entries as unknown[])[index];
      } else {
        const [key, childValue] = (entries as Array<[string, unknown]>)[index];
        const keyFragment = `${JSON.stringify(key)}:`;
        if (length + keyFragment.length > limit) {
          rewind(snapshotCount, snapshotLength);
          break;
        }
        push(keyFragment);
        child = childValue;
      }

      if (!write(child, depth + 1)) {
        rewind(snapshotCount, snapshotLength);
        break;
      }
      written += 1;
    }

    if (written < total) {
      const rest = total - written;
      const marker = isArray
        ? `${written > 0 ? "," : ""}"…+${rest}"`
        : `${written > 0 ? "," : ""}"…":"+${rest}"`;
      if (length + marker.length + 1 <= limit) push(marker);
      truncated = true;
    }

    const closing = isArray ? "]" : "}";
    if (length + closing.length > cap) {
      // Should be unreachable thanks to the reserve, but never emit oversize JSON.
      return false;
    }
    push(closing);
    return true;
  };

  let ok = false;
  try {
    ok = write(value, 0);
  } catch {
    ok = false;
  }

  const fallbackKind = Array.isArray(value) ? `array(${value.length})` : typeof value;
  if (!ok) {
    return {
      value: `[budget ${cap}: ${fallbackKind} не помещается]`,
      used: 0,
      truncated: true,
      omitted,
    };
  }

  const text = out.join("");
  try {
    return { value: JSON.parse(text), used: text.length, truncated, omitted };
  } catch {
    return {
      value: `[budget ${cap}: ${fallbackKind} не сериализуется]`,
      used: 0,
      truncated: true,
      omitted,
    };
  }
}

export interface AgentArtifactRecord {
  id: string;
  run: string;
  kind: string | null;
  action: string | null;
  validity: string | null;
  bytes: number;
  segments: number | null;
  warnings: number;
  keys: string[];
  brief: string | null;
  /** Paths an agent can request directly, largest first. */
  sections: Array<{ path: string; bytes: number }>;
}

export function agentArtifactRecord(meta: ArtifactMeta): AgentArtifactRecord {
  return {
    id: meta.id,
    run: meta.runId,
    kind: meta.kind,
    action: meta.actionId,
    validity: meta.validity,
    bytes: meta.sizeBytes,
    segments: meta.segmentCount,
    warnings: meta.warningsCount,
    keys: meta.topLevelKeys,
    brief: meta.descriptionBrief,
    sections: Object.entries(meta.sectionBytes)
      .map(([key, bytes]) => ({ path: key, bytes }))
      .sort((a, b) => b.bytes - a.bytes),
  };
}

export function agentRunRecord(run: RunMeta): Record<string, unknown> {
  return {
    id: run.id,
    artifacts: run.artifactCount,
    bytes: run.totalBytes,
    kinds: run.kinds,
    updatedAt: new Date(run.lastMtimeMs).toISOString(),
  };
}

export function buildAgentManifest(catalog: Catalog): Record<string, unknown> {
  const kinds = new Map<string, number>();
  for (const artifact of catalog.artifacts) {
    const key = artifact.kind ?? "unknown";
    kinds.set(key, (kinds.get(key) ?? 0) + 1);
  }
  return {
    name: "run-inspector agent api",
    version: 1,
    root: catalog.root,
    totals: catalog.totals,
    kinds: Object.fromEntries([...kinds.entries()].sort((a, b) => b[1] - a[1])),
    principles: [
      "Ни один ответ не возвращает артефакт целиком: только метаданные и явно запрошенные пути.",
      "Каждый ответ содержит budget: сколько символов реально отдано и был ли ответ усечён.",
      "Сначала /api/run-inspector/agent/artifacts (метаданные + карта секций), затем /api/run-inspector/agent/artifact с paths.",
      "Пути — JSONPath-подмножество: data.segments[0].text, [\"ключ с точкой\"].",
    ],
    endpoints: [
      {
        method: "GET",
        path: "/api/run-inspector/agent/manifest",
        purpose: "Возможности, итоги и список типов артефактов.",
        params: {},
      },
      {
        method: "GET",
        path: "/api/run-inspector/agent/runs",
        purpose: "Список запусков без артефактов.",
        params: { limit: "число, по умолчанию 50" },
      },
      {
        method: "GET",
        path: "/api/run-inspector/agent/artifacts",
        purpose: "Компактный список артефактов с картой секций; тела данных не отдаются.",
        params: {
          run: "id запуска",
          kind: "тип артефакта",
          validity: "valid | partial",
          q: "подстрока по kind/action/brief",
          limit: "по умолчанию 50, максимум 200",
        },
      },
      {
        method: "GET",
        path: "/api/run-inspector/agent/artifact",
        purpose: "Метаданные плюс проекция только запрошенных путей.",
        params: {
          id: "id артефакта (обязательно)",
          paths: "через запятую, до 40 путей",
          depth: "глубина проекции, по умолчанию 3",
          maxChars: "бюджет ответа, по умолчанию 12000",
        },
      },
      {
        method: "GET",
        path: "/api/run-inspector/agent/search",
        purpose: "Поиск по ключам и строковым значениям без выгрузки данных.",
        params: {
          id: "id артефакта (обязательно)",
          q: "подстрока (обязательно)",
          scope: "путь-ограничитель",
          limit: "по умолчанию 20",
        },
      },
    ],
  };
}
