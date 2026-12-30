// Development uses the local FastAPI server; production builds served by the
// backend use same-origin relative URLs (override with VITE_API_BASE if the
// API is hosted separately).
const DEFAULT_API_BASE = import.meta.env.DEV ? "http://localhost:8000" : "";

export const API_BASE = (
  import.meta.env.VITE_API_BASE ?? DEFAULT_API_BASE
).replace(/\/+$/, "");

export function apiUrl(path: string): string {
  return `${API_BASE}${path.startsWith("/") ? path : `/${path}`}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/**
 * Fetch JSON from the FastAPI backend with consistent network/error messages.
 */
export async function fetchJson<T>(
  path: string,
  init?: RequestInit,
): Promise<T> {
  let response: Response;

  try {
    response = await fetch(apiUrl(path), {
      ...init,
      headers: {
        Accept: "application/json",
        ...(init?.headers ?? {}),
      },
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw error;
    }
    throw new Error("Backend unreachable - is FastAPI running on port 8000?");
  }

  const raw = await response.text();
  let payload: unknown = null;
  if (raw) {
    try {
      payload = JSON.parse(raw);
    } catch {
      payload = raw;
    }
  }

  if (!response.ok) {
    let message = `Request failed (${response.status})`;
    if (isRecord(payload) && typeof payload.detail === "string") {
      message = payload.detail;
    } else if (isRecord(payload) && typeof payload.error === "string") {
      message = payload.error;
    } else if (typeof payload === "string" && payload.trim().length > 0) {
      message = payload.trim();
    }
    throw new Error(message);
  }

  return payload as T;
}
