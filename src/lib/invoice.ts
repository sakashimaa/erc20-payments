import { eq, sql } from "drizzle-orm";
import type { Tx } from "../db";
import { invoices, merchants, type InsertInvoice } from "../db/schema";
import { HttpError } from "../api/utils/http-error";
import type { AppDeps } from "../api/app";
import { aadFor } from "./crypto";
import { deriveAddress } from "./hd";
import { INVOICE_EXPIRES_IN_MS } from "../config/invoice";

type CreateInvoiceInput = Pick<
  InsertInvoice,
  | "merchantId"
  | "merchantOrderId"
  | "chainId"
  | "tokenAddress"
  | "amount"
  | "metadata"
  | "checkoutSessionId"
>;

export const createInvoiceTx = async (
  tx: Tx,
  { cipher }: AppDeps,
  data: CreateInvoiceInput,
) => {
  const [m] = await tx
    .update(merchants)
    .set({
      nextDerivationIndex: sql`${merchants.nextDerivationIndex} + 1`,
    })
    .where(eq(merchants.id, data.merchantId))
    .returning({
      id: merchants.id,
      xpubEnc: merchants.xpubEnc,
      derivationIndex: sql<number>`${merchants.nextDerivationIndex} - 1`,
    });
  if (!m) throw new HttpError(500, "unknown error", "internal_error");

  const xpubDecrypted = await cipher.decrypt(
    m.xpubEnc,
    aadFor(data.merchantId, "xpub"),
  );

  const invoiceAddress = deriveAddress(xpubDecrypted, m.derivationIndex);

  const [i] = await tx
    .insert(invoices)
    .values({
      ...data,
      expiresAt: new Date(Date.now() + INVOICE_EXPIRES_IN_MS),
      address: invoiceAddress,
      derivationIndex: m.derivationIndex,
    })
    .returning({
      id: invoices.id,
      address: invoices.address,
      expiresAt: invoices.expiresAt,
    });

  if (!i)
    throw new HttpError(
      500,
      "failed to create invoice",
      "invoice_creation_failed",
    );

  return i;
};
