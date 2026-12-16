import { z } from "zod";
import { segment } from "./list.js";
import { Refusal } from "./result.js";
import type { Graph } from "./graph-client.js";
import { withDocumentSlot, formats, parseDocument, type Format } from "./parser.js";
import { fileLimit, sharepointUrl } from "./download.js";

export const documentArgs = {
  id: segment,
  offset: z
    .number()
    .int()
    .nonnegative()
    .max(20 * 1024 * 1024)
    .optional(),
  version: z.string().min(1).max(1024).optional(),
};
export type DocumentArgs = z.infer<z.ZodObject<typeof documentArgs>>;
const metadata = z.object({
  id: z.string(),
  name: z.string(),
  size: z.number().int().nonnegative(),
  webUrl: z.string(),
  eTag: z.string().min(1),
  file: z.object({ mimeType: z.string() }),
  parentReference: z.object({ driveId: z.string() }),
  remoteItem: z.unknown().optional(),
  malware: z.unknown().optional(),
  folder: z.unknown().optional(),
  package: z.unknown().optional(),
});

export async function readDocument(
  get: Graph,
  signal: AbortSignal,
  base: string,
  drive: string,
  { id, offset = 0, version }: DocumentArgs
) {
  if (offset && !version) throw new Refusal("invalid_input");
  const path = `${base}/items/${id}`;
  const inspect = async () => {
    const parsed = metadata.safeParse(
      await get(
        path,
        {
          $select:
            "id,name,size,webUrl,eTag,file,parentReference,remoteItem,malware,folder,package",
        },
        signal
      )
    );
    if (!parsed.success) throw new Refusal("unsafe_file");
    const entry = parsed.data;
    if (entry.id !== id || entry.parentReference.driveId !== drive || entry.remoteItem != null)
      throw new Refusal("foreign_drive");
    if (entry.malware != null || entry.folder != null || entry.package != null)
      throw new Refusal("unsafe_file");
    return entry;
  };
  const entry = await inspect();
  if (version !== undefined && entry.eTag !== version) throw new Refusal("file_changed");
  if (entry.size > fileLimit) throw new Refusal("file_too_large");
  const extension = /\.([a-z0-9]+)$/i.exec(entry.name)?.[1].toLowerCase();
  if (!extension || !Object.hasOwn(formats, extension)) throw new Refusal("unsupported_file");
  const format = extension as Format;
  const mime = formats[format];
  if (entry.file.mimeType.toLowerCase() !== mime) throw new Refusal("unsupported_file");
  const source = sharepointUrl(entry.webUrl);
  const params = source.searchParams;
  for (const key of [...params.keys()])
    if (!["sourcedoc", "file", "action"].includes(key.toLowerCase())) params.delete(key);
  source.hash = "";
  return withDocumentSlot(async () => {
    const bytes = await get.content(path, source.hostname, mime, signal);
    const current = await inspect();
    if (
      current.eTag !== entry.eTag ||
      current.name !== entry.name ||
      current.size !== entry.size ||
      current.file.mimeType !== entry.file.mimeType ||
      current.webUrl !== entry.webUrl
    )
      throw new Refusal("file_changed");
    if (bytes.length !== entry.size && format !== "docx") throw new Refusal("malformed_file");
    const part = await parseDocument(bytes, format, offset, signal);
    if (bytes.length !== entry.size)
      part.notes.push(
        "The downloaded Word file size differs from its Graph metadata. The version was unchanged."
      );
    return {
      untrustedContent: true,
      source: { id, driveId: drive, name: entry.name, webUrl: source.href },
      version: entry.eTag,
      offset,
      ...part,
      ...(part.truncated ? { nextOffset: offset + 20_000 } : {}),
    };
  });
}
