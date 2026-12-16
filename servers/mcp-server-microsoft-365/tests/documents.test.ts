import { parseDocument } from "../src/utils/parser.js";
import { afterEach, expect, test, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { createServer } from "node:http";
import { once } from "node:events";
import { apps } from "../src/config.js";
import { graphClient } from "../src/utils/graph-client.js";
import { fileLimit, type Download } from "../src/utils/download.js";
import { formats, type Format } from "../src/utils/parser.js";
import { resultOf } from "../src/utils/result.js";

const fixture = vi.hoisted(() => ({ mode: "", starts: 0 }));
vi.mock("node:child_process", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:child_process")>();
  return {
    ...actual,
    spawn(command: string, args: string[], options: import("node:child_process").SpawnOptions) {
      fixture.starts++;
      if (Object.keys(options.env ?? {}).join() !== "PATH" || args.join().includes("signed-secret"))
        throw Error("Unexpected worker context");
      if (fixture.mode)
        args = [...args.slice(0, 3), resolve("tests/worker-fixture.py"), args[3], fixture.mode];
      return actual.spawn(command, args, options);
    },
  };
});
afterEach(() => {
  fixture.mode = "";
  fixture.starts = 0;
  vi.restoreAllMocks();
});
const make = (kind: string, extra = "") =>
  execFileSync("python3", ["-I", "-B", "-S", "tests/documents.py", kind, extra], {
    env: { PATH: "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin" },
  });
