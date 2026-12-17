#!/usr/bin/env bash
set -Eeuo pipefail

SUBJECT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/update-image.sh"
TEST_ROOT="$(mktemp -d "${TMPDIR:-/tmp}/simply-sites-updater-test.XXXXXX")"
BASH_BIN="$(command -v bash)"
REAL_SHA256SUM="$(command -v sha256sum)"
trap 'rm -rf -- "$TEST_ROOT" >/dev/null 2>&1 || true' EXIT

fail_test() { printf 'TEST FAILED: %s\n' "$*" >&2; exit 1; }
assert_contains() { grep -Fq -- "$2" "$1" || fail_test "$1 does not contain: $2"; }
assert_equals() { [ "$1" = "$2" ] || fail_test "expected [$2], got [$1]"; }

write_stubs() {
  local fixture="$1"
  cat > "$fixture/bin/id" <<'EOF'
#!/usr/bin/env bash
if [ "${1:-}" = "-u" ]; then printf '0\n'; else /usr/bin/id "$@"; fi
EOF
  cat > "$fixture/bin/sleep" <<'EOF'
#!/usr/bin/env bash
exit 0
EOF
  cat > "$fixture/bin/podman" <<'EOF'
#!/usr/bin/env bash
set -u
printf '%s\n' "$*" >> "$FIXTURE/podman.log"
current_ref='localhost/simply-sites:current'
previous_ref='localhost/simply-sites:previous'
new_ref='localhost/simply-sites:testv'
resolve_ref() {
  case "$1" in
    "$current_ref") [ -f "$FIXTURE/state/current" ] && cat "$FIXTURE/state/current" ;;
    "$previous_ref") [ -f "$FIXTURE/state/previous" ] && cat "$FIXTURE/state/previous" ;;
    "$new_ref") [ -f "$FIXTURE/state/loaded" ] && printf 'new-id\n' ;;
    *) return 1 ;;
  esac
}
if [ "${1:-}" = image ] && [ "${2:-}" = exists ]; then
  resolve_ref "$3" >/dev/null 2>&1
elif [ "${1:-}" = tag ]; then
  image_id="$(resolve_ref "$2")" || exit 1
  case "$3" in
    "$current_ref") printf '%s\n' "$image_id" > "$FIXTURE/state/current" ;;
    "$previous_ref") printf '%s\n' "$image_id" > "$FIXTURE/state/previous" ;;
    *) exit 1 ;;
  esac
elif [ "${1:-}" = load ]; then
  [ "$SCENARIO" != load_fail ] || exit 1
  : > "$FIXTURE/state/loaded"
  printf 'Loaded image\n'
elif [ "${1:-}" = image ] && [ "${2:-}" = inspect ]; then
  format="${*: -1}"
  if [[ "$format" == *com.simplyapp.product* ]]; then
    [ "$SCENARIO" = bad_product ] && printf 'another-product\n' || printf 'binuy561\n'
  elif [[ "$format" == *org.opencontainers.image.version* ]]; then
    printf 'testv\n'
  elif [[ "$format" == *Architecture* ]]; then
    [ "$SCENARIO" = bad_arch ] && printf 'arm64\n' || printf 'amd64\n'
  elif [[ "$format" == *'.Id'* ]]; then
    resolve_ref "$3"
  else
    exit 1
  fi
elif [ "${1:-}" = images ]; then
  printf 'new-id\nold-id\nstale-simply-id\n'
elif [ "${1:-}" = rmi ]; then
  printf '%s\n' "$2" >> "$FIXTURE/rmi.log"
else
  exit 1
fi
EOF
  cat > "$fixture/bin/systemctl" <<'EOF'
#!/usr/bin/env bash
set -u
printf '%s\n' "$*" >> "$FIXTURE/systemctl.log"
if [ "${1:-}" = cat ]; then exit 0; fi
if [ "${1:-}" = restart ]; then
  count=0
  [ ! -f "$FIXTURE/state/restart-count" ] || count="$(cat "$FIXTURE/state/restart-count")"
  count=$((count + 1))
  printf '%s\n' "$count" > "$FIXTURE/state/restart-count"
  if [ "$SCENARIO" = restart_fail ] && [ "$count" -eq 1 ]; then exit 1; fi
  if [ "$SCENARIO" = rollback_restart_fail ]; then exit 1; fi
  exit 0
