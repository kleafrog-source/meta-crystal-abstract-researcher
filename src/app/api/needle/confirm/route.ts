import { NextResponse } from "next/server";
import { startAutomation } from "@/lib/am-stage-automation/executor";
import { consumePendingNeedleApproval } from "@/lib/needle/approvals";
import { needleSchemas } from "@/lib/needle/tools";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const body: unknown = await request.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) return NextResponse.json({ error: "Invalid confirmation payload." }, { status: 400 });
    const payload = body as Record<string, unknown>;
    if (payload.userConfirmed !== true) return NextResponse.json({ error: "Explicit human confirmation is required." }, { status: 403 });
    const parsed = needleSchemas.start_automation_scenario.safeParse(payload.arguments);
    if (!parsed.success) return NextResponse.json({ error: "Confirmation arguments are invalid." }, { status: 400 });
    const approval = consumePendingNeedleApproval({ toolId: payload.toolId, commandId: payload.commandId, approvalToken: payload.approvalToken, arguments: parsed.data });
    if (!approval) return NextResponse.json({ error: "Approval is missing, expired, already used, or does not match the confirmed arguments." }, { status: 409 });
    const run = await startAutomation({
      commandId: approval.commandId,
      scenarioId: parsed.data.scenarioId,
      inputs: parsed.data.inputs,
      overrides: parsed.data.overrides,
      title: `Needle: ${parsed.data.scenarioId}`,
    });
    if (!run) return NextResponse.json({ error: "Automation did not return a persisted Run record. Check Automation before retrying." }, { status: 502 });
    return NextResponse.json({ status: "started", runId: run.id, runStatus: run.status, scenarioId: run.scenarioId, title: run.title });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : String(error) }, { status: 400 });
  }
}
