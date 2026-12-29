/**
 * The unfiltered cursor lists — sessions, spaces, entity types, extractors.
 *
 * Each tool reads exactly one page: `limit` and `cursor` go to the edge as
 * query parameters, and the page comes back to the agent as `{data, meta}`
 * with `meta.next_cursor` intact, so the agent decides whether to read on.
 * Arguments the edge would refuse are refused before any request leaves.
 */

import { type Server, createServer } from "node:http";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BrainBackend } from "../../src/backend/index.js";
import type { Config } from "../../src/config/index.js";
import { buildServer } from "../../src/server/index.js";
import { NEXT_CURSOR, edgeResponse } from "../backend/edge-bodies.js";

const seen: string[] = [];
let server: Server;
let baseUrl: string;

beforeAll(async () => {
  server = createServer((req, res) => {
    seen.push(req.url ?? "");
    res.setHeader("content-type", "application/json");
    const path = new URL(req.url ?? "/", "http://localhost").pathname;
    res.end(JSON.stringify(edgeResponse(req.method ?? "GET", path) ?? {}));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  if (addr === null || typeof addr === "string") throw new Error("no port");
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

async function connectedClient(): Promise<Client> {
  const cfg = { backendUrl: baseUrl, requestTimeoutMs: 5000 } as Config;
  const mcp = buildServer(new BrainBackend(cfg, "brain_test_key"), {
    readsLocalEnvironment: true,
  });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await mcp.connect(serverTransport);
  const client = new Client({ name: "test", version: "0" });
  await client.connect(clientTransport);
  return client;
}

function text(result: Awaited<ReturnType<Client["callTool"]>>): string {
  const [content] = result.content as Array<{ type: string; text: string }>;
  return content?.text ?? "";
}

const LISTS = [
  {
    tool: "list_sessions",
    path: "/v1/sessions",
    row: { session_id: 3, title: null, memory_count: 2 },
    meta: { space_id: "01a26943-6082-7f03-a038-8c6799bae39b", next_cursor: NEXT_CURSOR },
  },
  {
    tool: "list_spaces",
    path: "/v1/spaces",
    row: { space_id: "01a26943-6082-7f03-a038-8c6799bae39b", session_count: 1 },
    meta: { next_cursor: NEXT_CURSOR, cross_shard_complete: true },
  },
  {
    tool: "list_entity_types",
    path: "/v1/entity-types",
    row: { entity_type_id: 4, type_qname: "acme:Person" },
    meta: { next_cursor: NEXT_CURSOR },
  },
  {
    tool: "list_extractors",
    path: "/v1/extractors",
    row: { extractor_id: 4, name: "people", kind: "llm" },
    meta: { next_cursor: NEXT_CURSOR },
  },
] as const;

describe("cursor list tools", () => {
  it.each(LISTS)(
    "$tool sends limit and cursor and returns meta.next_cursor",
    async (list) => {
      const client = await connectedClient();
      try {
        seen.length = 0;
        const result = await client.callTool({
          name: list.tool,
          arguments: { limit: 2, cursor: "0a" },
        });
        expect(result.isError, text(result)).toBeFalsy();
        expect(seen).toHaveLength(1);
        const url = new URL(seen[0] ?? "", baseUrl);
        expect(url.pathname).toBe(list.path);
        expect(url.searchParams.get("limit")).toBe("2");
        expect(url.searchParams.get("cursor")).toBe("0a");

        const page = JSON.parse(text(result)) as {
          data: Array<Record<string, unknown>>;
          meta: Record<string, unknown>;
        };
        expect(page.data).toHaveLength(1);
        expect(page.data[0]).toMatchObject(list.row);
        expect(page.meta).toEqual(list.meta);
        expect(page).not.toHaveProperty("total");
        expect(page).not.toHaveProperty("items");
      } finally {
        await client.close();
      }
    },
  );

  it.each(LISTS)(
    "$tool with no arguments sends neither limit nor cursor",
    async (list) => {
      const client = await connectedClient();
      try {
        seen.length = 0;
        const result = await client.callTool({ name: list.tool, arguments: {} });
        expect(result.isError, text(result)).toBeFalsy();
        const url = new URL(seen[0] ?? "", baseUrl);
        expect(url.pathname).toBe(list.path);
        expect(url.search).toBe("");
      } finally {
        await client.close();
      }
    },
  );

  it.each(
    LISTS.flatMap((list) => [
      { tool: list.tool, args: { limit: 0 }, why: "limit 0" },
      { tool: list.tool, args: { limit: 201 }, why: "limit above 200" },
      { tool: list.tool, args: { cursor: "0A" }, why: "uppercase cursor" },
      { tool: list.tool, args: { cursor: "zz" }, why: "non-hex cursor" },
      { tool: list.tool, args: { cursor: "" }, why: "empty cursor" },
    ]),
  )("$tool refuses $why before sending anything", async ({ tool, args }) => {
    const client = await connectedClient();
    try {
      seen.length = 0;
      const result = await client.callTool({ name: tool, arguments: args });
      expect(result.isError).toBe(true);
      expect(seen).toEqual([]);
    } finally {
      await client.close();
    }
  });

  it("list_spaces sends ids comma-joined with limit and cursor", async () => {
    const client = await connectedClient();
    try {
      seen.length = 0;
      const ids = ["01a26943-6082-7f03-a038-8c6799bae39b", "notes"];
      const result = await client.callTool({
        name: "list_spaces",
        arguments: { ids, limit: 2, cursor: "0a" },
      });
      expect(result.isError, text(result)).toBeFalsy();
      expect(seen).toHaveLength(1);
      const url = new URL(seen[0] ?? "", baseUrl);
      expect(url.pathname).toBe("/v1/spaces");
      expect(url.searchParams.get("ids")).toBe(ids.join(","));
      expect(url.searchParams.get("limit")).toBe("2");
      expect(url.searchParams.get("cursor")).toBe("0a");
    } finally {
      await client.close();
    }
  });

  it.each([
    { args: { ids: [] }, why: "no ids" },
    { args: { ids: Array.from({ length: 201 }, (_, i) => `s${i}`) }, why: "201 ids" },
    { args: { ids: ["a", "a"] }, why: "a repeated id" },
    { args: { ids: ["a", " "] }, why: "a blank id" },
    { args: { ids: ["a,b"] }, why: "an id holding a comma" },
  ])("list_spaces refuses $why before sending anything", async ({ args }) => {
    const client = await connectedClient();
    try {
      seen.length = 0;
      const result = await client.callTool({ name: "list_spaces", arguments: args });
      expect(result.isError).toBe(true);
      expect(seen).toEqual([]);
    } finally {
      await client.close();
    }
  });

  it("list_spaces accepts 200 ids", async () => {
    const client = await connectedClient();
    try {
      seen.length = 0;
      const ids = Array.from({ length: 200 }, (_, i) => `s${i}`);
      const result = await client.callTool({ name: "list_spaces", arguments: { ids } });
      expect(result.isError, text(result)).toBeFalsy();
      expect(new URL(seen[0] ?? "", baseUrl).searchParams.get("ids")).toBe(ids.join(","));
    } finally {
      await client.close();
    }
  });
});
