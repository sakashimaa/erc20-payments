import { createFactory } from "hono/factory";
import type { AppDeps } from "../app";
import { requireApiKey } from "../middleware/merchant";
import { validateJson, validateParams } from "../utils/validation";
import {
  checkoutSessionParamSchema,
  createCheckoutSessionSchema,
  selectCheckoutChainSchema,
} from "../validations/checkout-sessions";
import { checkoutSessions, invoices } from "../../db/schema";
import { CHECKOUT_SESSION_EXPIRES_IN_MS } from "../../config/checkout-session";
import { isUniqueViolation } from "../../lib/db-errors";
import { HttpError } from "../utils/http-error";
import { eq } from "drizzle-orm";
import { createInvoiceTx } from "../../lib/invoice";

const factory = createFactory();

export const createCheckoutInvoice = (deps: AppDeps) =>
  factory.createHandlers(
    validateParams(checkoutSessionParamSchema),
    validateJson(selectCheckoutChainSchema),
    async (c) => {
      const { id } = c.req.valid("param");
      const { chainId } = c.req.valid("json");

      const result = await deps.db
        .transaction(async (tx) => {
          const [session] = await tx
            .select()
            .from(checkoutSessions)
            .where(eq(checkoutSessions.id, id))
            .for("update");
          if (!session)
            throw new HttpError(404, `checkout session ${id} not found`);

          const [existing] = await tx
            .select({
              id: invoices.id,
              address: invoices.address,
              expiresAt: invoices.expiresAt,
              chainId: invoices.chainId,
              tokenAddress: invoices.tokenAddress,
              amount: invoices.amount,
            })
            .from(invoices)
            .where(eq(invoices.checkoutSessionId, session.id));
          if (existing) {
            if (existing.chainId !== chainId)
              throw new HttpError(
                409,
                `invoice already issued on chain ${existing.chainId}`,
                "checkout_chain_already_selected",
              );

            return { invoice: existing, status: 200 as const };
          }

          if (session.expiresAt.getTime() <= Date.now())
            throw new HttpError(
              410,
              "checkout session expired",
              "checkout_session_expired",
            );

          const asset = deps.assets.get(session.assetCode);
          const tokenAddress = asset?.contracts.get(chainId)?.toLowerCase();

          if (!deps.supportedChainIds.has(chainId) || !tokenAddress)
            throw new HttpError(
              400,
              "chain id is unavailable for this asset",
              "unsupported_chain",
            );

          const created = await createInvoiceTx(tx, deps, {
            merchantId: session.merchantId,
            merchantOrderId: session.merchantOrderId,
            checkoutSessionId: session.id,
            amount: session.amount,
            metadata: session.metadata,
            chainId,
            tokenAddress,
          });

          return {
            invoice: {
              ...created,
              chainId,
              tokenAddress,
              amount: session.amount,
            },
            status: 201 as const,
          };
        })
        .catch((err) => {
          if (
            isUniqueViolation(err, "idx_invoices_merchant_id_merchant_order_id")
          )
            throw new HttpError(
              409,
              "invoice already exists for this order",
              "merchant_order_registered",
            );

          throw err;
        });

      return c.json(result.invoice, result.status);
    },
  );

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
