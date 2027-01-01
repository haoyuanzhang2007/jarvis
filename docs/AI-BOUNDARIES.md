# AI data boundaries

## macOS desktop with Codex

The local workspace and model inference have different boundaries. A Mac with Codex
enabled runs the app and, by default, the Codex client locally. Requests use the owner’s signed-in
ChatGPT account, consume its Codex allowance and send relevant content to the OpenAI
model. Keeping pages on disk does not make these requests offline.

- The Mac desktop server follows enabled macOS HTTP and HTTPS proxy settings
  for outbound requests, including local Codex. It refreshes the settings every
  15 seconds. Local loopback traffic stays local. Guarded URL requests tunnel to
  the validated IP with the original TLS identity. SSH retains its separate
  direct routing. This covers explicit system proxy endpoints, not PAC scripts.
- Selecting [Cloud Agent](CLOUD_AGENT.md) in chat sends the scoped request and
  authorized tool results over a direct, physical-interface-bound SSH connection
  to the configured Linux host. Choosing cloud starts a one-use connection
  and CLI checks with no draft, workspace content or generation request. Its isolated
  Codex session uses the host's separate ChatGPT login. Web lookups also run
  there. The Mac remains online for permissions, workspace and file access,
  change receipts and display. A failed cloud turn never runs on local Codex.
- [Owner check](../src/server/codex/access.ts) requires the local Mac session, an
  accepted loopback request, the current user and workspace ownership. The local
  Codex option does not take a workspace API key. An HTTP MCP token does not grant
  access to the desktop login.
- [Codex session](../src/server/codex/session.ts) checks the account, limits, model
  and effort, starts an ephemeral read-only thread and verifies the returned
  capabilities. Tool calls go through the [workspace adapter](MCP.md).
  The thread cannot choose an arbitrary local path or launch a shell. Jarvis
  performs the requested writes with its own permission checks and undo journal.
- For local sidebar chats with history enabled, a committed draft edit can
  start one metadata check for the upcoming turn. A bodyless same-origin
  request carries the workspace and optional conversation ID. The desktop
  checks ownership and the enabled provider. An idle thread can check itself,
  or one empty helper can wait up to 15 seconds. Draft text, pages, tools and
  instructions stay out of this check. No turn starts. Mounting, restoring a
  draft and unconfirmed IME candidates do not initiate a check. A subsequent
  edit can refresh it after 15 seconds. There is no background polling.
  Sending still checks access, budget, context and the login. A prepared model
  and quota result expires after 12 seconds and is consumed once. Account or
  quota notifications invalidate it. Closing the panel releases an unused helper.
- Local sidebar follow-ups reuse the same ephemeral Codex thread in memory.
  Each turn rechecks the owner, account, limits and allowed tools. Jarvis sends
  the new request and a fresh workspace snapshot without replaying the transcript.
  The history budget controls fallback excerpts, not the model's live context.
  A zero budget disables reuse. Changed permissions or incompatible instructions,
  interrupted turns, missing history, restart or eviction start a fresh thread.
  Up to four idle threads are retained for 30 minutes each. Cloud jobs, selection-only
  tasks and background jobs stay separate.
- The chat timeline accepts public progress messages, provider-prepared
  reasoning summaries and authorised tool metadata. A reasoning status alone
  does not generate a summary. Only the observed status, time to acceptance and
  thread reuse flag are recorded for local connection details. Internal
  reasoning content and raw tool arguments are never displayed or saved as
  progress. Streamed sections and final corrections share the same local key.
- [Routing](AUTO_ROUTING.md) can run entirely on the Mac. If the owner enables the
  secondary routing check, an uncertain decision can send up to 1,500 characters
  from the beginning of the instruction in a separate, metered model request.
- [Chat context](../src/server/agent/runtime.ts) can include user instructions,
  preferences, an active skill, page titles and links, a selection, discussion
  excerpts, meeting identifiers, a database view, recent turns and selected file
  descriptors. Each tool result can supply further text, data or images from the
  allowed sources. A highlight can lead to reading a whole article or related
  pages when workspace search is on. Restrict sources before sending if necessary.
- The initial history excerpt takes up to 50 recent messages within the chosen
  estimate. When the question explicitly asks about the first message, it can
  have priority within that same budget. If more is needed, a scoped tool can
  retrieve earlier portions of this chat in further calls. A zero history
  budget disables both. A page discussion has its own thread context.
