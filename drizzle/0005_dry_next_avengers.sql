DROP INDEX "idx_invoices_merchant_id_merchant_order_id";--> statement-breakpoint
DROP INDEX "idx_invoices_checkout_session";--> statement-breakpoint
CREATE UNIQUE INDEX "idx_invoices_checkout_session" ON "invoices" USING btree ("checkout_session_id","chain_id");