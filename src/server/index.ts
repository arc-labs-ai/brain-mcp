/** MCP server definition shared by HTTP and stdio. */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { BrainBackend } from "../backend/index.js";
import { PACKAGE_VERSION } from "../client-identity.js";
import type { CallLog } from "./log.js";
import { type ToolDefinition, serveTools } from "./surface.js";
import { cognitiveTools } from "./tools/cognitive.js";
import { entityTools } from "./tools/entities.js";
import { graphTools } from "./tools/graph.js";
import { identityTools, localKeyTools } from "./tools/identity.js";
import { knowledgeTools } from "./tools/knowledge.js";
import { memoryTools } from "./tools/memory.js";
import { queryTools } from "./tools/query.js";
import { schemaTools } from "./tools/schema.js";
import { workspaceTools } from "./tools/workspace.js";

export const SERVER_NAME = "brain-mcp";
/** Reported to the client as `serverInfo.version` on initialize. */
export const SERVER_VERSION = PACKAGE_VERSION;

/**
 * Whether this process's environment belongs to the user.
 *
 * True on stdio, where the MCP client launched this process and its env vars
 * are the user's own. False over HTTP, where one deployment serves many
 * callers and the environment is the operator's. The BYOK key tools read a
 * named env var rather than taking a key as an argument, so they are only
 * served when that env is actually the caller's — see `tools/identity.ts`.
 */
export interface ServerOptions {
  readsLocalEnvironment: boolean;
  /** Where each tool call is recorded; absent, calls are not logged. */
  callLog?: CallLog;
}

/**
 * The tools served over HTTP, in the order an agent sees them listed: the core
 * loop first and the introspection surface last.
 */
const HOSTED_TOOLS: readonly ToolDefinition[] = [
  ...memoryTools,
  ...cognitiveTools,
  ...graphTools,
  ...entityTools,
  ...knowledgeTools,
  ...schemaTools,
  ...queryTools,
  ...workspaceTools,
  ...identityTools,
];

/** The stdio tool set: the hosted tools plus the provider-key tools. */
const LOCAL_TOOLS: readonly ToolDefinition[] = [...HOSTED_TOOLS, ...localKeyTools];

/**
 * Build a fresh {@link McpServer} wired to `backend`. In stateless HTTP mode a
 * new server is built per request, so this is called on each POST; the tool
 * definitions it binds are built once per process.
 */
export function buildServer(backend: BrainBackend, opts: ServerOptions): McpServer {
  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    {
      instructions:
        "`delete_space` irreversibly erases only the exact space addressed by this connection. " +
        "It requires forget permission and `confirm_space_id` matching the `space_id` from `whoami`. " +
        "Refused if the identity has no space ID, the IDs differ, or legal hold applies.",
    },
  );
  backend.nameClient(() => server.server.getClientVersion()?.name);
  serveTools(
    server,
    opts.readsLocalEnvironment ? LOCAL_TOOLS : HOSTED_TOOLS,
    backend,
    opts.callLog,
  );
  return server;
}
