<p align="center"><img src="assets/icon.png" width="108" alt="Jarvis"></p>

<h1 align="center">Jarvis</h1>

<p align="center"><strong>J</strong>ot · <strong>A</strong>rchive · <strong>R</strong>etrieve · <strong>V</strong>isualize · <strong>I</strong>nterpret · <strong>S</strong>ynthesize</p>
<p align="center"><a href="README.md">中文</a> · <a href="https://github.com/haoyuanzhang2007/jarvis/releases/tag/v1.0.0">Download v1.0.0</a> · <a href="docs/README.md">Documentation</a> · <a href="CHANGELOG.md">Changelog</a> · <a href="LICENSE">MIT</a></p>

**Jarvis is a local-first personal knowledge workspace for Mac.** Keep notes, reference material, meetings and project plans together. Every database record opens as a document, so a single line in a reading list can grow into a complete research note.

![Setting up a Jarvis workspace on first launch](assets/welcome-en.png)

## From a question to a draft

| | Try it on a research project |
| --- | --- |
| **J**ot | Start a page with a question. Type `/` to add a heading, an equation or a task. |
| **A**rchive | Save a bookmark and file the paper and discussion notes under the project. |
| **R**etrieve | Press **⌘ K** to return to a passage, its comments and the page history. |
| **V**isualize | Compare sources in a table, track reading on a board and plan a draft on a timeline. |
| **I**nterpret | Select a claim, press **⌘ ⇧ M** and mention `@jarvis` to ask how the evidence supports it. |
| **S**ynthesize | Bring the evidence and your own judgment into a draft. Review changes and export your work. |

## Install

[**Jarvis 1.0.0 for Apple Silicon**](https://github.com/haoyuanzhang2007/jarvis/releases/download/v1.0.0/Jarvis-1.0.0-macOS-arm64.zip) · [SHA256SUMS](https://github.com/haoyuanzhang2007/jarvis/releases/download/v1.0.0/SHA256SUMS)

1. Use an Apple Silicon Mac with macOS 13.5 or later. Save both files together and run `shasum -a 256 -c SHA256SUMS`.
2. Unzip the archive, move **Jarvis.app** into Applications and open it. The app initializes a local database and offers a short tour.
3. Edit the Getting Started page. Notes and databases work without a Jarvis account or an external server.

> This build has an ad hoc signature. It has no Apple Developer ID signature or notarization. macOS may block it. Verify the source and checksum before opening, or [build from source](docs/MACOS_DEVELOPMENT.md).

The app includes Node.js and PGlite. Quit with **⌘ Q** and back up the entire `~/Library/Application Support/app.latent.desktop/` directory before replacing an earlier build, including local builds labeled 1.4.3. Updates are manual. Version 1.0.0 has no built-in cross-device sync.

## Optional tools and privacy

- Connect Codex in Settings to use the assistant. Relevant context goes to the model provider and counts against your account allowance. Review the [data boundaries](docs/AI-BOUNDARIES.md). Web search is enabled by default and can be switched off with the globe in the composer. Bookmark previews contact the linked site.
- Type `/meeting` to [take meeting notes](docs/LOCAL_TRANSCRIPTION.md). Apple transcription requires macOS 26 or later and supported language assets. You can also import TXT, Markdown, VTT or SRT. Review automatic summary settings before recording.
- Use `/equation` for inline math, `/latex` for a display equation and `/tex` for a document. Full XeLaTeX compilation needs a [local TeX installation](docs/LOCAL_LATEX.md).

## Development

Install Node.js 24, stable Rust, Xcode Command Line Tools, PostgreSQL 18 command-line tools and the Tauri CLI. Follow the [macOS setup guide](docs/MACOS_DEVELOPMENT.md) to put the tools on PATH.

```sh
git clone https://github.com/haoyuanzhang2007/jarvis.git
cd jarvis
npm ci
npm run desktop:dev
```

Jarvis Dev uses a separate database and identifier. Keep the local service bound to loopback. See [Contributing](CONTRIBUTING.md), [Issues](https://github.com/haoyuanzhang2007/jarvis/issues/new/choose) and [Security](SECURITY.md).

## Credits

Jarvis is maintained by [@haoyuanzhang2007](https://github.com/haoyuanzhang2007) and built on [Noema](https://github.com/Guembri01/noema/tree/2a0bc234281426b6da471ca4a2fff6232d9dbf97) by Bilel Guembri and Wissal Ben Othmen. See [authors and contributors](AUTHORS.md) and the [MIT license](LICENSE).
