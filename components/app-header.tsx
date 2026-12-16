"use client";

import { memo } from "react";
import { ModelSelector } from "@/components/model-selector";
import { DEFAULT_MODEL_ID } from "@/lib/providers";
import type { ChatMode } from "@/lib/types";

interface AppHeaderProps {
  title: string;
  mode: ChatMode;
  selectedModel: string;
  needsAttention: boolean;
  onModeChange: (mode: ChatMode) => void;
  onModelChange: (model: string) => void;
  onOpenSettings: () => void;
}

export const AppHeader = memo(function AppHeader({
  title,
  mode,
  selectedModel,
  needsAttention,
  onModeChange,
  onModelChange,
  onOpenSettings,
}: AppHeaderProps) {
  return (
    <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#2e2e34] bg-[#18181b] px-4 py-3">
      <div className="flex min-w-0 items-center gap-3">
        <span className="inline-block h-2.5 w-2.5 shrink-0 rounded-full bg-[#c2643f]" aria-hidden="true" />
        <h1 className="truncate text-base font-semibold tracking-tight">{title || "claude-chat"}</h1>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor="chat-mode" className="sr-only">Mode de réponse</label>
        <select
          id="chat-mode"
          value={mode}
          onChange={(event) => onModeChange(event.target.value as ChatMode)}
          className="min-h-11 rounded-lg border border-[#2e2e34] bg-[#222226] px-3 text-sm text-[#f4f4f6] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#c2643f]"
        >
          <option value="chat">Mode : chat</option>
          <option value="work">Mode : work</option>
        </select>
        <ModelSelector
          selectedModel={selectedModel || DEFAULT_MODEL_ID}
          onSelectModel={onModelChange}
        />
        <button
          type="button"
          onClick={onOpenSettings}
          className={
            "min-h-11 rounded-lg px-4 text-sm font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#c2643f] " +
            (needsAttention
              ? "bg-[#c2643f] text-[#111113] hover:text-white hover:bg-[#a85230]"
              : "border border-[#2e2e34] bg-[#222226] text-[#f4f4f6] hover:border-[#c2643f]")
          }
        >
          Paramètres
        </button>
      </div>
    </header>
  );
});
