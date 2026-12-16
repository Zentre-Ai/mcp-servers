import { z } from "zod";
import { scan } from "../utils/list.js";
import { readTool } from "./registry.js";
const id = z.string().regex(/^[a-zA-Z0-9_-]{28}$/);
const task = z.object({
  id: z.string(),
  title: z.string(),
  planId: z.string(),
  bucketId: z.string().nullish(),
  percentComplete: z.number().optional(),
  dueDateTime: z.string().nullish(),
  startDateTime: z.string().nullish(),
  priority: z.number().optional(),
});
const plan = z.object({ id: z.string(), title: z.string(), createdDateTime: z.string().nullish() });
export const plannerTools = [
  readTool(
    "list_assigned_tasks",
    "Find assigned tasks by plan, due date or incomplete status. Results may be partial. Use the returned task and plan IDs for details.",
    {
      planId: id.optional(),
      dueAfter: z.string().datetime({ offset: true }).optional(),
      dueBefore: z.string().datetime({ offset: true }).optional(),
      incompleteOnly: z.boolean().optional(),
    },
    (get, { planId, dueAfter, dueBefore, incompleteOnly }, signal) =>
      scan(
        get,
        signal,
        "/me/planner/tasks",
        {},
        task,
        "Narrow by planId, dueAfter, dueBefore or incompleteOnly. Later tasks may not have been scanned.",
        (t) =>
          (!planId || t.planId === planId) &&
          (!incompleteOnly || t.percentComplete !== 100) &&
          (!dueAfter || (!!t.dueDateTime && Date.parse(t.dueDateTime) > Date.parse(dueAfter))) &&
          (!dueBefore || (!!t.dueDateTime && Date.parse(t.dueDateTime) < Date.parse(dueBefore)))
      )
  ),
  readTool(
    "get_planner_task",
    "Read the title, progress and dates of a task using its ID from list_assigned_tasks.",
    { id },
    async (get, { id }, signal) => task.parse(await get(`/planner/tasks/${id}`, {}, signal))
  ),
  readTool(
    "get_planner_plan",
    "Read a plan using its planId from list_assigned_tasks.",
    { id },
    async (get, { id }, signal) => plan.parse(await get(`/planner/plans/${id}`, {}, signal))
  ),
];
