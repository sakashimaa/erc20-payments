CREATE TABLE "checkout_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant_id" uuid NOT NULL,
	"merchant_order_id" text NOT NULL,
	"asset_code" text NOT NULL,
	"amount" numeric(78, 0) NOT NULL,
	"metadata" jsonb,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "checkout_session_id" uuid;--> statement-breakpoint
ALTER TABLE "checkout_sessions" ADD CONSTRAINT "checkout_sessions_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "idx_checkout_sessions_merchant_order" ON "checkout_sessions" USING btree ("merchant_id","merchant_order_id");--> statement-breakpoint
CREATE UNIQUE INDEX "idx_checkout_sessions_id_merchant" ON "checkout_sessions" USING btree ("id","merchant_id");--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "fk_invoices_checkout_session_merchant" FOREIGN KEY ("checkout_session_id","merchant_id") REFERENCES "public"."checkout_sessions"("id","merchant_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "idx_invoices_checkout_session" ON "invoices" USING btree ("checkout_session_id");