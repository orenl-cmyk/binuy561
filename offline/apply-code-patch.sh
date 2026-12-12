#!/usr/bin/env bash
set -u

PRODUCT="binuy561"
SERVICE="simply-sites"
PATCH_DIR="${1:-$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)}"
CONFIG_DIR="${SIMPLY_SITES_CONFIG_DIR:-/etc/simply-sites}"
ENV_FILE="$CONFIG_DIR/simply-sites.env"
SERVICE_CONF="$CONFIG_DIR/service.conf"
IMAGE_CURRENT="localhost/simply-sites:current"
IMAGE_PREVIOUS="localhost/simply-sites:previous"
HEALTH_ATTEMPTS="${SIMPLY_SITES_HEALTH_ATTEMPTS:-20}"
rollback_armed=false
built_image=false

info() { printf '\n== %s ==\n' "$*"; }
fail() {
  printf 'ERROR: %s\n' "$*" >&2
  if [ "$rollback_armed" = true ]; then
    rollback
  else
    printf 'ROLLBACK NOT REQUIRED: the patched image was not activated.\n' >&2
    if [ "$built_image" = true ]; then podman rmi "$TARGET_REF" >/dev/null 2>&1 || true; fi
  fi
  exit 1
}
require_command() { command -v "$1" >/dev/null 2>&1 || fail "Required command is missing: $1"; }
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
  if wait_for_health "http://127.0.0.1:$listen_port" "$HEALTH_ATTEMPTS" "Rollback health"; then
    printf 'ROLLBACK OK: previous image restored and health returned HTTP 200.\n' >&2
  else
    printf 'ROLLBACK WARNING: previous image was restored, but health was not confirmed.\n' >&2
  fi
  podman rmi "$TARGET_REF" >/dev/null 2>&1 || true
}
handle_signal() {
  printf 'ERROR: Code patch interrupted by signal %s.\n' "$1" >&2
  if [ "$rollback_armed" = true ]; then rollback; else printf 'ROLLBACK NOT REQUIRED: the patched image was not activated.\n' >&2; fi
  exit 130
}

trap 'handle_signal HUP' HUP
trap 'handle_signal INT' INT
trap 'handle_signal TERM' TERM

[ "$(id -u)" -eq 0 ] || fail "Run this patcher as root or through sudo."
[[ "$HEALTH_ATTEMPTS" =~ ^[1-9][0-9]*$ ]] || fail "SIMPLY_SITES_HEALTH_ATTEMPTS must be a positive integer."
for command in podman systemctl curl sha256sum awk grep sort seq sleep tr find cmp sed cat rm; do require_command "$command"; done

for file in BASE_VERSION TARGET_VERSION PATCH-FILES.txt PATCH-SHA256SUMS; do
  [ -f "$PATCH_DIR/$file" ] || fail "Patch file is missing: $file"
done
[ -d "$PATCH_DIR/files" ] || fail "Patch files directory is missing."
[ -f "$ENV_FILE" ] || fail "Existing configuration is missing: $ENV_FILE"
[ -f "$SERVICE_CONF" ] || fail "Existing service configuration is missing: $SERVICE_CONF"
systemctl cat "$SERVICE" >/dev/null 2>&1 || fail "Existing systemd service was not found: $SERVICE"
podman image exists "$IMAGE_CURRENT" >/dev/null 2>&1 || fail "Existing current image was not found."

BASE_VERSION="$(tr -d '\r\n' < "$PATCH_DIR/BASE_VERSION")"
TARGET_VERSION="$(tr -d '\r\n' < "$PATCH_DIR/TARGET_VERSION")"
[[ "$BASE_VERSION" =~ ^[A-Za-z0-9._-]+$ ]] || fail "Invalid BASE_VERSION file."
[[ "$TARGET_VERSION" =~ ^[A-Za-z0-9._-]+$ ]] || fail "Invalid TARGET_VERSION file."
TARGET_REF="localhost/simply-sites:$TARGET_VERSION"

