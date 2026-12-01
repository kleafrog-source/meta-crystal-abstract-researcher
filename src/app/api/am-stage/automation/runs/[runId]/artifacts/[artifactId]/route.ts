import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { readRunArtifact } from "@/lib/am-stage-automation/storage";

export const runtime = "nodejs";

type Context = { params: Promise<{ runId: string; artifactId: string }> };
const SAFE_ID = /^[a-zA-Z0-9_-]{1,100}$/u;
const SECRET_KEY = /api.?key|secret|authorization|bearer|access.?token|refresh.?token/iu;

function redact(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redact);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, item]) => [key, SECRET_KEY.test(key) ? "[redacted]" : redact(item)]));
}

export async function GET(_request: Request, context: Context) {
  try {
    const { runId, artifactId } = await context.params;
    if (!SAFE_ID.test(runId) || !SAFE_ID.test(artifactId)) return NextResponse.json({ error: "Invalid run or artifact id." }, { status: 400 });
    const artifact = await db.automationArtifact.findFirst({
      where: { id: artifactId, runId },
      select: { id: true, runId: true, kind: true, actionId: true, createdAt: true, payloadRef: true },
    });
    if (!artifact) return NextResponse.json({ error: "Artifact not found for this Run." }, { status: 404 });
    const payload = await readRunArtifact(artifact.payloadRef) as Record<string, unknown> | null;
    const isFlowmusicTimeline = artifact.kind === "flowmusic-timeline" && payload?.data && typeof payload.data === "object";
    const output = redact(isFlowmusicTimeline ? payload.data : { artifact: { id: artifact.id, runId: artifact.runId, kind: artifact.kind, actionId: artifact.actionId, createdAt: artifact.createdAt }, payload });
    const filename = isFlowmusicTimeline ? `flowmusic-timeline-${artifact.id}.json` : `artifact-${artifact.id}.json`;
    return new Response(JSON.stringify(output, null, 2), {
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `inline; filename="${filename}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : String(error) }, { status: 404 });
  }
}
