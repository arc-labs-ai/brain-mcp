/**
 * What every agent session pays for: the listing on every turn, and the body
 * of every read.
 *
 * The listing is served lean and within a byte budget; reads return the brief
 * form unless `detail: "full"` asks for the backend's body; and `remember`
 * points at a stored near duplicate instead of writing another.
 */

import { type Server, createServer } from "node:http";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { BrainBackend } from "../../src/backend/index.js";
import type { Config, LogLevel } from "../../src/config/index.js";
import { buildServer } from "../../src/server/index.js";
import { CallLog } from "../../src/server/log.js";

interface Seen {
  method: string;
  url: string;
  body: Record<string, unknown> | undefined;
}

const seen: Seen[] = [];
/** The similarity the fake recall reports for its one hit. */
let topScore = 0.5;
/** When set, the fake recall returns these hits, in this order, instead. */
let hits: Array<{ id: string; similarity: number }> | undefined;
/** When set, the fake gateway refuses every call for rate with this `Retry-After`. */
let limitedFor: number | undefined;
/** When true, the fake gateway refuses every forget as not found. */
let forgetFails = false;
/** Lines the per-call log wrote. */
const logged: string[] = [];
let server: Server;
let baseUrl: string;

/** A receipt as brain-edge attaches it to every answer. */
const RECEIPT = {
  op: "recall",
  server_request_id: "5eed000100030000000000000000002a",
  replayed: false,
  stages_us: { embed: 220, retrieve: 637 },
  total_us: 1328,
  outcome: { kind: "ok" },
};

/** A hit as the gateway sends it: the content plus scoring and log internals. */
function gatewayHit(score: number, id = "316912650057928233952118636544") {
  return {
    memory_id: id,
    text: "The daily standup moved to 9:30.",
    similarity_score: score,
    fused_score: 0.047630902,
    rerank_score: null,
    confidence: score,
    salience: 0.49999535,
    kind: 0,
    created_at_unix_nanos: 1797062406000000000,
    space_id: "3841e011-7d05-5800-91fa-36ba136c1db6",
    session_id: 0,
    last_accessed_at_unix_nanos: 1797062406000000000,
    edges: null,
    contributing_retrievers: [0, 1],
    salience_initial: 0.5,
    access_count: 0,
    lsn: 125,
    flags: 1,
    consolidated_at_unix_nanos: null,
    occurred_at_unix_nanos: null,
    edges_out_count: 0,
    edges_in_count: 0,
  };
}

function reply(method: string, url: string): unknown {
  if (url.startsWith("/v1/recall")) {
    return {
      shape: "passages",
      evidence_complete: true,
      memories: hits?.map((h) => gatewayHit(h.similarity, h.id)) ?? [
        gatewayHit(topScore),
      ],
      shape_disposition: 0,
      claims: [],
      claims_next_cursor: [],
      is_final: true,
      cumulative_count: 1,
      receipt: RECEIPT,
    };
  }
  if (url.startsWith("/v1/statements")) {
    return {
      statements: [
        {
          statement_id: "01a26944-af31-7891-b6f4-c7130ff406ca",
          kind: "fact",
          subject: "00000004-0000-0000-0c15-000000010000",
          predicate: "acme:owns",
          object: { kind: "value", value: { type: "text", value: "billing" } },
          confidence: 0.6,
          state: "current",
          event_at_unix_nanos: 0,
          valid_from_unix_nanos: 0,
          valid_to_unix_nanos: 0,
          tombstoned: false,
          version: 1,
          chain_root: "01a26944-af31-7891-b6f4-c7130ff406ca",
          extractor_id: 4,
          extracted_at_unix_nanos: 1797062438000000000,
          schema_version: 1,
          tombstoned_at_unix_nanos: 0,
          tombstone_reason: 0,
        },
      ],
      count: 1,
      next_cursor: "c-2",
      receipt: RECEIPT,
    };
  }
  if (method === "POST" && url === "/v1/memories") {
    return { memory_id: "77", was_deduplicated: false, salience: 0.5, receipt: RECEIPT };
  }
  return { memory_id: "41", tombstoned: true, receipt: RECEIPT };
}

