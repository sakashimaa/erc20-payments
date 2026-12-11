import type { AppType } from "@erc20/api/app";
import { hc } from "hono/client";

const api = hc<AppType>(window.location.origin);

export async function fetchHealth(signal: AbortSignal) {
  const response = await api.health.$get({}, { init: { signal } });

  if (!response.headers.get("content-type")?.includes("application/json")) {
    throw new Error(`HTTP ${response.status} · API не вернул JSON`);
  }

  return { status: response.status, body: await response.json() };
}
