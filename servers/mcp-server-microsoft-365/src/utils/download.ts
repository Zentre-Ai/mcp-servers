import { setTimeout as wait } from "node:timers/promises";
import { lookup } from "node:dns";
import { get } from "node:https";
import { Readable } from "node:stream";
import ipaddr from "ipaddr.js";
import { Refusal } from "./result.js";

export const fileLimit = 5 * 1024 * 1024;
export type Download = (url: URL, signal: AbortSignal) => Promise<Response>;
export function sharepointUrl(value: string) {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Refusal("unsafe_file");
  }
  if (
    url.protocol !== "https:" ||
    url.port ||
    url.username ||
    url.password ||
    !url.hostname.endsWith(".sharepoint.com")
  )
    throw new Refusal("unsafe_file");
  return url;
}

export const publicDownload: Download = (url, signal) =>
  new Promise((resolve, reject) => {
    const request = get(
      url,
      {
        signal,
        agent: false,
        family: 4,
        lookup(host, _, done) {
          lookup(host, { family: 4, all: true }, (error, addresses) => {
            if (error) return done(error, "", 4);
            if (
              !addresses.length ||
              addresses.some((a) => ipaddr.parse(a.address).range() !== "unicast")
            )
              return done(new Refusal("unsafe_file"), "", 4);
            done(null, addresses[0].address, 4);
          });
        },
      },
      (res) => {
        if (res.statusCode === 429 || res.statusCode === 403) {
          res.destroy();
          resolve(
            new Response(null, {
              status: res.statusCode,
              headers: { "retry-after": res.headers["retry-after"] ?? "1" },
            })
          );
          return;
        }
        if (res.statusCode !== 200) {
          res.destroy();
          reject(
            new Refusal(
              res.statusCode && res.statusCode >= 300 && res.statusCode < 400
                ? "unsafe_file"
                : "try_later"
            )
          );
          return;
        }
        const headers = new Headers();
        for (const name of ["content-length", "content-type"]) {
          const value = res.headers[name];
          if (typeof value === "string") headers.set(name, value);
        }
        resolve(new Response(Readable.toWeb(res) as ReadableStream<Uint8Array>, { headers }));
      }
    );
    request.once("error", reject);
  });

export async function fetchContent(
  path: string,
  host: string,
  mime: string,
  signal: AbortSignal,
  send: typeof fetch,
  token: string,
  download: Download
) {
  const deadline = performance.now() + 10_000;
  const timeout = AbortSignal.timeout(10_000);
  const combined = AbortSignal.any([timeout, signal]);
  try {
    let response = await send(new URL(`https://graph.microsoft.com/v1.0${path}/content`), {
      method: "GET",
      redirect: "manual",
      headers: { Authorization: `Bearer ${token}`, "Accept-Encoding": "identity" },
      signal: combined,
    });
    if (response.status === 302) {
      await response.body?.cancel();
      const target = sharepointUrl(response.headers.get("location") ?? "");
      if (target.hostname !== host) throw new Refusal("unsafe_file");
      response = await download(target, combined);
      for (let attempt = 0; response.status === 429; attempt++) {
        await response.body?.cancel();
        const header = response.headers.get("retry-after") ?? "1";
        const delay = /^\d+$/.test(header)
          ? Number(header) * 1000
          : Math.max(0, Date.parse(header) - Date.now());
        if (!Number.isSafeInteger(delay)) throw new Refusal("try_later");
        if (attempt > 0 || performance.now() + delay >= deadline)
          throw new Refusal("try_later", Math.ceil(delay / 1000));
        await wait(delay, undefined, { signal: combined });
        response = await download(target, combined);
      }
    }
    if (response.status !== 200) {
      await response.body?.cancel();
      if (response.status === 401) throw new Refusal("reconnect");
      if (response.status === 403) throw new Refusal("permission_missing");
      if (response.status === 404) throw new Refusal("not_found");
      if (response.status >= 300 && response.status < 400) throw new Refusal("unsafe_file");
      throw new Refusal("try_later");
    }
    const contentType = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
    if (contentType && contentType !== "application/octet-stream" && contentType !== mime) {
      await response.body?.cancel();
      throw new Refusal("unsupported_file");
    }
    const declared = response.headers.get("content-length");
    if (Number(declared) > fileLimit) {
      await response.body?.cancel();
      throw new Refusal("file_too_large");
    }
    if (!response.body) {
      if (Number(declared)) throw new Refusal("malformed_file");
      return Buffer.alloc(0);
    }
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.byteLength;
      if (size > fileLimit) throw new Refusal("file_too_large");
      chunks.push(chunk);
    }
    if (declared !== null && size !== Number(declared)) throw new Refusal("malformed_file");
    return Buffer.concat(chunks);
  } catch (e) {
    if (timeout.aborted) throw new Refusal("download_timeout");
    if (e instanceof Refusal) throw e;
    throw new Refusal("try_later");
  }
}
