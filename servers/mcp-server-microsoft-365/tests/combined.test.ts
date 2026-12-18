import { once } from "node:events";
import { readFileSync } from "node:fs";
import { expect, test, vi } from "vitest";
import { combinedTools, configSchema } from "../src/config.js";
import { createAppServer } from "../src/server.js";

const read = (file: string) => JSON.parse(readFileSync(file, "utf8"));
const GROUPS = {
  mail: "Mail",
  calendar: "Calendar",
  teams: "Teams",
  sharepoint: "SharePoint",
  onedrive: "OneDrive",
  planner: "Planner",
};

test("/mcp is an accepted endpoint path", () => {
  expect(configSchema.safeParse({ MCP_ENDPOINT_PATH: "/mcp" }).success).toBe(true);
});

test("combined entry lists every app tool with its group and the same scope as the app entry", () => {
  const combined = read("entries/microsoft-365/mcp-config.json");
  expect(combined.mcp_endpoint_path).toBe("/mcp");
  expect(combined.description).toBe(
    "Microsoft 365 for work accounts: Mail, Calendar, Teams, SharePoint, OneDrive and Planner"
  );
  const expected = Object.entries(GROUPS).flatMap(([app, group]) =>
    read(`entries/${app}/mcp-config.json`).tools.map(
      (t: { name: string; description: string; scopes: string[] }) => ({ ...t, group })
    )
  );
  expect(combined.tools).toEqual(expected);
  expect(new Set(combined.tools.map((t: { name: string }) => t.name)).size).toBe(21);
  const allowed = new Set(combined.auth.oauth2.scopes);
  for (const tool of combined.tools) for (const s of tool.scopes) expect(allowed).toContain(s);
  expect(combined.auth.oauth2.scopes.slice(0, 3)).toEqual(["openid", "profile", "offline_access"]);
});

test("/mcp serves all six apps' tools from one process; per-app paths do not serve /mcp", async () => {
  const graph = vi.fn<typeof fetch>();
  const server = createAppServer("/mcp", graph).listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const addr = server.address();
    if (!addr || typeof addr === "string") throw Error();
    const request = (route: string, method: string) =>
      fetch(`http://127.0.0.1:${addr.port}${route}`, {
        method: "POST",
        headers: {
          authorization: "Bearer fixture",
          accept: "application/json, text/event-stream",
          "content-type": "application/json",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: {} }),
      });
    const listed = await (await request("/mcp", "tools/list")).json();
    const names = listed.result.tools.map((t: { name: string }) => t.name);
    const config = read("entries/microsoft-365/mcp-config.json");
    expect(names).toEqual(config.tools.map((t: { name: string }) => t.name));
    expect(names).toEqual(combinedTools.map((t) => t.definition.name));
    expect(
      listed.result.tools.every(
        (t: { annotations?: { readOnlyHint?: boolean } }) => t.annotations?.readOnlyHint
      )
    ).toBe(true);
    expect((await request("/mail/mcp", "tools/list")).status).toBe(404);
    expect(graph).not.toHaveBeenCalled();
  } finally {
    server.closeAllConnections();
    server.close();
  }
});
