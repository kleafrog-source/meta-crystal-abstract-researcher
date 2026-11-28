import { NextResponse } from "next/server";
import { AtomicChatClient, decisionApiKeyForEndpoint, isAllowedLocalBaseUrl } from "@/lib/atomic-chat/client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function errorMessage(error: unknown) {
  let message = (error as Error)?.message ?? "API unavailable";
  for (const secret of [process.env.ATOMIC_CHAT_API_KEY, process.env.LAYA_DECISION_API_KEY]) if (secret) message = message.replaceAll(secret, "[redacted]");
  return message;
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const atomicBaseUrl = url.searchParams.get("atomicBaseUrl") || process.env.ATOMIC_CHAT_BASE_URL?.trim() || "http://127.0.0.1:1337/v1";
  const decisionBaseUrl = url.searchParams.get("decisionBaseUrl") || process.env.LAYA_DECISION_BASE_URL?.trim() || "http://127.0.0.1:3859/v1";
  const atomicKey = process.env.ATOMIC_CHAT_API_KEY?.trim() || "";
  const decisionKey = decisionApiKeyForEndpoint(decisionBaseUrl, atomicBaseUrl);
  const roles = {
    llm: { status: "unavailable", message: "", models: [] as Array<{ id: string; name: string }> },
    embedding: { status: "manual", message: "Каталог embeddings не опубликован. Укажите ID модели из конфигурации Atomic и проверьте его отдельным запросом /v1/embeddings.", models: [] as Array<{ id: string; name: string }> },
    decision: { status: "unavailable", message: "", models: [] as Array<{ id: string; name: string }> },
  };
  if (!isAllowedLocalBaseUrl(atomicBaseUrl)) roles.llm.message = "Разрешены только локальные HTTP(S) адреса.";
  else try {
    const listed = await new AtomicChatClient(atomicBaseUrl, atomicKey).listModels();
    const textModels = listed.filter((model) => !model.outputModalities || model.outputModalities.includes("text"));
    const local = textModels.filter((model) => model.local === true || (model.ownedBy && /^(llamacpp|local|atomic-local)$/i.test(model.ownedBy)));
    roles.llm.models = local;
    roles.llm.status = local.length ? "available" : textModels.length ? "available_unverified" : "unsupported";
    roles.llm.message = local.length ? `GET /models: ${local.length} текстовых моделей с подтверждённым локальным источником.` : textModels.length ? `GET /models доступен и вернул ${textModels.length} текстовых моделей, но не сообщает источник. Укажите model ID вручную; подключение проверяется отдельным запросом.` : "GET /models не объявил текстовых моделей.";
  }
  catch (error) { roles.llm.status = /HTTP 401|HTTP 403/.test(errorMessage(error)) ? "auth_required" : "unavailable"; roles.llm.message = errorMessage(error); }
  if (!isAllowedLocalBaseUrl(decisionBaseUrl)) roles.decision.message = "Разрешены только локальные HTTP(S) адреса.";
  else try {
    const advertised = await new AtomicChatClient(decisionBaseUrl, decisionKey).listModels();
    const typed = advertised.filter((model) => model.outputModalities?.includes("decisions"));
    roles.decision.models = typed;
    roles.decision.status = typed.length ? "available" : advertised.length ? "manual" : "unsupported";
    roles.decision.message = typed.length ? `Найдено ${typed.length} моделей с output modality decisions; вызовы идут в POST /systemone.` : advertised.length ? "Сервер не объявляет output_modalities=decisions. Укажите подтверждённый ID Laya вручную; список текстовых и облачных моделей не используется для Decision." : "GET /models не объявил Decision capability; список не предполагается.";
  }
  catch (error) { roles.decision.status = /HTTP 401|HTTP 403/.test(errorMessage(error)) ? "auth_required" : "unavailable"; roles.decision.message = roles.decision.status === "auth_required" ? "Laya Decision authorization failed. Set LAYA_DECISION_API_KEY (or ATOMIC_CHAT_API_KEY if shared) in the server environment." : errorMessage(error); }
  if (!atomicKey && roles.llm.status !== "available") roles.llm.message = "ATOMIC_CHAT_API_KEY не задан в окружении сервера.";
  if (!decisionKey && !roles.decision.status.startsWith("available")) roles.decision.message = "LAYA_DECISION_API_KEY или ATOMIC_CHAT_API_KEY не задан в окружении сервера.";
  return NextResponse.json({ roles });
}
