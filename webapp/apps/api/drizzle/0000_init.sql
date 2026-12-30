CREATE EXTENSION IF NOT EXISTS "citext";--> statement-breakpoint
CREATE EXTENSION IF NOT EXISTS "pgcrypto";--> statement-breakpoint
CREATE EXTENSION IF NOT EXISTS "pg_trgm";--> statement-breakpoint
CREATE TYPE "public"."product_kind" AS ENUM('card', 'sealed');--> statement-breakpoint
CREATE TYPE "public"."product_source" AS ENUM('manual', 'catalog', 'pokewallet', 'import');--> statement-breakpoint
CREATE TYPE "public"."user_role" AS ENUM('admin', 'editor', 'viewer');--> statement-breakpoint
CREATE TABLE "audit_log" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"user_id" uuid,
	"action" text NOT NULL,
	"entity_type" text,
	"entity_id" text,
	"before" jsonb,
	"after" jsonb,
	"ip" "inet",
	"request_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "conversion_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"conversion_id" uuid NOT NULL,
	"line_no" smallint NOT NULL,
	"to_product_id" uuid NOT NULL,
	"to_qty" integer NOT NULL,
	"cost_transferred" numeric(14, 2) DEFAULT 0 NOT NULL,
	"unit_cost_after" numeric(18, 6) GENERATED ALWAYS AS (cost_transferred / to_qty) STORED NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "conversion_lines_conversion_line_no_key" UNIQUE("conversion_id","line_no"),
	CONSTRAINT "conversion_lines_line_no_range" CHECK ("conversion_lines"."line_no" BETWEEN 1 AND 20),
	CONSTRAINT "conversion_lines_to_qty_range" CHECK ("conversion_lines"."to_qty" > 0 AND "conversion_lines"."to_qty" <= 1000000000),
	CONSTRAINT "conversion_lines_cost_range" CHECK ("conversion_lines"."cost_transferred" >= 0 AND "conversion_lines"."cost_transferred" <= 1000000000)
);
--> statement-breakpoint
CREATE TABLE "conversions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"occurred_on" date NOT NULL,
	"from_product_id" uuid NOT NULL,
	"from_qty" integer NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"voided_at" timestamp with time zone,
	"voided_by" uuid,
	"void_reason" text,
	"replaces_id" uuid,
	"import_batch_id" uuid,
	"source_row" integer,
	CONSTRAINT "conversions_from_qty_range" CHECK ("conversions"."from_qty" > 0 AND "conversions"."from_qty" <= 1000000000),
	CONSTRAINT "conversions_note_len" CHECK (char_length("conversions"."note") <= 1000)
);
--> statement-breakpoint
CREATE TABLE "counterparties" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "counterparties_kind_check" CHECK ("counterparties"."kind" IN ('supplier', 'customer')),
	CONSTRAINT "counterparties_name_len" CHECK (char_length("counterparties"."name") BETWEEN 1 AND 200)
);
--> statement-breakpoint
CREATE TABLE "import_batches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"filename" text NOT NULL,
	"file_sha256" text NOT NULL,
	"status" text DEFAULT 'previewed' NOT NULL,
	"preview" jsonb,
	"row_count" integer DEFAULT 0 NOT NULL,
	"error_count" integer DEFAULT 0 NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"committed_at" timestamp with time zone,
	"reverted_at" timestamp with time zone,
	CONSTRAINT "import_batches_kind_check" CHECK ("import_batches"."kind" IN ('buy', 'sell', 'conversions', 'config', 'product_list', 'sealed_list')),
	CONSTRAINT "import_batches_status_check" CHECK ("import_batches"."status" IN ('previewed', 'committed', 'reverted', 'failed'))
);
--> statement-breakpoint
CREATE TABLE "pokewallet_cache" (
	"key" text PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"body" jsonb,
	"bytes" "bytea",
	"content_type" text,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pokewallet_cache_kind_check" CHECK ("pokewallet_cache"."kind" IN ('search', 'sets', 'set_cards', 'card', 'image'))
);
--> statement-breakpoint
CREATE TABLE "pokewallet_quota" (
	"id" smallint PRIMARY KEY NOT NULL,
	"hour_remaining" integer,
	"day_remaining" integer,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pokewallet_quota_singleton" CHECK ("pokewallet_quota"."id" = 1)
);
--> statement-breakpoint
CREATE TABLE "price_snapshots" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"pokewallet_card_id" text NOT NULL,
	"variant" text NOT NULL,
	"market" numeric(14, 2),
	"low" numeric(14, 2),
	"mid" numeric(14, 2),
	"high" numeric(14, 2),
	"direct_low" numeric(14, 2),
	"price_updated_at" timestamp with time zone,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "products" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"variant" text DEFAULT 'Normal' NOT NULL,
	"display_name" text GENERATED ALWAYS AS (CASE WHEN variant = 'Normal' THEN name ELSE name || ' (' || variant || ')' END) STORED NOT NULL,
	"name_key" text GENERATED ALWAYS AS (lower(regexp_replace(trim(CASE WHEN variant = 'Normal' THEN name ELSE name || ' (' || variant || ')' END), '\s+', ' ', 'g'))) STORED NOT NULL,
	"category" text,
	"kind" "product_kind" DEFAULT 'card' NOT NULL,
	"source" "product_source" DEFAULT 'manual' NOT NULL,
	"set_name" text,
	"card_number" text,
	"rarity" text,
	"pokewallet_card_id" text,
	"market_price" numeric(14, 2),
	"market_price_at" timestamp with time zone,
	"low_stock_threshold" integer DEFAULT 1 NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "products_name_len" CHECK (char_length("products"."name") BETWEEN 1 AND 200),
	CONSTRAINT "products_variant_check" CHECK ("products"."variant" IN ('Normal', 'Reverse Holo', 'Holofoil', 'Poké Ball', 'Master Ball')),
	CONSTRAINT "products_category_len" CHECK ("products"."category" IS NULL OR char_length("products"."category") <= 200),
	CONSTRAINT "products_pokewallet_card_id_check" CHECK ("products"."pokewallet_card_id" IS NULL OR "products"."pokewallet_card_id" ~ '^[A-Za-z0-9_-]{1,128}$'),
	CONSTRAINT "products_market_price_range" CHECK ("products"."market_price" IS NULL OR ("products"."market_price" >= 0 AND "products"."market_price" <= 1000000000)),
	CONSTRAINT "products_low_stock_threshold_check" CHECK ("products"."low_stock_threshold" >= 0)
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ip" "inet",
	"user_agent" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "settings" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "transactions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"type" text NOT NULL,
	"occurred_on" date NOT NULL,
	"product_id" uuid NOT NULL,
	"quantity" integer NOT NULL,
	"unit_price" numeric(14, 2) NOT NULL,
	"total" numeric(20, 2) NOT NULL,
	"market_price" numeric(14, 2),
	"counterparty_id" uuid,
	"note" text DEFAULT '' NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"voided_at" timestamp with time zone,
	"voided_by" uuid,
	"void_reason" text,
	"replaces_id" uuid,
	"import_batch_id" uuid,
	"source_row" integer,
	CONSTRAINT "transactions_type_check" CHECK ("transactions"."type" IN ('buy', 'sell')),
	CONSTRAINT "transactions_quantity_range" CHECK ("transactions"."quantity" > 0 AND "transactions"."quantity" <= 1000000000),
	CONSTRAINT "transactions_unit_price_range" CHECK ("transactions"."unit_price" >= 0 AND "transactions"."unit_price" <= 1000000000),
	CONSTRAINT "transactions_total_range" CHECK ("transactions"."total" >= 0),
	CONSTRAINT "transactions_market_price_range" CHECK ("transactions"."market_price" IS NULL OR ("transactions"."market_price" >= 0 AND "transactions"."market_price" <= 1000000000)),
	CONSTRAINT "transactions_note_len" CHECK (char_length("transactions"."note") <= 1000)
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" "citext" NOT NULL,
	"display_name" text NOT NULL,
	"password_hash" text NOT NULL,
	"role" "user_role" DEFAULT 'viewer' NOT NULL,
	"disabled_at" timestamp with time zone,
	"failed_logins" integer DEFAULT 0 NOT NULL,
	"locked_until" timestamp with time zone,
	"last_login_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_email_unique" UNIQUE("email")
);
--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversion_lines" ADD CONSTRAINT "conversion_lines_conversion_id_conversions_id_fk" FOREIGN KEY ("conversion_id") REFERENCES "public"."conversions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversion_lines" ADD CONSTRAINT "conversion_lines_to_product_id_products_id_fk" FOREIGN KEY ("to_product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversions" ADD CONSTRAINT "conversions_from_product_id_products_id_fk" FOREIGN KEY ("from_product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversions" ADD CONSTRAINT "conversions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversions" ADD CONSTRAINT "conversions_voided_by_users_id_fk" FOREIGN KEY ("voided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversions" ADD CONSTRAINT "conversions_replaces_id_conversions_id_fk" FOREIGN KEY ("replaces_id") REFERENCES "public"."conversions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversions" ADD CONSTRAINT "conversions_import_batch_id_import_batches_id_fk" FOREIGN KEY ("import_batch_id") REFERENCES "public"."import_batches"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_batches" ADD CONSTRAINT "import_batches_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "settings" ADD CONSTRAINT "settings_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_counterparty_id_counterparties_id_fk" FOREIGN KEY ("counterparty_id") REFERENCES "public"."counterparties"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_voided_by_users_id_fk" FOREIGN KEY ("voided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_replaces_id_transactions_id_fk" FOREIGN KEY ("replaces_id") REFERENCES "public"."transactions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_import_batch_id_import_batches_id_fk" FOREIGN KEY ("import_batch_id") REFERENCES "public"."import_batches"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "audit_log_entity_idx" ON "audit_log" USING btree ("entity_type","entity_id");--> statement-breakpoint
CREATE INDEX "audit_log_at_idx" ON "audit_log" USING btree ("at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "audit_log_user_idx" ON "audit_log" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "conversion_lines_to_product_idx" ON "conversion_lines" USING btree ("to_product_id");--> statement-breakpoint
CREATE INDEX "conversions_from_product_idx" ON "conversions" USING btree ("from_product_id");--> statement-breakpoint
CREATE INDEX "conversions_occurred_on_idx" ON "conversions" USING btree ("occurred_on" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "conversions_import_batch_idx" ON "conversions" USING btree ("import_batch_id");--> statement-breakpoint
CREATE UNIQUE INDEX "counterparties_kind_name_idx" ON "counterparties" USING btree ("kind",lower("name"));--> statement-breakpoint
CREATE INDEX "import_batches_kind_sha_idx" ON "import_batches" USING btree ("kind","file_sha256");--> statement-breakpoint
CREATE INDEX "pokewallet_cache_expires_at_idx" ON "pokewallet_cache" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "price_snapshots_card_variant_fetched_idx" ON "price_snapshots" USING btree ("pokewallet_card_id","variant","fetched_at" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "products_name_key_idx" ON "products" USING btree ("name_key");--> statement-breakpoint
CREATE INDEX "products_display_name_trgm_idx" ON "products" USING gin ("display_name" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "products_category_idx" ON "products" USING btree ("category");--> statement-breakpoint
CREATE INDEX "products_pokewallet_card_id_idx" ON "products" USING btree ("pokewallet_card_id");--> statement-breakpoint
CREATE INDEX "sessions_user_id_idx" ON "sessions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "sessions_expires_at_idx" ON "sessions" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "transactions_product_active_idx" ON "transactions" USING btree ("product_id") WHERE "transactions"."voided_at" IS NULL;--> statement-breakpoint
CREATE INDEX "transactions_occurred_on_idx" ON "transactions" USING btree ("occurred_on" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "transactions_type_occurred_on_idx" ON "transactions" USING btree ("type","occurred_on");--> statement-breakpoint
CREATE INDEX "transactions_counterparty_idx" ON "transactions" USING btree ("counterparty_id");--> statement-breakpoint
CREATE INDEX "transactions_import_batch_idx" ON "transactions" USING btree ("import_batch_id");--> statement-breakpoint
CREATE INDEX "transactions_replaces_idx" ON "transactions" USING btree ("replaces_id");