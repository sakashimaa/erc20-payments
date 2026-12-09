ALTER TABLE "invoices" ALTER COLUMN "checkout_session_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "invoices" DROP COLUMN "merchant_order_id";--> statement-breakpoint
ALTER TABLE "invoices" DROP COLUMN "amount";--> statement-breakpoint
ALTER TABLE "invoices" DROP COLUMN "metadata";