beforeAll(async () => {
  server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString();
      const method = req.method ?? "";
      const url = req.url ?? "";
      seen.push({ method, url, body: raw ? JSON.parse(raw) : undefined });
      if (forgetFails && method === "DELETE") {
        res.statusCode = 404;
        res.setHeader("content-type", "application/problem+json");
        res.end(
          JSON.stringify({
            type: "about:blank",
            title: "Not Found",
            status: 404,
            code: "memory.not_found",
            detail: "memory not found",
          }),
        );
        return;
      }
      if (limitedFor !== undefined) {
        res.statusCode = 429;
        res.setHeader("content-type", "application/problem+json");
        res.setHeader("retry-after", String(limitedFor));
        res.end(
          JSON.stringify({
            type: "about:blank",
            title: "Too Many Requests",
            status: 429,
            code: "rate_limited",
            detail: "rate limit exceeded",
          }),
        );
        return;
      }
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify(reply(method, url)));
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
  topScore = 0.5;
  hits = undefined;
  forgetFails = false;
  limitedFor = undefined;
  logged.length = 0;
});

async function connected(
  readsLocalEnvironment = false,
  logLevel: LogLevel = "debug",
): Promise<Client> {
  const cfg = { backendUrl: baseUrl, requestTimeoutMs: 5000 } as Config;
  const mcp = buildServer(new BrainBackend(cfg, "brain_test_key"), {
    readsLocalEnvironment,
    callLog: new CallLog(logLevel, (line) => logged.push(line)),
  });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await mcp.connect(serverTransport);
  const client = new Client({ name: "test", version: "0" });
  await client.connect(clientTransport);
  return client;
}

async function call(name: string, args: Record<string, unknown>) {
  const client = await connected();
  const result = await client.callTool({ name, arguments: args });
  await client.close();
  const text = (result.content as Array<{ text: string }>)[0]?.text ?? "";
  return {
    isError: result.isError === true,
    text,
    json: result.isError ? undefined : JSON.parse(text),
  };
}

describe("the tools/list listing", () => {
  it("carries no schema URI, safe-integer bounds, non-empty bounds or execution field", async () => {
    const client = await connected(true);
    const { tools } = await client.listTools();
    await client.close();
    const text = JSON.stringify(tools);
    expect(text).not.toContain("$schema");
    expect(text).not.toContain(String(Number.MAX_SAFE_INTEGER));
    expect(text).not.toContain('"minLength":1');
    expect(text).not.toContain('"execution"');
    for (const tool of tools) {
      expect(tool.annotations?.readOnlyHint, tool.name).toBeTypeOf("boolean");
    }
  });

  it("stays inside its byte budget over HTTP", async () => {
    const client = await connected(false);
    const { tools } = await client.listTools();
    await client.close();
    // 81 KB before the listing was cut; every byte is paid on every turn.
    expect(Buffer.byteLength(JSON.stringify({ tools }))).toBeLessThan(40_000);
  });

  it("still validates a bound the listing no longer shows", async () => {
    const result = await call("recall", { query: "" });
    expect(result.isError).toBe(true);
    expect(seen).toEqual([]);
  });
});

