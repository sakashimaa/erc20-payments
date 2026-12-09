import { isAddress } from "viem";
import z from "zod";

export const checkoutInvoiceSchema = z
  .object({
    id: z.uuid(),
    address: z
      .string()
      .min(1)
      .refine((v) => isAddress(v), { message: "invalid address" }),
    expiresAt: z.iso.datetime(),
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
  })
  .strict();
