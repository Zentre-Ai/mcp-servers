# Teams chats

Use the [shared setup](../../README.md) and this folder's configuration and icon. Manually register slug `m365teams` with the Hub endpoint path field set to `/teams/mcp`. Connect one Teams work account per user with delegated `Chat.Read`. Expect admin approval under Microsoft-managed defaults. Verify tenant policy.

- `list_chats`: Find recent private and group chats by member names. Member lists and results may be incomplete.
- `list_chat_messages`: Read messages using a chatId from list_chats. Optionally request messages before a UTC timestamp.

Unsupported: writes, other apps, meetings, channels and attachment downloads.

Require privacy approval before release. Graph v1.0: [list chats](https://learn.microsoft.com/en-us/graph/api/chat-list?view=graph-rest-1.0), [verify chat type](https://learn.microsoft.com/en-us/graph/api/chat-get?view=graph-rest-1.0), [list messages](https://learn.microsoft.com/en-us/graph/api/chat-list-messages?view=graph-rest-1.0). Chat.ReadBasic cannot read messages. Meeting chats are filtered before output and checked again before message access.

Member display names come from `$expand=members`; Graph may return at most 25 members, so do not assume the roster is complete. Results scan up to four pages within twelve seconds. Check actual member coverage and ordering in the test tenant.
