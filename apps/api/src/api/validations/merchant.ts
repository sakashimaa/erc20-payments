import z from "zod";
import { isAddress } from "viem";
import { validateURL } from "../../lib/common";

export const createMerchantSchema = ({
  allowInsecureWebhooks,
}: {
  allowInsecureWebhooks: boolean;
}) =>
  z.object({
    name: z.string().trim().min(1).max(100),
    webhookUrl: z.url().refine(
      (val) => {
        try {
          validateURL(allowInsecureWebhooks, val);
          return true;
        } catch {
          return false;
        }
      },
      {
        error: allowInsecureWebhooks
          ? "Webhook URL must use HTTP or HTTPS and must not contain credentials"
          : "Webhook URL must use HTTPS on port 443 and must not contain credentials",
      },
    ),
    xpub: z.string().min(1).max(120),
    firstAddress: z
      .string()
      .min(1)
      .refine((s) => isAddress(s), { message: "invalid address" }),
  });

export const rotateMerchantParamSchema = z.object({
  merchantId: z.uuid(),
});
