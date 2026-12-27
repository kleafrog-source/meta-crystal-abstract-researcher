import { beforeEach, describe, expect, it, vi } from "vitest";

const files = vi.hoisted(() => new Map<string, string>());
vi.mock("node:fs/promises", () => ({
  default: {
    mkdir: vi.fn(async () => undefined),
    readdir: vi.fn(async () => []),
    readFile: vi.fn(async (file: string) => {
      const value = files.get(String(file));
      if (value === undefined) throw Object.assign(new Error("not found"), { code: "ENOENT" });
      return value;
    }),
    writeFile: vi.fn(async (file: string, value: string) => { files.set(String(file), String(value)); }),
    rename: vi.fn(async (from: string, to: string) => {
      const value = files.get(String(from));
      if (value === undefined) throw Object.assign(new Error("not found"), { code: "ENOENT" });
      files.set(String(to), value); files.delete(String(from));
    }),
    open: vi.fn(async () => ({ writeFile: vi.fn(async () => undefined), close: vi.fn(async () => undefined) })),
    rm: vi.fn(async () => undefined),
  },
}));

import { POST } from "./route";
import { GET as GET_ONE } from "./[id]/route";
import { applyQwenArtifact, markQwenManual, qwenSessionMetadataForSnapshot, removeQwenParameter, replaceQwenBank, restoreQwenMetadataFromSnapshot, restoreQwenSessionState, type QwenSessionState } from "@/lib/am-stage-automation/qwen-stage-apply";
import { restoreBriefImportState, type BriefImportState } from "@/lib/am-stage-automation/brief-stage-apply";
import type { ActiveParameter } from "@/lib/rag-v3/types";
import { buildMacroExport } from "@/lib/rag-v3/macro-export";

const qwen: ActiveParameter[] = [{
  technical_name: "filter_cutoff_hz", current_value: 1200, suggested_value: 1200, default: 1000, before: 1000,
  category: "filter", sub_category: "cutoff", ui_element: "Range", source: "default", detail: "fixture",
  lyria_prompt_tags: [], semantic_keywords: [], similarity: 0, axes: [], retrieval_scope: "sound",
}];

const neighboring = (technical_name: string): ActiveParameter => ({ ...qwen[0], technical_name });
const source = { runId: "run-qwen", stageId: "text-qwen", attemptId: "attempt-qwen", artifactId: "artifact-qwen", bankId: "qwen-text" as const, pass: "resolved" as const };

function sessionData(qwenImport?: ReturnType<typeof qwenSessionMetadataForSnapshot>, capturedBanks = { qwen3: qwen, gemma: [] as ActiveParameter[], clap: [] as ActiveParameter[], siglip: [] as ActiveParameter[] }, briefImport?: BriefImportState, briefText = "") {
  return {
    schema: "am_stage_session_v1",
    audio: { name: null, duration_seconds: 0, path: null, missing_on_restore: false, warning: null },
    timeline: { segments: [] },
    v3: { query: briefText, active_parameters: [], text_index: "qwen3", ...(briefImport ? { brief_import: briefImport } : {}) },
    banks: { text_parameters: [], text_parameters_qwen3: capturedBanks.qwen3, text_parameters_gemma: capturedBanks.gemma, clap_parameters: capturedBanks.clap, siglip_parameters: capturedBanks.siglip, ...(qwenImport ? { qwen_import: qwenImport } : {}) },
  };
}

