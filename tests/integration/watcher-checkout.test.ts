import { beforeEach, expect, test } from "bun:test";
import { truncateAll } from "../helpers/db";
import {
  insertInvoice,
  insertMerchant,
  insertTransfer,
  randomHash,
} from "../helpers/factories";
import { createWatcherDeps } from "../helpers/deps";
import {
  checkoutSessions,
  invoices,
  transfers,
  webhookEvents,
} from "../../src/db/schema";
import { createPublicClient, custom, type Chain, type Hex } from "viem";
import { baseSepolia, sepolia } from "viem/chains";
import type { ChainRuntime } from "../../src/watcher/config";
import { runtime } from "../fixtures/watcher";
import { tickChain } from "../../src/watcher/processor";
import { eq, inArray } from "drizzle-orm";

beforeEach(async () => await truncateAll());

test("two chains confirm two invoices but emit one checkout_session.paid event", async () => {
  const amount = "1000000";
  const merchant = await insertMerchant();
  const { db } = createWatcherDeps();

  const [session] = await db
    .insert(checkoutSessions)
    .values({
      merchantId: merchant.id,
      merchantOrderId: "order-two-chains",
      assetCode: "USDC",
      amount,
      expiresAt: new Date(Date.now() + 15 * 60_000),
    })
    .returning();
  if (!session) throw new Error("failed to create checkout session");

  const seedPayment = async (chainId: number, blockHash: Hex) => {
    const invoice = await insertInvoice({
      checkoutSessionId: session.id,
      merchantId: merchant.id,
      merchantOrderId: session.merchantOrderId,
      chainId,
      amount,
      status: "detected",
    });

    await insertTransfer({
      invoiceId: invoice.id,
      chainId,
      amount,
      blockNumber: 10n,
      blockHash,
      status: "seen",
    });

    return invoice;
  };

  const sepoliaHash = randomHash();
  const baseHash = randomHash();

  const first = await seedPayment(sepolia.id, sepoliaHash);
  const second = await seedPayment(baseSepolia.id, baseHash);

  const invoiceIds = [first.id, second.id];

  const bothAtConfirmation = Promise.withResolvers<void>();
  const chainsAtConfirmation = new Set<number>();

  const makeRuntime = (chain: Chain, blockHash: Hex): ChainRuntime => ({
    config: { ...runtime.config, chain, confirmations: 3n },
    client: createPublicClient({
      chain,
      transport: custom(
        {
          request: async ({ method }) => {
            switch (method) {
              case "eth_blockNumber":
                return "0xc";
              case "eth_getLogs":
                return [];
              case "eth_getBlockByNumber":
                chainsAtConfirmation.add(chain.id);

                if (chainsAtConfirmation.size === 2)
                  bothAtConfirmation.resolve();
                await bothAtConfirmation.promise;

                return { number: "0xa", hash: blockHash, transactions: [] };
              default:
                throw new Error(`Unexpected RPC method: ${method}`);
            }
          },
        },
        { retryCount: 0 },
      ),
    }),
  });

  const runtimes = new Map([
    [sepolia.id, makeRuntime(sepolia, sepoliaHash)],
    [baseSepolia.id, makeRuntime(baseSepolia, baseHash)],
  ]);
  const deps = createWatcherDeps({
    runtimes,
    supportedChainIds: new Set(runtimes.keys()),
  });

  await Promise.all(
    Array.from(runtimes, ([chainId, rt]) => tickChain(chainId, rt, deps)),
  );

  const confirmed = await db
    .select()
    .from(transfers)
    .where(inArray(transfers.invoiceId, invoiceIds));

  expect(confirmed).toHaveLength(2);
  for (const transfer of confirmed) {
    expect(transfer.status).toBe("confirmed");
  }

  const paidInvoices = await db
    .select()
    .from(invoices)
    .where(eq(invoices.checkoutSessionId, session.id));

  expect(paidInvoices).toHaveLength(2);
  for (const invoice of paidInvoices) {
    expect(invoice.status).toBe("paid");
    expect(invoice.amountReceived).toBe(amount);
  }

  const [updatedSession] = await db
    .select()
    .from(checkoutSessions)
    .where(eq(checkoutSessions.id, session.id));
  expect(updatedSession?.paidAt).toBeInstanceOf(Date);

  const events = await db
    .select()
    .from(webhookEvents)
    .where(inArray(webhookEvents.invoiceId, invoiceIds));

  expect(events.filter((event) => event.type === "paid")).toHaveLength(2);

  const checkoutEvents = events.filter(
    (event) => event.type === "checkout_session.paid",
  );
  expect(checkoutEvents).toHaveLength(1);

  const event = checkoutEvents[0]!;
  const winner = paidInvoices.find((invoice) => invoice.id === event.invoiceId);
  if (!winner)
    throw new Error("expected checkout event to reference a paid invoice");

  expect(event.payload).toMatchObject({
    checkoutSessionId: session.id,
    merchantOrderId: session.merchantOrderId,
    invoiceId: winner.id,
    chainId: winner.chainId,
  });
  expect(updatedSession?.paidAt).toEqual(winner.paidAt);
});
