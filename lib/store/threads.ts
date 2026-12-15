import { openDB, type DBSchema, type IDBPDatabase } from "idb";
import { reconcileStreamingMessages, toThreadSummary } from "@/lib/thread-utils";
import type { Thread, ThreadStore, ThreadSummary } from "@/lib/types";

const DB_NAME = "claude-chat-db";
const DB_VERSION = 1;
const THREADS_STORE = "threads";
interface ClaudeChatDbSchema extends DBSchema {
  threads: { key: string; value: Thread; indexes: { "by-updatedAt": number } };
}
export class IndexedDbThreadStore implements ThreadStore {
  private dbPromise: Promise<IDBPDatabase<ClaudeChatDbSchema>> | null = null;
  private readonly deletedIds = new Set<string>();
  private readonly queues = new Map<string, Promise<void>>();
  private getDb(): Promise<IDBPDatabase<ClaudeChatDbSchema>> {
    if (!this.dbPromise) this.dbPromise = openDB<ClaudeChatDbSchema>(DB_NAME,DB_VERSION,{
      upgrade(db) {
        if (!db.objectStoreNames.contains(THREADS_STORE)) {
          const store = db.createObjectStore(THREADS_STORE,{keyPath:"id"});
          store.createIndex("by-updatedAt","updatedAt");
        }
      }
    });
    return this.dbPromise;
  }
  private enqueue<T>(id: string, fn: () => Promise<T>): Promise<T> {
    const previous = this.queues.get(id) ?? Promise.resolve();
    const run = previous.catch(() => undefined).then(fn);
    this.queues.set(id,run.then(() => undefined,() => undefined));
    return run;
  }
  async list(): Promise<ThreadSummary[]> {
    const db = await this.getDb();
    const all = await db.getAllFromIndex(THREADS_STORE,"by-updatedAt");
    return all.filter(t => !t.deletedAt && !this.deletedIds.has(t.id)).sort((a,b)=>b.updatedAt-a.updatedAt).map(toThreadSummary);
  }
  async get(id: string): Promise<Thread | null> {
    if (this.deletedIds.has(id)) return null;
    const item = await (await this.getDb()).get(THREADS_STORE,id);
    return !item || item.deletedAt ? null : item;
  }
  async save(thread: Thread): Promise<void> {
    return this.enqueue(thread.id,async()=>{
      if (this.deletedIds.has(thread.id) || thread.deletedAt !== undefined) return;
      const db = await this.getDb();
      const existing = await db.get(THREADS_STORE,thread.id);
      if (existing?.deletedAt || this.deletedIds.has(thread.id)) return;
      await db.put(THREADS_STORE,{...thread,updatedAt:Math.max(thread.updatedAt,Date.now())});
    });
  }
  async rename(id: string,title: string): Promise<void> {
    return this.enqueue(id,async()=>{
      if (this.deletedIds.has(id)) return;
      const value = title.trim(); if (!value) return;
      const db = await this.getDb(); const existing = await db.get(THREADS_STORE,id);
      if (!existing || existing.deletedAt) return;
      await db.put(THREADS_STORE,{...existing,title:value.slice(0,70),updatedAt:Date.now()});
    });
  }
  async remove(id: string): Promise<void> {
    this.deletedIds.add(id);
    return this.enqueue(id,async()=>{
      const db = await this.getDb(); const existing = await db.get(THREADS_STORE,id);
      if (existing) await db.put(THREADS_STORE,{...existing,deletedAt:Date.now(),messages:[]});
      await db.delete(THREADS_STORE,id);
    });
  }
  async search(query: string): Promise<ThreadSummary[]> {
    const q=query.trim().toLowerCase(); const all=await this.list(); if (!q) return all;
    const db=await this.getDb(); const matched:ThreadSummary[]=[];
    for (const summary of all) {
      if (summary.title.toLowerCase().includes(q)) { matched.push(summary); continue; }
      const thread=await db.get(THREADS_STORE,summary.id);
      if (thread && !thread.deletedAt && thread.messages.some(m=>m.text.toLowerCase().includes(q))) matched.push(summary);
    }
    return matched;
  }
  async reconcileStaleStreaming(): Promise<number> {
    const db=await this.getDb(); const all=await db.getAll(THREADS_STORE); let changed=0;
    for (const thread of all) {
      if (thread.deletedAt || this.deletedIds.has(thread.id)) continue;
      const result=reconcileStreamingMessages(thread.messages);
      if (result.changedCount) {
        changed+=result.changedCount;
        await db.put(THREADS_STORE,{...thread,messages:result.messages,updatedAt:Date.now()});
      }
    }
    return changed;
  }
}
export const threadStore: ThreadStore = new IndexedDbThreadStore();