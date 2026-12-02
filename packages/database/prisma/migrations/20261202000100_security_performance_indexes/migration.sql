-- Additive, backwards-compatible indexes for security webhooks, rate-limit cleanup,
-- public booking phone throttle, and customer directory sorting.

CREATE INDEX IF NOT EXISTS "rate_limits_last_request_idx"
  ON "rate_limits" ("last_request");

CREATE INDEX IF NOT EXISTS "customers_tenant_id_name_id_idx"
  ON "customers" ("tenant_id", "name", "id");

CREATE INDEX IF NOT EXISTS "appointments_tenant_id_customer_id_created_at_idx"
  ON "appointments" ("tenant_id", "customer_id", "created_at");

CREATE INDEX IF NOT EXISTS "notifications_tenant_id_provider_message_id_idx"
  ON "notifications" ("tenant_id", "provider_message_id");

CREATE INDEX IF NOT EXISTS "notifications_provider_message_id_idx"
  ON "notifications" ("provider_message_id");
