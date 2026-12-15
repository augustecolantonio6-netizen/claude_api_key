"use client";

import { useCallback, useEffect, useState } from "react";
import { SettingsDialog } from "@/components/settings-dialog";
import { DEFAULT_MODEL_ID, MODEL_CATALOG } from "@/lib/providers";
import { loadSettings, runSilentKeyRevalidation, saveAnthropicKeyRecord, saveChatMode, saveGeminiKeyValue, saveGithubTokenValue, saveSelectedModel } from "@/lib/store/settings";
import { threadStore } from "@/lib/store/threads";
import type { AppSettings, ChatMode } from "@/lib/types";

export default function HomePage() {
  const [settings,setSettings]=useState<AppSettings>({anthropicKey:null,geminiKey:null,githubToken:null,selectedModel:DEFAULT_MODEL_ID,mode:"chat"});
  const [settingsOpen,setSettingsOpen]=useState(false);
  const [statusBanner,setStatusBanner]=useState<string|null>(null);
  useEffect(()=>{
    setSettings(loadSettings());
    let active=true;
    void (async()=>{
      try {
        const count=await threadStore.reconcileStaleStreaming();
        if(active && count>0) setStatusBanner(`${count} message(s) interrompu(s) ont été marqués en erreur.`);
        const refreshed=await runSilentKeyRevalidation();
        if(!active || !refreshed) return;
        setSettings(prev=>({...prev,anthropicKey:refreshed}));
        if(refreshed.state==="rejected") setStatusBanner("La clé Anthropic enregistrée n'a pas pu être revalidée. Vérifiez-la dans les paramètres.");
      } catch { if(active) setStatusBanner("Le stockage local n'est pas disponible dans ce navigateur."); }
    })();
    return ()=>{active=false;};
  },[]);
  const saveAnthropic=useCallback((value:string)=>{
    const record={value,verifiedAt:Date.now(),state:"active" as const};
    saveAnthropicKeyRecord(record);setSettings(prev=>({...prev,anthropicKey:record}));setStatusBanner("Clé Anthropic enregistrée localement.");
  },[]);
  const clearAnthropic=useCallback(()=>{saveAnthropicKeyRecord(null);setSettings(prev=>({...prev,anthropicKey:null}));setStatusBanner("Clé Anthropic effacée.");},[]);
  const saveGemini=useCallback((value:string)=>{saveGeminiKeyValue(value);setSettings(loadSettings());setStatusBanner("Clé Gemini enregistrée localement.");},[]);
  const saveGithub=useCallback((value:string)=>{saveGithubTokenValue(value);setSettings(loadSettings());setStatusBanner("Jeton GitHub mis à jour.");},[]);
  const changeMode=(mode:ChatMode)=>{saveChatMode(mode);setSettings(prev=>({...prev,mode}));};
  const changeModel=(model:string)=>{saveSelectedModel(model);setSettings(prev=>({...prev,selectedModel:model}));};
  const triggerHunt=()=>setStatusBanner("Le moteur de recherche GitHub est hors périmètre de la Phase 1.");
  const keyState=settings.anthropicKey?.state ?? "absent";
  const needsAttention=keyState==="absent" || keyState==="rejected" || keyState==="exhausted";
  return <div className="flex min-h-dvh flex-col bg-[#111113] text-[#f4f4f6]">
    <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#2e2e34] bg-[#18181b] px-4 py-3">
      <div className="flex items-center gap-3"><span className="h-2.5 w-2.5 rounded-full bg-[#c2643f]" aria-hidden="true"/><h1 className="text-base font-semibold tracking-tight">claude-chat</h1><span className="rounded bg-[#222226] px-2 py-1 text-xs text-[#a1a1aa]">Phase 1 · Socle</span></div>
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor="mode" className="sr-only">Mode</label><select id="mode" value={settings.mode} onChange={e=>changeMode(e.target.value as ChatMode)} className="min-h-11 rounded-lg border border-[#2e2e34] bg-[#222226] px-3 text-sm"><option value="chat">Mode : chat</option><option value="work">Mode : work</option></select>
        <label htmlFor="model" className="sr-only">Modèle</label><select id="model" value={settings.selectedModel || DEFAULT_MODEL_ID} onChange={e=>changeModel(e.target.value)} className="min-h-11 max-w-[190px] rounded-lg border border-[#2e2e34] bg-[#222226] px-3 text-sm">{MODEL_CATALOG.map(m=><option key={m.id} value={m.id}>{m.label}</option>)}</select>
        <button type="button" onClick={()=>setSettingsOpen(true)} className={`min-h-11 rounded-lg px-4 text-sm font-medium ${needsAttention?"bg-[#c2643f] text-white hover:bg-[#a85230]":"border border-[#2e2e34] bg-[#222226] hover:border-[#c2643f]"}`}>Paramètres</button>
      </div>
    </header>
    {statusBanner && <div role="status" aria-live="polite" className="border-b border-[#2e2e34] bg-[#18181b] px-4 py-3 text-sm">{statusBanner}</div>}
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-center px-4 py-10">
      <section className="space-y-4 rounded-xl border border-[#2e2e34] bg-[#18181b] p-6">
        <p className="text-xs font-medium uppercase tracking-[.18em] text-[#c2643f]">Fondation initiale</p>
        <h2 className="text-xl font-semibold">Socle initial prêt</h2>
        <p className="text-sm leading-relaxed text-[#a1a1aa]">Le thème sombre, le catalogue de modèles, le stockage IndexedDB des conversations et le panneau de paramètres sont installés. Le flux de chat et les fonctions de recherche de clés sont prévus dans les phases suivantes.</p>
        <div className="flex flex-wrap gap-3 pt-2"><button type="button" onClick={()=>setSettingsOpen(true)} className="min-h-11 rounded-lg bg-[#c2643f] px-4 text-sm font-medium text-white hover:bg-[#a85230]">Configurer les clés et le jeton GitHub</button></div>
      </section>
    </main>
    <SettingsDialog open={settingsOpen} settings={settings} onClose={()=>setSettingsOpen(false)} onSaveAnthropicKey={saveAnthropic} onClearAnthropicKey={clearAnthropic} onSaveGeminiKey={saveGemini} onSaveGithubToken={saveGithub} onTriggerHunt={triggerHunt}/>
  </div>;
}