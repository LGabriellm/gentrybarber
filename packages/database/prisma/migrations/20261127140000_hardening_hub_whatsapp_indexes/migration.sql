-- Migration: Hardening multi-tenant constraints, WhatsApp pause flag, reserved slugs for gentryhub.com.br + Hostinger, and performance indexes.

-- 1. Tenant WhatsApp automation pause toggle + uniqueness on Zernio IDs
ALTER TABLE "tenants"
  ADD COLUMN IF NOT EXISTS "whatsapp_automation_paused" BOOLEAN NOT NULL DEFAULT false;

CREATE UNIQUE INDEX IF NOT EXISTS "tenants_zernio_profile_id_key" ON "tenants"("zernio_profile_id");
CREATE UNIQUE INDEX IF NOT EXISTS "tenants_zernio_account_id_key" ON "tenants"("zernio_account_id");

-- 2. Expand reserved subdomains for gentryhub.com.br, Hostinger corporate email, and hub services
ALTER TABLE "tenants" DROP CONSTRAINT IF EXISTS "tenants_reserved_slug";
ALTER TABLE "tenants"
  ADD CONSTRAINT "tenants_reserved_slug" CHECK (
    "slug" NOT IN (
      'www', 'api', 'admin', 'app', 'dashboard', 'status', 'support', 'cdn', 'assets', 'mail', 'preview',
      'smtp', 'imap', 'pop', 'webmail', 'autodiscover', 'autoconfig', 'mx', 'ns1', 'ns2',
      'auth', 'login', 'billing', 'webhooks', 'docs', 'suporte', 'contato', 'ajuda', 'whatsapp',
      'staging', 'dev', 'gentry', 'gentryhub', 'gentrybarber', 'barber'
    )
  );

-- 3. Scope Payment & Notification idempotency keys to tenant_id
DROP INDEX IF EXISTS "payments_idempotency_key_key";
CREATE UNIQUE INDEX IF NOT EXISTS "payments_tenant_id_idempotency_key_key" ON "payments"("tenant_id", "idempotency_key");

DROP INDEX IF EXISTS "notifications_idempotency_key_key";
CREATE UNIQUE INDEX IF NOT EXISTS "notifications_tenant_id_idempotency_key_key" ON "notifications"("tenant_id", "idempotency_key");

-- 4. Protect financial and booking history from accidental tenant cascade deletes
ALTER TABLE "subscriptions" DROP CONSTRAINT IF EXISTS "subscriptions_tenant_id_fkey";
ALTER TABLE "subscriptions"
  ADD CONSTRAINT "subscriptions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "payments" DROP CONSTRAINT IF EXISTS "payments_tenant_id_fkey";
ALTER TABLE "payments"
  ADD CONSTRAINT "payments_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "appointments" DROP CONSTRAINT IF EXISTS "appointments_tenant_id_fkey";
ALTER TABLE "appointments"
  ADD CONSTRAINT "appointments_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- 5. Performance indexes for auth cleanup, professionals, finance, and WhatsApp outbox
CREATE INDEX IF NOT EXISTS "sessions_expires_at_idx" ON "sessions"("expires_at");
CREATE INDEX IF NOT EXISTS "verifications_expires_at_idx" ON "verifications"("expires_at");
CREATE INDEX IF NOT EXISTS "professionals_tenant_id_user_id_idx" ON "professionals"("tenant_id", "user_id");
CREATE INDEX IF NOT EXISTS "appointments_tenant_id_status_starts_at_idx" ON "appointments"("tenant_id", "status", "starts_at");
CREATE INDEX IF NOT EXISTS "notifications_tenant_id_appointment_id_appointment_version_idx" ON "notifications"("tenant_id", "appointment_id", "appointment_version");
CREATE INDEX IF NOT EXISTS "notifications_tenant_id_channel_created_at_id_idx" ON "notifications"("tenant_id", "channel", "created_at" DESC, "id" DESC);
CREATE INDEX IF NOT EXISTS "notifications_whatsapp_processing_idx" ON "notifications"("processing_at")
  WHERE "channel" = 'WHATSAPP' AND "status" = 'PROCESSING';

-- 6. Prevent overlapping business_hours and professional_schedules at DB level (btree_gist already enabled)
ALTER TABLE "business_hours" DROP CONSTRAINT IF EXISTS "business_hours_no_overlap";
ALTER TABLE "business_hours"
  ADD CONSTRAINT "business_hours_no_overlap" EXCLUDE USING gist (
    "tenant_id" WITH =,
    "location_id" WITH =,
    "weekday" WITH =,
    int4range("start_minute", "end_minute", '[)') WITH &&
  );

ALTER TABLE "professional_schedules" DROP CONSTRAINT IF EXISTS "professional_schedules_no_overlap";
ALTER TABLE "professional_schedules"
  ADD CONSTRAINT "professional_schedules_no_overlap" EXCLUDE USING gist (
    "tenant_id" WITH =,
    "professional_id" WITH =,
    "weekday" WITH =,
    int4range("start_minute", "end_minute", '[)') WITH &&
  );
