export type AtomicAgentRuntimeStatus = { connected: boolean; version?: string; capabilities?: unknown; error?: string };

export function atomicAgentBaseUrl() {
  const raw = process.env.ATOMIC_AGENT_BASE_URL?.trim() || "http://127.0.0.1:8787";
  const url = new URL(raw);
  if (!new Set(["127.0.0.1", "localhost", "[::1]"]).has(url.hostname) || url.protocol !== "http:") throw new Error("Atomic Agent endpoint must use local loopback HTTP.");
  return url.toString().replace(/\/$/, "");
}

export async function atomicAgentRequest(path: string, init: RequestInit = {}) {
  const baseUrl = atomicAgentBaseUrl();
  const key = process.env.ATOMIC_AGENT_API_KEY;
  if (!key) throw new Error("ATOMIC_AGENT_API_KEY is not configured for the server-side Atomic Agent connection.");
  return fetch(new URL(path, `${baseUrl}/`), {
    ...init,
    headers: { Authorization: `Bearer ${key}`, ...(init.headers ?? {}) },
    signal: Object.prototype.hasOwnProperty.call(init, "signal") ? init.signal : AbortSignal.timeout(12000),
    cache: "no-store",
  });
}

export async function getAtomicAgentRuntimeStatus(): Promise<AtomicAgentRuntimeStatus> {
  try {
    const [healthResponse, capabilitiesResponse] = await Promise.all([
      atomicAgentRequest("health"), atomicAgentRequest("api/capabilities"),
    ]);
    if (!healthResponse.ok) return { connected: false, error: `Atomic Agent health returned HTTP ${healthResponse.status}.` };
    if (!capabilitiesResponse.ok) return { connected: false, error: `Atomic Agent capabilities returned HTTP ${capabilitiesResponse.status}.` };
    const health = await healthResponse.json() as { version?: unknown };
    return { connected: true, ...(typeof health.version === "string" ? { version: health.version } : {}), capabilities: await capabilitiesResponse.json() };
  } catch (error) {
    return { connected: false, error: error instanceof Error ? error.message : "Atomic Agent is unavailable." };
  }
}
