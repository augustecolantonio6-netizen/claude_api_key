import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { IndexedDbThreadStore } from "@/lib/store/threads";
import { reconcileStreamingMessages, STALE_STREAMING_NOTE } from "@/lib/thread-utils";
import type { Message, Thread } from "@/lib/types";

let dbSequence = 0;

function createStore(): IndexedDbThreadStore {
  return new IndexedDbThreadStore(`phase3-test-${++dbSequence}`);
}

function makeThread(id: string, messages: Message[] = []): Thread {
  const now = Date.now();
  return {
    id,
    title: `Thread ${id}`,
    createdAt: now,
    updatedAt: now,
    model: "claude-opus-4-7",
    mode: "chat",
    messages,
  };
}

function makeMessage(id: string, text: string, status: Message["status"] = "done"): Message {
  return {
    id,
    role: "user",
    text,
    attachments: [],
    status,
    createdAt: Date.now(),
  };
}

describe("Phase 3 — IndexedDB conversation memory", () => {
  it("persists threads and restores the complete conversation by id", async () => {
    const store = createStore();
    const thread = makeThread("restore-me", [makeMessage("m1", "Persisted message")]);

    await store.save(thread);

    await expect(store.get("restore-me")).resolves.toMatchObject({
      id: "restore-me",
      messages: [{ id: "m1", text: "Persisted message" }],
    });
    await expect(store.list()).resolves.toHaveLength(1);
  });

  it("searches case-insensitively across titles and message text", async () => {
    const store = createStore();
    await store.save(makeThread("alpha", [makeMessage("a1", "The QUANTUM result is here")]));
    await store.save(makeThread("needle-title"));
    await store.rename("needle-title", "A different heading");

    expect((await store.search("quantum")).map((thread) => thread.id)).toEqual(["alpha"]);
    expect((await store.search("different heading")).map((thread) => thread.id)).toEqual(["needle-title"]);
    expect(await store.search("not present")).toEqual([]);
  });

  it("renames a thread and updates its cached searchable corpus", async () => {
    const store = createStore();
    await store.save(makeThread("rename-me", [makeMessage("m1", "original body")]));

    await store.rename("rename-me", "New searchable title");

    expect((await store.search("original body")).map((thread) => thread.title)).toEqual(["New searchable title"]);
    expect((await store.search("searchable title")).map((thread) => thread.id)).toEqual(["rename-me"]);
  });

  it("prevents stale saves from resurrecting a deleted thread", async () => {
    const store = createStore();
    const thread = makeThread("delete-me", [makeMessage("m1", "must disappear")]);
    await store.save(thread);

    // remove marks the tombstone synchronously before its queued DB work.
    const deletion = store.remove("delete-me");
    await store.save({ ...thread, updatedAt: Date.now() + 60_000 });
    await deletion;

    expect(await store.get("delete-me")).toBeNull();
    expect(await store.list()).toEqual([]);
    expect(await store.search("must disappear")).toEqual([]);
  });

  it("reconciles interrupted streaming messages in the real store", async () => {
    const store = createStore();
    const thread = makeThread("interrupted", [
      makeMessage("m1", "partial answer", "streaming"),
      makeMessage("m2", "complete answer", "done"),
    ]);
    await store.save(thread);

    await expect(store.reconcileStaleStreaming()).resolves.toBe(1);
    const restored = await store.get("interrupted");
    expect(restored?.messages[0]?.status).toBe("error");
    expect(restored?.messages[0]?.text).toContain(STALE_STREAMING_NOTE);
    expect(restored?.messages[1]?.status).toBe("done");
    await expect(store.reconcileStaleStreaming()).resolves.toBe(0);
  });

  it("reconcile helper only changes streaming messages", () => {
    const result = reconcileStreamingMessages([
      makeMessage("stream", "partial", "streaming"),
      makeMessage("done", "finished", "done"),
    ]);
    expect(result.changedCount).toBe(1);
    expect(result.messages[0]?.status).toBe("error");
    expect(result.messages[0]?.text).toContain(STALE_STREAMING_NOTE);
    expect(result.messages[1]?.status).toBe("done");
  });
});
