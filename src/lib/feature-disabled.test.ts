import { describe, expect, it } from "vitest";

const routes = [
  { path: '../app/api/mmss/eval/route', sectionId: 'ire', load: () => import('../app/api/mmss/eval/route') },
  { path: '../app/api/mmss/ingest/route', sectionId: 'ire', load: () => import('../app/api/mmss/ingest/route') },
  { path: '../app/api/mmss/report/route', sectionId: 'ire', load: () => import('../app/api/mmss/report/route') },
  { path: '../app/api/mmss/retrain/route', sectionId: 'ire', load: () => import('../app/api/mmss/retrain/route') },
  { path: '../app/api/mmss/runs/route', sectionId: 'ire', load: () => import('../app/api/mmss/runs/route') },
  { path: '../app/api/mmss/status/route', sectionId: 'ire', load: () => import('../app/api/mmss/status/route') },
] as const;

describe("temporarily disabled API routes", () => {
  it("keeps the remaining reviewed route set registered as stubs", () => {
    expect(routes).toHaveLength(6);
  });

  it.each(routes)("returns FEATURE_DISABLED from $path", async ({ sectionId, load }) => {
    const route = await load();
    const handlers = Object.entries(route).filter(([name, value]) =>
      ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "HEAD"].includes(name) && typeof value === "function",
    );
    expect(handlers.length).toBeGreaterThan(0);

    for (const [, handler] of handlers) {
      const response = await (handler as () => Promise<Response>)();
      expect(response.status).toBe(410);
      expect(await response.json()).toMatchObject({
        ok: false,
        code: "FEATURE_DISABLED",
        sectionId,
      });
    }
  });
});
