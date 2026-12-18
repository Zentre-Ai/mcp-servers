import type { Download } from "./utils/download.js";
import { createServer } from "node:http";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { endpoints } from "./config.js";
import { graphClient } from "./utils/graph-client.js";
import { Refusal, resultOf } from "./utils/result.js";

export function createAppServer(
  path: keyof typeof endpoints,
  send: typeof fetch = fetch,
  download?: Download
) {
  const tools = endpoints[path];
  return createServer(async (req, res) => {
    if (req.url === "/health" && (req.method === "GET" || req.method === "HEAD"))
      return void res.writeHead(200).end("ok");
    if (req.url !== path) return void res.writeHead(404).end();
    if (req.method !== "POST") return void res.writeHead(405, { Allow: "POST" }).end();
    const token = /^Bearer ([^\s,]+)$/i.exec(req.headers.authorization ?? "")?.[1];
    if (!token) return void res.writeHead(401).end();
    const graph = graphClient(token, send, download);
    const server = new Server(
      { name: "mcp-server-microsoft-365", version: "1.0.0" },
      { capabilities: { tools: {} } }
    );
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    server.setRequestHandler(ListToolsRequestSchema, async () => ({
      tools: tools.map((tool) => tool.definition),
    }));
    server.setRequestHandler(CallToolRequestSchema, async ({ params }, { signal }) =>
      resultOf(async () => {
        const tool = tools.find((item) => item.definition.name === params.name);
        if (!tool) throw new Refusal("unavailable_tool");
        return tool.run(
          graph,
          params.arguments ?? {},
          AbortSignal.any([signal, AbortSignal.timeout(30_000)])
        );
      })
    );
    res.once("close", () => {
      void server.close();
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res);
    } catch {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }
  });
}
