#!/usr/bin/env bash
set -Eeuo pipefail

PRODUCT="binuy561"
SERVICE="simply-sites"
PAYLOAD_INPUT="${1:-$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)}"
CONFIG_DIR="/etc/simply-sites"
STATE_DIR="/var/lib/simply-sites"
ENV_FILE="$CONFIG_DIR/simply-sites.env"
SERVICE_CONF="$CONFIG_DIR/service.conf"
UNIT_FILE="/etc/systemd/system/$SERVICE.service"
IMAGE_CURRENT="localhost/simply-sites:current"
IMAGE_PREVIOUS="localhost/simply-sites:previous"

die() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }
info() { printf '\n== %s ==\n' "$*"; }
require_command() { command -v "$1" >/dev/null 2>&1 || die "Required command is missing: $1"; }

if [ "$(id -u)" -ne 0 ]; then die "Run this installer as root (or through sudo)."; fi
for command in podman systemctl curl tar gzip sha256sum awk grep sort install; do require_command "$command"; done

PAYLOAD_DIR="$(cd "$PAYLOAD_INPUT" 2>/dev/null && pwd)" \
  || die "Package folder was not found: $PAYLOAD_INPUT"

for file in VERSION IMAGE_REF SHA256SUMS simply-sites-image-amd64.tar.gz assets.tar.gz rollback.sh; do
  [ -f "$PAYLOAD_DIR/$file" ] || die "Package file is missing: $file"
done

cd "$PAYLOAD_DIR"
info "Verifying package integrity"
sha256sum -c SHA256SUMS

VERSION="$(tr -d '\r\n' < VERSION)"
IMAGE_REF="$(tr -d '\r\n' < IMAGE_REF)"
[[ "$VERSION" =~ ^[A-Za-z0-9._-]+$ ]] || die "Invalid VERSION file"
[[ "$IMAGE_REF" =~ ^localhost/simply-sites:[A-Za-z0-9._-]+$ ]] || die "Invalid IMAGE_REF file"

read_value() {
  local file="$1" key="$2" fallback="${3:-}"
  if [ -r "$file" ]; then
    local value
    value="$(awk -v key="$key" 'index($0, key "=") == 1 { sub(/^[^=]*=/, ""); print; exit }' "$file")"
    if [ -n "$value" ]; then printf '%s' "$value"; return; fi
  fi
  printf '%s' "$fallback"
}

prompt_value() {
  local target="$1" label="$2" default="$3" required="${4:-true}" input
  if [ -n "$default" ]; then read -r -p "$label [$default]: " input || true
  else read -r -p "$label: " input || true
  fi
  input="${input:-$default}"
  if [ "$required" = true ] && [ -z "$input" ]; then die "$label is required"; fi
  [[ "$input" != *$'\n'* && "$input" != *$'\r'* ]] || die "$label contains a line break"
  printf -v "$target" '%s' "$input"
}

prompt_secret() {
  local target="$1" label="$2" default="$3" input
  if [ -n "$default" ]; then read -r -s -p "$label [Enter keeps current]: " input || true
  else read -r -s -p "$label: " input || true
  fi
  printf '\n'
  input="${input:-$default}"
  [ -n "$input" ] || die "$label is required"
  [[ "$input" != *$'\n'* && "$input" != *$'\r'* ]] || die "$label contains a line break"
  printf -v "$target" '%s' "$input"
}

prompt_bool() {
  local target="$1" label="$2" default="$3" hint input
  if [ "$default" = true ]; then hint="Y/n"; else hint="y/N"; fi
  read -r -p "$label [$hint]: " input || true
  case "${input,,}" in
    y|yes) printf -v "$target" true ;;
    n|no) printf -v "$target" false ;;
    "") printf -v "$target" '%s' "$default" ;;
    *) die "Answer y or n for: $label" ;;
  esac
}

old_port="$(read_value "$SERVICE_CONF" LISTEN_PORT 8080)"
old_service_url="$(read_value "$SERVICE_CONF" SERVICE_URL "http://$(hostname -f 2>/dev/null || hostname):$old_port")"
old_entity_url="$(read_value "$ENV_FILE" ORIGAMI_ENTITY_API_URL 'https://binuyp.origami.ms/entities/api/instance_data/format/json')"
old_file_url="$(read_value "$ENV_FILE" ORIGAMI_FILE_API_URL 'https://binuyp.origami.ms/entities/api/file')"
old_sites_entity="$(read_value "$ENV_FILE" ORIGAMI_SITES_ENTITY e_81)"
old_username="$(read_value "$ENV_FILE" ORIGAMI_USERNAME '')"
old_secret="$(read_value "$ENV_FILE" ORIGAMI_API_SECRET '')"
old_insecure="$(read_value "$ENV_FILE" ALLOW_INSECURE_ORIGAMI_HTTP false)"
old_anonymous="$(read_value "$ENV_FILE" ALLOW_ANONYMOUS_ACCESS true)"
old_token="$(read_value "$ENV_FILE" SITE_ACCESS_TOKEN '')"

