import { createHash, timingSafeEqual } from "node:crypto";
import { checkRateLimit, extractClientIp } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const maxDuration = 60;

// Defensive scan is deliberately pinned to this repository. It does not search
// public GitHub globally, return secret material, or validate credentials.
const OWNER = "augustecolantonio6-netizen";
const REPOSITORY = "claude_api_key";
const BRANCH = "main";
const GITHUB_API = "https://api.github.com";
const RAW_BASE = "https://raw.githubusercontent.com";
const MAX_FILES = 80;
const MAX_FILE_BYTES = 128 * 1024;
const MAX_FINDINGS = 50;

type SecretKind = "Anthropic API key" | "Google API key" | "GitHub token";
interface ScanFinding {
  path: string;
  line: number;
  kind: SecretKind;
  fingerprint: string;
}

const DETECTORS: Array<{ kind: SecretKind; pattern: RegExp }> = [
  { kind: "Anthropic API key", pattern: /\bsk-ant-[A-Za-z0-9_-]{20,}\b/g },
  { kind: "Google API key", pattern: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { kind: "GitHub token", pattern: /\b(?:gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g },
];

function json(body: unknown, status = 200): Response {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
  });
}

function isScannableTextPath(path: string): boolean {
  if (!path || path.startsWith(".git/")) return false;
  if (/(^|\/)(node_modules|\.next|dist|build|coverage|vendor)(\/|$)/i.test(path)) return false;
  if (/\.(?:png|jpe?g|gif|webp|ico|pdf|zip|gz|woff2?|ttf|otf|mp[34]|mov|lock)$/i.test(path)) return false;
  return true;
}

async function githubJson<T>(url: string, token: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(url, {
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "claude-chat-defensive-secret-scan",
    },
    signal,
    cache: "no-store",
  });
  if (!response.ok) throw new Error(`GitHub API returned ${response.status}`);
  return response.json() as Promise<T>;
}

async function readRawFile(path: string, signal: AbortSignal): Promise<string | null> {
  const encodedPath = path.split("/").map(encodeURIComponent).join("/");
  const response = await fetch(`${RAW_BASE}/${OWNER}/${REPOSITORY}/${BRANCH}/${encodedPath}`, {
    signal,
    cache: "no-store",
    headers: { "User-Agent": "claude-chat-defensive-secret-scan" },
  });
  if (!response.ok || !response.body) return null;
  const declaredLength = Number(response.headers.get("content-length") ?? 0);
  if (declaredLength > MAX_FILE_BYTES) return null;

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > MAX_FILE_BYTES) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

function scanText(path: string, content: string): ScanFinding[] {
  const findings: ScanFinding[] = [];
  const lines = content.split(/\r?\n/);
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    for (const detector of DETECTORS) {
      detector.pattern.lastIndex = 0;
      for (const match of lines[lineIndex]!.matchAll(detector.pattern)) {
        const value = match[0];
        findings.push({
          path,
          line: lineIndex + 1,
          kind: detector.kind,
          fingerprint: createHash("sha256").update(value).digest("hex").slice(0, 12),
        });
        if (findings.length >= MAX_FINDINGS) return findings;
      }
    }
  }
  return findings;
}

export async function POST(request: Request): Promise<Response> {
  const rate = checkRateLimit(extractClientIp(request));
  if (!rate.allowed) {
    return json({ error: "Trop de scans. Réessayez plus tard." }, 429);
  }

  // If a server-side token is configured, require proof of possession before
  // using it. This prevents anonymous visitors from consuming its GitHub quota.
  const serverToken = process.env.GITHUB_TOKEN?.trim();
  const suppliedToken = request.headers.get("x-github-token")?.trim();
  if (serverToken) {
    const expected = Buffer.from(serverToken);
    const supplied = Buffer.from(suppliedToken ?? "");
    if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) {
      return json({ error: "Accès au scan refusé. Saisissez le jeton autorisé dans les paramètres." }, 401);
    }
  }
  const token = serverToken || suppliedToken;
  if (!token) {
    return json({ error: "Ajoutez un jeton GitHub dans les paramètres." }, 400);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 45_000);
  try {
    const treeUrl = `${GITHUB_API}/repos/${OWNER}/${REPOSITORY}/git/trees/${BRANCH}?recursive=1`;
    const tree = await githubJson<{
      truncated?: boolean;
      tree?: Array<{ path?: string; type?: string; size?: number }>;
    }>(treeUrl, token, controller.signal);

    const blobEntries = (tree.tree ?? []).filter(
      (entry) => entry.type === "blob" && typeof entry.path === "string",
    );
    const files = blobEntries
      .filter((entry) => isScannableTextPath(entry.path!))
      .filter((entry) => typeof entry.size === "number" && entry.size <= MAX_FILE_BYTES)
      .slice(0, MAX_FILES);

    const findings: ScanFinding[] = [];
    let scannedFiles = 0;
    let skippedFiles = Math.max(0, blobEntries.length - files.length);

    // Keep requests sequential and bounded. This is a small, repo-scoped audit,
    // not a high-volume crawler.
    for (const file of files) {
      if (controller.signal.aborted || findings.length >= MAX_FINDINGS) break;
      const content = await readRawFile(file.path!, controller.signal);
      if (content === null) {
        skippedFiles += 1;
        continue;
      }
      scannedFiles += 1;
      findings.push(...scanText(file.path!, content));
    }

    const timedOutBetweenFiles = controller.signal.aborted;
    return json({
      repository: `${OWNER}/${REPOSITORY}`,
      scannedFiles,
      skippedFiles,
      timedOut: timedOutBetweenFiles,
      truncated: Boolean(tree.truncated) || files.length === MAX_FILES || findings.length >= MAX_FINDINGS || timedOutBetweenFiles,
      findings: findings.slice(0, MAX_FINDINGS),
      containsSecretValues: false,
      completedAt: new Date().toISOString(),
    });
  } catch (error) {
    const message = controller.signal.aborted
      ? "Le scan a dépassé sa limite de temps."
      : error instanceof Error ? error.message : "Le scan GitHub a échoué.";
    return json({ error: message }, 502);
  } finally {
    clearTimeout(timer);
  }
}
