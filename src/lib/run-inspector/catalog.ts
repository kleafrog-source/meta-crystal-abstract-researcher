import fs from "node:fs";
import path from "node:path";

import { db } from "@/lib/db";
import { automationRoot } from "@/lib/am-stage-automation/storage";
import type { ArtifactMeta, Catalog, OverviewMeta, PublicArtifact } from "@/lib/run-inspector/types";
import { asRecord, measure, preview } from "./measure";

const TTL_MS = 15_000;
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u;
let cached: Catalog | null = null;
let inFlight: Promise<Catalog> | null = null;

function payloadPath(storageRef: string): string {
  if (!storageRef || path.isAbsolute(storageRef) || storageRef.includes("..")) throw new Error("Invalid artifact storage reference.");
  const root = path.resolve(automationRoot());
  const target = path.resolve(root, storageRef);
  if (!target.startsWith(`${root}${path.sep}`)) throw new Error("Artifact storage reference escapes the automation root.");
  return target;
}

function parseJson(value: string | null | undefined): unknown {
  if (!value) return null;
  try { return JSON.parse(value) as unknown; } catch { return null; }
}

function makeMeta(row: {
  id: string; runId: string; schemaVersion: number; kind: string; actionId: string; bankId: string | null;
  modality: string | null; validity: string; warningsJson: string; payloadRef: string; createdAt: Date;
}): ArtifactMeta {
  const filePath = payloadPath(row.payloadRef);
  let sizeBytes = 0;
  try { sizeBytes = fs.statSync(filePath).size; } catch { /* missing files remain visible in the catalog */ }
  const warnings = parseJson(row.warningsJson);
  return {
    id: row.id,
    runId: row.runId,
    fileName: `${row.id}.json`,
    filePath,
    sizeBytes,
    mtimeMs: row.createdAt.getTime(),
    schemaVersion: row.schemaVersion,
    kind: row.kind,
    actionId: row.actionId,
    bankId: row.bankId,
    modality: row.modality,
    validity: row.validity,
    warningsCount: Array.isArray(warnings) ? warnings.length : 0,
    topLevelKeys: [],
    sectionBytes: {},
    segmentCount: null,
    segmentPath: null,
    dataShape: sizeBytes ? "JSON artifact" : "payload missing",
    descriptionBrief: null,
    parseError: sizeBytes ? null : "Файл артефакта отсутствует в хранилище",
  };
}

export function invalidateCatalog() { cached = null; }

export async function getCatalog(options: { refresh?: boolean } = {}): Promise<Catalog> {
  if (options.refresh) cached = null;
  if (cached && Date.now() - cached.builtAt < TTL_MS) return cached;
  if (inFlight) return inFlight;
  const startedAt = Date.now();
  inFlight = (async () => {
    const [runsFromDb, artifactsFromDb] = await Promise.all([
      db.automationRun.findMany({
        orderBy: { updatedAt: "desc" },
        select: { id: true, updatedAt: true, _count: { select: { artifacts: true } } },
      }),
      db.automationArtifact.findMany({
        orderBy: { createdAt: "desc" },
        select: {
          id: true, runId: true, schemaVersion: true, kind: true, actionId: true, bankId: true,
          modality: true, validity: true, warningsJson: true, payloadRef: true, createdAt: true,
        },
      }),
    ]);
    const artifacts = artifactsFromDb.filter((row) => SAFE_ID.test(row.id) && SAFE_ID.test(row.runId)).map(makeMeta);
    const byRun = new Map<string, ArtifactMeta[]>();
    for (const artifact of artifacts) {
      const current = byRun.get(artifact.runId) ?? [];
      current.push(artifact);
      byRun.set(artifact.runId, current);
    }
    const runs = runsFromDb.map((run) => {
      const items = byRun.get(run.id) ?? [];
      const kinds: Record<string, number> = {};
      for (const item of items) kinds[item.kind ?? "unknown"] = (kinds[item.kind ?? "unknown"] ?? 0) + 1;
      return {
        id: run.id,
        artifactCount: run._count.artifacts,
        totalBytes: items.reduce((sum, item) => sum + item.sizeBytes, 0),
        kinds,
        lastMtimeMs: run.updatedAt.getTime(),
        hasOtherFiles: false,
      };
    });
    const catalog: Catalog = {
      root: "AM-Stage server storage",
      builtAt: Date.now(),
      buildMs: Date.now() - startedAt,
      runs,
      artifacts,
      totals: {
        runs: runsFromDb.length,
        artifacts: artifactsFromDb.length,
        bytes: artifacts.reduce((sum, item) => sum + item.sizeBytes, 0),
        partial: artifacts.filter((item) => item.validity === "partial").length,
        parseErrors: artifacts.filter((item) => item.parseError !== null).length,
      },
    };
    cached = catalog;
    return catalog;
  })().finally(() => { inFlight = null; });
  return inFlight;
}

export async function findArtifact(id: string): Promise<ArtifactMeta | null> {
  if (!SAFE_ID.test(id)) return null;
  const catalog = await getCatalog();
  return catalog.artifacts.find((artifact) => artifact.id === id) ?? null;
}

export function overviewMeta(meta: ArtifactMeta): OverviewMeta {
  const { filePath: _filePath, ...rest } = meta;
  return rest;
}

export function publicArtifact(meta: ArtifactMeta): PublicArtifact {
  const { id, runId, fileName, sizeBytes, mtimeMs, schemaVersion, kind, actionId, bankId, modality, validity, warningsCount, segmentCount, dataShape, descriptionBrief, parseError } = meta;
  return { id, runId, fileName, sizeBytes, mtimeMs, schemaVersion, kind, actionId, bankId, modality, validity, warningsCount, segmentCount, dataShape, descriptionBrief, parseError };
}

export function enrichMeta(meta: ArtifactMeta, document: unknown): ArtifactMeta {
  const root = asRecord(document);
  if (!root) return { ...meta, parseError: "Корень артефакта не является объектом" };
  const keys = Object.keys(root);
  const sectionBytes = Object.fromEntries(keys.map((key) => [key, measure(root[key])]));
  const data = asRecord(root.data);
  const segmentCandidates: Array<[string, unknown]> = [["data.segments", data?.segments], ["data.windows", data?.windows], ["segments", root.segments]];
  const segments = segmentCandidates.find(([, value]) => Array.isArray(value));
  const description = root.description;
  const brief = description === undefined || description === null ? null : preview(description, 120);
  const dataKeys = asRecord(root.data) ? Object.keys(asRecord(root.data)!).slice(0, 4).join(", ") : typeof root.data;
  return {
    ...meta,
    topLevelKeys: keys,
    sectionBytes,
    segmentPath: segments?.[0] ?? null,
    segmentCount: Array.isArray(segments?.[1]) ? segments[1].length : null,
    dataShape: `объект{${dataKeys}}`,
    descriptionBrief: brief,
    parseError: null,
  };
}
