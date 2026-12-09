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
import { CreateInvoiceResponse } from "../schemas/invoice";
import { baseSepolia, sepolia } from "viem/chains";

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

const checkoutInvoiceSchema = CreateInvoiceResponse.extend({
  chainId: z.number().int(),
  tokenAddress: z.string().regex(/^0x[0-9a-f]{40}$/),
  amount: z.string().regex(/^[1-9]\d*$/),
  status: z.enum([
    "pending",
    "detected",
    "underpaid",
    "paid",
    "overpaid",
    "expired",
  ]),
});

const openCheckout = async (metadata?: Record<string, string>) => {
  const { merchantId, apiKey } = await createMerchant(app, deps);

  const body = { ...validBody(), metadata };
  const res = await post(app, path, body, apiKey);
  expect(res.status).toBe(201);

  const session = responseSchema.parse(await res.json());
  const selectChain = (chainId: number) =>
    post(app, `${path}/${session.id}/invoice`, { chainId });

  return { session, merchantId, body, selectChain };
};

beforeEach(async () => await truncateAll());

describe("GET /api/checkout-sessions/:id", () => {
  test("a new session lists the supported USDC chains and has no invoices", async () => {
    const { session, body } = await openCheckout();

    const res = await app.request(`${path}/${session.id}`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      session: {
        id: session.id,
        assetCode: body.assetCode,
        amount: body.amount,
        expiresAt: session.expiresAt,
        paidAt: null,
        decimals: 6,
        supportedChainIds: [sepolia.id, baseSepolia.id],
      },
      invoices: [],
    });
  });

  test("a paid session with private metadata returns only public session and invoice fields", async () => {
    const { session, body, selectChain } = await openCheckout({
      internalOrderNote: "merchant only",
    });
    const issued = await selectChain(sepolia.id);
    expect(issued.status).toBe(201);
    const invoice = checkoutInvoiceSchema.parse(await issued.json());

    const paidAt = new Date();
    await deps.db.transaction(async (tx) => {
      await tx
        .update(invoices)
        .set({ status: "paid", amountReceived: body.amount, paidAt })
        .where(eq(invoices.id, invoice.id));
      await tx
        .update(checkoutSessions)
        .set({ paidAt })
        .where(eq(checkoutSessions.id, session.id));
    });

    const res = await app.request(`${path}/${session.id}`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      session: {
        id: session.id,
        assetCode: body.assetCode,
        amount: body.amount,
        expiresAt: session.expiresAt,
        paidAt: paidAt.toISOString(),
        decimals: 6,
        supportedChainIds: [sepolia.id, baseSepolia.id],
      },
      invoices: [
        {
          id: invoice.id,
          chainId: sepolia.id,
          tokenAddress: invoice.tokenAddress,
          address: invoice.address,
          amount: body.amount,
          amountReceived: body.amount,
          status: "paid",
          expiresAt: invoice.expiresAt,
          paidAt: paidAt.toISOString(),
        },
      ],
    });
  });
});

describe("POST /api/checkout-sessions/:id/invoice", () => {
  test("Sepolia -> Base Sepolia -> Sepolia returns the original invoice", async () => {
    const { session, merchantId, body, selectChain } = await openCheckout();
    const contracts = deps.assets.get(body.assetCode)!.contracts;

    const firstRes = await selectChain(sepolia.id);
    expect(firstRes.status).toBe(201);

    const first = checkoutInvoiceSchema.parse(await firstRes.json());
    expect(first).toMatchObject({
      chainId: sepolia.id,
      tokenAddress: contracts.get(sepolia.id),
      amount: body.amount,
      status: "pending",
    });

    const secondRes = await selectChain(baseSepolia.id);
    expect(secondRes.status).toBe(201);

    const second = checkoutInvoiceSchema.parse(await secondRes.json());
    expect(second).toMatchObject({
      chainId: baseSepolia.id,
      tokenAddress: contracts.get(baseSepolia.id),
      amount: body.amount,
      status: "pending",
    });

    expect(second.id).not.toBe(first.id);
    expect(second.address).not.toBe(first.address);

    const repeat = await selectChain(sepolia.id);
    expect(repeat.status).toBe(200);
    expect(await repeat.json()).toEqual(first);

    const rows = await deps.db
      .select()
      .from(invoices)
      .where(eq(invoices.checkoutSessionId, session.id));
    expect(rows.map((r) => r.id).sort()).toEqual([first.id, second.id].sort());

    const [merchant] = await deps.db
      .select({ nextIndex: merchants.nextDerivationIndex })
      .from(merchants)
      .where(eq(merchants.id, merchantId));
    expect(merchant?.nextIndex).toBe(2);
  });

  const paymentStatuses = [
    "paid",
    "underpaid",
    "overpaid",
    "detected",
  ] as const;

  test.each([...paymentStatuses])(
    "payment in status %s blocks issuing an invoice on another chain",
    async (status) => {
      const { session, selectChain } = await openCheckout();

      const issued = await selectChain(sepolia.id);
      expect(issued.status).toBe(201);

      const invoice = checkoutInvoiceSchema.parse(await issued.json());

      await deps.db
        .update(invoices)
        .set({ status })
        .where(eq(invoices.checkoutSessionId, session.id));

      const conflict = await selectChain(baseSepolia.id);
      expect(conflict.status).toBe(409);
      expect(await conflict.json()).toMatchObject({
        error: {
          code: "checkout_payment_started",
          payments: [{ invoiceId: invoice.id, chainId: sepolia.id, status }],
        },
      });

      const rows = await deps.db
        .select({ id: invoices.id })
        .from(invoices)
        .where(eq(invoices.checkoutSessionId, session.id));
      expect(rows).toEqual([{ id: invoice.id }]);

      const resume = await selectChain(sepolia.id);
      expect(resume.status).toBe(200);
      expect(await resume.json()).toEqual({ ...invoice, status });
    },
  );

  test("payment on Sepolia takes precedence on existing Base invoice", async () => {
    const { selectChain } = await openCheckout();

    const first = await selectChain(sepolia.id);
    expect(first.status).toBe(201);
    const invoice = checkoutInvoiceSchema.parse(await first.json());

    const second = await selectChain(baseSepolia.id);
    expect(second.status).toBe(201);

    await deps.db
      .update(invoices)
      .set({ status: "paid" })
      .where(eq(invoices.id, invoice.id));

    const revisit = await selectChain(baseSepolia.id);
    expect(revisit.status).toBe(409);
    expect(await revisit.json()).toMatchObject({
      error: {
        code: "checkout_payment_started",
        payments: [
          { invoiceId: invoice.id, chainId: sepolia.id, status: "paid" },
        ],
      },
    });
  });
});

describe("POST /api/checkout-sessions", () => {
  test("concurrent requests for the same order return 201 and 409", async () => {
    const { apiKey } = await createMerchant(app, deps);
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
