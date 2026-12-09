import { sql } from "drizzle-orm";
import { db } from "../../src/db";
import {
  apiKeys,
  chainCursors,
  checkoutSessions,
  invoices,
  merchants,
  transfers,
  webhookEvents,
} from "../../src/db/schema";

export const truncateAll = () =>
  db.execute(
    sql`TRUNCATE ${merchants}, ${apiKeys}, ${checkoutSessions}, ${invoices}, ${transfers}, ${webhookEvents}, ${chainCursors} CASCADE`,
  );
