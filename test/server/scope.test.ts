/**
 * The space and subject a caller addresses.
 *
 * Over HTTP the MCP client names them with `X-Brain-Space` and
 * `X-Brain-Subject`, and every backend call carries both. A create tool's own
 * subject argument replaces the caller's subject for that one call.
 * `create_statement` refuses a claim without 1-8 distinct memory ids as
 * evidence before anything is sent.
 */

import { type IncomingHttpHeaders, type Server, createServer } from "node:http";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { BrainBackend, type RequestScope } from "../../src/backend/index.js";
import type { Config } from "../../src/config/index.js";
import { buildApp } from "../../src/index.js";
import { buildServer } from "../../src/server/index.js";
import { edgeResponse } from "../backend/edge-bodies.js";

interface Seen {
  url: string;
  headers: IncomingHttpHeaders;
  body: Record<string, unknown>;
}

let seen: Seen[] = [];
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
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      seen.push({
        url: req.url ?? "",
        headers: req.headers,
        body: raw === "" ? {} : (JSON.parse(raw) as Record<string, unknown>),
      });
      res.setHeader("content-type", "application/json");
      const path = new URL(req.url ?? "/", "http://localhost").pathname;
      res.end(
        JSON.stringify(edgeResponse(req.method ?? "GET", path) ?? { memory_id: "42" }),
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

async function overHttp(
  headers: Record<string, string>,
  calls: Array<[string, Record<string, unknown>]>,
): Promise<void> {
  const client = new Client({ name: "scope-e2e", version: "0" });
  const transport = new StreamableHTTPClientTransport(new URL(mcpUrl), {
    requestInit: { headers: { authorization: "Bearer brain_k", ...headers } },
  });
  await client.connect(transport);
  for (const [name, args] of calls) {
    const res = await client.callTool({ name, arguments: args });
    expect(res.isError, name).toBeFalsy();
  }
  await client.close();
}

async function inMemory(scope: RequestScope): Promise<Client> {
  const cfg = { backendUrl, requestTimeoutMs: 2000 } as Config;
  const server = buildServer(new BrainBackend(cfg, "brain_k", scope), {
    readsLocalEnvironment: false,
  });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const client = new Client({ name: "scope", version: "0" });
  await client.connect(clientTransport);
  return client;
}

const STATEMENT = {
  kind: "fact",
  subject: "11111111-1111-1111-1111-111111111111",
  predicate: "acme:prefers",
  object: { kind: "value", value: { type: "text", value: "dark roast" } },
  evidence: ["42"],
};

const RELATION = {
  relation_type: "acme:works_at",
  from_entity: "11111111-1111-1111-1111-111111111111",
  to_entity: "22222222-2222-2222-2222-222222222222",
  evidence: ["42"],
};

describe("HTTP mode forwards the caller's space and subject", () => {
  it("sends X-Brain-Space and X-Brain-Subject on every backend call", async () => {
    await overHttp({ "x-brain-space": "arc-labs-ai", "x-brain-subject": "niraj" }, [
      ["recall", { query: "anything" }],
      ["remember", { content: "Priya owns billing" }],
      ["list_memories", {}],
      ["create_entity", { entity_type_id: 1, canonical_name: "Priya" }],
    ]);
    // `remember` recalls its own content first, to find a near duplicate.
    expect(seen.map((r) => r.url)).toEqual([
      "/v1/recall",
      "/v1/recall",
      "/v1/memories",
      "/v1/memories",
      "/v1/entities",
    ]);
    for (const r of seen) {
      expect(r.headers["x-brain-space"], r.url).toBe("arc-labs-ai");
      expect(r.headers["x-brain-subject"], r.url).toBe("niraj");
    }
  });

  it("sends neither header when the caller names neither", async () => {
    await overHttp({}, [["recall", { query: "anything" }]]);
    expect(seen).toHaveLength(1);
    for (const r of seen) {
      expect(r.headers["x-brain-space"]).toBeUndefined();
      expect(r.headers["x-brain-subject"]).toBeUndefined();
    }
  });

  it("refuses remember without a subject before reading or replacing memories", async () => {
    const client = await inMemory({});
    try {
      const result = await client.callTool({
        name: "remember",
        arguments: { content: "x", replaces: ["42"] },
      });
      expect(result.isError).toBe(true);
      expect(JSON.stringify(result.content)).toContain("remember requires a subject");
      expect(seen).toEqual([]);
    } finally {
      await client.close();
    }
  });

  it("never sends X-Brain-Agent", async () => {
    await overHttp({ "x-brain-space": "s", "x-brain-agent": "claude-code" }, [
      ["recall", { query: "anything" }],
    ]);
    expect(seen[0]?.headers["x-brain-agent"]).toBeUndefined();
  });

  it("lets a tool's subject argument replace the forwarded subject for one call", async () => {
    await overHttp({ "x-brain-subject": "niraj" }, [
      ["remember", { content: "x", subject: "alice" }],
      ["remember", { content: "y" }],
    ]);
    // Each write follows its near-duplicate recall, which reads as the connection.
    expect(seen.map((r) => r.headers["x-brain-subject"])).toEqual([
      "niraj",
      "alice",
      "niraj",
      "niraj",
    ]);
  });
});

describe("create tools take the end user a write is filed under", () => {
  it("sends each create tool's own subject as X-Brain-Subject", async () => {
    const client = await inMemory({ space: "proj", subject: "niraj" });
    for (const [name, args] of [
      ["create_entity", { entity_type_id: 1, canonical_name: "Priya", subject: "alice" }],
      ["create_statement", { ...STATEMENT, end_user_subject: "alice" }],
      ["create_relation", { ...RELATION, subject: "alice" }],
    ] as const) {
      const res = await client.callTool({ name, arguments: args });
      expect(res.isError, name).toBeFalsy();
    }
    await client.close();
    expect(seen.map((r) => r.url)).toEqual([
      "/v1/entities",
      "/v1/statements",
      "/v1/relations",
    ]);
    for (const r of seen) {
      expect(r.headers["x-brain-subject"], r.url).toBe("alice");
      expect(r.headers["x-brain-space"], r.url).toBe("proj");
    }
    // The end user travels only as the header; the claim's own `subject` is
    // the entity id it is about.
    expect(seen[0]?.body).not.toHaveProperty("subject");
    expect(seen[1]?.body.subject).toBe(STATEMENT.subject);
    expect(seen[1]?.body).not.toHaveProperty("end_user_subject");
    expect(seen[2]?.body).not.toHaveProperty("subject");
  });

  it("falls back to the connection's subject when a create tool names none", async () => {
    const client = await inMemory({ subject: "niraj" });
    await client.callTool({
      name: "create_entity",
      arguments: { entity_type_id: 1, canonical_name: "Priya" },
    });
    await client.callTool({ name: "create_statement", arguments: STATEMENT });
    await client.callTool({ name: "create_relation", arguments: RELATION });
    await client.close();
    expect(seen.map((r) => r.headers["x-brain-subject"])).toEqual([
      "niraj",
      "niraj",
      "niraj",
    ]);
  });

  it("refuses a subject over 256 bytes before sending anything", async () => {
    const client = await inMemory({});
    const res = await client.callTool({
      name: "create_relation",
      arguments: { ...RELATION, subject: "é".repeat(129) },
    });
    await client.close();
    expect(res.isError).toBe(true);
    expect(seen).toEqual([]);
  });
});

describe("create_statement evidence is validated in the schema", () => {
  for (const [label, evidence] of [
    ["missing", undefined],
    ["empty", []],
    ["more than eight", ["1", "2", "3", "4", "5", "6", "7", "8", "9"]],
    ["repeated", ["42", "42"]],
    ["not a memory id", ["11111111-1111-1111-1111-111111111111"]],
  ] as const) {
    it(`refuses evidence that is ${label}, sending nothing`, async () => {
      const client = await inMemory({});
      const res = await client.callTool({
        name: "create_statement",
        arguments: { ...STATEMENT, evidence },
      });
      await client.close();
      expect(res.isError).toBe(true);
      expect(seen).toEqual([]);
    });
  }

  it("accepts 1-8 distinct memory ids and sends them", async () => {
    const client = await inMemory({});
    const evidence = ["1", "2", "3", "4", "5", "6", "7", "8"];
    const res = await client.callTool({
      name: "create_statement",
      arguments: { ...STATEMENT, evidence },
    });
    await client.close();
    expect(res.isError).toBeFalsy();
    expect(seen[0]?.body.evidence).toEqual(evidence);
  });
});
