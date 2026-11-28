import type { LLMChatOptions, LLMChatResult, LLMChatStreamChunk, LLMMessage, LLMModelInfo, LLMProvider } from "@/lib/llm/types";
import { OllamaProvider } from "@/lib/llm/ollama";

export function safeApiError(status: number, _body?: string, service = "Atomic Chat", keyHint = "ATOMIC_CHAT_API_KEY"): string {
  if (status === 401 || status === 403) return `${service} authorization failed (HTTP ${status}). Check ${keyHint} in the server environment.`;
  return `${service} API returned HTTP ${status}`;
}

export function isAllowedLocalBaseUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) && ["127.0.0.1", "localhost", "::1"].includes(url.hostname) && !url.username && !url.password;
  } catch { return false; }
}

/** Choose credentials based on whether Decision and Atomic Chat share an endpoint. */
export function decisionApiKeyForEndpoint(decisionBaseUrl: string, atomicBaseUrl = process.env.ATOMIC_CHAT_BASE_URL?.trim() || "http://127.0.0.1:1337/v1"): string {
  const normalize = (value: string) => value.trim().replace(/\/+$/, "").toLowerCase();
  const atomicKey = process.env.ATOMIC_CHAT_API_KEY?.trim() || "";
  const layaKey = process.env.LAYA_DECISION_API_KEY?.trim() || "";
  return normalize(decisionBaseUrl) === normalize(atomicBaseUrl) ? atomicKey || layaKey : layaKey || atomicKey;
}

export class AtomicChatClient {
  readonly baseUrl: string;
  constructor(baseUrl = process.env.ATOMIC_CHAT_BASE_URL?.trim() || "http://127.0.0.1:1337/v1", private readonly apiKey = process.env.ATOMIC_CHAT_API_KEY?.trim() || "") {
    if (!isAllowedLocalBaseUrl(baseUrl)) throw new Error("Atomic Chat endpoint must be a local HTTP(S) address");
    this.baseUrl = baseUrl.replace(/\/+$/, "");
  }

  headers(): HeadersInit { return { "Content-Type": "application/json", ...(this.apiKey ? { Authorization: `Bearer ${this.apiKey}` } : {}) }; }
  private async response(path: string, init?: RequestInit): Promise<Response> {
    const response = await fetch(`${this.baseUrl}${path}`, { ...init, headers: { ...this.headers(), ...init?.headers }, signal: init?.signal ?? AbortSignal.timeout(8000) });
    if (!response.ok) throw new Error(safeApiError(response.status, await response.text().catch(() => "")));
    return response;
  }
  async listModels(): Promise<LLMModelInfo[]> {
    const data = await (await this.response("/models")).json() as { data?: Array<{ id?: string; name?: string; owned_by?: unknown; tags?: unknown; capabilities?: unknown; architecture?: { input_modalities?: unknown; output_modalities?: unknown } }> };
    return (data.data ?? []).filter((row): row is { id: string; name?: string; owned_by?: string; tags?: string[]; capabilities?: string[]; architecture?: { input_modalities?: string[]; output_modalities?: string[] } } => typeof row.id === "string").map(({ id, name, owned_by, tags, capabilities, architecture }) => ({ id, name: name ?? id,
      ...(typeof owned_by === "string" ? { ownedBy: owned_by } : {}),
      ...(Array.isArray(tags) && tags.every((value) => typeof value === "string") ? { local: tags.includes("local") } : {}),
      ...(Array.isArray(capabilities) && capabilities.every((value) => typeof value === "string") ? { capabilities } : {}),
      ...(architecture && Array.isArray(architecture.input_modalities) && architecture.input_modalities.every((value) => typeof value === "string") ? { inputModalities: architecture.input_modalities } : {}),
      ...(architecture && Array.isArray(architecture.output_modalities) && architecture.output_modalities.every((value) => typeof value === "string") ? { outputModalities: architecture.output_modalities } : {}),
    }));
  }
  async embed(text: string, model: string): Promise<number[]> {
    const data = await (await this.response("/embeddings", { method: "POST", body: JSON.stringify({ model, input: text }) })).json() as { data?: Array<{ embedding?: unknown }> };
    const vector = data.data?.[0]?.embedding;
    if (!Array.isArray(vector) || vector.some((n) => typeof n !== "number" || !Number.isFinite(n))) throw new Error("Atomic Chat returned an invalid embedding response");
    return vector as number[];
  }
}

