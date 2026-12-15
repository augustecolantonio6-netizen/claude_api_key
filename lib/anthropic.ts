import { Agent, fetch as undiciFetch } from "undici";
import { ANTHROPIC_VERSION_HEADER } from "@/lib/providers";
import type { ChatStreamEvent } from "@/lib/sse";
import type { ChatMode, Message, Provider } from "@/lib/types";

export const MAX_REQUEST_BODY_BYTES = 4 * 1024 * 1024;

export interface MappedProviderError {
  httpStatus: number;
  code: string;
  message: string;
  exhausted: boolean;
}

const upstreamDispatcher = new Agent({
  keepAliveTimeout: 30_000,
  keepAliveMaxTimeout: 60_000,
  connections: 32,
});

export function isValidKeyHeader(rawKey: string | null | undefined, provider: Provider): boolean {
  if (!rawKey) return false;
  const key = rawKey.trim();
  if (key.length < 16 || key.length > 300 || /[\r\n\s]/.test(key)) return false;
  return provider === "anthropic"
    ? /^sk-ant-[A-Za-z0-9_-]{10,}$/.test(key)
    : /^[A-Za-z0-9_-]{16,}$/.test(key);
}

export function mapUpstreamErrorToFrench(status: number, rawBodyText: string, provider: Provider): MappedProviderError {
  const lower = rawBodyText.toLowerCase();
  const hasCreditBalance = lower.includes("credit balance");
  if (status === 402 || hasCreditBalance) {
    return { httpStatus: hasCreditBalance && status === 400 ? 402 : status, code: "CREDIT_BALANCE_EXHAUSTED",
      message: "Crédits épuisés sur le compte du fournisseur.", exhausted: true };
  }
  if (status === 401) return { httpStatus: 401, code: "INVALID_API_KEY",
    message: provider === "anthropic" ? "Clé Anthropic refusée ou invalide." : "Clé Google refusée ou invalide.", exhausted: false };
  if (status === 404) return { httpStatus: 404, code: "MODEL_NOT_ACCESSIBLE", message: "Modèle inaccessible avec cette clé.", exhausted: false };
  if (status === 403) return { httpStatus: 403, code: "ACCESS_RESTRICTED", message: "Accès restreint pour cette clé ou cette ressource.", exhausted: false };
  if (status === 429) return { httpStatus: 429, code: "RATE_LIMIT_REACHED", message: "Quota atteint auprès du fournisseur, réessayez dans un instant.", exhausted: false };
  if (status === 400 || status === 413) return { httpStatus: status, code: "MESSAGE_REJECTED", message: "Message refusé par le fournisseur (requête ou taille invalide).", exhausted: false };
  return { httpStatus: status >= 500 ? status : 502, code: "PROVIDER_UNAVAILABLE", message: "Fournisseur indisponible pour le moment.", exhausted: false };
}

function buildSystemPrompt(mode: ChatMode): string {
  return mode === "work"
    ? "Tu opères en mode 'work' (orienté tâche). Réponds en français avec rigueur, concision et structure actionnable. Fournis des étapes précises, des commandes ou du code vérifiable, sans bavardage inutile."
    : "Tu opères en mode 'chat' (conversationnel). Réponds en français de manière claire, naturelle et directe.";
}

function formatAnthropicMessages(messages: Message[]) {
  return messages.filter((m) => m.role === "user" || m.role === "assistant").map((m) => {
    const attachmentNote = m.attachments.length
      ? `\n\n[Pièces jointes : ${m.attachments.map((a) => `${a.name} (${a.mimeType})`).join(", ")}]`
      : "";
    return { role: m.role, content: `${m.text}${attachmentNote}`.trim() || "…" };
  });
}

function getAnthropicBaseUrl(): string {
  return process.env.ANTHROPIC_FALLBACK_URL?.trim().replace(/\/+$/, "") || "https://api.anthropic.com";
}

async function* providerEvents(response: Response, provider: Provider, signal: AbortSignal): AsyncGenerator<Record<string, unknown>> {
  if (!response.body) return;
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (!signal.aborted) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
      const frames = buffer.split("\n\n");
      buffer = frames.pop() ?? "";
      for (const frame of frames) {
        const data = frame.split("\n").filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trimStart()).join("\n");
        if (!data || data === "[DONE]") continue;
        try { yield JSON.parse(data) as Record<string, unknown>; } catch { /* Ignore malformed provider frames. */ }
      }
    }
    buffer += decoder.decode();
    const data = buffer.split("\n").filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trimStart()).join("\n");
    if (data && data !== "[DONE]") {
      try { yield JSON.parse(data) as Record<string, unknown>; } catch { /* Ignore malformed final frame. */ }
    }
  } finally {
    try { reader.releaseLock(); } catch { /* Reader already released. */ }
  }
}

async function requestProvider(url: string, init: Parameters<typeof undiciFetch>[1]): Promise<Response> {
  try {
    return await undiciFetch(url, { ...init, dispatcher: upstreamDispatcher }) as unknown as Response;
  } catch (error) {
    // Node 22's built-in fetch is a fallback if the undici dispatcher cannot be used.
    if (init?.signal?.aborted) throw error;
    return await fetch(url, init as RequestInit);
  }
}

