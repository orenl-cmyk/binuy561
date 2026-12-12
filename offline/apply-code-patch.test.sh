#!/usr/bin/env bash
set -Eeuo pipefail

SUBJECT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/apply-code-patch.sh"
TEST_ROOT="$(mktemp -d "${TMPDIR:-/tmp}/simply-sites-code-patch-test.XXXXXX")"
BASH_BIN="$(command -v bash)"
REAL_SHA256SUM="$(command -v sha256sum)"
cleanup() {
  local rc=$?
  if [ "$rc" -eq 0 ]; then
    rm -rf -- "$TEST_ROOT" >/dev/null 2>&1 || true
  else
    printf 'Test fixtures preserved at: %s\n' "$TEST_ROOT" >&2
  fi
}
trap cleanup EXIT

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
target_ref='localhost/simply-sites:targetv'
resolve_ref() {
  case "$1" in
    "$current_ref") [ -f "$FIXTURE/state/current" ] && cat "$FIXTURE/state/current" ;;
    "$previous_ref") [ -f "$FIXTURE/state/previous" ] && cat "$FIXTURE/state/previous" ;;
    "$target_ref") [ -f "$FIXTURE/state/built" ] && printf 'target-id\n' ;;
    *) return 1 ;;
  esac
}
if [ "${1:-}" = image ] && [ "${2:-}" = exists ]; then
  resolve_ref "$3" >/dev/null 2>&1
elif [ "${1:-}" = image ] && [ "${2:-}" = inspect ]; then
  image_id="$(resolve_ref "$3")" || exit 1
  format="${*: -1}"
  if [[ "$format" == *com.simplyapp.product* ]]; then
    printf 'binuy561\n'
  elif [[ "$format" == *org.opencontainers.image.version* ]]; then
    case "$image_id" in target-id) printf 'targetv\n' ;; other-id) printf 'other-version\n' ;; *) printf 'basev\n' ;; esac
  elif [[ "$format" == *Architecture* ]]; then
    printf 'amd64\n'
  elif [[ "$format" == *'.Id'* ]]; then
    printf '%s\n' "$image_id"
  else
    exit 1
  fi
elif [ "${1:-}" = build ]; then
  [ "$SCENARIO" != build_fail ] || exit 1
  : > "$FIXTURE/state/built"
  printf 'Built target image\n'
elif [ "${1:-}" = run ]; then
  path="${*: -1}"
  relative="${path#/app/}"
  if [ "$SCENARIO" = image_checksum_fail ] && [ "$relative" = app.js ]; then
    printf '%064d  %s\n' 0 "$path"
  else
    "$REAL_SHA256SUM" "$FIXTURE/payload/files/$relative" | awk -v path="$path" '{print $1 "  " path}'
  fi
elif [ "${1:-}" = tag ]; then
  image_id="$(resolve_ref "$2")" || exit 1
  case "$3" in
    "$current_ref") printf '%s\n' "$image_id" > "$FIXTURE/state/current" ;;
    "$previous_ref") printf '%s\n' "$image_id" > "$FIXTURE/state/previous" ;;
    *) exit 1 ;;
  esac
elif [ "${1:-}" = rmi ]; then
  if [ "${2:-}" = "$target_ref" ]; then rm -f "$FIXTURE/state/built"; fi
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
    if [ "$SCENARIO" = health_fail ] && [ "$current" = target-id ]; then exit 22; fi
    printf '{"status":"ok"}\n'
    ;;
  */ready)
    if [ "$SCENARIO" = ready_fail ] && [ "$current" = target-id ]; then exit 22; fi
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
  local name="$1" fixture="$TEST_ROOT/$name"
  mkdir -p "$fixture/bin" "$fixture/config" "$fixture/payload/files/server" "$fixture/state"
  printf 'sentinel\n' > "$fixture/DO-NOT-DELETE"
  printf 'base-id\n' > "$fixture/state/current"
  printf 'NODE_ENV=production\nALLOW_ANONYMOUS_ACCESS=true\nSITE_ACCESS_TOKEN=\n' > "$fixture/config/simply-sites.env"
  printf 'LISTEN_PORT=8080\nSERVICE_URL=https://sites.example.test\n' > "$fixture/config/service.conf"
  printf 'basev\n' > "$fixture/payload/BASE_VERSION"
  printf 'targetv\n' > "$fixture/payload/TARGET_VERSION"
  printf 'app.js\nserver/app.mjs\n' > "$fixture/payload/PATCH-FILES.txt"
  printf 'patched app\n' > "$fixture/payload/files/app.js"
  printf 'patched server\n' > "$fixture/payload/files/server/app.mjs"
  (cd "$fixture/payload" && "$REAL_SHA256SUM" files/app.js files/server/app.mjs > PATCH-SHA256SUMS)
  write_stubs "$fixture"
  printf '%s' "$fixture"
}

