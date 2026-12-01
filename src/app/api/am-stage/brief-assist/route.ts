import { NextResponse } from "next/server";
import { buildProvider, loadLLMSettings } from "@/lib/llm/factory";
import type { LLMMessage, LLMProviderId } from "@/lib/llm/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SYSTEM_PROMPT = [
  "Turn the user's request into a polished sound-design Brief for audio retrieval and parameter interpretation.",
  "Describe the intended audible result with concrete musical and timbral characteristics, such as rhythm, energy, timbre, dynamics, space, and production texture when relevant.",
  "For a genre-only request, infer a useful, recognizable sound target without inventing an artist or copying a specific recording.",
  "Return only the Brief text, in English unless the user explicitly requests another language. Use one concise paragraph and no preamble, heading, quotes, or parameter names.",
].join(" ");

export async function POST(request: Request) {
  try {
    const body = await request.json() as { prompt?: unknown; provider?: unknown };
    const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
    if (!prompt) return NextResponse.json({ error: "Enter a prompt." }, { status: 400 });
    if (prompt.length > 4_000) return NextResponse.json({ error: "Prompt must be 4,000 characters or fewer." }, { status: 400 });
    if (body.provider !== "freellmapi" && body.provider !== "ollama") {
      return NextResponse.json({ error: "Choose FreeLLMAPI or Ollama." }, { status: 400 });
    }

    const stored = await loadLLMSettings();
    const providerId: LLMProviderId = body.provider;
    const settings = {
      ...stored,
      provider: providerId,
      ...(providerId === "freellmapi" ? { chatModel: stored.freeLLMApiModel } : {}),
    };
    const provider = buildProvider(settings);
    const messages: LLMMessage[] = [{ role: "user", content: prompt }];
    const result = await provider.chat(messages, {
      model: settings.chatModel,
      system: SYSTEM_PROMPT,
      temperature: 0.65,
      topP: settings.topP,
      maxTokens: 700,
      signal: AbortSignal.timeout(120_000),
    });
    const brief = result.text.trim();
    if (!brief) throw new Error(`${provider.displayName} returned an empty Brief.`);
    return NextResponse.json({ brief, provider: result.provider, model: result.model });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
