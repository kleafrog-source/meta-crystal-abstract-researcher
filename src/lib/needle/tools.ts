import { z } from "zod";
import { createPreview } from "@/lib/am-stage-automation/executor";
import { getCatalog, enrichMeta, findArtifact } from "@/lib/run-inspector/catalog";
import { getDoc, searchArtifact } from "@/lib/run-inspector/doc";
import { resolvePath } from "@/lib/run-inspector/path";
import { defaultBudget, projectWithinBudget } from "@/lib/run-inspector/agent";

const scenarioId = z.string().trim().min(1).max(100).describe("Exact ID of an existing Automation scenario.");
const inputs = z.record(z.string(), z.unknown()).describe("Inputs required by the selected scenario.");
const overrides = z.record(z.string(), z.unknown()).optional().describe("Optional scenario parameter overrides.");

export const needleSchemas = {
  prepare_automation_scenario: z.object({ scenarioId, inputs, overrides }).strict(),
  start_automation_scenario: z.object({ scenarioId, inputs, overrides }).strict(),
  list_run_artifacts: z.object({
    q: z.string().max(300).optional().describe("Search artifact metadata across runs."),
    runId: z.string().min(1).max(100).optional().describe("Optional exact Run ID filter."),
    kind: z.string().max(120).optional(),
    validity: z.string().max(40).optional(),
    limit: z.number().int().min(1).max(100).optional(),
  }).strict(),
  read_artifact_paths: z.object({
    id: z.string().min(1).max(128).describe("Exact artifact ID returned by Run Inspector."),
    paths: z.array(z.string().min(1).max(500)).min(1).max(40).describe("JSON paths to read inside this artifact."),
    depth: z.number().int().min(1).max(8).optional(),
    maxChars: z.number().int().min(500).max(200_000).optional(),
  }).strict(),
  search_artifact: z.object({
    id: z.string().min(1).max(128).describe("Exact artifact ID to search inside."),
    q: z.string().trim().min(2).max(200).describe("Text to search for inside the specified artifact."),
    scope: z.string().max(500).optional(),
    limit: z.number().int().min(1).max(50).optional(),
  }).strict(),
};

export type NeedleToolName = keyof typeof needleSchemas;
type ToolCategory = "prepare" | "run" | "read";

export type NeedleToolDefinition = {
  id: string;
  profile: "app" | "read" | "actions";
  name: NeedleToolName;
  cactusName: NeedleToolName;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  category: ToolCategory;
};

const definitions: Array<Omit<NeedleToolDefinition, "inputSchema"> & { description: string }> = [
  { id: "app:prepare_automation_scenario", profile: "app", name: "prepare_automation_scenario", cactusName: "prepare_automation_scenario", title: "Prepare Automation scenario", description: "Validate readiness for the exact existing Automation scenario and return a preview. This is planning only: it never creates or starts a Run.", category: "prepare" },
  { id: "app:start_automation_scenario", profile: "app", name: "start_automation_scenario", cactusName: "start_automation_scenario", title: "Start Automation scenario", description: "Request a start for the exact existing Automation scenario. This tool call only creates a pending approval proposal; the application must obtain a separate explicit human confirmation before any Run is started.", category: "run" },
  { id: "read:list_run_artifacts", profile: "read", name: "list_run_artifacts", cactusName: "list_run_artifacts", title: "Run Inspector: find artifact metadata across runs", description: "Search and filter artifact metadata across Runs. The q parameter searches metadata; it does not search artifact contents. Use this first to discover an artifact ID when one is not known.", category: "read" },
  { id: "read:read_artifact_paths", profile: "read", name: "read_artifact_paths", cactusName: "read_artifact_paths", title: "Run Inspector: read selected artifact paths", description: "Read only the requested JSON paths from one artifact identified by its exact id. Obtain the id from Run Inspector metadata; this does not search across Runs.", category: "read" },
  { id: "read:search_artifact", profile: "read", name: "search_artifact", cactusName: "search_artifact", title: "Run Inspector: search inside one artifact", description: "Search text and keys inside one specific artifact. The exact artifact id is required. This is not a cross-run metadata search; if no artifact id is known, call list_run_artifacts first.", category: "read" },
];

