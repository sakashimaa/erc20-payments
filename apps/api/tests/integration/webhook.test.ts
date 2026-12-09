import { beforeEach, expect, test } from "bun:test";
import { truncateAll } from "../helpers/db";
import { createDeps } from "../helpers/deps";
import { createMerchant } from "../helpers/merchant";
import { createApp } from "../../src/api/app";
import { insertCheckoutSession, insertInvoice } from "../helpers/factories";
import { webhookEvents } from "../../src/db/schema";
import { tickWebhooks } from "../../src/webhooks/processor";
import { createHmac } from "node:crypto";
import { eq } from "drizzle-orm";

beforeEach(async () => await truncateAll());

interface HttpReceive {
  method: string;
  headers: Headers;
  body: Buffer;
}

const receive = async (req: Request): Promise<HttpReceive> => ({
  method: req.method,
  headers: new Headers(req.headers),
  body: Buffer.from(await req.arrayBuffer()),
});

test("500 -> 204 retry", async () => {
  const received: HttpReceive[] = [];

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req: Request) {
      received.push(await receive(req));

      return new Response(null, { status: received.length === 1 ? 500 : 204 });
    },
  });

  try {
    const deps = createDeps({ allowInsecureWebhooks: true });
    const app = createApp(deps);

    const { merchantId } = await createMerchant(app, deps, {
      webhookUrl: new URL("/webhook", server.url).href,
    });

    const session = await insertCheckoutSession(merchantId);

    const invoice = await insertInvoice({
      merchantId,
      checkoutSessionId: session.id,
    });

    const payload = {
      invoiceId: invoice.id,
      merchantOrderId: session.merchantOrderId,
      amountReceived: session.amount,
    };

    const eventId = crypto.randomUUID();

    const [inserted] = await deps.db
      .insert(webhookEvents)
      .values({
        id: eventId,
        merchantId,
        invoiceId: invoice.id,
        type: "paid",
        payload,
      })
      .returning({ id: webhookEvents.id });
    if (!inserted) throw new Error("failed to insert webhook event");

    const signal = new AbortController().signal;
    await tickWebhooks(deps, signal);

    const [event] = await deps.db
      .select({
        status: webhookEvents.status,
        attempts: webhookEvents.attempts,
        lastError: webhookEvents.lastError,
      })
      .from(webhookEvents)
      .where(eq(webhookEvents.id, inserted.id));
    if (!event) throw new Error(`event ${inserted.id} was deleted`);

    expect(event.status).toBe("pending");
    expect(event.attempts).toBe(1);
    expect(event.lastError).toBe("HTTP 500");
    expect(received).toHaveLength(1);

    await tickWebhooks(deps, signal);
    expect(received).toHaveLength(1);

    /* making event available without waiting */
    await deps.db
      .update(webhookEvents)
      .set({ nextAttemptAt: new Date(0) })
      .where(eq(webhookEvents.id, eventId))
      .returning();
    await tickWebhooks(deps, signal);

    expect(received.map((r) => r.headers.get("webhook-id"))).toEqual([
      eventId,
      eventId,
    ]);

    const [saved] = await deps.db
      .select()
      .from(webhookEvents)
      .where(eq(webhookEvents.id, eventId));

    expect(saved).toMatchObject({
      status: "delivered",
      attempts: 2,
      lastError: null,
    });
    expect(saved?.deliveredAt).toBeInstanceOf(Date);
  } finally {
    await server.stop(true);
  }
});

test("delivers signed webhook and marks event as delivered", async () => {
  const received: HttpReceive[] = [];

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0 /* OS gives free port */,
    async fetch(req) {
      received.push(await receive(req));

      return new Response(null, { status: 204 });
    },
  });

  try {
    const deps = createDeps({ allowInsecureWebhooks: true });
    const app = createApp(deps);

    const { merchantId, webhookSecret } = await createMerchant(app, deps, {
      webhookUrl: new URL("/webhook", server.url).href,
    });

    const session = await insertCheckoutSession(merchantId);

    const invoice = await insertInvoice({
      merchantId,
      checkoutSessionId: session.id,
    });

    const payload = {
      invoiceId: invoice.id,
      merchantOrderId: session.merchantOrderId,
      amountReceived: session.amount,
    };

    const eventId = crypto.randomUUID();
    await deps.db.insert(webhookEvents).values({
      id: eventId,
      merchantId,
      invoiceId: invoice.id,
      type: "paid",
      payload,
    });

    const signal = new AbortController().signal;

    const before = Math.floor(Date.now() / 1_000);
    await tickWebhooks(deps, signal);
    const after = Math.floor(Date.now() / 1_000);

    expect(received).toHaveLength(1);

    const [request] = received;
    if (!request) throw new Error("webhook was not received");

    expect(request.method).toBe("POST");

    expect(request.headers.get("content-type")).toBe("application/json");
    expect(request.headers.get("webhook-id")).toBe(eventId);

    const timestamp = request.headers.get("webhook-timestamp");
    expect(Number(timestamp)).toBeGreaterThanOrEqual(before);
    expect(Number(timestamp)).toBeLessThanOrEqual(after);

    const expectedSignature = createHmac("sha256", webhookSecret)
      .update(`${timestamp}.`, "utf8")
      .update(request.body)
      .digest("hex");

    expect(request.headers.get("webhook-signature")).toBe(
      `v1=${expectedSignature}`,
    );

    expect(JSON.parse(request.body.toString("utf8"))).toEqual({
      id: eventId,
      type: "paid",
      data: payload,
    });

    const [saved] = await deps.db
      .select()
      .from(webhookEvents)
      .where(eq(webhookEvents.id, eventId));

    expect(saved).toMatchObject({
      status: "delivered",
      attempts: 1,
      lastError: null,
    });
    expect(saved?.deliveredAt).toBeInstanceOf(Date);

    await tickWebhooks(deps, signal);
    expect(received).toHaveLength(1);
  } finally {
    await server.stop(true);
  }
});
