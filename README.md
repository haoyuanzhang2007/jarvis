<h1 align="center">
  <img src="assets/readme/jarvis.gif" width="56" height="56" align="middle" alt="">
  Jarvis
</h1>

<p align="center"><strong>A local-first text editor for macOS with a built-in AI assistant.</strong><br>Ask Jarvis to draft paragraphs, refine your writing, explain your notes, and organize your knowledge.</p>

<p align="center">
  <a href="https://github.com/haoyuanzhang2007/jarvis/releases/download/v1.5.1/Jarvis-1.5.1-macOS-arm64.zip"><strong>Download ↓</strong></a> ·
  <a href="docs/README.md">Docs</a> ·
  <a href="docs/CHANGELOG.md">Changelog</a> ·
  <a href="README.zh-CN.md">简体中文</a>
</p>

<table>
  <tr>
    <td width="50%" valign="top">
      <a href="assets/readme/writing-en-light.gif"><picture>
        <source media="(prefers-color-scheme: dark)" srcset="assets/readme/writing-en-dark.gif">
        <img width="100%" src="assets/readme/writing-en-light.gif" alt="Ask Jarvis to draft an introduction from three outline points, then copy the paragraph into the editor.">
      </picture></a><br>
      <strong>Draft with Jarvis</strong><br>
      Turn a rough outline into an opening paragraph you can edit on the page.
    </td>
    <td width="50%" valign="top">
      <a href="assets/readme/comment-en-light.gif"><picture>
        <source media="(prefers-color-scheme: dark)" srcset="assets/readme/comment-en-dark.gif">
        <img width="100%" src="assets/readme/comment-en-light.gif" alt="Select text, press ⌘ ⇧ M and mention @jarvis. Review the changes in place.">
      </picture></a><br>
      <strong>Inline edits</strong><br>
      Mention <code>@jarvis</code> in a comment to revise text and review the diff.
    </td>
  </tr>
</table>

Connect Codex in Settings to ask about pages or attachments. To edit a passage, select it and press <kbd>⌘ ⇧ M</kbd> to comment. You can review sources and undo edits in the thread.

## Write and organize

