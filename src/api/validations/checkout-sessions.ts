import z from "zod";
import { amountSchema, merchantOrderIdSchema, metadataSchema } from "./payment";
import type { AppDeps } from "../app";

export const createCheckoutSessionSchema = ({
  assets,
  supportedChainIds,
}: Pick<AppDeps, "assets" | "supportedChainIds">) => {
  const enabledCodes = new Set<string>();

  for (const [code, asset] of assets) {
    if ([...asset.contracts.keys()].some((id) => supportedChainIds.has(id)))
      enabledCodes.add(code);
  }

  return z.object({
    merchantOrderId: merchantOrderIdSchema,
    assetCode: z.string().refine((code) => enabledCodes.has(code), {
      message: "unsupported asset",
    }),
    amount: amountSchema,
    metadata: metadataSchema,
  });
};

export const checkoutSessionParamSchema = z.object({
  id: z.uuid(),
});

export const selectCheckoutChainSchema = z.strictObject({
  chainId: z.number().int().positive(),
});
