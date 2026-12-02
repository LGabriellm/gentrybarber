#!/usr/bin/env bash
# Deploy a CI-approved backend image bundle (api + worker) to the production VPS.
# Production Next.js frontends (web-public, dashboard, admin) are deployed on Vercel.
# Usage: bash /opt/barber-platform/releases/<release-id>/infra/vps/deploy.sh <sha> <release-id>
set -euo pipefail

APP_DIR="/opt/barber-platform"
RELEASE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
COMPOSE_FILE="$RELEASE_DIR/compose.production.yaml"
LOG_FILE="/var/log/barber-deploy.log"
APPROVED_SHA="${1:?Pass the CI-approved commit SHA}"
RELEASE_ID="${2:?Pass the CI-approved release ID}"
KEEP_RELEASES=3

if [[ ! "$APPROVED_SHA" =~ ^[a-f0-9]{40}$ ]] || [[ ! "$RELEASE_ID" =~ ^${APPROVED_SHA}-[0-9]+-[0-9]+$ ]]; then
  echo "Invalid approved SHA or release ID" >&2
  exit 1
fi
if [[ "$RELEASE_DIR" != "$APP_DIR/releases/$RELEASE_ID" ]]; then
  echo "Release must run from its versioned directory" >&2
  exit 1
fi
if [[ "$(cat "$RELEASE_DIR/REVISION")" != "$APPROVED_SHA" ]] || [[ "$(cat "$RELEASE_DIR/RELEASE_ID")" != "$RELEASE_ID" ]]; then
  echo "Release metadata does not match the approved CI run" >&2
  exit 1
fi
(cd "$RELEASE_DIR" && sha256sum --check --status SHA256SUMS)

if [[ ! -f "$APP_DIR/.env.production" ]]; then
  echo "Missing $APP_DIR/.env.production; provision the VPS before deployment" >&2
  exit 1
fi
if ! command -v docker >/dev/null || ! docker compose version >/dev/null 2>&1 || ! command -v caddy >/dev/null; then
  echo "Docker Compose and Caddy must be installed before deployment" >&2
  exit 1
fi
if { [[ -e "$APP_DIR/current" ]] && [[ ! -L "$APP_DIR/current" ]]; } ||
   { [[ -e "$APP_DIR/.current-next" ]] && [[ ! -L "$APP_DIR/.current-next" ]]; }; then
  echo "The active-release paths must be symlinks or absent" >&2
  exit 1
fi

export RELEASE_ID
compose() {
  docker compose --project-directory "$APP_DIR" --env-file "$APP_DIR/.env.production" -f "$COMPOSE_FILE" "$@"
}

cd "$RELEASE_DIR"

echo "$(date -Iseconds) ── Backend Deploy $RELEASE_ID ($APPROVED_SHA) started ──" | tee -a "$LOG_FILE"

# ── 1. Load the exact backend images packaged by the approved CI run ─────
echo "[1/7] Loading verified backend production images (api + worker)..."
gzip -dc "$RELEASE_DIR/images.tar.gz" | docker load 2>&1 | tee -a "$LOG_FILE"
for app in api worker; do
  expected_id="$(sed -n "s/^${app}=//p" "$RELEASE_DIR/IMAGE_IDS")"
  if [[ ! "$expected_id" =~ ^sha256:[a-f0-9]{64}$ ]]; then
    echo "Missing or invalid image ID for $app" | tee -a "$LOG_FILE"
    exit 1
  fi
  actual_id="$(docker image inspect "barber-platform-$app:$RELEASE_ID" --format '{{.Id}}')"
  if [[ "$actual_id" != "$expected_id" ]]; then
    echo "Loaded image for $app differs from the approved artifact" | tee -a "$LOG_FILE"
    exit 1
  fi
done

ENV_FILE="$APP_DIR/.env.production"
sed -i 's/\r$//' "$ENV_FILE"

read_env() {
  sed -n "s/^$1=//p" "$ENV_FILE" | tail -n 1 | tr -d '\r'
}

ensure_env_default() {
  local key="$1" default="$2"
  if ! grep -q "^${key}=" "$ENV_FILE"; then
    printf '%s=%s\n' "$key" "$default" >> "$ENV_FILE"
  elif [[ -z "$(read_env "$key")" ]]; then
    sed -i "s|^${key}=.*$|${key}=${default}|" "$ENV_FILE"
  fi
}

ensure_env_default API_HOST_PORT 4000

API_PORT_VALUE="$(read_env API_HOST_PORT)"
if [[ ! "$API_PORT_VALUE" =~ ^[0-9]{1,5}$ ]] || (( API_PORT_VALUE < 1 || API_PORT_VALUE > 65535 )); then
  echo "Invalid API_HOST_PORT in .env.production" | tee -a "$LOG_FILE"
  exit 1