Pages and attachments live on your Mac. You can write, search and manage records offline. Jarvis draws inspiration from Notion’s editing and database workflows while maintaining its own implementation and identity. [Independent project notice](#notice)

<table>
  <tr>
    <td width="50%" valign="top">
      <a href="assets/readme/editor-en-light.gif"><picture>
        <source media="(prefers-color-scheme: dark)" srcset="assets/readme/editor-en-dark.gif">
        <img width="100%" src="assets/readme/editor-en-light.gif" alt="Type / to insert a to-do block, then check it off.">
      </picture></a><br>
      <strong>Block editor</strong><br>
      Type <code>/</code> to insert a block. Drag blocks into columns and nest pages to organize your notes.
    </td>
    <td width="50%" valign="top">
      <a href="assets/readme/views-en-light.gif"><picture>
        <source media="(prefers-color-scheme: dark)" srcset="assets/readme/views-en-dark.gif">
        <img width="100%" src="assets/readme/views-en-light.gif" alt="Switch between board, table, list and gallery views.">
      </picture></a><br>
      <strong>Database views</strong><br>
      Switch between a table, board, list or gallery without copying records. Open any record as a page.
    </td>
  </tr>
</table>

- **Technical writing.** Mix code and equations with [interactive diagrams](docs/INTERACTIVE_CONTENT.md). Compile [LaTeX documents](docs/LOCAL_LATEX.md) locally.
- **Data analysis.** View records on a calendar, timeline or map. Filter and group by field, then select a chart segment to inspect the underlying records.

## Find and export

Preview search results, follow backlinks and check a page’s history before exporting a copy.

<table>
  <tr>
    <td width="50%" valign="top">
      <a href="assets/readme/search-en-light.gif"><picture>
        <source media="(prefers-color-scheme: dark)" srcset="assets/readme/search-en-dark.gif">
        <img width="100%" src="assets/readme/search-en-light.gif" alt="Press ⌘ K to search, preview and open a page.">
      </picture></a><br>
      <strong>Quick search</strong><br>
      Press <kbd>⌘ K</kbd> to search the workspace. Preview a result before opening the page.
    </td>
    <td width="50%" valign="top">
      <a href="assets/readme/export-en-light.gif"><picture>
        <source media="(prefers-color-scheme: dark)" srcset="assets/readme/export-en-dark.gif">
        <img width="100%" src="assets/readme/export-en-light.gif" alt="Choose a format and download the page as HTML.">
      </picture></a><br>
      <strong>Page export</strong><br>
      Export pages as Markdown, HTML, JSON or PDF. Choose whether to include subpages.
    </td>
  </tr>
</table>

## Research and meetings

<table>
  <tr>
    <td width="50%" valign="top">
      <a href="assets/readme/clips-en-light.gif"><picture>
        <source media="(prefers-color-scheme: dark)" srcset="assets/readme/clips-en-dark.gif">
        <img width="100%" src="assets/readme/clips-en-light.gif" alt="Save OpenAI’s X post about GPT-6.3 Astra, add a note, then open the local page to see the note as a comment.">
      </picture></a><br>
      <strong>Library</strong><br>
      Keep articles and X posts that matter to you on your Mac. Note why you saved them, then find them by text, author or note.
    </td>
    <td width="50%" valign="top">
      <a href="assets/readme/meetings-en-light.gif"><picture>
        <source media="(prefers-color-scheme: dark)" srcset="assets/readme/meetings-en-dark.gif">
        <img width="100%" src="assets/readme/meetings-en-light.gif" alt="Start transcription and watch timestamped lines appear for Mac audio and the microphone. Stop to keep the transcript.">
      </picture></a><br>
      <strong>Meeting notes</strong><br>
      Import a transcript or transcribe audio live on your Mac. Connect Codex to turn the discussion into action items.
    </td>
  </tr>
</table>

- **ChatGPT imports.** Paste a conversation or shared link, or load an export file. Preview code, tables and equations before saving.
- [On-device transcription](docs/LOCAL_TRANSCRIPTION.md) requires macOS 26 or later and the appropriate language resources.

## Install on macOS

<p align="center">
  <a href="https://github.com/haoyuanzhang2007/jarvis/releases/download/v1.5.1/Jarvis-1.5.1-macOS-arm64.zip"><img src="assets/readme/mac-en-f395f27d.svg" width="216" height="46" alt="Download for Mac (ZIP)"></a><br>
  <a href="https://github.com/haoyuanzhang2007/jarvis/releases/tag/v1.5.1">v1.5.1</a> &nbsp;·&nbsp; Apple Silicon &nbsp;·&nbsp; macOS 13.5+
</p>

Unzip the file and drag **Jarvis.app** into **Applications**. Before upgrading, quit Jarvis and back up your workspace.

**First launch.** macOS may block this ad hoc build. It lacks a Developer ID signature and Apple notarization.

## Data and privacy

- **On your Mac.** Jarvis stores your database and attachments locally. No separate server is required.
- **Sync.** [OneDrive](docs/ONEDRIVE.md) is off by default. Deletions sync too, so keep an independent backup.
- **Online.** Web clips and link previews contact the original site. Codex sends relevant context to OpenAI.

<details>
<summary>Web search and AI data sharing</summary>

Codex requests count against your account quota. Web search is on by default in chat. Click the globe in the chat input to turn it off. Review [AI data boundaries](docs/AI-BOUNDARIES.md) before enabling automatic summaries or a [cloud agent](docs/CLOUD_AGENT.md).

</details>

## Build from source

Jarvis Dev uses a separate app identifier and database. Install Node.js 24, stable Rust, Xcode Command Line Tools, and PostgreSQL 18 command-line tools. Follow the [macOS setup guide](docs/MACOS_DEVELOPMENT.md) to configure your environment.

<details>
<summary>Run Jarvis Dev from source</summary>

```sh
git clone https://github.com/haoyuanzhang2007/jarvis.git
cd jarvis
npm ci
npm install --prefix "$HOME/.local/share/latent-tools" @tauri-apps/cli@2.13.1
export PATH="$HOME/.local/share/latent-tools/node_modules/.bin:$PATH"
npm run desktop:icons
npm run desktop:dev
```

</details>

[Contributing](.github/CONTRIBUTING.md) · [Report an issue](https://github.com/haoyuanzhang2007/jarvis/issues/new/choose) · [Security](.github/SECURITY.md) · [MIT license](LICENSE)

## Notice

Jarvis is maintained by [@haoyuanzhang2007](https://github.com/haoyuanzhang2007) and builds on [Noema](https://github.com/Guembri01/noema/tree/2a0bc234281426b6da471ca4a2fff6232d9dbf97) by Bilel Guembri and Wissal Ben Othmen. See [authors and contributors](docs/AUTHORS.md).

**Notion is a trademark of its respective owner.** Jarvis is an independent project with no affiliation, sponsorship, or endorsement from Notion. Its Notion-style interactions are based on publicly observable behavior. Jarvis uses no Notion source code or brand assets.
