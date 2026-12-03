import axios from "axios";

const DELIVERY_TIMEOUT_MS = 5_000;

const webhookHttp = axios.create({
  adapter: "http",
  maxRedirects: 0,
  timeout: DELIVERY_TIMEOUT_MS,
  maxBodyLength: 256 * 1024,
  maxContentLength: 16 * 1024,
  decompress: false,
  responseType: "arraybuffer",
  headers: {
    "Content-Type": "application/json",
    "Accept-Encoding": "identity",
  },
});

interface WebhookDelivery {
  url: string;
  eventId: string;
  timestamp: string;
  signatureHex: string;
  rawBody: string;
  signal: AbortSignal;
}

export const describeDeliveryError = (err: unknown): string => {
  if (axios.isAxiosError(err)) {
    if (err.response) return `HTTP ${err.response.status}`;

    return err.code ?? "Webhook request failed";
  }

  return err instanceof Error ? err.message : "Webhook delivery failed";
};

export const postWebhook = async (
  delivery: WebhookDelivery,
  allowInsecureWebhooks: boolean,
) => {
  const url = new URL(delivery.url);

  if (!allowInsecureWebhooks && (url.protocol !== "https:" || url.port !== ""))
    throw new Error("Webhook URL must use HTTPS on port 443");

  if (url.username || url.password)
    throw new Error("Webhook URL must not contain credentials");

  await webhookHttp.post(url.href, Buffer.from(delivery.rawBody, "utf8"), {
    signal: AbortSignal.any([
      delivery.signal,
      AbortSignal.timeout(DELIVERY_TIMEOUT_MS),
    ]),
    headers: {
      "Webhook-Id": delivery.eventId,
      "Webhook-Timestamp": delivery.timestamp,
      "Webhook-Signature": `v1=${delivery.signatureHex}`,
    },
  });
};
