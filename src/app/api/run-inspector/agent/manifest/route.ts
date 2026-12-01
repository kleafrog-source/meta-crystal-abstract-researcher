import { buildAgentManifest } from "@/lib/run-inspector/agent";
import { getCatalog } from "@/lib/run-inspector/catalog";
import { jsonOk } from "@/lib/run-inspector/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  const catalog = await getCatalog();
  return jsonOk(buildAgentManifest(catalog));
}
