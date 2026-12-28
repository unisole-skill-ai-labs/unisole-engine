CREATE TABLE IF NOT EXISTS "public"."college_pricing_overrides" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "college_id" varchar(50) NOT NULL REFERENCES "public"."colleges"("id") ON DELETE CASCADE,
  "item_id" varchar(100),
  "price_paise" bigint NOT NULL CHECK ("price_paise" > 0),
  "label" varchar(160),
  "is_active" boolean NOT NULL DEFAULT true,
  "valid_from" timestamp with time zone,
  "valid_until" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS "uq_college_pricing_scope"
  ON "public"."college_pricing_overrides" ("college_id", COALESCE("item_id", '__ALL__'));

CREATE INDEX IF NOT EXISTS "idx_college_pricing_active"
  ON "public"."college_pricing_overrides" ("college_id", "is_active");
