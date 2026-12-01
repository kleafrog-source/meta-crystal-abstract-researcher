import { randomUUID } from "node:crypto";
import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { AtomicChatClient, decisionApiKeyForEndpoint } from "@/lib/atomic-chat/client";
import { decideAutomationIntent } from "@/lib/atomic-chat/decision";
import { selectAutomationScenario } from "./scenario-decision";
import { loadLLMSettings } from "@/lib/llm/factory";
import { db } from "@/lib/db";
import { createPreview, getAutomationRun, listAutomationRuns, startAutomation } from "@/lib/am-stage-automation/executor";
import { getAutomationScenario, listAutomationScenarios } from "@/lib/am-stage-automation/scenarios";
import { addAssetReference, listAudioAssets, readAudioAsset, saveAudioAsset } from "@/lib/am-stage-automation/storage";
import { listAllowedAudioImports, readAllowedAudioImport } from "@/lib/am-stage-automation/audio-import";
import { isCandidateRunAlreadyAttempted, verifyRunOutcome } from "./run-verification";
import { summarizeScenarioCatalog } from "./catalog-summary";
import { agentArtifactRecord, defaultBudget, projectWithinBudget } from "@/lib/run-inspector/agent";
import { enrichMeta, findArtifact, getCatalog } from "@/lib/run-inspector/catalog";
import { getDoc, normalizePaths, searchArtifact } from "@/lib/run-inspector/doc";
import { resolvePath } from "@/lib/run-inspector/path";

type PreparedRun = {
  id: string;
  userGoal: string;
  scenarioId: string;
  assetId: string;
  brief?: string;
  createdAt: number;
  runId?: string;
};
const globalState = globalThis as typeof globalThis & { __mmssAtomicPreparedRuns?: Map<string, PreparedRun> };
const preparedRuns = globalState.__mmssAtomicPreparedRuns ?? (globalState.__mmssAtomicPreparedRuns = new Map());
const PREPARED_TTL_MS = 30 * 60 * 1000;
const appBaseUrl = process.env.ATOMIC_AGENT_MMSS_BASE_URL?.trim() || "http://127.0.0.1:3000";
function appLocalUrl(pathname: string) {
  const url = new URL(pathname, appBaseUrl);
  if (url.protocol !== "http:" || !new Set(["127.0.0.1", "localhost", "[::1]"]).has(url.hostname)) throw new Error("MMSS artifact links must stay on the local application.");
  return url.toString();
}

const result = (value: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(value) }] });
const failure = (error: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify({ status: "error", error: error instanceof Error ? error.message : String(error) }) }], isError: true });
const text = (value: unknown, max = 4000) => typeof value === "string" ? value.trim().slice(0, max) : "";

function expirePreparedRuns() {
  const cutoff = Date.now() - PREPARED_TTL_MS;
  for (const [id, entry] of preparedRuns) if (entry.createdAt < cutoff) preparedRuns.delete(id);
}

async function seenAssetForScenario(assetId: string, scenarioId: string) {
  const rows = await db.automationRun.findMany({ where: { scenarioId, status: { in: ["finished", "failed", "stopped", "interrupted", "running", "stopping"] } }, orderBy: { createdAt: "desc" }, take: 500, include: { plan: { select: { documentJson: true } } } });
  for (const row of rows) {
    if (!isCandidateRunAlreadyAttempted(row.status)) continue;
    try {
      const plan = JSON.parse(row.plan.documentJson) as { externalInputs?: { assetId?: unknown } };
      if (plan.externalInputs?.assetId === assetId) return { id: row.id, status: row.status, title: row.title, createdAt: row.createdAt };
    } catch { /* ignore a malformed historical plan */ }
  }
  return null;
}

