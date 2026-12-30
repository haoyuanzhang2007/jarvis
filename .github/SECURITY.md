# Reporting security issues

For Jarvis desktop and this repository, contact the [Jarvis maintainer](https://github.com/haoyuanzhang2007) privately if a contact method is listed. If none is available, open a [minimal issue](https://github.com/haoyuanzhang2007/jarvis/issues/new) asking for a private contact channel. Leave technical details out of the public issue.

Once a private channel is available, include the version, platform, impact and steps using synthetic data. Do not send real notes, databases, API keys, tokens, raw logs or unredacted screenshots.

## Desktop boundaries

- The local workspace assumes a trusted user session. Keep its service bound to loopback. Other software on the same computer may be able to reach it.
- Back up the entire application data directory while Jarvis is closed. Restrict access to both the original and the backup.
- AI requests, web search and bookmark previews can send content to external services. Review [data boundaries](../docs/AI-BOUNDARIES.md) before using confidential material.
- The v1.0.0 archive is ad hoc signed. A matching SHA-256 digest checks the bytes against the release manifest. It does not establish an Apple-verified publisher identity.
