import { z } from "zod";
import type { Graph } from "./graph-client.js";
import { Refusal } from "./result.js";
export const segment = z
  .string()
  .min(1)
  .max(1024)
  .regex(/^[a-zA-Z0-9_+=!-]+$/);
export const keyword = z
  .string()
  .trim()
  .min(1)
  .max(128)
  .regex(/^[^\r\n]+$/);
export const collection = z.object({
  value: z.array(z.unknown()),
  "@odata.nextLink": z.string().optional(),
});
function summary<T>(items: T[], partial: boolean, hint: string) {
  const moreAvailable = items.length > 25 || partial;
  return {
    items: items.slice(0, 25),
    moreAvailable,
    ...(moreAvailable ? { hint: `Incomplete results. ${hint}` } : {}),
  };
}
export function page<T>(
  data: unknown,
  item: z.ZodType<T>,
  hint: string,
  keep: (item: T) => boolean = () => true
) {
  const raw = collection.parse(data);
  const items = raw.value.map((value) => item.parse(value)).filter(keep);
  return summary(items, !!raw["@odata.nextLink"], hint);
}
function nextQuery(link: string, path: string) {
  const url = URL.parse(link);
  if (
    !url ||
    url.origin !== "https://graph.microsoft.com" ||
    url.username ||
    url.password ||
    url.hash
  )
    return null;
  try {
    if (decodeURIComponent(url.pathname) !== decodeURIComponent(`/v1.0${path}`)) return null;
  } catch {
    return null;
  }
  return url.search || null;
}
export async function scan<T>(
  get: Graph,
  signal: AbortSignal,
  path: string,
  params: Record<string, string>,
  schema: z.ZodType<T>,
  hint: string,
  keep: (item: T) => boolean,
  limit = 25
) {
  const budget = AbortSignal.timeout(12_000);
  const bounded = AbortSignal.any([signal, budget]);
  const items: T[] = [];
  const seen = new Set<string>();
  let query: Record<string, string> | string = params;
  for (let index = 0; index < 4; index++) {
    let raw;
    try {
      raw = collection.parse(await get(path, query, bounded));
    } catch (error) {
      if (index > 0 && !signal.aborted && error instanceof Refusal && error.code === "try_later")
        break;
      throw error;
    }
    for (const value of raw.value) {
      const item = schema.parse(value);
      if (keep(item)) items.push(item);
    }
    const link = raw["@odata.nextLink"];
    if (!link) return summary(items, false, hint);
    const next = nextQuery(link, path);
    if (items.length >= limit || !next || seen.has(next) || bounded.aborted) break;
    seen.add(next);
    query = next;
  }
  return summary(items, true, hint);
}
