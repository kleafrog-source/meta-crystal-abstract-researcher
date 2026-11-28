import { describe, expect, it } from "vitest";
import { DEFAULT_CAPABILITY_REGISTRY, normalizeCapabilityRegistry } from "./capability-registry";

describe("Atomic capability slots", () => {
  it("adds Atomic roles without changing existing mappings and preserves chosen alias/glyph", () => {
    const registry = normalizeCapabilityRegistry({ modelSlots: {
      ...DEFAULT_CAPABILITY_REGISTRY.modelSlots,
      atomicEmbedding: { modelId: "embed-x", shortName: "mine", glyph: "ME", provider: "atomic-chat", enabled: true },
    }, capabilities: DEFAULT_CAPABILITY_REGISTRY.capabilities });
    expect(registry.capabilities["text.qwen.resolved"]?.modelSlot).toBe("textEmbedding");
    expect(registry.modelSlots.atomicEmbedding).toMatchObject({ shortName: "mine", glyph: "ME", modelId: "embed-x" });
    expect(registry.capabilities["atomic.embedding"]?.modelSlot).toBe("atomicEmbedding");
  });
  it("preserves additional capability definitions", () => {
    const registry = normalizeCapabilityRegistry({ ...DEFAULT_CAPABILITY_REGISTRY, capabilities: { ...DEFAULT_CAPABILITY_REGISTRY.capabilities, "user.custom": { enabled: true, modelSlot: "textLlm" } } });
    expect(registry.capabilities["user.custom"]).toEqual({ enabled: true, modelSlot: "textLlm" });
  });
  it("fills blank Atomic alias and glyph from defaults", () => {
    const registry = normalizeCapabilityRegistry({ ...DEFAULT_CAPABILITY_REGISTRY, modelSlots: { ...DEFAULT_CAPABILITY_REGISTRY.modelSlots, atomicAgent: { ...DEFAULT_CAPABILITY_REGISTRY.modelSlots.atomicAgent, shortName: "", glyph: "" } } });
    expect(registry.modelSlots.atomicAgent.shortName).toBe("atomic-agent");
    expect(registry.modelSlots.atomicAgent.glyph).toMatch(/^[A-Z0-9]{1,3}$/);
  });
});
