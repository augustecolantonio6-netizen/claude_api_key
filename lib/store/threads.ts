import { openDB, type DBSchema, type IDBPDatabase } from "idb";
import { reconcileStreamingMessages, toThreadSummary } from "@/lib/thread-utils";
import type { Thread, ThreadStore, ThreadSummary } from "@/lib/types";

const DB_NAME = "claude-chat-db";
const DB_VERSION = 1;
const THREADS_STORE = "threads";

interface ClaudeChatDbSchema extends DBSchema {
  threads: {
    key: string;
    value: Thread;
    indexes: { "by-updatedAt": number };
  };
}

export class IndexedDbThreadStore implements ThreadStore {
  private dbPromise: Promise<IDBPDatabase<ClaudeChatDbSchema>> | null = null;
  // A local tombstone blocks stale async writes after a deletion starts.
  private readonly deletedIds = new Set<string>();
  // Serialize mutations for each thread so saves cannot overtake deletes.
  private readonly queues = new Map<string, Promise<void>>();
  // Lowercased title + message corpus avoids rereading IndexedDB on each query.
  private readonly searchCorpus = new Map<string, string>();

  constructor(private readonly dbName = DB_NAME) {}

  private getDb(): Promise<IDBPDatabase<ClaudeChatDbSchema>> {
    if (!this.dbPromise) {
      this.dbPromise = openDB<ClaudeChatDbSchema>(this.dbName, DB_VERSION, {
        upgrade(db) {
          if (!db.objectStoreNames.contains(THREADS_STORE)) {
            const store = db.createObjectStore(THREADS_STORE, { keyPath: "id" });
            store.createIndex("by-updatedAt", "updatedAt");
          }
        },
      });
    }
    return this.dbPromise;
  }

  private updateCorpusCache(thread: Thread): void {
    this.searchCorpus.set(
      thread.id,
      [thread.title, ...thread.messages.map((message) => message.text)]
        .join("\n")
        .toLowerCase(),
    );
  }

  private enqueue<T>(threadId: string, operation: () => Promise<T>): Promise<T> {
    const previous = this.queues.get(threadId) ?? Promise.resolve();
    const run = previous.catch(() => undefined).then(operation);
    this.queues.set(threadId, run.then(() => undefined, () => undefined));
    return run;
  }

  async list(): Promise<ThreadSummary[]> {
    const db = await this.getDb();
    const all = await db.getAllFromIndex(THREADS_STORE, "by-updatedAt");
    return all
      .filter((thread) => !thread.deletedAt && !this.deletedIds.has(thread.id))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((thread) => {
        if (!this.searchCorpus.has(thread.id)) this.updateCorpusCache(thread);
        return toThreadSummary(thread);
      });
  }

  async get(id: string): Promise<Thread | null> {
    if (this.deletedIds.has(id)) return null;
    const thread = await (await this.getDb()).get(THREADS_STORE, id);
    if (!thread || thread.deletedAt || this.deletedIds.has(id)) return null;
    this.updateCorpusCache(thread);
    return thread;
  }

  async save(thread: Thread): Promise<void> {
    return this.enqueue(thread.id, async () => {
      if (this.deletedIds.has(thread.id) || thread.deletedAt !== undefined) return;
      const db = await this.getDb();
      const existing = await db.get(THREADS_STORE, thread.id);
      if (existing?.deletedAt || this.deletedIds.has(thread.id)) return;
      const nextThread = { ...thread, updatedAt: Math.max(thread.updatedAt, Date.now()) };
      await db.put(THREADS_STORE, nextThread);
      this.updateCorpusCache(nextThread);
    });
  }

  async rename(id: string, title: string): Promise<void> {
    return this.enqueue(id, async () => {
      if (this.deletedIds.has(id)) return;
      const trimmed = title.trim();
      if (!trimmed) return;
      const db = await this.getDb();
      const existing = await db.get(THREADS_STORE, id);
      if (!existing || existing.deletedAt || this.deletedIds.has(id)) return;
      const updated = { ...existing, title: trimmed.slice(0, 70), updatedAt: Date.now() };
      await db.put(THREADS_STORE, updated);
      this.updateCorpusCache(updated);
    });
  }

  async remove(id: string): Promise<void> {
    // Hide immediately, before waiting for queued physical deletion.
    this.deletedIds.add(id);
    this.searchCorpus.delete(id);
    return this.enqueue(id, async () => {
      const db = await this.getDb();
      const existing = await db.get(THREADS_STORE, id);
      if (existing) {
        await db.put(THREADS_STORE, { ...existing, deletedAt: Date.now(), messages: [] });
      }
      await db.delete(THREADS_STORE, id);
    });
  }

  async search(query: string): Promise<ThreadSummary[]> {
    const normalized = query.trim().toLowerCase();
    const summaries = await this.list();
    if (!normalized) return summaries;

    const missingIds = summaries
      .map((summary) => summary.id)
      .filter((id) => !this.searchCorpus.has(id));

    if (missingIds.length > 0) {
      const db = await this.getDb();
      for (const id of missingIds) {
        const thread = await db.get(THREADS_STORE, id);
        if (thread && !thread.deletedAt && !this.deletedIds.has(id)) {
          this.updateCorpusCache(thread);
        }
      }
    }

    return summaries.filter((summary) => {
      const corpus = this.searchCorpus.get(summary.id);
      return corpus !== undefined
        ? corpus.includes(normalized)
        : summary.title.toLowerCase().includes(normalized);
    });
  }

  async reconcileStaleStreaming(): Promise<number> {
    const db = await this.getDb();
    const ids = (await db.getAllKeys(THREADS_STORE)).filter(
      (id): id is string => typeof id === "string",
    );
    let totalChanged = 0;

    // Reconcile through the same per-thread queue as save/rename/delete. This
    // prevents a reload recovery write from racing a deletion or a newer save.
    for (const id of ids) {
      const changed = await this.enqueue(id, async () => {
        if (this.deletedIds.has(id)) return 0;
        const current = await db.get(THREADS_STORE, id);
        if (!current || current.deletedAt || this.deletedIds.has(id)) return 0;
        const result = reconcileStreamingMessages(current.messages);
        if (result.changedCount === 0) return 0;
        const reconciled = { ...current, messages: result.messages, updatedAt: Date.now() };
        await db.put(THREADS_STORE, reconciled);
        this.updateCorpusCache(reconciled);
        return result.changedCount;
      });
      totalChanged += changed;
    }
    return totalChanged;
  }
}

export const threadStore: ThreadStore = new IndexedDbThreadStore();
