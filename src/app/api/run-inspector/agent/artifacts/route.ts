import { agentArtifactRecord } from "@/lib/run-inspector/agent";
import { enrichMeta, getCatalog } from "@/lib/run-inspector/catalog";
import { getDoc } from "@/lib/run-inspector/doc";
import { intParam, jsonOk } from "@/lib/run-inspector/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const run = url.searchParams.get("run");
  const kind = url.searchParams.get("kind");
  const validity = url.searchParams.get("validity");
  const query = (url.searchParams.get("q") ?? "").trim().toLowerCase();
  const limit = intParam(url.searchParams.get("limit"), 50, 1, 200);

  const catalog = await getCatalog();
  let items = catalog.artifacts;
  if (run) items = items.filter((item) => item.runId === run);
  if (kind) items = items.filter((item) => item.kind === kind);
  if (validity) items = items.filter((item) => item.validity === validity);
  if (query) {
    items = items.filter((item) =>
      [item.kind, item.actionId, item.bankId, item.descriptionBrief, item.id]
        .filter(Boolean)
        .some((value) => (value as string).toLowerCase().includes(query)),
    );
  }

  const page = items.slice(0, limit).map((item) => {
    try { return agentArtifactRecord(enrichMeta(item, getDoc(item))); }
    catch { return agentArtifactRecord(item); }
  });
  return jsonOk({
    contract: "run-inspector.agent/v1",
    matched: items.length,
    returned: page.length,
    truncated: items.length > page.length,
    artifacts: page,
  });
}
