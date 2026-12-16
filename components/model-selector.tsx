"use client";

import { memo, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { MODEL_CATALOG, resolveProviderFromModel, type ModelCatalogEntry } from "@/lib/providers";
import type { Provider } from "@/lib/types";

interface ModelSelectorProps {
  selectedModel: string;
  onSelectModel: (modelId: string) => void;
}

const PROVIDER_LABELS: Record<Provider, string> = {
  anthropic: "Anthropic",
  google: "Google",
};

export const ModelSelector = memo(function ModelSelector({
  selectedModel,
  onSelectModel,
}: ModelSelectorProps) {
  const [open, setOpen] = useState(false);
  const [focusedIndex, setFocusedIndex] = useState(0);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const listboxRef = useRef<HTMLDivElement | null>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const listboxId = useId();

  const options = useMemo<ModelCatalogEntry[]>(() => {
    const exists = MODEL_CATALOG.some(
      (entry) => entry.id.toLowerCase() === selectedModel.toLowerCase(),
    );
    if (exists || !selectedModel.trim()) return MODEL_CATALOG;

    const provider = resolveProviderFromModel(selectedModel) ?? "anthropic";
    return [
      {
        id: selectedModel,
        label: selectedModel,
        provider,
        family: provider === "anthropic" ? "opus" : "gemini",
        rank: Number.MAX_SAFE_INTEGER,
      },
      ...MODEL_CATALOG,
    ];
  }, [selectedModel]);

  const groups = useMemo(
    () => (["anthropic", "google"] as const)
      .map((provider) => ({
        provider,
        items: options.filter((option) => option.provider === provider),
      }))
      .filter((group) => group.items.length > 0),
    [options],
  );

  const flatOptions = useMemo(() => groups.flatMap((group) => group.items), [groups]);
  const selectedIndex = Math.max(
    0,
    flatOptions.findIndex((option) => option.id.toLowerCase() === selectedModel.toLowerCase()),
  );
  const activeEntry = flatOptions[selectedIndex];

  const focusOption = (index: number) => {
    if (flatOptions.length === 0) return;
    const nextIndex = (index + flatOptions.length) % flatOptions.length;
    setFocusedIndex(nextIndex);
    optionRefs.current[nextIndex]?.focus();
  };

  const closeMenu = (restoreFocus: boolean) => {
    setOpen(false);
    if (restoreFocus) triggerRef.current?.focus();
  };

  useEffect(() => {
    if (!open) return;

    const initialIndex = selectedIndex;
    setFocusedIndex(initialIndex);
    const frame = window.requestAnimationFrame(() => optionRefs.current[initialIndex]?.focus());

    const handleOutsidePointer = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (listboxRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      setOpen(false);
    };

    document.addEventListener("pointerdown", handleOutsidePointer);
    return () => {
      window.cancelAnimationFrame(frame);
      document.removeEventListener("pointerdown", handleOutsidePointer);
    };
  }, [open, selectedIndex]);

  const handleMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        focusOption(focusedIndex + 1);
        break;
      case "ArrowUp":
        event.preventDefault();
        focusOption(focusedIndex - 1);
        break;
      case "Home":
        event.preventDefault();
        focusOption(0);
        break;
      case "End":
        event.preventDefault();
        focusOption(flatOptions.length - 1);
        break;
      case "Escape":
        event.preventDefault();
        closeMenu(true);
        break;
      case "Tab":
        // Keep keyboard focus within the open picker, as requested by the UI spec.
        event.preventDefault();
        focusOption(focusedIndex + (event.shiftKey ? -1 : 1));
        break;
      default:
        // Native button activation handles Enter and Space.
        break;
    }
  };

  let flatIndex = 0;

  return (
    <div className="relative">
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listboxId}
        aria-label={"Sélecteur de modèle, modèle actuel : " + (activeEntry?.label ?? selectedModel)}
        onClick={() => setOpen((previous) => !previous)}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            setOpen(true);
          }
        }}
        className="flex min-h-11 items-center gap-2 rounded-lg border border-[#2e2e34] bg-[#222226] px-3.5 text-sm font-medium text-[#f4f4f6] hover:border-[#c2643f] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#c2643f]"
      >
        <span>{activeEntry?.label ?? selectedModel}</span>
        <span aria-hidden="true" className="text-xs text-[#a1a1aa]">▾</span>
      </button>

      {open && (
        <div
          ref={listboxRef}
          id={listboxId}
          role="listbox"
          aria-label="Modèles disponibles par fournisseur"
          onKeyDown={handleMenuKeyDown}
          className="absolute right-0 z-40 mt-1.5 max-h-[min(70vh,28rem)] w-72 overflow-y-auto rounded-xl border border-[#2e2e34] bg-[#18181b] p-1.5 shadow-2xl"
        >
          {groups.map((group) => (
            <div key={group.provider} role="group" aria-label={PROVIDER_LABELS[group.provider]}>
              <div className="px-3 py-2 text-xs font-semibold uppercase tracking-wider text-[#a1a1aa]">
                {PROVIDER_LABELS[group.provider]}
              </div>
              {group.items.map((item) => {
                const index = flatIndex++;
                const selected = item.id.toLowerCase() === selectedModel.toLowerCase();
                return (
                  <button
                    key={item.id}
                    ref={(element) => { optionRefs.current[index] = element; }}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    tabIndex={-1}
                    onFocus={() => setFocusedIndex(index)}
                    onClick={() => {
                      onSelectModel(item.id);
                      closeMenu(true);
                    }}
                    className={
                      "flex min-h-11 w-full items-center justify-between rounded-lg px-3 text-left text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#c2643f] " +
                      (selected
                        ? "bg-[#c2643f] font-medium text-[#111113] hover:bg-[#a85230] hover:text-white"
                        : "text-[#f4f4f6] hover:bg-[#222226]")
                    }
                  >
                    <span>{item.label}</span>
                    {selected && <span aria-hidden="true">✓</span>}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      )}
    </div>
  );
});
