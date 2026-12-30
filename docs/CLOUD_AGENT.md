# Jarvis Cloud Agent

[简体中文](CLOUD_AGENT.zh-CN.md) · [Documentation](README.md)

In a local workspace with Codex enabled, open chat at the bottom right. Below the composer, choose **This Mac → Cloud Agent**. Limit the pages and attachments in the sources menu before sending. Cloud mode lasts until you switch back or the panel remounts. Opening history preserves the execution target. A cloud icon marks saved cloud replies.

## Direct connections and startup

On macOS, Jarvis chooses a physical en interface using the default IPv4 route. Tasks, model lists, usage, sign-in and deployment all connect directly. OpenSSH’s `ProxyCommand` invokes the system `nc` bound to that interface to reach the destination address and port. No proxy server, jump host or shared SSH control socket participates. Setup stops if no physical interface is available. For an existing SSH alias, pin the actual IPv4 address and verified host key. Leave forwarding and remote commands out of the alias.

The development build precompiles chat routes locally at startup. Its HEAD request reads no notes and contacts no cloud node. Explicitly selecting Cloud Agent prepares an empty connection for the current workspace. The Mac authenticates over SSH, starts an isolated process and checks Codex. Preparation sends no drafts, notes or tool definitions and starts no generation.

An idle connection lasts at most 55 seconds. Switching back or closing the panel releases it. Each connection serves one request in one workspace. Model and quota information older than 12 seconds is refreshed. Sending immediately, timing out during preparation or sending another message may require a cold start. Sign-in, usage and model checks also occupy the node’s single task slot.

## Responsibilities

| Component | Role |
| --- | --- |
| Linux node | Starts a temporary Node process and Codex CLI per task. Checks account, quota, models and tool isolation. Runs the model session, dispatches tools and performs permitted web searches. Requests use OpenAI services and the account signed in on the node. |
| Mac | Verifies local ownership, budget and sources. Proposes a model, assembles context, reads permitted notes and files, validates every tool call and saves results, change history and undo data. |
| SSH | Carries public progress, text chunks, usage, tool requests and results in both directions. Automatic review opens a separate cloud session. |
| OneDrive | Syncs saved content within the existing scope when enabled. Commands and live responses stay out of the sync folder. |

Keep the Mac, Jarvis and network online. After collapsing chat, check the avatar for status. Stop interrupts the connection. Writes already saved retain their undo history. Regeneration uses the currently selected target and is always read-only. Connection, resource or account failures never trigger local fallback or automatic write replay. The server has no offline queue or resume mechanism.

Use only a server and administrators you trust. The remote node receives your request, authorized context, tool definitions and subsequent tool results, which may contain text, images and chat history. Task parameters exclude the full database, Mac sign-in files, workspace tokens and SSH private keys. The node keeps its own ChatGPT login in a separate state directory. Temporary read-only model sessions cannot select hosts, run arbitrary commands or access arbitrary paths through chat.

## Resource limits

The [launcher](../scripts/cloud-agent/launch) admits one task per server, including sign-in and model checks. Before startup it requires at least 25% CPU idle and at least one idle core, 4 GiB of available memory and 40 GiB free on each of two relevant filesystems. Ten-second average pressure must be below 30% for CPU, 1% for memory and 5% for I/O.

Each task runs in a temporary systemd unit with a dynamic user, idle CPU weight, a 20% single-core quota, idle I/O priority, a 384 MiB soft memory limit, a 512 MiB hard limit, no swap, a 48-task ceiling and a 300-second deadline. A Codex tool turn lasts at most 240 seconds. Cold starts on shared hosts can take tens of seconds. The worker yields resources at the limits. There is no resident service, listening port or periodic scan. Workers watch standard input for disconnects, with a timeout for network failures.

## Installation and maintenance

Use Linux x86_64 with systemd 255 and cgroup v2. Verify the host identity, spare capacity, pressure, critical-service baselines and DNS. The script permits the local DNS stub at `127.0.0.53` and restricts other loopback, link-local and private addresses. In the launcher's `InaccessiblePaths`, replace `example-private-service` with the service directories to isolate and review each entry. The SSH alias must have a verified host key and support noninteractive sign-in and the fixed launcher. Initial setup requires administrative access. Only local Mac configuration selects the host. Neither workspace settings nor the model can override it.

Run from the source root with an approved alias, the project’s Node 24 toolchain and esbuild installed. Installation stays under `/opt/jarvis-agent` and preserves the system Codex installation. Runtime downloads use bandwidth and CPU limits and verify the pinned SHA-512.

```sh
host=jarvis-node
scripts/cloud-agent/ssh-direct "$host" 'bash -se' < scripts/cloud-agent/stage.sh
bash scripts/cloud-agent/deploy.sh "$host"
mkdir -p -m 700 "$HOME/.config/jarvis-cloud"
(umask 077 && printf '%s\n' "$host" > "$HOME/.config/jarvis-cloud/host")
"scripts/cloud-agent/登录云 Agent.command"
```

Use the device code only between the terminal and the official authorization page. After sign-in, open the model menu in cloud mode to check availability. Checks run per turn and can be reused only within 12 seconds of preparation in that turn. Leave OneDrive and Mac credentials off the node. To upgrade, rerun `deploy.sh` while idle. Only verified Jarvis files are replaced. Review the isolation protocol and checksums when changing the CLI.

Use this read-only check. The temporary unit normally disappears when idle.

```sh
scripts/cloud-agent/ssh-direct "$host" 'systemctl show jarvis-agent.service -p ActiveState,CPUWeight,CPUQuotaPerSecUSec,MemoryMax,TasksMax,MemoryCurrent'
```

To disable Cloud Agent, switch to **This Mac**, wait for the task to finish and remove the local host configuration. To retire the node, sign out of its Codex account separately, then remove only Jarvis state and installation directories.

## Verification

```sh
node_modules/.bin/vitest run --maxWorkers=2 src/server/codex src/app/api/desktop/codex-status src/app/api/chat/stream/target.test.ts src/server/actions/chat-target.test.ts src/components/chat-panel.test.ts src/components/chat-answer-menu.test.ts src/server/agent/web-search.test.ts src/server/agent/mcp.test.ts src/lib/codex-routing.test.ts src/server/warm-desktop-routes.test.ts src/lib/chat-stream.test.ts
node_modules/.bin/tsc -p tsconfig.dev.json --noEmit --incremental false
```

These tests use synthetic events. For a live check, open a blank chat and disable workspace context, page following, attachments and web search. Send a short nonsensitive prompt. Check connection stages, streaming, stopping and the saved cloud icon. Live generation consumes account quota.