async function audioCandidates(scenarioId?: string, includeFiles = false) {
  const [importFiles, assets, runs] = await Promise.all([
    listAllowedAudioImports().catch(() => []),
    listAudioAssets(),
    db.automationRun.findMany({ where: scenarioId ? { scenarioId } : {}, orderBy: { createdAt: "desc" }, take: 500, include: { plan: { select: { documentJson: true } } } }),
  ]);
  const processedAssetIds = new Set<string>();
  const processedNames = new Set<string>();
  for (const run of runs) {
    try {
      const inputs = (JSON.parse(run.plan.documentJson) as { externalInputs?: { assetId?: unknown; audioName?: unknown } }).externalInputs;
      if (typeof inputs?.assetId === "string") processedAssetIds.add(inputs.assetId);
      if (typeof inputs?.audioName === "string") processedNames.add(inputs.audioName.toLocaleLowerCase());
    } catch { /* historical record is not a usable candidate signal */ }
  }
  const assetsByName = new Map(assets.filter((asset) => asset.availabilityStatus === "available").map((asset) => [(asset.originalFilename ?? "").toLocaleLowerCase(), asset]));
  const importedFiles = importFiles
    .map((file) => {
      const asset = assetsByName.get(file.name.toLocaleLowerCase());
      const processed = processedNames.has(file.name.toLocaleLowerCase()) || Boolean(asset && processedAssetIds.has(asset.id));
      return { ...file, assetId: asset?.id ?? null, alreadyProcessed: processed };
    })
    .sort((a, b) => Date.parse(b.modifiedAt) - Date.parse(a.modifiedAt));
  const savedAssets = assets.filter((asset) => asset.availabilityStatus === "available").map((asset) => ({ id: asset.id, filename: asset.originalFilename, durationSeconds: asset.durationSeconds, sizeBytes: asset.sizeBytes, createdAt: asset.createdAt, alreadyProcessed: processedAssetIds.has(asset.id) }));
  return {
    configuredImportFolder: Boolean(process.env.AM_STAGE_AUDIO_IMPORT_DIR?.trim()),
    candidateCounts: { importedFiles: importedFiles.length, availableSavedAssets: savedAssets.length },
    ...(includeFiles ? { importedFiles, savedAssets } : { newestImportedCandidates: importedFiles.slice(0, 5) }),
  };
}

const KNOWLEDGE_CORPUS = [
  { id: "intent-full-cycle", source: "docs/atomic-agent-mmss-execution-plan-2026-11-27.md", text: "A full audio pipeline means choose one allowed audio file that has not already passed the selected scenario, inspect the actual Automation scenarios, use typed Decision to choose a compatible scenario, preview readiness, start once, monitor the persisted run to terminal state, verify required artifacts, then report the Brief and exact artifact links. Ask a concise clarification when the candidate or scenario is ambiguous." },
  { id: "intent-another-audio", source: "docs/atomic-agent-mmss-execution-plan-2026-11-27.md", text: "When the user asks to find another or the newest audio file, search only the configured allowed import directory, order by modification time newest first, and consult Automation run history for the selected scenario. Exclude candidates already attempted by that scenario." },
  { id: "intent-full-results", source: "docs/atomic-chat-integration.md", text: "When the user asks for all results from a run, use the finished run id, inspect its actual artifacts and manifest, then return only files that exist in that run. Do not invent a Brief, FLOWMUSIC_PRIORITY_TIMELINE_V2 or Clean Macro if the artifact manifest does not contain them." },
  { id: "invariant-partial-run", source: "docs/atomic-agent-mmss-execution-plan-2026-11-27.md", text: "Run status is authoritative only when read from the application. A failed, stopped, interrupted or partial run is not complete. List finished and skipped stages, errors, required artifacts missing, and artifacts actually produced." },
  { id: "invariant-parameter-index", source: "docs/atomic-chat-integration.md", text: "Atomic Embedding is a knowledge retrieval role. Existing parameter search and parameter value selection stay unchanged. Do not reuse existing vectors based only on equal embedding dimension, and do not start a full reindex." },
  { id: "three-roles", source: "docs/atomic-chat-integration.md", text: "Atomic Agent owns task planning and tool execution. Laya Decision returns a typed choice among application-supplied allowlisted options. Atomic Embedding retrieves relevant reference knowledge. Current runtime status, scenarios, files and run results are always read from the MMSS application, not inferred from model memory." },
];
const corpusVectors = new Map<string, number[]>();
const cosine = (a: number[], b: number[]) => {
  if (!a.length || a.length !== b.length) return 0;
  let dot = 0, aa = 0, bb = 0;
  for (let i = 0; i < a.length; i += 1) { dot += a[i] * b[i]; aa += a[i] * a[i]; bb += b[i] * b[i]; }
  return aa && bb ? dot / Math.sqrt(aa * bb) : 0;
};