fi

PLATFORM_DOMAIN_VALUE="$(read_env PLATFORM_DOMAIN)"
if [[ ! "$PLATFORM_DOMAIN_VALUE" =~ ^[a-z0-9][a-z0-9.-]*[a-z0-9]$ ]]; then
  echo "Invalid PLATFORM_DOMAIN in .env.production" | tee -a "$LOG_FILE"
  exit 1
fi
EXPECTED_AUTH_URL="https://api.$PLATFORM_DOMAIN_VALUE"
EXPECTED_ORIGINS="https://dashboard.$PLATFORM_DOMAIN_VALUE,https://admin.$PLATFORM_DOMAIN_VALUE"
if [[ "$(read_env BETTER_AUTH_URL)" != "$EXPECTED_AUTH_URL" ]]; then
  echo "BETTER_AUTH_URL must be $EXPECTED_AUTH_URL" | tee -a "$LOG_FILE"
  exit 1
fi
if [[ "$(read_env TRUSTED_ORIGINS)" != "$EXPECTED_ORIGINS" ]]; then
  echo "TRUSTED_ORIGINS must be $EXPECTED_ORIGINS" | tee -a "$LOG_FILE"
  exit 1
fi
PROXY_SECRET_VALUE="$(read_env INTERNAL_PROXY_SECRET)"
if [[ "${#PROXY_SECRET_VALUE}" -lt 32 ]]; then
  echo "INTERNAL_PROXY_SECRET must be at least 32 characters so Vercel frontends can sign visitor IPs" | tee -a "$LOG_FILE"
  exit 1
fi

# ── 2. Validate configuration without rebuilding images ─────────
echo "[2/7] Validating production configuration..."
compose config --quiet 2>&1 | tee -a "$LOG_FILE"

# ── 3. Run migrations ────────────────────────────────────────────
echo "[3/7] Running database migrations..."
compose run --rm migrate 2>&1 | tee -a "$LOG_FILE"

# Host Caddy reaches loopback-published API container through the Docker gateway.
POSTGRES_CONTAINER_ID="$(compose ps -q postgres)"
DOCKER_GATEWAY="$(docker inspect --format '{{range .NetworkSettings.Networks}}{{println .Gateway}}{{end}}' "$POSTGRES_CONTAINER_ID" | sed -n '/./{p;q;}')"
TRUST_PROXY_CIDRS_VALUE="$(read_env TRUST_PROXY_CIDRS)"
if [[ -n "$DOCKER_GATEWAY" && "$TRUST_PROXY_CIDRS_VALUE" != "$DOCKER_GATEWAY/32" ]]; then
  TRUST_PROXY_CIDRS_VALUE="$DOCKER_GATEWAY/32"
  if grep -q '^TRUST_PROXY_CIDRS=' "$ENV_FILE"; then
    sed -i "s|^TRUST_PROXY_CIDRS=.*$|TRUST_PROXY_CIDRS=$TRUST_PROXY_CIDRS_VALUE|" "$ENV_FILE"
  else
    printf 'TRUST_PROXY_CIDRS=%s\n' "$TRUST_PROXY_CIDRS_VALUE" >> "$ENV_FILE"
  fi
fi
if [[ ! "$TRUST_PROXY_CIDRS_VALUE" =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}/32$ ]]; then
  echo "TRUST_PROXY_CIDRS must identify only the exact ingress gateway" | tee -a "$LOG_FILE"
  exit 1
fi

# Record previous healthy release before mutating containers so we can auto-rollback on failure.
PREVIOUS_RELEASE_ID=""
if [[ -f "$APP_DIR/current/RELEASE_ID" ]]; then
  PREVIOUS_RELEASE_ID="$(cat "$APP_DIR/current/RELEASE_ID" || true)"
fi
chmod 0600 "$ENV_FILE" || true

# ── 4. Restart backend services (removes any old frontend containers on VPS) ──
echo "[4/7] Restarting backend services (postgres, redis, api, worker)..."
compose up -d --remove-orphans 2>&1 | tee -a "$LOG_FILE"

# ── 5. Configure API ingress ─────────────────────────────────────
echo "[5/7] Configuring Caddy API ingress..."
RENDERED_CADDY="$(mktemp /tmp/gentry-caddyfile.XXXXXX)"
trap 'rm -f "$RENDERED_CADDY"' EXIT
sed \
  -e "s/{{PLATFORM_DOMAIN}}/$PLATFORM_DOMAIN_VALUE/g" \
  -e "s/{{API_HOST_PORT}}/$API_PORT_VALUE/g" \
  infra/vps/Caddyfile > "$RENDERED_CADDY"
