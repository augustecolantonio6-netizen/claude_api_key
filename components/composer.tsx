"use client";

import { memo, useState } from "react";

interface ComposerProps {
  disabled: boolean;
  isStreaming: boolean;
  onSend: (text: string) => void;
  onStop: () => void;
}

export const Composer = memo(function Composer({ disabled, isStreaming, onSend, onStop }: ComposerProps) {
  const [draft, setDraft] = useState("");
  const submit = () => {
    const value = draft.trim();
    if (!value || disabled || isStreaming) return;
    setDraft("");
    onSend(value);
  };
  return (
    <form onSubmit={(event) => { event.preventDefault(); submit(); }} className="border-t border-[#2e2e34] bg-[#18181b] px-4 py-3">
      <div className="mx-auto flex w-full max-w-4xl items-end gap-3">
        <label htmlFor="chat-composer-input" className="sr-only">Votre message</label>
        <textarea id="chat-composer-input" rows={2} value={draft} disabled={disabled || isStreaming}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); submit(); }
          }}
          placeholder="Écrivez votre message… (Entrée pour envoyer, Maj+Entrée pour nouvelle ligne)"
          className="min-h-11 max-h-48 flex-1 resize-y rounded-xl border border-[#2e2e34] bg-[#111113] px-3.5 py-2.5 text-sm text-[#f4f4f6] placeholder:text-[#71717a] focus:border-[#c2643f] focus:outline-none disabled:opacity-60" />
        {isStreaming
          ? <button type="button" onClick={onStop} className="min-h-11 rounded-xl border border-[#c2643f] bg-[#222226] px-4 text-sm font-medium hover:bg-[#c2643f]">Arrêter</button>
          : <button type="submit" disabled={disabled || !draft.trim()} className="min-h-11 rounded-xl bg-[#c2643f] px-5 text-sm font-medium text-[#111113] hover:text-white hover:bg-[#a85230] disabled:cursor-not-allowed disabled:opacity-50">Envoyer</button>}
      </div>
    </form>
  );
});
