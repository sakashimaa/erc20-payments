import { maxUint256 } from "viem";
import z from "zod";

export const merchantOrderIdSchema = z.string().trim().min(1).max(128);

export const amountSchema = z
  .string()
  .regex(/^[1-9]\d{0,77}$/, {
    message: "amount must be a positive integer string",
  })
  .transform((v) => BigInt(v))
  .refine((v) => v <= maxUint256, { message: "amount exceeds uint256" });

const MAX_METADATA_BYTES = 4 * 1024; /* 4 KB */

export const metadataSchema = z
  .record(z.string(), z.json())
  .refine(
    (v) => Buffer.byteLength(JSON.stringify(v), "utf8") <= MAX_METADATA_BYTES,
    { message: `metadata exceeds ${MAX_METADATA_BYTES} bytes` },
  )
  .optional();
