import { test, expect } from "vitest";
import { fixture, isolation } from "./fixture.js";
const path = "/calendar/mcp";
const time = { dateTime: "2026-12-16T11:00:00", timeZone: "UTC" };
const event = { id: "a", start: time, end: time };
isolation(path, "get_calendar_event", { id: "a" }, { id: ".." }, (user) => ({
  ...event,
  subject: user,
}));
test("Calendar lists, reads plain text from HTML and validates ranges", async () => {
  const { call, graph, respond } = fixture(path);
  respond(
    { value: [{ id: "c", name: "Work" }] },
    {
      ...event,
      body: { contentType: "html", content: "<p>Fish &amp; chips</p><script>secret</script>" },
    },
    { value: Array(26).fill(event) }
  );
  expect((await call("list_calendars")).data.items[0].name).toBe("Work");
  expect((await call("get_calendar_event", { id: "a" })).data.body).toBe("Fish & chips");
  const range = { calendarId: "c", start: "2026-12-16T00:00:00Z", end: "2026-12-17T00:00:00Z" };
  expect((await call("list_calendar_events", { ...range, start: range.end })).code).toBe(
    "invalid_input"
  );
  const { data } = await call("list_calendar_events", range);
  expect(data.items).toHaveLength(25);
  expect(data.hint).toContain("interval");
  expect(new URL(String(graph.mock.calls[2][0])).searchParams.get("startDateTime")).toBe(
    range.start
  );
});
test("event facts are preserved and the returned UTC page is sorted", async () => {
  const { call, respond } = fixture(path);
  const person = { emailAddress: { name: "Ann" } };
  const details = {
    ...event,
    location: { displayName: "Room" },
    organizer: person,
    attendees: [person],
    isOnlineMeeting: true,
  };
  respond(details, {
    value: [details, { ...details, id: "b", start: { ...time, dateTime: "2026-12-16T10:00:00" } }],
  });
  expect((await call("get_calendar_event", { id: "a" })).data).toEqual(details);
  const result = await call("list_calendar_events", {
    calendarId: "c",
    start: "2026-12-16T00:00:00Z",
    end: "2026-12-17T00:00:00Z",
  });
  expect(result.data.items[0].id).toBe("b");
});
test.each([100, 150])("previews ten of %i attendees only on lists", async (count) => {
  const { call, respond } = fixture(path);
  const details = {
    ...event,
    attendees: Array(count).fill({
      emailAddress: { name: "Alex Example", address: "alex@example.invalid" },
    }),
  };
  respond({ value: Array(25).fill(details), "@odata.nextLink": "more" }, details);
  const { data } = await call("list_calendar_events", {
    calendarId: "c",
    start: "2026-12-16T00:00:00Z",
    end: "2026-12-17T00:00:00Z",
  });
  expect(data.items[0].attendees).toHaveLength(10);
  expect(data.items[0].attendeeCount).toBe(count);
  expect(data.hint).toContain("earliest");
  expect((await call("get_calendar_event", { id: "a" })).data).toEqual(details);
});
test("Calendar keeps numeric superscripts, subscripts and fractions visible", async () => {
  const { call, respond } = fixture(path);
  respond({
    ...event,
    body: { contentType: "html", content: "10<sup>6</sup> units H<sub>2</sub>O ½" },
  });
  expect((await call("get_calendar_event", { id: "a" })).data.body).toBe("10^6 units H_2O ½");
});