describe("read results are brief by default", () => {
  it("recall returns id, text, when and similarity per memory, and no receipt", async () => {
    const { json, text } = await call("recall", { query: "when is the standup" });
    expect(json).toEqual({
      memories: [
        {
          memory_id: "316912650057928233952118636544",
          text: "The daily standup moved to 9:30.",
          at: "2026-12-12T08:00:06Z",
          similarity: 0.5,
        },
      ],
    });
    expect(text).not.toContain("\n");
  });

  it('recall with detail: "full" returns the backend body unchanged', async () => {
    const { json } = await call("recall", { query: "q", detail: "full" });
    expect(json.receipt).toEqual({ ...RECEIPT, provider_usage: [] });
    expect(json.memories[0].lsn).toBe(125);
  });

  it("list_statements drops extractor bookkeeping and unset instants", async () => {
    const { json } = await call("list_statements", {});
    expect(json).toEqual({
      statements: [
        {
          statement_id: "01a26944-af31-7891-b6f4-c7130ff406ca",
          kind: "fact",
          subject: "00000004-0000-0000-0c15-000000010000",
          predicate: "acme:owns",
          object: { kind: "value", value: { type: "text", value: "billing" } },
          confidence: 0.6,
        },
      ],
      next_cursor: "c-2",
    });
  });

  it("write results leave the receipt out", async () => {
    const { json } = await call("forget", { memory_id: "41" });
    expect(json).toEqual({ memory_id: "41", tombstoned: true });
  });
});

describe("remember and near duplicates", () => {
  it("stores nothing and names the existing memory when one already says it", async () => {
    topScore = 0.95;
    const { json } = await call("remember", { content: "Standup moved to 9:30." });
    expect(json.stored).toBe(false);
    expect(json.existing.memory_id).toBe("316912650057928233952118636544");
    expect(seen.map((s) => `${s.method} ${s.url}`)).toEqual(["POST /v1/recall"]);
    expect(seen[0]?.body).toEqual({ query: "Standup moved to 9:30.", max_results: 3 });
  });

  it("finds a near duplicate that Brain ranked below a less similar hit", async () => {
    hits = [
      { id: "50", similarity: 0.7 },
      { id: "51", similarity: 0.93 },
    ];
    const { json } = await call("remember", { content: "Standup moved to 9:30." });
    expect(json.stored).toBe(false);
    expect(json.existing.memory_id).toBe("51");
  });

  it("stores when the closest memory is only related", async () => {
    topScore = 0.85;
    const { json } = await call("remember", { content: "Standup moved to 10:00." });
    expect(json).toEqual({ memory_id: "77" });
    expect(seen.map((s) => `${s.method} ${s.url}`)).toEqual([
      "POST /v1/recall",
      "POST /v1/memories",
    ]);
  });

  it("stores without checking when forced", async () => {
    topScore = 0.99;
    const { json } = await call("remember", { content: "x", force: true });
    expect(json).toEqual({ memory_id: "77" });
    expect(seen.map((s) => s.url)).toEqual(["/v1/memories"]);
  });

  it("replaces: stores the correction, then forgets the memory it corrects", async () => {
    hits = [
      { id: "41", similarity: 0.99 },
      { id: "52", similarity: 0.6 },
    ];
    const { json } = await call("remember", {
      content: "Standup is 10:00.",
      replaces: "41",
    });
    expect(json).toEqual({ memory_id: "77", replaced: "41" });
    expect(seen.map((s) => `${s.method} ${s.url}`)).toEqual([
      "POST /v1/recall",
      "POST /v1/memories",
      "DELETE /v1/memories",
    ]);
    expect(seen[2]?.body).toEqual({ memory_id: "41", hard: false });
  });

  it("replaces: forgets the wrong memory and writes nothing when a correct one exists", async () => {
    hits = [
      { id: "41", similarity: 0.97 },
      { id: "316912650057928233952118636544", similarity: 0.95 },
    ];
    const { json } = await call("remember", {
      content: "Standup is 10:00.",
      replaces: "41",
    });
    expect(json.stored).toBe(false);
    expect(json.existing.memory_id).toBe("316912650057928233952118636544");
    expect(json.replaced).toBe("41");
    expect(json.note).toMatch(/nothing was stored; the replaced memory was forgotten/);
    expect(seen.map((s) => `${s.method} ${s.url}`)).toEqual([
      "POST /v1/recall",
      "DELETE /v1/memories",
    ]);
    expect(seen[1]?.body).toEqual({ memory_id: "41", hard: false });
  });

  it("replaces: says so when the wrong memory could not be forgotten", async () => {
    hits = [{ id: "316912650057928233952118636544", similarity: 0.95 }];
    forgetFails = true;
    const { json } = await call("remember", {
      content: "Standup is 10:00.",
      replaces: "41",
    });
    expect(json.stored).toBe(false);
    expect(json.replaced).toBeUndefined();
    expect(json.replace_failed).toMatch(/^41 was not forgotten/);
    expect(json.note).toMatch(/could not be forgotten/);
  });

  it("replaces with force: stores without checking, then forgets", async () => {
    hits = [{ id: "316912650057928233952118636544", similarity: 0.99 }];
    const { json } = await call("remember", {
      content: "Standup is 10:00.",
      replaces: "41",
      force: true,
    });
    expect(json).toEqual({ memory_id: "77", replaced: "41" });
    expect(seen.map((s) => s.url)).toEqual(["/v1/memories", "/v1/memories"]);
  });
});

