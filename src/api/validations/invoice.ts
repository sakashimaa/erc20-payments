import { isAddress, maxUint256 } from "viem";
import z from "zod";
import { amountSchema, metadataSchema } from "./payment";

const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";

export const createInvoiceSchema = ({
  supportedChainIds,
}: {
  supportedChainIds: ReadonlySet<number>;
}) =>
  z.object({
    merchantOrderId: z.string().trim().min(1).max(128),
    chainId: z
      .number()
      .int()
      .refine((id) => supportedChainIds.has(id), {
        message: "unsupported chain",
      }),
    tokenAddress: z
      .string()
      .refine((v) => isAddress(v) && v.toLowerCase() !== ZERO_ADDRESS, {
        message: "invalid token address",
      })
      .transform((v) => v.toLowerCase()),
    amount: amountSchema,
    metadata: metadataSchema,
  });
