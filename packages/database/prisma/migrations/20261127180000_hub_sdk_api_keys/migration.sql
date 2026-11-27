-- GentryHub SDK API Keys & Global Audit Log Index
CREATE TABLE "hub_api_keys" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "service_key" TEXT NOT NULL,
    "tenant_id" TEXT,
    "key_prefix" TEXT NOT NULL,
    "key_hash" TEXT NOT NULL,
    "scopes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "active" BOOLEAN NOT NULL DEFAULT true,
    "last_used_at" TIMESTAMPTZ(3),
    "expires_at" TIMESTAMPTZ(3),
    "revoked_at" TIMESTAMPTZ(3),
    "created_by_user_id" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "hub_api_keys_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "hub_api_keys_key_hash_key" ON "hub_api_keys"("key_hash");
CREATE INDEX "hub_api_keys_tenant_id_active_idx" ON "hub_api_keys"("tenant_id", "active");
CREATE INDEX "hub_api_keys_service_key_active_idx" ON "hub_api_keys"("service_key", "active");
CREATE INDEX "hub_api_keys_created_by_user_id_idx" ON "hub_api_keys"("created_by_user_id");
CREATE INDEX "audit_logs_created_at_idx" ON "audit_logs"("created_at" DESC);

ALTER TABLE "hub_api_keys"
    ADD CONSTRAINT "hub_api_keys_tenant_id_fkey"
    FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "hub_api_keys"
    ADD CONSTRAINT "hub_api_keys_created_by_user_id_fkey"
    FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
