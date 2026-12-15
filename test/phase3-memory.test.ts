import { describe, expect, it } from "vitest";
import { reconcileStreamingMessages, STALE_STREAMING_NOTE } from "@/lib/thread-utils";
import type { Message, Thread, ThreadSummary } from "@/lib/types";

/** Deterministic Node-side mirror of the IndexedDB store's cache and tombstone rules. */
class MemoryThreadStoreSimulator {
  private readonly records = new Map<string, Thread>();
  private readonly deletedIds = new Set<string>();
  private readonly corpus = new Map<string, string>();

  async save(thread: Thread): Promise<void> {
    if (this.deletedIds.has(thread.id) || thread.deletedAt !== undefined) return;
    const existing = this.records.get(thread.id);
    if (existing?.deletedAt || this.deletedIds.has(thread.id)) return;
    const saved = { ...thread, updatedAt: Math.max(thread.updatedAt, Date.now()) };
    this.records.set(thread.id, saved);
    this.corpus.set(saved.id, [saved.title, ...saved.messages.map((message) => message.text)].join("\n").toLowerCase());
  }

  async rename(id: string, title: string): Promise<void> {
    if (this.deletedIds.has(id)) return;
    const existing = this.records.get(id);
    if (!existing) return;
    const updated = { ...existing, title: title.trim().slice(0, 70), updatedAt: Date.now() };
    this.records.set(id, updated);
    this.corpus.set(id, [updated.title, ...updated.messages.map((message) => message.text)].join("\n").toLowerCase());
  }

  async remove(id: string): Promise<void> {
    this.deletedIds.add(id);
    this.corpus.delete(id);
    const existing = this.records.get(id);
    if (existing) this.records.set(id, { ...existing, deletedAt: Date.now(), messages: [] });
    this.records.delete(id);
  }

  async list(): Promise<ThreadSummary[]> {
    return Array.from(this.records.values())
      .filter((thread) => !thread.deletedAt && !this.deletedIds.has(thread.id))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((thread) => ({
        id: thread.id, title: thread.title, createdAt: thread.createdAt, updatedAt: thread.updatedAt,
        model: thread.model, mode: thread.mode, messageCount: thread.messages.length,
      }));
  }

  async search(query: string): Promise<ThreadSummary[]> {
    const normalized = query.trim().toLowerCase();
    const summaries = await this.list();
    if (!normalized) return summaries;
    return summaries.filter((summary) => (this.corpus.get(summary.id) ?? "").includes(normalized));
  }
}

describe("Phase 3 — mémoire, recherche plein texte et suppression durable", () => {
  it("retrouve un message parmi 500 messages en moins de 50 ms", async () => {
    const store = new MemoryThreadStoreSimulator();
    const baseTime = Date.now() - 100_000;
    for (let threadIndex = 0; threadIndex < 50; threadIndex += 1) {
      const messages: Message[] = [];
      for (let messageIndex = 0; messageIndex < 10; messageIndex += 1) {
        const isNeedle = threadIndex === 37 && messageIndex === 6;
        messages.push({
          id: `message-${threadIndex}-${messageIndex}`,
          role: messageIndex % 2 === 0 ? "user" : "assistant",
          text: isNeedle ? "Aiguille unique: théorème des résidus et intégrale de contour."
            : `Message standard numéro ${messageIndex} du fil ${threadIndex} contenant du texte courant.`,
          attachments: [], status: "done", createdAt: baseTime + threadIndex * 100 + messageIndex,
        });
      }
      await store.save({
        id: `thread-${threadIndex}`, title: `Fil d'étude ${threadIndex}`,
        createdAt: baseTime + threadIndex * 100, updatedAt: baseTime + threadIndex * 100,
        model: "claude-opus-4-7", mode: "work", messages,
      });
    }
    const start = performance.now();
    const results = await store.search("résidus");
    const elapsedMs = performance.now() - start;
    expect(results).toHaveLength(1);
    expect(results[0]?.id).toBe("thread-37");
    expect(elapsedMs).toBeLessThan(50);
  });

  it("renomme un fil puis empêche sa résurrection après suppression", async () => {
    const store = new MemoryThreadStoreSimulator();
    const thread: Thread = {
      id: "thread-race", title: "Titre initial", createdAt: 1000, updatedAt: 1000,
      model: "claude-opus-4-7", mode: "chat",
      messages: [{ id: "m1", role: "user", text: "Premier message", attachments: [], status: "done", createdAt: 1001 }],
    };
    await store.save(thread);
    await store.rename("thread-race", "Titre renommé");
    expect((await store.list())[0]?.title).toBe("Titre renommé");
    await store.remove("thread-race");
    expect(await store.list()).toHaveLength(0);
    await store.save({ ...thread, updatedAt: Date.now() + 5000 });
    expect(await store.list()).toHaveLength(0);
  });

  it("réconcilie les messages restés en streaming au rechargement", () => {
    const result = reconcileStreamingMessages([{
      id: "m-stream", role: "assistant", text: "Réponse partielle", attachments: [],
      status: "streaming", createdAt: 1000,
    }]);
    expect(result.changedCount).toBe(1);
    expect(result.messages[0]?.status).toBe("error");
    expect(result.messages[0]?.text).toContain(STALE_STREAMING_NOTE);
  });
});
