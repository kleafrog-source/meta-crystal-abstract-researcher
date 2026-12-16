/** Adapter-level Windows GPU memory counters (read-only). */

import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const PS_TIMEOUT_MS = 8_000;

export interface GpuAdapterUsage {
  dedicatedBytes: number;
  sharedBytes: number;
}

/** Sum adapter `Dedicated Usage` / `Shared Usage`, skipping virtual adapters. */
export async function readGpuAdapterUsage(): Promise<GpuAdapterUsage | null> {
  if (process.platform !== "win32") return null;
  const script = [
    "$ErrorActionPreference='SilentlyContinue'",
    "$d=0.0; $s=0.0",
    "(Get-Counter '\\GPU Adapter Memory(*)\\Dedicated Usage').CounterSamples | ForEach-Object { if ($_.InstanceName -notmatch '0x00014a21') { $d += [double]$_.CookedValue } }",
    "(Get-Counter '\\GPU Adapter Memory(*)\\Shared Usage').CounterSamples | ForEach-Object { if ($_.InstanceName -notmatch '0x00014a21') { $s += [double]$_.CookedValue } }",
    "\"{0} {1}\" -f $d, $s",
  ].join("; ");
  const { stdout } = await execFileAsync(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script],
    { timeout: PS_TIMEOUT_MS, windowsHide: true, maxBuffer: 1024 * 1024 },
  );
  const match = /^([\d.eE+-]+)\s+([\d.eE+-]+)$/u.exec(stdout.trim());
  if (!match) return null;
  const dedicatedBytes = Number(match[1]);
  const sharedBytes = Number(match[2]);
  if (!Number.isFinite(dedicatedBytes) || !Number.isFinite(sharedBytes)) return null;
  return { dedicatedBytes, sharedBytes };
}
