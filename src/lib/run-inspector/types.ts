/**
 * Shared, isomorphic types for the run inspector.
 * Nothing in this file may import `node:*` — it is used by client components too.
 */

export type Json =
  | null
  | boolean
  | number
  | string
  | Json[]
  | { [key: string]: Json };

export type NodeType =
  | "object"
  | "array"
  | "string"
  | "number"
  | "boolean"
  | "null";

/** Per-artifact metadata extracted once while the run index is built. */
export interface ArtifactMeta {
  /** Artifact id = file name without extension. Stable across the app. */
  id: string;
  runId: string;
  fileName: string;
  /** Absolute path on the host; never rendered raw in the UI, kept for the API. */
  filePath: string;
  sizeBytes: number;
  mtimeMs: number;
  schemaVersion: number | null;
  kind: string | null;
  actionId: string | null;
  bankId: string | null;
  modality: string | null;
  validity: string | null;
  warningsCount: number;
  topLevelKeys: string[];
  /** Byte weight of each top-level section — lets the UI show where the payload is. */
  sectionBytes: Record<string, number>;
  segmentCount: number | null;
  segmentPath: string | null;
  dataShape: string;
  descriptionBrief: string | null;
  parseError: string | null;
}

/** Slim artifact record shipped to the browser list (no host paths, no per-section map). */
export type PublicArtifact = Pick<
  ArtifactMeta,
  | "id"
  | "runId"
  | "fileName"
  | "sizeBytes"
  | "mtimeMs"
  | "schemaVersion"
  | "kind"
  | "actionId"
  | "bankId"
  | "modality"
  | "validity"
  | "warningsCount"
  | "segmentCount"
  | "dataShape"
  | "descriptionBrief"
  | "parseError"
>;

/** Artifact metadata as delivered by the detail endpoint (host path removed). */
export type OverviewMeta = Omit<ArtifactMeta, "filePath">;

export interface RunMeta {
  id: string;
  artifactCount: number;
  totalBytes: number;
  /** kind -> artifact count */
  kinds: Record<string, number>;
  lastMtimeMs: number;
  hasOtherFiles: boolean;
}

export interface Catalog {
  root: string;
  builtAt: number;
  buildMs: number;
  runs: RunMeta[];
  artifacts: ArtifactMeta[];
  totals: {
    runs: number;
    artifacts: number;
    bytes: number;
    partial: number;
    parseErrors: number;
  };
}

export interface NodeChild {
  key: string;
  path: string;
  type: NodeType;
  size: number;
  preview: string;
  childCount: number | null;
}

export interface NodePage {
  path: string;
  type: NodeType;
  size: number;
  /** Scalar value or the serialized head of a container (bounded). */
  preview: string;
  childCount: number | null;
  offset: number;
  limit: number;
  items: NodeChild[];
  hasMore: boolean;
}

export interface SearchHit {
  path: string;
  match: "key" | "value";
  preview: string;
  type: NodeType;
}

export interface ArtifactOverview {
  meta: OverviewMeta;
  settings: Array<{ key: string; value: string }>;
  refs: {
    inputRefs: string[];
    sourceAssetRefs: string[];
    segmentRefs: number;
    hasAudioRange: boolean;
  };
  description: { path: string; preview: string; isObject: boolean } | null;
  warnings: { total: number; items: string[] };
  sections: Array<{
    key: string;
    path: string;
    type: NodeType;
    size: number;
    childCount: number | null;
  }>;
  segments: {
    path: string;
    count: number;
    itemType: NodeType;
    sample: Array<{ index: number; path: string; label: string; size: number }>;
  } | null;
  text: { path: string; chars: number; preview: string } | null;
}
