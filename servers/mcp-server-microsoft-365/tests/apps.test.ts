import { once } from "node:events";
import { readFileSync } from "node:fs";
import { test, expect, vi } from "vitest";
import { apps } from "../src/config.js";
import { createAppServer } from "../src/server.js";

for (const path of Object.keys(apps) as (keyof typeof apps)[]) {
  test(`${path} lists its entry and refuses all other tools and paths before Graph`, async () => {
    const graph = vi.fn<typeof fetch>();
    const server = createAppServer(path, graph).listen(0, "127.0.0.1");
    await once(server, "listening");
    try {
      const addr = server.address();
      if (!addr || typeof addr === "string") throw Error();
      const request = (route: string, method: string, params: object) =>
        fetch(`http://127.0.0.1:${addr.port}${route}`, {
          method: "POST",
          headers: {
            authorization: "Bearer fixture",
            accept: "application/json, text/event-stream",
            "content-type": "application/json",
          },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        });
      const listed = await (await request(path, "tools/list", {})).json();
      const entry = JSON.parse(
        readFileSync(`entries/${path.split("/")[1]}/mcp-config.json`, "utf8")
      );
      expect(entry.mcp_endpoint_path).toBe(path);
      expect(
        listed.result.tools.map(({ name, description }: { name: string; description: string }) => ({
          name,
          description,
        }))
      ).toEqual(
        entry.tools.map(({ name, description }: { name: string; description: string }) => ({
          name,
          description,
        }))
      );
      for (const [other, tools] of Object.entries(apps)) {
        if (other === path) continue;
        expect((await request(other, "tools/list", {})).status).toBe(404);
        for (const tool of tools) {
          const res = await (
            await request(path, "tools/call", { name: tool.definition.name, arguments: {} })
          ).json();
          expect(JSON.parse(res.result.content[0].text).code).toBe("unavailable_tool");
        }
      }
      expect(graph).not.toHaveBeenCalled();
    } finally {
      server.closeAllConnections();
      server.close();
    }
  });
}
