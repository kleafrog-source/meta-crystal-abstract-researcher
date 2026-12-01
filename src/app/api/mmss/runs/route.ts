import { featureDisabledResponse } from "@/lib/feature-disabled";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  return featureDisabledResponse('ire');
}
