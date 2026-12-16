import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { Graph } from "../utils/graph-client.js";
import { Refusal } from "../utils/result.js";

export function readTool<S extends z.ZodRawShape>(
  name: string,
  description: string,
  shape: S,
  read: (graph: Graph, args: z.infer<z.ZodObject<S>>, signal: AbortSignal) => Promise<unknown>
) {
  const schema = z.object(shape).strict();
  const definition: Tool = {
    name,
    description,
    inputSchema: z.toJSONSchema(schema, { target: "draft-7", io: "input" }) as Tool["inputSchema"],
    annotations: { readOnlyHint: true },
  };
  return {
    definition,
    async run(graph: Graph, input: unknown, signal: AbortSignal) {
      const parsed = schema.safeParse(input);
      if (!parsed.success) throw new Refusal("invalid_input");
      return read(graph, parsed.data, signal);
    },
  };
}
