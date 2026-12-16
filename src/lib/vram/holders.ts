/**
 * Enumerates known GPU memory holders.
 *
 * Detection is read-only. A holder is never marked unloadable merely because
 * it is absent from `ollama ps` or the UI: only a documented unload API plus
 * proof that no request is in flight may do that.
 */

import type { VramHolder } from "./types";
import { modelFromCommandLine, readGpuEngineUtilization, readGpuProcessMetadata, readGpuProcessUsage, readModelProcesses } from "./winprobe";

/** Utilization above this percentage is treated as an in-flight request. */
const ACTIVE_UTILIZATION_PERCENT = 2;

const OLLAMA_BASE_URL = (process.env.OLLAMA_BASE_URL ?? "http://localhost:11434").trim().replace(/\/$/u, "");
const CACHE_TTL_MS = 5_000;

interface OllamaProcessEntry {
  name?: string;
  model?: string;
  size?: number;
  size_vram?: number;
  expires_at?: string;
}

interface HolderCache {
  at: number;
  holders: VramHolder[];
  notes: string[];
}

const cache = globalThis as typeof globalThis & { __vramHolderCache?: HolderCache };

async function readOllamaHolders(): Promise<{ holders: VramHolder[]; notes: string[] }> {
  try {
    const response = await fetch(`${OLLAMA_BASE_URL}/api/ps`, {
      cache: "no-store",
      signal: AbortSignal.timeout(5_000),
    });
    if (!response.ok) return { holders: [], notes: [`Ollama /api/ps returned ${response.status}.`] };
    const payload = (await response.json()) as { models?: OllamaProcessEntry[] };
    const holders = (payload.models ?? []).flatMap((entry) => {
      const model = String(entry.name ?? entry.model ?? "").trim();
      if (!model) return [];
      return [{
        id: `ollama:${model}`,
        kind: "ollama" as const,
        label: `Ollama ${model}`,
        model,
        pid: null,
        usedBytes: Number.isFinite(entry.size_vram) ? Number(entry.size_vram) : null,
        usedBytesSource: "ollama-size-vram" as const,
        activity: "unknown" as const,
        // /api/ps reports loaded models and VRAM size, not in-flight requests.
        // A scheduler lease alone cannot prove that external Ollama clients are idle.
        unloadable: false,
        pinnedReason: "Ollama /api/ps does not expose in-flight request state; this model remains pinned until an activity-safe adapter exists.",
      }];
    });
    return { holders, notes: [] };
  } catch (error) {
    return {
      holders: [],
      notes: [`Ollama /api/ps unavailable: ${error instanceof Error ? error.message : String(error)}`],
    };
  }
}

async function readProcessHolders(): Promise<{ holders: VramHolder[]; notes: string[] }> {
  if (process.platform !== "win32") return { holders: [], notes: ["Process-level GPU attribution requires Windows."] };
  try {
    const [modelProcesses, usage, utilization] = await Promise.all([
      readModelProcesses(),
      readGpuProcessUsage(),
      readGpuEngineUtilization().catch(() => new Map<number, number>()),
    ]);
    const usageByPid = new Map(usage.map((item) => [item.pid, item.localBytes]));
    const processByPid = new Map<number, { pid: number; name: string; commandLine: string }>();
    let metadataNote: string | null = null;
    try {
      for (const process of await readGpuProcessMetadata(usage.map((item) => item.pid))) processByPid.set(process.pid, process);
    } catch (error) {
      metadataNote = `GPU process names unavailable: ${error instanceof Error ? error.message : String(error)}; memory-bearing PIDs remain listed.`;
    }
    for (const process of modelProcesses) processByPid.set(process.pid, process);
    for (const item of usage) {
      if (!processByPid.has(item.pid)) processByPid.set(item.pid, { pid: item.pid, name: "", commandLine: "" });
    }
    const gpuProcesses = [...processByPid.values()].filter((process) => usageByPid.has(process.pid) || /^(?:llama-(?:server|cli)|ollama_llama_server)\.exe$/iu.test(process.name));
    const holders = gpuProcesses.map((process) => {
      const busy = (utilization.get(process.pid) ?? 0) > ACTIVE_UTILIZATION_PERCENT;
      const isLlama = /llama-(server|cli)/iu.test(process.name);
      const isOllama = /^ollama(?:_llama_server)?\.exe$/iu.test(process.name);
      const isPython = /^pythonw?\.exe$/iu.test(process.name);
      const isDesktop = /^(?:dwm|firefox|chrome|msedge|msedgewebview2|chatgpt|explorer|fancontrol|ulanzi.?deck|amdrssrcext|textinputhost|startmenuexperiencehost|searchhost|radeonsoftware|system)(?:\.exe)?$/iu.test(process.name);
      const model = isLlama ? modelFromCommandLine(process.commandLine) : null;
      const kind = isLlama ? "llama-server" : isOllama ? "ollama" : isPython ? "python" : isDesktop ? "desktop" : "unknown";
      return {
        id: `pid:${process.pid}`,
        kind,
        label: `${process.name || "Unknown GPU process"} (pid ${process.pid})`,
        model,
        pid: process.pid,
        usedBytes: usageByPid.get(process.pid) ?? null,
        usedBytesSource: usageByPid.has(process.pid) ? ("process-local-usage" as const) : ("unknown" as const),
        activity: busy ? ("active" as const) : ("unknown" as const),
        unloadable: false,
        pinnedReason: isLlama
          ? "llama-server exposes no documented per-model unload API; the server process must not be stopped."
          : isOllama
            ? "Ollama request activity cannot be inferred safely from process utilization; use the Ollama model snapshot and keep the process pinned."
            : isDesktop
              ? "Desktop, browser, or operating-system GPU process; the scheduler does not control or stop it."
              : isPython
                ? "Python GPU worker activity is not fully observable; the scheduler does not stop or unload this process."
                : "No verified unload adapter exists for this GPU process; it remains pinned.",
      } satisfies VramHolder;
    });
    return { holders, notes: metadataNote ? [metadataNote] : [] };
  } catch (error) {
    return {
      holders: [],
      notes: [`Process attribution unavailable: ${error instanceof Error ? error.message : String(error)}`],
    };
  }
}

/** Snapshot of known holders, cached briefly to keep admission fast. */
export async function listVramHolders(force = false): Promise<{ holders: VramHolder[]; notes: string[] }> {
  const now = Date.now();
  if (!force && cache.__vramHolderCache && now - cache.__vramHolderCache.at < CACHE_TTL_MS) {
    return { holders: cache.__vramHolderCache.holders, notes: cache.__vramHolderCache.notes };
  }
  const [ollama, processes] = await Promise.all([readOllamaHolders(), readProcessHolders()]);
  const holders = [...ollama.holders, ...processes.holders];
  const notes = [...ollama.notes, ...processes.notes];
  if (ollama.holders.length && processes.holders.some((holder) => holder.kind === "ollama" && holder.pid !== null)) {
    notes.push("Ollama /api/ps model rows and Windows process rows are separate attribution views and may describe overlapping allocations; do not sum holder sizes.");
  }
  cache.__vramHolderCache = { at: now, holders, notes };
  return { holders, notes };
}

/** Holders that are currently able to release memory without external harm. */
export function unloadableHolders(holders: VramHolder[]): VramHolder[] {
  return holders.filter((holder) => holder.unloadable && holder.kind === "ollama" && holder.activity === "idle");
}