export class AtomicChatProvider implements LLMProvider {
  readonly id = "atomic-chat" as const;
  readonly displayName = "Atomic Chat llama.cpp";
  private readonly client: AtomicChatClient;
  constructor(baseUrl: string, private readonly defaultModel: string, apiKey = process.env.ATOMIC_CHAT_API_KEY?.trim() || "", private readonly embedModel = "") { this.client = new AtomicChatClient(baseUrl, apiKey); }
  listModels() { return this.client.listModels(); }
  async ping() { try { await this.client.listModels(); return true; } catch { return false; } }
  async embed(text: string, model = this.embedModel) { return new OllamaProvider(process.env.OLLAMA_BASE_URL?.trim() || "http://localhost:11434", this.defaultModel, model || "embeddinggemma:300m").embed(text, model || "embeddinggemma:300m"); }
  async chat(messages: LLMMessage[], opts: LLMChatOptions = {}): Promise<LLMChatResult> {
    const model = opts.model || this.defaultModel;
    const response = await fetch(`${this.client.baseUrl}/chat/completions`, { method: "POST", headers: this.client.headers(), signal: opts.signal ?? AbortSignal.timeout(30000), body: JSON.stringify({ model, messages: [...(opts.system ? [{ role: "system", content: opts.system }] : []), ...messages], temperature: opts.temperature ?? 0.7, top_p: opts.topP ?? 0.9, max_tokens: opts.maxTokens ?? 1024, ...(opts.format ? { response_format: { type: "json_object" } } : {}) }) });
    if (!response.ok) throw new Error(safeApiError(response.status, await response.text().catch(() => "")));
    const body = await response.json() as { model?: string; choices?: Array<{ message?: { content?: string } }>; usage?: { prompt_tokens?: number; completion_tokens?: number } };
    const text = body.choices?.[0]?.message?.content ?? "";
    if (!text) throw new Error("Atomic Chat returned an empty completion");
    return { text, model: body.model ?? model, requestedModel: model, provider: this.id, usage: { promptTokens: body.usage?.prompt_tokens, completionTokens: body.usage?.completion_tokens } };
  }
  async chatStream(messages: LLMMessage[], opts: LLMChatOptions, onChunk: (chunk: LLMChatStreamChunk) => void): Promise<LLMChatResult> {
    const model = opts.model || this.defaultModel;
    const response = await fetch(`${this.client.baseUrl}/chat/completions`, { method: "POST", headers: this.client.headers(), signal: opts.signal ?? AbortSignal.timeout(30000), body: JSON.stringify({ model, messages, stream: true, temperature: opts.temperature ?? 0.7, top_p: opts.topP ?? 0.9, max_tokens: opts.maxTokens ?? 1024 }) });
    if (!response.ok) throw new Error(safeApiError(response.status, await response.text().catch(() => "")));
    if (!response.body) throw new Error("Atomic Chat streaming response has no body");
    const reader = response.body.getReader(); const decoder = new TextDecoder(); let buffer = ""; let text = "";
    while (true) { const { value, done } = await reader.read(); if (done) break; buffer += decoder.decode(value, { stream: true }); const lines = buffer.split("\n"); buffer = lines.pop() ?? ""; for (const line of lines) { if (!line.startsWith("data: ") || line === "data: [DONE]") continue; try { const parsed = JSON.parse(line.slice(6)) as { choices?: Array<{ delta?: { content?: string } }> }; const delta = parsed.choices?.[0]?.delta?.content ?? ""; if (delta) { text += delta; onChunk({ textDelta: delta, provider: this.id, requestedModel: model }); } } catch { /* ignore non-JSON stream lines */ } } }
    return { text, model, requestedModel: model, provider: this.id };
  }
}
