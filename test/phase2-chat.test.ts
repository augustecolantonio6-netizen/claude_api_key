import { HttpResponse, http } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { POST as chatPost } from "@/app/api/chat/route";
import { mapUpstreamErrorToFrench } from "@/lib/anthropic";
import { resetRateLimitBuckets } from "@/lib/rate-limit";
import { readSseEvents, type ChatStreamEvent } from "@/lib/sse";

const server = setupServer();
const validKey = "sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789ABCDEFGHIJKLMNOPQAA";
beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => { server.resetHandlers(); resetRateLimitBuckets(); });
afterAll(() => server.close());

describe("Phase 2 — pipeline de chat SSE et gestion d'erreurs", () => {
  it("rejette un fournisseur inconnu (400) et une clé absente (401)", async () => {
    const body = { threadId: "t-1", mode: "chat", messages: [{ id: "m-1", role: "user", text: "Bonjour", attachments: [], status: "done", createdAt: 1000 }] };
    const unknown = await chatPost(new Request("http://localhost/api/chat", { method: "POST", headers: { "content-type": "application/json", "x-anthropic-key": validKey }, body: JSON.stringify({ ...body, model: "modele-inconnu" }) }));
    expect(unknown.status).toBe(400);
    const missing = await chatPost(new Request("http://localhost/api/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...body, model: "claude-opus-4-7" }) }));
    expect(missing.status).toBe(401);
  });

  it("rejects oversized streamed request bodies even with a false Content-Length", async () => {
    const oversizedBody = new Blob([new Uint8Array(4 * 1024 * 1024 + 1)]);
    const request = new Request("http://localhost/api/chat", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "content-length": "1",
        "x-forwarded-for": "192.0.2.54",
      },
      body: oversizedBody,
    });
    const response = await chatPost(request);
    expect(response.status).toBe(413);
  });

  it("relaye le flux SSE Anthropic et émet usage puis done", async () => {
    server.use(http.post("https://api.anthropic.com/v1/messages", () => {
      const payload = [
        `data: ${JSON.stringify({ type: "message_start", message: { usage: { input_tokens: 12 } } })}\n\n`,
        `data: ${JSON.stringify({ type: "content_block_delta", delta: { type: "text_delta", text: "Bonjour " } })}\n\n`,
        `data: ${JSON.stringify({ type: "content_block_delta", delta: { type: "text_delta", text: "monde !" } })}\n\n`,
        `data: ${JSON.stringify({ type: "message_delta", usage: { output_tokens: 7 } })}\n\n`,
      ].join("");
      return new HttpResponse(new TextEncoder().encode(payload), { status: 200, headers: { "content-type": "text/event-stream" } });
    }));
    const response = await chatPost(new Request("http://localhost/api/chat", {
      method: "POST", headers: { "content-type": "application/json", "x-anthropic-key": validKey },
      body: JSON.stringify({ threadId: "t-2", model: "claude-opus-4-7", mode: "work", messages: [{ id: "m-1", role: "user", text: "Dis bonjour", attachments: [], status: "done", createdAt: 1000 }] }),
    }));
    expect(response.status).toBe(200);
    expect(response.headers.get("x-accel-buffering")).toBe("no");
    expect(response.body).not.toBeNull();
    const events: ChatStreamEvent[] = [];
    for await (const event of readSseEvents<ChatStreamEvent>(response.body!)) events.push(event);
    expect(events.filter((event) => event.type === "delta").map((event) => event.type === "delta" ? event.text : "").join("")).toBe("Bonjour monde !");
    expect(events.some((event) => event.type === "usage" && event.usage.inputTokens === 12 && event.usage.outputTokens === 7)).toBe(true);
    expect(events.at(-1)?.type).toBe("done");
  });

  it("parses SSE with CRLF delimiters split across network chunks", async () => {
    const payload = JSON.stringify({ type: "delta", text: "CRLF works" });
    const chunks = [
      "event: delta\r",
      `\ndata: ${payload}\r`,
      "\n\r",
      "\n",
    ].map((chunk) => new TextEncoder().encode(chunk));
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(chunk);
        controller.close();
      },
    });
    const events: ChatStreamEvent[] = [];
    for await (const event of readSseEvents<ChatStreamEvent>(stream)) events.push(event);
    expect(events).toEqual([{ type: "delta", text: "CRLF works" }]);
  });

  it("mappe les erreurs fournisseur vers les messages français attendus", () => {
    expect(mapUpstreamErrorToFrench(402, "", "anthropic").message).toContain("Crédits épuisés");
    expect(mapUpstreamErrorToFrench(400, "Your credit balance is too low", "anthropic").exhausted).toBe(true);
    expect(mapUpstreamErrorToFrench(401, "", "anthropic").message).toContain("Clé Anthropic refusée");
    expect(mapUpstreamErrorToFrench(404, "", "anthropic").message).toContain("Modèle inaccessible");
    expect(mapUpstreamErrorToFrench(403, "", "anthropic").message).toContain("Accès restreint");
    expect(mapUpstreamErrorToFrench(429, "", "anthropic").message).toContain("Quota atteint");
    expect(mapUpstreamErrorToFrench(400, "bad request", "anthropic").message).toContain("Message refusé");
    expect(mapUpstreamErrorToFrench(503, "", "anthropic").message).toContain("Fournisseur indisponible");
  });
});