async function searchKnowledge(query: string) {
  const settings = await loadLLMSettings();
  const model = settings.atomicEmbeddingModel.trim();
  if (!model) return { status: "unavailable", reason: "Atomic Embedding model ID is not configured; no existing parameter index was queried." };
  const client = new AtomicChatClient(settings.atomicBaseUrl, process.env.ATOMIC_CHAT_API_KEY);
  const queryVector = await client.embed(query, model);
  for (const entry of KNOWLEDGE_CORPUS) {
    if (!corpusVectors.has(entry.id)) corpusVectors.set(entry.id, await client.embed(entry.text, model));
  }
  const results = KNOWLEDGE_CORPUS.map((entry) => ({ id: entry.id, source: entry.source, text: entry.text, score: cosine(queryVector, corpusVectors.get(entry.id) ?? []) }))
    .sort((a, b) => b.score - a.score).slice(0, 5);
  return { status: "ok", model, dimensions: queryVector.length, index: "atomic-agent-reference-corpus-v1", results };
}

async function runStatusSnapshot(runId: string) {
  const run = await getAutomationRun(runId);
  if (!run) return { status: "not_found", runId, currentStageId: null };
  const definitionByStageId = new Map(run.plan.stages.map((stage) => [stage.stageId, stage]));
  const stages = run.stages.map((stage) => ({ stageId: stage.stageId, actionId: stage.actionId, status: stage.status, requiredForGoal: definitionByStageId.get(stage.stageId)?.requiredForGoal === true, attempts: stage.attempts.map((attempt) => ({ attemptNumber: attempt.attemptNumber, status: attempt.status, error: attempt.error })) }));
  const artifactKinds = run.stages.flatMap((stage) => stage.artifacts.map((artifact) => artifact.kind));
  const verification = verifyRunOutcome({ status: run.status, stages, requiredResults: run.plan.resultRequirements, artifactKinds });
  return { runId: run.id, status: run.status, scenarioId: run.scenarioId, title: run.title, currentStageId: run.currentStageId, error: run.lastErrorSummary, stages, artifactCount: artifactKinds.length, ...verification };
}

function registerRunReadTools(server: McpServer) {
  server.registerTool("get_run_status", { title: "Check Automation run status", description: "Read persisted run and required-stage statuses; model text never substitutes for this check.", inputSchema: { runId: z.string().min(1).max(100) }, annotations: { readOnlyHint: true } }, async ({ runId }) => {
    try { return result(await runStatusSnapshot(runId)); } catch (error) { return failure(error); }
  });
  server.registerTool("wait_run_update", { title: "Wait for an Automation run update", description: "Wait up to 45 seconds for a stage or terminal update using persisted MMSS state, without making another model call.", inputSchema: { runId: z.string().min(1).max(100), afterStageId: z.string().max(100).optional(), afterStatus: z.string().max(40).optional(), timeoutSeconds: z.number().int().min(1).max(45).optional() }, annotations: { readOnlyHint: true } }, async ({ runId, afterStageId, afterStatus, timeoutSeconds }) => {
    try {
      const deadline = Date.now() + (timeoutSeconds ?? 30) * 1000;
      let snapshot = await runStatusSnapshot(runId);
      while ((snapshot.status === "running" || snapshot.status === "stopping") && snapshot.currentStageId === afterStageId && snapshot.status === afterStatus && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 1500));
        snapshot = await runStatusSnapshot(runId);
      }
      return result({ ...snapshot, waitOutcome: snapshot.status === "not_found" ? "not_found" : ["finished", "failed", "stopped", "interrupted"].includes(String(snapshot.status)) ? "terminal" : "updated_or_timed_out" });
    } catch (error) { return failure(error); }
  });
}

async function runInspectorRunContext(runId: string) {
  const run = await getAutomationRun(runId);
  if (!run) return { status: "not_found", runId };
  const scenario = run.scenarioId ? await getAutomationScenario(run.scenarioId) : null;
  const artifactKinds = run.stages.flatMap((stage) => stage.artifacts.map((artifact) => artifact.kind));
  const requiredStageIds = new Set(run.plan.stages.filter((stage) => stage.requiredForGoal).map((stage) => stage.stageId));
  const verification = verifyRunOutcome({
    status: run.status,
    stages: run.stages.map((stage) => ({ stageId: stage.stageId, status: stage.status, requiredForGoal: requiredStageIds.has(stage.stageId) })),
    requiredResults: scenario?.definition?.requiredResults ?? [],
    artifactKinds,
  });
  return {
    runId: run.id,
    status: run.status,
    scenarioId: run.scenarioId,
    complete: verification.complete,
    requiredResults: scenario?.definition?.requiredResults ?? [],
    optionalResults: scenario?.definition?.optionalResults ?? [],
    artifactKinds,
    bundleUrl: appLocalUrl(`/api/am-stage/automation/runs/${run.id}/export`),
    verification,
  };
}

