import { NextResponse } from "next/server";

export function jsonOk(data: unknown, init?: ResponseInit): NextResponse {
  return NextResponse.json(data, {
    ...init,
    headers: {
      "cache-control": "no-store",
      ...(init?.headers ?? {}),
    },
  });
}

export function jsonError(message: string, status = 400): NextResponse {
  return NextResponse.json({ error: message }, { status, headers: { "cache-control": "no-store" } });
}

export function intParam(value: string | null, fallback: number, min: number, max: number): number {
  if (!value) return fallback;
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

export function textResponse(
  body: string,
  options: { contentType?: string; fileName?: string; download?: boolean } = {},
): NextResponse {
  const headers: Record<string, string> = {
    "cache-control": "no-store",
    "content-type": `${options.contentType ?? "text/plain; charset=utf-8"}`,
  };
  if (options.fileName) {
    const disposition = options.download ? "attachment" : "inline";
    headers["content-disposition"] = `${disposition}; filename*=UTF-8''${encodeURIComponent(options.fileName)}`;
  }
  return new NextResponse(body, { status: 200, headers });
}
