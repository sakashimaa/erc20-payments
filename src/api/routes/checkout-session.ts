import { Hono } from "hono";
import type { AppDeps } from "../app";
import { createCheckoutSession } from "../controllers/checkout-session";

export const checkoutSessionRoutes = (deps: AppDeps) =>
  new Hono().post("/", ...createCheckoutSession(deps));
