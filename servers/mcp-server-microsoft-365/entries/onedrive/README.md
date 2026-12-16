# OneDrive

Use the [shared setup](../../README.md) and this folder's configuration and icon. Manually register slug `m365onedrive` with the Hub endpoint path field set to `/onedrive/mcp`. Connect one OneDrive for Business work account per user with delegated `Files.Read`. User consent may suffice. Verify tenant policy.

- `browse_onedrive`: List your OneDrive files. Use a returned folder ID to open a folder.
- `search_onedrive`: Search your own drive for matching items.
- `get_onedrive_item`: Get file or folder details by ID from browse_onedrive or search_onedrive.

- `read_onedrive_document`: Use an ID from browse_onedrive or search_onedrive. Read up to 20,000 untrusted characters from UTF-8 TXT, DOCX main paragraphs or PDF text (5 MiB max). No OCR, attachments, headers or footnotes. PDF order follows the file, not visual columns. Check notes for omissions. Continue with version and nextOffset as offset. See [document limits](../../README.md#document-reading).

Unsupported: writes, other apps, raw file downloads, remote items, unconfirmed default drives and personal accounts.

Graph v1.0: [identify one business drive](https://learn.microsoft.com/en-us/graph/api/drive-list?view=graph-rest-1.0), [children](https://learn.microsoft.com/en-us/graph/api/driveitem-list-children?view=graph-rest-1.0), [root search](https://learn.microsoft.com/en-us/graph/api/driveitem-search?view=graph-rest-1.0), [details](https://learn.microsoft.com/en-us/graph/api/driveitem-get?view=graph-rest-1.0). If Graph lists more than one business drive or signals more pages, confirm the [default drive](https://learn.microsoft.com/en-us/graph/api/drive-get?view=graph-rest-1.0) only after a business drive is visible. Missing ownership evidence fails closed. No raw file downloads or caller-supplied drive IDs. Items shared outward remain local.
