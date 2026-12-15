import type { Message, Thread, ThreadSummary } from "@/lib/types";

export const STALE_STREAMING_NOTE = "La page a été fermée avant la fin de la réponse";

export function generateUuidV7(): string {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  const now = BigInt(Date.now());
  bytes[0] = Number((now >> 40n) & 255n); bytes[1] = Number((now >> 32n) & 255n);
  bytes[2] = Number((now >> 24n) & 255n); bytes[3] = Number((now >> 16n) & 255n);
  bytes[4] = Number((now >> 8n) & 255n); bytes[5] = Number(now & 255n);
  bytes[6] = (bytes[6] & 15) | 112; bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
}

export function deriveThreadTitle(firstUserMessage: string): string {
  const normalized = firstUserMessage.replace(/\\s+/g, " ").trim();
  if (!normalized) return "Nouvelle conversation";
  const match = normalized.match(/^(.+?[.!?…]+)(?:\\s|$)/);
  const candidate = match && match[1].trim().length >= 3 ? match[1].trim() : normalized;
  if (candidate.length <= 70) return candidate;
  const sliced = candidate.slice(0, 70);
  const lastSpace = sliced.lastIndexOf(" ");
  return `${(lastSpace > 15 ? sliced.slice(0, lastSpace) : sliced).trimEnd()}…`;
}

export function reconcileStreamingMessages(messages: Message[]) {
  let changedCount = 0;
  const nextMessages = messages.map(msg => {
    if (msg.status !== "streaming") return msg;
    changedCount += 1;
    const suffix = msg.text ? `\\n\\n_${STALE_STREAMING_NOTE}_` : STALE_STREAMING_NOTE;
    return { ...msg, text: msg.text + suffix, status: "error" as const };
  });
  return { messages: nextMessages, changedCount };
}

export function toThreadSummary(thread: Thread): ThreadSummary {
  return { id: thread.id, title: thread.title, createdAt: thread.createdAt, updatedAt: thread.updatedAt,
    model: thread.model, mode: thread.mode, messageCount: thread.messages.length };
}
export function maskSecretPrefix(secret?: string | null): string {
  if (!secret) return "";
  const value = secret.trim();
  return value.length <= 12 ? `${value}…` : `${value.slice(0, 12)}…`;
}
export function maskSecretSuffix(secret?: string | null): string {
  if (!secret) return "";
  const value = secret.trim();
  return value.length <= 6 ? value : `••••••${value.slice(-6)}`;
}