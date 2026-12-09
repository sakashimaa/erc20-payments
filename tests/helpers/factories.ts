import { toHex } from "viem";
import {
  checkoutSessions,
  invoices,
  merchants,
  transfers,
  type InsertInvoice,
  type InsertMerchant,
  type InsertTransfer,
} from "../../src/db/schema";
import { db } from "../../src/db";
import { TEST_CHAIN_ID, TEST_TOKEN_ADDRESS } from "../fixtures/chain";

let derivationCounter = 0;

export const randomHex = (bytes: number) =>
  toHex(crypto.getRandomValues(new Uint8Array(bytes)));

export const randomAddress = () => randomHex(20);
export const randomHash = () => randomHex(32);

export const insertMerchant = async (
  overrides: Partial<InsertMerchant> = {},
) => {
  const [row] = await db
    .insert(merchants)
    .values({
      name: `merchant-${crypto.randomUUID()}`,
      webhookUrl: "https://example.com/webhook",
      webhookSecretEnc: Buffer.from(crypto.getRandomValues(new Uint8Array(44))),
      webhookSecretEncVersion: 1,
      xpubFingerprint: toHex(
        Buffer.from(crypto.getRandomValues(new Uint8Array(32))),
      ),
      xpubEnc: Buffer.from(crypto.getRandomValues(new Uint8Array(140))),
      xpubEncVersion: 1,
      ...overrides,
    })
    .returning();

  if (!row) throw new Error("insertMerchant: no row returned");
  return row;
};

export const insertCheckoutSession = async (
  merchantId: string,
  overrides: Partial<typeof checkoutSessions.$inferInsert> = {},
) => {
  const [row] = await db
    .insert(checkoutSessions)
    .values({
      merchantId,
      merchantOrderId: crypto.randomUUID(),
      assetCode: "USDC",
      amount: "1000000",
      expiresAt: new Date(Date.now() + 15 * 60_000),
      ...overrides,
    })
    .returning();

  if (!row) throw new Error("insertCheckoutSession: no row returned");
  return row;
};

export const insertInvoice = async (
  overrides: Partial<InsertInvoice> & Pick<InsertInvoice, "merchantId">,
) => {
  const checkoutSessionId =
    overrides.checkoutSessionId ??
    (await insertCheckoutSession(overrides.merchantId)).id;

  const [row] = await db
    .insert(invoices)
    .values({
      checkoutSessionId,
      chainId: TEST_CHAIN_ID,
      tokenAddress: TEST_TOKEN_ADDRESS,
      address: randomAddress(),
      derivationIndex: derivationCounter++,
      expiresAt: new Date(Date.now() + 15 * 60_000),
      ...overrides,
    })
    .returning();

  if (!row) throw new Error("insertInvoice: no row returned");
  return row;
};

export const insertTransfer = async (
  overrides: Partial<InsertTransfer> & Pick<InsertTransfer, "invoiceId">,
) => {
  const [row] = await db
    .insert(transfers)
    .values({
      chainId: TEST_CHAIN_ID,
      txHash: randomHash(),
      logIndex: 0,
      blockNumber: 0n,
      blockHash: randomHash(),
      fromAddress: randomAddress(),
      amount: (2n ** 255n).toString(),
      status: "confirmed",
      ...overrides,
    })
    .returning();

  if (!row) throw new Error(`insertTransfer: no row returned`);
  return row;
};
