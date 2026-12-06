import { createFactory } from "hono/factory";
import type { AppDeps } from "../app";
import { requireApiKey } from "../middleware/merchant";
import { validateJson } from "../utils/validation";
import { createInvoiceSchema } from "../validations/invoice";
import { isUniqueViolation } from "../../lib/db-errors";
import { createInvoiceTx } from "../../lib/invoice";

const factory = createFactory();

export const createInvoice = (deps: AppDeps) =>
  factory.createHandlers(
    requireApiKey(deps),
    validateJson(
      createInvoiceSchema({ supportedChainIds: deps.supportedChainIds }),
    ),
    async (c) => {
      const merchantId = c.var.merchantId;
      const body = c.req.valid("json");

      try {
        const created = await deps.db.transaction(
          async (tx) =>
            await createInvoiceTx(tx, deps, {
              ...body,
              merchantId,
              amount: body.amount.toString(),
            }),
        );

        return c.json(
          {
            id: created.id,
            address: created.address,
            expiresAt: created.expiresAt,
          },
          201,
        );
      } catch (e) {
        if (
          isUniqueViolation(e, "idx_invoices_merchant_id_merchant_order_id")
        ) {
          return c.json(
            {
              error: {
                code: "merchant_order_registered",
                message: "this order id already registered for merchant",
              },
            },
            409,
          );
        }

        throw e;
      }
    },
  );
