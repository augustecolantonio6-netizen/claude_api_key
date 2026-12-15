"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Composer } from "@/components/composer";
import { SettingsDialog } from "@/components/settings-dialog";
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
import type { AppSettings, ChatMode, Message, Thread } from "@/lib/types";

export default function HomePage() {
  const [settings, setSettings] = useState<AppSettings>({ anthropicKey: null, geminiKey: null, githubToken: null, selectedModel: DEFAULT_MODEL_ID, mode: "chat" });
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [activeThread, setActiveThread] = useState<Thread | null>(null);
  const [isStreaming, setIsStreaming] = useState(false);
  const [activeError, setActiveError] = useState<{ message: string; exhausted?: boolean } | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const initialSettings = loadSettings();
        setSettings(initialSettings);
        if (!initialSettings.anthropicKey?.value && !initialSettings.geminiKey?.value) setSettingsOpen(true);
        const reconciledCount = await threadStore.reconcileStaleStreaming();
        if (active && reconciledCount > 0) setStatusBanner(`${reconciledCount} message(s) interrompu(s) ont été marqués en erreur.`);
        const refreshedKey = await runSilentKeyRevalidation();
        if (!active || !refreshedKey) return;
        setSettings((previous) => ({ ...previous, anthropicKey: refreshedKey }));
        if (refreshedKey.state === "rejected") setStatusBanner("La clé Anthropic enregistrée n'a pas pu être revalidée. Vérifiez-la dans les paramètres.");
      } catch {
        if (active) setStatusBanner("Le stockage local n'est pas disponible dans ce navigateur.");
      }
    })();
    return () => { active = false; abortControllerRef.current?.abort(); };
  }, []);

  const handleStopStream = useCallback(() => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setIsStreaming(false);
  }, []);

  const handleSendMessage = useCallback(async (text: string) => {
    if (isStreaming) return;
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

    setActiveError(null);
    const now = Date.now();
    const threadId = activeThread?.id ?? generateUuidV7();
    const userMessage: Message = {
      id: generateUuidV7(), role: "user", text, attachments: [], status: "done", createdAt: now,
    };
    const assistantMessage: Message = {
      id: generateUuidV7(), role: "assistant", text: "", attachments: [], status: "streaming", createdAt: now + 1,
    };
    const baseMessages = activeThread
      ? [...activeThread.messages, userMessage, assistantMessage]
      : [userMessage, assistantMessage];
    const workingThread: Thread = activeThread
      ? { ...activeThread, title: activeThread.messages.length === 0 ? deriveThreadTitle(text) : activeThread.title,
          model, mode: currentSettings.mode, updatedAt: now, messages: baseMessages }
      : { id: threadId, title: deriveThreadTitle(text), createdAt: now, updatedAt: now,
          model, mode: currentSettings.mode, messages: baseMessages };
    setActiveThread(workingThread);
    await threadStore.save(workingThread);

    const controller = new AbortController();
    abortControllerRef.current = controller;
    setIsStreaming(true);
    const headerName = getKeyHeaderName(provider);
    const historyForApi = baseMessages.filter((message) => message.id !== assistantMessage.id);
    let accumulatedText = "";

    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "content-type": "application/json", [headerName]: keyRecord.value },
        body: JSON.stringify({ threadId: workingThread.id, model, mode: currentSettings.mode, messages: historyForApi }),
        signal: controller.signal,
      });
      if (!response.ok) {
        const errorBody = await response.json().catch(() => ({})) as { error?: string };
        const message = errorBody.error || "Erreur lors de la communication avec le serveur de chat.";
        setActiveError({ message });
        setActiveThread((previous) => {
          if (!previous) return previous;
          const failed: Thread = { ...previous, updatedAt: Date.now(), messages: previous.messages.map((item) =>
            item.id === assistantMessage.id ? { ...item, text: message, status: "error" as const } : item) };
          void threadStore.save(failed);
          return failed;
        });
        return;
      }
      if (!response.body) throw new Error("Flux SSE vide");

      for await (const event of readSseEvents<ChatStreamEvent>(response.body, controller.signal)) {
        if (event.type === "delta") {
          accumulatedText += event.text;
          setActiveThread((previous) => {
            if (!previous) return previous;
            return { ...previous, updatedAt: Date.now(), messages: previous.messages.map((item) =>
              item.id === assistantMessage.id ? { ...item, text: accumulatedText, status: "streaming" as const } : item) };
          });
        } else if (event.type === "usage") {
          setActiveThread((previous) => previous ? ({ ...previous, messages: previous.messages.map((item) =>
            item.id === assistantMessage.id ? { ...item, usage: event.usage } : item) }) : previous);
        } else if (event.type === "error") {
          setActiveError({ message: event.message, exhausted: event.exhausted });
          if (event.exhausted && provider === "anthropic") {
            const updated = updateAnthropicKeyState("exhausted");
            setSettings((previous) => ({ ...previous, anthropicKey: updated }));
          }
          setActiveThread((previous) => {
            if (!previous) return previous;
            const failed: Thread = { ...previous, updatedAt: Date.now(), messages: previous.messages.map((item) =>
              item.id === assistantMessage.id ? { ...item, text: accumulatedText || event.message, status: "error" as const } : item) };
            void threadStore.save(failed);
            return failed;
          });
        } else if (event.type === "done") {
          setActiveThread((previous) => {
            if (!previous) return previous;
            const completed: Thread = { ...previous, updatedAt: Date.now(), messages: previous.messages.map((item) =>
              item.id === assistantMessage.id ? { ...item, text: accumulatedText, status: item.status === "error" ? "error" : "done" } : item) };
            void threadStore.save(completed);
            return completed;
          });
        }
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        const message = error instanceof Error ? error.message : "Connexion interrompue pendant la réponse.";
        setActiveError({ message });
        setActiveThread((previous) => {
          if (!previous) return previous;
          const failed: Thread = { ...previous, updatedAt: Date.now(), messages: previous.messages.map((item) =>
            item.id === assistantMessage.id ? { ...item, text: accumulatedText || message, status: "error" as const } : item) };
          void threadStore.save(failed);
          return failed;
        });
      } else {
        setActiveThread((previous) => {
          if (!previous) return previous;
          const stopped: Thread = { ...previous, updatedAt: Date.now(), messages: previous.messages.map((item) =>
            item.id === assistantMessage.id ? { ...item, text: accumulatedText, status: "done" as const } : item) };
          void threadStore.save(stopped);
          return stopped;
        });
      }
    } finally {
      setIsStreaming(false);
      abortControllerRef.current = null;
    }
  }, [activeThread, isStreaming]);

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
  const handleTriggerHunt = useCallback(() => {
    setStatusBanner("Le moteur de chasse GitHub (/api/hunt) sera ajouté en Phase 4. Le jeton GitHub peut déjà être enregistré dans les paramètres.");
  }, []);

  const keyState = settings.anthropicKey?.state ?? "absent";
  const needsAttention = keyState === "absent" || keyState === "rejected" || keyState === "exhausted";
  return (
    <div className="flex min-h-dvh flex-col bg-[#111113] text-[#f4f4f6]">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#2e2e34] bg-[#18181b] px-4 py-3">
        <div className="flex items-center gap-3">
          <span className="inline-block h-2.5 w-2.5 rounded-full bg-[#c2643f]" aria-hidden="true" />
          <h1 className="text-base font-semibold tracking-tight">{activeThread?.title ?? "claude-chat"}</h1>
          <span className="rounded bg-[#222226] px-2 py-0.5 text-xs text-[#a1a1aa]">Phase 2 · Chat SSE</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="phase2-mode" className="sr-only">Mode de réponse</label>
          <select id="phase2-mode" value={settings.mode} onChange={(event) => handleModeChange(event.target.value as ChatMode)}
            className="min-h-11 rounded-lg border border-[#2e2e34] bg-[#222226] px-3 text-sm">
            <option value="chat">Mode : chat</option><option value="work">Mode : work</option>
          </select>
          <label htmlFor="phase2-model" className="sr-only">Modèle</label>
          <select id="phase2-model" value={settings.selectedModel || DEFAULT_MODEL_ID} onChange={(event) => handleModelChange(event.target.value)}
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
      <ThreadView messages={activeThread?.messages ?? []} activeError={activeError}
        onOpenSettings={() => setSettingsOpen(true)} onTriggerHunt={handleTriggerHunt} />
      <Composer disabled={false} isStreaming={isStreaming} onSend={handleSendMessage} onStop={handleStopStream} />
      <SettingsDialog open={settingsOpen} settings={settings} onClose={() => setSettingsOpen(false)}
        onSaveAnthropicKey={handleSaveAnthropicKey} onClearAnthropicKey={handleClearAnthropicKey}
        onSaveGeminiKey={handleSaveGeminiKey} onSaveGithubToken={handleSaveGithubToken}
        onTriggerHunt={handleTriggerHunt} />
    </div>
  );
}
