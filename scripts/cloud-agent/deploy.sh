#!/usr/bin/env bash
# Usage: bash scripts/cloud-agent/deploy.sh <existing, host-key-pinned SSH alias>
# Replaces only the Jarvis launcher and its bundled JS. Never restarts a unit.
set -euo pipefail
cd "$(dirname "$0")/../.."
[[ "$1" =~ ^[a-zA-Z][a-zA-Z0-9_-]{0,62}$ ]] || exit 64
t=$(mktemp -d)
trap 'rm -rf "$t"' EXIT
node scripts/cloud-agent/build.mjs > "$t/worker.cjs"
cp scripts/cloud-agent/launch "$t/"
(cd "$t"; shasum -a 256 worker.cjs launch > SHA256SUMS)
COPYFILE_DISABLE=1 tar --no-xattrs -czf - -C "$t" worker.cjs launch SHA256SUMS | scripts/cloud-agent/ssh-direct "$1" '
  set -eu
  cd /opt/jarvis-agent
  test "$(stat -c %u .)" = 0
  exec 9>/run/jarvis-agent.lock
  flock -n 9
  t=$(mktemp -d ./upload.XXXXXX)
  trap '\''rm -rf "$t"'\'' EXIT
  tar --no-same-owner -xzf - -C "$t"
  (cd "$t"; sha256sum --check SHA256SUMS; bash -n launch)
  chmod 644 "$t/worker.cjs"
  chmod 755 "$t/launch"
  mv -f "$t/worker.cjs" worker.cjs
  mv -f "$t/launch" launch
'
