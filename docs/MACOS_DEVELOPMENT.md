# Jarvis · macOS development guide

[简体中文](MACOS_DEVELOPMENT.zh-CN.md) · [Documentation](README.md)

## Run from source

Install Node.js 24, npm, stable Rust, Xcode Command Line Tools and PostgreSQL 18 command-line utilities. Check that `cargo`, `initdb`, `pg_ctl`, `createdb` and `psql` are on PATH. Run these commands from the repository root with the local Tauri CLI.

```zsh
npm ci
npm install --prefix "$HOME/.local/share/latent-tools" @tauri-apps/cli@2.13.1
export PATH="$HOME/.local/share/latent-tools/node_modules/.bin:$PATH"
npm run desktop:icons
npm run desktop:dev
```

Standalone checkouts without the outer toolchain keep the development environment under `~/Library/Application Support/app.latent.desktop.dev/launcher/`. You can start without a release build or production database. Make sure every new shell can find the Tauri CLI on PATH.

| Action | Run from the repository root |
| --- | --- |
| Start | `npm run desktop:dev` |
| Status | `npm run desktop:dev:status` |
| Stop | `npm run desktop:dev:stop` |

Keep the launch terminal open and check status from another terminal. Press ⌘Q to quit Jarvis Dev. The red close button hides the window.

### Opening documents and settings for the first time

The development server compiles routes on demand. After showing the workspace it prepares the document and settings dialogs in sequence. Expect local HEAD requests to `/w/~/~` and `/w/~/settings`. These placeholder routes contain no user notes. Opening a document still checks permissions and reads current content. The first compilation may delay a click. See the desktop performance notes for response tests.

## Development and verification

- **Pages and interactions.** Edit `src/app`, `src/components` or CSS and watch the window after saving. React Fast Refresh usually preserves component state. Mixed exports, server modules, layouts and configuration changes can cause a full reload. Wait for Saved before navigating or restarting.
- **Native features.** Changes to `src-tauri/src/*.rs` trigger incremental Tauri compilation and reopen the window. Verify menus, shortcuts, title bar and dragging in the window marked **Jarvis Dev** on the right of the tab bar. The macOS window controls share a row with tabs. Drag any empty space, including the gap between the sidebar toggle and inbox, to move the window. Double-click empty space to zoom or restore. Buttons, tabs and the sidebar divider retain their actions. Zoom in with `⌘+` or `⌘=`, out with `⌘-` and reset with `⌘0`. Toggle full screen with `⌃⌘F` and find on the page with `⌘F`. Development hides the floating Next.js indicator while keeping build errors visible. Browser checks cover layout only.
- **Database.** The launcher runs only `prisma migrate deploy`. Generate, review and retain additive migrations in an isolated development database. Run `npm run` to list scripts and restart after updating the client. Never run `db push`, `migrate reset` or seeds on a production workspace. Use PostgreSQL tools for development backups. Embedded database restart and backup menus are disabled in development.
- **Packaged behavior.** Test the macOS helper, embedded PGlite, startup handshake, shutdown cleanup and installed resources separately. The development window runs none of these components.

Run `curl --noproxy '*' -fsS http://127.0.0.1:3200/api/health` and expect `{"ok":true,"db":"up"}`. Confirm that Home enters the workspace and opens a page. To check hot reload, temporarily change a label, observe the window without refreshing and restore the text. After a Rust change verify automatic reopening on port 3200.

## Code and data boundaries

| Item | Development | Installed release |
| --- | --- | --- |
| Identifier | `app.latent.desktop.dev` | `app.latent.desktop` |
| Service | `next dev --turbopack` at `127.0.0.1:3200` | Separate `jarvis-node` helper on a dynamic loopback port |
| Database | PostgreSQL at `127.0.0.1:55485`, database `latent_dev` | Embedded PGlite by default |
| Data | `~/Library/Application Support/app.latent.desktop.dev/launcher/` with database in `pg/` and attachments in `data/uploads/` | `~/Library/Application Support/app.latent.desktop/` |
| Build cache | `.next-dev/`, `src-tauri/target/debug/` | `.next/`, `src-tauri/target/release/` |

