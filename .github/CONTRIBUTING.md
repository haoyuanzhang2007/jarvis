# Contributing to Jarvis

Jarvis targets the local macOS workspace. Start with the [macOS guide](../docs/MACOS_DEVELOPMENT.md) and use Jarvis Dev with disposable data. Leave the installed app, its data directory and any other local servers alone.

Please follow the [code of conduct](CODE_OF_CONDUCT.md).

## Before opening a pull request

1. Describe the problem and the changes a user will see. Include a small reproduction with invented data for bug fixes.
2. Keep changes focused. Add a regression test for logic and a migration for schema changes. Preserve previous migrations and test both PostgreSQL and PGlite when changing data access.
3. Run the checks below. Generate desktop icons and prepare the payload before Rust tests on a clean checkout.
4. For desktop changes, check the actual window and a restart. Redact screenshots and use sample documents.

```sh
npm run check:release
npm run check:secrets
npm run typecheck
npm run lint -- --quiet
npm test -- --maxWorkers=4
(cd src-tauri && cargo test --locked --lib)
```

The optional local hook runs the metadata and secret checks. Enable it per clone with `git config core.hooksPath .githooks`. The checks are also defined in [the CI workflow](../.github/workflows/ci.yml).

Keep credentials, personal notes, attachments, local databases and generated builds out of Git. Use the [security policy](SECURITY.md) for sensitive reports. Contributions are covered by the [MIT license](../LICENSE).
