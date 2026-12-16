# Planner

Use the [shared setup](../../README.md) and this folder's configuration and icon. Manually register slug `m365planner` with the Hub endpoint path field set to `/planner/mcp`. Connect one Planner work account per user with delegated `Tasks.Read`. Expect admin approval under Microsoft-managed defaults. Verify tenant policy.

- `list_assigned_tasks`: Find assigned tasks by plan, due date or incomplete status. Results may be partial. Use the returned task and plan IDs for details.
- `get_planner_task`: Read the title, progress and dates of a task using its ID from list_assigned_tasks.
- `get_planner_plan`: Read a plan using its planId from list_assigned_tasks.

Unsupported: writes, other apps, premium features, task comments and attachments.

Graph v1.0: [assigned tasks](https://learn.microsoft.com/en-us/graph/api/planneruser-list-tasks?view=graph-rest-1.0), [task](https://learn.microsoft.com/en-us/graph/api/plannertask-get?view=graph-rest-1.0), [plan](https://learn.microsoft.com/en-us/graph/api/plannerplan-get?view=graph-rest-1.0). Filters run locally over at most four pages in twelve seconds; partial results are marked. Use the exact case-sensitive 28-character ID.
