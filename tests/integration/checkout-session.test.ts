import { beforeEach, describe, expect, test } from "bun:test";
import { truncateAll } from "../helpers/db";
import { createDeps } from "../helpers/deps";
import { createApp } from "../../src/api/app";
import z from "zod";
import { createMerchant } from "../helpers/merchant";
import { post } from "../helpers/api";
import { checkoutSessions, invoices, merchants } from "../../src/db/schema";
import { eq } from "drizzle-orm";
import { CHECKOUT_SESSION_EXPIRES_IN_MS } from "../../src/config/checkout-session";
import { HttpErrorResponseSchema } from "../schemas/error";

const path = "/api/checkout-sessions";
const deps = createDeps({ allowInsecureWebhooks: true });
const app = createApp(deps);

const responseSchema = z.strictObject({
  id: z.uuid(),
  expiresAt: z.iso.datetime(),
});

const validBody = () => ({
  merchantOrderId: crypto.randomUUID(),
  assetCode: "USDC",
  amount: "12500000",
});

beforeEach(async () => await truncateAll());

describe("POST /api/checkout-sessions", () => {
  test("concurrent requests for the same order return 201 and 409", async () => {
    const { apiKey, merchantId } = await createMerchant(app, deps);
    const body = validBody();

    const responses = await Promise.all([
      post(app, path, body, apiKey),
      post(app, path, body, apiKey),
    ]);

    expect(responses.map((r) => r.status).sort()).toEqual([201, 409]);
    const conflict = responses.find((r) => r.status === 409)!;

    const { error } = HttpErrorResponseSchema.parse(await conflict.json());
    expect(error.code).toBe("merchant_order_registered");
    expect(await deps.db.select().from(checkoutSessions)).toHaveLength(1);
  });

  test("201 persist the session without allocating invoice address", async () => {
    const { apiKey, merchantId } = await createMerchant(app, deps);
    const body = {
      ...validBody(),
      amount: "9007199254740993" /* more than Number.MAX_SAFE_INTEGER */,
      metadata: { cartId: "cart-42" },
    };

    const startedAt = Date.now();
    const res = await post(app, path, body, apiKey);
    const finishedAt = Date.now();

    expect(res.status).toBe(201);

    const session = responseSchema.parse(await res.json());
    const [row] = await deps.db
      .select()
      .from(checkoutSessions)
      .where(eq(checkoutSessions.id, session.id));

    expect(row).toMatchObject({ ...body, merchantId });
    expect(row?.expiresAt.toISOString()).toBe(session.expiresAt);

    const deadline = Date.parse(session.expiresAt);
    expect(deadline).toBeGreaterThanOrEqual(
      startedAt + CHECKOUT_SESSION_EXPIRES_IN_MS,
    );
    expect(deadline).toBeLessThanOrEqual(
      finishedAt + CHECKOUT_SESSION_EXPIRES_IN_MS,
    );

    const [merchant] = await deps.db
      .select({ nextIndex: merchants.nextDerivationIndex })
      .from(merchants)
      .where(eq(merchants.id, merchantId));
    expect(merchant?.nextIndex).toBe(0);
    expect(await deps.db.select().from(invoices)).toHaveLength(0);
  });
});
