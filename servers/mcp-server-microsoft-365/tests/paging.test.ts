import { expect, test, vi } from "vitest";
import { fixture } from "./fixture.js";
const next = "https://graph.microsoft.com/v1.0/me/chats?$skiptoken=abc%2Bdef";
const meetings = {
  value: Array(25).fill({ id: "meeting", chatType: "meeting" }),
  "@odata.nextLink": next,
};
test("meeting pages do not hide private chats; only member names are projected", async () => {
  const { call, respond, graph } = fixture("/teams/mcp");
  respond(meetings, {
    value: [
      {
        id: "one",
        topic: null,
        chatType: "oneOnOne",
        members: [{ id: "hidden", email: "hidden", displayName: "Ann" }],
      },
    ],
  });
  const { data } = await call("list_chats");
  expect(data.items).toEqual([
    { id: "one", chatType: "oneOnOne", topic: null, memberNames: ["Ann"] },
  ]);
  expect(data.moreAvailable).toBe(false);
  expect(String(graph.mock.calls[1][0])).toBe(next);
});
test.each([
  next.replace("graph.microsoft.com", "example.com"),
  next.replace("chats", "messages"),
  next.replace("https:", "http:"),
  "bad url",
])("ignores an untrusted or unrelated link: %s", async (link) => {
  const { call, graph, respond } = fixture("/teams/mcp");
  respond({ ...meetings, "@odata.nextLink": link });
  expect((await call("list_chats")).data).toMatchObject({
    moreAvailable: true,
    hint: expect.stringContaining("Incomplete"),
  });
  expect(graph).toHaveBeenCalledOnce();
});
test("four page ceiling, cycle guard and explicit partial status", async () => {
  const { call, graph, respond } = fixture("/teams/mcp");
  respond(
    ...[1, 2, 3, 4].map((i) => ({ ...meetings, "@odata.nextLink": next + i })),
    meetings,
    meetings
  );
  for (const n of [4, 6]) {
    expect((await call("list_chats")).data.moreAvailable).toBe(true);
    expect(graph).toHaveBeenCalledTimes(n);
  }
});
test("the scan stops on a shared 12-second deadline with a partial result", async () => {
  const { call, graph, respond } = fixture("/teams/mcp");
  respond(meetings);
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  const spy = vi
    .spyOn(AbortSignal, "timeout")
    .mockImplementation((ms) => timeout(ms === 12000 ? 20 : ms));
  try {
    graph.mockImplementationOnce(
      (_, init) =>
        new Promise((_, reject) =>
          init?.signal?.addEventListener("abort", () => reject(init.signal?.reason))
        )
    );
    expect((await call("list_chats")).data.moreAvailable).toBe(true);
    expect(graph).toHaveBeenCalledTimes(2);
  } finally {
    spy.mockRestore();
  }
});
test("Planner filters across pages before returning up to 25 assigned tasks", async () => {
  const { call, respond } = fixture("/planner/mcp");
  const task = {
    id: "a".repeat(28),
    planId: "b".repeat(28),
    title: "Review",
    dueDateTime: "2026-01-01T00:00:00Z",
    percentComplete: 10,
  };
  respond(
    {
      value: Array(26).fill({ ...task, percentComplete: 100 }),
      "@odata.nextLink": "https://graph.microsoft.com/v1.0/me/planner/tasks?$skip=26",
    },
    { value: [task, { ...task, dueDateTime: null }, { ...task, planId: "other" }] }
  );
  expect(
    (
      await call("list_assigned_tasks", {
        incompleteOnly: true,
        planId: task.planId,
        dueBefore: "2026-02-01T00:00:00Z",
      })
    ).data.items
  ).toEqual([task]);
});
const base = "https://graph.microsoft.com/v1.0";
const chatId = "19:a@thread.v2";
const msg = { id: "m", createdDateTime: "today" };
test.each([chatId, encodeURIComponent(chatId)])(
  "reads past events with chat path %s",
  async (path) => {
    const { call, respond } = fixture("/teams/mcp");
    respond(
      { id: chatId, chatType: "group" },
      {
        value: [{ ...msg, messageType: "systemEventMessage" }],
        "@odata.nextLink": `${base}/chats/${path}/messages?$skip=1`,
      },
      { value: [msg] }
    );
    expect((await call("list_chat_messages", { chatId })).data.items).toHaveLength(1);
  }
);
test("skips event details and HTML event placeholders but keeps future messages", async () => {
  const { call, respond } = fixture("/teams/mcp");
  const unknown = { ...msg, messageType: "unknownFutureValue" };
  respond(
    { id: chatId, chatType: "group" },
    {
      value: [
        { ...unknown, eventDetail: {} },
        { ...unknown, body: { contentType: "html", content: "<systemEventMessage/>" } },
        { ...unknown, body: { contentType: "text", content: "real" } },
      ],
    }
  );
  expect((await call("list_chat_messages", { chatId })).data.items).toEqual([
    { ...unknown, body: "real" },
  ]);
});
const siteId = "example.sharepoint.com" + ",12345678-abcd-4321-8210-123456789abc".repeat(2);
const library = { id: "d", driveType: "documentLibrary" };
test.each([siteId, encodeURIComponent(siteId)])("looks up a library using %s", async (path) => {
  const { call, respond } = fixture("/sharepoint/mcp");
  respond(
    { id: siteId },
    { value: [], "@odata.nextLink": `${base}/sites/${path}/drives?$skip=1` },
    { value: [library] },
    { value: [] }
  );
  expect((await call("browse_sharepoint", { siteId, driveId: "d" })).ok).toBe(true);
});
test("stops at the first matching library", async () => {
  const { call, respond, graph } = fixture("/sharepoint/mcp");
  respond(
    { id: siteId },
    ...[1, 2, 3, 4].map((i) => ({
      value: i === 1 ? [library] : [],
      "@odata.nextLink": `${base}/sites/${siteId}/drives?$skip=${i}`,
    })),
    { value: [] }
  );
  await call("browse_sharepoint", { siteId, driveId: "d" });
  expect(graph).toHaveBeenCalledTimes(3);
});
test("member name narrows 50 chats before limiting", async () => {
  const { call, respond } = fixture("/teams/mcp");
  const value = Array.from({ length: 50 }, (_, i) => ({
    id: String(i),
    chatType: "group",
    members: [{ displayName: `Person ${i}` }],
  }));
  respond({ value }, { value });
  expect((await call("list_chats")).data.items).toHaveLength(25);
  expect((await call("list_chats", { name: "person 49" })).data.items[0].id).toBe("49");
});
test("dueAfter narrows a plan of 60 tasks and excludes missing dates", async () => {
  const { call, respond } = fixture("/planner/mcp");
  const planId = "b".repeat(28);
  const value = Array.from({ length: 60 }, (_, i) => ({
    id: String(i),
    planId,
    title: "Task",
    dueDateTime: i ? new Date(i * 86400000).toISOString() : null,
  }));
  respond({ value }, { value });
  expect((await call("list_assigned_tasks", { planId })).data.items).toHaveLength(25);
  expect(
    (await call("list_assigned_tasks", { planId, dueAfter: value[58].dueDateTime })).data.items
  ).toEqual([value[59]]);
});
