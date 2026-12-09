import { expect } from "bun:test";
import { foundry } from "viem/chains";
import type { Address } from "viem";
import { z } from "zod";
import { createApp } from "../../src/api/app";
import { checkoutInvoiceSchema } from "../schemas/invoice";
import { post } from "./api";
import { createDeps } from "./deps";
import { createMerchant } from "./merchant";

const idSchema = z.object({
  id: z.uuid()
})

export const createAnvilInvoice = async (
  tokenAddress: Address,
  amount: bigint,
) => {
  const apiDeps = createDeps({
    allowInsecureWebhooks: true,
    assets: new Map([
      [
        "TEST",
        { decimals: 6, contracts: new Map([[foundry.id, tokenAddress]]) },
      ],
    ]),
  });

  const app = createApp(apiDeps);
  const { apiKey } = await createMerchant(app, apiDeps);

  const path = "/api/checkout-sessions";
  const checkout = await post(
    app,
    path,
    {
      merchantOrderId: crypto.randomUUID(),
      assetCode: "TEST",
      amount: amount.toString(),
    },
    apiKey,
  );

  expect(checkout.status).toBe(201);

  const { id } = idSchema.parse(await checkout.json());
  const issued = await post(app, `${path}/${id}/invoice`, {
    chainId: foundry.id,
  });

  expect(issued.status).toBe(201);

  const invoice = checkoutInvoiceSchema.parse(await issued.json());

  return { apiDeps, invoice };
};
