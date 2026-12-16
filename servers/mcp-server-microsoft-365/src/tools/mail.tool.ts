import { page } from "../utils/list.js";
import { z } from "zod";
import { readTool } from "./registry.js";
import { Refusal } from "../utils/result.js";

const folder = z.object({
  id: z.string(),
  displayName: z.string(),
  totalItemCount: z.number(),
  unreadItemCount: z.number(),
});
const recipient = z.object({
  emailAddress: z.object({ name: z.string().nullish(), address: z.string().nullish() }),
});
const summary = z.object({
  id: z.string(),
  subject: z.string().nullish(),
  receivedDateTime: z.string().nullish(),
  from: recipient.nullish(),
  hasAttachments: z.boolean().optional(),
  toRecipients: z.array(recipient).optional(),
  ccRecipients: z.array(recipient).optional(),
  bccRecipients: z.array(recipient).optional(),
});
const message = summary.extend({
  body: z.object({ contentType: z.string(), content: z.string() }).nullish(),
});
const fields =
  "id,subject,from,receivedDateTime,hasAttachments,toRecipients,ccRecipients,bccRecipients";

export const mailTools = [
  readTool(
    "list_mail_folders",
    "Show message and unread counts by top-level folder. Folder IDs are not used for mailbox search.",
    {},
    async (get, _, signal) =>
      page(
        await get(
          "/me/mailFolders",
          { $top: "25", $select: "id,displayName,totalItemCount,unreadItemCount" },
          signal
        ),
        folder,
        "Use search_mail with a specific keyword to narrow messages."
      )
  ),
  readTool(
    "search_mail",
    "Find Outlook messages by keyword and return message summaries.",
    {
      query: z
        .string()
        .trim()
        .min(1)
        .max(256)
        .regex(/^[^"\r\n]+$/),
    },
    async (get, { query }, signal) =>
      page(
        await get(
          "/me/messages",
          { $search: `"${query.replaceAll("\\", "\\\\")}"`, $top: "25", $select: fields },
          signal
        ),
        summary.transform(({ toRecipients, ccRecipients, bccRecipients, ...info }) => ({
          ...info,
          toRecipients: toRecipients?.slice(0, 10),
          toRecipientCount: toRecipients?.length,
          ccRecipients: ccRecipients?.slice(0, 10),
          ccRecipientCount: ccRecipients?.length,
          bccRecipients: bccRecipients?.slice(0, 10),
          bccRecipientCount: bccRecipients?.length,
        })),
        "Use a more specific search query."
      )
  ),
  readTool(
    "read_mail",
    "Read a message as plain text using its ID from search_mail.",
    {
      id: z
        .string()
        .min(1)
        .max(2048)
        .regex(/^[A-Za-z0-9_+=/-]+$/),
    },
    async (get, { id }, signal) => {
      const { body, ...info } = message.parse(
        await get(`/me/messages/${encodeURIComponent(id)}`, { $select: `${fields},body` }, signal)
      );
      if (body?.contentType.toLowerCase() !== "text") throw new Refusal("unsupported");
      return { ...info, text: body.content };
    }
  ),
];
