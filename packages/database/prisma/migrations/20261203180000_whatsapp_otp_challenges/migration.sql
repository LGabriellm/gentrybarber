-- Additive, backwards-compatible table for tenant-scoped WhatsApp OTP phone verification during public booking.

CREATE TABLE "whatsapp_otp_challenges" (
  "id" TEXT NOT NULL,
  "tenant_id" TEXT NOT NULL,
  "phone" TEXT NOT NULL,
  "code_hash" TEXT NOT NULL,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "max_attempts" INTEGER NOT NULL DEFAULT 5,
  "expires_at" TIMESTAMPTZ(3) NOT NULL,
  "verified_at" TIMESTAMPTZ(3),
  "verification_token_hash" TEXT,
  "token_expires_at" TIMESTAMPTZ(3),
  "consumed_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "whatsapp_otp_challenges_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "whatsapp_otp_challenges_attempts_non_negative" CHECK ("attempts" >= 0),
  CONSTRAINT "whatsapp_otp_challenges_max_attempts_positive" CHECK ("max_attempts" > 0),
  CONSTRAINT "whatsapp_otp_challenges_expires_after_created" CHECK ("expires_at" > "created_at")
);

CREATE UNIQUE INDEX "whatsapp_otp_challenges_verification_token_hash_key"
  ON "whatsapp_otp_challenges" ("verification_token_hash");

CREATE UNIQUE INDEX "whatsapp_otp_challenges_tenant_id_id_key"
  ON "whatsapp_otp_challenges" ("tenant_id", "id");

CREATE INDEX "whatsapp_otp_challenges_tenant_id_phone_created_at_idx"
  ON "whatsapp_otp_challenges" ("tenant_id", "phone", "created_at" DESC);

CREATE INDEX "whatsapp_otp_challenges_phone_created_at_idx"
  ON "whatsapp_otp_challenges" ("phone", "created_at" DESC);

CREATE INDEX "whatsapp_otp_challenges_expires_at_idx"
  ON "whatsapp_otp_challenges" ("expires_at");

ALTER TABLE "whatsapp_otp_challenges"
  ADD CONSTRAINT "whatsapp_otp_challenges_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
