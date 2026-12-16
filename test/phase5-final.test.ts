import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { HttpResponse, http } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { POST as providerCheckPost } from "@/app/api/provider-check/route";
import { createSecurityHeaders } from "@/next.config";
import { selectHighestCapabilityAnthropicModel } from "@/lib/providers";
import { resetRateLimitBuckets } from "@/lib/rate-limit";
import { maskSecretPrefix, maskSecretSuffix } from "@/lib/thread-utils";

const server = setupServer();
const validKey = "sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789ABCDEFGHIJKLMNOPQAA";
beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => {
  server.resetHandlers();
  resetRateLimitBuckets();
});
afterAll(() => server.close());

describe("Phase 5 — finitions, accessibilité et sécurité", () => {
  it("retire unsafe-eval en production et limite les connexions navigateur à la même origine", () => {
    const prodHeaders = createSecurityHeaders(true)[0]?.headers ?? [];
    const devHeaders = createSecurityHeaders(false)[0]?.headers ?? [];
    const prodCsp = prodHeaders.find((header) => header.key === "Content-Security-Policy")?.value ?? "";
    const devCsp = devHeaders.find((header) => header.key === "Content-Security-Policy")?.value ?? "";

    expect(prodCsp).toContain("default-src 'self'");
    expect(prodCsp).toContain("connect-src 'self'");
    expect(prodCsp).not.toContain("'unsafe-eval'");
    expect(prodCsp).not.toContain("api.anthropic.com");
    expect(prodCsp).not.toContain("generativelanguage.googleapis.com");
    expect(devCsp).toContain("'unsafe-eval'");
    expect(prodHeaders.find((header) => header.key === "X-Content-Type-Options")?.value).toBe("nosniff");
    expect(prodHeaders.find((header) => header.key === "Referrer-Policy")?.value).toBe("no-referrer");
    expect(prodHeaders.find((header) => header.key === "X-Frame-Options")?.value).toBe("DENY");
  });

  it("fournit les interactions clavier et les attributs ARIA attendus dans le sélecteur", () => {
    const selector = readFileSync(resolve(process.cwd(), "components/model-selector.tsx"), "utf8");
    for (const token of [
      'aria-haspopup="listbox"',
      "aria-expanded={open}",
      'role="listbox"',
      'role="option"',
      "aria-selected={selected}",
      '"ArrowDown"',
      '"ArrowUp"',
      '"Home"',
      '"End"',
      '"Escape"',
      '"Tab"',
      "min-h-11",
    ]) {
      expect(selector).toContain(token);
    }
    expect(selector).toContain('role="group"');
    expect(selector.indexOf('"anthropic"')).toBeLessThan(selector.indexOf('"google"'));
  });

  it("sélectionne l'identifiant Anthropic de capacité la plus élevée malgré les suffixes datés", () => {
    expect(selectHighestCapabilityAnthropicModel([
      "claude-haiku-4-5-20251001",
      "claude-sonnet-4-5-20250929",
      "claude-opus-4-6",
      "claude-opus-4-7",
    ])).toBe("claude-opus-4-7");
  });

  it("documente les secrets publics, les variables facultatives et les modules livrés", () => {
    const envExample = readFileSync(resolve(process.cwd(), ".env.example"), "utf8");
    const readme = readFileSync(resolve(process.cwd(), "README.md"), "utf8");
    expect(envExample).toContain("GITHUB_TOKEN=");
    expect(envExample).toContain("ANTHROPIC_FALLBACK_URL=");
    expect(readme.toLowerCase()).toContain("dépôt public");
    expect(readme.toLowerCase()).toContain("révoqué");
    expect(readme).not.toContain("recherche automatisée de clés Anthropic");
    for (const path of [
      "components/app-header.tsx",
      "components/model-selector.tsx",
      "app/api/provider-check/route.ts",
      "app/api/security-scan/route.ts",
    ]) {
      expect(existsSync(resolve(process.cwd(), path))).toBe(true);
    }
  });

  it("masque les clés dans les libellés sans révéler leur contenu complet", () => {
    const key = "sk-ant-api03-" + "z".repeat(93) + "AA";
    expect(maskSecretPrefix(key)).toBe("sk-ant-api03…");
    expect(maskSecretSuffix(key)).toBe("••••••zzzzAA");
  });

  it("refuse une clé absente ou malformée sans appeler Anthropic", async () => {
    const response = await providerCheckPost(new Request("http://localhost/api/provider-check", {
      method: "POST",
      headers: { "x-forwarded-for": "192.0.2.51" },
    }));
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ valid: false });
  });

  it("revérifie la clé côté serveur et ne retourne qu'un résultat booléen", async () => {
    server.use(http.get("https://api.anthropic.com/v1/models", () =>
      HttpResponse.json({ data: [], has_more: false }),
    ));
    const response = await providerCheckPost(new Request("http://localhost/api/provider-check", {
      method: "POST",
      headers: {
        "x-anthropic-key": validKey,
        "x-forwarded-for": "192.0.2.52",
      },
    }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ valid: true });
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("ne classe pas une erreur fournisseur temporaire comme une clé invalide", async () => {
    server.use(http.get("https://api.anthropic.com/v1/models", () =>
      HttpResponse.json({ error: "busy" }, { status: 503 }),
    ));
    const response = await providerCheckPost(new Request("http://localhost/api/provider-check", {
      method: "POST",
      headers: {
        "x-anthropic-key": validKey,
        "x-forwarded-for": "192.0.2.53",
      },
    }));
    expect(response.status).toBe(503);
  });
});
