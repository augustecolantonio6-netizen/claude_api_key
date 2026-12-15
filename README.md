# claude_api_key

A Next.js 15 foundation based on the supplied Phase 1 PDF: dark UI, settings dialog, local settings, IndexedDB thread storage, strict TypeScript and Vitest.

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

## Deploy to Vercel

Import this repository in Vercel. Framework preset: **Next.js**. Root directory: repository root. Build command: `npm run build`. Install command: `npm install`. No environment variables are required for this Phase 1 foundation.

## Security notes

Provider keys and the optional GitHub token are stored in this browser's localStorage in this Phase 1 design. They are not encrypted and are not shared across browsers/devices. Use a private device, never commit keys, and clear stored credentials on shared devices. Later server-backed features should move secrets to server-side environment variables and never expose them to client bundles.

The PDF references a local DM Sans font file but does not include its binary. This repository therefore uses a system-font fallback so clean Vercel builds do not fail due to a missing font asset.
