import { fetchContent, publicDownload, type Download } from "./download.js";
import { setTimeout as wait } from "node:timers/promises";
import { Refusal } from "./result.js";

const attemptMs = 10_000;
const retryable = new Set([429, 500, 502, 503, 504]);

function delayMs(header: string | null) {
  if (!header) return 1000;
  if (/^\d+$/.test(header)) return Number(header) * 1000;
  const when = Date.parse(header);
  return Number.isFinite(when) ? Math.max(0, when - Date.now()) : 1000;
}

async function readJson(response: Response): Promise<unknown> {
  if (!response.body) throw new Error("Empty Graph response");
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const part of response.body) {
    size += part.byteLength;
    if (size > 1024 * 1024) throw new Refusal("too_large");
    chunks.push(part);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

export function graphClient(
  token: string,
  send: typeof fetch,
  download: Download = publicDownload
) {
  const read = async (
    path: string,
    params: Record<string, string> | string,
    signal: AbortSignal
  ): Promise<unknown> => {
    const url = new URL(`https://graph.microsoft.com/v1.0${path}`);
    url.search = typeof params === "string" ? params : new URLSearchParams(params).toString();
    const deadline = performance.now() + 30_000;
    for (let attempt = 0; attempt < 2; attempt++) {
      const timeout = AbortSignal.timeout(attemptMs);
      const combined = AbortSignal.any([signal, timeout]);
      try {
        const response = await send(url, {
          method: "GET",
          redirect: "manual",
          signal: combined,
          headers: { Authorization: `Bearer ${token}`, Prefer: 'outlook.body-content-type="text"' },
        });
        if (response.ok) return await readJson(response);
        await response.body?.cancel();
        if (response.status === 401) throw new Refusal("reconnect");
        if (response.status === 403) throw new Refusal("permission_missing");
        if (response.status === 404) throw new Refusal("not_found");
        if (response.status === 400) throw new Refusal("invalid_input");
        const delay = delayMs(response.headers.get("retry-after"));
        if (
          attempt ||
          !retryable.has(response.status) ||
          performance.now() + delay + attemptMs > deadline
        )
          throw new Refusal("try_later");
        await wait(delay, undefined, { signal });
      } catch (error) {
        if (combined.aborted || error instanceof TypeError) throw new Refusal("try_later");
        throw error;
      }
    }
    throw new Refusal("try_later");
  };
  return Object.assign(read, {
    content: (path: string, host: string, mime: string, signal: AbortSignal) =>
      fetchContent(path, host, mime, signal, send, token, download),
  });
}
export type Graph = ReturnType<typeof graphClient>;
