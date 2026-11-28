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
  server.registerTool("list_run_artifacts", { title: "List actual run artifacts", description: "List outputs and app-local URLs from a persisted Run; never invent missing results.", inputSchema: { runId: z.string().min(1).max(100) }, annotations: { readOnlyHint: true } }, async ({ runId }) => {
    try {
      const run = await getAutomationRun(runId);
      if (!run) return result({ status: "not_found", runId });
      const scenario = run.scenarioId ? await getAutomationScenario(run.scenarioId) : null;
      const artifacts = run.stages.flatMap((stage) => stage.artifacts.map((artifact) => ({ id: artifact.id, kind: artifact.kind, actionId: stage.actionId, stageId: stage.stageId, validity: artifact.validity, downloadUrl: appLocalUrl(`/api/am-stage/automation/runs/${run.id}/artifacts/${artifact.id}`) })));
      const requiredStageIds = new Set(run.plan.stages.filter((stage) => stage.requiredForGoal).map((stage) => stage.stageId));
      const verification = verifyRunOutcome({ status: run.status, stages: run.stages.map((stage) => ({ stageId: stage.stageId, status: stage.status, requiredForGoal: requiredStageIds.has(stage.stageId) })), requiredResults: scenario?.definition?.requiredResults ?? [], artifactKinds: artifacts.map((artifact) => artifact.kind) });
      return result({ status: run.status, ...verification, requiredResults: scenario?.definition?.requiredResults ?? [], optionalResults: scenario?.definition?.optionalResults ?? [], artifacts, bundleUrl: appLocalUrl(`/api/am-stage/automation/runs/${run.id}/export`) });
    } catch (error) { return failure(error); }
  });
  server.registerTool("read_run_artifact", { title: "Read one verified run artifact", description: "Read one artifact only when it belongs to the supplied persisted Run.", inputSchema: { runId: z.string().min(1).max(100), artifactId: z.string().min(1).max(100) }, annotations: { readOnlyHint: true } }, async ({ runId, artifactId }) => {
    try {
      const run = await getAutomationRun(runId);
      if (!run) return result({ status: "not_found", runId });
      const match = run.stages.flatMap((stage) => stage.artifacts.map((artifact) => ({ stageId: stage.stageId, actionId: stage.actionId, ...artifact }))).find((artifact) => artifact.id === artifactId);
      if (!match) return result({ status: "artifact_not_found", runId, artifactId });
      const serialized = JSON.stringify(match.payload);
      return serialized.length > 6000 ? result({ status: "too_large", runId, artifactId, length: serialized.length, downloadUrl: appLocalUrl(`/api/am-stage/automation/runs/${run.id}/artifacts/${artifactId}`) }) : result({ status: "ok", runId, artifact: match });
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
  server.registerTool("list_run_artifacts", { title: "List actual run artifacts", description: "List artifacts from the selected run and generate app-local artifact and bundle URLs. Does not invent missing results.", inputSchema: { runId: z.string().min(1).max(100) }, annotations: { readOnlyHint: true } }, async ({ runId }) => {
    try {
      const run = await getAutomationRun(runId);
      if (!run) return result({ status: "not_found", runId });
      return result({ status: run.status, complete: run.status === "finished", artifacts: run.stages.flatMap((stage) => stage.artifacts.map((artifact) => ({ id: artifact.id, kind: artifact.kind, actionId: stage.actionId, stageId: stage.stageId, validity: artifact.validity, downloadUrl: `/api/am-stage/automation/runs/${run.id}/artifacts/${artifact.id}` }))), bundleUrl: `/api/am-stage/automation/runs/${run.id}/export` });
    } catch (error) { return failure(error); }
  });
  server.registerTool("read_run_artifact", { title: "Read one verified run artifact", description: "Read one artifact only if it belongs to the supplied persisted Run.", inputSchema: { runId: z.string().min(1).max(100), artifactId: z.string().min(1).max(100) }, annotations: { readOnlyHint: true } }, async ({ runId, artifactId }) => {
    try {
      const run = await getAutomationRun(runId);
      if (!run) return result({ status: "not_found", runId });
      const match = run.stages.flatMap((stage) => stage.artifacts.map((artifact) => ({ stageId: stage.stageId, actionId: stage.actionId, ...artifact }))).find((artifact) => artifact.id === artifactId);
      if (!match) return result({ status: "artifact_not_found", runId, artifactId });
      const serialized = JSON.stringify(match.payload);
      if (serialized.length > 6000) return result({ status: "too_large", runId, artifactId, length: serialized.length, downloadUrl: `/api/am-stage/automation/runs/${run.id}/artifacts/${artifactId}` });
      return result({ status: "ok", runId, artifact: match });
    } catch (error) { return failure(error); }
  });
  server.registerTool("select_result_intent", { title: "Select an allowlisted result operation", description: "Use Laya typed Decision to choose only whether to export known finished-run results, clarify, or decline. It cannot execute the operation.", inputSchema: { userText: z.string().min(1).max(4000), runIds: z.array(z.string().min(1).max(100)).min(1).max(50) }, annotations: { readOnlyHint: true } }, async ({ userText, runIds }) => {
    try {
      const rows = await db.automationRun.findMany({ where: { id: { in: [...new Set(runIds)] }, status: "finished" }, select: { id: true } });
      const knownRunIds = rows.map((row) => row.id);
      const settings = await loadLLMSettings();
      return result(await decideAutomationIntent({ text: userText, runIds: knownRunIds, model: settings.atomicDecisionModel, baseUrl: settings.atomicDecisionBaseUrl, apiKey: decisionApiKeyForEndpoint(settings.atomicDecisionBaseUrl, settings.atomicBaseUrl) }));
    } catch (error) { return failure(error); }
  });
  return server;
}
