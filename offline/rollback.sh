#!/usr/bin/env bash
set -Eeuo pipefail

if [ "$(id -u)" -ne 0 ]; then
  printf 'Run through sudo: sudo simply-sites-rollback\n' >&2
  exit 1
fi

previous="localhost/simply-sites:previous"
current="localhost/simply-sites:current"
podman image exists "$previous" || { printf 'No previous Simply Sites image is available.\n' >&2; exit 1; }
podman tag "$previous" "$current"
systemctl restart simply-sites
port="$(awk -F= '$1 == "LISTEN_PORT" {print $2; exit}' /etc/simply-sites/service.conf)"
for _ in $(seq 1 30); do
  if curl --fail --silent --max-time 3 "http://127.0.0.1:${port:-8080}/health" >/dev/null 2>&1; then
    printf 'ROLLBACK OK\n'
    exit 0
  fi
  sleep 1
done
printf 'Rollback image was started, but the health check failed.\n' >&2
exit 1
