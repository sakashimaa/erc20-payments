import z from "zod";
import { baseEnvSchema, loadEnv, withDatabaseUrl } from "./base-env";
import { chainIdsSchema } from "../schemas/chain";
import { corsOriginsSchema, httpOrigin } from "../schemas/cors";

export const env = loadEnv(
  baseEnvSchema
    .extend({
      HTTP_PORT: z.coerce.number().positive().default(3000),
      CORS_ALLOWED_ORIGINS: corsOriginsSchema,
      CHECKOUT_PUBLIC_URL:
        process.env.NODE_ENV === "production"
          ? httpOrigin
          : httpOrigin.default("http://127.0.0.1:5173"),
      SUPPORTED_CHAIN_IDS: chainIdsSchema,
    })
    .transform(withDatabaseUrl),
  "api-env validation error",
);
