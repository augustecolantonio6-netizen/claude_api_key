# claude_api_key

A Next.js 15 application built in phases from the supplied project PDFs. Phase 1 provides the dark interface, settings, local settings storage and IndexedDB thread foundation. Phase 2 adds live chat streaming through a server-side SSE relay for Anthropic and Google Gemini.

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

## Provider setup

Open **Paramètres** in the app and enter an Anthropic API key or Google Gemini API key. The selected model determines which provider key is sent to the server. Keys are stored in this browser's localStorage and sent only to this application's `/api/chat` route; the route relays requests server-side to the selected provider.

The Phase 2 route applies a 30-request/minute in-memory rate limit per client IP and a 4 MiB request-body limit. The in-memory limiter is per running server instance and is not a distributed quota mechanism.

## Deploy to Vercel

Import this repository in Vercel. Framework preset: **Next.js**. Root directory: repository root. Build command: `npm run build`. Install command: `npm install`.

No provider key is required as a Vercel environment variable for Phase 2 because the key is entered in the browser settings and passed to the server route in a request header. Do not put personal API keys in source files or commit them. `ANTHROPIC_FALLBACK_URL` is an optional server-side override and is normally not needed.

## Security notes

Provider keys and the optional GitHub token are stored in this browser's localStorage. They are not encrypted and are not shared across browsers/devices. Use a private device and clear credentials on shared devices. The server validates provider key header shape but the provider performs the actual authentication. The rate limiter is process-local; for production multi-instance abuse protection, replace it with a shared store.

The optional GitHub token is retained for a later phase. Automated GitHub key discovery is not implemented here. Phase 3 (memory), Phase 4 (GitHub hunt) and Phase 5 are outside this Phase 2 delivery.

The original PDF references a local DM Sans font file but does not include its binary, so the app uses a system-font fallback.
