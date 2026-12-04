import { db, queryClient } from "../db";
import { sleep } from "../lib/common";
import { logger } from "../lib/logger";
import { createCipher, importDataKey } from "../lib/crypto";
import { env } from "../config/base-env";
import { tickWebhooks, type WebhookDeps } from "./processor";

const POLL_INTERVAL_MS = 500;

const run = async (signal: AbortSignal) => {
  const cipher = createCipher(
    await importDataKey(env.DATA_ENC_KEY),
    env.DATA_ENC_KEY_VERSION,
  );

  const deps: WebhookDeps = {
    db,
    cipher,
    allowInsecureWebhooks: env.NODE_ENV === "development",
  };

  while (!signal.aborted) {
    try {
      await tickWebhooks(deps, signal);
    } catch (e) {
      const errors = e instanceof AggregateError ? e.errors : [e];

      for (const err of errors) {
        logger.error({ err }, "webhook tick failed");
      }
    }

    await sleep(POLL_INTERVAL_MS, signal);
  }
};

const ac = new AbortController();
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.on(signal, () => {
    ac.abort();
    setTimeout(() => process.exit(1), 10_000).unref();
  });
}

run(ac.signal)
  .catch((e) => {
    logger.fatal({ err: e }, "webhook worker failed");
    process.exitCode = 1;
  })
  .finally(() => queryClient.end());
