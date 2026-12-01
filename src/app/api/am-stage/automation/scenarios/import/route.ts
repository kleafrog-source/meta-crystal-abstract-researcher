import { NextResponse } from "next/server";
import { importScenarioPackage, ScenarioPackageImportError } from "@/lib/am-stage-automation/scenarios";

export const runtime = "nodejs";
const MAX_IMPORT_BYTES = 2 * 1024 * 1024;

async function readLimitedBody(request: Request) {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_IMPORT_BYTES) {
      await reader.cancel();
      throw new Response("Scenario package exceeds the 2 MiB import limit.", { status: 413 });
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return new TextDecoder().decode(bytes);
}

export async function POST(request: Request) {
  try {
    const text = await readLimitedBody(request);
    let body: unknown;
    try { body = JSON.parse(text); }
    catch { return NextResponse.json({ error: "The selected file is not valid JSON.", code: "INVALID_JSON" }, { status: 400 }); }
    if (!body || typeof body !== "object" || Array.isArray(body)) return NextResponse.json({ error: "Provide an import mode and scenario package." }, { status: 400 });
    const record = body as Record<string, unknown>;
    if (record.mode !== "single" && record.mode !== "multiple") return NextResponse.json({ error: "Import mode must be 'single' or 'multiple'." }, { status: 400 });
    if (Object.keys(record).some((key) => !["mode", "scenarioPackage"].includes(key))) return NextResponse.json({ error: "Import request contains unsupported fields." }, { status: 400 });
    const result = await importScenarioPackage(record.scenarioPackage, record.mode);
    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    if (error instanceof Response) return NextResponse.json({ error: await error.text(), code: "PACKAGE_TOO_LARGE" }, { status: error.status });
    if (error instanceof ScenarioPackageImportError) return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    return NextResponse.json({ error: "Scenario import failed." }, { status: 500 });
  }
}
