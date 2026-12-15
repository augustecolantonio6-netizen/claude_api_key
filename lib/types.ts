import { z } from "zod";

export const ProviderSchema = z.enum(["anthropic", "google"]);
export type Provider = z.infer<typeof ProviderSchema>;
export const ChatModeSchema = z.enum(["chat", "work"]);
export type ChatMode = z.infer<typeof ChatModeSchema>;
export const MessageRoleSchema = z.enum(["user", "assistant"]);
export type MessageRole = z.infer<typeof MessageRoleSchema>;
export const MessageStatusSchema = z.enum(["streaming", "done", "error"]);
export type MessageStatus = z.infer<typeof MessageStatusSchema>;
export const KeyLifecycleStateSchema = z.enum(["absent", "candidate", "verified", "active", "exhausted", "rejected"]);
export type KeyLifecycleState = z.infer<typeof KeyLifecycleStateSchema>;

export interface Attachment { id: string; name: string; mimeType: string; size: number }
export interface MessageUsage { inputTokens: number; outputTokens: number; model?: string }
export interface Message {
  id: string; role: MessageRole; text: string; attachments: Attachment[];
  status: MessageStatus; usage?: MessageUsage; createdAt: number;
}
export interface Thread {
  id: string; title: string; createdAt: number; updatedAt: number;
  model: string; mode: ChatMode; messages: Message[]; deletedAt?: number;
}
export interface ThreadSummary {
  id: string; title: string; createdAt: number; updatedAt: number;
  model: string; mode: ChatMode; messageCount: number;
}
export interface StoredKeyRecord { value: string; verifiedAt: number; state: KeyLifecycleState; model?: string }
export interface AppSettings {
  anthropicKey: StoredKeyRecord | null; geminiKey: StoredKeyRecord | null;
  githubToken: string | null; selectedModel: string; mode: ChatMode;
}
export interface ThreadStore {
  list(): Promise<ThreadSummary[]>; get(id: string): Promise<Thread | null>;
  save(thread: Thread): Promise<void>; rename(id: string, title: string): Promise<void>;
  remove(id: string): Promise<void>; search(query: string): Promise<ThreadSummary[]>;
  reconcileStaleStreaming(): Promise<number>;
}
export const AttachmentSchema = z.object({
  id: z.string().min(1), name: z.string().min(1).max(255),
  mimeType: z.string().min(1).max(120), size: z.number().int().nonnegative().max(4 * 1024 * 1024)
});
export const MessageUsageSchema = z.object({
  inputTokens: z.number().int().nonnegative(), outputTokens: z.number().int().nonnegative(),
  model: z.string().min(1).optional()
});
export const MessageSchema = z.object({
  id: z.string().min(1), role: MessageRoleSchema, text: z.string(),
  attachments: z.array(AttachmentSchema).default([]), status: MessageStatusSchema,
  usage: MessageUsageSchema.optional(), createdAt: z.number().int().nonnegative()
});
export const ThreadSchema = z.object({
  id: z.string().min(1), title: z.string().min(1).max(120),
  createdAt: z.number().int().nonnegative(), updatedAt: z.number().int().nonnegative(),
  model: z.string().min(1), mode: ChatModeSchema, messages: z.array(MessageSchema),
  deletedAt: z.number().int().nonnegative().optional()
});