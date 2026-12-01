import fs from "node:fs";

import { joinIndex, joinKey, resolvePath } from "@/lib/run-inspector/path";
import type { ArtifactMeta, NodeChild, NodePage, SearchHit } from "@/lib/run-inspector/types";

import { childCount, measure, nodeType, preview } from "./measure";

interface CachedDoc {
  doc: unknown;
  bytes: number;
}

const docCache = new Map<string, CachedDoc>();
let cacheBytes = 0;
const MAX_CACHE_BYTES = 128 * 1024 * 1024;

function cacheKey(meta: ArtifactMeta): string {
  return `${meta.runId}/${meta.id}`;
}

/** Parsed document for an artifact, kept in a bounded LRU cache. */
export function getDoc(meta: ArtifactMeta): unknown {
  const key = cacheKey(meta);
  const hit = docCache.get(key);
  if (hit) {
    // Refresh LRU position.
    docCache.delete(key);
    docCache.set(key, hit);
    return hit.doc;
  }
  const text = fs.readFileSync(meta.filePath, "utf8");
  const doc: unknown = JSON.parse(text);
  const bytes = text.length * 2;
  docCache.set(key, { doc, bytes });
  cacheBytes += bytes;
  while (cacheBytes > MAX_CACHE_BYTES && docCache.size > 1) {
    const oldestKey = docCache.keys().next().value as string | undefined;
    if (!oldestKey) break;
    const evicted = docCache.get(oldestKey);
    docCache.delete(oldestKey);
    if (evicted) cacheBytes -= evicted.bytes;
  }
  return doc;
}

export function readRaw(meta: ArtifactMeta, maxBytes: number): { text: string; truncated: boolean } {
  const stat = fs.statSync(meta.filePath);
  const limit = Math.min(stat.size, Math.max(1024, maxBytes));
  const fd = fs.openSync(meta.filePath, "r");
  try {
    const buffer = Buffer.alloc(limit);
    const read = fs.readSync(fd, buffer, 0, limit, 0);
    return { text: buffer.subarray(0, read).toString("utf8"), truncated: stat.size > read };
  } finally {
    fs.closeSync(fd);
  }
}

export function nodeAt(doc: unknown, pathStr: string): { ok: true; value: unknown } | { ok: false; error: string } {
  return resolvePath(doc, pathStr);
}

export function nodePage(
  doc: unknown,
  pathStr: string,
  offset: number,
  limit: number,
): NodePage | { error: string } {
  const resolved = resolvePath(doc, pathStr);
  if (!resolved.ok) return { error: resolved.error };
  const value = resolved.value;
  const type = nodeType(value);
  const total = childCount(value);

  const items: NodeChild[] = [];
  if (Array.isArray(value)) {
    const end = Math.min(value.length, offset + limit);
    for (let index = offset; index < end; index += 1) {
      const child = value[index];
      items.push({
        key: String(index),
        path: joinIndex(pathStr, index),
        type: nodeType(child),
        size: measure(child),
        preview: preview(child),
        childCount: childCount(child),
      });
    }
  } else if (type === "object") {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record);
    const end = Math.min(keys.length, offset + limit);
    for (let index = offset; index < end; index += 1) {
      const key = keys[index];
      const child = record[key];
      items.push({
        key,
        path: joinKey(pathStr, key),
        type: nodeType(child),
        size: measure(child),
        preview: preview(child),
        childCount: childCount(child),
      });
    }
  }

  return {
    path: pathStr,
    type,
    size: measure(value),
    preview: preview(value, 240),
    childCount: total,
    offset,
    limit,
    items,
    hasMore: total !== null ? offset + items.length < total : false,
  };
}

export interface SearchOptions {
  limit: number;
  scope?: string;
  nodeBudget?: number;
  maxDepth?: number;
}

export function searchArtifact(doc: unknown, query: string, options: SearchOptions): SearchHit[] {
  const needle = query.trim().toLowerCase();
  if (needle.length === 0) return [];
  const scope = options.scope ?? "";
  const start = resolvePath(doc, scope);
  if (!start.ok) return [];

  const hits: SearchHit[] = [];
  const nodeBudget = options.nodeBudget ?? 250_000;
  const maxDepth = options.maxDepth ?? 14;
  let visited = 0;

  const walk = (value: unknown, pathStr: string, depth: number): void => {
    if (hits.length >= options.limit || visited >= nodeBudget || depth > maxDepth) return;
    visited += 1;
    const type = nodeType(value);
    if (type === "string") {
      const text = value as string;
      if (text.toLowerCase().includes(needle)) {
        hits.push({ path: pathStr, match: "value", preview: preview(text, 180), type });
      }
      return;
    }
    if (type === "number" || type === "boolean" || type === "null") {
      if (String(value).toLowerCase().includes(needle)) {
        hits.push({ path: pathStr, match: "value", preview: String(value), type });
      }
      return;
    }
    if (Array.isArray(value)) {
      for (let index = 0; index < value.length; index += 1) {
        walk(value[index], joinIndex(pathStr, index), depth + 1);
        if (hits.length >= options.limit || visited >= nodeBudget) return;
      }
      return;
    }
    const record = value as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      if (hits.length >= options.limit || visited >= nodeBudget) return;
      const childPath = joinKey(pathStr, key);
      if (key.toLowerCase().includes(needle)) {
        hits.push({
          path: childPath,
          match: "key",
          preview: preview(record[key], 160),
          type: nodeType(record[key]),
        });
      }
      walk(record[key], childPath, depth + 1);
    }
  };

  walk(start.value, scope, 0);
  return hits;
}

/** Resolve a list of selected paths into a single exportable structure. */
export function collectSelection(
  doc: unknown,
  paths: string[],
): { value: unknown; missing: Array<{ path: string; error: string }> } {
  const cleaned = paths.map((item) => item.trim()).filter(Boolean);
  if (cleaned.length === 1) {
    const single = resolvePath(doc, cleaned[0]);
    if (single.ok) return { value: single.value, missing: [] };
    return { value: null, missing: [{ path: cleaned[0], error: single.error }] };
  }
  const out: Record<string, unknown> = {};
  const missing: Array<{ path: string; error: string }> = [];
  for (const item of cleaned) {
    const resolved = resolvePath(doc, item);
    if (resolved.ok) out[item] = resolved.value;
    else missing.push({ path: item, error: resolved.error });
  }
  return { value: out, missing };
}

export function normalizePaths(input: string | null): string[] {
  if (!input) return [];
  return input
    .split(/[\n,]+/)
    .map((item) => item.trim())
    .filter(Boolean)
    .slice(0, 200);
}
