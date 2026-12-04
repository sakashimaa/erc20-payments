export const sleep = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }

    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };

    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);

    signal.addEventListener("abort", onAbort, { once: true });
  });

export const jitter = (attempt: number) => Math.min(30 * 2 ** attempt, 3_600);

export const validateURL = (allowInsecureWebhooks: boolean, url: string) => {
  const res = new URL(url);

  if (res.protocol !== "http:" && res.protocol !== "https:")
    throw new Error(`Webhook URL must be HTTP or HTTPS`);

  if (!allowInsecureWebhooks && (res.protocol !== "https:" || res.port !== ""))
    throw new Error("Webhook URL must use HTTPS on port 443");

  if (res.username || res.password)
    throw new Error("Webhook URL must not contain credentials");

  return res;
};