describe("a statement's object", () => {
  it("converts an ISO instant value to unix nanoseconds on the wire", async () => {
    await call("create_statement", {
      kind: "event",
      subject: "e-1",
      predicate: "acme:happened",
      object: {
        kind: "value",
        value: { type: "unix_nanos", value: "2026-03-01T00:00:00Z" },
      },
      evidence: ["42"],
    });
    expect(seen[0]?.body?.object).toEqual({
      kind: "value",
      value: {
        type: "unix_nanos",
        value: Date.parse("2026-03-01T00:00:00Z") * 1_000_000,
      },
    });
  });

  it("refuses an id-kind object without an id, before any request", async () => {
    const result = await call("create_statement", {
      kind: "fact",
      subject: "e-1",
      predicate: "acme:owns",
      object: { kind: "entity" },
      evidence: ["42"],
    });
    expect(result.isError).toBe(true);
    expect(seen).toEqual([]);
  });

  it("refuses a value whose type does not match", async () => {
    const result = await call("create_statement", {
      kind: "fact",
      subject: "e-1",
      predicate: "acme:count",
      object: { kind: "value", value: { type: "integer", value: "three" } },
      evidence: ["42"],
    });
    expect(result.isError).toBe(true);
    expect(seen).toEqual([]);
  });
});

describe("a call refused for request rate", () => {
  it("tells the agent memory was unavailable and how long to wait", async () => {
    limitedFor = 17;
    const result = await call("recall", { query: "when is the standup" });
    expect(result.isError).toBe(true);
    expect(result.text).toContain("code: rate_limited http 429");
    expect(result.text).toMatch(/^retry: yes — wait 17s/m);
    expect(result.text).toMatch(/^memory: UNAVAILABLE/m);
    expect(result.text).toMatch(/^fix: tell the user that memory was unavailable/m);
  });
});

describe("the per-call log", () => {
  it("records a success at debug with tool, status, ms and result bytes, and no arguments", async () => {
    const { text } = await call("recall", { query: "secret standup words" });
    expect(logged).toHaveLength(1);
    const line = JSON.parse(logged[0] ?? "");
    expect(line).toMatchObject({
      level: "debug",
      event: "tool_call",
      tool: "recall",
      status: "ok",
      result_bytes: Buffer.byteLength(text),
    });
    expect(line.ms).toBeTypeOf("number");
    expect(logged[0]).not.toContain("secret standup");
    expect(logged[0]).not.toContain("brain_test_key");
  });

  it("records a 429 at warn with its code and status", async () => {
    limitedFor = 3;
    await call("recall", { query: "q" });
    expect(JSON.parse(logged[0] ?? "")).toMatchObject({
      level: "warn",
      tool: "recall",
      status: "rate_limited",
      http: 429,
    });
  });

  it("leaves successes out above debug", async () => {
    const client = await connected(false, "info");
    await client.callTool({ name: "recall", arguments: { query: "q" } });
    await client.close();
    expect(logged).toEqual([]);
  });
});