async function verifiedInspectorArtifact(runId: string, artifactId: string) {
  const run = await getAutomationRun(runId);
  if (!run) return { error: { status: "not_found", runId } } as const;
  const stageArtifact = run.stages.flatMap((stage) => stage.artifacts.map((artifact) => ({ stageId: stage.stageId, actionId: stage.actionId, ...artifact }))).find((artifact) => artifact.id === artifactId);
  if (!stageArtifact) return { error: { status: "artifact_not_found_in_run", runId, artifactId } } as const;
  const meta = await findArtifact(artifactId);
  if (!meta || meta.runId !== runId) return { error: { status: "artifact_not_found_in_inspector", runId, artifactId } } as const;
  return { run, stageArtifact, meta } as const;
}

function enrichInspectorRecord(meta: Awaited<ReturnType<typeof findArtifact>>, stageId?: string) {
  if (!meta) return null;
  let enriched = meta;
  let payload: Record<string, unknown> = {};
  try {
    const doc = getDoc(meta);
    enriched = enrichMeta(meta, doc);
    if (doc && typeof doc === "object" && !Array.isArray(doc)) payload = doc as Record<string, unknown>;
  } catch { /* Metadata remains useful when the artifact body cannot be parsed. */ }
  const data = payload.data && typeof payload.data === "object" && !Array.isArray(payload.data) ? payload.data as Record<string, unknown> : {};
  const description = payload.description && typeof payload.description === "object" && !Array.isArray(payload.description) ? payload.description as Record<string, unknown> : {};
  const validation = description.schemaValidation && typeof description.schemaValidation === "object" && !Array.isArray(description.schemaValidation) ? description.schemaValidation as Record<string, unknown> : {};
  return {
    ...agentArtifactRecord(enriched),
    stageId: stageId ?? null,
    downloadUrl: appLocalUrl(`/api/run-inspector/artifacts/${meta.id}/raw?download=1`),
    outputPort: typeof payload.outputPort === "string" ? payload.outputPort : null,
    documentSchema: typeof data.schema === "string" ? data.schema : null,
    schemaValid: typeof validation.ok === "boolean" ? validation.ok : null,
    artifactRole: typeof description.artifactRole === "string" ? description.artifactRole : null,
    serializedCodePointLength: typeof description.serializedCodePointLength === "number" ? description.serializedCodePointLength : null,
    characterLimit: typeof description.characterLimit === "number" ? description.characterLimit : null,
  };
}