// Keep this catalog restricted to these five universal Automation and Run Inspector tools.
// Do not add domain-specific tools (for example Parameter Catalogue or Audio-to-Parameter).
export function getNeedleToolCatalog(): NeedleToolDefinition[] {
  return definitions.map((item) => ({ ...item, inputSchema: z.toJSONSchema(needleSchemas[item.name]) as Record<string, unknown> }));
}

export function getNeedleTool(toolId: string, catalog = getNeedleToolCatalog()) {
  return catalog.find((tool) => tool.id === toolId) ?? null;
}

export async function executeNeedleReadOrPrepare(name: NeedleToolName, rawArgs: unknown) {
  const parsed = needleSchemas[name].parse(rawArgs);
  if (name === "prepare_automation_scenario") {
    const args = parsed as z.infer<typeof needleSchemas.prepare_automation_scenario>;
    const preview = await createPreview({ scenarioId: args.scenarioId, inputs: args.inputs, overrides: args.overrides });
    return { status: preview.blockers.length ? "blocked" : "ready_for_approval", scenario: preview.scenario, stageCount: preview.estimates.stageCount, blockers: preview.blockers, warnings: preview.warnings };
  }
  if (name === "list_run_artifacts") {
    const args = parsed as z.infer<typeof needleSchemas.list_run_artifacts>;
    const catalog = await getCatalog({ refresh: true });
    const q = args.q?.trim().toLowerCase() ?? "";
    const rows = catalog.artifacts.filter((item) => (!args.runId || item.runId === args.runId) && (!args.kind || item.kind === args.kind) && (!args.validity || item.validity === args.validity) && (!q || [item.id, item.runId, item.kind, item.actionId, item.bankId, item.descriptionBrief].some((value) => value?.toLowerCase().includes(q))));
    const artifacts = rows.slice(0, args.limit ?? 50).map((meta) => {
      try { return enrichMeta(meta, getDoc(meta)); } catch { return meta; }
    }).map(({ filePath: _filePath, ...meta }) => meta);
    return { matched: rows.length, returned: artifacts.length, truncated: rows.length > artifacts.length, artifacts };
  }
  if (name === "search_artifact") {
    const args = parsed as z.infer<typeof needleSchemas.search_artifact>;
    const meta = await findArtifact(args.id);
    if (!meta) return { status: "artifact_not_found", id: args.id };
    const hits = searchArtifact(getDoc(meta), args.q, { limit: args.limit ?? 20, scope: args.scope ?? "", nodeBudget: 100_000, maxDepth: 14 });
    return { id: args.id, runId: meta.runId, query: args.q, scope: args.scope ?? "", returned: hits.length, hits: hits.map((hit) => ({ path: hit.path, match: hit.match, preview: hit.preview.slice(0, 240), type: hit.type })) };
  }
  if (name === "read_artifact_paths") {
    const args = parsed as z.infer<typeof needleSchemas.read_artifact_paths>;
    const meta = await findArtifact(args.id);
    if (!meta) return { status: "artifact_not_found", id: args.id };
    const doc = getDoc(meta);
    const cap = args.maxChars ?? 12_000;
    const budget = defaultBudget({ depth: args.depth ?? 3, maxChars: cap });
    const data: Record<string, unknown> = {};
    const missing: Array<{ path: string; error: string }> = [];
    let truncated = false;
    for (const path of args.paths) {
      const remaining = cap - JSON.stringify(data).length - path.length - 4;
      if (remaining < 120) { truncated = true; missing.push({ path, error: "response budget exhausted" }); continue; }
      const resolved = resolvePath(doc, path);
      if (!resolved.ok) { missing.push({ path, error: resolved.error }); continue; }
      const fitted = projectWithinBudget(resolved.value, { ...budget, maxChars: remaining });
      data[path] = fitted.value;
      truncated ||= fitted.truncated;
    }
    return { id: args.id, runId: meta.runId, data, missing, budget: { maxChars: cap, used: JSON.stringify(data).length, truncated } };
  }
  throw new Error(`Unsupported Needle tool: ${name}`);
}
