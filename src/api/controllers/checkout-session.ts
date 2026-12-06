import { createFactory } from "hono/factory";
import type { AppDeps } from "../app";
import { requireApiKey } from "../middleware/merchant";
import { validateJson } from "../utils/validation";
import { createCheckoutSessionSchema } from "../validations/checkout-sessions";
import { checkoutSessions } from "../../db/schema";
import { CHECKOUT_SESSION_EXPIRES_IN_MS } from "../../config/checkout-session";
import { isUniqueViolation } from "../../lib/db-errors";
import { HttpError } from "../utils/http-error";

const factory = createFactory();

export const createCheckoutSession = (deps: AppDeps) =>
  factory.createHandlers(
    requireApiKey(deps),
    validateJson(createCheckoutSessionSchema(deps)),
    async (c) => {
      const merchantId = c.var.merchantId;
      const body = c.req.valid("json");

      try {
        const [session] = await deps.db
          .insert(checkoutSessions)
          .values({
            merchantId,
            merchantOrderId: body.merchantOrderId,
            assetCode: body.assetCode,
            amount: body.amount.toString(),
            metadata: body.metadata,
            expiresAt: new Date(Date.now() + CHECKOUT_SESSION_EXPIRES_IN_MS),
          })
          .returning({
            id: checkoutSessions.id,
            expiresAt: checkoutSessions.expiresAt,
          });
        if (!session) throw new Error("checkout session insert failed");

        return c.json(session, 201);
      } catch (e) {
        if (isUniqueViolation(e, "idx_checkout_sessions_merchant_order"))
          throw new HttpError(
            409,
            "this order id already registered for this merchant",
            "merchant_order_registered",
          );

        throw e;
      }
    },
  );
