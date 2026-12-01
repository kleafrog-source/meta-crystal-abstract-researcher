/**
 * Minimal JSONPath subset used by both the UI (to build paths) and the server
 * (to resolve them). Supported forms:
 *
 *   ""                     -> the document root
 *   data                   -> object key
 *   data.segments[0].text  -> nested key + array index
 *   ["weird.key"]          -> quoted key containing dots/brackets
 *   items[12]["a b"]       -> mixed
 */

export type PathSeg =
  | { t: "key"; v: string }
  | { t: "idx"; v: number };

const IDENT = /^[A-Za-z_$][A-Za-z0-9_$-]*$/;

export function parsePath(input: string): PathSeg[] {
  const raw = (input ?? "").trim();
  if (!raw || raw === "$") return [];
  const out: PathSeg[] = [];
  let i = 0;
  // Leading "$." is accepted for convenience.
  if (raw.startsWith("$.")) i = 2;
  else if (raw.startsWith("$")) i = 1;

  while (i < raw.length) {
    const ch = raw[i];
    if (ch === ".") {
      i += 1;
      continue;
    }
    if (ch === "[") {
      const close = findClosing(raw, i);
      if (close < 0) throw new Error(`Незакрытая скобка в пути: ${input}`);
      const inner = raw.slice(i + 1, close).trim();
      if (inner.startsWith('"') || inner.startsWith("'")) {
        out.push({ t: "key", v: unquote(inner) });
      } else {
        const idx = Number(inner);
        if (!Number.isInteger(idx) || idx < 0) {
          throw new Error(`Некорректный индекс «${inner}» в пути: ${input}`);
        }
        out.push({ t: "idx", v: idx });
      }
      i = close + 1;
      continue;
    }
    let end = i;
    while (end < raw.length && raw[end] !== "." && raw[end] !== "[") end += 1;
    const key = raw.slice(i, end);
    if (key.length > 0) out.push({ t: "key", v: key });
    i = end;
  }
  return out;
}

function findClosing(raw: string, open: number): number {
  let depth = 0;
  let quote: string | null = null;
  for (let i = open; i < raw.length; i += 1) {
    const ch = raw[i];
    if (quote) {
      if (ch === "\\") i += 1;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === "[") depth += 1;
    else if (ch === "]") {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function unquote(inner: string): string {
  const body = inner.slice(1, inner.lastIndexOf(inner[0]) === -1 ? inner.length : inner.lastIndexOf(inner[0]));
  return body.replace(/\\(["'\\])/g, "$1");
}

export function formatPath(segs: PathSeg[]): string {
  let out = "";
  for (const seg of segs) {
    if (seg.t === "idx") {
      out += `[${seg.v}]`;
    } else if (IDENT.test(seg.v)) {
      out += out.length === 0 ? seg.v : `.${seg.v}`;
    } else {
      out += `[${JSON.stringify(seg.v)}]`;
    }
  }
  return out;
}

export function joinKey(base: string, key: string): string {
  const seg: PathSeg = { t: "key", v: key };
  return base.length === 0 ? formatPath([seg]) : `${base}${IDENT.test(key) ? `.${key}` : `[${JSON.stringify(key)}]`}`;
}

export function joinIndex(base: string, index: number): string {
  return `${base}[${index}]`;
}

export type ResolveResult =
  | { ok: true; value: unknown }
  | { ok: false; error: string };

export function resolvePath(doc: unknown, input: string): ResolveResult {
  let segs: PathSeg[];
  try {
    segs = parsePath(input);
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
  let current: unknown = doc;
  const walked: string[] = [];
  for (const seg of segs) {
    if (seg.t === "idx") {
      if (!Array.isArray(current)) {
        return { ok: false, error: `Путь «${walked.join(".") || "$"}» не является массивом` };
      }
      if (seg.v >= current.length) {
        return { ok: false, error: `Индекс ${seg.v} вне диапазона (длина ${current.length})` };
      }
      current = current[seg.v];
      walked.push(`[${seg.v}]`);
      continue;
    }
    if (current === null || typeof current !== "object" || Array.isArray(current)) {
      return { ok: false, error: `Путь «${walked.join(".") || "$"}» не является объектом` };
    }
    const obj = current as Record<string, unknown>;
    if (!Object.prototype.hasOwnProperty.call(obj, seg.v)) {
      return { ok: false, error: `Ключ «${seg.v}» не найден в «${walked.join(".") || "$"}»` };
    }
    current = obj[seg.v];
    walked.push(seg.v);
  }
  return { ok: true, value: current };
}

export function parentPath(input: string): string {
  const segs = parsePath(input);
  if (segs.length === 0) return "";
  return formatPath(segs.slice(0, -1));
}

export function lastSegmentLabel(input: string): string {
  const segs = parsePath(input);
  if (segs.length === 0) return "$";
  const seg = segs[segs.length - 1];
  return seg.t === "key" ? seg.v : `[${seg.v}]`;
}
