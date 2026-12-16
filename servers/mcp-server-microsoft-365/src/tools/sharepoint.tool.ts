import { documentArgs } from "../utils/document.js";
import { z } from "zod";
import { readTool } from "./registry.js";
import { files, libraries } from "../utils/drive.js";
import { page, segment, keyword } from "../utils/list.js";
import type { Graph } from "../utils/graph-client.js";
import { Refusal } from "../utils/result.js";

const siteId = z
  .string()
  .max(512)
  .regex(/^[a-z0-9-]+\.sharepoint\.com(?:,[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}){2}$/i);
const site = z.object({
  id: siteId,
  displayName: z.string().nullish(),
  name: z.string().nullish(),
});
const selection = { siteId, driveId: segment };
const fields = { $select: "id,displayName,name" };
const host = (id: string) => id.split(",")[0].toLowerCase();
async function tenantHost(get: Graph, signal: AbortSignal) {
  return host(site.parse(await get("/sites/root", fields, signal)).id);
}
async function checkSite(get: Graph, signal: AbortSignal, id: string) {
  if (host(id) !== (await tenantHost(get, signal))) throw new Refusal("unsupported_site");
}
async function library(get: Graph, signal: AbortSignal, site: string, drive: string) {
  await checkSite(get, signal, site);
  const result = await libraries(get, signal, site, (id) => id === drive, 1);
  if (!result.items.length)
    throw new Refusal(result.moreAvailable ? "too_many_libraries" : "foreign_drive");
  return files(get, signal, `/drives/${drive}`, drive);
}
export const sharepointTools = [
  readTool(
    "search_sites",
    "Search for sites on your organization’s main SharePoint domain.",
    { query: keyword },
    async (get, { query }, signal) => {
      const tenant = await tenantHost(get, signal);
      return page(
        await get("/sites", { search: query, ...fields }, signal),
        site,
        "Search for a more specific site name.",
        (s) => host(s.id) === tenant
      );
    }
  ),
  readTool(
    "get_site",
    "Get site details using the siteId from search_sites.",
    { siteId },
    async (get, { siteId }, signal) => {
      await checkSite(get, signal, siteId);
      const data = site.parse(await get(`/sites/${siteId}`, fields, signal));
      if (data.id !== siteId) throw new Refusal("unsupported_site");
      return data;
    }
  ),
  readTool(
    "list_site_libraries",
    "List libraries using siteId from search_sites. Optionally filter by name.",
    { siteId, name: keyword.optional() },
    async (get, { siteId, name }, signal) => {
      await checkSite(get, signal, siteId);
      return libraries(
        get,
        signal,
        siteId,
        (_, label) => !name || label.toLowerCase().includes(name.toLowerCase())
      );
    }
  ),
  readTool(
    "browse_sharepoint",
    "Browse files using siteId from search_sites and driveId from list_site_libraries. Pass a returned folder ID to open it.",
    { ...selection, folderId: segment.optional() },
    async (get, { siteId, driveId, folderId }, signal) =>
      (await library(get, signal, siteId, driveId)).browse(folderId)
  ),
  readTool(
    "search_sharepoint",
    "Find files using siteId from search_sites and driveId from list_site_libraries.",
    { ...selection, query: keyword },
    async (get, { siteId, driveId, query }, signal) =>
      (await library(get, signal, siteId, driveId)).search(query)
  ),
  readTool(
    "read_sharepoint_document",
    "Use IDs from browse_sharepoint or search_sharepoint. Read up to 20,000 untrusted characters from UTF-8 TXT, DOCX main paragraphs or PDF text (5 MiB max). No OCR, attachments, headers or footnotes. PDF order follows the file, not visual columns. Check notes for omissions. Continue with version and nextOffset as offset.",
    { ...selection, ...documentArgs },
    async (get, { siteId, driveId, ...args }, signal) =>
      (await library(get, signal, siteId, driveId)).read(args)
  ),
];
