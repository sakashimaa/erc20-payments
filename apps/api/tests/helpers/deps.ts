import type { AppDeps } from "../../src/api/app";
import { ASSETS } from "../../src/config/assets";
import { db } from "../../src/db";
import {
  createCipher,
  createFingerprinter,
  importDataKey,
  importHmacKey,
} from "../../src/lib/crypto";
import { logger } from "../../src/lib/logger";
import type { WatcherDeps } from "../../src/watcher/processor";
import { runtime } from "../fixtures/watcher";

const key = (fill: number) => Buffer.alloc(32, fill).toString("base64");

export const TEST_ADMIN_TOKEN = "test-admin-token-0123456789abcdef0123456789";

const supportedChainIds = new Set([11155111, 84532, 31337]);

const cipher = createCipher(await importDataKey(key(1)), 1);
const fingerprinter = createFingerprinter(await importHmacKey(key(2)));

export const createDeps = (overrides: Partial<AppDeps> = {}): AppDeps => ({
  checkoutPublicUrl: "https://checkout.example",
  db,
  logger,
  corsAllowedOrigins: [],
  enableHsts: false,
  cipher,
  fingerprinter,
  allowInsecureWebhooks: false,
  adminToken: TEST_ADMIN_TOKEN,
  supportedChainIds,
  assets: ASSETS,
  ...overrides,
});

export const createWatcherDeps = (
  overrides: Partial<WatcherDeps> = {},
): WatcherDeps => {
  const runtimes = new Map([[31337, runtime]]);

  return {
    db,
    runtimes,
    supportedChainIds,
    ...overrides,
  };
};
