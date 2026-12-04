import { and, eq, sql } from "drizzle-orm";
import type { DB } from "../db";
import { merchants, webhookEvents, type WebhookEvent } from "../db/schema";
import { aadFor, hmacSign, type Cipher } from "../lib/crypto";
import { describeDeliveryError, postWebhook } from "./http";
import { jitter } from "../lib/common";

const EVENT_BATCH_SIZE = 50;
const MAX_ATTEMPTS = 5;

export type WebhookDeps = {
  db: DB;
  cipher: Cipher;
  allowInsecureWebhooks: boolean;
};

const queryPendingEvents = async (deps: WebhookDeps) =>
  await deps.db
    .update(webhookEvents)
    .set({
      attempts: sql`${webhookEvents.attempts} + 1`,
      nextAttemptAt: sql`now() + interval '30 seconds'`,
    })
    .where(
      sql`${webhookEvents.id} IN (
        WITH batch AS (
          SELECT id
          FROM webhook_events
          WHERE status = 'pending' AND next_attempt_at <= now()
          ORDER BY next_attempt_at, id
          LIMIT ${EVENT_BATCH_SIZE}
          FOR UPDATE SKIP LOCKED
        ) SELECT id FROM batch
      )`,
    )
    .returning();

const prepareWebhookSignature = async (
  deps: WebhookDeps,
  whsecEnc: Buffer,
  merchantId: string,
  event: WebhookEvent,
) => {
  const whsec = await deps.cipher.decrypt(
    whsecEnc,
    aadFor(merchantId, "webhook_secret"),
  );

  const rawBody = JSON.stringify({
    id: event.id,
    type: event.type,
    data: event.payload,
  });
  const timestamp = Math.floor(Date.now() / 1_000).toString();

  return {
    timestamp,
    signature: await hmacSign(whsec, `${timestamp}.${rawBody}`),
    rawBody,
  };
};

export const tickWebhooks = async (deps: WebhookDeps, signal: AbortSignal) => {
  const pendingEvents = await queryPendingEvents(deps);

  const result = await Promise.allSettled(
    pendingEvents.map(async (e) => {
      const currentAttempt = and(
        eq(webhookEvents.id, e.id),
        eq(webhookEvents.attempts, e.attempts),
        eq(webhookEvents.status, "pending"),
      );

      const [merchant] = await deps.db
        .select({
          id: merchants.id,
          webhookUrl: merchants.webhookUrl,
          webhookSecretEnc: merchants.webhookSecretEnc,
        })
        .from(merchants)
        .where(eq(merchants.id, e.merchantId));

      try {
        if (!merchant) throw new Error("Webhook merchant not found");

        const { timestamp, signature, rawBody } = await prepareWebhookSignature(
          deps,
          merchant.webhookSecretEnc,
          merchant.id,
          e,
        );

        await postWebhook(
          {
            url: merchant.webhookUrl,
            eventId: e.id,
            timestamp,
            signatureHex: signature,
            rawBody,
            signal,
          },
          deps.allowInsecureWebhooks,
        );
      } catch (err) {
        if (signal.aborted) return;

        const lastError = describeDeliveryError(err);
        const exhausted = e.attempts >= MAX_ATTEMPTS;
        const delaySeconds = jitter(e.attempts - 1);

        await deps.db
          .update(webhookEvents)
          .set({
            status: exhausted ? "dead" : "pending",
            lastError,
            nextAttemptAt: sql`now() + ${delaySeconds} * interval '1 second'`,
          })
          .where(currentAttempt);

        return;
      }

      await deps.db
        .update(webhookEvents)
        .set({
          status: "delivered",
          deliveredAt: sql`now()`,
          lastError: null,
        })
        .where(currentAttempt);
    }),
  );

  const errors: Error[] = [];
  for (const [index, outcome] of result.entries()) {
    if (outcome.status === "rejected") {
      const event = pendingEvents[index]!;

      errors.push(
        new Error(`failed to process webhok event ${event.id}`, {
          cause: outcome.reason,
        }),
      );
    }
  }

  if (errors.length > 0)
    throw new AggregateError(errors, "webhook batch failed");
};
