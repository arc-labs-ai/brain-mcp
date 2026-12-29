/**
 * `list_speakers` and `memory_feedback`: each sends exactly its one edge
 * route, returns the edge's answer under its wire names, and refuses an
 * argument the edge would refuse before any request leaves.
 */

import { type Server, createServer } from "node:http";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { BrainBackend } from "../../src/backend/index.js";
import type { Config } from "../../src/config/index.js";
import { buildServer } from "../../src/server/index.js";
import { FEEDBACK, NEXT_CURSOR, edgeResponse } from "../backend/edge-bodies.js";

interface Seen {
  method: string;
  url: string;
  body: string;
}

const seen: Seen[] = [];
let server: Server;
let baseUrl: string;

beforeAll(async () => {
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
    });
    req.on("end", () => {
      seen.push({ method: req.method ?? "", url: req.url ?? "", body });
      res.setHeader("content-type", "application/json");
      const path = new URL(req.url ?? "/", "http://localhost").pathname;
      res.end(JSON.stringify(edgeResponse(req.method ?? "GET", path) ?? {}));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  if (addr === null || typeof addr === "string") throw new Error("no port");
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  seen.length = 0;
});

async function call(name: string, args: Record<string, unknown>) {
  const cfg = { backendUrl: baseUrl, requestTimeoutMs: 5000 } as Config;
  const mcp = buildServer(new BrainBackend(cfg, "brain_test_key"), {
    readsLocalEnvironment: true,
  });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await mcp.connect(serverTransport);
  const client = new Client({ name: "test", version: "0" });
  await client.connect(clientTransport);
  try {
    const result = await client.callTool({ name, arguments: args });
    const [content] = result.content as Array<{ text: string }>;
    return { isError: result.isError === true, text: content?.text ?? "" };
  } finally {
    await client.close();
  }
}

describe("list_speakers", () => {
  it("sends limit and cursor and returns the page with meta.next_cursor", async () => {
    const result = await call("list_speakers", { limit: 100, cursor: "0a" });
    expect(result.isError, result.text).toBe(false);
    expect(seen).toHaveLength(1);
    const url = new URL(seen[0]?.url ?? "", baseUrl);
    expect(seen[0]?.method).toBe("GET");
    expect(url.pathname).toBe("/v1/memories/speakers");
    expect(url.searchParams.get("limit")).toBe("100");
    expect(url.searchParams.get("cursor")).toBe("0a");
    expect(JSON.parse(result.text)).toEqual({
      data: [{ name: "Priya Nair" }],
      meta: { next_cursor: NEXT_CURSOR },
    });
  });

  it("sends neither limit nor cursor when given none", async () => {
    const result = await call("list_speakers", {});
    expect(result.isError, result.text).toBe(false);
    expect(new URL(seen[0]?.url ?? "", baseUrl).search).toBe("");
  });

  it.each([
    { args: { limit: 0 }, why: "limit 0" },
    { args: { limit: 101 }, why: "limit above 100" },
    { args: { limit: 2.5 }, why: "a fractional limit" },
    { args: { cursor: "0A" }, why: "an uppercase cursor" },
    { args: { cursor: "zz" }, why: "a non-hex cursor" },
    { args: { cursor: "" }, why: "an empty cursor" },
  ])("refuses $why before sending anything", async ({ args }) => {
    const result = await call("list_speakers", args);
    expect(result.isError).toBe(true);
    expect(seen).toEqual([]);
  });
});

describe("memory_feedback", () => {
  it("posts every verdict under its wire names and returns what was recorded", async () => {
    const items = [
      { memory_id: "65536", verdict: "used" },
      { memory_id: "131072", verdict: "not_used" },
      { memory_id: "340282366920938463463374607431768211455", verdict: "wrong" },
    ];
    const result = await call("memory_feedback", { items });
    expect(result.isError, result.text).toBe(false);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.method).toBe("POST");
    expect(new URL(seen[0]?.url ?? "", baseUrl).pathname).toBe("/v1/memories/feedback");
    expect(JSON.parse(seen[0]?.body ?? "")).toEqual({ items });
    expect(JSON.parse(result.text)).toMatchObject(FEEDBACK);
  });

  it("accepts 64 verdicts", async () => {
    const items = Array.from({ length: 64 }, (_, i) => ({
      memory_id: String(i + 1),
      verdict: "used",
    }));
    const result = await call("memory_feedback", { items });
    expect(result.isError, result.text).toBe(false);
    expect(JSON.parse(seen[0]?.body ?? "").items).toHaveLength(64);
  });

  it.each([
    { items: [], why: "no verdicts" },
    {
      items: Array.from({ length: 65 }, (_, i) => ({
        memory_id: String(i + 1),
        verdict: "used",
      })),
      why: "65 verdicts",
    },
    { items: [{ memory_id: "7", verdict: "maybe" }], why: "an unknown verdict" },
    { items: [{ memory_id: "7", verdict: "Used" }], why: "a misspelt verdict" },
    { items: [{ memory_id: "7" }], why: "a missing verdict" },
    { items: [{ memory_id: "-1", verdict: "used" }], why: "a non-decimal memory id" },
    { items: [{ memory_id: "", verdict: "used" }], why: "an empty memory id" },
    {
      items: [
        { memory_id: "7", verdict: "used" },
        { memory_id: "7", verdict: "wrong" },
      ],
      why: "a memory named twice",
    },
  ])("refuses $why before sending anything", async ({ items }) => {
    const result = await call("memory_feedback", { items });
    expect(result.isError).toBe(true);
    expect(seen).toEqual([]);
  });
});