- The workspace can store the messages, model, effort, public progress summaries,
  tool names, source links, suggestions, file copies for undo, change receipts and
  final replies. A turn with a progress listener requests a detailed public
  summary. Providers can omit it. The activity view keeps commentary separate
  from any summaries and ignores private reasoning. Tool entries may include
  authorised display titles, elapsed time, a change verb and aggregate counts.
  They exclude raw arguments, search queries, snippets and diagnostic payloads.
  Ending the ephemeral Codex session does not remove saved workspace records.
- [Apple transcription](LOCAL_TRANSCRIPTION.md) runs on the Mac. Confirmed words
  are saved with the page. AI summaries and follow-up requests can send the
  relevant text to Codex. Disable automatic summaries to keep transcription
  separate. A recording selected from disk remains in its original location.

Local tests for the adapter use synthetic data and require no model call.

```sh
npm test -- --maxWorkers=4 src/server/codex src/server/agent src/server/discussions
```

## Configurable HTTP providers

The remaining sections describe the direct HTTP provider integration. Its endpoint
classification, key handling and legacy audio route apply to that transport. The
desktop Codex and native Speech paths are described above.

## 1. The short version

- Jarvis is **bring-your-own-provider**. A workspace stores its own endpoint,
  model and (for remote providers) key. The server calls that endpoint
  directly; Jarvis has no inference proxy in the middle.
- **Prompts and completions are not written to application logs by default.**
  The AI logging sink accepts diagnostic metadata only and drops payload-shaped
  fields before they reach `console`.
- **Jarvis adds no training and no telemetry forwarding** to the AI transport.
  There is no analytics SDK call beside a model call, and no code path sends a
  prompt anywhere except the workspace's configured endpoint.
- **Endpoint classification** uses the configured host. Operators must separately
  check whether that service forwards requests or stores them outside the network.
- **Keys are encrypted at rest** with AES-256-GCM and are never returned to the
  browser. A remote provider still requires a key; a local provider may be
  keyless.
- **Transcription audio is processed and discarded.** Only the resulting
  transcript page persists.

## 2. What each surface sends

| Surface | Code | Content sent | Stored by Jarvis |
| --- | --- | --- | --- |
| Chat (stream) | `src/app/api/chat/stream/route.ts`, `src/lib/chat-runtime.ts` | System prompt, the user turn (≤ 4,000 chars), and grounded workspace context assembled by `src/lib/chat-context.ts` / `src/lib/retrieval.ts` | `ChatMessage` rows (the conversation itself), with `meta.model`/`meta.provider` |
| Ask / summarize / autofill | `src/app/api/ai/route.ts` | System instruction, question/prompt (≤ 4,000 chars), optional context (≤ 8,000 chars) | Nothing beyond the values the user's action already stores; autofill writes the cell |
| Editor skills | `src/app/api/ai/skills/route.ts`, `src/lib/ai-skills.ts` | The selected text (≤ 8,000 chars) and the skill instruction | Nothing new — the transformed text replaces the selection only if the user applies it |
| Ask AI block | `src/components/editor/extensions/ask-ai.tsx` | The block question and its page context through `/api/ai` | The block content the user inserts |
| Transcription | `src/app/api/ai/transcribe/route.ts` | The audio file (≤ 25 MB) and the model name | Only the transcript page created by the user flow; the audio is not persisted by the route |

Context caps are enforced in the routes cited above. The request never includes
another workspace's content: routes resolve the workspace from the authenticated
user's access, and `resolveAiConfigForUser` refuses a foreign workspace provider
row (`src/lib/ai-provider.ts`).

## 3. Logging

**Guarantee:** no prompt, completion, message array, audio or transcript is
written to application logs by default.

**Enforcement:**

- `src/lib/ai-boundary.ts` owns the only AI logging primitive,
  `logAiDiagnostic(event, fields)`.
- Before writing, `sanitizeAiDiagnostic` removes every payload-shaped field
  (`prompt`, `messages`, `body`, `answer`, `completion`, `response`, `text`,
  `content`, `input`, `output`, `audio`, `transcript`) and every non-primitive
  value. Diagnostics such as `status`, `code`, `workspaceId`, `provider`,
  `model` and `durationMs` are kept.
- Provider failure logs (`logProviderFailure`, `transportFailure` in
  `src/lib/ai-provider.ts`) use that sink. They carry the upstream status, a
  stable code and the call attribution — never the provider body, never the
  endpoint and never the key.
- Prompt/response logging requires the explicit `AI_LOG_PROMPTS=true` operator
  opt-in. The transport itself does not pass payloads even when that flag is
  set.
- `src/lib/ai-boundary.test.ts` is a static gate: it fails the build if an AI
  source file starts calling `console.log`, passes a payload-shaped value to a
  console/logger call, or mentions a known analytics host.

