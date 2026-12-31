/**
 * The tool surface: definitions built once per process, bound per request.
 *
 * A stateless HTTP server builds a fresh MCP server for every POST. Each tool's
 * schema, description and handler are therefore defined once, at module load,
 * and a request only binds them to the caller's backend; constructing 55 zod
 * schemas per request was the slowest step of a recall in this server.
 *
 * Every connected client pays for `tools/list` in its context on every turn,
 * so the listing is served lean and computed once per tool set: stripped of
 * what a model cannot use (the `$schema` URI, the safe-integer bounds every
 * `z.number().int()` emits, and the non-empty bound on strings). Validation
 * still runs on the full zod schemas, so every stripped bound is enforced.
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  type CallToolResult,
  ListToolsRequestSchema,
  type Tool,
  type ToolAnnotations,
} from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { BrainBackend } from "../backend/index.js";
import type { CallLog } from "./log.js";
import { outcomeOf } from "./result.js";

/** A tool as defined once: its listing fields and a handler taking the caller's backend. */
export interface ToolDefinition {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly annotations: ToolAnnotations;
  readonly inputSchema: z.ZodObject;
  readonly run: (backend: BrainBackend, args: never) => Promise<CallToolResult>;
}

export function defineTool<S extends z.ZodRawShape>(
  name: string,
  config: {
    title: string;
    description: string;
    annotations: ToolAnnotations;
    inputSchema: S;
    strictInput?: boolean;
  },
  run: (backend: BrainBackend, args: z.output<z.ZodObject<S>>) => Promise<CallToolResult>,
): ToolDefinition {
  return {
    name,
    title: config.title,
    description: config.description,
    annotations: config.annotations,
    inputSchema: config.strictInput
      ? z.strictObject(config.inputSchema)
      : z.object(config.inputSchema),
    run: run as ToolDefinition["run"],
  };
}

/** Listings by tool set, computed on first use. */
const listings = new WeakMap<readonly ToolDefinition[], Tool[]>();

/**
 * Register `tools` on `server`, bound to `backend`, and serve the lean listing.
 * Every call is recorded on `log` when one is given.
 */
export function serveTools(
  server: McpServer,
  tools: readonly ToolDefinition[],
  backend: BrainBackend,
  log?: CallLog,
): void {
  for (const tool of tools) {
    server.registerTool(
      tool.name,
      {
        title: tool.title,
        description: tool.description,
        annotations: tool.annotations,
        inputSchema: tool.inputSchema,
      },
      async (args: unknown) => {
        const started = performance.now();
        const result = await tool.run(backend, args as never);
        log?.call({
          tool: tool.name,
          outcome: outcomeOf(result),
          ms: performance.now() - started,
          resultBytes: resultBytes(result),
        });
        return result;
      },
    );
  }
  server.server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: listingFor(tools),
  }));
}

function resultBytes(result: CallToolResult): number {
  let bytes = 0;
  for (const part of result.content) {
    if (part.type === "text") bytes += Buffer.byteLength(part.text);
  }
  return bytes;
}

function listingFor(tools: readonly ToolDefinition[]): Tool[] {
  let listing = listings.get(tools);
  if (listing === undefined) {
    listing = tools.map((tool) => ({
      name: tool.name,
      title: tool.title,
      description: tool.description,
      inputSchema: lean(
        z.toJSONSchema(tool.inputSchema, { target: "draft-7", io: "input" }),
      ) as Tool["inputSchema"],
      annotations: tool.annotations,
    }));
    listings.set(tools, listing);
  }
  return listing;
}

/** Drop the parts of a generated JSON Schema that carry nothing for a model. */
function lean(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(lean);
  if (typeof node !== "object" || node === null) return node;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node)) {
    if (key === "$schema") continue;
    if (key === "maximum" && value === Number.MAX_SAFE_INTEGER) continue;
    if (key === "minimum" && value === Number.MIN_SAFE_INTEGER) continue;
    if (key === "minLength" && value === 1) continue;
    out[key] = lean(value);
  }
  return out;
}