export async function* streamAnthropicChat(params: {
  apiKey: string; model: string; mode: ChatMode; messages: Message[]; signal: AbortSignal;
}): AsyncGenerator<ChatStreamEvent> {
  const payload = {
    model: params.model, max_tokens: params.mode === "work" ? 4096 : 2048,
    system: buildSystemPrompt(params.mode), stream: true,
    messages: formatAnthropicMessages(params.messages),
  };
  let response: Response;
  try {
    response = await requestProvider(`${getAnthropicBaseUrl()}/v1/messages`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": params.apiKey, "anthropic-version": ANTHROPIC_VERSION_HEADER },
      body: JSON.stringify(payload), signal: params.signal,
    });
  } catch (error) {
    if (params.signal.aborted) return;
    const mapped = mapUpstreamErrorToFrench(502, error instanceof Error ? error.message : "network error", "anthropic");
    yield { type: "error", status: mapped.httpStatus, code: mapped.code, message: mapped.message, exhausted: mapped.exhausted };
    yield { type: "done" }; return;
  }
  if (!response.ok) {
    const mapped = mapUpstreamErrorToFrench(response.status, await response.text().catch(() => ""), "anthropic");
    yield { type: "error", status: mapped.httpStatus, code: mapped.code, message: mapped.message, exhausted: mapped.exhausted };
    yield { type: "done" }; return;
  }
  if (!response.body) {
    yield { type: "error", status: 502, code: "PROVIDER_UNAVAILABLE", message: "Fournisseur indisponible pour le moment." };
    yield { type: "done" }; return;
  }
  let inputTokens = 0, outputTokens = 0;
  for await (const event of providerEvents(response, "anthropic", params.signal)) {
    const type = event.type;
    if (type === "content_block_delta") {
      const delta = event.delta as Record<string, unknown> | undefined;
      if (delta?.type === "text_delta" && typeof delta.text === "string") yield { type: "delta", text: delta.text };
    } else if (type === "message_start") {
      const usage = (event.message as Record<string, unknown> | undefined)?.usage as Record<string, unknown> | undefined;
      if (typeof usage?.input_tokens === "number") inputTokens = usage.input_tokens;
    } else if (type === "message_delta") {
      const usage = event.usage as Record<string, unknown> | undefined;
      if (typeof usage?.output_tokens === "number") outputTokens = usage.output_tokens;
    } else if (type === "error") {
      const err = event.error as Record<string, unknown> | undefined;
      const mapped = mapUpstreamErrorToFrench(500, typeof err?.message === "string" ? err.message : "", "anthropic");
      yield { type: "error", status: mapped.httpStatus, code: mapped.code, message: mapped.message, exhausted: mapped.exhausted };
      yield { type: "done" }; return;
    }
  }
  if (!params.signal.aborted) {
    yield { type: "usage", usage: { inputTokens, outputTokens, model: params.model } };
    yield { type: "done" };
  }
}

export async function* streamGeminiChat(params: {
  apiKey: string; model: string; mode: ChatMode; messages: Message[]; signal: AbortSignal;
}): AsyncGenerator<ChatStreamEvent> {
  const contents = params.messages.filter((m) => m.role === "user" || m.role === "assistant").map((m) => ({
    role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.text || "…" }],
  }));
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(params.model)}:streamGenerateContent?alt=sse`;
  let response: Response;
  try {
    response = await requestProvider(endpoint, {
      method: "POST", headers: { "content-type": "application/json", "x-goog-api-key": params.apiKey },
      body: JSON.stringify({ systemInstruction: { parts: [{ text: buildSystemPrompt(params.mode) }] }, contents }),
      signal: params.signal,
    });
  } catch (error) {
    if (params.signal.aborted) return;
    const mapped = mapUpstreamErrorToFrench(502, error instanceof Error ? error.message : "network error", "google");
    yield { type: "error", status: mapped.httpStatus, code: mapped.code, message: mapped.message, exhausted: mapped.exhausted };
    yield { type: "done" }; return;
  }
  if (!response.ok) {
    const mapped = mapUpstreamErrorToFrench(response.status, await response.text().catch(() => ""), "google");
    yield { type: "error", status: mapped.httpStatus, code: mapped.code, message: mapped.message, exhausted: mapped.exhausted };
    yield { type: "done" }; return;
  }
  if (!response.body) {
    yield { type: "error", status: 502, code: "PROVIDER_UNAVAILABLE", message: "Fournisseur indisponible pour le moment." };
    yield { type: "done" }; return;
  }
  let inputTokens = 0, outputTokens = 0;
  for await (const event of providerEvents(response, "google", params.signal)) {
    const candidates = event.candidates as Array<Record<string, unknown>> | undefined;
    const parts = (candidates?.[0]?.content as Record<string, unknown> | undefined)?.parts as Array<Record<string, unknown>> | undefined;
    for (const part of parts ?? []) if (typeof part.text === "string" && part.text) yield { type: "delta", text: part.text };
    const usage = event.usageMetadata as Record<string, unknown> | undefined;
    if (typeof usage?.promptTokenCount === "number") inputTokens = usage.promptTokenCount;
    if (typeof usage?.candidatesTokenCount === "number") outputTokens = usage.candidatesTokenCount;
  }
  if (!params.signal.aborted) {
    yield { type: "usage", usage: { inputTokens, outputTokens, model: params.model } };
    yield { type: "done" };
  }
}
