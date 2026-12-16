import { z } from "zod";
import {
  isValidKeyHeader, MAX_REQUEST_BODY_BYTES, streamAnthropicChat, streamGeminiChat,
} from "@/lib/anthropic";
import { getKeyHeaderName, resolveProviderFromModel } from "@/lib/providers";
import { checkRateLimit, extractClientIp } from "@/lib/rate-limit";
import { createSseResponseHeaders, encodeSseEvent } from "@/lib/sse";
import { ChatModeSchema, MessageSchema } from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 60;

class RequestBodyTooLargeError extends Error {
  constructor() {
    super("Request body exceeds the configured limit");
    this.name = "RequestBodyTooLargeError";
  }
}

async function readRequestBodyWithinLimit(request: Request): Promise<string> {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let totalBytes = 0;
  let body = "";

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value) continue;

      totalBytes += value.byteLength;
      if (totalBytes > MAX_REQUEST_BODY_BYTES) {
        await reader.cancel();
        throw new RequestBodyTooLargeError();
      }
      body += decoder.decode(value, { stream: true });
    }
    body += decoder.decode();
    return body;
  } finally {
    reader.releaseLock();
  }
}

const ChatRequestBodySchema = z.object({
  threadId: z.string().min(1).max(128),
  model: z.string().min(1).max(128),
  mode: ChatModeSchema,
  messages: z.array(MessageSchema).min(1).max(200),
});

export async function POST(request: Request): Promise<Response> {
  const rate = checkRateLimit(extractClientIp(request));
  if (!rate.allowed) {
    return Response.json({ error: "Trop de requêtes. Limite de 30 requêtes par minute atteinte." },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } });
  }

  const contentLength = request.headers.get("content-length");
  if (contentLength) {
    const declaredBytes = Number.parseInt(contentLength, 10);
    if (Number.isFinite(declaredBytes) && declaredBytes > MAX_REQUEST_BODY_BYTES) {
      return Response.json({ error: "Corps de requête trop volumineux (maximum 4 Mo)." }, { status: 413 });
    }
  }

  let rawBody: string;
  try {
    rawBody = await readRequestBodyWithinLimit(request);
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) {
      return Response.json({ error: "Corps de requête trop volumineux (maximum 4 Mo)." }, { status: 413 });
    }
    return Response.json({ error: "Lecture du corps de requête impossible." }, { status: 400 });
  }

  let payload: unknown;
  try { payload = JSON.parse(rawBody); }
  catch { return Response.json({ error: "JSON invalide dans le corps de requête." }, { status: 400 }); }
  const parsed = ChatRequestBodySchema.safeParse(payload);
  if (!parsed.success) {
    return Response.json({ error: "Paramètres de requête invalides.", details: z.flattenError(parsed.error) }, { status: 400 });
  }

  const { threadId, model, mode, messages } = parsed.data;
  const provider = resolveProviderFromModel(model);
  if (!provider) return Response.json({ error: `Fournisseur inconnu pour le modèle « ${model} ».` }, { status: 400 });

  const headerName = getKeyHeaderName(provider);
  const providedKey = request.headers.get(headerName);
  if (!isValidKeyHeader(providedKey, provider)) {
    return Response.json({ error: "Clé API absente ou malformée." }, { status: 401 });
  }
  const apiKey = providedKey!.trim();

  const encoder = new TextEncoder();
  const upstreamController = new AbortController();
  let clientDisconnected = request.signal.aborted;
  const abortUpstream = () => {
    clientDisconnected = true;
    upstreamController.abort();
  };
  if (request.signal.aborted) abortUpstream();
  else request.signal.addEventListener("abort", abortUpstream, { once: true });
  const upstreamTimeout = setTimeout(() => upstreamController.abort(), 55_000);
  const cleanup = () => {
    clearTimeout(upstreamTimeout);
    request.signal.removeEventListener("abort", abortUpstream);
  };

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const upstream = provider === "anthropic"
        ? streamAnthropicChat({ apiKey, model, mode, messages, signal: upstreamController.signal })
        : streamGeminiChat({ apiKey, model, mode, messages, signal: upstreamController.signal });
      try {
        for await (const event of upstream) {
          if (request.signal.aborted) break;
          controller.enqueue(encoder.encode(encodeSseEvent(event)));
        }
      } catch {
        if (!request.signal.aborted) {
          controller.enqueue(encoder.encode(encodeSseEvent({
            type: "error", status: 502, code: "PROVIDER_UNAVAILABLE",
            message: "Fournisseur indisponible pour le moment.",
          })));
          controller.enqueue(encoder.encode(encodeSseEvent({ type: "done" })));
        }
      } finally {
        if (upstreamController.signal.aborted && !clientDisconnected) {
          try {
            controller.enqueue(encoder.encode(encodeSseEvent({
              type: "error", status: 504, code: "UPSTREAM_TIMEOUT",
              message: "Le fournisseur a dépassé le délai de réponse autorisé.",
            })));
            controller.enqueue(encoder.encode(encodeSseEvent({ type: "done" })));
          } catch {
            // The downstream stream may already have been cancelled.
          }
        }
        cleanup();
        try { controller.close(); } catch { /* Stream was already closed. */ }
      }
    },
    cancel() {
      clientDisconnected = true;
      upstreamController.abort();
      cleanup();
    },
  });
  return new Response(stream, { status: 200, headers: createSseResponseHeaders() });
}
