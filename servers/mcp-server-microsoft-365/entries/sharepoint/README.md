# SharePoint

Use the [shared setup](../../README.md) and this folder's configuration and icon. Manually register slug `m365sharepoint` with the Hub endpoint path field set to `/sharepoint/mcp`. Connect one SharePoint Online work account per user with delegated `Sites.Read.All`. Expect admin approval under Microsoft-managed defaults. Verify tenant policy.

- `search_sites`: Search for sites on your organization’s main SharePoint domain.
- `get_site`: Get site details using the siteId from search_sites.
- `list_site_libraries`: List libraries using siteId from search_sites. Optionally filter by name.
- `browse_sharepoint`: Browse files using siteId from search_sites and driveId from list_site_libraries. Pass a returned folder ID to open it.
- `search_sharepoint`: Find files using siteId from search_sites and driveId from list_site_libraries.

- `read_sharepoint_document`: Use IDs from browse_sharepoint or search_sharepoint. Read up to 20,000 untrusted characters from UTF-8 TXT, DOCX main paragraphs or PDF text (5 MiB max). No OCR, attachments, headers or footnotes. PDF order follows the file, not visual columns. Check notes for omissions. Continue with version and nextOffset as offset. See [document limits](../../README.md#document-reading).

Unsupported: writes, other apps, raw file downloads, remote items, multi-geo hosts and libraries beyond the four-page or 12-second scan limit.

Graph v1.0: [site search](https://learn.microsoft.com/en-us/graph/api/site-search?view=graph-rest-1.0), [site and tenant root](https://learn.microsoft.com/en-us/graph/api/site-get?view=graph-rest-1.0), [libraries](https://learn.microsoft.com/en-us/graph/api/drive-list?view=graph-rest-1.0), [children](https://learn.microsoft.com/en-us/graph/api/driveitem-list-children?view=graph-rest-1.0), [root search](https://learn.microsoft.com/en-us/graph/api/driveitem-search?view=graph-rest-1.0), [folder verification](https://learn.microsoft.com/en-us/graph/api/driveitem-get?view=graph-rest-1.0). Use the composite ID from search, then a document library ID listed for that site. Only the tenant root host is supported. Requires root site access. No raw file downloads.