info "Validating the code patch"
(cd "$PATCH_DIR" && sha256sum -c PATCH-SHA256SUMS) || fail "Code patch SHA256 verification failed."
if find "$PATCH_DIR/files" -type l | grep -q .; then fail "Symbolic links are not allowed in a code patch."; fi
while IFS= read -r path || [ -n "$path" ]; do
  [[ "$path" =~ ^[A-Za-z0-9._/-]+$ ]] || fail "Unsafe patch path: $path"
  [[ "$path" != /* && "$path" != *../* && "$path" != ../* && "$path" != *'/..' ]] || fail "Unsafe patch path: $path"
  [ -f "$PATCH_DIR/files/$path" ] || fail "Listed patch file is missing: $path"
done < "$PATCH_DIR/PATCH-FILES.txt"
find "$PATCH_DIR/files" -type f -printf '%P\n' | sort > "$PATCH_DIR/.actual-files"
sort "$PATCH_DIR/PATCH-FILES.txt" > "$PATCH_DIR/.listed-files"
cmp -s "$PATCH_DIR/.actual-files" "$PATCH_DIR/.listed-files" || fail "Patch file list does not match the files directory."
rm -f -- "$PATCH_DIR/.actual-files" "$PATCH_DIR/.listed-files"

listen_port="$(awk -F= '$1 == "LISTEN_PORT" {print $2; exit}' "$SERVICE_CONF")"
[[ "$listen_port" =~ ^[0-9]+$ ]] || fail "LISTEN_PORT is missing or invalid in $SERVICE_CONF"
current_version="$(podman image inspect "$IMAGE_CURRENT" --format '{{index .Labels "org.opencontainers.image.version"}}' 2>/dev/null)"
if [ "$current_version" = "$TARGET_VERSION" ]; then
  wait_for_health "http://127.0.0.1:$listen_port" "$HEALTH_ATTEMPTS" "Existing patched image health" || fail "The target version is installed, but health failed."
  printf '\nPATCH ALREADY APPLIED\nVersion: %s\nHealth: 200\n' "$TARGET_VERSION"
  exit 0
fi
[ "$current_version" = "$BASE_VERSION" ] || fail "Current version is $current_version; this patch requires $BASE_VERSION."

config_hash_before="$(sha256sum "$ENV_FILE" "$SERVICE_CONF")"
podman rmi "$TARGET_REF" >/dev/null 2>&1 || true
containerfile="$PATCH_DIR/Containerfile.patch"
cat > "$containerfile" <<EOF
FROM $IMAGE_CURRENT
USER root
COPY --chown=node:node files/ /app/
USER node
LABEL org.opencontainers.image.version="$TARGET_VERSION" com.simplyapp.product="$PRODUCT"
EOF

info "Building a local patched image without network access"
podman build --pull=never --network=none --no-cache --tag "$TARGET_REF" --file "$containerfile" "$PATCH_DIR" \
  || fail "Could not build the local patched image."
built_image=true

image_product="$(podman image inspect "$TARGET_REF" --format '{{index .Labels "com.simplyapp.product"}}' 2>/dev/null)"
image_version="$(podman image inspect "$TARGET_REF" --format '{{index .Labels "org.opencontainers.image.version"}}' 2>/dev/null)"
image_arch="$(podman image inspect "$TARGET_REF" --format '{{.Architecture}}' 2>/dev/null)"
[ "$image_product" = "$PRODUCT" ] || fail "The patched image product label is invalid."
[ "$image_version" = "$TARGET_VERSION" ] || fail "The patched image version label is invalid."
[ "$image_arch" = "amd64" ] || fail "The patched image architecture is $image_arch; amd64 is required."

while IFS= read -r path || [ -n "$path" ]; do
  expected="$(awk -v key="files/$path" '{ name=$2; sub(/^\*/, "", name); if (name == key) { print $1; exit } }' "$PATCH_DIR/PATCH-SHA256SUMS")"
  actual="$(podman run --rm --pull=never --network=none --read-only --entrypoint sha256sum "$TARGET_REF" "/app/$path" | awk '{print $1}')" \
    || fail "Could not verify the patched image file: $path"
  [ -n "$expected" ] && [ "$actual" = "$expected" ] || fail "Patched image file checksum mismatch: $path"
done < "$PATCH_DIR/PATCH-FILES.txt"

podman tag "$IMAGE_CURRENT" "$IMAGE_PREVIOUS" || fail "Could not preserve the current image for rollback."
podman tag "$TARGET_REF" "$IMAGE_CURRENT" || fail "Could not activate the patched image."
rollback_armed=true
systemctl restart "$SERVICE" || fail "Could not restart $SERVICE."

base="http://127.0.0.1:$listen_port"
wait_for_health "$base" "$HEALTH_ATTEMPTS" "Patched image health" || fail "Health check failed after applying the code patch."

auth_args=()
allow_anonymous="$(awk -F= '$1 == "ALLOW_ANONYMOUS_ACCESS" {sub(/^[^=]*=/, ""); print; exit}' "$ENV_FILE")"
if [ "$allow_anonymous" != true ]; then
  site_token="$(awk -F= '$1 == "SITE_ACCESS_TOKEN" {sub(/^[^=]*=/, ""); print; exit}' "$ENV_FILE")"
  [ -n "$site_token" ] || fail "Anonymous access is disabled but SITE_ACCESS_TOKEN is empty."
  token_hash="$(printf '%s' "$site_token" | sha256sum | awk '{print $1}')"
  auth_args=(-H "Cookie: binuy_access=$token_hash")
fi
curl --fail --silent --show-error --max-time 10 "${auth_args[@]}" "$base/ready" >/dev/null \
  || fail "Readiness check failed after applying the code patch."

sites_check="$PATCH_DIR/sites-check.json"
if curl --fail --silent --show-error --max-time 60 "${auth_args[@]}" "$base/api/sites" > "$sites_check" \
  && grep -Eq '"sites"[[:space:]]*:[[:space:]]*\[' "$sites_check"; then
  sites_status="valid"
else
  sites_status="warning - service is healthy, but the Origami sites check did not complete"
fi
rm -f -- "$sites_check" "$containerfile"

config_hash_after="$(sha256sum "$ENV_FILE" "$SERVICE_CONF")"
[ "$config_hash_before" = "$config_hash_after" ] || fail "Existing configuration changed unexpectedly."
rollback_armed=false

printf '\nPATCH OK\nBase: %s\nVersion: %s\nHealth: 200\nReady: 200\nOrigami sites: %s\nConfiguration: preserved\n' \
  "$BASE_VERSION" "$TARGET_VERSION" "$sites_status"
