import { beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { getActiveProvider, saveLLMSettings, DEFAULT_LLM_SETTINGS } from "./factory";

vi.mock("@/lib/db", () => ({ db: { setting: { findUnique: vi.fn(), upsert: vi.fn() } } }));

const storedSettings = vi.mocked(db.setting.findUnique);

describe("active text provider settings", () => {
  beforeEach(() => vi.clearAllMocks());

  it("keeps the selected Ollama model for Ollama", async () => {
    storedSettings.mockResolvedValue({ key: "llm_settings_v1", value: JSON.stringify({ provider: "ollama", chatModel: "hermes3-strict-json:latest" }) } as never);
    const { provider, settings } = await getActiveProvider();
    expect(provider.id).toBe("ollama");
    expect(settings.chatModel).toBe("hermes3-strict-json:latest");
  });

  it("uses FreeLLMAPI Auto instead of the saved Ollama model", async () => {
    storedSettings.mockResolvedValue({ key: "llm_settings_v1", value: JSON.stringify({ provider: "freellmapi", chatModel: "hermes3-strict-json:latest", freeLLMApiModel: "auto" }) } as never);
    const { provider, settings } = await getActiveProvider();
    expect(provider.id).toBe("freellmapi");
    expect(settings.chatModel).toBe("auto");
  });

  it("uses an explicitly selected FreeLLMAPI model", async () => {
    storedSettings.mockResolvedValue({ key: "llm_settings_v1", value: JSON.stringify({ provider: "freellmapi", chatModel: "hermes3-strict-json:latest", freeLLMApiModel: "gemini-2.5-flash" }) } as never);
    const { provider, settings } = await getActiveProvider();
    expect(provider.id).toBe("freellmapi");
    expect(settings.chatModel).toBe("gemini-2.5-flash");
  });

  it("restores Atomic Chat as a distinct text provider and keeps the selected agent model", async () => {
    storedSettings.mockResolvedValue({ key: "llm_settings_v1", value: JSON.stringify({ provider: "atomic-chat", atomicAgentModel: "qwen-small", atomicEmbeddingModel: "embedding-x", embedModel: "existing-ollama-embed" }) } as never);
    const { provider, settings } = await getActiveProvider();
    expect(provider.id).toBe("atomic-chat");
    expect(settings.chatModel).toBe("qwen-small");
    expect(settings.embedModel).toBe("existing-ollama-embed");
    expect(settings.atomicEmbeddingModel).toBe("embedding-x");
  });

  it("persists the three independent Atomic role selections without a secret field", async () => {
    const settings = { ...DEFAULT_LLM_SETTINGS, atomicEmbeddingModel: "embed-local", atomicDecisionModel: "laya-multilingual", atomicAgentModel: "qwen-local" };
    await saveLLMSettings(settings);
    const input = vi.mocked(db.setting.upsert).mock.calls[0]?.[0] as { create: { value: string } };
    const payload = JSON.parse(input.create.value) as Record<string, unknown>;
    expect(payload).toMatchObject({ atomicEmbeddingModel: "embed-local", atomicDecisionModel: "laya-multilingual", atomicAgentModel: "qwen-local" });
    expect(payload).not.toHaveProperty("atomicChatApiKey");
  });
});