function registerRunInspectorTools(server: McpServer) {
  server.registerTool("run_inspector_list_artifacts", {
    title: "Run Inspector: list artifact metadata",
    description: "List bounded Run Inspector metadata only. Filter by runId/kind/validity/query; includes sections, keys and local file URLs, never full payloads. If runId is given, also returns persisted run completion verification and bundle URL.",
    inputSchema: { runId: z.string().min(1).max(100).optional(), kind: z.string().max(120).optional(), validity: z.string().max(40).optional(), query: z.string().max(300).optional(), limit: z.number().int().min(1).max(100).optional() },
    annotations: { readOnlyHint: true },
  }, async ({ runId, kind, validity, query, limit }) => {
    try {
      const catalog = await getCatalog();
      const needle = query?.trim().toLowerCase() ?? "";
      const items = catalog.artifacts.filter((item) => (!runId || item.runId === runId) && (!kind || item.kind === kind) && (!validity || item.validity === validity) && (!needle || [item.kind, item.actionId, item.bankId, item.descriptionBrief, item.id].some((value) => value?.toLowerCase().includes(needle))));
      const selected = items.slice(0, limit ?? 50);
      const stages = runId ? (await getAutomationRun(runId))?.stages ?? [] : [];
      const stageByArtifact = new Map(stages.flatMap((stage) => stage.artifacts.map((artifact) => [artifact.id, stage.stageId] as const)));
      const artifacts = selected.map((meta) => enrichInspectorRecord(meta, stageByArtifact.get(meta.id)));
      return result({
        contract: "run-inspector.agent/v1",
        matched: items.length,
        returned: artifacts.length,
        truncated: items.length > artifacts.length,
        ...(runId ? { run: await runInspectorRunContext(runId) } : {}),
        artifacts,
      });
    } catch (error) { return failure(error); }
  });

  server.registerTool("run_inspector_search_artifact", {
    title: "Run Inspector: search artifact content",
    description: "Search keys and text/numeric values in one artifact that belongs to the supplied persisted Run. Returns bounded matches and previews; use a returned path with run_inspector_read_paths to inspect its value.",
    inputSchema: { runId: z.string().min(1).max(100), artifactId: z.string().min(1).max(100), query: z.string().min(2).max(200), scope: z.string().max(500).optional(), limit: z.number().int().min(1).max(50).optional() },
    annotations: { readOnlyHint: true },
  }, async ({ runId, artifactId, query, scope, limit }) => {
    try {
      const verified = await verifiedInspectorArtifact(runId, artifactId);
      if ("error" in verified) return result(verified.error);
      const doc = getDoc(verified.meta);
      const hits = searchArtifact(doc, query, { limit: limit ?? 20, scope: scope ?? "", nodeBudget: 100_000, maxDepth: 14 });
      return result({ contract: "run-inspector.agent/v1", run: await runInspectorRunContext(runId), artifact: enrichInspectorRecord(verified.meta, verified.stageArtifact.stageId), query, scope: scope ?? "", returned: hits.length, hits: hits.map((hit) => ({ path: hit.path, match: hit.match, preview: hit.preview.slice(0, 240), type: hit.type })) });
    } catch (error) { return failure(error); }
  });

  server.registerTool("run_inspector_read_paths", {
    title: "Run Inspector: read bounded JSON paths",
    description: "Read only explicitly requested JSON paths from an artifact verified to belong to the supplied persisted Run. Max 40 paths, depth 1–8, and maxChars 500–200000. Response reports missing paths, truncation and budget use.",
    inputSchema: { runId: z.string().min(1).max(100), artifactId: z.string().min(1).max(100), paths: z.array(z.string().min(1).max(500)).max(40), depth: z.number().int().min(1).max(8).optional(), maxChars: z.number().int().min(500).max(200_000).optional() },
    annotations: { readOnlyHint: true },
  }, async ({ runId, artifactId, paths, depth, maxChars }) => {
    try {
      const verified = await verifiedInspectorArtifact(runId, artifactId);
      if ("error" in verified) return result(verified.error);
      const requestedPaths = normalizePaths(paths.join("\n")).slice(0, 40);
      const selectedDepth = depth ?? 3;
      const cap = maxChars ?? 12_000;
      const budget = defaultBudget({ depth: selectedDepth, maxChars: cap });
      const doc = getDoc(verified.meta);
      const data: Record<string, unknown> = {};
      const missing: Array<{ path: string; error: string }> = [];
      const omitted: string[] = [];
      let truncated = false;
      const measure = () => { try { return JSON.stringify(data).length; } catch { return cap + 1; } };
      for (const path of requestedPaths) {
        const remaining = cap - measure() - path.length - 4;
        if (remaining < 120) { truncated = true; missing.push({ path, error: "бюджет ответа исчерпан, путь не включён" }); continue; }
        const resolved = resolvePath(doc, path);
        if (!resolved.ok) { missing.push({ path, error: resolved.error }); continue; }
        const fitted = projectWithinBudget(resolved.value, { ...budget, maxChars: remaining });
        data[path] = fitted.value;
        omitted.push(...fitted.omitted);
        if (fitted.truncated) truncated = true;
      }
      const used = measure();
      return result({ contract: "run-inspector.agent/v1", run: await runInspectorRunContext(runId), artifact: enrichInspectorRecord(verified.meta, verified.stageArtifact.stageId), data, missing, budget: { maxChars: cap, depth: selectedDepth, used, truncated: truncated || used >= cap, omitted: [...new Set(omitted)].slice(0, 20), nextStep: truncated || used >= cap ? "Ответ усечён: сузьте paths, уменьшите depth или увеличьте maxChars." : null } });
    } catch (error) { return failure(error); }
  });
}

