import { z } from "zod";
import { page } from "../utils/list.js";
import { plainBody } from "../utils/text.js";
import { Refusal } from "../utils/result.js";
import { readTool } from "./registry.js";

const id = z
  .string()
  .min(1)
  .max(2048)
  .regex(/^[A-Za-z0-9_+=/-]+$/);
const calendar = z.object({
  id: z.string(),
  name: z.string(),
  isDefaultCalendar: z.boolean().optional(),
});
const time = z.object({ dateTime: z.string(), timeZone: z.string() });
const person = z.object({
  emailAddress: z.object({ name: z.string().nullish(), address: z.string().nullish() }),
});
const event = z.object({
  id: z.string(),
  subject: z.string().nullish(),
  start: time,
  end: time,
  isAllDay: z.boolean().optional(),
  isCancelled: z.boolean().optional(),
  location: z.object({ displayName: z.string().nullish() }).nullish(),
  organizer: person.nullish(),
  attendees: z.array(person).optional(),
  isOnlineMeeting: z.boolean().optional(),
  body: plainBody.nullish(),
});
const eventFields =
  "id,subject,start,end,isAllDay,isCancelled,location,organizer,attendees,isOnlineMeeting";
const instant = z
  .string()
  .datetime({ offset: true })
  .refine((value) => Number.isFinite(Date.parse(value)));
export const calendarTools = [
  readTool("list_calendars", "List calendars for this work account.", {}, async (get, _, signal) =>
    page(
      await get("/me/calendars", { $select: "id,name,isDefaultCalendar", $top: "25" }, signal),
      calendar,
      "Use a known calendar ID to request its events."
    )
  ),
  readTool(
    "get_calendar_event",
    "Read an event in UTC with its plain-text body using the ID from list_calendar_events.",
    { id },
    async (get, { id }, signal) =>
      event.parse(
        await get(
          `/me/events/${encodeURIComponent(id)}`,
          { $select: eventFields + ",body" },
          signal
        )
      )
  ),
  readTool(
    "list_calendar_events",
    "List events in UTC using a calendarId from list_calendars and two ISO timestamps with offsets.",
    { calendarId: id, start: instant, end: instant },
    async (get, { calendarId, start, end }, signal) => {
      if (Date.parse(end) <= Date.parse(start)) throw new Refusal("invalid_input");
      const result = page(
        await get(
          `/me/calendars/${encodeURIComponent(calendarId)}/calendarView`,
          { startDateTime: start, endDateTime: end, $top: "25", $select: eventFields },
          signal
        ),
        event.transform(({ attendees, ...info }) => ({
          ...info,
          attendees: attendees?.slice(0, 10),
          attendeeCount: attendees?.length,
        })),
        "This page may not contain the earliest events. Shorten the start/end interval."
      );
      result.items.sort((a, b) => a.start.dateTime.localeCompare(b.start.dateTime));
      return result;
    }
  ),
];
