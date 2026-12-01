import { afterEach, describe, expect, it, vi } from "vitest";
import { promises as fs } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";

const dbMocks = vi.hoisted(() => ({ findUnique: vi.fn(), create: vi.fn(), update: vi.fn() }));
vi.mock("@/lib/db", () => ({ db: { automationAsset: dbMocks } }));

import { automationRoot, saveAudioAsset } from "./storage";

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => fs.rm(directory, { recursive: true, force: true })));
  vi.clearAllMocks();
});

describe("audio asset content-addressed reuse", () => {
  it("restores a missing stored file when the same content hash already exists", async () => {
    const id = `audio-repair-${randomUUID()}`;
    const storageRef = `assets/${id}/audio.bin`;
    const directory = path.join(automationRoot(), "assets", id);
    directories.push(directory);
    const bytes = Buffer.from("known audio bytes");
    const existing = {
      id,
      kind: "audio",
      contentHash: "unused-by-mock",
      storageRef,
      originalFilename: "source.wav",
      mimeType: "audio/wav",
      sizeBytes: bytes.length,
      durationSeconds: null,
      availabilityStatus: "missing",
    };
    dbMocks.findUnique.mockResolvedValue(existing);
    dbMocks.update.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ ...existing, ...data }));

    const result = await saveAudioAsset({ bytes, filename: "source.wav", mimeType: "audio/wav" });

    expect(await fs.readFile(path.join(directory, "audio.bin"))).toEqual(bytes);
    expect(dbMocks.update).toHaveBeenCalledWith({ where: { id }, data: { availabilityStatus: "available" } });
    expect(result).toMatchObject({ id, filename: "source.wav", availability: "available" });
    expect(dbMocks.create).not.toHaveBeenCalled();
  });
});
