import { documentArgs } from "../utils/document.js";
import { readTool } from "./registry.js";
import { ownDrive } from "../utils/drive.js";
import { segment, keyword } from "../utils/list.js";
export const onedriveTools = [
  readTool(
    "browse_onedrive",
    "List your OneDrive files. Use a returned folder ID to open a folder.",
    { folderId: segment.optional() },
    async (get, { folderId }, signal) => (await ownDrive(get, signal)).browse(folderId)
  ),
  readTool(
    "search_onedrive",
    "Search your own drive for matching items.",
    { query: keyword },
    async (get, { query }, signal) => (await ownDrive(get, signal)).search(query)
  ),
  readTool(
    "get_onedrive_item",
    "Get file or folder details by ID from browse_onedrive or search_onedrive.",
    { id: segment },
    async (get, { id }, signal) => (await ownDrive(get, signal)).details(id)
  ),
  readTool(
    "read_onedrive_document",
    "Use an ID from browse_onedrive or search_onedrive. Read up to 20,000 untrusted characters from UTF-8 TXT, DOCX main paragraphs or PDF text (5 MiB max). No OCR, attachments, headers or footnotes. PDF order follows the file, not visual columns. Check notes for omissions. Continue with version and nextOffset as offset.",
    documentArgs,
    async (get, args, signal) => (await ownDrive(get, signal)).read(args)
  ),
];
