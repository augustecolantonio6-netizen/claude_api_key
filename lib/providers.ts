import type { Provider } from "@/lib/types";

export interface ModelCatalogEntry { id: string; label: string; provider: Provider; family: "opus" | "sonnet" | "haiku" | "gemini"; rank: number }
export const MODEL_CATALOG: ModelCatalogEntry[] = [
  { id: "claude-opus-4-7", label: "Claude Opus 4.7", provider: "anthropic", family: "opus", rank: 300 },
  { id: "claude-sonnet-4-6", label: "Claude Sonnet 4.6", provider: "anthropic", family: "sonnet", rank: 200 },
  { id: "claude-haiku-4-5", label: "Claude Haiku 4.5", provider: "anthropic", family: "haiku", rank: 100 },
  { id: "gemini-3.8-flash", label: "Gemini 3.8 Flash", provider: "google", family: "gemini", rank: 280 },
  { id: "gemini-3.5-flash-lite", label: "Gemini 3.5 Flash-Lite", provider: "google", family: "gemini", rank: 240 },
  { id: "gemini-2.5-pro", label: "Gemini 2.5 Pro (legacy alias)", provider: "google", family: "gemini", rank: 250 },
  { id: "gemini-2.5-flash", label: "Gemini 2.5 Flash (legacy alias)", provider: "google", family: "gemini", rank: 150 }
];
export const DEFAULT_MODEL_ID = "claude-opus-4-7";
export const ANTHROPIC_VERSION_HEADER = "2026-10-21";
export function resolveProviderFromModel(model: string): Provider | null {
  const normalized = model.trim().toLowerCase();
  const known = MODEL_CATALOG.find(entry => entry.id.toLowerCase() === normalized);
  if (known) return known.provider;
  if (normalized.startsWith("claude-")) return "anthropic";
  if (normalized.startsWith("gemini-")) return "google";
  return null;
}
export function getKeyHeaderName(provider: Provider): "x-anthropic-key" | "x-gemini-key" {
  return provider === "anthropic" ? "x-anthropic-key" : "x-gemini-key";
}
function familyTier(id: string): number {
  const value = id.toLowerCase();
  return value.includes("opus") ? 3 : value.includes("sonnet") ? 2 : value.includes("haiku") ? 1 : 0;
}
function versionTuple(id: string): number[] {
  return (id.replace(/-\d{8}$/, "").match(/\d+/g) ?? []).map(Number);
}
export function selectHighestCapabilityAnthropicModel(ids: string[]): string | null {
  const candidates = ids.map(id => id.trim()).filter(id => id.toLowerCase().startsWith("claude-") && familyTier(id) > 0);
  candidates.sort((a,b) => {
    const tier = familyTier(b) - familyTier(a);
    if (tier) return tier;
    const av = versionTuple(a), bv = versionTuple(b);
    for (let i=0; i<Math.max(av.length,bv.length); i++) {
      const diff = (bv[i] ?? 0) - (av[i] ?? 0);
      if (diff) return diff;
    }
    return b.localeCompare(a);
  });
  return candidates[0] ?? null;
}