Operational logs from the web framework, reverse proxy or hosting platform are
outside this repository; operators who need end-to-end no-log guarantees should
disable request-body logging at that layer as well.

## 4. Training and telemetry

**Guarantee:** Jarvis does not train on workspace content and does not forward it
to analytics or telemetry. The only outbound AI calls are the model calls the
user's action triggered.

**Enforcement:**

- `AI_BOUNDARY_POLICY.providerTraining` and `.telemetryForwarding` are `false`
  (`src/lib/ai-boundary.ts`).
- There is no analytics import or call in the AI transport: `chatComplete`,
  `chatCompleteStream` and `listProviderModels` call the configured `baseUrl`
  (and its catalogue URL) and nothing else.
- A provider that an operator declares as training on submitted content
  (`AI_PROVIDER_TRAINS_ON_DATA=true`) is refused by
  `assertAiDataBoundary` unless the operator also sets
  `AI_ALLOW_PROVIDER_TRAINING=true`. The guard runs before request bodies are
  serialised in both transports.
- A static test rejects analytics/telemetry hosts in the AI source paths.

What a third-party provider does with a request *after* it receives it is
governed by that provider's terms, not by Jarvis. Choosing a provider — and its
data-processing terms — is the workspace admin's decision. This is exactly why
the local option exists.

## 5. Endpoint location

`classifyAiBaseUrl` in `src/lib/ai-providers.ts` classifies the effective endpoint.
A loopback or supported private endpoint may run without a provider key.
`aiProcessingScope` and `localOnlyProcessingGuaranteed` in
`src/lib/ai-boundary.ts` derive their results from that classification.

The server calls the configured endpoint directly. A private endpoint can be a
proxy for a remote service. Host classification cannot verify its physical
location, logging, training policy or upstream connections. Check the provider
and network configuration separately if processing must remain on one device.
There is no independent workspace switch enforcing offline inference.

## 6. Keys

- Remote providers require an API key; enabling a remote provider without one is
  refused by `saveAiProviderAction` and by `testAiProviderAction`.
- Local providers may be keyless. No placeholder key is invented: the transport
  omits the `Authorization` header entirely (`providerRequestHeaders`).
- Keys are encrypted with AES-256-GCM (`src/lib/secrets.ts`) before storage and
  are never returned to the browser. The settings summary exposes only
  `hasKey` / a mask.
- A stored key is preserved for the same provider on the same side of the
  local/remote boundary. Switching provider, or moving between local and remote,
  drops the old key rather than sending it to a different endpoint.
- Endpoint URLs are validated before storage: only absolute `http(s)`, no
  embedded username/password, no key/token in the query string, and plain
  `http:` only for loopback/private hosts.

## 7. Retention

- Conversation messages persist because they are the user's workspace data; an
  admin can delete them through the normal workspace data controls.
- AI diagnostics are process logs (metadata only) and follow the deployment's
  log retention.
- Provider failure bodies are not retained at all — they are reduced to a status
  and a code.
- Transcription audio is held in the request only for the duration of the
  upstream call and is not written to storage by the route.
- Jarvis adds no prompt library, cache or vector store that duplicates workspace
  content for model use; retrieval stays lexical over the workspace's own
  pages.

## 8. Verification

Run the targeted suite:

```bash
npx vitest run \
  src/lib/ai-boundary.test.ts \
  src/lib/ai-provider.boundary.test.ts \
  src/lib/ai-providers.endpoint.test.ts \
  src/lib/ai-provider.local.test.ts \
  src/server/actions/ai-settings.local.test.ts
```

The tests cover:

- keyless local save, test and enable;
- the remote key requirement;
- endpoint scheme/credential/plain-http validation;
- workspace → env precedence for local and remote readiness;
- payload-field stripping, training refusal and the static no-logging /
  no-telemetry gate.

`npm run typecheck` covers the compile-time surface.

## 9. Known limits

1. **No persisted local-only switch.** Section 5 describes the limits of host classification.
2. **Third-party provider retention/training terms are outside Jarvis.** Verify the
   entire request path when content must stay on the network.
3. **Operator infrastructure logs** (proxy, platform, APM) can still capture
   request metadata unless the operator configures them. Jarvis does not add
   body logging, but it cannot remove someone else's.
4. **Usage/budget accounting is in-process** (`src/lib/ai-cost.ts`) until a
   durable usage table lands; that is a cost control, not a data-boundary
   control.
5. **BYO-key means the workspace supplies the credential.** Jarvis never ships a
   shared inference key, so a provider cannot attribute traffic to a Jarvis
   account.
