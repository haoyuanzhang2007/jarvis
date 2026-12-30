# OneDrive sync on Mac, Windows, iPhone and iPad

[简体中文](ONEDRIVE.zh-CN.md) · [Documentation](README.md)

## First connection

Open **Settings → Workspace → OneDrive sync**. Sync is off by default and only the local owner can enable it for the current workspace. Test with an empty or nonsensitive workspace on two devices first. Keep an independent backup of important data.

1. If you already use OneDrive, choose your personal or school folder. If it is missing, finish setting up OneDrive and reopen Settings. Jarvis detects folders under `~/Library/CloudStorage` on macOS. On Windows it reads the current user’s OneDrive environment variables and registered personal or organization folders. Short IDs distinguish identical names.
2. On the first computer, choose **Start sync**. Store the recovery code separately in a password manager, confirm and enable sync. The code decrypts the entire workspace. Keep it out of sync folders, screenshots and logs.
3. Click the cloud at the top right of a page to see the last check, each device’s latest write and sync status. A write to the sync folder confirms local readiness only. Check the OneDrive menu bar or tray icon for upload completion before switching devices.
4. On the second computer, use the same account and connection method. Wait for OneDrive to download the files. Open the receiving workspace, preferably an empty one. Choose **Connect existing workspace**, paste the recovery code and preview the workspace. Check the local name, page count and latest remote version before merging. Page IDs persist, so a database on one computer cannot import the same pages into two workspaces. Repeat the preview if the remote version changes.
5. Edit a paragraph on each device and verify both directions. For overlapping changes to one paragraph, choose which version to keep in Settings. Disconnecting removes the local connection settings and leaves content on both sides. Reconnecting requires the original code.

### Direct Microsoft account access

The Microsoft account option uses a separate Graph app folder. It is independent of the local sync folder. Use the same application ID, account and recovery code on each new device.

Register a multitenant app in [Microsoft Entra](https://entra.microsoft.com/) that supports the intended accounts. Allow personal Microsoft accounts if needed. Enable public client flows and add the delegated Microsoft Graph permission `Files.ReadWrite.AppFolder`. Enter the application (client) ID in Jarvis and authorize on Microsoft's sign-in page. Jarvis needs neither a password nor a client secret. Organization policies may restrict authorization. See [app folders](https://learn.microsoft.com/en-us/graph/onedrive-sharepoint-appfolder) and [device code sign-in](https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-device-code).

Cloud confirmation means Graph accepted a write or verified the latest marker. Offline devices catch up when online. Local disconnection clears the saved Jarvis connection. Revoke authorization separately in your Microsoft account.

## Scope and recovery

- Sync covers the page tree, text, embedded X content and meeting transcripts, database properties and views, bookmarks, comments and local attachments referenced by pages. External URLs stay links. Sensitive material typed into a page or included in an attachment enters the encrypted package.
- Exclusions include Codex and service credentials, chat history, device preferences, automation state, collaboration permissions, trash history and local database files. Incoming comments cannot trigger Codex tasks.
- Sync runs while the workspace is open. You can edit offline. Jarvis checks on reopening, returning to the foreground, reconnecting and saving. Pause, resume or sync immediately in Settings. Pausing Jarvis leaves OneDrive free to transfer files already written.
- A normal remote deletion moves the local page to Trash. Jarvis saves local history before replacing an existing title or body. Missing cloud directories or device markers, damaged content and history rollback stop affected versions. Check your account and OneDrive status, wait for downloads and retry. Leave objects inside `Jarvis-…` untouched.
- Deletions propagate both ways. Maintain independent backups. If you lose the code, retain a computer that still opens your data and export it locally first. The cloud cannot recover the code.

## Implementation and limits

`src/lib/drive` defines shared records, version graphs and merge rules. Desktop encryption, transport and commits live in `src/server/onedrive`. In the mobile project, Swift in `ios/Jarvis` handles encryption, files and Graph. `ios/Mobile/sync.ts` commits merged records and sync position together. `src/app/api/desktop/onedrive` checks platform, local origin and ownership. `src/components/onedrive` provides scheduling, title-bar status and settings. No database migration is required.

- A random 256-bit recovery key, AES-GCM and keyed object names protect content. The cloud can see sizes, counts and modification times. Each device publishes an encrypted version pointer last. Older versions reference immutable packages. A local key encrypts connection settings under `LATENT_DATA_DIR/onedrive`, alongside a rebuildable encrypted cache. Never sync the entire app data directory or copy connection settings between computers.
- Saved local data supplies offline changes. Merges retain the common ancestor and compare fields and stable block IDs. Missing shared history, references that cannot be restored and conflict copies block writes. Attachments are deduplicated in 4 MiB chunks. Retries check confirmed chunk versions. Publication waits for a complete, verified write.
- Commits cover the workspace. One missing required attachment delays the commit. Limits are 32 MiB per version index or decompressed package, 8,192 chunks per attachment, 128 device markers per workspace and 5,000 versions per ancestor search. Reconnection creates a new marker, so the count can include older connections. Monitor storage because cloud history is retained.
- Desktop sync supports macOS and Windows x64. iOS and iPadOS sync in the foreground. Separate iCloud backup, QR pairing and background sync with the app closed are outside this scope.

### Verification

From the source root, run `node_modules/.bin/vitest run --maxWorkers=1 src/server/onedrive`. Tests use two temporary PGlite databases, isolated simulated OneDrive folders and mock Graph responses. Live checks require a dedicated test account or user authorization. Verify initial upload, offline conflicts, undo and attachment recovery on another computer.
