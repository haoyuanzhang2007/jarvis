# Jarvis release notes

## Unreleased

- Select individual list items or multiple blocks from the page margin. Use ⌘ ⇧ click to add or remove items, then drag the group by any selected handle. Keep the selection after moving and restore each action with Undo.
- Keep unconfirmed Chinese input inside the title field. Save confirmed text after a pause and protect mixed selections containing rich blocks during composition.
- Show the host and address while a bookmark is loading. Keep keyboard focus after moving empty PDF, map, synced page and database pickers.
- Prepare the local Codex connection after a committed edit. Show connection timing, public progress, available summaries and tool activity, including quick page reads. Respect Reduce Motion.
- Update js-yaml to 4.3.3 and zbus to 5.19.3. Run type checking, linting and the full test suite as separate CI steps.

## [1.5.1](https://github.com/haoyuanzhang2007/jarvis/releases/tag/v1.5.1) · 2026-12-30

- Validate OneDrive parent links and shelf destinations inside the write transaction. Reject links across workspaces and self-references.
- Report failed saves and database requests without automatically retrying writes.
- Render progress equations through the assistant math component and update the locked zbus dependency to 5.19.2.

## [1.5.0 · J173](https://github.com/haoyuanzhang2007/jarvis/releases/tag/macos-v1.5.0-J173) · 2026-12-30

- Drag one or more blocks with a live preview, an insertion line and persistent selection.
- Save articles and shared conversations to the shelf and search their contents.
- Sync a workspace with [OneDrive](ONEDRIVE.md) or configure a [Cloud Agent](CLOUD_AGENT.md).
- Load long documents in sections and export PDFs with bundled CJK fonts.

## [1.0.0](https://github.com/haoyuanzhang2007/jarvis/releases/tag/v1.0.0) · 2026-12-27

First stable Jarvis release for Apple Silicon Macs. Jarvis starts its own version history here. [Noema](https://github.com/Guembri01/noema) is the upstream project.

### Workspace

- Start in a personal workspace with a guided introduction, a block editor, nested pages and linked database records.
- Collect bookmarks and files alongside notes. Find them with workspace search, inspect page history and revisit selected passages with comments.
- Organize a project with table, board, calendar, timeline, gallery and map views. Write equations inline or work with a full LaTeX document.

### Assistant and meetings

- Ask questions about permitted pages, selections and attachments using a configured Codex session. Review sources and changes in the conversation.
- Import a transcript, or use Apple speech recognition on a supported Mac. Prepare a summary and follow-up tasks with optional AI.

### Distribution and compatibility

- Bundled Node.js runtime and embedded PGlite database. No separate server installation or Jarvis account required.
- Apple Silicon, macOS 13.5 or later. Native transcription requires macOS 26 or later and compatible language resources. Full XeLaTeX compilation requires a separate TeX installation.
- Ad hoc signature only. No Apple Developer ID, notarization, automatic updates or built-in cross-device sync in this release.
- Existing local builds use the same data directory. Quit Jarvis and back it up before replacing a build.