The [launcher](../scripts/desktop/dev.mjs) checks ports, prepares the development database, starts Next, waits for a healthy response and runs Tauri. The [development configuration](../src-tauri/tauri.dev.conf.json) overrides beforeDevCommand to avoid starting Next twice. Its window array specifies the macOS title bar and minimum dimensions.

The [native entry point](../src-tauri/src/lib.rs) keeps devUrl when both the development build and identifier match. The [Cargo runner](../scripts/desktop/run-jarvis-dev) places only the debug binary and icon in a temporary macOS app bundle so Tauri can monitor the process. Rust edits leave Next and Postgres running. Release builds use the background helper in the [macOS configuration](../src-tauri/tauri.macos.conf.json).

The [development URL](http://127.0.0.1:3200/) in a browser shares the development database. The legacy preview on port 3412 uses a separate database and build. Keep the login-free service local. The launcher generates secrets locally. Keep them out of source, terminal output, screenshots and commits.

### Web bookmarks

Paste a URL in an empty paragraph and choose Bookmark, or refresh the preview from an existing card’s menu. Desktop checks page write access before fetching the public page. Title and summary arrive first. Resized icons and covers are saved in the workspace. Ordinary links and reopening notes do not trigger bookmark parsing. The original URL remains clickable if login is required, access is denied or images are unavailable.

If the system returns only proxy placeholders in `198.18.0.0/15` for a public domain, desktop bookmarks request IPv4 addresses from [AliDNS](https://alidns.com/). The query includes only domain and record type. Returned addresses and redirects still require public address checks. Set `LATENT_BOOKMARK_DNS_FALLBACK=0` at launch to disable this fallback. See the bookmark regression tests for offline checks.

## Jarvis icons and chat animation

The app icon, editor and chat share the [avatar SVG paths](../src/components/brand/jarvis-mark.tsx). After editing them run `npm run desktop:icons` from the repository root to regenerate the launch screen, browser icons and desktop assets. The menu bar uses a transparent monochrome image and the Dock uses a padded color icon. App identifiers and data directories stay unchanged.

The lower-right, chat and welcome avatars breathe, turn and blink while idle. They think after a question, scan during tool calls, move their mouths during output and nod once on success. Stopping or failing restores idle state. The lower-right avatar still reflects tasks when chat closes. Reduce Motion keeps it still.

Expand chat activity to see public Codex progress, available reasoning summaries, tool names, targets, elapsed time and result counts. Summary availability depends on the model. Saved chats collapse activity by default. Click elapsed time to expand. See [data boundaries](AI-BOUNDARIES.md).

After a standalone build run `npm run desktop:benchmark -- --jarvis` and `npm run desktop:benchmark -- --jarvis --webkit`. Both intercept model requests and simulate events in disposable workspaces to check collapsing, expansion, animation, stopping, reduced motion, segmented summaries and history.

## Reopen after quitting

Quit with ⌘Q and reopen through the development launcher. It prepares services and compilation before the local service serves the [launch page](../src/app/api/desktop/launch/[file]/route.ts) in the window. The packaged app starts from the [bundled launch page](../src-tauri/dist/index.html) and waits for the embedded service handshake. Both animate only on first workspace entry. Restoring a hidden window from the Dock, reloading, opening pages and switching tabs skip replay.

The entry screen and workspace share [launch artwork](../src/components/brand/jarvis-launch.tsx) and [animation styles](../src-tauri/dist/launch.css). Run `npm run desktop:icons` after changing the avatar or artwork. Light and dark themes follow the app. Progress reflects the active step. Initial database setup, upgrades and development compilation may take longer.

Progress moves smoothly between stages. The final step waits for preloading and the home page or restored document to appear. Failure or timeout yields control for recovery and skips the ending. Once ready, the line becomes a note heading, paper unfolds, text and a task appear stroke by stroke and Jarvis nods as the task is checked. Click, type, touch or scroll to skip the roughly 820 ms ending. Reduce Motion retains progress and omits the ending. The animation creates no notes or tasks.

After a standalone build run `npm run desktop:benchmark -- --launch` and `npm run desktop:benchmark -- --launch --webkit` to simulate startup messages and check workspace handoff, retries, document restoration, skipping and reloads. Use a separate test bundle for PGlite, local readiness, quitting and reopening. See performance and verification records.

## First launch and onboarding

[Creating a local identity](../src/lib/local-workspace.ts) starts the [four-step guide](../src/components/local-guide/guide.tsx) in a new workspace. Only the current step persists for resuming after closing. Skipping, pressing Esc or finishing stops automatic display. Upgraded, imported and existing workspaces have a null progress field. Local owners can open the guide from the question mark at the bottom left of the sidebar. Page and settings deep links take priority.

- Save and continue submits the preferred name, workspace name and interface language. Appearance follows desktop theme settings. During initial setup only, language changes also update untouched starter notes created in the same transaction.
- Practice pages and comment demos run in memory and disappear on exit. Users initiate Codex checks. Model selection persists only after enabling. Manage existing AI configurations, including disabled ones, in Settings → Jarvis.
- On the last step Mac workspace owners can choose OneDrive sync to review activation, recovery codes, connecting another Mac and upload status. Opening sync settings still requires explicit activation. See [OneDrive on Mac](ONEDRIVE.md).
- The tour highlights visible controls. Finishing or exiting creates no pages. Writing a note creates a page. Opening meetings never starts recording automatically.

After a standalone build run these checks from the repository root. A disposable PGlite database tests first launch, English and Chinese switching, resume and replay, dragging, rewriting and undoing, the tour, reduced motion and navigation. Model requests are intercepted. Existing onboarding state stays intact.

```zsh
npm run desktop:benchmark -- --guide
npm run desktop:benchmark -- --guide --webkit
```

## Debugging and tests

See [local LaTeX](LOCAL_LATEX.md) for formulas, documents, offline dependencies and CLI preparation. Prepare common packages before running `npm run desktop:benchmark -- --latex` on Mac. Use an isolated workspace and block model requests.

Open a second terminal at the repository root with the same toolchain.

```zsh
npm test -- scripts/desktop src/lib/local-mode.test.ts --maxWorkers=4
node_modules/.bin/tsc -p tsconfig.dev.json --noEmit --incremental false
node_modules/.bin/eslint scripts/desktop/dev.mjs next.config.ts
(cd src-tauri && cargo test --locked --lib)
```

Run the full unit suite with `npm test -- --maxWorkers=4`. Some upstream end-to-end scripts expect login forms, demo accounts and a production server on port 3200. Check targets and fixtures first to protect the everyday development database.

| Symptom | First checks |
| --- | --- |
| Port busy | Run `npm run desktop:dev:status` and `lsof -nP -iTCP:3200 -iTCP:55485 -sTCP:LISTEN`. Stop only confirmed project instances. |
| Browser ready but no window | Check `~/Library/Application Support/app.latent.desktop.dev/launcher/logs/tauri.log`. Wait for the first Rust compilation. |
| HTML visual renderer unchanged or blank | Startup bundles `src/lib/visuals/frame-client.ts` and its imports. Response headers include the script digest. Run `npm run desktop:dev:stop` then `npm run desktop:dev` to update both. Editing HTML content in the workspace needs no restart. |
| Page error or saved edits missing | Check the window title, launch directory and `logs/next.log`. Confirm the development service is running. Restart fully after launcher, configuration or dependency changes. |
| Database connection or migration failure | Check the terminal and `logs/postgres.log`, PostgreSQL version and port. Preserve `pg/`, `pg.pass` and `auth.secret`. |
| Native events, menus or commands fail | Inspect `data/logs/jarvis.log` and `src-tauri/capabilities`. Preserve navigation and IPC permissions. After changing `tauri.dev.conf.json` or window capabilities, restart when idle and retest native commands. |
| No menu bar icon | Hidden by default. Enable Show Jarvis in menu bar under Settings → Preferences → Desktop app. Restore a closed window from the Dock. Test cold launch and reopening separately in development and release builds. |

## Build the macOS app

From the repository root, stop the development server first. The build creates a standalone Next.js service and packages local Node.js. Confirm that Node.js is a redistributable standalone runtime. The database address below is for build-time parsing only. Smoke tests use an empty temporary directory.

```zsh
npm run desktop:dev:stop
npm run desktop:icons
DATABASE_URL=postgresql://localhost:5432/jarvis_build tauri build --bundles app
npm run desktop:smoke:embedded
```

The app is at `src-tauri/target/release/bundle/macos/Jarvis.app`. Follow the [release checklist](RELEASING.md) before publishing. Building leaves the installed app unchanged.
