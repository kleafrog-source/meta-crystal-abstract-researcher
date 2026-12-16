/**
 * Bounded, read-only Windows probes used by the VRAM scheduler.
 *
 * Every helper here only reads counters or process metadata. Nothing in this
 * module stops, unloads, or reconfigures a process or service.
 */

import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const PS_TIMEOUT_MS = 8_000;

export interface GpuProcessUsage {
  pid: number;
  localBytes: number;
}

export interface ModelProcess {
  pid: number;
  name: string;
  commandLine: string;
}

async function runPowerShell(script: string): Promise<string> {
  if (process.platform !== "win32") throw new Error("Windows-only probe");
  const { stdout } = await execFileAsync(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script],
    { timeout: PS_TIMEOUT_MS, windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
  );
  return stdout;
}

/**
 * Per-process GPU local (VRAM) usage in bytes.
 *
 * `GPU Process Memory\Local Usage` is the counter that matched adapter-level
 * usage most closely during the TASK 4 investigation; per-process
 * `Dedicated Usage` double-counts and must not be summed.
 */
export async function readGpuProcessUsage(): Promise<GpuProcessUsage[]> {
  const script = [
    "$ErrorActionPreference='SilentlyContinue'",
    "$samples=(Get-Counter '\\GPU Process Memory(*)\\Local Usage').CounterSamples",
    "$samples | ForEach-Object { if ($_.InstanceName -match '^pid_(\\d+)') { \"{0} {1}\" -f $Matches[1], $_.CookedValue } }",
  ].join("; ");
  const stdout = await runPowerShell(script);
  const usage = new Map<number, number>();
  for (const line of stdout.split(/\r?\n/u)) {
    const match = /^(\d+)\s+([\d.eE+-]+)$/u.exec(line.trim());
    if (!match) continue;
    const pid = Number(match[1]);
    const bytes = Number(match[2]);
    if (!Number.isInteger(pid) || !Number.isFinite(bytes)) continue;
    usage.set(pid, (usage.get(pid) ?? 0) + bytes);
  }
  return [...usage].map(([pid, localBytes]) => ({ pid, localBytes }));
}

/** Model-serving processes that may hold VRAM. Read-only process metadata. */
export async function readModelProcesses(): Promise<ModelProcess[]> {
  const script = [
    "$ErrorActionPreference='SilentlyContinue';",
    "Get-CimInstance Win32_Process -Filter \"Name='llama-server.exe' OR Name='llama-cli.exe' OR Name='ollama.exe' OR Name='ollama_llama_server.exe'\" |",
    "Select-Object ProcessId,Name,CommandLine | ConvertTo-Json -Compress",
  ].join(" ");
  const stdout = (await runPowerShell(script)).trim();
  if (!stdout) return [];
  const parsed = JSON.parse(stdout) as unknown;
  const rows = Array.isArray(parsed) ? parsed : [parsed];
  return rows.flatMap((row) => {
    const record = row as { ProcessId?: unknown; Name?: unknown; CommandLine?: unknown };
    const pid = Number(record.ProcessId);
    if (!Number.isInteger(pid)) return [];
    return [{
      pid,
      name: String(record.Name ?? ""),
      commandLine: String(record.CommandLine ?? ""),
    }];
  });
}

/** Process metadata for the PIDs returned by `GPU Process Memory\Local Usage`. */
export async function readGpuProcessMetadata(pids: number[]): Promise<ModelProcess[]> {
  const ids = [...new Set(pids.filter((pid) => Number.isInteger(pid) && pid > 0))];
  if (!ids.length) return [];
  const script = [
    "$ErrorActionPreference='SilentlyContinue';",
    `$ids=@(${ids.join(",")});`,
    "Get-CimInstance Win32_Process | Where-Object { $ids -contains [int]$_.ProcessId } |",
    "Select-Object ProcessId,Name,CommandLine | ConvertTo-Json -Compress",
  ].join(" ");
  const stdout = (await runPowerShell(script)).trim();
  if (!stdout) return [];
  const parsed = JSON.parse(stdout) as unknown;
  const rows = Array.isArray(parsed) ? parsed : [parsed];
  return rows.flatMap((row) => {
    const record = row as { ProcessId?: unknown; Name?: unknown; CommandLine?: unknown };
    const pid = Number(record.ProcessId);
    if (!Number.isInteger(pid) || pid <= 0) return [];
    return [{ pid, name: String(record.Name ?? ""), commandLine: String(record.CommandLine ?? "") }];
  });
}

/** Extract `-m <path>` / `-a <alias>` style model identifiers from a command line. */
export function modelFromCommandLine(commandLine: string): string | null {
  const alias = /(?:^|\s)-a\s+"?([^"\s]+)"?/u.exec(commandLine);
  if (alias?.[1]) return alias[1];
  const model = /(?:^|\s)-m\s+"?([^"]+?)"?(?:\s|$)/u.exec(commandLine);
  if (model?.[1]) return model[1].split(/[\\/]/u).pop() ?? model[1];
  return null;
}

/**
 * Peak GPU engine utilization per PID over a one-second window.
 *
 * A high value proves the process is computing, so it must not be unloaded. A
 * low value does **not** prove the process is idle — a request may be queued or
 * between kernels — so callers must treat "no signal" as unknown, never as idle.
 */
export async function readGpuEngineUtilization(): Promise<Map<number, number>> {
  if (process.platform !== "win32") return new Map();
  const script = [
    "$ErrorActionPreference='SilentlyContinue';",
    "(Get-Counter '\\GPU Engine(*)\\Utilization Percentage' -SampleInterval 1 -MaxSamples 1).CounterSamples |",
    "ForEach-Object { if ($_.InstanceName -match '^pid_(\\d+)') { \"{0} {1}\" -f $Matches[1], $_.CookedValue } }",
  ].join(" ");
  const stdout = await runPowerShell(script);
  const peak = new Map<number, number>();
  for (const line of stdout.split(/\r?\n/u)) {
    const match = /^(\d+)\s+([\d.eE+-]+)$/u.exec(line.trim());
    if (!match) continue;
    const pid = Number(match[1]);
    const value = Number(match[2]);
    if (!Number.isInteger(pid) || !Number.isFinite(value)) continue;
    peak.set(pid, Math.max(peak.get(pid) ?? 0, value));
  }
  return peak;
}
