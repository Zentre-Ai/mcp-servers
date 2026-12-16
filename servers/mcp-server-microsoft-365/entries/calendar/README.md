# Calendar

Use the [shared setup](../../README.md) and this folder's configuration and icon. Manually register slug `m365calendar` with the Hub endpoint path field set to `/calendar/mcp`. Connect one Exchange Online work account per user with delegated `Calendars.Read`. Expect admin approval under Microsoft-managed defaults. Verify tenant policy.

- `list_calendars`: List calendars for this work account.
- `get_calendar_event`: Read an event in UTC with its plain-text body using the ID from list_calendar_events.
- `list_calendar_events`: List events in UTC using a calendarId from list_calendars and two ISO timestamps with offsets.

Unsupported: writes, other apps, editing, attachments and shared calendar delegation.

Graph v1.0: [calendars](https://learn.microsoft.com/en-us/graph/api/user-list-calendars?view=graph-rest-1.0), [event](https://learn.microsoft.com/en-us/graph/api/event-get?view=graph-rest-1.0), [calendar view](https://learn.microsoft.com/en-us/graph/api/calendar-list-calendarview?view=graph-rest-1.0). Calendars.Read covers full event bodies; basic read alone is insufficient.

Event times default to UTC. The returned page is sorted locally by start time. No global ordering is promised; confirm Graph ordering in a test tenant before requesting it.
