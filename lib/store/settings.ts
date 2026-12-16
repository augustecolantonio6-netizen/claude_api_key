import { DEFAULT_MODEL_ID } from "@/lib/providers";
import type { AppSettings, ChatMode, KeyLifecycleState, StoredKeyRecord } from "@/lib/types";

export const ANTHROPIC_KEY_STORAGE_KEY = "claude-chat.key.anthropic";
export const REVERIFY_AFTER_MS = 12 * 60 * 60 * 1000;
const GEMINI_KEY_STORAGE_KEY = "claude-chat.key.gemini";
const GITHUB_TOKEN_STORAGE_KEY = "claude-chat.github.token";
const SELECTED_MODEL_STORAGE_KEY = "claude-chat.selected.model";
const CHAT_MODE_STORAGE_KEY = "claude-chat.chat.mode";
function isBrowser(): boolean { return typeof window !== "undefined" && typeof window.localStorage !== "undefined"; }
function parseKeyRecord(raw: string | null): StoredKeyRecord | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    const item = parsed as Partial<StoredKeyRecord>;
    const states: KeyLifecycleState[] = ["absent","candidate","verified","active","exhausted","rejected"];
    if (typeof item.value === "string" && item.value.trim() && typeof item.verifiedAt === "number" &&
        typeof item.state === "string" && states.includes(item.state as KeyLifecycleState)) {
      return { value: item.value.trim(), verifiedAt: item.verifiedAt, state: item.state as KeyLifecycleState,
        model: typeof item.model === "string" ? item.model : undefined };
    }
  } catch { return null; }
  return null;
}
export function isKeyStale(record: StoredKeyRecord | null, now = Date.now()): boolean {
  return !!record && record.state === "active" && now - record.verifiedAt > REVERIFY_AFTER_MS;
}
export function loadSettings(): AppSettings {
  if (!isBrowser()) return { anthropicKey:null, geminiKey:null, githubToken:null, selectedModel:DEFAULT_MODEL_ID, mode:"chat" };
  const ls = window.localStorage;
  const rawGithub = ls.getItem(GITHUB_TOKEN_STORAGE_KEY);
  return {
    anthropicKey: parseKeyRecord(ls.getItem(ANTHROPIC_KEY_STORAGE_KEY)),
    geminiKey: parseKeyRecord(ls.getItem(GEMINI_KEY_STORAGE_KEY)),
    githubToken: rawGithub?.trim() || null,
    selectedModel: ls.getItem(SELECTED_MODEL_STORAGE_KEY)?.trim() || DEFAULT_MODEL_ID,
    mode: ls.getItem(CHAT_MODE_STORAGE_KEY) === "work" ? "work" : "chat"
  };
}
export function saveAnthropicKeyRecord(record: StoredKeyRecord | null): void {
  if (!isBrowser()) return;
  if (!record) window.localStorage.removeItem(ANTHROPIC_KEY_STORAGE_KEY);
  else window.localStorage.setItem(ANTHROPIC_KEY_STORAGE_KEY, JSON.stringify(record));
}
export function updateAnthropicKeyState(state: KeyLifecycleState, model?: string): StoredKeyRecord | null {
  const current = loadSettings().anthropicKey;
  if (!current) return null;
  const next = { ...current, state, verifiedAt: state === "active" || state === "verified" ? Date.now() : current.verifiedAt, model: model ?? current.model };
  saveAnthropicKeyRecord(next); return next;
}
export function saveGeminiKeyValue(apiKey: string | null): void {
  if (!isBrowser()) return;
  const value = apiKey?.trim() ?? "";
  if (!value) window.localStorage.removeItem(GEMINI_KEY_STORAGE_KEY);
  else window.localStorage.setItem(GEMINI_KEY_STORAGE_KEY, JSON.stringify({value,verifiedAt:Date.now(),state:"active"} satisfies StoredKeyRecord));
}
export function saveGithubTokenValue(token: string | null): void {
  if (!isBrowser()) return;
  const value = token?.trim() ?? "";
  if (value) window.localStorage.setItem(GITHUB_TOKEN_STORAGE_KEY,value);
  else window.localStorage.removeItem(GITHUB_TOKEN_STORAGE_KEY);
}
export function saveSelectedModel(id: string): void { if (isBrowser()) window.localStorage.setItem(SELECTED_MODEL_STORAGE_KEY,id); }
export function saveChatMode(mode: ChatMode): void { if (isBrowser()) window.localStorage.setItem(CHAT_MODE_STORAGE_KEY,mode); }
export async function runSilentKeyRevalidation(probeFn?: (key: string) => Promise<boolean>): Promise<StoredKeyRecord | null> {
  const current = loadSettings().anthropicKey;
  if (!current || !isKeyStale(current)) return current;
  try {
    const ok = probeFn ? await probeFn(current.value) : await defaultAnthropicKeyProbe(current.value);
    const next = { ...current, state: ok ? "active" as const : "rejected" as const, verifiedAt: ok ? Date.now() : current.verifiedAt };
    saveAnthropicKeyRecord(next); return next;
  } catch {
    // A network/CORS failure is not proof that the provider rejected the key.
    return current;
  }
}
async function defaultAnthropicKeyProbe(key: string): Promise<boolean> {
  const response = await fetch("/api/provider-check", {
    method: "POST",
    headers: { "x-anthropic-key": key },
    cache: "no-store",
  });
  if (!response.ok) throw new Error("Anthropic key revalidation unavailable");
  const result = await response.json() as { valid?: boolean };
  if (typeof result.valid !== "boolean") throw new Error("Invalid revalidation response");
  return result.valid;
}