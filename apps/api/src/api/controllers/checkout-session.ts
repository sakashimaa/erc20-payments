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
import { HttpError, NotFoundError } from "../utils/http-error";
import { eq } from "drizzle-orm";
import { createInvoiceTx } from "../../lib/invoice";

const factory = createFactory();

export const getCheckoutSession = (deps: AppDeps) =>
  factory.createHandlers(
    validateParams(checkoutSessionParamSchema),
    async (c) => {
      const { id } = c.req.valid("param");

      const rows = await deps.db
        .select({
          session: {
            id: checkoutSessions.id,
            assetCode: checkoutSessions.assetCode,
            amount: checkoutSessions.amount,
            expiresAt: checkoutSessions.expiresAt,
            paidAt: checkoutSessions.paidAt,
          },
          invoice: {
            id: invoices.id,
            chainId: invoices.chainId,
            tokenAddress: invoices.tokenAddress,
            address: invoices.address,
            amountReceived: invoices.amountReceived,
            status: invoices.status,
            expiresAt: invoices.expiresAt,
            paidAt: invoices.paidAt,
          },
        })
        .from(checkoutSessions)
        .leftJoin(invoices, eq(invoices.checkoutSessionId, checkoutSessions.id))
        .where(eq(checkoutSessions.id, id))
        .orderBy(invoices.createdAt, invoices.id);

      const first = rows[0];
      if (!first) throw new NotFoundError(`checkout session ${id} not found`);

      const { session } = first;
      const asset = deps.assets.get(session.assetCode);
      const supportedChainIds = asset
        ? [...asset.contracts.keys()].filter((chainId) =>
            deps.supportedChainIds.has(chainId),
          )
        : [];

      return c.json(
        {
          session: {
            ...session,
            decimals: asset?.decimals ?? null,
            supportedChainIds,
          },
          invoices: rows.flatMap(({ invoice }) =>
            invoice ? [{ ...invoice, amount: session.amount }] : [],
          ),
        },
        200,
      );
    },
  );

export const createCheckoutInvoice = (deps: AppDeps) =>
  factory.createHandlers(
    validateParams(checkoutSessionParamSchema),
    validateJson(selectCheckoutChainSchema),
    async (c) => {
      const { id } = c.req.valid("param");
      const { chainId } = c.req.valid("json");

      const result = await deps.db.transaction(async (tx) => {
        const [session] = await tx
          .select()
          .from(checkoutSessions)
          .where(eq(checkoutSessions.id, id))
          .for("update");
        if (!session)
          throw new HttpError(404, `checkout session ${id} not found`);

        const sessionInvoices = await tx
          .select({
            id: invoices.id,
            address: invoices.address,
            expiresAt: invoices.expiresAt,
            chainId: invoices.chainId,
            tokenAddress: invoices.tokenAddress,
            status: invoices.status,
          })
          .from(invoices)
          .where(eq(invoices.checkoutSessionId, id));

        const existing = sessionInvoices.find((i) => i.chainId === chainId);
        const paid = sessionInvoices
          .filter((i) =>
            ["detected", "underpaid", "paid", "overpaid"].includes(i.status),
          )
          .map(({ id, chainId, status }) => ({
            invoiceId: id,
            chainId,
            status,
          }));

        if (paid.length > 0 && !paid.some((p) => p.chainId === chainId))
          return {
            status: 409 as const,
            body: {
              error: {
                code: "checkout_payment_started",
                message: "Payment activity detected on another chain",
                payments: paid,
              },
            },
          };

        if (existing)
          return {
            status: 200 as const,
            body: { ...existing, amount: session.amount },
          };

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
            400 as const,
            "chain id is unavailable for this asset",
            "unsupported_chain",
          );

        const created = await createInvoiceTx(tx, deps, {
          merchantId: session.merchantId,
          checkoutSessionId: session.id,
          chainId,
          tokenAddress,
        });

        return {
          status: 201 as const,
          body: {
            ...created,
            chainId,
            tokenAddress,
            amount: session.amount,
            status: "pending" as const,
          },
        };
      });

      return c.json(result.body, result.status);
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

        const checkoutUrl = new URL(
          `/checkout/${session.id}`,
          deps.checkoutPublicUrl,
        ).href;

        return c.json({ ...session, checkoutUrl }, 201);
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