const siteId = "example.sharepoint.com" + ",12345678-abcd-4321-8210-123456789abc".repeat(2);
const source = "https://example.sharepoint.com/doc";
const signed = source + "?signed-secret";
const docs = {
  txt: Buffer.from("private fixture"),
  pdf: make("pdf"),
  docx: make("docx"),
  encrypted: make("encrypted"),
  scan: make("scan"),
  limit: make("limit"),
  unsafe: make("unsafe"),
  doctype: make("doctype"),
};
for (const app of ["onedrive", "sharepoint"] as const) {
  const tool = apps[`/${app}/mcp`].find((t) => t.definition.name === `read_${app}_document`)!;
  const personal = app === "onedrive";
  function setup(format: Format = "txt", bytes: Buffer = docs[format]) {
    const meta = {
      id: "f",
      name: `fixture.${format}`,
      file: { mimeType: formats[format] },
      size: bytes.length,
      webUrl: source,
      eTag: "v1",
      parentReference: { driveId: "d" },
    };
    const changed: Record<string, unknown> = {};
    const url = { location: signed };
    let reads = 0;
    const graph = vi.fn<typeof fetch>(async (input, init) => {
      const path = new URL(String(input)).pathname.slice(5);
      if (
        init?.method !== "GET" ||
        init.redirect !== "manual" ||
        new Headers(init.headers).get("authorization") !== "Bearer test-secret"
      )
        throw Error("wrong Graph request");
      if (path === "/me/drives")
        return Response.json({ value: [{ id: "d", driveType: "business" }] });
      if (path === "/sites/root") return Response.json({ id: siteId });
      if (path === `/sites/${siteId}/drives`)
        return Response.json({ value: [{ id: "d", driveType: "documentLibrary" }] });
      const base = (personal ? "/me/drive" : "/drives/d") + "/items/f";
      if (path === base) return Response.json(reads++ ? { ...meta, ...changed } : meta);
      if (path === base + "/content") return new Response(null, { status: 302, headers: url });
      throw Error("wrong route");
    });
    const download = vi.fn<Download>(async () => new Response(new Uint8Array(bytes)));
    const call = async (args: object = {}) => {
      const result = await resultOf(() =>
        tool.run(
          graphClient("test-secret", graph, download),
          { id: "f", ...(!personal ? { driveId: "d", siteId } : {}), ...args },
          new AbortController().signal
        )
      );
      expect(result.isError).not.toBe(true);
      if (result.content[0].type !== "text") throw Error();
      expect(result.content[0].text).not.toMatch(/signed-secret|test-secret/);
      return JSON.parse(result.content[0].text);
    };
    return { call, meta, changed, download, url, graph };
  }
  test.each(["folder", "package"])(`${app} M4 rejects %s items`, async (field) => {
    const { meta, call } = setup();
    Object.assign(meta, { [field]: {} });
    expect((await call()).code).toBe("unsafe_file");
  });
  test(`${app} M4 validates byte length except stable Word metadata`, async () => {
    const txt = setup();
    txt.meta.size++;
    expect((await txt.call()).code).toBe("malformed_file");
    const doc = setup("docx");
    doc.meta.size++;
    const parsed = await doc.call();
    expect(parsed.data.notes.join()).toContain("size differs");
    doc.download.mockResolvedValueOnce(
      new Response(new Uint8Array(docs.docx), {
        headers: { "content-length": String(doc.meta.size) },
      })
    );
    expect((await doc.call()).code).toBe("malformed_file");
  });
  test.each([
    ["size", 100],
    ["webUrl", source + "/other"],
  ] as const)(`${app} M4 rechecks %s`, async (field, value) => {
    const { call, changed } = setup();
    changed[field] = value;
    expect((await call()).code).toBe("file_changed");
  });
  test(`${app} M4 returns only identifying Office query fields`, async () => {
    const { call, meta } = setup();
    meta.webUrl =
      "https://example.sharepoint.com/_layouts/15/Doc.aspx?sourcedoc=abc&file=notes.txt&action=view&unrelated=private#fragment";
    expect((await call()).data.source.webUrl).toBe(
      "https://example.sharepoint.com/_layouts/15/Doc.aspx?sourcedoc=abc&file=notes.txt&action=view"
    );
  });
  test(`${app} M4 refuses URL user info`, async () => {
    const { call, url } = setup();
    url.location = "https://name@example.sharepoint.com/doc";
    expect((await call()).code).toBe("unsafe_file");
  });
  test(`${app} M4 refuses non-SharePoint suffix even for matching hosts`, async () => {
    const { call, url, meta } = setup();
    meta.webUrl = url.location = "https://example.invalid/doc";
    expect((await call()).code).toBe("unsafe_file");
  });
  test(`${app} M4 download permission refusal`, async () => {
    const { call, download } = setup();
    download.mockResolvedValueOnce(new Response(null, { status: 403 }));
    expect((await call()).code).toBe("permission_missing");
  });
  test(`${app} one retry for short download throttling only`, async () => {
    const { call, download } = setup();
    const throttle = (wait: string) =>
      new Response(null, { status: 429, headers: { "retry-after": wait } });
    download.mockResolvedValueOnce(throttle("0"));
    expect((await call()).ok).toBe(true);
    download.mockResolvedValueOnce(throttle("120"));
    expect(await call()).toMatchObject({ code: "try_later", retryAfterSeconds: 120 });
    download.mockResolvedValueOnce(throttle("0")).mockResolvedValueOnce(throttle("0"));
    expect((await call()).code).toBe("try_later");
    expect(download).toHaveBeenCalledTimes(5);
  });
  test(`${app} reports ignored embedded data`, async () => {
    const { data } = await setup("docx", docs.unsafe).call();
    expect(data.untrustedContent).toBe(true);
    expect(data.notes.join()).toContain("Embedded");
  });
  test(`${app} occupies both slots before starting a third download`, async () => {
    const { call, download } = setup();
    const gate = Promise.withResolvers<void>();
    download.mockImplementation(async () => {
      await gate.promise;
      return new Response(new Uint8Array(docs.txt));
    });
    const pending = [call(), call()];
    try {
      await vi.waitFor(() => expect(download).toHaveBeenCalledTimes(2));
      const result = await Promise.race([
        call(),
        new Promise<{ code: string }>((resolve) =>
          setTimeout(() => resolve({ code: "late" }), 400)
        ),
      ]);
      expect(result.code).toBe("parser_busy");
      expect(download).toHaveBeenCalledTimes(2);
    } finally {
      gate.resolve();
      await Promise.all(pending);
    }
  });
  test.each([
    ["txt", "private fixture"],
    ["docx", "DOCX fixture"],
    ["pdf", "[Page 1]\nPDF fixture"],
  ] as const)(`${app} reads %s in a child without forwarding credentials`, async (kind, text) => {
    const { call, download } = setup(kind);
    expect((await call()).data).toMatchObject({
      text,
      source: { webUrl: source },
      truncated: false,
      version: "v1",
    });
    expect(download).toHaveBeenCalledWith(new URL(signed), expect.any(AbortSignal));
    expect(fixture.starts).toBe(1);
  });
  test.each([
    ["pdf", docs.scan, "no_text"],
    ["pdf", docs.encrypted, "encrypted"],
    ["pdf", Buffer.from("not PDF"), "malformed_file"],
    ["docx", docs.limit, "file_too_large"],

    ["docx", docs.doctype, "unsafe_file"],
    ["docx", docs.txt, "malformed_file"],
    ["txt", Buffer.from([255]), "invalid_encoding"],
    ["txt", docs.pdf, "malformed_file"],
  ] as const)(`${app} %s refuses invalid fixture %#`, async (kind, bytes, code) => {
    expect((await setup(kind, bytes).call()).code).toBe(code);
  });
  test(`${app} external DOCX relationship triggers no request`, async () => {
    let hits = 0;
    const listener = createServer((_, res) => {
      hits++;
      res.end();
    }).listen(0, "127.0.0.1");
    await once(listener, "listening");
    try {
      const addr = listener.address();
      if (!addr || typeof addr === "string") throw Error();
      const bytes = make("external", `http://127.0.0.1:${addr.port}/external`);
      expect((await setup("docx", bytes).call()).data.text).toBe("DOCX fixture");
      expect(hits).toBe(0);
    } finally {
      listener.close();
    }
  });
  test.each([
    [{ name: "fixture.csv" }, "unsupported_file"],
    [{ file: { mimeType: "image/png" } }, "unsupported_file"],
    [{ size: fileLimit + 1 }, "file_too_large"],
    [{ malware: {} }, "unsafe_file"],
    [{ remoteItem: {} }, "foreign_drive"],
    [{ parentReference: { driveId: "other" } }, "foreign_drive"],
  ] as const)(`${app} rejects metadata %# before downloading`, async (update, code) => {
    const { meta, call, download } = setup();
    Object.assign(meta, update);
    expect((await call()).code).toBe(code);
    expect(download).not.toHaveBeenCalled();
    expect(fixture.starts).toBe(0);
  });
  test(`${app} refuses declared or streamed oversize and wrong response media type`, async () => {
    const { download, call } = setup();
    download
      .mockResolvedValueOnce(
        new Response(null, { headers: { "Content-Length": String(fileLimit + 1) } })
      )
      .mockResolvedValueOnce(
        new Response(
          new ReadableStream({
            start(c) {
              c.enqueue(new Uint8Array(fileLimit));
              c.enqueue(new Uint8Array(1));
              c.close();
            },
          })
        )
      )
      .mockResolvedValueOnce(
        new Response(null, { headers: { "Content-Type": "application/pdf" } })
      );
    expect((await call()).code).toBe("file_too_large");
    expect((await call()).code).toBe("file_too_large");
    expect((await call()).code).toBe("unsupported_file");
    expect(fixture.starts).toBe(0);
  });
  test(`${app} validates both redirect hops`, async () => {
    const { url, download, call } = setup();
    for (const value of [
      "https://other.sharepoint.com/item",
      "https://127.0.0.1",
      "http://example.sharepoint.com",
      "https://example.sharepoint.com:444/item",
    ]) {
      url.location = value;
      expect((await call()).code).toBe("unsafe_file");
    }
    expect(download).not.toHaveBeenCalled();
    url.location = signed;
    download.mockResolvedValueOnce(Response.redirect(signed));
    expect((await call()).code).toBe("unsafe_file");
    expect(download).toHaveBeenCalledOnce();
  });
  test(`${app} accepts exactly five MiB and returns only the requested part`, async () => {
    const { call } = setup("txt", Buffer.alloc(fileLimit, 65));
    const { data } = await call();
    expect(data.text).toHaveLength(20_000);
    expect(data.nextOffset).toBe(20_000);
  });
  test(`${app} Unicode continuation and version recheck`, async () => {
    const { call, meta, download } = setup("txt", Buffer.from("😀".repeat(20_000) + "end"));
    const { data } = await call();
    expect([...data.text]).toHaveLength(20_000);
    expect(data.nextOffset).toBe(20_000);
    expect(data.truncated).toBe(true);
    const next = { version: data.version, offset: data.nextOffset };
    expect((await call(next)).data.text).toBe("end");
    meta.eTag = "v2";
    expect((await call(next)).code).toBe("file_changed");
    expect((await call({ offset: 1 })).code).toBe("invalid_input");
    expect(download).toHaveBeenCalledTimes(2);
    for (const diff of [
      { eTag: "v3" },
      { name: "other.docx" },
      { file: { mimeType: "other" } },
      { id: "other" },
    ]) {
      const check = setup();
      Object.assign(check.changed, diff);
      expect((await check.call()).ok).toBe(false);
    }
    expect(fixture.starts).toBe(2);
  });
  test(`${app} aborts a stalled download`, async () => {
    const { call, download } = setup();
    const original = AbortSignal.timeout.bind(AbortSignal);
    const timer = vi
      .spyOn(AbortSignal, "timeout")
      .mockImplementation((ms) => original(ms === 10_000 ? 20 : ms));
    download.mockImplementationOnce(
      (_, signal) =>
        new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)))
    );
    expect((await call()).code).toBe("download_timeout");
    expect(timer).toHaveBeenCalledWith(10_000);
  });
  test(`${app} worker crash and memory overrun affect only that read`, async () => {
    const { call } = setup();
    fixture.mode = "crash";
    expect((await call()).code).toBe("parser_failed");
    fixture.mode = "memory";
    expect((await call()).code).toBe("parser_memory");
    fixture.mode = "";
    expect((await call()).ok).toBe(true);
  });
  test(`${app} two busy workers reject a third then time out`, async () => {
    fixture.mode = "timeout";
    const { call } = setup();
    const started = performance.now();
    const pending = [call(), call()];
    await vi.waitFor(() => expect(fixture.starts).toBe(2));
    expect((await call()).code).toBe("parser_busy");
    expect((await Promise.all(pending)).map((x) => x.code)).toEqual([
      "parse_timeout",
      "parse_timeout",
    ]);
    expect(performance.now() - started).toBeGreaterThanOrEqual(4900);
    expect(performance.now() - started).toBeLessThan(6000);
    fixture.mode = "";
    expect((await call()).ok).toBe(true);
  }, 10000);
  test(`${app} no content or links in stdout or stderr`, async () => {
    const stdout = vi.spyOn(process.stdout, "write");
    const stderr = vi.spyOn(process.stderr, "write");
    const { call, download } = setup();
    await call();
    download.mockRejectedValueOnce(new Error(signed));
    await call();
    expect([...stdout.mock.calls.flat(), ...stderr.mock.calls.flat()].join("")).not.toMatch(
      /signed-secret|test-secret|private fixture|example\.sharepoint/
    );
  });
}

test("M4 output cap refuses even a valid padded response", async () => {
  fixture.mode = "output";
  await expect(
    parseDocument(docs.txt, "txt", 0, new AbortController().signal)
  ).rejects.toMatchObject({ code: "parser_failed" });
});
test("M4 cancellation stops the worker group before timeout", async () => {
  fixture.mode = "cancel";
  const controller = new AbortController();
  const start = performance.now();
  const pending = parseDocument(docs.txt, "txt", 0, controller.signal);
  controller.abort();
  await expect(pending).rejects.toMatchObject({ code: "try_later" });
  expect(performance.now() - start).toBeLessThan(2000);
}, 7000);
