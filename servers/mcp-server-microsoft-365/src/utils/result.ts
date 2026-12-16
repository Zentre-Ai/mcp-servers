import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

const messages = {
  no_onedrive: "No work OneDrive was found for this account.",
  drive_unconfirmed: "The drive list is incomplete. A work OneDrive could not be confirmed.",
  unsupported_site:
    "This SharePoint site is not supported. Choose a site returned by search_sites.",
  too_many_libraries:
    "The library list is incomplete. Membership could not be confirmed within the page or time limit.",
  file_changed: "File changed. Start again from offset zero.",
  download_timeout: "The download exceeded ten seconds.",
  unsupported_file: "Only UTF-8 TXT, DOCX and text-layer PDF files are supported.",
  unsafe_file: "This document cannot be processed safely.",
  invalid_encoding: "Save the file as UTF-8 text and try again.",
  encrypted: "Encrypted or password-protected documents cannot be read.",
  malformed_file: "The document is malformed or does not match its declared type.",
  file_too_large: "The file exceeds the 5 MiB download or 20 MiB expansion limit.",
  no_text: "No readable text was found. Scanned documents require OCR.",
  parser_failed: "The document reader stopped unexpectedly.",
  parser_memory: "The document reader reached its memory limit.",
  parse_timeout: "Text extraction exceeded five seconds.",
  parser_busy: "Two documents are already being downloaded or read. Please try later.",
  foreign_drive: "The item or drive is outside the allowed location.",
  unavailable_chat: "Only private and group chats are supported.",
  invalid_input: "Check the tool arguments.",
  unavailable_tool: "This tool is not available for this app.",
  reconnect: "Reconnect your Microsoft account.",
  permission_missing: "Microsoft did not grant access to this item.",
  not_found: "The requested item was not found.",
  too_large: "The result is too large. Try a narrower request.",
  try_later: "Microsoft is unavailable. Please try later.",
  unsupported: "Plain text is unavailable for this message.",
};

export class Refusal extends Error {
  constructor(
    readonly code: keyof typeof messages,
    readonly retryAfterSeconds?: number
  ) {
    super(messages[code]);
  }
}

export async function resultOf(run: () => Promise<unknown>): Promise<CallToolResult> {
  try {
    const text = JSON.stringify({ ok: true, data: await run() });
    if (Buffer.byteLength(text) > 256 * 1024) throw new Refusal("too_large");
    return { content: [{ type: "text", text }] };
  } catch (error) {
    if (error instanceof Refusal) {
      const text = JSON.stringify({
        ok: false,
        code: error.code,
        message: error.message,
        retryAfterSeconds: error.retryAfterSeconds,
      });
      return { content: [{ type: "text", text }] };
    }
    return {
      isError: true,
      content: [
        {
          type: "text",
          text: JSON.stringify({ ok: false, code: "internal", message: "The read failed." }),
        },
      ],
    };
  }
}
