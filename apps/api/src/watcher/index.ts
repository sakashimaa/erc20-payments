import { BaseError } from "viem";
import { logger } from "../lib/logger";
import { db, queryClient } from "../db";
import { env, parseRpcUrls } from "../config/watcher-env";
import { expireInvoices, EXPIRY_BATCH_SIZE, preflight } from "./utils";
import { createChainRuntimes, type ChainRuntime } from "./config";
import { tickChain, type WatcherDeps } from "./processor";
import { sleep } from "../lib/common";

const EXPIRY_INTERVAL_MS = 60_000; /* loops run each minute */

const runChainLoop = async (
  chainId: number,
  runtime: ChainRuntime,
  deps: WatcherDeps,
  signal: AbortSignal,
) => {
  while (!signal.aborted) {
    try {
      await tickChain(chainId, runtime, deps, signal);
    } catch (e) {
      const errs = e instanceof AggregateError ? e.errors : [e];
      for (const err of errs) {
        logger.error(
          {
            chainId,
            reason: err instanceof BaseError ? err.shortMessage : String(err),
            err,
          },
          "chain poll tick failed",
        );
      }
    }

    await sleep(runtime.config.pollIntervalMs, signal);
  }
};

const runExpiryLoop = async (deps: WatcherDeps, signal: AbortSignal) => {
  while (!signal.aborted) {
    try {
      const count = await expireInvoices(deps);
      if (count > 0) logger.info({ count }, "invoices expired");
      if (count === EXPIRY_BATCH_SIZE) continue;
    } catch (e) {
      logger.error({ err: e }, "expiry tick fail");
    }

    await sleep(EXPIRY_INTERVAL_MS, signal);
  }
};

const run = async (signal: AbortSignal) => {
  const rpcByChainId = parseRpcUrls(process.env);
  const runtimes = createChainRuntimes(rpcByChainId);

  const deps: WatcherDeps = {
    db,
    supportedChainIds: env.SUPPORTED_CHAIN_IDS,
    runtimes,
  };

  await preflight(deps);

  await Promise.all([
    ...Array.from(runtimes.entries()).map(([chainId, runtime]) =>
      runChainLoop(chainId, runtime, deps, signal),
    ),
    runExpiryLoop(deps, signal),
  ]);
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
    logger.fatal({ err: e }, "watcher failed");
    process.exitCode = 1;
  })
  .finally(() => queryClient.end());
