"use client";

import { memo, useState } from "react";
import type { ThreadSummary } from "@/lib/types";

interface SidebarProps {
  threads: ThreadSummary[];
  activeThreadId: string | null;
  searchQuery: string;
  onSearchChange: (query: string) => void;
  onSelectThread: (id: string) => void;
  onStartNewThread: () => void;
  onRenameThread: (id: string, title: string) => void;
  onDeleteThread: (id: string) => void;
}

export const Sidebar = memo(function Sidebar({
  threads,
  activeThreadId,
  searchQuery,
  onSearchChange,
  onSelectThread,
  onStartNewThread,
  onRenameThread,
  onDeleteThread,
}: SidebarProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState("");

  const startEditing = (thread: ThreadSummary) => {
    setEditingId(thread.id);
    setDraftTitle(thread.title);
  };

  const commitEdit = (id: string) => {
    const trimmed = draftTitle.trim();
    if (trimmed) onRenameThread(id, trimmed);
    setEditingId(null);
    setDraftTitle("");
  };

  return (
    <aside aria-label="Historique des conversations"
      className="flex max-h-[42vh] w-full shrink-0 flex-col border-b border-[#2e2e34] bg-[#18181b] md:max-h-none md:w-72 md:border-b-0 md:border-r">
      <div className="flex flex-col gap-2.5 border-b border-[#2e2e34] p-3">
        <button type="button" onClick={onStartNewThread}
          className="min-h-11 w-full rounded-lg bg-[#c2643f] px-4 text-sm font-medium text-[#111113] hover:text-white hover:bg-[#a85230]">
          Nouvelle conversation
        </button>
        <label htmlFor="thread-search-input" className="sr-only">Rechercher dans les conversations</label>
        <input id="thread-search-input" type="search" value={searchQuery}
          onChange={(event) => onSearchChange(event.target.value)}
          placeholder="Rechercher un titre ou un message…"
          className="min-h-11 w-full rounded-lg border border-[#2e2e34] bg-[#111113] px-3 text-sm text-[#f4f4f6] placeholder:text-[#a1a1aa] focus:border-[#c2643f] focus:outline-none" />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {threads.length === 0 ? (
          <p className="px-3 py-6 text-center text-sm text-[#a1a1aa]">
            {searchQuery.trim() ? "Aucune conversation correspondante." : "Aucune conversation enregistrée."}
          </p>
        ) : (
          <ul className="space-y-1.5">
            {threads.map((thread) => {
              const selected = thread.id === activeThreadId;
              const editing = editingId === thread.id;
              return (
                <li key={thread.id}
                  className={`group rounded-lg border transition-colors ${selected ? "border-[#c2643f] bg-[#222226]" : "border-transparent bg-[#18181b] hover:border-[#2e2e34] hover:bg-[#222226]/70"}`}>
                  {editing ? (
                    <div className="flex items-center gap-1.5 p-2">
                      <label htmlFor={`rename-${thread.id}`} className="sr-only">Renommer la conversation</label>
                      <input id={`rename-${thread.id}`} type="text" autoFocus value={draftTitle}
                        onChange={(event) => setDraftTitle(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") { event.preventDefault(); commitEdit(thread.id); }
                          if (event.key === "Escape") { event.preventDefault(); setEditingId(null); }
                        }}
                        className="min-h-11 min-w-0 flex-1 rounded border border-[#c2643f] bg-[#111113] px-2.5 text-sm text-[#f4f4f6] focus:outline-none" />
                      <button type="button" onClick={() => commitEdit(thread.id)}
                        aria-label="Valider le nouveau titre"
                        className="flex min-h-11 min-w-11 items-center justify-center rounded bg-[#c2643f] px-2.5 text-xs font-medium text-[#111113] hover:text-white hover:bg-[#a85230]">OK</button>
                    </div>
                  ) : (
                    <div className="flex items-center justify-between gap-1 p-1.5">
                      <button type="button" onClick={() => onSelectThread(thread.id)}
                        className="flex min-h-11 min-w-0 flex-1 flex-col items-start justify-center rounded px-2.5 py-1.5 text-left">
                        <span className="line-clamp-1 text-sm font-medium text-[#f4f4f6]">{thread.title}</span>
                        <span className="text-xs text-[#a1a1aa]">{thread.messageCount} message{thread.messageCount > 1 ? "s" : ""}</span>
                      </button>
                      <div className="flex items-center gap-1">
                        <button type="button" onClick={() => startEditing(thread)}
                          aria-label={`Renommer « ${thread.title} »`}
                          className="flex min-h-11 min-w-11 items-center justify-center rounded text-sm text-[#a1a1aa] hover:bg-[#111113] hover:text-[#f4f4f6]">✎</button>
                        <button type="button" onClick={() => onDeleteThread(thread.id)}
                          aria-label={`Supprimer « ${thread.title} »`}
                          className="flex min-h-11 min-w-11 items-center justify-center rounded text-sm text-[#a1a1aa] hover:bg-[#111113] hover:text-[#f4f4f6]">×</button>
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </aside>
  );
});
