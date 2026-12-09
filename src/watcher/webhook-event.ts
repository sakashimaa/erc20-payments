import { getTableColumns } from "drizzle-orm";
import {
  checkoutSessions,
  invoices,
  type InsertWebhookEvent,
  type Invoice,
  type Transfer,
} from "../db/schema";

export const invoiceWebhookFields = {
  ...getTableColumns(invoices),
  merchantOrderId: checkoutSessions.merchantOrderId,
  amount: checkoutSessions.amount,
};

export const makeInvoiceWebhook = (
  invoice: Invoice &
    Pick<typeof checkoutSessions.$inferSelect, "merchantOrderId" | "amount">,
  transfer: Transfer | null,
): InsertWebhookEvent => ({
  merchantId: invoice.merchantId,
  invoiceId: invoice.id,
  type: invoice.status === "pending" ? "detection_reverted" : invoice.status,
  payload: {
    invoiceId: invoice.id,
    merchantOrderId: invoice.merchantOrderId,
    status: invoice.status,
    chainId: invoice.chainId,
    tokenAddress: invoice.tokenAddress,
    address: invoice.address,
    amount: invoice.amount,
    amountReceived: invoice.amountReceived,
    expiresAt: invoice.expiresAt.toISOString(),
    paidAt: invoice.paidAt?.toISOString() ?? null,
    updatedAt: invoice.updatedAt.toISOString(),
    transfer: transfer && {
      txHash: transfer.txHash,
      logIndex: transfer.logIndex,
      blockNumber: transfer.blockNumber.toString(),
      blockHash: transfer.blockHash,
      fromAddress: transfer.fromAddress,
      amount: transfer.amount,
      status: transfer.status,
    },
  },
});
