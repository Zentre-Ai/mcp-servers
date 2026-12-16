import { EventEmitter } from "node:events";
import { Readable } from "node:stream";
import { expect, test, vi } from "vitest";
import { fetchContent, publicDownload } from "../src/utils/download.js";

const network = vi.hoisted(() => ({
  addresses: ["1.1.1.1"],
  connected: "",
  options: {},
  status: 200,
}));
vi.mock("node:dns", () => ({
  lookup: (_host: string, _options: unknown, done: (error: null, list: object[]) => void) =>
    done(
      null,
      network.addresses.map((address) => ({ address, family: 4 }))
    ),
}));
vi.mock("node:https", () => ({
  get(
    url: URL,
    options: {
      lookup: (h: string, o: object, cb: (e: Error | null, address: string) => void) => void;
    },
    accept: (res: Readable) => void
  ) {
    const req = new EventEmitter();
    network.options = options;
    queueMicrotask(() =>
      options.lookup(url.hostname, {}, (err, address) => {
        if (err) {
          req.emit("error", err);
          return;
        }
        network.connected = address;
        accept(
          Object.assign(Readable.from([Buffer.from("abc")]), {
            statusCode: network.status,
            headers: { "content-type": "text/plain" },
          })
        );
      })
    );
    return req;
  },
}));
const request = () =>
  publicDownload(new URL("https://files.sharepoint.com/file"), new AbortController().signal);
test("production HTTPS adapter uses only the checked address and sends no credentials", async () => {
  const response = await request();
  expect(await response.text()).toBe("abc");
  expect(network.connected).toBe("1.1.1.1");
  expect(network.options).not.toHaveProperty("headers");
  expect(network.options).not.toHaveProperty("auth");
  network.status = 302;
  await expect(request()).rejects.toMatchObject({ code: "unsafe_file" });
  network.connected = "";
  network.addresses = ["1.1.1.1", "10.0.0.1"];
  await expect(request()).rejects.toMatchObject({ code: "unsafe_file" });
  expect(network.connected).toBe("");
});

test("production deadline spans Graph and the download hop", async () => {
  const start = performance.now();
  const graph = async () => Response.redirect("https://files.sharepoint.com/file");
  const result = fetchContent(
    "/me/drive/items/f",
    "files.sharepoint.com",
    "text/plain",
    new AbortController().signal,
    graph,
    "fixture",
    (_, signal) =>
      new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)))
  );
  await expect(result).rejects.toMatchObject({ code: "download_timeout" });
  expect(performance.now() - start).toBeGreaterThanOrEqual(9900);
}, 15000);
test("direct content requests identity encoding for byte length validation", async () => {
  const result = await fetchContent(
    "/me/drive/items/f",
    "files.sharepoint.com",
    "text/plain",
    new AbortController().signal,
    async (_, init) =>
      new Response("abc", {
        headers: {
          "content-length":
            new Headers(init?.headers).get("accept-encoding") === "identity" ? "3" : "23",
        },
      }),
    "fixture",
    publicDownload
  );
  expect(result.toString()).toBe("abc");
});
