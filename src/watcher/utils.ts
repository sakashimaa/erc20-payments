import { and, asc, eq, gt, inArray, lt, or, sql } from "drizzle-orm";
import {
  chainCursors,
  checkoutSessions,
  invoices,
  webhookEvents,
  type InsertCursor,
} from "../db/schema";
import type { DB, Tx } from "../db";
import type { WatcherDeps } from "./processor";
import type { ChainConfig } from "./config";
import { EXPIRY_GRACE_MS, INVOICE_EXPIRES_IN_MS } from "../config/invoice";
import { invoiceWebhookFields, makeInvoiceWebhook } from "./webhook-event";

const LATE_PAYMENT_WINDOW_MS = 24 * 60 * 60 * 1000;
const BACKFILL_MS = INVOICE_EXPIRES_IN_MS + EXPIRY_GRACE_MS;

export const EXPIRY_BATCH_SIZE = 1_000;

export const expireInvoices = async ({ db }: WatcherDeps) =>
  db.transaction(async (tx) => {
    const cutoff = new Date(Date.now() - EXPIRY_GRACE_MS);

    const batch = tx.$with("batch").as(
      tx
        .select({ id: invoices.id })
        .from(invoices)
        .where(
          and(eq(invoices.status, "pending"), lt(invoices.expiresAt, cutoff)),
        )
        .orderBy(asc(invoices.expiresAt), asc(invoices.id))
        .limit(EXPIRY_BATCH_SIZE)
        .for("update", { skipLocked: true }),
    );

    const expired = await tx
      .with(batch)
      .update(invoices)
      .set({ status: "expired" })
      .from(checkoutSessions)
      .where(
        and(
          eq(invoices.checkoutSessionId, checkoutSessions.id),
          inArray(invoices.id, tx.select({ id: batch.id }).from(batch)),
        ),
      )
      .returning(invoiceWebhookFields);

    if (expired.length > 0)
      await tx
        .insert(webhookEvents)
        .values(expired.map((i) => makeInvoiceWebhook(i, null)));

    return expired.length;
  });

export const setCursor = async (data: InsertCursor, executor: DB | Tx) => {
  const [inserted] = await executor
    .insert(chainCursors)
    .values(data)
    .onConflictDoUpdate({
      target: chainCursors.chainId,
      set: {
        lastProcessedBlock: sql`GREATEST(${chainCursors.lastProcessedBlock}, excluded.last_processed_block)`,
      },
    })
    .returning();

  if (!inserted) throw new Error("failed to set cursor");
  return inserted;
};

export const obtainStartBlock = async (
  { db }: WatcherDeps,
  chainId: number,
  latestBlock: bigint,
  { blockTimeMs, confirmations }: ChainConfig,
) => {
  const fallToZero = (from: bigint) => (from > 0n ? from : 0n);

  const [cursor] = await db
    .select()
    .from(chainCursors)
    .where(eq(chainCursors.chainId, chainId));

  if (!cursor) {
    const lookback = BigInt(Math.ceil((BACKFILL_MS * 2) / blockTimeMs));
    const from = latestBlock - lookback;
    return fallToZero(from);
  }

  const from = cursor.lastProcessedBlock + 1n - confirmations * 2n;
  return fallToZero(from);
};

export const getWatchedInvoicesOnChain = async (
  { db }: WatcherDeps,
  chainId: number,
) =>
  await db
    .select()
    .from(invoices)
    .where(
      and(
        eq(invoices.chainId, chainId),
        or(
          inArray(invoices.status, ["pending", "detected", "underpaid"]),
          and(
            inArray(invoices.status, ["paid", "overpaid"]),
            gt(invoices.paidAt, new Date(Date.now() - LATE_PAYMENT_WINDOW_MS)),
          ),
        ),
      ),
    );

export const preflight = async ({
  runtimes,
  supportedChainIds,
}: WatcherDeps) => {
  if (runtimes.size === 0) throw new Error("no chains configured");

  const missingRpc = [...supportedChainIds].filter((id) => !runtimes.has(id));
  if (missingRpc.length > 0)
    throw new Error(
      `missing RPC_URL_<id> for supported chains: ${missingRpc.join(", ")}`,
    );

  const extraRpc = [...runtimes.keys()].filter(
    (id) => !supportedChainIds.has(id),
  );
  if (extraRpc.length > 0)
    throw new Error(
      `RPC configured for unsupported chains: ${extraRpc.join(", ")}`,
    );

  await Promise.all(
    Array.from(runtimes.entries()).map(
      async ([expectedChainId, { client }]) => {
        const actualChainId = await client.getChainId();
        if (actualChainId !== expectedChainId)
          throw new Error(
            `RPC chainId mismatch: expected ${expectedChainId}, got ${actualChainId}`,
          );
      },
    ),
  );
};
