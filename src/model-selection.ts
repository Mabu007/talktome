const MODEL_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}\/[A-Za-z0-9][A-Za-z0-9._:+-]{0,127}$/;

/**
 * Accept either an OpenRouter model ID (provider/model) or its model page URL.
 * The API endpoint itself is never taken from user input.
 */
export function normalizeModelId(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const raw = input.trim();
  if (!raw) return null;

  let candidate = raw;
  if (/^https?:\/\//i.test(raw)) {
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      return null;
    }
    if (url.protocol !== "https:" ||
        !["openrouter.ai", "www.openrouter.ai"].includes(url.hostname.toLowerCase())) {
      return null;
    }

    let segments: string[];
    try {
      segments = url.pathname.split("/").filter(Boolean).map((segment) => decodeURIComponent(segment));
    } catch {
      return null;
    }
    if (segments[0]?.toLowerCase() === "models") segments.shift();
    candidate = segments.join("/");
  } else {
    candidate = raw.replace(/^\/+|\/+$/g, "");
  }

  return MODEL_ID_PATTERN.test(candidate) ? candidate : null;
}

/**
 * A user-selected model is authoritative: never silently fall through to an
 * older server default. The server defaults are used only when no override is
 * selected in the browser.
 */
export function buildModelCandidates(
  configuredModels: readonly string[],
  preferredModel?: string | null
): string[] {
  if (preferredModel) return [preferredModel.trim()];
  return Array.from(new Set(configuredModels.map((model) => model.trim()).filter(Boolean)));
}
