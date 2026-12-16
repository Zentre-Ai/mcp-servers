import { expect, test } from "vitest";
import { apps } from "../src/config.js";
import { fixture } from "./fixture.js";
const url = (route: string, params: Record<string, string> = {}) => {
  const query = new URLSearchParams(params).toString();
  return `https://graph.microsoft.com/v1.0${route}${query ? "?" + query : ""}`;
};
const mail =
  "id,subject,from,receivedDateTime,hasAttachments,toRecipients,ccRecipients,bccRecipients";
const event =
  "id,subject,start,end,isAllDay,isCancelled,location,organizer,attendees,isOnlineMeeting";
const start = "2026-03-01T00:00:00Z",
  end = "2026-03-02T00:00:00Z";
const plan = "a".repeat(28);
const siteId = "example.sharepoint.com" + ",12345678-abcd-4321-8210-123456789abc".repeat(2);
const siteFields = { $select: "id,displayName,name" };
const root = url("/sites/root", siteFields);
const libraries = url(`/sites/${siteId}/drives`, { $select: "id,name,driveType", $top: "25" });
const share = [root, libraries];
const site = { id: siteId };
const authorized = [site, { value: [{ driveType: "documentLibrary", id: "d" }] }];
const drive = url("/me/drives", { $select: "id,driveType" });
const own = [{ value: [{ driveType: "business", id: "d" }] }];
const item = "id,name,size,lastModifiedDateTime,parentReference,remoteItem,folder,file";
const list = { $select: item, $top: "25" };
const fields = {
  $select: "id,name,size,webUrl,eTag,file,parentReference,remoteItem,malware,folder,package",
};
const id = { id: "x" };
const selected = { driveId: "d", siteId };
const document = {
  ...id,
  name: "x.txt",
  parentReference: { driveId: "d" },
  size: 1,
  eTag: "v",
  file: { mimeType: "text/plain" },
  webUrl: "https://example.sharepoint.com/x.txt",
};
const cases: Record<string, [object, string[], object[]?]> = {
  list_mail_folders: [
    {},
    [
      url("/me/mailFolders", {
        $top: "25",
        $select: "id,displayName,totalItemCount,unreadItemCount",
      }),
    ],
  ],
  search_mail: [
    { query: "test" },
    [url("/me/messages", { $search: '"test"', $top: "25", $select: mail })],
  ],
  read_mail: [id, [url("/me/messages/x", { $select: mail + ",body" })]],
  list_calendars: [
    {},
    [url("/me/calendars", { $select: "id,name,isDefaultCalendar", $top: "25" })],
  ],
  get_calendar_event: [id, [url("/me/events/x", { $select: event + ",body" })]],
  list_calendar_events: [
    { calendarId: "c", start, end },
    [
      url("/me/calendars/c/calendarView", {
        startDateTime: start,
        endDateTime: end,
        $top: "25",
        $select: event,
      }),
    ],
  ],
  list_chats: [
    {},
    [
      url("/me/chats", {
        $expand: "members",
        $top: "50",
        $orderby: "lastMessagePreview/createdDateTime desc",
      }),
    ],
  ],
  list_chat_messages: [
    { chatId: "x", before: end },
    [
      url("/chats/x"),
      url("/chats/x/messages", {
        $top: "25",
        $orderby: "createdDateTime desc",
        $filter: `createdDateTime lt ${end}`,
      }),
    ],
    [{ ...id, chatType: "group" }],
  ],
  list_assigned_tasks: [{}, [url("/me/planner/tasks")]],
  get_planner_task: [{ id: plan }, [url(`/planner/tasks/${plan}`)]],
  get_planner_plan: [{ id: plan }, [url(`/planner/plans/${plan}`)]],
  search_sites: [
    { query: "test" },
    [root, url("/sites", { search: "test", ...siteFields })],
    [site],
  ],
  get_site: [{ siteId }, [root, url(`/sites/${siteId}`, siteFields)], [site]],
  list_site_libraries: [{ siteId }, share, [site]],
  browse_sharepoint: [selected, [...share, url("/drives/d/root/children", list)], authorized],
  search_sharepoint: [
    { ...selected, query: "test" },
    [...share, url("/drives/d/root/search(q='test')", list)],
    authorized,
  ],
  read_sharepoint_document: [
    { ...selected, ...id },
    [...share, url("/drives/d/items/x", fields), url("/drives/d/items/x/content")],
    [...authorized, document],
  ],
  browse_onedrive: [{}, [drive, url("/me/drive/root/children", list)], own],
  search_onedrive: [{ query: "test" }, [drive, url("/me/drive/root/search(q='test')", list)], own],
  get_onedrive_item: [id, [drive, url("/me/drive/items/x", { $select: item })], own],
  read_onedrive_document: [
    id,
    [drive, url("/me/drive/items/x", fields), url("/me/drive/items/x/content")],
    [...own, document],
  ],
};
for (const path of Object.keys(apps) as (keyof typeof apps)[]) {
  for (const {
    definition: { name },
  } of apps[path])
    test(`exact Graph GETs for ${name}`, async () => {
      const [args, requests, prerequisites = []] = cases[name];
      const { graph, respond, call } = fixture(path);
      respond(...prerequisites);
      graph.mockResolvedValueOnce(new Response(null, { status: 403 }));
      expect((await call(name, args)).code).toBe("permission_missing");
      expect(graph.mock.calls.map(([u, init]) => [String(u), init?.method])).toEqual(
        requests.map((request) => [request, "GET"])
      );
    });
}
