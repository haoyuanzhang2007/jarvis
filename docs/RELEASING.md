# Releasing Jarvis for macOS

1. Choose a Jarvis version and update npm, Cargo, Tauri, the server fallback, citation metadata and change log. Keep the application identifier stable.
2. Run the [contributor checks](../.github/CONTRIBUTING.md) in a clean checkout. Run `npm run check:secrets:history` on the Jarvis branch and check the archive contents for local files.
3. Follow the [macOS build guide](MACOS_DEVELOPMENT.md). Check the minimum OS of the packaged runtime as well as the shell. Confirm the app, background helper and embedded server are present.
4. Sign the final bundle and check it with `codesign --verify --deep --strict --verbose=2 Jarvis.app`. State the signing and notarization status on the download page. Package the app with `ditto -c -k --keepParent Jarvis.app Jarvis-VERSION-macOS-arm64.zip`.
5. Extract into a fresh directory and verify the signature again. Test first launch with empty storage, check the workspace and confirm a saved change survives reopening. Avoid the maintainer’s live database.
6. Tag the reviewed commit as `vVERSION`. Generate `SHA256SUMS` with `shasum -a 256 Jarvis-VERSION-macOS-arm64.zip > SHA256SUMS`. Attach the ZIP and manifest to a GitHub release. Check the tag, asset sizes and downloaded checksum before announcing it.

The site and cross-platform packaging workflows are manual. Publishing a macOS tag should never publish a container image or untested builds for other platforms.
