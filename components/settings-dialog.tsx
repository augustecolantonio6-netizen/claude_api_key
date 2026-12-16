"use client";

import { memo, useEffect, useRef, useState, type FormEvent } from "react";
import { maskSecretSuffix } from "@/lib/thread-utils";
import type { AppSettings, KeyLifecycleState } from "@/lib/types";

interface Props {
  open: boolean; settings: AppSettings; onClose: () => void;
  onSaveAnthropicKey: (value: string) => void; onClearAnthropicKey: () => void;
  onSaveGeminiKey: (value: string) => void; onSaveGithubToken: (value: string) => void;
  onSecurityScan: () => void;
}
const STATE_LABELS: Record<KeyLifecycleState,string> = {
  absent:"Absente", candidate:"Candidate", verified:"Vérifiée",
  active:"Active", exhausted:"Crédits épuisés", rejected:"Refusée / expirée"
};
const field = "min-h-11 w-full rounded-lg border border-[#2e2e34] bg-[#111113] px-3 text-sm text-[#f4f4f6] placeholder:text-[#71717a] focus:border-[#c2643f] focus:outline-none";
const action = "min-h-11 rounded-lg border border-[#2e2e34] bg-[#222226] px-4 text-sm font-medium hover:border-[#c2643f]";

export const SettingsDialog = memo(function SettingsDialog({open,settings,onClose,onSaveAnthropicKey,onClearAnthropicKey,onSaveGeminiKey,onSaveGithubToken,onSecurityScan}:Props) {
  const [anthropic,setAnthropic]=useState("");
  const [gemini,setGemini]=useState("");
  const [github,setGithub]=useState("");
  const dialogRef=useRef<HTMLDivElement>(null);
  const closeRef=useRef<HTMLButtonElement>(null);

  useEffect(()=>{ setGithub(""); },[settings.githubToken,open]);
  useEffect(()=>{
    if (!open) return;
    const previous=document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    const focusable=()=>Array.from(dialogRef.current?.querySelectorAll<HTMLElement>('button:not([disabled]),input:not([disabled]),[tabindex]:not([tabindex="-1"])') ?? []);
    const onKey=(event:KeyboardEvent)=>{
      if(event.key==="Escape"){event.preventDefault();onClose();}
      if(event.key==="Tab"){
        const nodes=focusable(); const first=nodes[0],last=nodes[nodes.length-1];
        if(event.shiftKey && document.activeElement===first){event.preventDefault();last?.focus();}
        else if(!event.shiftKey && document.activeElement===last){event.preventDefault();first?.focus();}
      }
    };
    window.addEventListener("keydown",onKey);
    return ()=>{window.removeEventListener("keydown",onKey);previous?.focus();};
  },[open,onClose]);
  if(!open) return null;
  const maskedA=maskSecretSuffix(settings.anthropicKey?.value);
  const maskedG=maskSecretSuffix(settings.geminiKey?.value);
  const maskedGithub=maskSecretSuffix(settings.githubToken);
  function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(anthropic.trim()) onSaveAnthropicKey(anthropic.trim());
    if(gemini.trim()) onSaveGeminiKey(gemini.trim());
    if (github.trim()) onSaveGithubToken(github.trim());
    setAnthropic("");setGemini("");setGithub("");onClose();
  }
  return <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4" onMouseDown={e=>{if(e.target===e.currentTarget)onClose();}}>
    <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="settings-title" className="max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-xl border border-[#2e2e34] bg-[#18181b] p-6 shadow-2xl">
      <div className="flex items-center justify-between border-b border-[#2e2e34] pb-4">
        <h2 id="settings-title" className="text-lg font-semibold">Paramètres et clés</h2>
        <button ref={closeRef} type="button" onClick={onClose} aria-label="Fermer" className="min-h-11 min-w-11 rounded-lg border border-[#2e2e34] bg-[#222226]">✕</button>
      </div>
      <form onSubmit={submit} className="mt-5 space-y-5">
        <section className="space-y-3 rounded-lg border border-[#2e2e34] bg-[#111113] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2"><strong className="text-sm">Clé Anthropic</strong><span className="rounded bg-[#222226] px-2 py-1 text-xs text-[#a1a1aa]">État : {STATE_LABELS[settings.anthropicKey?.state ?? "absent"]}{maskedA ? ` (${maskedA})` : ""}</span></div>
          <label htmlFor="anthropic-key" className="text-xs text-[#a1a1aa]">Saisir ou remplacer la clé (champ masqué)</label>
          <input id="anthropic-key" type="password" autoComplete="new-password" value={anthropic} onChange={e=>setAnthropic(e.target.value)} placeholder="sk-ant-..." className={field}/>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={()=>{onClose();onSecurityScan();}} className="min-h-11 rounded-lg bg-[#c2643f] px-4 text-sm font-medium text-[#111113] hover:text-white hover:bg-[#a85230]">Analyser mon dépôt pour les secrets exposés</button>
            {settings.anthropicKey && <button type="button" onClick={()=>{onClearAnthropicKey();setAnthropic("");}} className={action}>Effacer la clé</button>}
          </div>
        </section>
        <section className="space-y-2"><label htmlFor="github-token" className="text-sm font-medium">Jeton GitHub {maskedGithub && <span className="text-xs text-[#a1a1aa]">Enregistré : {maskedGithub}</span>}</label><input id="github-token" type="password" autoComplete="new-password" value={github} onChange={e=>setGithub(e.target.value)} placeholder="Saisir pour remplacer le jeton enregistré" className={field}/><p className="text-xs leading-relaxed text-[#a1a1aa]">Si GITHUB_TOKEN est configuré sur le serveur, saisissez la même valeur pour autoriser le scan.</p>{settings.githubToken && <button type="button" onClick={()=>{onSaveGithubToken("");setGithub("");}} className={action}>Effacer le jeton GitHub</button>}</section>
        <section className="space-y-2"><label htmlFor="gemini-key" className="text-sm font-medium">Clé Google Gemini (facultatif) {maskedG && <span className="text-xs text-[#a1a1aa]">Enregistrée : {maskedG}</span>}</label><input id="gemini-key" type="password" autoComplete="new-password" value={gemini} onChange={e=>setGemini(e.target.value)} placeholder="AIza..." className={field}/></section>
        <p className="text-xs leading-relaxed text-[#a1a1aa]">Les clés sont conservées dans le stockage local de ce navigateur. Elles ne sont pas chiffrées : évitez les appareils partagés.</p>
        <div className="flex justify-end gap-3 border-t border-[#2e2e34] pt-4"><button type="button" onClick={onClose} className={action}>Annuler</button><button type="submit" className="min-h-11 rounded-lg bg-[#c2643f] px-5 text-sm font-medium text-[#111113] hover:text-white hover:bg-[#a85230]">Enregistrer</button></div>
      </form>
    </div>
  </div>;
});
