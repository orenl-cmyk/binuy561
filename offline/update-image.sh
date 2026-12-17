#!/usr/bin/env bash
set -u

PRODUCT="binuy561"
SERVICE="simply-sites"
PAYLOAD_INPUT="${1:-$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)}"
CONFIG_DIR="${SIMPLY_SITES_CONFIG_DIR:-/etc/simply-sites}"
ENV_FILE="$CONFIG_DIR/simply-sites.env"
SERVICE_CONF="$CONFIG_DIR/service.conf"
IMAGE_CURRENT="localhost/simply-sites:current"
IMAGE_PREVIOUS="localhost/simply-sites:previous"
HEALTH_ATTEMPTS="${SIMPLY_SITES_HEALTH_ATTEMPTS:-20}"
rollback_armed=false

info() { printf '\n== %s ==\n' "$*"; }
require_command() {
  command -v "$1" >/dev/null 2>&1 || fail "Required command is missing: $1"
}
wait_for_health() {
  local base="$1" attempts="$2" label="$3" attempt
  for attempt in $(seq 1 "$attempts"); do
    if curl --fail --silent --show-error --max-time 2 "$base/health" >/dev/null 2>&1; then
      printf '%s: HTTP 200 (attempt %s/%s)\n' "$label" "$attempt" "$attempts"
      return 0
    fi
    if [ "$attempt" -eq 1 ] || [ $((attempt % 5)) -eq 0 ]; then
      printf '%s: waiting (attempt %s/%s)\n' "$label" "$attempt" "$attempts"
    fi
    sleep 1
  done
  printf '%s: FAILED after %s attempts\n' "$label" "$attempts" >&2
  return 1
}
rollback() {
  [ "$rollback_armed" = true ] || return 0
  rollback_armed=false
  printf '\nRestoring the previous Simply Sites image...\n' >&2
  if ! podman image exists "$IMAGE_PREVIOUS" >/dev/null 2>&1; then
    printf 'ROLLBACK FAILED: previous image is not available.\n' >&2
    return 0
  fi
  if ! podman tag "$IMAGE_PREVIOUS" "$IMAGE_CURRENT" >/dev/null 2>&1; then
    printf 'ROLLBACK FAILED: could not restore the previous image tag.\n' >&2
    return 0
  fi
  if ! systemctl restart "$SERVICE" >/dev/null 2>&1; then
    printf 'ROLLBACK FAILED: previous image was restored, but the service did not restart.\n' >&2
    return 0
  fi
  if [ -n "${listen_port:-}" ] && wait_for_health "http://127.0.0.1:$listen_port" "$HEALTH_ATTEMPTS" "Rollback health"; then
    printf 'ROLLBACK OK: previous image restored and health returned HTTP 200.\n' >&2
  else
    printf 'ROLLBACK WARNING: previous image was restored, but health was not confirmed.\n' >&2
  fi
}
fail() {
  printf 'ERROR: %s\n' "$*" >&2
  if [ "$rollback_armed" = true ]; then
    rollback
  else
    printf 'ROLLBACK NOT REQUIRED: the new image was not activated.\n' >&2
  fi
  exit 1
}
handle_signal() {
  local signal="$1"
  printf 'ERROR: Update interrupted by signal %s.\n' "$signal" >&2
  if [ "$rollback_armed" = true ]; then
    rollback
  else
    printf 'ROLLBACK NOT REQUIRED: the new image was not activated.\n' >&2
  fi
  exit 130
}

trap 'handle_signal HUP' HUP
trap 'handle_signal INT' INT
trap 'handle_signal TERM' TERM

[ "$(id -u)" -eq 0 ] || fail "Run this updater as root or through sudo."
[[ "$HEALTH_ATTEMPTS" =~ ^[1-9][0-9]*$ ]] || fail "SIMPLY_SITES_HEALTH_ATTEMPTS must be a positive integer."
for command in podman systemctl curl sha256sum awk grep sort seq sleep tr; do require_command "$command"; done

# Resolve once before changing directories. The Windows launcher intentionally
# uploads to a path relative to the SSH user's home directory.
PAYLOAD_DIR="$(cd "$PAYLOAD_INPUT" 2>/dev/null && pwd)" \
  || fail "Package folder was not found: $PAYLOAD_INPUT"

for file in VERSION IMAGE_REF SHA256SUMS simply-sites-image-amd64.tar.gz; do
  [ -f "$PAYLOAD_DIR/$file" ] || fail "Package file is missing: $file"
done
[ -f "$ENV_FILE" ] || fail "Existing configuration is missing: $ENV_FILE"
[ -f "$SERVICE_CONF" ] || fail "Existing service configuration is missing: $SERVICE_CONF"
systemctl cat "$SERVICE" >/dev/null 2>&1 || fail "Existing systemd service was not found: $SERVICE"
podman image exists "$IMAGE_CURRENT" >/dev/null 2>&1 || fail "Existing current image was not found. Use the full installer for a first installation."

