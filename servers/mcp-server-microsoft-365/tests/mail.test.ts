import { readFileSync } from "node:fs";
import { once } from "node:events";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { CallToolResultSchema } from "@modelcontextprotocol/sdk/types.js";
import { beforeAll, afterAll, beforeEach, afterEach, test, expect, vi } from "vitest";
import { createAppServer } from "../src/server.js";
import { configSchema } from "../src/config.js";

const graph = vi.fn<typeof fetch>();
const server = createAppServer("/mail/mcp", graph);
let endpoint: URL;
const alice = new Client({ name: "alice", version: "1" });
const bob = new Client({ name: "bob", version: "1" });
beforeAll(async () => {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No local address");
  endpoint = new URL(`http://127.0.0.1:${address.port}/mail/mcp`);
  for (const [client, token] of [
    [alice, "fake-a"],
    [bob, "fake-b"],
  ] as const) {
    await client.connect(
      new StreamableHTTPClientTransport(endpoint, {
        requestInit: { headers: { Authorization: `Bearer ${token}` } },
      })
    );
  }
});
afterAll(async () => {
  await Promise.all([alice.close(), bob.close()]);
  server.closeAllConnections();
  server.close();
});
beforeEach(() => {
  graph.mockReset();
});
afterEach(() => {
  vi.restoreAllMocks();
});

async function call(name: string, args: Record<string, unknown> = {}, client = alice) {
  const result = CallToolResultSchema.parse(await client.callTool({ name, arguments: args }));
  expect(result.content).toHaveLength(1);
  const first = result.content[0];
  if (first.type !== "text") throw new Error("Expected text");
  expect(Buffer.byteLength(first.text)).toBeLessThanOrEqual(256 * 1024);
  return { fault: result.isError ?? false, body: JSON.parse(first.text), text: first.text };
}
const read = (client = alice) => call("read_mail", { id: "Ab+c=" }, client);
function message(content: string, contentType = "text") {
  return Response.json({ id: "Ab+c=", body: { content, contentType }, extra: "not returned" });
}

