# Jarvis documentation

[简体中文](README.zh-CN.md) · [Project overview](../README.md) · [Release history](../CHANGELOG.md)

## Jarvis for macOS

- [Choose a model for each task](AUTO_ROUTING.md)
- [Set up a cloud agent](CLOUD_AGENT.md)
- [Transcribe meetings and generate summaries](LOCAL_TRANSCRIPTION.md)
- [Write and compile LaTeX locally](LOCAL_LATEX.md)
- [Create interactive charts and import ChatGPT conversations](INTERACTIVE_CONTENT.md)
- [Sync and recover a workspace with OneDrive](ONEDRIVE.md)
- [Run, test and build Jarvis on macOS](MACOS_DEVELOPMENT.md)

[AI data boundaries](AI-BOUNDARIES.md) · [Release checklist](RELEASING.md)

## Technical reference

These engineering references include material inherited from Noema. Historical screenshots, hosted deployments and other platforms may differ from the current Jarvis release for Mac.

## Understand the product

| Document | What it answers |
| --- | --- |
| [`FEATURE_MATRIX.md`](./FEATURE_MATRIX.md) | The exhaustive inventory of the product surface — 563 rows, each with an implementation status and a note. The source of truth for "does it do X?" |
| [`GALLERY.md`](./GALLERY.md) | Every screen, captured from the seeded demo workspace by `npm run screenshots` — generated, so a surface that changes takes its screenshot with it. |
| [`MISSING_FEATURES.md`](./MISSING_FEATURES.md) | Generated from the matrix: every row that is partial or out of scope, with a priority shortlist. Regenerate with `npm run docs:gaps`. |
| [`ROADMAP.md`](./ROADMAP.md) | What comes next, ordered by dependency and impact, with every item mapped to matrix rows. |
| [`GLOSSARY.md`](./GLOSSARY.md) | One word per idea. The vocabulary shared by interface copy, code, schema, docs and tests. |

## Understand the system

| Document | What it answers |
| --- | --- |
| [`ARCHITECTURE.md`](./ARCHITECTURE.md) | How it is built: server-first Next.js 15, Prisma and PostgreSQL, and pages all the way down. |
| [`DESIGN_SYSTEM.md`](./DESIGN_SYSTEM.md) | How it looks and moves: tokens, spacing, motion — and the rules the checks enforce. |
| [`api-reference.md`](./api-reference.md) | Every REST route: method, path, authentication, request and response, and errors. |
| [`DESKTOP.md`](./DESKTOP.md) | The installable build: packaging, the embedded database, the port model, and how an install is verified. |
| [`DOCKER.md`](./DOCKER.md) | The published container image: pull, configure, migrate, verify signatures, and harden a deployment. |
| [`OPERATIONS.md`](./OPERATIONS.md) | Running it: migrations, backups, search setup, environment variables, troubleshooting. |
| [`PERFORMANCE.md`](./PERFORMANCE.md) | The service-level targets, and how each one is validated. |

## Understand the quality

| Document | What it answers |
| --- | --- |
| [`TEST_PLAN.md`](./TEST_PLAN.md) | The test matrix, and what has to be proven before a feature is called done. |
| [`FRONTEND_PLAN.md`](./FRONTEND_PLAN.md) | The interface work list: what is smooth, what needs polish, what is missing. |

## Design specs

[`specs/`](./specs/) holds the design documents for the large builds — realtime
collaboration, SSO, relations and rollups, the AI surface, automations, search,
navigation, version history, and the engineering hardening plan. Each states the
problem, numbered requirements, the data model, the contracts, the test strategy
and the open questions.

## Where the evidence lives

- `npm run check:matrix` recounts the status summary in `FEATURE_MATRIX.md`.
- `npm run docs:gaps` regenerates `MISSING_FEATURES.md` from the matrix.
- `npm run audit` writes the static coherence inventory to `_audit-raw.json`.
- `npm run check:coherence` is the gate those two feed.
