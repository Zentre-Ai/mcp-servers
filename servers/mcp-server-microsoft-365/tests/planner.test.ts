import { expect, test } from "vitest";
import { fixture, isolation } from "./fixture.js";
const path = "/planner/mcp",
  id = "a".repeat(28),
  planId = "b".repeat(28);
isolation(path, "get_planner_task", { id }, { id: "invalid" }, (user) => ({
  id,
  planId,
  title: user,
}));
test("projects assigned tasks and plan summaries without raw identity data", async () => {
  const { call, respond, graph } = fixture(path);
  const task = { id, planId, title: "Read" };
  respond(
    { value: [task, { ...task, planId: id }] },
    { id: planId, title: "Plan", createdBy: "private" }
  );
  expect((await call("list_assigned_tasks", { planId })).data.items).toEqual([task]);
  expect((await call("get_planner_plan", { id: planId })).data).toEqual({
    id: planId,
    title: "Plan",
  });
  expect(String(graph.mock.calls[1][0])).toContain(`/planner/plans/${planId}`);
});