run_case() {
  local name="$1" scenario="$2" expected_rc="$3" fixture rc before after
  fixture="$(setup_case "$name")"
  case "$scenario" in
    already_applied) printf 'target-id\n' > "$fixture/state/current"; : > "$fixture/state/built" ;;
    base_mismatch) printf 'other-id\n' > "$fixture/state/current" ;;
    checksum_fail) printf '0  files/app.js\n' > "$fixture/payload/PATCH-SHA256SUMS" ;;
    extra_file) printf 'extra\n' > "$fixture/payload/files/extra.js" ;;
  esac
  before="$("$REAL_SHA256SUM" "$fixture/config/simply-sites.env" "$fixture/config/service.conf")"
  set +e
  PATH="$fixture/bin:$PATH" FIXTURE="$fixture" SCENARIO="$scenario" REAL_SHA256SUM="$REAL_SHA256SUM" \
    SIMPLY_SITES_CONFIG_DIR="$fixture/config" SIMPLY_SITES_HEALTH_ATTEMPTS=2 \
    "$BASH_BIN" "$SUBJECT" "$fixture/payload" > "$fixture/output.log" 2>&1
  rc=$?
  set -e
  assert_equals "$rc" "$expected_rc"
  after="$("$REAL_SHA256SUM" "$fixture/config/simply-sites.env" "$fixture/config/service.conf")"
  assert_equals "$after" "$before"
  [ -f "$fixture/DO-NOT-DELETE" ] || fail_test "$name deleted an unrelated sentinel"
  printf '%s' "$fixture"
}

fixture="$(run_case success success 0)"
assert_contains "$fixture/output.log" 'PATCH OK'
assert_equals "$(cat "$fixture/state/current")" 'target-id'
assert_equals "$(cat "$fixture/state/previous")" 'base-id'
assert_contains "$fixture/podman.log" '--network=none'

fixture="$(run_case already_applied already_applied 0)"
assert_contains "$fixture/output.log" 'PATCH ALREADY APPLIED'

fixture="$(run_case base_mismatch base_mismatch 1)"
assert_contains "$fixture/output.log" 'this patch requires basev'
assert_contains "$fixture/output.log" 'ROLLBACK NOT REQUIRED'

fixture="$(run_case checksum_fail checksum_fail 1)"
assert_contains "$fixture/output.log" 'Code patch SHA256 verification failed.'
assert_contains "$fixture/output.log" 'ROLLBACK NOT REQUIRED'

fixture="$(run_case extra_file extra_file 1)"
assert_contains "$fixture/output.log" 'Patch file list does not match the files directory.'
assert_contains "$fixture/output.log" 'ROLLBACK NOT REQUIRED'

fixture="$(run_case build_fail build_fail 1)"
assert_contains "$fixture/output.log" 'Could not build the local patched image.'
assert_equals "$(cat "$fixture/state/current")" 'base-id'

fixture="$(run_case image_checksum_fail image_checksum_fail 1)"
assert_contains "$fixture/output.log" 'Patched image file checksum mismatch: app.js'
assert_equals "$(cat "$fixture/state/current")" 'base-id'

for scenario in restart_fail health_fail ready_fail; do
  fixture="$(run_case "$scenario" "$scenario" 1)"
  assert_contains "$fixture/output.log" 'ROLLBACK OK'
  assert_equals "$(cat "$fixture/state/current")" 'base-id'
done

fixture="$(run_case sites_warning sites_warning 0)"
assert_contains "$fixture/output.log" 'warning - service is healthy, but the Origami sites check did not complete'
assert_equals "$(cat "$fixture/state/current")" 'target-id'

printf 'Code patch failure-path tests: 11/11 passed\n'
