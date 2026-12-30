#!/usr/bin/env bash
# Run on an approved Linux x86_64 host. No package manager, global symlink,
# existing installation, service, network listener or SSH config is changed.
set -euo pipefail
test "$EUID" = 0
test "$(uname -m)" = x86_64
test "$(df -Pm /opt |awk 'NR==2{print $4}')" -gt 42000
test "$(awk '/MemAvailable/{print int($2/1024)}' /proc/meminfo)" -gt 4096
test "$(awk '{print int($1)}' /proc/loadavg)" -lt "$(nproc)"
prefix=/opt/jarvis-agent
test ! -L "$prefix"
install -d -m755 -o root -g root "$prefix"
systemd-run --wait --pipe --collect -q --unit=jarvis-agent-stage \
  -p CPUQuota=15% -p CPUWeight=idle -p IOWeight=1 -p Nice=19 -p IOSchedulingClass=idle \
  -p MemoryMax=512M -p TasksMax=16 -p RuntimeMaxSec=1200 -p NoNewPrivileges=yes \
  -p ProtectSystem=strict -p ProtectHome=yes -p ReadWritePaths="$prefix" -p PrivateTmp=yes \
  /bin/bash -se <<'INSTALL'
set -euo pipefail
cd /opt/jarvis-agent
t=$(mktemp -d)
trap 'rm -rf "$t"' EXIT
fetch() {
    curl -fsS --max-time 650 --limit-rate 600k --retry 3 --retry-all-errors "https://registry.npmjs.org/$1" -o "$t/pkg.tgz"
    test "$(openssl dgst -sha512 -binary "$t/pkg.tgz" | openssl base64 -A)" = "$2"
}
v=0.180.0-alpha.5.1
if ! test -e bin/codex; then
    fetch "@openai/codex/-/codex-$v-linux-x64.tgz" 'RGTXHim36ObcUaJ/f/DQdER2dOrQN33z5sD7cDX8iLYWxozLGdDLfrjwNteX/YlUcWP6MVGyaMCiw5dr+fogIQ=='
    tar xzf "$t/pkg.tgz" --no-same-owner --strip-components=3 package/vendor/x86_64-unknown-linux-musl/bin/codex
fi
test "$(./bin/codex --version)" = "codex-cli $v"
if ! test -e bin/node; then
    fetch 'node-linux-x64/-/node-linux-x64-24.24.0.tgz' 'xYN4A7XAcYxmqIBttSk7fqc+bJzsZoID7vOkRt0Q15P21Sjc9NdoOQWk94YYs8LQNaCUhN7P0Kz0quC7Q6+/TA=='
    tar xzf "$t/pkg.tgz" --no-same-owner --strip-components=1 package/bin/node
fi
test "$(./bin/node --version)" = v24.24.0
echo 'Jarvis runtimes verified'
INSTALL
