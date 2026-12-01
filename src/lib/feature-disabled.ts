import { NextResponse } from "next/server";

export function featureDisabledResponse(sectionId: string) {
  return NextResponse.json(
    {
      ok: false,
      code: "FEATURE_DISABLED",
      sectionId,
      message: `The ${sectionId} section is temporarily disabled.`,
    },
    { status: 410 },
  );
}
