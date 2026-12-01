import { beforeEach, describe, expect, it, vi } from "vitest";

const { searchManifestEmbeddings } = vi.hoisted(() => ({
  searchManifestEmbeddings: vi.fn(),
}));

vi.mock("@/lib/manifestation", () => ({ searchManifestEmbeddings }));

import { POST } from "./route";

describe("POST /api/manifest/embeddings/search", () => {
  beforeEach(() => searchManifestEmbeddings.mockReset());

  it("rejects an empty query before invoking the search runtime", async () => {
    const response = await POST(new Request("http://localhost/api/manifest/embeddings/search", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    }));

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ ok: false, error: "query is required" });
    expect(searchManifestEmbeddings).not.toHaveBeenCalled();
  });
});
