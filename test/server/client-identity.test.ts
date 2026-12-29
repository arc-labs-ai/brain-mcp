/**
 * Every backend request names this server in `X-Brain-Client`:
 * `brain-mcp/<version>`, plus a host-app token when the MCP client that
 * initialized the session is a known app. Asserted on the request the backend
 * received.
 */

import { readFileSync } from "node:fs";
import { type IncomingHttpHeaders, type Server, createServer } from "node:http";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { BrainBackend } from "../../src/backend/index.js";
import { brainClientHeader, hostApp } from "../../src/client-identity.js";
import type { Config } from "../../src/config/index.js";
import { buildApp } from "../../src/index.js";
import { buildServer } from "../../src/server/index.js";

const VERSION = (
  JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as {
    version: string;
  }
).version;

let seen: IncomingHttpHeaders[] = [];
let backendServer: Server;
let appServer: Server;
let backendUrl: string;
let mcpUrl: string;

function listen(server: Server): Promise<number> {
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (addr === null || typeof addr === "string") throw new Error("no port");
      resolve(addr.port);
    });
  });
}

beforeAll(async () => {
  backendServer = createServer((req, res) => {
    req.resume();
    req.on("end", () => {
      seen.push(req.headers);
      res.setHeader("content-type", "application/json");
      res.end(
        JSON.stringify({ shape: "passages", evidence_complete: true, memories: [] }),
      );
    });
  });
  backendUrl = `http://127.0.0.1:${await listen(backendServer)}`;
  const cfg: Config = {
    backendUrl,
    port: 0,
    host: "127.0.0.1",
    requestTimeoutMs: 2000,
    logLevel: "error",
  };
  appServer = buildApp(cfg).listen(0, "127.0.0.1");
  mcpUrl = `http://127.0.0.1:${await listen(appServer)}/mcp`;
});

afterAll(async () => {
  for (const s of [appServer, backendServer]) {
    await new Promise<void>((resolve) => s.close(() => resolve()));
  }
});

beforeEach(() => {
  seen = [];
});

/** One recall from an MCP client named `name`, over a session it initialized. */
async function recallAs(name: string): Promise<IncomingHttpHeaders> {
  const cfg = { backendUrl, requestTimeoutMs: 2000 } as Config;
  const server = buildServer(new BrainBackend(cfg, "brain_k", { space: "notes" }), {
    readsLocalEnvironment: true,
  });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const client = new Client({ name, version: "1.0.0" });
  await client.connect(clientTransport);
  // The header is on the request whatever the tool makes of the reply.
  await client.callTool({ name: "recall", arguments: { query: "q" } });
  await client.close();
  expect(seen).toHaveLength(1);
  return seen[0] as IncomingHttpHeaders;
}

describe("x-brain-client", () => {
  it.each([
    ["claude-code", "claude-code"],
    ["claude-ai", "claude-desktop"],
    ["cursor-vscode", "cursor"],
    ["codex-mcp-client", "codex"],
    ["Windsurf", "windsurf"],
    ["Visual Studio Code", "vscode"],
  ])("names a session initialized by %s as host app %s", async (name, token) => {
    const headers = await recallAs(name);
    expect(headers["x-brain-client"]).toBe(`brain-mcp/${VERSION} ${token}`);
  });

  it("names no host app for an unknown client, and never forwards its name", async () => {
    const headers = await recallAs("Jane's private agent");
    expect(headers["x-brain-client"]).toBe(`brain-mcp/${VERSION}`);
  });

  it("names no host app over stateless HTTP, where a tool call never saw initialize", async () => {
    const client = new Client({ name: "claude-code", version: "1.0.0" });
    const transport = new StreamableHTTPClientTransport(new URL(mcpUrl), {
      requestInit: {
        headers: { authorization: "Bearer brain_k", "x-brain-space": "notes" },
      },
    });
    await client.connect(transport);
    await client.callTool({ name: "recall", arguments: { query: "q" } });
    await client.close();
    expect(seen.map((h) => h["x-brain-client"])).toEqual([`brain-mcp/${VERSION}`]);
  });

  it("is short printable ASCII for every host app", () => {
    for (const name of [
      "claude-code",
      "claude-desktop",
      "cursor",
      "codex",
      "windsurf",
      "vscode",
    ]) {
      const value = brainClientHeader(name);
      expect(value.length).toBeLessThanOrEqual(64);
      expect(value).toMatch(/^[!-~](?:[ -~]*[!-~])?$/);
    }
    expect(hostApp(undefined)).toBeUndefined();
    expect(hostApp("")).toBeUndefined();
  });
});