async function findLatestFlowmusicTimelineV2() {
  const runs = await listAutomationRuns({ scenarioId: "audio_to_brief_stage2", status: "finished", limit: 50 });
  let inspectedRunCount = 0;
  for (const summary of runs) {
    const run = await getAutomationRun(summary.id);
    if (!run || run.status !== "finished" || run.scenarioId !== "audio_to_brief_stage2") continue;
    inspectedRunCount += 1;
    const candidates = run.stages.flatMap((stage) => stage.artifacts.map((artifact) => ({ stage, artifact }))).filter(({ stage, artifact }) => {
      const payload = artifact.payload && typeof artifact.payload === "object" ? artifact.payload as Record<string, unknown> : {};
      const data = payload.data && typeof payload.data === "object" ? payload.data as Record<string, unknown> : {};
      const description = payload.description && typeof payload.description === "object" ? payload.description as Record<string, unknown> : {};
      const validation = description.schemaValidation && typeof description.schemaValidation === "object" ? description.schemaValidation as Record<string, unknown> : {};
      return artifact.kind === "flowmusic-timeline"
        && payload.outputPort === "result"
        && data.schema === "FLOWMUSIC_PRIORITY_TIMELINE_V2"
        && validation.schema === "FLOWMUSIC_PRIORITY_TIMELINE_V2"
        && validation.ok === true
        && ["flowmusic.export", "flowmusic.limit"].includes(stage.actionId);
    });
    const latest = candidates.at(-1);
    if (!latest) continue;
    return {
      status: "found",
      runId: run.id,
      title: run.title,
      finishedAt: run.finishedAt,
      scenarioId: run.scenarioId,
      artifactId: latest.artifact.id,
      kind: latest.artifact.kind,
      actionId: latest.stage.actionId,
      stageId: latest.stage.stageId,
      outputPort: "result",
      documentSchema: "FLOWMUSIC_PRIORITY_TIMELINE_V2",
      schemaValid: true,
      downloadUrl: appLocalUrl(`/api/am-stage/automation/runs/${run.id}/artifacts/${latest.artifact.id}`),
      inspectedRunCount,
    };
  }
  return { status: "not_found", scenarioId: "audio_to_brief_stage2", requiredSchema: "FLOWMUSIC_PRIORITY_TIMELINE_V2", inspectedRunCount };
}

function registerLatestFlowmusicTimelineTool(server: McpServer) {
  server.registerTool("find_latest_flowmusic_timeline", {
    title: "Find latest valid FlowMusic Timeline V2",
    description: "Return the newest finished audio_to_brief_stage2 Run and its final, schema-valid FLOWMUSIC_PRIORITY_TIMELINE_V2 result artifact URL. This tool performs the exact metadata checks. Do not read the artifact payload to find its URL.",
    inputSchema: {},
    annotations: { readOnlyHint: true },
  }, async () => {
    try { return result(await findLatestFlowmusicTimelineV2()); } catch (error) { return failure(error); }
  });
}

function registerResultIntentTool(server: McpServer) {
  server.registerTool("select_result_intent", { title: "Select an allowlisted result operation", description: "Use Laya typed Decision to choose only whether to export known finished-run results, clarify, or decline. It cannot execute the operation.", inputSchema: { userText: z.string().min(1).max(4000), runIds: z.array(z.string().min(1).max(100)).min(1).max(50) }, annotations: { readOnlyHint: true } }, async ({ userText, runIds }) => {
    try {
      const rows = await db.automationRun.findMany({ where: { id: { in: [...new Set(runIds)] }, status: "finished" }, select: { id: true } });
      const knownRunIds = rows.map((row) => row.id);
      const settings = await loadLLMSettings();
      return result(await decideAutomationIntent({ text: userText, runIds: knownRunIds, model: settings.atomicDecisionModel, baseUrl: settings.atomicDecisionBaseUrl, apiKey: decisionApiKeyForEndpoint(settings.atomicDecisionBaseUrl, settings.atomicBaseUrl) }));
    } catch (error) { return failure(error); }
  });
}

