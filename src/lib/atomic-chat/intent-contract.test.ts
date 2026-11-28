import { describe, expect, it } from "vitest";
import { parseAtomicIntentDecision } from "./intent-contract";

describe("Atomic intent contract", () => {
  it("accepts only a known intent with required run id", () => {
    expect(parseAtomicIntentDecision({ intent_id: "automation.export_run_results", confidence: 0.9, params: { run_id: "run-1" } })).toMatchObject({ status: "accepted" });
  });
  it("rejects unknown, ambiguous, and incomplete decisions", () => {
    expect(parseAtomicIntentDecision({ intent_id: "shell.execute", confidence: 1, params: {} }).status).toBe("unsupported");
    expect(parseAtomicIntentDecision({ intent_id: "automation.export_run_results", confidence: 0.2, params: { run_id: "r" } }).status).toBe("clarify");
    expect(parseAtomicIntentDecision({ intent_id: "automation.export_run_results", confidence: 0.9, params: {} }).status).toBe("missing_input");
  });
});