test("only the configured app can be listed; metadata matches Hub", async () => {
  expect(configSchema.safeParse({}).success).toBe(false);
  expect(configSchema.safeParse({ MCP_ENDPOINT_PATH: "/excel/mcp" }).success).toBe(false);
  const { tools } = await alice.listTools();
  const config = JSON.parse(readFileSync("mcp-config.json", "utf8"));
  expect(tools.map(({ name, description }) => ({ name, description }))).toEqual(
    config.tools.map(({ name, description }: { name: string; description: string }) => ({
      name,
      description,
    }))
  );
  expect(tools.map((t) => t.name)).toEqual(["list_mail_folders", "search_mail", "read_mail"]);
  expect(tools.every((t) => t.annotations?.readOnlyHint)).toBe(true);
  expect(graph).not.toHaveBeenCalled();
});
test("health, missing bearer, wrong path and unsupported HTTP method", async () => {
  expect((await fetch(new URL("/health", endpoint))).status).toBe(200);
  expect((await fetch(endpoint, { method: "POST" })).status).toBe(401);
  expect((await fetch(new URL("/calendar/mcp", endpoint), { method: "POST" })).status).toBe(404);
  expect((await fetch(endpoint, { method: "PUT" })).status).toBe(405);
  expect(graph).not.toHaveBeenCalled();
});
test.each(["list_calendar_events", "unknown", "send_mail", "delete_mail"])(
  "rejects %s without Graph",
  async (name) => {
    expect(await call(name)).toMatchObject({
      fault: false,
      body: { ok: false, code: "unavailable_tool" },
    });
    expect(graph).not.toHaveBeenCalled();
  }
);
test("strict input refuses other users, arbitrary addresses and empty queries", async () => {
  for (const [name, args] of [
    ["list_mail_folders", { user: "someone" }],
    ["read_mail", { id: "https://invalid.test" }],
    ["search_mail", { query: " " }],
    ["read_mail", { id: "id", nextLink: "anything" }],
  ] as const) {
    expect((await call(name, args)).body.code).toBe("invalid_input");
  }
  expect(graph).not.toHaveBeenCalled();
});
test("folder counts, first 25 only, no paging link returned or followed", async () => {
  graph.mockResolvedValueOnce(
    Response.json({
      value: Array(26).fill({
        id: "in",
        displayName: "Inbox",
        unreadItemCount: 1,
        totalItemCount: 4,
      }),
      "@odata.nextLink": "private-link",
    })
  );
  const { body, text } = await call("list_mail_folders");
  expect(body.data.items).toHaveLength(25);
  expect(body.data.moreAvailable).toBe(true);
  expect(text).not.toContain("private-link");
  expect(graph).toHaveBeenCalledOnce();
  expect(String(graph.mock.calls[0][0])).toContain(
    "https://graph.microsoft.com/v1.0/me/mailFolders?"
  );
});
test("search projects only summaries and encodes query as one value", async () => {
  graph.mockResolvedValueOnce(
    Response.json({ value: [{ id: "1", subject: "subject", body: "omitted" }] })
  );
  const query = "meeting & project";
  const { body } = await call("search_mail", { query });
  expect(body).toEqual({
    ok: true,
    data: { items: [{ id: "1", subject: "subject" }], moreAvailable: false },
  });
  const url = new URL(String(graph.mock.calls[0][0]));
  expect(url.pathname).toBe("/v1.0/me/messages");
  expect(url.searchParams.get("$search")).toBe(`"${query}"`);
  expect(url.searchParams.get("$top")).toBe("25");
});
test("requests plain text, encodes IDs and refuses HTML", async () => {
  graph
    .mockResolvedValueOnce(message("hello"))
    .mockResolvedValueOnce(message("<p>hello</p>", "html"));
  expect((await read()).body).toEqual({ ok: true, data: { id: "Ab+c=", text: "hello" } });
  const [url, init] = graph.mock.calls[0];
  expect(String(url)).toContain("/me/messages/Ab%2Bc%3D?");
  expect(init).toMatchObject({
    method: "GET",
    redirect: "manual",
    headers: { Prefer: 'outlook.body-content-type="text"' },
  });
  expect((await read()).body.code).toBe("unsupported");
});
test.each([
  [401, "reconnect"],
  [403, "permission_missing"],
  [404, "not_found"],
  [302, "try_later"],
])("safe first text refusal for %i", async (status, code) => {
  graph.mockResolvedValueOnce(new Response("private failure", { status }));
  const result = await read();
  expect(result).toMatchObject({ fault: false, body: { ok: false, code } });
  if (status === 403)
    expect(result.body.message).toBe("Microsoft did not grant access to this item.");
  expect(result.text).not.toContain("private failure");
  expect(graph).toHaveBeenCalledOnce();
});
test("overlapping users and retries keep authorization local", async () => {
  const pending = Promise.withResolvers<Response>();
  let countA = 0;
  graph.mockImplementation(async (_, options) => {
    const bearer = new Headers(options?.headers).get("Authorization");
    if (bearer === "Bearer fake-b") return message("B");
    if (bearer !== "Bearer fake-a") throw new Error("unexpected account");
    return ++countA === 1 ? pending.promise : message("A");
  });
  const first = read();
  await vi.waitFor(() => expect(countA).toBe(1));
  expect((await read(bob)).body.data.text).toBe("B");
  pending.resolve(new Response(null, { status: 429, headers: { "retry-after": "0" } }));
  expect((await first).body.data.text).toBe("A");
  expect(countA).toBe(2);
});
test("throttling one user does not block another or exceed budget", async () => {
  graph
    .mockResolvedValueOnce(new Response(null, { status: 429, headers: { "retry-after": "120" } }))
    .mockResolvedValueOnce(message("B"));
  expect((await read()).body.code).toBe("try_later");
  expect((await read(bob)).body.data.text).toBe("B");
  expect(graph).toHaveBeenCalledTimes(2);
});
test("retries a transient service error only once", async () => {
  graph.mockImplementation(
    async () => new Response(null, { status: 503, headers: { "retry-after": "0" } })
  );
  expect((await read()).body.code).toBe("try_later");
  expect(graph).toHaveBeenCalledTimes(2);
});
test("aborts stalled Graph request at attempt timeout", async () => {
  const original = AbortSignal.timeout.bind(AbortSignal);
  const spy = vi
    .spyOn(AbortSignal, "timeout")
    .mockImplementation((ms) => original(ms === 10_000 ? 5 : ms));
  graph.mockImplementation(
    (_, options) =>
      new Promise((_, reject) =>
        options?.signal?.addEventListener("abort", () => reject(options.signal?.reason))
      )
  );
  expect((await read()).body.code).toBe("try_later");
  expect(spy).toHaveBeenCalledWith(10_000);
  expect(spy).toHaveBeenCalledWith(30_000);
  expect(graph).toHaveBeenCalledOnce();
});
test("bounds serialized bytes and streamed input", async () => {
  graph
    .mockResolvedValueOnce(message("€".repeat(90_000)))
    .mockResolvedValueOnce(message("x".repeat(1_100_000)));
  expect((await read()).body.code).toBe("too_large");
  expect((await read()).body.code).toBe("too_large");
});
test("unexpected failure is flagged; no tokens or content are logged", async () => {
  const stdout = vi.spyOn(process.stdout, "write");
  const stderr = vi.spyOn(process.stderr, "write");
  graph
    .mockResolvedValueOnce(message("private content"))
    .mockRejectedValueOnce(new Error("fake-a private content"));
  await read();
  const failed = await read();
  expect(failed).toMatchObject({ fault: true, body: { ok: false, code: "internal" } });
  expect(
    [failed.text, ...stdout.mock.calls.flat(), ...stderr.mock.calls.flat()].join("")
  ).not.toMatch(/fake-a|private content/);
});
test("recipient and attachment facts survive; a trailing backslash is doubled in search", async () => {
  const recipient = { emailAddress: { name: "Ann", address: "ann@example.invalid" } };
  const info = {
    id: "a",
    hasAttachments: true,
    toRecipients: [recipient],
    ccRecipients: [recipient],
    bccRecipients: [],
  };
  graph
    .mockResolvedValueOnce(Response.json({ value: [info] }))
    .mockResolvedValueOnce(
      Response.json({ ...info, body: { contentType: "text", content: "Attached" } })
    );
  expect((await call("search_mail", { query: "dir\\" })).body.data.items[0]).toEqual({
    ...info,
    toRecipientCount: 1,
    ccRecipientCount: 1,
    bccRecipientCount: 0,
  });
  expect(new URL(String(graph.mock.calls[0][0])).searchParams.get("$search")).toBe('"dir\\\\"');
  expect((await read()).body.data).toMatchObject(info);
});
test.each([100, 150])("previews ten of %i recipients only on search", async (count) => {
  const people = Array(count).fill({
    emailAddress: { name: "Alex Example", address: "alex@example.invalid" },
  });
  const info = { id: "a", toRecipients: people };
  graph
    .mockResolvedValueOnce(Response.json({ value: Array(25).fill(info) }))
    .mockResolvedValueOnce(
      Response.json({ ...info, body: { contentType: "text", content: "hello" } })
    );
  const item = (await call("search_mail", { query: "alex" })).body.data.items[0];
  expect(item.toRecipients).toHaveLength(10);
  expect(item.toRecipientCount).toBe(count);
  expect((await read()).body.data).toMatchObject(info);
});
