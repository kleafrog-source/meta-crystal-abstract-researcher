import { randomUUID } from "node:crypto";

export type PendingNeedleApproval = {
  toolId: "app:start_automation_scenario";
  commandId: string;
  approvalToken: string;
  arguments: Record<string, unknown>;
  expiresAt: number;
};

const APPROVAL_TTL_MS = 5 * 60_000;
const state = globalThis as typeof globalThis & { __needlePendingApprovals?: Map<string, PendingNeedleApproval> };
const pending = state.__needlePendingApprovals ?? (state.__needlePendingApprovals = new Map());

export function createPendingNeedleApproval(args: Record<string, unknown>): PendingNeedleApproval {
  const approvalToken = randomUUID();
  const item: PendingNeedleApproval = {
    toolId: "app:start_automation_scenario",
    commandId: `needle:${randomUUID()}`,
    approvalToken,
    arguments: structuredClone(args),
    expiresAt: Date.now() + APPROVAL_TTL_MS,
  };
  pending.set(approvalToken, item);
  return structuredClone(item);
}

export function consumePendingNeedleApproval(input: {
  toolId: unknown;
  commandId: unknown;
  approvalToken: unknown;
  arguments: unknown;
}): PendingNeedleApproval | null {
  if (typeof input.approvalToken !== "string") return null;
  const item = pending.get(input.approvalToken);
  if (!item) return null;
  // Consume on every confirmation attempt: tokens are single-use, including mismatches.
  pending.delete(input.approvalToken);
  if (item.expiresAt < Date.now() || input.toolId !== item.toolId || input.commandId !== item.commandId) return null;
  if (canonicalJson(input.arguments) !== canonicalJson(item.arguments)) return null;
  return structuredClone(item);
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)).map(([key, child]) => `${JSON.stringify(key)}:${canonicalJson(child)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

export function clearPendingNeedleApprovalsForTests() { pending.clear(); }
