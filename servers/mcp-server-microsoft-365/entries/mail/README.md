# Outlook Mail

Use the [shared setup](../../README.md) and this folder's configuration and icon. Manually register slug `m365mail` with the Hub endpoint path field set to `/mail/mcp`. Connect one Exchange Online work account per user with delegated `Mail.Read`. Expect admin approval under Microsoft-managed defaults. Verify tenant policy.

- `list_mail_folders`: Show message and unread counts by top-level folder. Folder IDs are not used for mailbox search.
- `search_mail`: Find Outlook messages by keyword and return message summaries.
- `read_mail`: Read a message as plain text using its ID from search_mail.

Unsupported: writes, other apps, attachment downloads, HTML and other mailboxes.
