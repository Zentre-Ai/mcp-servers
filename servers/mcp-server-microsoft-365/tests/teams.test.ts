import { expect, test } from "vitest";
import { fixture, isolation } from "./fixture.js";
const path = "/teams/mcp";
const chat = { id: "19:a@thread.v2", chatType: "group" };
const meeting = { id: "meeting", chatType: "meeting" };
isolation(path, "list_chat_messages", { chatId: chat.id }, { chatId: "../channel" }, (user) => ({
  ...chat,
  value: [{ id: "msg", createdDateTime: "today", body: { contentType: "text", content: user } }],
}));
test("meeting chats excluded on listing and direct message retrieval", async () => {
  const { call, respond, graph } = fixture(path);
  respond({ value: [chat, meeting, { id: "one", chatType: "oneOnOne" }] }, meeting);
  expect((await call("list_chats")).data.items.map((c: { id: string }) => c.id)).toEqual([
    chat.id,
    "one",
  ]);
  expect((await call("list_chat_messages", { chatId: "meeting" })).code).toBe("unavailable_chat");
  expect(graph).toHaveBeenCalledTimes(2);
});
test("Teams messages are plain text and attachments are omitted", async () => {
  const { call, respond, graph } = fixture(path);
  respond(chat, {
    value: [
      {
        id: "m",
        createdDateTime: "today",
        body: { contentType: "html", content: "<p>Hi <b>Alice</b></p>" },
        attachments: ["secret"],
      },
    ],
  });
  expect(
    (await call("list_chat_messages", { chatId: chat.id, before: "2026-01-01T00:00:00Z" })).data
      .items[0]
  ).toEqual({ id: "m", body: "Hi Alice", createdDateTime: "today", attachmentCount: 1 });
  expect(new URL(String(graph.mock.calls[1][0])).searchParams.get("$filter")).toBe(
    "createdDateTime lt 2026-01-01T00:00:00Z"
  );
});
test("system events are skipped, deleted content is marked and bots and attachments are identified", async () => {
  const { call, respond } = fixture(path);
  const message = { id: "m", createdDateTime: "today" };
  respond(chat, {
    value: [
      { ...message, messageType: "systemEventMessage" },
      { ...message, deletedDateTime: "today", body: { contentType: "text", content: "old" } },
      {
        ...message,
        attachments: [{ url: "hidden" }],
        from: { application: { displayName: "Bot" } },
      },
    ],
  });
  const { data } = await call("list_chat_messages", { chatId: chat.id });
  expect(data.items).toHaveLength(2);
  expect(data.items[0]).toMatchObject({ deleted: true, body: "[Deleted]" });
  expect(data.items[1]).toMatchObject({
    attachmentCount: 1,
    from: { application: { displayName: "Bot" } },
  });
  expect(JSON.stringify(data)).not.toMatch(/old|hidden/);
});
test("Teams keeps numeric superscripts, subscripts and fractions visible", async () => {
  const { call, respond } = fixture(path);
  respond(chat, {
    value: [
      {
        id: "m",
        createdDateTime: "today",
        body: { contentType: "html", content: "10<sup>6</sup> units H<sub>2</sub>O ½" },
      },
    ],
  });
  expect((await call("list_chat_messages", { chatId: chat.id })).data.items[0].body).toBe(
    "10^6 units H_2O ½"
  );
});
test("large or deeply nested HTML leaves the message and its neighbors readable", async () => {
  const { call, respond } = fixture(path);
  const values = ["<div>".repeat(60000), "<div>".repeat(129), "a".repeat(70000), "<b>next</b>"];
  respond(chat, {
    value: values.map((content, i) => ({
      id: String(i),
      createdDateTime: "today",
      body: { contentType: "html", content },
    })),
  });
  const start = performance.now();
  const { data } = await call("list_chat_messages", { chatId: chat.id });
  expect(performance.now() - start).toBeLessThan(500);
  expect(data.items).toHaveLength(4);
  for (let i = 0; i < 3; i++)
    expect(data.items[i]).toMatchObject({
      id: String(i),
      body: expect.stringContaining("HTML omitted"),
    });
  expect(data.items[3].body).toBe("next");
});
test("member name searches warn even when no chat matches", async () => {
  const { call, respond } = fixture(path);
  respond({ value: [{ ...chat, members: Array(25).fill({ displayName: "Other" }) }] });
  expect((await call("list_chats", { name: "Ann" })).data).toMatchObject({
    items: [],
    moreAvailable: false,
    hint: expect.stringContaining("incomplete"),
  });
});
