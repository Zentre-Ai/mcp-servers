import { readDocument, type DocumentArgs } from "./document.js";
import { z } from "zod";
import type { Graph } from "./graph-client.js";
import { collection, page, scan } from "./list.js";
import { Refusal } from "./result.js";

const library = z.object({ id: z.string(), name: z.string().nullish(), driveType: z.string() });
export const itemFields =
  "id,name,size,lastModifiedDateTime,parentReference,remoteItem,folder,file";
const item = z.object({
  id: z.string(),
  name: z.string(),
  size: z.number().optional(),
  lastModifiedDateTime: z.string().optional(),
  parentReference: z.object({ driveId: z.string() }).nullish(),
  remoteItem: z.unknown().optional(),
  folder: z.object({ childCount: z.number().optional() }).nullish(),
  file: z.object({ mimeType: z.string().optional() }).nullish(),
});
const local = (value: z.infer<typeof item>, drive: string) =>
  value.remoteItem == null && value.parentReference?.driveId === drive;
export async function ownDrive(get: Graph, signal: AbortSignal) {
  const raw = collection.parse(await get("/me/drives", { $select: "id,driveType" }, signal));
  const drives = raw.value.map((d) => library.parse(d)).filter((d) => d.driveType === "business");
  const paged = !!raw["@odata.nextLink"];
  if (!drives.length) throw new Refusal(paged ? "drive_unconfirmed" : "no_onedrive");
  const primary =
    drives.length === 1 && !paged
      ? drives[0]
      : library.parse(await get("/me/drive", { $select: "id,driveType" }, signal));
  if (primary.driveType !== "business" || (!paged && !drives.some((d) => d.id === primary.id)))
    throw new Refusal("foreign_drive");
  return files(get, signal, "/me/drive", primary.id);
}
export function files(get: Graph, signal: AbortSignal, base: string, drive: string) {
  async function details(id: string) {
    const entry = item.parse(await get(`${base}/items/${id}`, { $select: itemFields }, signal));
    if (entry.id !== id || !local(entry, drive)) throw new Refusal("foreign_drive");
    return entry;
  }
  async function list(route: string, hint: string) {
    let omitted = 0;
    const result = page(
      await get(base + route, { $select: itemFields, $top: "25" }, signal),
      item,
      hint,
      (entry) => {
        if (local(entry, drive)) return true;
        omitted++;
        return false;
      }
    );
    return omitted
      ? {
          ...result,
          omitted,
          hint: `${result.hint ?? "Incomplete results."} ${omitted} items omitted because their drive could not be verified or they belong elsewhere.`,
        }
      : result;
  }
  return {
    details,
    read: (input: DocumentArgs) => readDocument(get, signal, base, drive, input),
    async browse(folderId?: string) {
      if (folderId && !(await details(folderId)).folder) throw new Refusal("invalid_input");
      return list(
        folderId ? `/items/${folderId}/children` : "/root/children",
        "Browse a specific folder or search for a more precise name."
      );
    },
    search(query: string) {
      const text = encodeURIComponent(query.replaceAll("'", "''")).replaceAll("'", "%27");
      return list(
        `/root/search(q='${text}')`,
        "Use a more specific file name or browse a smaller folder."
      );
    },
  };
}
export function libraries(
  get: Graph,
  signal: AbortSignal,
  site: string,
  match: (id: string, name: string) => boolean,
  limit = 25
) {
  return scan(
    get,
    signal,
    `/sites/${site}/drives`,
    { $select: "id,name,driveType", $top: "25" },
    library,
    "Filter by library name. Later libraries may not have been scanned.",
    (d) => d.driveType === "documentLibrary" && match(d.id, d.name ?? ""),
    limit
  );
}
