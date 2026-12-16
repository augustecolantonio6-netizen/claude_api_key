"use client";

import { memo } from "react";

export interface SecurityScanFinding {
  path: string;
  line: number;
  kind: string;
  fingerprint: string;
}

export interface SecurityScanState {
  status: "idle" | "running" | "complete" | "error";
  repository?: string;
  scannedFiles?: number;
  skippedFiles?: number;
  truncated?: boolean;
  findings?: SecurityScanFinding[];
  error?: string;
}

export const SecurityScanPanel = memo(function SecurityScanPanel({ state, onDismiss }: { state: SecurityScanState; onDismiss: () => void }) {
  if (state.status === "idle") return null;
  return (
    <section aria-live="polite" className="border-b border-[#2e2e34] bg-[#18181b] px-4 py-3">
      <div className="mx-auto max-w-4xl">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-[#f4f4f6]">
              {state.status === "running" ? "Analyse de sécurité en cours…" :
                state.status === "error" ? "Analyse impossible" : "Analyse de sécurité terminée"}
            </h2>
            {state.status === "running" && <p className="mt-1 text-xs text-[#a1a1aa]">Scan limité au dépôt configuré. Aucune valeur secrète n'est affichée ou vérifiée.</p>}
            {state.status === "error" && <p role="alert" className="mt-1 text-sm text-[#f4f4f6]">{state.error}</p>}
            {state.status === "complete" && (
              <p className="mt-1 text-xs text-[#a1a1aa]">
                {state.repository} · {state.scannedFiles} fichiers analysés · {state.skippedFiles} ignorés
                {state.truncated ? " · résultat partiel" : ""}
              </p>
            )}
          </div>
          <button type="button" onClick={onDismiss} className="min-h-11 min-w-11 rounded-lg border border-[#2e2e34] bg-[#222226] text-sm" aria-label="Fermer le résultat">×</button>
        </div>
        {state.status === "complete" && (
          state.findings?.length ? (
            <ul className="mt-3 space-y-2">
              {state.findings.map((finding) => (
                <li key={`${finding.path}:${finding.line}:${finding.fingerprint}`} className="rounded-lg border border-[#2e2e34] bg-[#111113] px-3 py-2">
                  <div className="text-sm font-medium text-[#f4f4f6]">{finding.kind}</div>
                  <div className="mt-0.5 break-all text-xs text-[#a1a1aa]">{finding.path}:{finding.line}</div>
                  <div className="mt-0.5 text-xs text-[#a1a1aa]">Empreinte SHA-256 : {finding.fingerprint}</div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-2 text-sm text-[#a1a1aa]">Aucun motif de clé pris en charge détecté dans les fichiers analysés.</p>
          )
        )}
        <p className="mt-2 text-xs text-[#a1a1aa]">Les résultats sont indicatifs. Vérifiez le dépôt, révoquez immédiatement tout secret exposé et utilisez GitHub Secret Scanning si disponible.</p>
      </div>
    </section>
  );
});
