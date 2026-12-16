import { test, expect } from "vitest";
import { fixture } from "./fixture.js";

const own = { id: "d", driveType: "business" };
const drives = { value: [own] };
const file = {
  id: "file",
  name: "Read",
  parentReference: { driveId: "d" },
  file: { mimeType: "text/plain" },
};
const siteId = "example.sharepoint.com" + ",12345678-abcd-4321-8210-123456789abc".repeat(2);
const empty = { value: [] };
const root = "https://graph.microsoft.com/v1.0";
const one = () => fixture("/onedrive/mcp");
const share = () => fixture("/sharepoint/mcp");
const teams = () => fixture("/teams/mcp");

test("M6-01 only a business drive can establish account ownership", async () => {
  const { call, respond, graph } = one();
  respond({ value: [{ id: "d", driveType: "personal" }] }, empty);
  expect((await call("browse_onedrive")).code).toBe("no_onedrive");
  expect(graph).toHaveBeenCalledOnce();
});
test("M6-02 incomplete drive list requires checking the default drive", async () => {
  const { call, respond, graph } = one();
  respond(
    { ...drives, "@odata.nextLink": root + "/me/drives?$skiptoken=b" },
    { ...own, ...empty },
    empty
  );
  expect((await call("browse_onedrive")).ok).toBe(true);
  expect(String(graph.mock.calls[1][0])).toBe(root + "/me/drive?%24select=id%2CdriveType");
});
test("M6-03 mismatched item ID is not returned", async () => {
  const { call, respond } = one();
  respond(drives, file);
  expect((await call("get_onedrive_item", { id: "other" })).code).toBe("foreign_drive");
});
test("M6-04 a file cannot be browsed as a folder", async () => {
  const { call, respond, graph } = one();
  respond(drives, { ...file, ...empty }, empty);
  expect((await call("browse_onedrive", { folderId: file.id })).code).toBe("invalid_input");
  expect(graph).toHaveBeenCalledTimes(2);
});
test("M6-05 only a document library may authorize site browsing", async () => {
  const { call, respond, graph } = share();
  respond({ id: siteId }, drives, empty);
  expect((await call("browse_sharepoint", { siteId, driveId: "d" })).code).toBe("foreign_drive");
  expect(graph).toHaveBeenCalledTimes(2);
});
test("M6-06 request the parent drive evidence from Graph", async () => {
  const { call, respond, graph } = one();
  respond(drives, { value: [file] });
  await call("browse_onedrive");
  expect(String(graph.mock.calls[1][0])).toBe(
    root +
      "/me/drive/root/children?%24select=id%2Cname%2Csize%2ClastModifiedDateTime%2CparentReference%2CremoteItem%2Cfolder%2Cfile&%24top=25"
  );
});
test("M6-07 same-host site with wrong ID is refused", async () => {
  const { call, respond } = share();
  respond({ id: siteId }, { id: siteId.slice(0, -1) + "d" });
  expect((await call("get_site", { siteId })).code).toBe("unsupported_site");
});
test("M6-08 different group chat cannot authorize requested messages", async () => {
  const { call, respond, graph } = teams();
  respond({ id: "wrong", chatType: "group" }, empty);
  expect((await call("list_chat_messages", { chatId: "requested" })).code).toBe("unavailable_chat");
  expect(graph).toHaveBeenCalledOnce();
});
test("M6-09 order messages on the same field as the before filter", async () => {
  const { call, respond, graph } = teams();
  respond({ id: "g", chatType: "group" }, empty);
  await call("list_chat_messages", { chatId: "g", before: "2026-02-01T00:00:00Z" });
  expect(String(graph.mock.calls[1][0])).toBe(
    root +
      "/chats/g/messages?%24top=25&%24orderby=createdDateTime+desc&%24filter=createdDateTime+lt+2026-02-01T00%3A00%3A00Z"
  );
});
test("M6-10 transmit both Calendar interval bounds and the entire projection", async () => {
  const { call, respond, graph } = fixture("/calendar/mcp");
  respond(empty);
  await call("list_calendar_events", {
    calendarId: "c",
    start: "2026-01-01T00:00:00Z",
    end: "2026-02-01T00:00:00Z",
  });
  expect(String(graph.mock.calls[0][0])).toBe(
    root +
      "/me/calendars/c/calendarView?startDateTime=2026-01-01T00%3A00%3A00Z&endDateTime=2026-02-01T00%3A00%3A00Z&%24top=25&%24select=id%2Csubject%2Cstart%2Cend%2CisAllDay%2CisCancelled%2Clocation%2Corganizer%2Cattendees%2CisOnlineMeeting"
  );
});
test("M6-11 a short page with a continuation is still incomplete", async () => {
  const { call, respond } = fixture("/calendar/mcp");
  respond({ ...empty, "@odata.nextLink": root + "/me/calendars?$skip=1" });
  expect((await call("list_calendars")).data).toMatchObject({
    moreAvailable: true,
    hint: expect.stringContaining("Incomplete"),
  });
});
