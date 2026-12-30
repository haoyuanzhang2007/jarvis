<p align="center">
  <img src="assets/icon.png" width="88" alt="Jarvis">
</p>

<h1 align="center">Jarvis</h1>

<p align="center">
  <strong>A local-first workspace for notes, databases and project boards on Mac.</strong><br>
  <sub><b>J</b>ot · <b>A</b>rchive · <b>R</b>etrieve · <b>V</b>isualize · <b>I</b>nterpret · <b>S</b>ynthesize</sub>
</p>

<p align="center">
  <a href="https://github.com/haoyuanzhang2007/jarvis/releases/tag/macos-v1.5.0-J173"><img alt="Jarvis 1.5.0" src="https://img.shields.io/badge/release-v1.5.0-227655"></a>
  <img alt="macOS 13.5 or later on Apple Silicon" src="https://img.shields.io/badge/macOS_13.5%2B-Apple_Silicon-30343b">
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-3866a3"></a>
</p>

<p align="center">
  <a href="https://github.com/haoyuanzhang2007/jarvis/releases/download/macos-v1.5.0-J173/Jarvis-1.5.0-J173-macOS-arm64.zip"><strong>Download for macOS ↓</strong></a> ·
  <a href="docs/README.md">Docs</a> ·
  <a href="CHANGELOG.md">Changelog</a> ·
  <a href="README.md">简体中文</a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/note-en-dark.png">
  <img width="100%" alt="Moon Hotel night shift notes in Jarvis with a guest question, a front desk reply and a handover checklist" src="assets/readme/note-en-light.png">
</picture>

## Every card opens as a page

It’s opening night at the Moon Hotel. The guest in 301 calls down to reception. “I booked a Moon View room. Why can I only see Earth?”

Jot that down in the night shift log, then add **Rename Moon View** to the opening checklist. Open the card to keep the guest’s words, a shortlist of names and a draft confirmation email together. The morning shift can see what’s left to do at a glance.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/board-en-dark.png">
  <img width="100%" alt="Moon Hotel board with Rename Moon View under To do, Zero-g taste test in progress and First shuttle ready" src="assets/readme/board-en-light.png">
</picture>

**The table, board and calendar share the same records.** Drag “Rename Moon View” to “Ready” and its status changes in the table too. Add a date to put the task on your calendar.

## Working in Jarvis

| To do this | Try this |
| --- | --- |
| Organize a page | Type `/` to add headings, tasks, images or equations. Nest reference material under a project and keep frequently used pages in Favorites. |
| Find a passage | Press **⌘ K** to search the workspace. Open the original page to read comments or revisit an earlier version. |
| Get a second draft | Connect Codex, select a passage and press **⌘ ⇧ M** to comment. Try “`@jarvis` Turn this into a reply to the guest. Keep the joke.” Review sources and edits in the conversation. |
| Take meeting notes | Type `/meeting` to import TXT, Markdown, VTT or SRT. [On-device transcription](docs/LOCAL_TRANSCRIPTION.md) requires macOS 26 or later and supported language assets. |
| Write technical documents | Use `/equation` for inline math, `/latex` for display math and `/tex` for a full document. Compiling with XeLaTeX requires a [local TeX installation](docs/LOCAL_LATEX.md). |

## Install on Mac

**Jarvis 1.5.0** runs on Apple Silicon Macs with macOS 13.5 or later. Notes and databases work offline without a Jarvis account or a separate server.

1. Save the [Jarvis ZIP](https://github.com/haoyuanzhang2007/jarvis/releases/download/macos-v1.5.0-J173/Jarvis-1.5.0-J173-macOS-arm64.zip) and [SHA256SUMS](https://github.com/haoyuanzhang2007/jarvis/releases/download/macos-v1.5.0-J173/SHA256SUMS) in the same folder. Run `shasum -a 256 -c SHA256SUMS` there and check for `OK`.
2. Unzip the archive, drag **Jarvis.app** into Applications and open it.
3. Choose your language and appearance in the [setup wizard](assets/welcome-en.png), then try the Getting Started page. The Moon Hotel is a sample project created for these screenshots.

> [!IMPORTANT]
> This build is ad hoc signed. It has no Apple Developer ID signature or notarization, so macOS may block it. Verify the source and checksum before opening, or [build from source](docs/MACOS_DEVELOPMENT.md).

## Data and privacy

<details>
<summary><strong>Where are my notes? How do I back up and update?</strong></summary>

Jarvis bundles Node.js and PGlite. Your workspace lives in `~/Library/Application Support/app.latent.desktop/`. Quit with **⌘ Q** and back up the entire directory, including the database and attachments.

Optional [OneDrive sync](docs/ONEDRIVE.md) is available. Install updates manually from [GitHub Releases](https://github.com/haoyuanzhang2007/jarvis/releases). Earlier local builds, including those labeled 1.4.3, use the same directory. Back it up before replacing the app.

</details>

<details>
<summary><strong>What connects to the internet?</strong></summary>

To use the optional assistant, connect Codex in Settings. Requests send relevant context to OpenAI and count against your account allowance. Web search is on by default in chat. Use the globe in the composer to turn it off. Bookmark previews contact the linked site.

Before working with sensitive material, check which sources the assistant can access and whether automatic meeting summaries are enabled. See [AI data boundaries](docs/AI-BOUNDARIES.md).

</details>

## Development and contributions

<details>
<summary><strong>Run Jarvis Dev from source</strong></summary>

Install Node.js 24, stable Rust, Xcode Command Line Tools and the PostgreSQL 18 command-line tools. Follow the [macOS development guide](docs/MACOS_DEVELOPMENT.md) to set up your PATH.

```sh
git clone https://github.com/haoyuanzhang2007/jarvis.git
cd jarvis
npm ci
npm install --prefix "$HOME/.local/share/latent-tools" @tauri-apps/cli@2.13.1
export PATH="$HOME/.local/share/latent-tools/node_modules/.bin:$PATH"
npm run desktop:icons
npm run desktop:dev
```

Jarvis Dev uses a separate app identifier and database. Keep the service bound to the loopback interface.

</details>

[Contributing](CONTRIBUTING.md) · [Report an issue](https://github.com/haoyuanzhang2007/jarvis/issues/new/choose) · [Security](SECURITY.md) · [MIT license](LICENSE)

Maintained by [@haoyuanzhang2007](https://github.com/haoyuanzhang2007). Jarvis builds on [Noema](https://github.com/Guembri01/noema/tree/2a0bc234281426b6da471ca4a2fff6232d9dbf97) by Bilel Guembri and Wissal Ben Othmen. Thanks to the [authors and contributors](AUTHORS.md). The sample note features [Earthrise](https://commons.wikimedia.org/wiki/File:NASA-Apollo8-Dec24-Earthrise.jpg), photographed by William Anders on Apollo 8 (NASA).