cd "$PAYLOAD_DIR" || fail "Could not enter the package folder."
info "Verifying package integrity"
sha256sum -c SHA256SUMS || fail "Package integrity verification failed."

VERSION="$(tr -d '\r\n' < VERSION)"
IMAGE_REF="$(tr -d '\r\n' < IMAGE_REF)"
[[ "$VERSION" =~ ^[A-Za-z0-9._-]+$ ]] || fail "Invalid VERSION file."
[[ "$IMAGE_REF" =~ ^localhost/simply-sites:[A-Za-z0-9._-]+$ ]] || fail "Invalid IMAGE_REF file."

config_hash_before="$(sha256sum "$ENV_FILE" "$SERVICE_CONF")"
listen_port="$(awk -F= '$1 == "LISTEN_PORT" {print $2; exit}' "$SERVICE_CONF")"
[[ "$listen_port" =~ ^[0-9]+$ ]] || fail "LISTEN_PORT is missing or invalid in $SERVICE_CONF"

info "Loading Simply Sites image $VERSION"
podman tag "$IMAGE_CURRENT" "$IMAGE_PREVIOUS" || fail "Could not preserve the current image for rollback."
podman load -i "$PAYLOAD_DIR/simply-sites-image-amd64.tar.gz" || fail "Could not load the new image."
podman image exists "$IMAGE_REF" >/dev/null 2>&1 || fail "Loaded image was not found: $IMAGE_REF"

image_product="$(podman image inspect "$IMAGE_REF" --format '{{index .Labels "com.simplyapp.product"}}' 2>/dev/null)"
image_version="$(podman image inspect "$IMAGE_REF" --format '{{index .Labels "org.opencontainers.image.version"}}' 2>/dev/null)"
image_arch="$(podman image inspect "$IMAGE_REF" --format '{{.Architecture}}' 2>/dev/null)"
[ "$image_product" = "$PRODUCT" ] || fail "The image is not labeled as Simply Sites."
[ "$image_version" = "$VERSION" ] || fail "The image version label does not match VERSION."
[ "$image_arch" = "amd64" ] || fail "The image architecture is $image_arch; amd64 is required."

podman tag "$IMAGE_REF" "$IMAGE_CURRENT" || fail "Could not activate the new image tag."
rollback_armed=true
systemctl restart "$SERVICE" || fail "Could not restart $SERVICE."

base="http://127.0.0.1:$listen_port"
info "Checking the existing service endpoint"
wait_for_health "$base" "$HEALTH_ATTEMPTS" "New image health" || fail "Health check failed after the image update."

auth_args=()
allow_anonymous="$(awk -F= '$1 == "ALLOW_ANONYMOUS_ACCESS" {sub(/^[^=]*=/, ""); print; exit}' "$ENV_FILE")"
if [ "$allow_anonymous" != true ]; then
  site_token="$(awk -F= '$1 == "SITE_ACCESS_TOKEN" {sub(/^[^=]*=/, ""); print; exit}' "$ENV_FILE")"
  [ -n "$site_token" ] || fail "Anonymous access is disabled but SITE_ACCESS_TOKEN is empty."
  token_hash="$(printf '%s' "$site_token" | sha256sum | awk '{print $1}')"
  auth_args=(-H "Cookie: binuy_access=$token_hash")
fi
curl --fail --silent --show-error --max-time 10 "${auth_args[@]}" "$base/ready" >/dev/null || fail "Readiness check failed after the image update."

sites_check="$PAYLOAD_DIR/sites-check.json"
if curl --fail --silent --show-error --max-time 60 "${auth_args[@]}" "$base/api/sites" > "$sites_check" \
  && grep -Eq '"sites"[[:space:]]*:[[:space:]]*\[' "$sites_check"; then
  sites_status="valid"
else
  sites_status="warning - service is healthy, but the Origami sites check did not complete"
fi
rm -f -- "$sites_check"

config_hash_after="$(sha256sum "$ENV_FILE" "$SERVICE_CONF")"
[ "$config_hash_before" = "$config_hash_after" ] || fail "Existing configuration changed unexpectedly."

rollback_armed=false
info "Cleaning only old Simply Sites images"
current_id="$(podman image inspect "$IMAGE_CURRENT" --format '{{.Id}}')"
previous_id="$(podman image inspect "$IMAGE_PREVIOUS" --format '{{.Id}}' 2>/dev/null || true)"
while read -r image_id; do
  [ -n "$image_id" ] || continue
  if [ "$image_id" != "$current_id" ] && [ "$image_id" != "$previous_id" ]; then
    podman rmi "$image_id" >/dev/null 2>&1 || true
  fi
done < <(podman images --filter "label=com.simplyapp.product=$PRODUCT" --format '{{.ID}}' | sort -u)

printf '\nUPDATE OK\nVersion: %s\nHealth: 200\nReady: 200\nOrigami sites: %s\nConfiguration: preserved\n' \
  "$VERSION" "$sites_status"

