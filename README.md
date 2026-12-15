# claude_api_key

A Next.js 16 application built in phases from the supplied project PDFs. Phase 1 provides the dark interface, settings and local persistence foundation. Phase 2 adds streaming chat through a server-side SSE relay for Anthropic and Google Gemini. Phase 3 adds persistent conversation history and memory management.

## Requirements

- Node.js 22+
- npm

## Local development

```bash
npm install
npm run dev
```

Open http://localhost:3000.

## Verify

```bash
npm run typecheck
npm test
npm run build
```

## Phase 3 conversation memory

Conversation threads are stored in the browser's IndexedDB database. The sidebar lists recent threads and supports full-text search across titles and message text, inline renaming, and deletion. A new thread is not written until the first message is sent. The most recently active thread is restored after a page reload. Messages left in a streaming state by a closed page are reconciled and marked as interrupted.

The search corpus is cached in memory after a thread is loaded, so repeated searches do not reread every message from IndexedDB. Deletion uses an immediate in-session tombstone and a per-thread mutation queue before physical removal. The tombstone protects against stale writes in the same running app instance; this is not a cross-device synchronization or distributed locking system.

## Provider setup

Open **Paramètres** in the app and enter an Anthropic API key or Google Gemini API key. The selected model determines which provider key is sent to the server. Keys are stored in this browser's localStorage and sent only to this application's `/api/chat` route; the route relays requests server-side to the selected provider.

The Phase 2 route applies a 30-request/minute in-memory rate limit per client IP and a 4 MiB request-body limit. The in-memory limiter is per running server instance and is not a distributed quota mechanism.

## Deploy to Vercel

Import this repository in Vercel. Framework preset: **Next.js**. Root directory: repository root. Build command: `npm run build`. Install command: `npm install`.

No provider key is required as a Vercel environment variable for chat because the key is entered in browser settings and passed to the server route in a request header. Do not put provider keys in source files or commit them. `GITHUB_TOKEN` is recommended as a Vercel environment variable for the repository security scan. `ANTHROPIC_FALLBACK_URL` is an optional server-side override and is normally not needed.

## Security notes

Provider keys and the optional GitHub token are stored in this browser's localStorage. They are not encrypted and are not shared across browsers/devices. Use a private device and clear credentials on shared devices. The server validates provider key header shape but the provider performs the actual authentication. The rate limiter is process-local; for production multi-instance abuse protection, replace it with a shared store.

## Phase 4 — Defensive repository secret scan

The **Scanner mon dépôt** action audits only this repository (`augustecolantonio6-netizen/claude_api_key`) for common Anthropic, Google, and GitHub credential patterns. It reads the repository tree and bounded text files, then reports only the file path, line number, secret category, and a short SHA-256 fingerprint. It never searches public GitHub globally, validates credentials against a provider, or returns secret values.

Prefer setting `GITHUB_TOKEN` in Vercel Environment Variables with a GitHub fine-grained personal access token limited to **Contents: read-only** for this repository. A token entered in Paramètres is supported as a browser-local fallback and is stored unencrypted in localStorage. Do not grant write or administration permissions for this scan. The scan is bounded to 80 files, 128 KiB per file, 50 findings, and a 45-second server budget. The existing process-local rate limiter also applies.

A finding is an indicator, not proof that a credential is active. If a real secret is exposed, revoke or rotate it with its provider, remove it from the repository history as appropriate, and enable GitHub Secret Scanning/push protection where available. This scanner is a limited safeguard, not a substitute for GitHub's native secret scanning.

The original PDF references a local DM Sans font file but does not include its binary, so the app uses a system-font fallback.