fi
exit 1
EOF
  cat > "$fixture/bin/curl" <<'EOF'
#!/usr/bin/env bash
set -u
printf '%s\n' "$*" >> "$FIXTURE/curl.log"
url="${*: -1}"
current="$(cat "$FIXTURE/state/current" 2>/dev/null || true)"
case "$url" in
  */health)
    if [ "$SCENARIO" = health_fail ] && [ "$current" = new-id ]; then exit 22; fi
    if [ "$SCENARIO" = rollback_health_warning ]; then exit 22; fi
    printf '{"status":"ok"}\n'
    ;;
  */ready)
    if [ "$SCENARIO" = ready_fail ] && [ "$current" = new-id ]; then exit 22; fi
    printf '{"status":"ready"}\n'
    ;;
  */api/sites)
    [ "$SCENARIO" != sites_warning ] || exit 22
    printf '{"sites":[]}\n'
    ;;
  *) exit 22 ;;
esac
EOF
  chmod 0755 "$fixture/bin/"*
}

setup_case() {
  local name="$1" scenario="$2" fixture="$TEST_ROOT/$name"
  mkdir -p "$fixture/bin" "$fixture/config" "$fixture/payload" "$fixture/state"
  printf 'sentinel\n' > "$fixture/DO-NOT-DELETE"
  printf 'old-id\n' > "$fixture/state/current"
  printf 'NODE_ENV=production\nALLOW_ANONYMOUS_ACCESS=true\nSITE_ACCESS_TOKEN=\n' > "$fixture/config/simply-sites.env"
  printf 'LISTEN_PORT=8080\nSERVICE_URL=https://sites.example.test\n' > "$fixture/config/service.conf"
  printf 'testv\n' > "$fixture/payload/VERSION"
  printf 'localhost/simply-sites:testv\n' > "$fixture/payload/IMAGE_REF"
  printf 'fake image archive\n' > "$fixture/payload/simply-sites-image-amd64.tar.gz"
  (cd "$fixture/payload" && "$REAL_SHA256SUM" simply-sites-image-amd64.tar.gz > SHA256SUMS)
  write_stubs "$fixture"
  printf '%s' "$fixture"
}

run_case() {
  local name="$1" scenario="$2" expected_rc="$3" payload_mode="${4:-absolute}" fixture rc config_before config_after
  fixture="$(setup_case "$name" "$scenario")"
  if [ "$scenario" = checksum_fail ]; then printf '0  simply-sites-image-amd64.tar.gz\n' > "$fixture/payload/SHA256SUMS"; fi
  if [ "$scenario" = missing_current ]; then rm "$fixture/state/current"; fi
  if [ "$scenario" = private_success ]; then
    printf 'NODE_ENV=production\nALLOW_ANONYMOUS_ACCESS=false\nSITE_ACCESS_TOKEN=private-token\n' > "$fixture/config/simply-sites.env"
  fi
  config_before="$("$REAL_SHA256SUM" "$fixture/config/simply-sites.env" "$fixture/config/service.conf")"
  set +e
  if [ "$payload_mode" = relative ]; then
    (
      cd "$fixture"
      PATH="$fixture/bin:$PATH" FIXTURE="$fixture" SCENARIO="$scenario" \
        SIMPLY_SITES_CONFIG_DIR="$fixture/config" \
        SIMPLY_SITES_HEALTH_ATTEMPTS=2 \
        "$BASH_BIN" "$SUBJECT" payload
    ) > "$fixture/output.log" 2>&1
  else
    PATH="$fixture/bin:$PATH" FIXTURE="$fixture" SCENARIO="$scenario" \
      SIMPLY_SITES_CONFIG_DIR="$fixture/config" \
      SIMPLY_SITES_HEALTH_ATTEMPTS=2 \
      "$BASH_BIN" "$SUBJECT" "$fixture/payload" > "$fixture/output.log" 2>&1
  fi
  rc=$?
  set -e
  assert_equals "$rc" "$expected_rc"
  config_after="$("$REAL_SHA256SUM" "$fixture/config/simply-sites.env" "$fixture/config/service.conf")"
  assert_equals "$config_after" "$config_before"
  [ -f "$fixture/DO-NOT-DELETE" ] || fail_test "$name deleted an unrelated sentinel"
  printf '%s' "$fixture"
}

