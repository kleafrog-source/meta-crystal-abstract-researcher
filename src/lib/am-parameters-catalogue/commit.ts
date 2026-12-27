import { promises as fs } from "node:fs";
import { GENESIS_LIBRARY_MANIFEST_PATH, GENESIS_LIBRARY_PATH, readGenesisLibrary, readGenesisLibraryManifest } from "@/lib/combinatorial-genesis/library";
import { cleanPublishedParameter } from "@/lib/combinatorial-genesis/parameter-schema";
import { replaceCatalogueFiles } from "@/lib/combinatorial-genesis/catalogue-persistence";
import { GENESIS_EXCLUDED_PATH, readExcludedRegistry } from "@/lib/combinatorial-genesis/registry";
import { HISTORY_DIR, TOMBSTONES_PATH, readCatalogueRevision, readCatalogueState, readQueue, withCatalogueLock, writeCatalogueState, writeQueue } from "./catalogue";

export async function commitCatalogueQueue(ids: string[]) {
  return withCatalogueLock(async () => {
    const queue = await readQueue(); const selectedIds = new Set(ids);
    const selected = queue.items.filter((item) => selectedIds.has(item.id) && (item.status === "pending" || item.status === "applying" || item.status === "failed"));
    if (!selected.length) throw new Error("Нет выбранных изменений для commit.");
    const state = await readCatalogueState(); if (state.job.running) throw new Error("Пересборка каталога уже выполняется.");
    for (const item of selected) item.status = "applying";
    await writeQueue(queue);
    const library = await readGenesisLibrary(); const byName = new Map(library.map((row) => [row.technical_name, row]));
    for (const item of selected) { if (item.operation === "delete") byName.delete(item.technical_name); else if (item.payload) byName.set(item.technical_name, cleanPublishedParameter(item.payload as unknown as Record<string, unknown>) as typeof item.payload); }
    const nextLibrary = [...byName.values()]; const serialized = `${JSON.stringify(nextLibrary, null, 2)}\n`;
    let tombstoneNames = new Set<string>();
    try {
      const stored = JSON.parse(await fs.readFile(TOMBSTONES_PATH, "utf8")) as unknown;
      if (Array.isArray(stored)) tombstoneNames = new Set(stored.filter((name): name is string => typeof name === "string"));
      else if (stored && typeof stored === "object" && Array.isArray((stored as { technical_names?: unknown }).technical_names)) tombstoneNames = new Set((stored as { technical_names: unknown[] }).technical_names.filter((name): name is string => typeof name === "string"));
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    for (const item of selected) { if (item.operation === "delete") tombstoneNames.add(item.technical_name); else tombstoneNames.delete(item.technical_name); }
    const manifest = await readGenesisLibraryManifest(); const now = new Date().toISOString();
    await fs.mkdir(HISTORY_DIR, { recursive: true });
    const backupName = `parameters-${now.replace(/[:.]/g, "-")}.json`;
    await fs.copyFile(GENESIS_LIBRARY_PATH, `${HISTORY_DIR}/${backupName}`);
    const legacyRegistry = await readExcludedRegistry();
    const purgedRegistry = { ...legacyRegistry, updated_at: now, entries: legacyRegistry.entries.filter((entry) => !tombstoneNames.has(entry.technical_name) && nextLibrary.some((row) => row.technical_name === entry.technical_name)) };
    const registryBackup = `excluded-${now.replace(/[:.]/g, "-")}.json`;
    await fs.copyFile(GENESIS_EXCLUDED_PATH, `${HISTORY_DIR}/${registryBackup}`).catch((error: NodeJS.ErrnoException) => { if (error.code !== "ENOENT") throw error; });
    const tombstonesBackup = `catalogue-deleted-${now.replace(/[:.]/g, "-")}.json`;
    await fs.copyFile(TOMBSTONES_PATH, `${HISTORY_DIR}/${tombstonesBackup}`).catch((error: NodeJS.ErrnoException) => { if (error.code !== "ENOENT") throw error; });
    const packageIdsToMarkPublished = new Set<string>();
    const selectedByPackage = new Map<string, typeof selected>();
    for (const item of selected) {
      if (!item.package_id) continue;
      const group = selectedByPackage.get(item.package_id) ?? [];
      group.push(item);
      selectedByPackage.set(item.package_id, group);
    }
    for (const [packageId, packageItems] of selectedByPackage) {
      const expectedCount = packageItems[0]?.package_item_count;
      const queuedCount = queue.items.filter((item) => item.package_id === packageId).length;
      if (expectedCount && packageItems.length === expectedCount && queuedCount === expectedCount) {
        packageIdsToMarkPublished.add(packageId);
      }
    }
    const publishedPackageIds = new Set(manifest.published_package_ids ?? []);
    for (const packageId of packageIdsToMarkPublished) publishedPackageIds.add(packageId);
    await replaceCatalogueFiles({
      "library/parameters.json": serialized,
      "library/manifest.json": `${JSON.stringify({ ...manifest, updated_at: now, parameter_count: nextLibrary.length, published_package_ids: [...publishedPackageIds] }, null, 2)}\n`,
      "library/catalogue-deleted.json": `${JSON.stringify([...tombstoneNames].sort(), null, 2)}\n`,
      "registry/excluded.json": `${JSON.stringify(purgedRegistry, null, 2)}\n`,
    });
    const revision = await readCatalogueRevision();
    const fresh = await readCatalogueState(); fresh.revision = revision; fresh.indexes_dirty = true; fresh.last_commit_at = now;
    fresh.last_commit_counts = { added: selected.filter((item) => item.operation === "add").length, updated: selected.filter((item) => item.operation === "update").length, deleted: selected.filter((item) => item.operation === "delete").length };
    await writeCatalogueState(fresh);
    return { changed: selected.length, count: nextLibrary.length, queue_ids: selected.map((item) => item.id), backup: backupName, registry_backup: registryBackup, tombstones_backup: tombstonesBackup };
  });
}

export async function finishCatalogueQueue(ids: string[], error?: string): Promise<void> {
  const selected = new Set(ids); const queue = await readQueue();
  queue.items = queue.items.map((item) => selected.has(item.id) && item.status === "applying" ? error ? { ...item, status: "failed", error } : { ...item, status: "done", error: undefined } : item);
  await writeQueue(queue);
}
