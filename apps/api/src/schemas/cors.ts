import { z } from "zod";

export const httpOrigin = z
  .string()
  .trim()
  .regex(/^https?:\/\/[^/\\@?#*\s]+\/?$/i, "expected an exact HTTP(S) origin")
  .pipe(z.url())
  .transform((value) => new URL(value).origin);

export const corsOriginsSchema = z
  .string()
  .trim()
  .default("")
  .transform((value) => (value ? value.split(",") : []))
  .pipe(z.array(httpOrigin));