info "Configuration (press Enter to keep the shown value during an update)"
prompt_value LISTEN_PORT "Listening TCP port" "$old_port"
[[ "$LISTEN_PORT" =~ ^[0-9]+$ ]] && [ "$LISTEN_PORT" -ge 1 ] && [ "$LISTEN_PORT" -le 65535 ] || die "Port must be between 1 and 65535"
prompt_value SERVICE_URL "Browser service URL" "$old_service_url"
[[ "$SERVICE_URL" =~ ^https?://[^[:space:]]+$ ]] || die "Service URL must start with http:// or https://"
prompt_value ENTITY_URL "Origami entity API URL" "$old_entity_url"
prompt_value FILE_URL "Origami file API URL" "$old_file_url"
[[ "$ENTITY_URL" =~ ^https?://[^[:space:]]+$ ]] || die "Entity API URL must start with http:// or https://"
[[ "$FILE_URL" =~ ^https?://[^[:space:]]+$ ]] || die "File API URL must start with http:// or https://"
prompt_value SITES_ENTITY "Origami sites entity" "$old_sites_entity"
prompt_value ORIGAMI_USERNAME "Origami username" "$old_username"
prompt_secret ORIGAMI_API_SECRET "Origami API secret" "$old_secret"
prompt_bool ALLOW_INSECURE "Allow internal HTTP Origami endpoints" "$old_insecure"
if [[ "$ENTITY_URL" == http://* || "$FILE_URL" == http://* ]]; then
  [ "$ALLOW_INSECURE" = true ] || die "HTTP endpoints require explicit approval"
fi
prompt_bool ALLOW_ANONYMOUS "Allow direct URL access on this secured network" "$old_anonymous"
SITE_ACCESS_TOKEN="$old_token"
if [ "$ALLOW_ANONYMOUS" != true ]; then
  prompt_secret SITE_ACCESS_TOKEN "Private-link access token" "$old_token"
else
  SITE_ACCESS_TOKEN=""
fi

info "Installing image and local assets"
install -d -m 0700 "$CONFIG_DIR"
install -d -m 0755 "$STATE_DIR"
install -d -m 0755 "$STATE_DIR/data"
chown 1000:1000 "$STATE_DIR/data"

previous_id="$(podman image inspect "$IMAGE_CURRENT" --format '{{.Id}}' 2>/dev/null || true)"
if [ -n "$previous_id" ]; then podman tag "$IMAGE_CURRENT" "$IMAGE_PREVIOUS"; fi
podman load -i "$PAYLOAD_DIR/simply-sites-image-amd64.tar.gz"
podman image exists "$IMAGE_REF" || die "Loaded image was not found: $IMAGE_REF"
podman tag "$IMAGE_REF" "$IMAGE_CURRENT"

assets_new="$STATE_DIR/assets.new"
assets_old="$STATE_DIR/assets.previous"
rm -rf "$assets_new"
install -d -m 0755 "$assets_new"
tar -xzf "$PAYLOAD_DIR/assets.tar.gz" -C "$assets_new"
[ -f "$assets_new/manifest.json" ] || die "Asset snapshot has no manifest.json"
rm -rf "$assets_old"
if [ -d "$STATE_DIR/assets" ]; then mv "$STATE_DIR/assets" "$assets_old"; fi
mv "$assets_new" "$STATE_DIR/assets"
chmod -R a=rX "$STATE_DIR/assets"

umask 077
env_tmp="$ENV_FILE.tmp"
cat > "$env_tmp" <<EOF
NODE_ENV=production
PORT=8080
ORIGAMI_USERNAME=$ORIGAMI_USERNAME
ORIGAMI_API_SECRET=$ORIGAMI_API_SECRET
ORIGAMI_ENTITY_API_URL=$ENTITY_URL
ORIGAMI_FILE_API_URL=$FILE_URL
ORIGAMI_SITES_ENTITY=$SITES_ENTITY
ALLOW_INSECURE_ORIGAMI_HTTP=$ALLOW_INSECURE
ALLOW_ANONYMOUS_ACCESS=$ALLOW_ANONYMOUS
SITE_ACCESS_TOKEN=$SITE_ACCESS_TOKEN
APP_ALLOWED_ORIGIN=$SERVICE_URL
ORIGAMI_TIMEOUT_MS=20000
SITES_CACHE_TTL_MS=60000
ASSETS_CACHE_TTL_MS=300000
MAX_REQUEST_BODY_BYTES=65536
MAX_FILE_BYTES=20971520
LOCAL_ASSETS_DIR=/app/local-assets
LAYOUT_DATA_DIR=/app/data
EOF
chmod 0600 "$env_tmp"
mv "$env_tmp" "$ENV_FILE"
cat > "$SERVICE_CONF.tmp" <<EOF
LISTEN_PORT=$LISTEN_PORT
SERVICE_URL=$SERVICE_URL
EOF
chmod 0600 "$SERVICE_CONF.tmp"
mv "$SERVICE_CONF.tmp" "$SERVICE_CONF"

cat > "$UNIT_FILE.tmp" <<'EOF'
[Unit]
Description=Simply Sites dashboard
Wants=network-online.target
After=network-online.target

[Service]
Type=simple
EnvironmentFile=/etc/simply-sites/service.conf
ExecStartPre=-/usr/bin/podman rm -f simply-sites
ExecStart=/usr/bin/podman run --name simply-sites --pull=never --label com.simplyapp.product=binuy561 --read-only --tmpfs /tmp:rw,noexec,nosuid,size=16m --security-opt no-new-privileges --env-file /etc/simply-sites/simply-sites.env -p 0.0.0.0:${LISTEN_PORT}:8080 -v /var/lib/simply-sites/data:/app/data:Z -v /var/lib/simply-sites/assets:/app/local-assets:ro,Z localhost/simply-sites:current
ExecStop=/usr/bin/podman stop -t 20 simply-sites
ExecStopPost=-/usr/bin/podman rm -f simply-sites
Restart=always
RestartSec=5
TimeoutStartSec=120
TimeoutStopSec=30

[Install]
WantedBy=multi-user.target
EOF
chmod 0644 "$UNIT_FILE.tmp"
mv "$UNIT_FILE.tmp" "$UNIT_FILE"
install -m 0755 "$PAYLOAD_DIR/rollback.sh" /usr/local/sbin/simply-sites-rollback

info "Starting service"
systemctl daemon-reload
systemctl enable --now "$SERVICE"

base="http://127.0.0.1:$LISTEN_PORT"
for _ in $(seq 1 30); do
  if curl --fail --silent --show-error --max-time 3 "$base/health" >/dev/null 2>&1; then break; fi
  sleep 1
done
curl --fail --silent --show-error --max-time 5 "$base/health" >/dev/null || die "Health check failed"

auth_args=()
if [ "$ALLOW_ANONYMOUS" != true ]; then
  token_hash="$(printf '%s' "$SITE_ACCESS_TOKEN" | sha256sum | awk '{print $1}')"
  auth_args=(-H "Cookie: binuy_access=$token_hash")
fi
curl --fail --silent --show-error --max-time 10 "${auth_args[@]}" "$base/ready" >/dev/null || die "Readiness check failed"
sites_json="$(curl --fail --silent --show-error --max-time 30 "${auth_args[@]}" "$base/api/sites")" || die "Origami sites check failed"
printf '%s' "$sites_json" | grep -Eq '"sites"[[:space:]]*:[[:space:]]*\[' || die "Origami sites response is invalid"

info "Cleaning only old Simply Sites versions"
current_id="$(podman image inspect "$IMAGE_CURRENT" --format '{{.Id}}')"
previous_id="$(podman image inspect "$IMAGE_PREVIOUS" --format '{{.Id}}' 2>/dev/null || true)"
while read -r image_id; do
  [ -n "$image_id" ] || continue
  if [ "$image_id" != "$current_id" ] && [ "$image_id" != "$previous_id" ]; then
    podman rmi "$image_id" >/dev/null 2>&1 || true
  fi
done < <(podman images --filter "label=com.simplyapp.product=$PRODUCT" --format '{{.ID}}' | sort -u)

printf '\nINSTALLATION OK\nVersion: %s\nURL: %s\nService: active\nHealth: 200\nReady: 200\nOrigami sites: valid\n' "$VERSION" "$SERVICE_URL"

