import { isValidKeyHeader } from "@/lib/anthropic";
import { ANTHROPIC_VERSION_HEADER } from "@/lib/providers";
import { checkRateLimit, extractClientIp } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const maxDuration = 10;

function json(body: unknown, status = 200): Response {
  return Response.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export async function POST(request: Request): Promise<Response> {
  const rate = checkRateLimit(extractClientIp(request));
  if (!rate.allowed) {
    return json(
      { error: "Trop de vérifications. Réessayez plus tard." },
      429,
    );
  }

  const apiKey = request.headers.get("x-anthropic-key");
  if (!isValidKeyHeader(apiKey, "anthropic")) {
    return json({ valid: false }, 401);
  }

  const baseUrl = process.env.ANTHROPIC_FALLBACK_URL?.trim().replace(/\/+$/, "")
    || "https://api.anthropic.com";
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8_000);

  try {
    const response = await fetch(baseUrl + "/v1/models?limit=1", {
      method: "GET",
      headers: {
        "x-api-key": apiKey!.trim(),
        "anthropic-version": ANTHROPIC_VERSION_HEADER,
        Accept: "application/json",
      },
      cache: "no-store",
      signal: controller.signal,
    });

    if (response.ok) return json({ valid: true });
    if (response.status === 401 || response.status === 403) {
      return json({ valid: false });
    }

    // Quota, network, configuration and provider errors are not evidence that
    // a stored key is invalid. The client therefore keeps its current state.
    return json(
      { error: "La vérification auprès d'Anthropic est temporairement indisponible." },
      503,
    );
  } catch {
    return json(
      { error: controller.signal.aborted
        ? "La vérification auprès d'Anthropic a dépassé le délai autorisé."
        : "Impossible de joindre Anthropic pour vérifier la clé." },
      503,
    );
  } finally {
    clearTimeout(timeout);
  }
}
