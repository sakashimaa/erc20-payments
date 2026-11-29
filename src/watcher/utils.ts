import { and, eq, gt, inArray, lt, or, sql } from "drizzle-orm";
import { chainCursors, invoices, type InsertCursor } from "../db/schema";
import type { DB, Tx } from "../db";
import type { WatcherDeps } from "./processor";

const LATE_PAYMENT_WINDOW_MS = 24 * 60 * 60 * 1000;
const EXPIRY_GRASE_MS = 30 * 60 * 1000;

export const expireInvoices = async ({ db }: WatcherDeps) => {
  const expires = await db
    .update(invoices)
    .set({ status: "expired" })
    .where(
      and(
        eq(invoices.status, "pending"),
        lt(invoices.expiresAt, new Date(Date.now() - EXPIRY_GRASE_MS)),
      ),
    )
    .returning({ id: invoices.id });

  return expires.length;
};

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

export const obtainStartBlock = async (
  { db }: WatcherDeps,
  chainId: number,
  latestBlock: bigint,
  rescanDepth: bigint,
) => {
  const [cursor] = await db
    .select()
    .from(chainCursors)
    .where(eq(chainCursors.chainId, chainId));

  if (!cursor) return latestBlock;

  const from = cursor.lastProcessedBlock + 1n - rescanDepth;
  return from > 0n ? from : 0n;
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
