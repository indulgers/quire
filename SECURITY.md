# Reporting a security issue

Use the repository's **Security → Report a vulnerability** form to contact the maintainers privately. If the form is unavailable, use a private contact channel listed on the repository owner's profile. Share the affected version, platform, impact and the minimum information needed to investigate. Keep live access keys, pairing codes, device tokens, keystores and private notebook contents out of reports.

## Protect a workspace

The first device uses the server's bootstrap key. Other devices claim single-use pairing codes that expire after five minutes. Treat a pairing link or QR code as an invitation until it expires. Revoke an individual device from the pairing screen to disconnect its sessions and block future API access. Existing local copies remain on that device.

Use HTTPS for a server reached across devices. Protect server logs, the SQLite volume, D1 and object-storage credentials as notebook data. The server can read synced contents. A backup needs both the metadata database and the corresponding attachments. Rotate exposed object-store credentials at the provider and revoke exposed device tokens in Quire.
