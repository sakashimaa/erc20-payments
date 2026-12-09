import { Hono } from "hono";
import type { AppDeps } from "../app";
import {
  createCheckoutInvoice,
  createCheckoutSession,
  getCheckoutSession,
} from "../controllers/checkout-session";

export const checkoutSessionRoutes = (deps: AppDeps) =>
  new Hono()
    .post("/", ...createCheckoutSession(deps))
    .post("/:id/invoice", ...createCheckoutInvoice(deps))
    .get("/:id", ...getCheckoutSession(deps));
