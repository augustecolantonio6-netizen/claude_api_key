import { describe, expect, it } from "vitest";
import { resolveProviderFromModel, selectHighestCapabilityAnthropicModel } from "@/lib/providers";
import { deriveThreadTitle, generateUuidV7, maskSecretPrefix, maskSecretSuffix, reconcileStreamingMessages, STALE_STREAMING_NOTE } from "@/lib/thread-utils";
import type { Message } from "@/lib/types";

describe("Phase 1 foundation",()=>{
  it("generates a valid UUID v7",()=>{
    expect(generateUuidV7()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
  it("derives and truncates a useful title",()=>{
    expect(deriveThreadTitle("Explique la démonstration par récurrence. Détails ensuite.")).toBe("Explique la démonstration par récurrence.");
    const title=deriveThreadTitle("Concevoir une architecture modulaire en TypeScript strict avec gestion explicite des erreurs réseau et des flux");
    expect(title.length).toBeLessThanOrEqual(71); expect(title.endsWith("…")).toBe(true);
  });
  it("marks interrupted streaming messages as errors",()=>{
    const messages:Message[]=[{id:"1",role:"assistant",text:"Réponse partielle",attachments:[],status:"streaming",createdAt:1}];
    const result=reconcileStreamingMessages(messages);
    expect(result.changedCount).toBe(1); expect(result.messages[0]?.status).toBe("error");
    expect(result.messages[0]?.text).toContain(STALE_STREAMING_NOTE);
  });
  it("selects the highest Claude family and resolves providers",()=>{
    expect(selectHighestCapabilityAnthropicModel(["claude-sonnet-4-5-20250929","claude-haiku-4-5","claude-opus-4-7","claude-sonnet-4-6"])).toBe("claude-opus-4-7");
    expect(resolveProviderFromModel("claude-opus-4-7")).toBe("anthropic");
    expect(resolveProviderFromModel("gemini-2.5-pro")).toBe("google");
    expect(resolveProviderFromModel("unknown")).toBeNull();
  });
  it("compares model versions numerically within the same family",()=>{
    expect(selectHighestCapabilityAnthropicModel([
      "claude-sonnet-4-9",
      "claude-sonnet-4-10",
      "claude-opus-4-6"
    ])).toBe("claude-opus-4-6");
    expect(selectHighestCapabilityAnthropicModel([
      "claude-sonnet-4-9",
      "claude-sonnet-4-10"
    ])).toBe("claude-sonnet-4-10");
  });
  it("normalizes whitespace before deriving the first sentence",()=>{
    expect(deriveThreadTitle("  Bonjour   tout le monde.   Deuxième phrase. ")).toBe("Bonjour tout le monde.");
  });
  it("masks credentials for display",()=>{
    const secret="sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789ABCDEFGHIJKLMNOPQAA";
    expect(maskSecretPrefix(secret)).toBe("sk-ant-api03…");
    expect(maskSecretSuffix(secret)).toBe("••••••NOPQAA");
  });
});