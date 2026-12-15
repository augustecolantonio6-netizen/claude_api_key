import type { MessageUsage } from "@/lib/types";

export type ChatStreamEvent =
  | { type: "delta"; text: string }
  | { type: "usage"; usage: MessageUsage }
  | { type: "error"; status: number; code: string; message: string; exhausted?: boolean }
  | { type: "done" };

export function encodeSseEvent(event: ChatStreamEvent): string {
  return `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
}

export function createSseResponseHeaders(extraHeaders?: HeadersInit): Headers {
  const headers = new Headers(extraHeaders);
  headers.set("Content-Type", "text/event-stream; charset=utf-8");
  headers.set("Cache-Control", "no-cache, no-transform");
  headers.set("Connection", "keep-alive");
  headers.set("X-Accel-Buffering", "no");
  return headers;
}

export async function* readSseEvents<TEvent>(
  stream: ReadableStream<Uint8Array>,
  signal?: AbortSignal
): AsyncGenerator<TEvent> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  const parseFrame = (frame: string): TEvent | null => {
    const data = frame.replace(/\r\n/g, "\n").split(/\r?\n/)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trimStart());
    if (!data.length) return null;
    try {
      return JSON.parse(data.join("\n")) as TEvent;
    } catch {
      return null;
    }
  };

  const onAbort = () => { void reader.cancel().catch(() => undefined); };
  signal?.addEventListener("abort", onAbort, { once: true });
  try {
    while (!signal?.aborted) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      // Incomplete CRLF delimiters remain buffered across network chunks.
      let boundary = /\r?\n\r?\n/.exec(buffer);
      while (boundary) {
        const frame = buffer.slice(0, boundary.index);
        buffer = buffer.slice(boundary.index + boundary[0].length);
        const event = parseFrame(frame);
        if (event !== null) yield event;
        boundary = /\r?\n\r?\n/.exec(buffer);
      }
    }

    buffer += decoder.decode();
    const tail = parseFrame(buffer);
    if (tail !== null && !signal?.aborted) yield tail;
  } finally {
    signal?.removeEventListener("abort", onAbort);
    try { reader.releaseLock(); } catch { /* Reader may already be released. */ }
  }
}
