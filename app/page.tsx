"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Composer } from "@/components/composer";
import { SecurityScanPanel, type SecurityScanState } from "@/components/security-scan-panel";
import { SettingsDialog } from "@/components/settings-dialog";
import { Sidebar } from "@/components/sidebar";
import { ThreadView } from "@/components/thread";
import {
  DEFAULT_MODEL_ID, getKeyHeaderName, MODEL_CATALOG, resolveProviderFromModel,
} from "@/lib/providers";
import {
  loadSettings, runSilentKeyRevalidation, saveAnthropicKeyRecord, saveChatMode,
  saveGeminiKeyValue, saveGithubTokenValue, saveSelectedModel, updateAnthropicKeyState,
} from "@/lib/store/settings";
import { threadStore } from "@/lib/store/threads";
import { deriveThreadTitle, generateUuidV7 } from "@/lib/thread-utils";
import { readSseEvents, type ChatStreamEvent } from "@/lib/sse";
import type { AppSettings, ChatMode, Message, Thread, ThreadSummary } from "@/lib/types";

const LAST_ACTIVE_THREAD_KEY = "claude-chat.active.thread";

export default function HomePage() {
  const [settings, setSettings] = useState<AppSettings>({ anthropicKey: null, geminiKey: null, githubToken: null, selectedModel: DEFAULT_MODEL_ID, mode: "chat" });
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [threads, setThreads] = useState<ThreadSummary[]>([]);
  const [activeThread, setActiveThread] = useState<Thread | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [isStreaming, setIsStreaming] = useState(false);
  const [activeError, setActiveError] = useState<{ message: string; exhausted?: boolean } | null>(null);
  const [securityScan, setSecurityScan] = useState<SecurityScanState>({ status: "idle" });
  const abortControllerRef = useRef<AbortController | null>(null);
  const sendInFlightRef = useRef(false);
  const activeThreadIdRef = useRef<string | null>(null);
  const threadListRequestRef = useRef(0);
  const selectionRequestRef = useRef(0);
  activeThreadIdRef.current = activeThread?.id ?? null;

  const refreshThreadList = useCallback(async (query?: string) => {
    const requestId = ++threadListRequestRef.current;
    const currentQuery = query !== undefined ? query : searchQuery;
    const next = currentQuery.trim() ? await threadStore.search(currentQuery) : await threadStore.list();
    if (requestId === threadListRequestRef.current) setThreads(next);
  }, [searchQuery]);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const initialSettings = loadSettings();
        setSettings(initialSettings);
        if (!initialSettings.anthropicKey?.value && !initialSettings.geminiKey?.value) setSettingsOpen(true);

        const reconciledCount = await threadStore.reconcileStaleStreaming();
        const summaries = await threadStore.list();
        if (!active) return;
        setThreads(summaries);
        if (reconciledCount > 0) {
          setStatusBanner(`${reconciledCount} message(s) interrompu(s) lors d'une session précédente ont été marqués en erreur.`);
        }

        const savedId = window.localStorage.getItem(LAST_ACTIVE_THREAD_KEY);
        const targetId = savedId && summaries.some((item) => item.id === savedId)
          ? savedId
          : summaries[0]?.id ?? null;
        if (targetId) {
          const restored = await threadStore.get(targetId);
          if (active && restored) setActiveThread(restored);
        }

        const refreshedKey = await runSilentKeyRevalidation();
        if (!active || !refreshedKey) return;
        setSettings((previous) => ({ ...previous, anthropicKey: refreshedKey }));
        if (refreshedKey.state === "rejected") {
          setStatusBanner("La clé Anthropic enregistrée n'est plus valide. Vérifiez-la dans les paramètres.");
        }
      } catch {
        if (active) setStatusBanner("Le stockage local n'est pas disponible dans ce navigateur.");
      }
    })();
    return () => { active = false; abortControllerRef.current?.abort(); };
  }, []);

  const handleSearchChange = useCallback((query: string) => {
    setSearchQuery(query);
    void refreshThreadList(query);
  }, [refreshThreadList]);

  const handleSelectThread = useCallback(async (id: string) => {
    const requestId = ++selectionRequestRef.current;
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
      setIsStreaming(false);
    }
    const selected = await threadStore.get(id);
    if (!selected || requestId !== selectionRequestRef.current) return;
    setActiveThread(selected);
    setActiveError(null);
    window.localStorage.setItem(LAST_ACTIVE_THREAD_KEY, id);
  }, []);

  const handleStartNewThread = useCallback(() => {
    selectionRequestRef.current += 1;
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
      setIsStreaming(false);
    }
    // A blank conversation is only a UI state; no IndexedDB row is created.
    setActiveThread(null);
    setActiveError(null);
    window.localStorage.removeItem(LAST_ACTIVE_THREAD_KEY);
  }, []);

  const handleRenameThread = useCallback(async (id: string, title: string) => {
    await threadStore.rename(id, title);
    setActiveThread((previous) => previous?.id === id
      ? { ...previous, title: title.trim().slice(0, 70) }
      : previous);
    await refreshThreadList();
  }, [refreshThreadList]);

  const handleDeleteThread = useCallback(async (id: string) => {
    if (activeThreadIdRef.current === id) {
      selectionRequestRef.current += 1;
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
      setIsStreaming(false);
      setActiveThread(null);
      setActiveError(null);
      window.localStorage.removeItem(LAST_ACTIVE_THREAD_KEY);
    }
    await threadStore.remove(id);
    await refreshThreadList();
  }, [refreshThreadList]);

  const handleStopStream = useCallback(() => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setIsStreaming(false);
  }, []);

  const handleSendMessage = useCallback(async (text: string) => {
    // React state updates are asynchronous; this ref closes the double-submit
    // window before the first IndexedDB await completes.
    if (sendInFlightRef.current || isStreaming) return;

    const currentSettings = loadSettings();
    const model = currentSettings.selectedModel || DEFAULT_MODEL_ID;
    const provider = resolveProviderFromModel(model);
    if (!provider) {
      setActiveError({ message: `Modèle non pris en charge : ${model}` });
      return;
    }
    const keyRecord = provider === "anthropic" ? currentSettings.anthropicKey : currentSettings.geminiKey;
    if (!keyRecord?.value || keyRecord.state === "rejected" || keyRecord.state === "exhausted") {
      setActiveError({ message: provider === "anthropic"
        ? "Aucune clé Anthropic active. Ajoutez une clé dans les paramètres."
        : "Aucune clé Google Gemini enregistrée. Ouvrez les paramètres." });
      setSettingsOpen(true);
      return;
    }

    sendInFlightRef.current = true;
    const controller = new AbortController();
    abortControllerRef.current = controller;
    setIsStreaming(true);
    setActiveError(null);

    const now = Date.now();
    const threadId = activeThread?.id ?? generateUuidV7();
    const userMessage: Message = { id: generateUuidV7(), role: "user", text, attachments: [], status: "done", createdAt: now };
    const assistantMessage: Message = { id: generateUuidV7(), role: "assistant", text: "", attachments: [], status: "streaming", createdAt: now + 1 };
    const baseMessages = activeThread
      ? [...activeThread.messages, userMessage, assistantMessage]
      : [userMessage, assistantMessage];
    const workingThread: Thread = activeThread
      ? { ...activeThread, title: activeThread.messages.length === 0 ? deriveThreadTitle(text) : activeThread.title,
          model, mode: currentSettings.mode, updatedAt: now, messages: baseMessages }
      : { id: threadId, title: deriveThreadTitle(text), createdAt: now, updatedAt: now,
          model, mode: currentSettings.mode, messages: baseMessages };

    let liveThread = workingThread;
    let accumulatedText = "";
    let streamHadError = false;

    const commitThread = (next: Thread, persist = false) => {
      liveThread = next;
      setActiveThread((previous) => previous?.id === threadId ? next : previous);
      if (persist) {
        void threadStore.save(next).then(() => refreshThreadList()).catch(() => {
          setStatusBanner("Impossible d'enregistrer la dernière mise à jour de la conversation.");
        });
      }
    };

    setActiveThread(workingThread);
    window.localStorage.setItem(LAST_ACTIVE_THREAD_KEY, workingThread.id);

    try {
      await threadStore.save(workingThread);
      await refreshThreadList();
      if (controller.signal.aborted) {
        const stopped: Thread = {
          ...liveThread,
          updatedAt: Date.now(),
          messages: liveThread.messages.map((item) =>
            item.id === assistantMessage.id ? { ...item, status: "done" as const } : item),
        };
        commitThread(stopped, true);
        return;
      }

      const headerName = getKeyHeaderName(provider);
      const historyForApi = baseMessages.filter((message) => message.id !== assistantMessage.id);
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "content-type": "application/json", [headerName]: keyRecord.value },
        body: JSON.stringify({ threadId: workingThread.id, model, mode: currentSettings.mode, messages: historyForApi }),
        signal: controller.signal,
      });

      if (!response.ok) {
        const errorBody = await response.json().catch(() => ({})) as { error?: string };
        const message = errorBody.error || "Erreur lors de la communication avec le serveur de chat.";
        if (activeThreadIdRef.current === threadId) setActiveError({ message });
        const failed: Thread = {
          ...liveThread,
          updatedAt: Date.now(),
          messages: liveThread.messages.map((item) =>
            item.id === assistantMessage.id ? { ...item, text: message, status: "error" as const } : item),
        };
        commitThread(failed, true);
        return;
      }
      if (!response.body) throw new Error("Flux SSE vide");

      for await (const event of readSseEvents<ChatStreamEvent>(response.body, controller.signal)) {
        if (event.type === "delta") {
          accumulatedText += event.text;
          commitThread({
            ...liveThread,
            updatedAt: Date.now(),
            messages: liveThread.messages.map((item) =>
              item.id === assistantMessage.id ? { ...item, text: accumulatedText, status: "streaming" as const } : item),
          });
        } else if (event.type === "usage") {
          commitThread({
            ...liveThread,
            messages: liveThread.messages.map((item) =>
              item.id === assistantMessage.id ? { ...item, usage: event.usage } : item),
          });
        } else if (event.type === "error") {
          streamHadError = true;
          if (activeThreadIdRef.current === threadId) {
            setActiveError({ message: event.message, exhausted: event.exhausted });
          }
          if (event.exhausted && provider === "anthropic") {
            const updated = updateAnthropicKeyState("exhausted");
            setSettings((previous) => ({ ...previous, anthropicKey: updated }));
          }
          const failed: Thread = {
            ...liveThread,
            updatedAt: Date.now(),
            messages: liveThread.messages.map((item) =>
              item.id === assistantMessage.id
                ? { ...item, text: accumulatedText || event.message, status: "error" as const }
                : item),
          };
          commitThread(failed, true);
        } else if (event.type === "done") {
          const completed: Thread = {
            ...liveThread,
            updatedAt: Date.now(),
            messages: liveThread.messages.map((item) =>
              item.id === assistantMessage.id
                ? { ...item, text: accumulatedText, status: streamHadError ? "error" as const : "done" as const }
                : item),
          };
          commitThread(completed, true);
        }
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        const message = error instanceof Error ? error.message : "Connexion interrompue pendant la réponse.";
        if (activeThreadIdRef.current === threadId) setActiveError({ message });
        const failed: Thread = {
          ...liveThread,
          updatedAt: Date.now(),
          messages: liveThread.messages.map((item) =>
            item.id === assistantMessage.id ? { ...item, text: accumulatedText || message, status: "error" as const } : item),
        };
        commitThread(failed, true);
      } else {
        const stopped: Thread = {
          ...liveThread,
          updatedAt: Date.now(),
          messages: liveThread.messages.map((item) =>
            item.id === assistantMessage.id ? { ...item, text: accumulatedText, status: "done" as const } : item),
        };
        commitThread(stopped, true);
      }
    } finally {
      sendInFlightRef.current = false;
      if (abortControllerRef.current === controller) abortControllerRef.current = null;
      setIsStreaming(false);
    }
  }, [activeThread, isStreaming, refreshThreadList]);

  const handleSaveAnthropicKey = useCallback((value: string) => {
    const record = { value, verifiedAt: Date.now(), state: "active" as const };
    saveAnthropicKeyRecord(record);
    setSettings((previous) => ({ ...previous, anthropicKey: record }));
    setActiveError(null);
    setStatusBanner("Clé Anthropic enregistrée localement.");
  }, []);
  const handleClearAnthropicKey = useCallback(() => {
    saveAnthropicKeyRecord(null);
    setSettings((previous) => ({ ...previous, anthropicKey: null }));
    setStatusBanner("Clé Anthropic supprimée.");
  }, []);
  const handleSaveGeminiKey = useCallback((value: string) => {
    saveGeminiKeyValue(value);
    setSettings(loadSettings());
    setActiveError(null);
    setStatusBanner("Clé Gemini enregistrée localement.");
  }, []);
  const handleSaveGithubToken = useCallback((value: string) => {
    saveGithubTokenValue(value);
    setSettings(loadSettings());
    setStatusBanner("Jeton GitHub mis à jour.");
  }, []);
  const handleModeChange = useCallback((mode: ChatMode) => {
    saveChatMode(mode);
    setSettings((previous) => ({ ...previous, mode }));
  }, []);
  const handleModelChange = useCallback((model: string) => {
    saveSelectedModel(model);
    setSettings((previous) => ({ ...previous, selectedModel: model }));
  }, []);
  const handleSecurityScan = useCallback(async () => {
    const githubToken = loadSettings().githubToken;
    if (!githubToken) {
      setStatusBanner("Ajoutez un jeton GitHub dans les paramètres pour analyser ce dépôt.");
      setSettingsOpen(true);
      return;
    }
    setSecurityScan({ status: "running" });
    try {
      const response = await fetch("/api/security-scan", {
        method: "POST",
        headers: { "x-github-token": githubToken },
      });
      const result = await response.json() as {
        error?: string; repository?: string; scannedFiles?: number; skippedFiles?: number;
        truncated?: boolean; findings?: SecurityScanState["findings"];
      };
      if (!response.ok) throw new Error(result.error || "Le scan GitHub a échoué.");
      setSecurityScan({
        status: "complete",
        repository: result.repository,
        scannedFiles: result.scannedFiles,
        skippedFiles: result.skippedFiles,
        truncated: result.truncated,
        findings: result.findings ?? [],
      });
      setStatusBanner((result.findings?.length ?? 0) > 0
        ? `${result.findings!.length} exposition(s) potentielle(s) détectée(s). Consultez le rapport du scan.`
        : "Scan terminé : aucun motif de clé pris en charge détecté.");
    } catch (error) {
      setSecurityScan({
        status: "error",
        error: error instanceof Error ? error.message : "Le scan GitHub a échoué.",
      });
    }
  }, []);

  const keyState = settings.anthropicKey?.state ?? "absent";
  const needsAttention = keyState === "absent" || keyState === "rejected" || keyState === "exhausted";

  return (
    <div className="flex min-h-dvh flex-col bg-[#111113] text-[#f4f4f6]">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#2e2e34] bg-[#18181b] px-4 py-3">
        <div className="flex items-center gap-3">
          <span className="inline-block h-2.5 w-2.5 rounded-full bg-[#c2643f]" aria-hidden="true" />
          <h1 className="text-base font-semibold tracking-tight">{activeThread?.title ?? "claude-chat"}</h1>
          <span className="rounded bg-[#222226] px-2 py-0.5 text-xs text-[#a1a1aa]">Phase 4 · Scan dépôt</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="phase3-mode" className="sr-only">Mode de réponse</label>
          <select id="phase3-mode" value={settings.mode} onChange={(event) => handleModeChange(event.target.value as ChatMode)}
            className="min-h-11 rounded-lg border border-[#2e2e34] bg-[#222226] px-3 text-sm">
            <option value="chat">Mode : chat</option><option value="work">Mode : work</option>
          </select>
          <label htmlFor="phase3-model" className="sr-only">Modèle</label>
          <select id="phase3-model" value={settings.selectedModel || DEFAULT_MODEL_ID} onChange={(event) => handleModelChange(event.target.value)}
            className="min-h-11 rounded-lg border border-[#2e2e34] bg-[#222226] px-3 text-sm">
            {MODEL_CATALOG.map((model) => <option key={model.id} value={model.id}>{model.label}</option>)}
          </select>
          <button type="button" onClick={() => setSettingsOpen(true)}
            className={`min-h-11 rounded-lg px-4 text-sm font-medium transition-colors ${needsAttention ? "bg-[#c2643f] text-white hover:bg-[#a85230]" : "border border-[#2e2e34] bg-[#222226] hover:border-[#c2643f]"}`}>
            Paramètres
          </button>
        </div>
      </header>
      {statusBanner && <div role="status" aria-live="polite" className="border-b border-[#2e2e34] bg-[#18181b] px-4 py-2.5 text-sm">{statusBanner}</div>}
      <SecurityScanPanel state={securityScan} onDismiss={() => setSecurityScan({ status: "idle" })} />
      <div className="flex flex-1 flex-col md:flex-row">
        <Sidebar threads={threads} activeThreadId={activeThread?.id ?? null} searchQuery={searchQuery}
          onSearchChange={handleSearchChange} onSelectThread={handleSelectThread}
          onStartNewThread={handleStartNewThread} onRenameThread={handleRenameThread}
          onDeleteThread={handleDeleteThread} />
        <div className="flex min-h-0 flex-1 flex-col">
          <ThreadView messages={activeThread?.messages ?? []} activeError={activeError}
            onOpenSettings={() => setSettingsOpen(true)} onSecurityScan={handleSecurityScan} />
          <Composer disabled={false} isStreaming={isStreaming} onSend={handleSendMessage} onStop={handleStopStream} />
        </div>
      </div>
      <SettingsDialog open={settingsOpen} settings={settings} onClose={() => setSettingsOpen(false)}
        onSaveAnthropicKey={handleSaveAnthropicKey} onClearAnthropicKey={handleClearAnthropicKey}
        onSaveGeminiKey={handleSaveGeminiKey} onSaveGithubToken={handleSaveGithubToken}
        onSecurityScan={handleSecurityScan} />
    </div>
  );
}
