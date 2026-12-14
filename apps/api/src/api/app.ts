import type { Logger } from "pino";
import type { DB } from "../db";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { secureHeaders } from "hono/secure-headers";
import { healthRoutes } from "./routes/health";
import { merchantRoutes } from "./routes/merchant";
import type { Cipher, Fingerprinter } from "../lib/crypto";
import { createErrorHandler } from "./middleware/error";
import { bodyLimit } from "hono/body-limit";
import { checkoutSessionRoutes } from "./routes/checkout-session";
import type { AssetRegistry } from "../config/assets";

export type AppDeps = {
  checkoutPublicUrl: string;
  corsAllowedOrigins: string[];
  enableHsts: boolean;
  db: DB;
  logger: Logger;
  cipher: Cipher;
  fingerprinter: Fingerprinter;
  allowInsecureWebhooks: boolean;
  adminToken: string;
  supportedChainIds: ReadonlySet<number>;
  assets: AssetRegistry;
};

export const createApp = (deps: AppDeps) => {
  const app = new Hono()
    .use(
      secureHeaders({
        contentSecurityPolicy: {
          defaultSrc: ["'none'"],
          baseUri: ["'none'"],
          frameAncestors: ["'none'"],
          formAction: ["'none'"],
        },
        xFrameOptions: "DENY",
        strictTransportSecurity: deps.enableHsts ? "max-age=15552000" : false,
      }),
    )
    .use(
      cors({
        origin: deps.corsAllowedOrigins,
        allowMethods: ["GET", "HEAD", "POST"],
        allowHeaders: ["Authorization", "Content-Type"],
        maxAge: 600,
      }),
    )
    .route("/", healthRoutes(deps));

  const api = new Hono()
    .route("/merchants", merchantRoutes(deps))
    .route("/checkout-sessions", checkoutSessionRoutes(deps));

  app.use(
    "/api/*",
    bodyLimit({
      maxSize: 32 * 1024,
      onError: (c) =>
        c.json(
          {
            error: {
              code: "payload_too_large",
              message: "json payload is too big",
            },
          },
          413,
        ),
    }),
  );
  app.onError(createErrorHandler(deps.logger));

  return app.route("/api", api);
};

export type AppType = ReturnType<typeof createApp>;
