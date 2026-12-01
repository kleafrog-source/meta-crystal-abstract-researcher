import { agentRunRecord } from "@/lib/run-inspector/agent";
import { getCatalog } from "@/lib/run-inspector/catalog";
import { intParam, jsonOk } from "@/lib/run-inspector/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const limit = intParam(url.searchParams.get("limit"), 50, 1, 500);
  const catalog = await getCatalog();
  const runs = catalog.runs.slice(0, limit).map(agentRunRecord);
  return jsonOk({
    contract: "run-inspector.agent/v1",
    root: catalog.root,
    total: catalog.runs.length,
    returned: runs.length,
    runs,
  });
}