fixture="$(run_case success success 0)"
assert_contains "$fixture/output.log" 'UPDATE OK'
assert_contains "$fixture/output.log" 'Configuration: preserved'
assert_equals "$(cat "$fixture/state/current")" 'new-id'
assert_equals "$(cat "$fixture/state/previous")" 'old-id'
assert_equals "$(cat "$fixture/rmi.log")" 'stale-simply-id'
assert_contains "$fixture/podman.log" 'label=com.simplyapp.product=binuy561'

fixture="$(run_case relative_payload success 0 relative)"
assert_contains "$fixture/output.log" 'UPDATE OK'
assert_contains "$fixture/podman.log" "$fixture/payload/simply-sites-image-amd64.tar.gz"

fixture="$(run_case private_success private_success 0)"
assert_contains "$fixture/output.log" 'UPDATE OK'
token_hash="$(printf '%s' private-token | "$REAL_SHA256SUM" | awk '{print $1}')"
assert_contains "$fixture/curl.log" "Cookie: binuy_access=$token_hash"

fixture="$(run_case checksum_fail checksum_fail 1)"
assert_contains "$fixture/output.log" 'Package integrity verification failed.'
assert_contains "$fixture/output.log" 'ROLLBACK NOT REQUIRED'
assert_equals "$(cat "$fixture/state/current")" 'old-id'

fixture="$(run_case missing_current missing_current 1)"
assert_contains "$fixture/output.log" 'Use the full installer for a first installation.'
assert_contains "$fixture/output.log" 'ROLLBACK NOT REQUIRED'

fixture="$(run_case bad_product bad_product 1)"
assert_contains "$fixture/output.log" 'image is not labeled as Simply Sites'
assert_contains "$fixture/output.log" 'ROLLBACK NOT REQUIRED'
assert_equals "$(cat "$fixture/state/current")" 'old-id'

fixture="$(run_case bad_arch bad_arch 1)"
assert_contains "$fixture/output.log" 'amd64 is required'
assert_contains "$fixture/output.log" 'ROLLBACK NOT REQUIRED'
assert_equals "$(cat "$fixture/state/current")" 'old-id'

for scenario in restart_fail health_fail ready_fail; do
  fixture="$(run_case "$scenario" "$scenario" 1)"
  assert_contains "$fixture/output.log" 'ROLLBACK OK'
  assert_equals "$(cat "$fixture/state/current")" 'old-id'
done
assert_contains "$TEST_ROOT/restart_fail/output.log" 'Could not restart simply-sites.'
assert_contains "$TEST_ROOT/health_fail/output.log" 'Health check failed after the image update.'
assert_contains "$TEST_ROOT/ready_fail/output.log" 'Readiness check failed after the image update.'

fixture="$(run_case rollback_health_warning rollback_health_warning 1)"
assert_contains "$fixture/output.log" 'ROLLBACK WARNING'
assert_equals "$(cat "$fixture/state/current")" 'old-id'

fixture="$(run_case rollback_restart_fail rollback_restart_fail 1)"
assert_contains "$fixture/output.log" 'ROLLBACK FAILED: previous image was restored, but the service did not restart.'
assert_equals "$(cat "$fixture/state/current")" 'old-id'

fixture="$(run_case sites_warning sites_warning 0)"
assert_contains "$fixture/output.log" 'warning - service is healthy, but the Origami sites check did not complete'
assert_equals "$(cat "$fixture/state/current")" 'new-id'

printf 'Updater failure-path tests: 13/13 passed\n'

