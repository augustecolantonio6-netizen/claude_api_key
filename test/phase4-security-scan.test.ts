import { HttpResponse, http } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { POST as scanPost } from "@/app/api/security-scan/route";
import { resetRateLimitBuckets } from "@/lib/rate-limit";

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => {
  server.resetHandlers();
  resetRateLimitBuckets();
});
afterAll(() => server.close());

const token = "github_pat_test_token";

describe("Phase 4 safe alternative — repository secret exposure scan", () => {
  it("requires a GitHub token", async () => {
    const response = await scanPost(new Request("http://localhost/api/security-scan", {
      method: "POST",
      headers: { "x-forwarded-for": "192.0.2.10" },
    }));
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error: "Ajoutez un jeton GitHub dans les paramètres.",
    });
  });

  it("requires the configured server token before using its GitHub quota", async () => {
    const previous = process.env.GITHUB_TOKEN;
    process.env.GITHUB_TOKEN = token;
    try {
      const response = await scanPost(new Request("http://localhost/api/security-scan", {
        method: "POST",
        headers: { "x-forwarded-for": "192.0.2.13" },
      }));
      expect(response.status).toBe(401);
      expect(await response.json()).toMatchObject({
        error: "Accès au scan refusé. Saisissez le jeton autorisé dans les paramètres.",
      });
    } finally {
      if (previous === undefined) delete process.env.GITHUB_TOKEN;
      else process.env.GITHUB_TOKEN = previous;
    }
  });

  it("reports location and fingerprint but never returns secret material", async () => {
    const sampleSecret = `sk-ant-api03-${"A".repeat(36)}`;
    server.use(
      http.get("https://api.github.com/repos/augustecolantonio6-netizen/claude_api_key/git/trees/main", () =>
        HttpResponse.json({
          truncated: false,
          tree: [
            { path: "src/config.ts", type: "blob", size: 200 },
            { path: "README.md", type: "blob", size: 30 },
            { path: "src/assets/logo.png", type: "blob", size: 10 },
          ],
        }),
      ),
      http.get("https://raw.githubusercontent.com/augustecolantonio6-netizen/claude_api_key/main/src/config.ts", () =>
        HttpResponse.text(`export const key = "${sampleSecret}";`),
      ),
      http.get("https://raw.githubusercontent.com/augustecolantonio6-netizen/claude_api_key/main/README.md", () =>
        HttpResponse.text("No credentials in this document."),
      ),
    );

    const response = await scanPost(new Request("http://localhost/api/security-scan", {
      method: "POST",
      headers: {
        "x-github-token": token,
        "x-forwarded-for": "192.0.2.11",
      },
    }));
    expect(response.status).toBe(200);
    const body = await response.json() as {
      findings: Array<{ path: string; line: number; kind: string; fingerprint: string }>;
      containsSecretValues: boolean;
      scannedFiles: number;
    };
    expect(body.scannedFiles).toBe(2);
    expect(body.containsSecretValues).toBe(false);
    expect(body.findings).toHaveLength(1);
    expect(body.findings[0]).toMatchObject({
      path: "src/config.ts",
      line: 1,
      kind: "Anthropic API key",
    });
    expect(body.findings[0]?.fingerprint).toMatch(/^[a-f0-9]{12}$/);
    expect(JSON.stringify(body)).not.toContain(sampleSecret);
  });

  it("returns a controlled error for GitHub API failures", async () => {
    server.use(
      http.get("https://api.github.com/repos/augustecolantonio6-netizen/claude_api_key/git/trees/main", () =>
        HttpResponse.json({ message: "Bad credentials" }, { status: 401 }),
      ),
    );
    const response = await scanPost(new Request("http://localhost/api/security-scan", {
      method: "POST",
      headers: {
        "x-github-token": token,
        "x-forwarded-for": "192.0.2.12",
      },
    }));
    expect(response.status).toBe(502);
    expect(await response.json()).toMatchObject({ error: "GitHub API returned 401" });
  });
});