describe("Qwen metadata through штатный session API", () => {
  beforeEach(() => files.clear());

  it("saves and restores Qwen provenance and operation receipts through POST and GET", async () => {
    const state: QwenSessionState = {
      parameters: qwen, manualNames: ["filter_cutoff_hz"], tombstones: ["removed"],
      provenance: { filter_cutoff_hz: { runId: "run", stageId: "stage", attemptId: "attempt", artifactId: "artifact", bankId: "qwen-text", pass: "resolved" } },
      appliedSources: ["source-key"], operationReceipts: { "op-1": "source-key" },
    };
    const response = await POST(new Request("http://localhost/api/am-stage/sessions", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ title: "fixture", data: sessionData(qwenSessionMetadataForSnapshot(state)) }),
    }));
    expect(response.status).toBe(200);
    const saved = await response.json() as { snapshot: { meta: { id: string } } };
    const restoredResponse = await GET_ONE(new Request(`http://localhost/api/am-stage/sessions/${saved.snapshot.meta.id}`), { params: Promise.resolve({ id: saved.snapshot.meta.id }) });
    const restored = await restoredResponse.json() as { snapshot: { data: { banks: { text_parameters_qwen3: ActiveParameter[]; qwen_import: ReturnType<typeof qwenSessionMetadataForSnapshot> } } } };
    expect(restored.snapshot.data.banks.text_parameters_qwen3).toEqual(qwen);
    expect(restoreQwenMetadataFromSnapshot(restored.snapshot.data.banks.text_parameters_qwen3, restored.snapshot.data.banks.qwen_import)).toEqual(state);
  });

  it("continues to open an older snapshot without Qwen metadata", async () => {
    const response = await POST(new Request("http://localhost/api/am-stage/sessions", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ title: "legacy", data: sessionData() }),
    }));
    const saved = await response.json() as { snapshot: { meta: { id: string } } };
    const restoredResponse = await GET_ONE(new Request(`http://localhost/api/am-stage/sessions/${saved.snapshot.meta.id}`), { params: Promise.resolve({ id: saved.snapshot.meta.id }) });
    const restored = await restoredResponse.json() as { snapshot: { data: { banks: { text_parameters_qwen3: ActiveParameter[]; qwen_import?: undefined }; v3: { brief_import?: undefined } } } };
    expect(restoredResponse.status).toBe(200);
    expect(restored.snapshot.data.banks.text_parameters_qwen3).toEqual(qwen);
    expect(restored.snapshot.data.banks.qwen_import).toBeUndefined();
    expect(restored.snapshot.data.v3.brief_import).toBeUndefined();
    expect(restoreBriefImportState(restored.snapshot.data.v3.brief_import)).toBeNull();
  });

  it("saves and restores Brief text provenance and operation receipts through POST and GET", async () => {
    const briefImport: BriefImportState = {
      source: { runId: "run-brief", stageId: "brief-stage", attemptId: "brief-attempt", artifactId: "brief-artifact", actionId: "brief.combine_segment_texts", schemaVersion: 1, modality: "text" },
      appliedText: "Generated Brief", manuallyEdited: true,
      appliedSources: [JSON.stringify(["run-brief", "brief-stage", "brief-attempt", "brief-artifact"])],
      operationReceipts: { "brief-op-1": JSON.stringify(["run-brief", "brief-stage", "brief-attempt", "brief-artifact"]) },
    };
    const neighboringBanks = { qwen3: [neighboring("qwen_kept")], gemma: [neighboring("gemma_kept")], clap: [neighboring("clap_kept")], siglip: [neighboring("siglip_kept")] };
    const response = await POST(new Request("http://localhost/api/am-stage/sessions", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ title: "brief fixture", data: sessionData(undefined, neighboringBanks, briefImport, "Generated Brief") }),
    }));
    expect(response.status).toBe(200);
    const saved = await response.json() as { snapshot: { meta: { id: string } } };
    const restoredResponse = await GET_ONE(new Request(`http://localhost/api/am-stage/sessions/${saved.snapshot.meta.id}`), { params: Promise.resolve({ id: saved.snapshot.meta.id }) });
    const restored = await restoredResponse.json() as { snapshot: { data: { v3: { query: string; brief_import?: BriefImportState }; banks: { text_parameters_qwen3: ActiveParameter[]; text_parameters_gemma: ActiveParameter[]; clap_parameters: ActiveParameter[]; siglip_parameters: ActiveParameter[] } } } };
    expect(restored.snapshot.data.v3.query).toBe("Generated Brief");
    expect(restoreBriefImportState(restored.snapshot.data.v3.brief_import)).toEqual(briefImport);
    expect(restored.snapshot.data.banks.text_parameters_qwen3).toEqual(neighboringBanks.qwen3);
    expect(restored.snapshot.data.banks.text_parameters_gemma).toEqual(neighboringBanks.gemma);
    expect(restored.snapshot.data.banks.clap_parameters).toEqual(neighboringBanks.clap);
    expect(restored.snapshot.data.banks.siglip_parameters).toEqual(neighboringBanks.siglip);
  });

  it("applies Qwen through the production bank update and round-trips non-empty neighboring banks unchanged", async () => {
    const originalBanks = {
      qwen3: [] as ActiveParameter[],
      gemma: [neighboring("gemma_neighbor")],
      clap: [neighboring("clap_neighbor")],
      siglip: [neighboring("siglip_neighbor")],
    };
    const initial = restoreQwenSessionState(originalBanks.qwen3);
    const applied = applyQwenArtifact(initial, qwen, source, "operation-qwen");
    const updatedBanks = replaceQwenBank(originalBanks, applied);
    const response = await POST(new Request("http://localhost/api/am-stage/sessions", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ title: "neighbor-bank fixture", data: sessionData(qwenSessionMetadataForSnapshot(applied), updatedBanks) }),
    }));
    expect(response.status).toBe(200);
    const saved = await response.json() as { snapshot: { meta: { id: string } } };
    const restoredResponse = await GET_ONE(new Request(`http://localhost/api/am-stage/sessions/${saved.snapshot.meta.id}`), { params: Promise.resolve({ id: saved.snapshot.meta.id }) });
    const restored = await restoredResponse.json() as { snapshot: { data: { banks: { text_parameters_qwen3: ActiveParameter[]; text_parameters_gemma: ActiveParameter[]; clap_parameters: ActiveParameter[]; siglip_parameters: ActiveParameter[] } } } };
    expect(restored.snapshot.data.banks.text_parameters_qwen3).toEqual(qwen);
    expect(restored.snapshot.data.banks.text_parameters_gemma).toEqual(originalBanks.gemma);
    expect(restored.snapshot.data.banks.clap_parameters).toEqual(originalBanks.clap);
    expect(restored.snapshot.data.banks.siglip_parameters).toEqual(originalBanks.siglip);
  });

  it("round-trips the phase Toggle's option label and typed zero through Qwen Apply and snapshot restore", async () => {
    const technicalName = "phase_inversion_toggle";
    const phase: ActiveParameter = {
      ...neighboring(technicalName), ui_element: "Select", category: "spatial_audio", sub_category: "phase_inversion",
      default: "Disabled", catalogue_default: "Disabled", options: ["Disabled", "Enabled"],
      select_value_mapping: { Disabled: 0, Enabled: 1 }, current_value: "Enabled", suggested_value: "Enabled",
      selected_value: 1, before: "Disabled", source: "retrieval", value_status: "selected",
    };
    const sourceEnabled = { ...source, artifactId: "phase-enabled" };
    const fresh = applyQwenArtifact(restoreQwenSessionState([]), [phase], sourceEnabled, "phase-apply");
    expect(fresh.parameters.map((row) => row.technical_name)).toEqual([technicalName]);

    const manualState = markQwenManual(fresh, technicalName, "Disabled");
    expect(manualState.parameters[0].selected_value).toBe(0);
    const banks = replaceQwenBank({ qwen3: [] as ActiveParameter[], gemma: [] as ActiveParameter[], clap: [] as ActiveParameter[], siglip: [] as ActiveParameter[] }, manualState);
    const savedResponse = await POST(new Request("http://localhost/api/am-stage/sessions", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "typed Toggle fixture", data: sessionData(qwenSessionMetadataForSnapshot(manualState), banks) }),
    }));
    expect(savedResponse.status).toBe(200);
    const saved = await savedResponse.json() as { snapshot: { meta: { id: string } } };
    const restoredResponse = await GET_ONE(new Request(`http://localhost/api/am-stage/sessions/${saved.snapshot.meta.id}`), { params: Promise.resolve({ id: saved.snapshot.meta.id }) });
    const restored = await restoredResponse.json() as { snapshot: { data: { banks: { text_parameters_qwen3: ActiveParameter[]; qwen_import: ReturnType<typeof qwenSessionMetadataForSnapshot> } } } };
    const restoredState = restoreQwenMetadataFromSnapshot(restored.snapshot.data.banks.text_parameters_qwen3, restored.snapshot.data.banks.qwen_import);
    const restoredToggle = restored.snapshot.data.banks.text_parameters_qwen3[0]!;
    expect(restoredState.parameters[0]!.selected_value).toBe(0);
    expect(restoredToggle.current_value).toBe("Disabled");
    expect(restoredToggle.selected_value).toBe(0);
    expect(JSON.parse(buildMacroExport([restoredToggle], "json", ["technical_name"]))[0].value).toBe(0);

    const legacy: ActiveParameter = { ...restoredToggle, current_value: "Enabled", suggested_value: "Enabled", selected_value: 1 };
    const addOnly = applyQwenArtifact(restoreQwenSessionState([legacy]), [phase], { ...source, artifactId: "phase-reapply" }, "phase-add-only");
    expect(addOnly.parameters).toHaveLength(1);
    expect(addOnly.parameters[0].current_value).toBe("Enabled");
    expect(addOnly.parameters[0].selected_value).toBe(1);
  });

  it("keeps the E re-apply result on a current revision and rejects a stale save", async () => {
    const first = applyQwenArtifact(restoreQwenSessionState([]), [neighboring("manual"), neighboring("deleted")], source, "operation-1");
    const initialResponse = await POST(new Request("http://localhost/api/am-stage/sessions", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ title: "E re-apply", data: sessionData(qwenSessionMetadataForSnapshot(first), replaceQwenBank({ qwen3: [], gemma: [], clap: [], siglip: [] }, first)) }),
    }));
    expect(initialResponse.status).toBe(200);
    const initial = await initialResponse.json() as { snapshot: { meta: { id: string; updated_at: string } } };

    const manuallyEdited = markQwenManual(first, "manual", "human value");
    const deleted = removeQwenParameter(manuallyEdited, "deleted");
    const reapplied = applyQwenArtifact(deleted, [neighboring("manual"), neighboring("deleted")], source, "operation-2");
    expect(reapplied.parameters.find((item) => item.technical_name === "manual")?.current_value).toBe("human value");
    expect(reapplied.parameters.some((item) => item.technical_name === "deleted")).toBe(false);
    expect(reapplied.tombstones).toContain("deleted");

    const banks = replaceQwenBank({ qwen3: [], gemma: [], clap: [], siglip: [] }, reapplied);
    const saved = await POST(new Request("http://localhost/api/am-stage/sessions", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: initial.snapshot.meta.id, expectedRevision: initial.snapshot.meta.updated_at, title: "E re-apply", data: sessionData(qwenSessionMetadataForSnapshot(reapplied), banks) }),
    }));
    expect(saved.status).toBe(200);

    const stale = await POST(new Request("http://localhost/api/am-stage/sessions", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: initial.snapshot.meta.id, expectedRevision: initial.snapshot.meta.updated_at, title: "stale overwrite", data: sessionData(qwenSessionMetadataForSnapshot(first), replaceQwenBank({ qwen3: [], gemma: [], clap: [], siglip: [] }, first)) }),
    }));
    expect(stale.status).toBe(409);
    expect((await stale.json()).code).toBe("STALE_SESSION_REVISION");

    const restoredResponse = await GET_ONE(new Request(`http://localhost/api/am-stage/sessions/${initial.snapshot.meta.id}`), { params: Promise.resolve({ id: initial.snapshot.meta.id }) });
    const restored = await restoredResponse.json() as { snapshot: { data: { banks: { text_parameters_qwen3: ActiveParameter[]; qwen_import: ReturnType<typeof qwenSessionMetadataForSnapshot> } } } };
    const final = restoreQwenMetadataFromSnapshot(restored.snapshot.data.banks.text_parameters_qwen3, restored.snapshot.data.banks.qwen_import);
    expect(restored.snapshot.data.banks.text_parameters_qwen3.find((item) => item.technical_name === "manual")?.current_value).toBe("human value");
    expect(final.tombstones).toContain("deleted");
    expect(final.operationReceipts).toHaveProperty("operation-2");
  });
});
