import { expect, test, vi } from "vitest";
import { apps } from "../src/config.js";
import { graphClient } from "../src/utils/graph-client.js";
import { resultOf } from "../src/utils/result.js";
export function fixture(path: keyof typeof apps) {
  const graph = vi.fn<typeof fetch>();
  const respond = (...values: unknown[]) => {
    for (const value of values) graph.mockResolvedValueOnce(Response.json(value));
  };
  const call = async (name: string, input: object = {}, token = "fixture") => {
    const tool = apps[path].find((t) => t.definition.name === name)!;
    const result = await resultOf(() =>
      tool.run(graphClient(token, graph), input, new AbortController().signal)
    );
    if (result.isError || result.content[0].type !== "text") throw Error("Unexpected failure");
    return JSON.parse(result.content[0].text);
  };
  return { graph, call, respond };
}
export function isolation(
  path: keyof typeof apps,
  tool: string,
  args: object,
  invalid: object,
  reply: (user: string) => unknown
) {
  test(`${path} rejects invalid IDs before Graph`, async () => {
    const { call, graph } = fixture(path);
    expect((await call(tool, invalid)).code).toBe("invalid_input");
    expect(graph).not.toHaveBeenCalled();
  });
  test(`${path} parallel users receive only their own results`, async () => {
    const { call, graph } = fixture(path);
    const gate = Promise.withResolvers<void>();
    graph.mockImplementation(async (_, init) => {
      const user = new Headers(init?.headers).get("authorization")!.split(" ")[1];
      if (user === "alice") await gate.promise;
      else gate.resolve();
      return Response.json(reply(user));
    });
    const [a, b] = await Promise.all(["alice", "bob"].map((user) => call(tool, args, user)));
    expect(JSON.stringify(a.data)).toContain("alice");
    expect(JSON.stringify(b.data)).toContain("bob");
    for (const [url, init] of graph.mock.calls) {
      expect(init?.method).toBe("GET");
      expect(String(url)).toMatch(/^https:\/\/graph.microsoft.com\/v1\.0\//);
    }
  });
}
