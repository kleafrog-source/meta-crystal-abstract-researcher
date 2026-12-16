import { NextResponse } from "next/server";
import { createPendingNeedleApproval } from "@/lib/needle/approvals";
import { executeNeedleReadOrPrepare, getNeedleTool, getNeedleToolCatalog, needleSchemas } from "@/lib/needle/tools";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

export async function POST(request: Request) {
  try {
    const body: unknown = await request.json();
    if (!isRecord(body) || body.userApproved !== true || typeof body.toolId !== "string" || !isRecord(body.arguments)) {
      return NextResponse.json({ error: "A manual tool action and valid tool call are required." }, { status: 400 });
    }
    const catalog = getNeedleToolCatalog();
    const tool = getNeedleTool(body.toolId, catalog);
    if (!tool) return NextResponse.json({ error: "Tool is not present in the Needle allowlist." }, { status: 404 });

    if (tool.name === "start_automation_scenario") {
      const parsed = needleSchemas.start_automation_scenario.safeParse(body.arguments);
      if (!parsed.success) return NextResponse.json({ error: parsed.error.issues.map((issue) => issue.message).join("; ") }, { status: 400 });
      const approval = createPendingNeedleApproval(parsed.data);
      return NextResponse.json({
        status: "pending_approval",
        toolId: tool.id,
        commandId: approval.commandId,
        approvalToken: approval.approvalToken,
        arguments: approval.arguments,
        expiresAt: approval.expiresAt,
      }, { status: 202 });
    }

    const result = await executeNeedleReadOrPrepare(tool.name, body.arguments);
    return NextResponse.json({ status: "executed", toolId: tool.id, result });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : String(error) }, { status: 400 });
  }
}
