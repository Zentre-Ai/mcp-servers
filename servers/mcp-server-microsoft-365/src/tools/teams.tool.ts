import { z } from "zod";
import { readTool } from "./registry.js";
import { keyword, scan } from "../utils/list.js";
import { plainBody } from "../utils/text.js";
import { Refusal } from "../utils/result.js";
const identity = z.object({ displayName: z.string().nullish() });
const chat = z
  .object({
    id: z.string(),
    chatType: z.string(),
    topic: z.string().nullish(),
    lastUpdatedDateTime: z.string().optional(),
    members: z.array(identity).nullish(),
  })
  .transform(({ members, ...info }) => ({
    ...info,
    memberNames: (members ?? []).flatMap((m) => (m.displayName ? [m.displayName] : [])),
    ...(!members || members.length >= 25 ? { memberListMayBeIncomplete: true } : {}),
  }));
const allowed = ({ chatType }: z.infer<typeof chat>) =>
  chatType === "oneOnOne" || chatType === "group";
const message = z
  .object({
    id: z.string(),
    createdDateTime: z.string(),
    messageType: z.string().optional(),
    deletedDateTime: z.string().nullish(),
    eventDetail: z.unknown().optional(),
    body: plainBody.in.nullish(),
    attachments: z.array(z.unknown()).nullish(),
    from: z.object({ user: identity.nullish(), application: identity.nullish() }).nullish(),
  })
  .transform(({ attachments, body, eventDetail, ...info }) =>
    eventDetail != null ||
    info.messageType === "systemEventMessage" ||
    (body &&
      (body.contentType === "html" || info.messageType === "unknownFutureValue") &&
      /^\s*<systemEventMessage\s*\/>\s*$/i.test(body.content))
      ? null
      : {
          ...info,
          body: info.deletedDateTime ? "[Deleted]" : body ? plainBody.parse(body) : "",
          ...(info.deletedDateTime ? { deleted: true } : {}),
          ...(attachments?.length ? { attachmentCount: attachments.length } : {}),
        }
  );
export const teamsTools = [
  readTool(
    "list_chats",
    "Find recent private and group chats by member names. Member lists and results may be incomplete.",
    { name: keyword.optional() },
    async (get, { name }, signal) => {
      const result = await scan(
        get,
        signal,
        "/me/chats",
        { $expand: "members", $top: "50", $orderby: "lastMessagePreview/createdDateTime desc" },
        chat,
        "Filter by member name. Older chats may be missing. Member names can be incomplete.",
        (c) =>
          allowed(c) &&
          (!name ||
            c.memberNames.some((member) => member.toLowerCase().includes(name.toLowerCase())))
      );
      if (name && !result.hint)
        result.hint = "Member lists may be incomplete. Matching chats may be missing.";
      return result;
    }
  ),
  readTool(
    "list_chat_messages",
    "Read messages using a chatId from list_chats. Optionally request messages before a UTC timestamp.",
    {
      chatId: z
        .string()
        .max(512)
        .regex(/^[a-zA-Z0-9_:@.-]+$/)
        .regex(/\w/),
      before: z.string().datetime().optional(),
    },
    async (get, { chatId, before }, signal) => {
      const route = `/chats/${encodeURIComponent(chatId)}`;
      const selected = chat.parse(await get(route, {}, signal));
      if (selected.id !== chatId || !allowed(selected)) throw new Refusal("unavailable_chat");
      const params: Record<string, string> = { $top: "25", $orderby: "createdDateTime desc" };
      if (before) params.$filter = `createdDateTime lt ${before}`;
      return scan(
        get,
        signal,
        `${route}/messages`,
        params,
        message,
        "Set before to the oldest returned createdDateTime to read earlier messages.",
        (m) => m !== null
      );
    }
  ),
];