if [[ -x /usr/local/sbin/apply-caddyfile ]]; then
  sudo /usr/local/sbin/apply-caddyfile "$RENDERED_CADDY" 2>&1 | tee -a "$LOG_FILE"
else
  sudo caddy validate --config "$RENDERED_CADDY" --adapter caddyfile 2>&1 | tee -a "$LOG_FILE"
  sudo install -m 0644 "$RENDERED_CADDY" /etc/caddy/Caddyfile
  sudo systemctl reload-or-restart caddy || sudo systemctl restart caddy
fi

# ── 6. Wait for local API readiness (retry loop up to 60s) ───────
echo "[6/7] Waiting for API readiness..."
wait_url() {
  local name="$1" url="$2" attempts=20
  for ((i = 1; i <= attempts; i++)); do
    if curl --fail --silent --max-time 5 "$url" > /dev/null 2>&1; then
      return 0
    fi
    sleep 3
  done
  echo "  ✗ $name did not become ready within 60s ($url)" | tee -a "$LOG_FILE"
  return 1
}

FAILED=0
wait_url "API readiness" "http://127.0.0.1:$API_PORT_VALUE/ready" || FAILED=1

# ── 7. External API health check ─────────────────────────────────
echo "[7/7] Running external API HTTPS health check..."
if curl --fail --silent --max-time 20 "https://api.$PLATFORM_DOMAIN_VALUE/health" > /dev/null 2>&1; then
  echo "  ✓ HTTPS api.$PLATFORM_DOMAIN_VALUE is reachable"
else
  echo "  ✗ HTTPS api.$PLATFORM_DOMAIN_VALUE FAILED; verify DNS A/AAAA record and TLS certificate" | tee -a "$LOG_FILE"
  FAILED=1
fi

if [ "$FAILED" -eq 1 ]; then
  echo ""
  echo "⚠ Backend health checks failed. Check logs:"
  echo "  docker compose --env-file $ENV_FILE -f $COMPOSE_FILE logs --tail 50"
  if [[ -n "$PREVIOUS_RELEASE_ID" && "$PREVIOUS_RELEASE_ID" != "$RELEASE_ID" && -f "$APP_DIR/releases/$PREVIOUS_RELEASE_ID/compose.production.yaml" ]]; then
    echo "↩ Attempting automatic rollback to previous healthy release $PREVIOUS_RELEASE_ID..." | tee -a "$LOG_FILE"
    RELEASE_ID="$PREVIOUS_RELEASE_ID" docker compose --env-file "$ENV_FILE" -f "$APP_DIR/releases/$PREVIOUS_RELEASE_ID/compose.production.yaml" up -d --remove-orphans 2>&1 | tee -a "$LOG_FILE" || true
  fi
  echo "$(date -Iseconds) ── Deploy FAILED ──" | tee -a "$LOG_FILE"
  exit 1
fi

# The cron backup reads the exact Compose file of the last healthy release.
ln -sfn "releases/$RELEASE_ID" "$APP_DIR/.current-next"
mv -Tf "$APP_DIR/.current-next" "$APP_DIR/current"

if grep -q '^RELEASE_ID=' "$ENV_FILE"; then
  sed -i "s|^RELEASE_ID=.*$|RELEASE_ID=$RELEASE_ID|" "$ENV_FILE"
else
  printf 'RELEASE_ID=%s\n' "$RELEASE_ID" >> "$ENV_FILE"
fi

# Reclaim disk space safely after healthy cutover:
rm -f "$RELEASE_DIR/images.tar.gz"
mapfile -t ALL_RELEASES < <(ls -1dt "$APP_DIR/releases"/* 2>/dev/null || true)
if (( ${#ALL_RELEASES[@]} > KEEP_RELEASES )); then
  for old_dir in "${ALL_RELEASES[@]:KEEP_RELEASES}"; do
    old_id="$(basename "$old_dir")"
    if [[ "$old_id" != "$RELEASE_ID" ]]; then
      for app in api worker web-public dashboard admin; do
        docker image rm "barber-platform-$app:$old_id" >/dev/null 2>&1 || true
      done
      rm -rf "$old_dir"
    fi
  done
fi
docker image prune -f >/dev/null 2>&1 || true

echo ""
echo "$(date -Iseconds) ── Backend Deploy $RELEASE_ID completed successfully ──" | tee -a "$LOG_FILE"
echo "Backend core healthy (frontends served via Vercel). 🚀"