export function createMmssMcpServer(profile: "read" | "actions") {
  const server = new McpServer({ name: profile === "read" ? "mmss-knowledge" : "mmss-automation", version: "1.0.0" });
  if (profile === "read") {
    server.registerTool("search_knowledge", { title: "Search MMSS knowledge", description: "Semantic search only in the dedicated Atomic Agent reference corpus. It does not query or modify the existing parameter index.", inputSchema: { query: z.string().min(1).max(4000) }, annotations: { readOnlyHint: true } }, async ({ query }) => {
      try { return result(await searchKnowledge(query)); } catch (error) { return failure(error); }
    });
    server.registerTool("list_audio_candidates", { title: "List allowed audio candidates", description: "Return explicit imported-file and available-asset counts. Include all names only when needed to select a specific candidate; newest files are first and marked if already attempted by the selected scenario.", inputSchema: { scenarioId: z.string().max(100).optional(), includeFiles: z.boolean().optional() }, annotations: { readOnlyHint: true } }, async ({ scenarioId, includeFiles }) => {
      try { return result(await audioCandidates(scenarioId, includeFiles)); } catch (error) { return failure(error); }
    });
    server.registerTool("list_scenarios", { title: "List Automation scenarios", description: "With no query, return the three primary MMSS scenarios first: audio_to_brief_stage2, brief_to_stage2, audio_and_brief_stage2. Supply a query to search other current scenarios. Counts are from live definitions.", inputSchema: { query: z.string().max(200).optional() }, annotations: { readOnlyHint: true } }, async ({ query }) => {
      try {
        const allScenarios = await listAutomationScenarios();
        return result(summarizeScenarioCatalog(allScenarios, text(query, 200)));
      } catch (error) { return failure(error); }
    });
    server.registerTool("list_recent_runs", { title: "List recent Automation runs", description: "Read authoritative run status and stage summaries from MMSS.", inputSchema: { scenarioId: z.string().max(100).optional(), limit: z.number().int().min(1).max(50).optional() }, annotations: { readOnlyHint: true } }, async ({ scenarioId, limit }) => {
      try { return result({ runs: await listAutomationRuns({ scenarioId, limit: limit ?? 20 }) }); } catch (error) { return failure(error); }
    });
    registerRunReadTools(server);
    registerRunInspectorTools(server);
    registerLatestFlowmusicTimelineTool(server);
    registerResultIntentTool(server);
    return server;
  }

  server.registerTool("import_audio_candidate", { title: "Import allowed audio candidate", description: "Copy exactly one basename-listed file from the configured allowed import folder into the app's immutable Automation asset store.", inputSchema: { filename: z.string().min(1).max(240) } }, async ({ filename }) => {
    try {
      const source = await readAllowedAudioImport(filename);
      const asset = await saveAudioAsset({ bytes: source.bytes, filename: source.name, mimeType: source.mimeType });
      await addAssetReference(asset.id, "atomic-agent", asset.id);
      return result({ status: "imported", asset });
    } catch (error) { return failure(error); }
  });
  server.registerTool("prepare_audio_run", { title: "Prepare and validate an audio Automation run", description: "Use Laya typed Decision to choose only among current compatible MMSS scenarios, then run the app's readiness preview. Does not start the pipeline.", inputSchema: { userGoal: z.string().min(1).max(4000), assetId: z.string().min(1).max(100), scenarioId: z.string().min(1).max(100), brief: z.string().max(8000).optional() } }, async ({ userGoal, assetId, scenarioId, brief }) => {
    try {
      expirePreparedRuns();
      const assetResult = await readAudioAsset(assetId);
      if (!assetResult) return result({ status: "missing_audio", reason: "The selected asset does not exist or is unavailable." });
      const priorRun = await seenAssetForScenario(assetId, scenarioId);
      if (priorRun) return result({ status: "already_processed", priorRun, next: "Ask whether the user wants a different candidate or explicitly wants to retry this asset." });
      const scenario = await getAutomationScenario(scenarioId);
      if (!scenario?.definition) return result({ status: "unsupported_scenario", reason: "The requested scenario is not in the current application catalog." });
      const settings = await loadLLMSettings();
      const available = await listAutomationScenarios();
      const decision = await selectAutomationScenario({
        text: userGoal,
        proposedScenarioId: scenarioId,
        candidates: available.filter((item) => item.definition).map((item) => ({ id: item.id, title: item.title, acceptedInputs: item.definition?.acceptedInputs ?? [] })),
        hasAudio: true,
        hasBrief: Boolean(brief?.trim()),
        model: settings.atomicDecisionModel,
        baseUrl: settings.atomicDecisionBaseUrl,
        apiKey: decisionApiKeyForEndpoint(settings.atomicDecisionBaseUrl, settings.atomicBaseUrl),
      });
      if (decision.status !== "accepted") return result({ status: decision.status, reason: decision.reason, proposedScenarioId: scenarioId });
      if (decision.scenarioId !== scenarioId) return result({ status: "scenario_mismatch", selectedByDecision: decision.scenarioId, proposedByAgent: scenarioId, reason: "The Laya selection differs from the Agent proposal. Use the selected scenario after explaining it, or clarify with the user." });
      const input = { assetId, audioName: assetResult.asset.originalFilename ?? assetResult.asset.id, audioDurationSeconds: assetResult.asset.durationSeconds ?? undefined, ...(brief?.trim() ? { brief: brief.trim() } : {}) };
      const preview = await createPreview({ scenarioId, inputs: input });
      if (preview.blockers.length) return result({ status: "blocked", scenario: preview.scenario, blockers: preview.blockers, warnings: preview.warnings, stageCount: preview.estimates.stageCount });
      const preparationId = randomUUID();
      preparedRuns.set(preparationId, { id: preparationId, userGoal: text(userGoal), scenarioId, assetId, ...(brief?.trim() ? { brief: brief.trim() } : {}), createdAt: Date.now() });
      return result({ status: "ready_for_approval", preparationId, decision: { scenarioId: decision.scenarioId, confidence: decision.confidence }, scenario: preview.scenario, stageCount: preview.estimates.stageCount, warnings: preview.warnings, requiredStages: preview.route.filter((stage) => stage.readiness !== "ready").map((stage) => ({ actionId: stage.actionId, readiness: stage.readiness, reason: stage.readinessReason })) });
    } catch (error) { return failure(error); }
  });
  server.registerTool("start_prepared_audio_run", { title: "Start a prepared Automation run", description: "Start only a run that passed readiness preview and whose scenario was selected by Laya. The application enforces the single-run lock and idempotency.", inputSchema: { preparationId: z.string().uuid() } }, async ({ preparationId }) => {
    try {
      expirePreparedRuns();
      const prepared = preparedRuns.get(preparationId);
      if (!prepared) return result({ status: "preparation_expired", reason: "Prepare the run again; no pipeline was started." });
      if (prepared.runId) {
        const prior = await getAutomationRun(prepared.runId);
        return prior ? result({ status: "already_started", runId: prior.id, runStatus: prior.status }) : result({ status: "run_record_missing", runId: prepared.runId });
      }
      const asset = await readAudioAsset(prepared.assetId);
      if (!asset) return result({ status: "missing_audio", reason: "The selected audio is no longer available." });
      const previous = await seenAssetForScenario(prepared.assetId, prepared.scenarioId);
      if (previous) return result({ status: "already_processed", priorRun: previous });
      const input = { assetId: prepared.assetId, audioName: asset.asset.originalFilename ?? asset.asset.id, audioDurationSeconds: asset.asset.durationSeconds ?? undefined, ...(prepared.brief ? { brief: prepared.brief } : {}) };
      const preview = await createPreview({ scenarioId: prepared.scenarioId, inputs: input });
      if (preview.blockers.length) return result({ status: "blocked", blockers: preview.blockers, warnings: preview.warnings });
      const run = await startAutomation({ commandId: `atomic-agent:${preparationId}`, scenarioId: prepared.scenarioId, inputs: input, title: `Atomic Agent: ${asset.asset.originalFilename ?? prepared.scenarioId}` });
      if (!run) return result({ status: "start_unconfirmed", reason: "Automation executor did not return a persisted run record. Check recent runs before attempting another start." });
      prepared.runId = run.id;
      return result({ status: run.status, runId: run.id, scenarioId: run.scenarioId, title: run.title, statusUrl: appLocalUrl(`/api/am-stage/automation/runs/${run.id}`), eventsUrl: appLocalUrl(`/api/am-stage/automation/runs/${run.id}/events`), artifactsUrl: appLocalUrl(`/api/atomic-agent/mcp?profile=read`) });
    } catch (error) { return failure(error); }
  });
  server.registerTool("get_run_status", { title: "Check Automation run status", description: "Read actual run and stage statuses. A model reply never substitutes for this check.", inputSchema: { runId: z.string().min(1).max(100) }, annotations: { readOnlyHint: true } }, async ({ runId }) => {
    try {
      const run = await getAutomationRun(runId);
      if (!run) return result({ status: "not_found", runId });
      const requiredStageIds = new Set(run.plan.stages.filter((stage) => stage.requiredForGoal).map((stage) => stage.stageId));
      return result({ runId: run.id, status: run.status, scenarioId: run.scenarioId, title: run.title, currentStageId: run.currentStageId, error: run.lastErrorSummary, stages: run.stages.map((stage) => ({ stageId: stage.stageId, actionId: stage.actionId, status: stage.status, attempts: stage.attempts.map((attempt) => ({ attemptNumber: attempt.attemptNumber, status: attempt.status, error: attempt.error })) })), artifactCount: run.stages.reduce((total, stage) => total + stage.artifacts.length, 0), complete: run.status === "finished" && run.stages.filter((stage) => requiredStageIds.has(stage.stageId)).every((stage) => stage.status === "succeeded") });
    } catch (error) { return failure(error); }
  });
  return server;
}
