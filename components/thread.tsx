"use client";

import { memo, useEffect, useState } from "react";
import type { Message } from "@/lib/types";

interface ThreadViewProps {
  messages: Message[];
  activeError: { message: string; exhausted?: boolean } | null;
  onOpenSettings: () => void;
  onTriggerHunt: () => void;
}

function escapeHtml(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

function renderMarkdownLiteHtml(markdown: string): string {
  const codeRegex = /```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g;
  const segments: Array<{ kind: "text" | "code"; content: string; lang?: string }> = [];
  let lastIndex = 0;
  for (const match of markdown.matchAll(codeRegex)) {
    const index = match.index ?? 0;
    if (index > lastIndex) segments.push({ kind: "text", content: markdown.slice(lastIndex, index) });
    segments.push({ kind: "code", lang: match[1] || "texte", content: match[2] ?? "" });
    lastIndex = index + match[0].length;
  }
  if (lastIndex < markdown.length) segments.push({ kind: "text", content: markdown.slice(lastIndex) });
  return segments.map((segment) => {
    if (segment.kind === "code") {
      return `<pre class="my-2.5 overflow-x-auto rounded-lg border border-[#2e2e34] bg-[#111113] p-3 text-xs leading-relaxed text-[#f4f4f6]"><code>${escapeHtml(segment.content.replace(/\n$/, ""))}</code></pre>`;
    }
    const escaped = escapeHtml(segment.content)
      .replace(/^### (.+)$/gm, '<h3 class="mt-3 mb-1.5 text-sm font-semibold text-[#f4f4f6]">$1</h3>')
      .replace(/^## (.+)$/gm, '<h2 class="mt-3.5 mb-1.5 text-base font-semibold text-[#f4f4f6]">$1</h2>')
      .replace(/^# (.+)$/gm, '<h1 class="mt-4 mb-2 text-lg font-semibold text-[#f4f4f6]">$1</h1>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong class="font-semibold text-[#f4f4f6]">$1</strong>')
      .replace(/\*([^*\n]+)\*/g, '<em class="italic">$1</em>')
      .replace(/`([^`\n]+)`/g, '<code class="rounded bg-[#222226] px-1.5 py-0.5 text-xs text-[#f4f4f6]">$1</code>')
      .replace(/\n\n+/g, '</p><p class="mt-2.5 leading-relaxed">')
      .replace(/\n/g, "<br />");
    return `<p class="leading-relaxed">${escaped}</p>`;
  }).join("");
}

const DeferredMarkdownBody = memo(function DeferredMarkdownBody({ text, isStreaming }: { text: string; isStreaming: boolean }) {
  const [renderedText, setRenderedText] = useState(text);
  useEffect(() => {
    if (!isStreaming) { setRenderedText(text); return; }
    let frame = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
      frame = window.requestAnimationFrame(() => setRenderedText(text));
    } else {
      timer = setTimeout(() => setRenderedText(text), 16);
    }
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      if (timer) clearTimeout(timer);
    };
  }, [text, isStreaming]);
  return <div className="break-words text-sm text-[#f4f4f6]" dangerouslySetInnerHTML={{ __html: renderMarkdownLiteHtml(renderedText) }} />;
});

const MessageRow = memo(function MessageRow({ message }: { message: Message }) {
  const isUser = message.role === "user";
  return (
    <article className={`rounded-xl border p-4 ${isUser ? "ml-auto max-w-2xl border-[#c2643f]/50 bg-[#222226]" : "mr-auto max-w-3xl border-[#2e2e34] bg-[#18181b]"}`}>
      <div className="mb-1.5 flex items-center justify-between gap-2 text-xs text-[#a1a1aa]">
        <span className="font-medium text-[#f4f4f6]">{isUser ? "Vous" : "Assistant"}</span>
        <span>{message.status === "streaming" ? "Réponse en cours…" : message.status === "error" ? "Erreur" : message.usage ? `${message.usage.inputTokens} in / ${message.usage.outputTokens} out` : ""}</span>
      </div>
      <DeferredMarkdownBody text={message.text} isStreaming={message.status === "streaming"} />
    </article>
  );
});

export const ThreadView = memo(function ThreadView({ messages, activeError, onOpenSettings, onTriggerHunt }: ThreadViewProps) {
  return (
    <div className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-4 px-4 py-6">
      {messages.length === 0
        ? <div className="my-auto rounded-xl border border-[#2e2e34] bg-[#18181b] p-6 text-center">
            <h2 className="text-base font-semibold text-[#f4f4f6]">Nouvelle conversation</h2>
            <p className="mt-2 text-sm text-[#a1a1aa]">Écrivez un message ci-dessous pour démarrer un échange en streaming.</p>
          </div>
        : messages.map((message) => <MessageRow key={message.id} message={message} />)}
      {activeError && <div role="alert" className="rounded-xl border border-[#c2643f] bg-[#18181b] p-4">
        <p className="text-sm font-medium text-[#f4f4f6]">{activeError.message}</p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button type="button" onClick={onTriggerHunt} className="min-h-11 rounded-lg bg-[#c2643f] px-4 text-sm font-medium text-white hover:bg-[#a85230]">Scanner mon dépôt</button>
          <button type="button" onClick={onOpenSettings} className="min-h-11 rounded-lg border border-[#2e2e34] bg-[#222226] px-4 text-sm font-medium hover:border-[#c2643f]">Ouvrir les paramètres</button>
        </div>
      </div>}
    </div>
  );
});
