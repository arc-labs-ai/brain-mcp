/**
 * End-to-end contract test: a real MCP client drives a representative set of
 * tools through the server, against a real (local) HTTP backend that records
 * every request.
 *
 * Each registered tool has a route-table row. Focused cases assert the
 * emitted requests and results against local HTTP fixtures.
 */

import { type IncomingMessage, type Server, createServer } from "node:http";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BrainBackend } from "../../src/backend/index.js";
import type { Config } from "../../src/config/index.js";
import { buildServer } from "../../src/server/index.js";
import { NEXT_CURSOR, edgeResponse } from "./edge-bodies.js";

interface Captured {
  method: string;
  url: string;
  headers: Record<string, string | string[] | undefined>;
  body: unknown;
}

const captured: Captured[] = [];
const resumeCursor = "resume+generation/initial=9007199254740993";
const lagCursor = "generation:9007199254740995";
const failureCursor = "generation:9007199254740997";
const finalCursor = "resume+generation/final=9007199254740999";
const terminalFailure = { state: "failed", stage: 3, cause: 2 };
let server: Server;
let baseUrl: string;

async function readBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const raw = Buffer.concat(chunks).toString("utf8");
  return raw ? JSON.parse(raw) : undefined;
}

beforeAll(async () => {
  server = createServer(async (req, res) => {
    const body = await readBody(req);
    captured.push({
      method: req.method ?? "",
      url: req.url ?? "",
      headers: req.headers,
      body,
    });
    res.setHeader("content-type", "application/json");
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const path = url.pathname;
    if (path === "/v1/subscribe") {
      res.setHeader("content-type", "text/event-stream");
      res.end(
        `${[
          `event: lagged\nid: ${lagCursor}\ndata: {"first_missed":"9007199254740994","last_missed":"9007199254740995"}`,
          `event: lifecycle\nid: ${failureCursor}\ndata: ${JSON.stringify({
            position: "9007199254740997",
            write_lsn: "9007199254740993",
            member: 2,
            attempt: "1",
            state: terminalFailure,
          })}`,
          `event: closed\ndata: ${JSON.stringify({ final_cursor: finalCursor, reason: "ended" })}`,
        ].join("\n\n")}\n\n`,
      );
      return;
    }
    if (path === "/v1/schema" && req.method !== "PUT") {
      const response = { namespace: "acme", schema_version: 1 };
      res.end(
        JSON.stringify(
          req.method === "POST"
            ? { ...response, validation_errors: [] }
            : {
                ...response,
                schema_document: "namespace acme",
                uploaded_at_unix_nanos: 1,
              },
        ),
      );
      return;
    }
    if (path === "/v1/schemas") {
      res.end(JSON.stringify({ namespace: "acme", items: [], total: 0 }));
      return;
    }
    if (path === "/v1/memories" && req.method === "POST") {
      res.end(
        JSON.stringify({
          memory_id: "42",
          was_deduplicated: false,
          salience: 0.5,
          kind: "episodic",
          ingested_at: "2",
          auto_edges_added: 0,
          lsn: "2",
          space_id: "s",
          session_id: "0",
          edges_out_count: 0,
          embedding_model_fp: "fp",
          pending_stages: [],
          has_active_schema: false,
          processing_lag: 0,
        }),
      );
    } else if (path === "/v1/recall") {
      res.end(
        JSON.stringify({
          shape: "passages",
          evidence_complete: true,
          relevance: "matched",
          memories: [
            {
              memory_id: "42",
              text: "Ada likes dark roast",
              creator: "Ada",
              similarity_score: 0.8,
              confidence: 0.8,
              salience_now: 0.5,
              kind: "episodic",
              score: 1,
              lifecycle: { state: "current" },
              pipeline: { state: "settled" },
              counts: { state: "unknown", reason: "unavailable" },
              session_ordinal: null,
              matched_question: null,
              space_id: "s",
              session_id: "0",
              ingested_at: "2",
              edges: null,
              contributing_retrievers: ["semantic"],
              fused_score: 0.5,
              claims: [],
              exchange: [
                {
                  memory_id: "41",
                  text: "Which coffee do you like?",
                  ingested_at: "1",
                  creator: null,
                  matched: false,
                },
                {
                  memory_id: "42",
                  text: "Ada likes dark roast",
                  ingested_at: "2",
                  creator: "Ada",
                  matched: true,
                },
              ],
              rerank_score: null,
              salience_initial: 0.5,
              lsn: "2",
              flags: 0,
              consolidated_at_unix_nanos: null,
              edges_out_count: 0,
              edges_in_count: 0,
            },
          ],
          sets: [],
          paths: [],
          shape_disposition: "not_declared",
          claims: [],
          checked_answer: null,
          is_final: true,
          cumulative_count: 1,
          estimated_remaining: 0,
          settled_through_lsn: "2",
          accepted_write_lsn: "2",
        }),
      );
    } else if (
      path === "/v1/memories/404/supersede" ||
      (path === "/v1/memories" &&
        req.method === "DELETE" &&
        (body as { memory_id?: string })?.memory_id === "404")
    ) {
      res.statusCode = 404;
      res.end(JSON.stringify({ code: "resource.not_found", detail: "Memory missing" }));
    } else if (path === "/v1/memories" && req.method === "DELETE") {
      res.end(JSON.stringify({ forgotten: true }));
    } else if (
      path === "/v1/memories/42/inspect" &&
      url.searchParams.get("include") === "vector"
    ) {
      res.end(
        JSON.stringify({ ...(edgeResponse("GET", path) as object), vector: [1, 0] }),
      );
    } else if (path === "/v1/whoami") {
      // `space_id` is part of the real DTO and `delete_space` confirms
      // against it, so the stand-in has to carry it.
      res.end(JSON.stringify({ namespace: "acme", space_id: "s", bound: true }));
    } else {
      const answer = edgeResponse(req.method ?? "", path);
      if (answer !== undefined) {
        res.end(JSON.stringify(answer));
        return;
      }
      // Route-only cases check the outbound request.
      res.end(
        JSON.stringify({
          memory_id: "42",
          entity_id: "e",
          statement_id: "st",
          relation_id: "r",
          session_id: "sess",
          namespace: "acme",
          space_id: "s",
          shape: "passages",
          evidence_complete: true,
          memories: [],
          items: [],
          entities: [],
          statements: [],
          relations: [],
          sessions: [],
          spaces: [],
          versions: [],
          extractors: [],
          directives: [],
          history: [],
          nodes: [],
          edges: [],
          steps: [],
          permissions: {},
          capabilities: {},
          schema: {},
          plan: {},
          trace: {},
          valid: true,
          present: false,
          forgotten: true,
        }),
      );
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  if (addr === null || typeof addr === "string") throw new Error("no port");
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

function makeConfig(): Config {
  return {
    backendUrl: baseUrl,
    port: 0,
    host: "127.0.0.1",
    requestTimeoutMs: 2000,
  };
}

async function client(credential = "brain_test_key"): Promise<Client> {
  const srv = buildServer(new BrainBackend(makeConfig(), credential), {
    readsLocalEnvironment: true,
  });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  await srv.connect(st);
  const c = new Client({ name: "e2e", version: "0" });
  await c.connect(ct);
  return c;
}

describe("brain-mcp → /v1/* contract", () => {
  it("preserves settlement cursors, lag and terminal failure", async () => {
    captured.length = 0;
    const c = await client();
    try {
      const result = await c.callTool({
        name: "subscribe_events",
        arguments: { from_cursor: resumeCursor, max_events: 3, wait_ms: 2000 },
      });
      const request = captured.at(-1);
      expect(request?.method).toBe("GET");
      const url = new URL(request?.url ?? "", baseUrl);
      expect(url.pathname).toBe("/v1/subscribe");
      expect(url.searchParams.get("from_cursor")).toBe(resumeCursor);
      expect(result.isError).toBeFalsy();
      const [content] = result.content as Array<{ type: string; text: string }>;
      expect(content?.type).toBe("text");
      expect(JSON.parse(content.text)).toEqual({
        events: [
          {
            kind: "lagged",
            cursor: lagCursor,
            first_missed: "9007199254740994",
            last_missed: "9007199254740995",
          },
          {
            kind: "lifecycle",
            cursor: failureCursor,
            position: "9007199254740997",
            write_lsn: "9007199254740993",
            member: 2,
            attempt: "1",
            state: { state: "failed", stage: 3, cause: 2 },
          },
        ],
        final_cursor: finalCursor,
        truncated: false,
      });
    } finally {
      await c.close();
    }
  });

  it("remember → POST /v1/memories as the caller's credential and explicit creator", async () => {
    captured.length = 0;
    const c = await client();
    const res = await c.callTool({
      name: "remember",
      arguments: {
        content: "Ada likes dark roast",
        creator: "Ada",
        subject: "ada",
        client_request_id: "é".repeat(64),
      },
    });
    expect(res.isError).toBeFalsy();
    const req = captured.at(-1);
    expect(req?.method).toBe("POST");
    expect(req?.url).toBe("/v1/memories");
    expect(req?.headers.authorization).toBe("Bearer brain_test_key");
    expect(req?.headers["x-brain-namespace"]).toBeUndefined();
    expect(req?.headers["x-brain-space"]).toBeUndefined();
    expect(req?.headers["x-brain-subject"]).toBe("ada");
    expect(req?.body).toEqual({
      text: "Ada likes dark roast",
      source_context: { creator: "Ada" },
      client_request_id: "é".repeat(64),
    });
    await c.close();
  });

  it("supersedes the first replacement atomically and then forgets the remaining ids", async () => {
    captured.length = 0;
    const c = await client();
    const result = await c.callTool({
      name: "remember",
      arguments: {
        content: "Ada likes light roast",
        replaces: ["41", "42", "41", "42", "77"],
        session: 3,
        subject: "ada",
        creator: "Ada",
        created_at: "1000",
        client_request_id: "correction-41",
      },
    });
    await c.close();
    expect(result.isError).toBeFalsy();
    expect(result.content).toEqual([
      { type: "text", text: JSON.stringify({ memory_id: "77", replaced: ["41", "42"] }) },
    ]);
    expect(captured.map(({ method, url }) => `${method} ${url}`)).toEqual([
      "POST /v1/memories/41/supersede",
      "DELETE /v1/memories",
    ]);
    expect(captured[0]?.headers["x-brain-subject"]).toBe("ada");
    expect(captured[0]?.body).toEqual({
      text: "Ada likes light roast",
      session: "3",
      source_context: {
        creator: "Ada",
        created_at: { value: { instant: "1000" }, precision: "nanos" },
      },
      client_request_id: "correction-41",
    });
    expect(captured[1]?.body).toEqual({ memory_id: "42", hard: false });
  });

  it("reports a failed supersede without encoding or forgetting any memory", async () => {
    captured.length = 0;
    const c = await client();
    const result = await c.callTool({
      name: "remember",
      arguments: { content: "x", subject: "ada", replaces: ["404", "42"], force: true },
    });
    await c.close();
    expect(result.isError).toBe(true);
    expect(captured.map(({ method, url }) => `${method} ${url}`)).toEqual([
      "POST /v1/memories/404/supersede",
    ]);
  });

  it("reports a failed forget alongside the successful supersede and other forgets", async () => {
    captured.length = 0;
    const c = await client();
    const result = await c.callTool({
      name: "remember",
      arguments: {
        content: "x",
        subject: "ada",
        replaces: ["41", "404", "42"],
        force: true,
      },
    });
    await c.close();
    expect(result.isError).toBeFalsy();
    const [{ text }] = result.content as [{ text: string }];
    expect(JSON.parse(text)).toEqual({
      memory_id: "77",
      replaced: ["41", "42"],
      replace_failed: [expect.stringContaining("404 was not forgotten")],
    });
  });

  it("refuses a correlation id over 128 UTF-8 bytes before a request", async () => {
    captured.length = 0;
    const c = await client();
    const result = await c.callTool({
      name: "remember",
      arguments: { content: "x", subject: "ada", client_request_id: "é".repeat(65) },
    });
    await c.close();
    expect(result.isError).toBe(true);
    expect(captured).toEqual([]);
  });

  it("memoryVector asks inspect to include the embedding", async () => {
    captured.length = 0;
    const backend = new BrainBackend(makeConfig(), "brain_test_key");
    expect(await backend.memoryVector("42")).toEqual(Float32Array.of(1, 0));
    expect(captured.at(-1)?.method).toBe("GET");
    expect(captured.at(-1)?.url).toBe("/v1/memories/42/inspect?include=vector");
  });

  it.each([
    ["record", { trace: false }, "trace is not accepted for the record view"],
    ["similar", { cursor: NEXT_CURSOR }, "cursor is not accepted for the similar view"],
    ["anatomy", { limit: 10 }, "anatomy paging requires trace: true"],
    [
      "anatomy",
      { cursors: { assertions: "cursor" }, trace: false },
      "anatomy paging requires trace: true",
    ],
    ["history", { limit: 101 }, "limit must be at most 100 for this view"],
  ] as const)(
    "inspect_memory %s refuses incompatible arguments before a request",
    async (view, args, message) => {
      captured.length = 0;
      const c = await client();
      const result = await c.callTool({
        name: "inspect_memory",
        arguments: { memory_id: "42", view, ...args },
      });
      await c.close();
      expect(result.isError).toBe(true);
      expect(result.content).toEqual([
        { type: "text", text: expect.stringContaining(message) },
      ]);
      expect(captured).toEqual([]);
    },
  );

  it.each([{ limit: 10 }, { cursor: NEXT_CURSOR }])(
    "list_sessions refuses paging %j for a single session",
    async (paging) => {
      captured.length = 0;
      const c = await client();
      const result = await c.callTool({
        name: "list_sessions",
        arguments: { session_id: 0, ...paging },
      });
      await c.close();
      expect(result.isError).toBe(true);
      expect(result.content).toEqual([
        {
          type: "text",
          text: expect.stringContaining(
            "session_id cannot be combined with limit or cursor",
          ),
        },
      ]);
      expect(captured).toEqual([]);
    },
  );

  it("recall sends the speaker and time window and returns hits", async () => {
    captured.length = 0;
    const c = await client();
    const requested = 5;
    const res = await c.callTool({
      name: "recall",
      arguments: {
        query: "coffee?",
        max_results: requested,
        speaker: "Ada",
        time_window: { from_unix_nanos: "1000", until_unix_nanos: "2000" },
      },
    });
    const req = captured.at(-1);
    expect(req?.method).toBe("POST");
    expect(req?.url).toBe("/v1/recall");
    // A folded recall requests twice the asked count, so folding
    // near-duplicates still fills the requested number of entries.
    expect(req?.body).toEqual({
      query: "coffee?",
      max_results: requested * 2,
      speaker: "Ada",
      time_window: { from_unix_nanos: 1000, until_unix_nanos: 2000 },
    });
    const text = (res.content as Array<{ type: string; text: string }>)[0]?.text ?? "";
    expect(JSON.parse(text).memories[0].creator).toBe("Ada");
    expect(JSON.parse(text).memories[0].exchange).toEqual([
      {
        memory_id: "41",
        text: "Which coffee do you like?",
        at: "1970-01-01T00:00:00Z",
        matched: false,
      },
      {
        memory_id: "42",
        text: "Ada likes dark roast",
        at: "1970-01-01T00:00:00Z",
        creator: "Ada",
        matched: true,
      },
    ]);
    await c.close();
  });

  it("forget → DELETE /v1/memories with {memory_id, hard}", async () => {
    captured.length = 0;
    const c = await client();
    await c.callTool({
      name: "forget",
      arguments: { memory_id: "42", hard: true },
    });
    const req = captured.at(-1);
    expect(req?.method).toBe("DELETE");
    expect(req?.url).toBe("/v1/memories");
    expect(req?.body).toEqual({ memory_id: "42", hard: true });
    await c.close();
  });

  it("whoami → GET /v1/whoami", async () => {
    captured.length = 0;
    const c = await client();
    await c.callTool({ name: "whoami", arguments: {} });
    const req = captured.at(-1);
    expect(req?.method).toBe("GET");
    expect(req?.url).toBe("/v1/whoami");
    await c.close();
  });

  /**
   * The guard that makes erasing a workspace safe to expose at all.
   *
   * A refusal that still sent the request would be worse than no guard,
   * because it would read as a refusal. So this asserts the absence of the
   * DELETE, not just the error — the workspace survives a caller that was
   * wrong about which one it was in.
   */
  it("delete_space refuses a confirmation that names another space, and deletes nothing", async () => {
    captured.length = 0;
    const c = await client();
    const res = await c.callTool({
      name: "delete_space",
      arguments: { confirm_space_id: "a-different-space" },
    });
    expect(res.isError, "a mismatch must be an error").toBe(true);
    const sent = captured.map((r) => `${r.method} ${(r.url ?? "").split("?")[0]}`);
    expect(sent, "it reads whoami to check, and stops there").toEqual(["GET /v1/whoami"]);
    await c.close();
  });

  it("each caller's own credential reaches the backend, not a shared one", async () => {
    captured.length = 0;
    const alice = await client("brain_alice");
    const bob = await client("brain_bob");
    await alice.callTool({
      name: "remember",
      arguments: { content: "alice's", subject: "alice" },
    });
    await bob.callTool({
      name: "remember",
      arguments: { content: "bob's", subject: "bob" },
    });
    // Each remember is a near-duplicate recall, then the write.
    expect(captured.map((c) => c.headers.authorization)).toEqual([
      "Bearer brain_alice",
      "Bearer brain_alice",
      "Bearer brain_bob",
      "Bearer brain_bob",
    ]);
    await alice.close();
    await bob.close();
  });
});

interface RouteCase {
  tool: string;
  args: Record<string, unknown>;
  method: string;
  path: string;
  query?: Record<string, string>;
  body?: Record<string, unknown>;
  succeeds?: boolean;
}

/**
 * An environment variable standing in for one holding a provider key.
 *
 * The key tools take the NAME of a variable and read it in the handler, so a
 * test that passed a literal would be testing the thing the design exists to
 * prevent. Set here so the call reaches a route.
 */
const KEY_ENV = "BRAIN_MCP_TEST_PROVIDER_KEY";
process.env[KEY_ENV] = "sk-test-not-a-real-key";

const inspectCursors = {
  assertions: Buffer.alloc(54, 1).toString("base64url"),
  detect_findings: Buffer.alloc(54, 2).toString("base64url"),
  compose_used: Buffer.alloc(54, 3).toString("base64url"),
  compose_unused: Buffer.alloc(54, 4).toString("base64url"),
  compose_outcomes: Buffer.alloc(54, 5).toString("base64url"),
  admit_outcomes: Buffer.alloc(54, 6).toString("base64url"),
  admit_downgrades: Buffer.alloc(54, 7).toString("base64url"),
  admit_diagnostics: Buffer.alloc(54, 8).toString("base64url"),
};

const ROUTES: RouteCase[] = [
  { tool: "capabilities", args: {}, method: "GET", path: "/v1/capabilities" },
  {
    tool: "create_entity",
    args: { entity_type_id: 1, canonical_name: "x" },
    method: "POST",
    path: "/v1/entities",
  },
  {
    tool: "create_relation",
    args: { relation_type: "acme:prefers", from_entity: "x", to_entity: "x" },
    method: "POST",
    path: "/v1/relations",
  },
  {
    tool: "create_session",
    args: { session_id: 0 },
    method: "POST",
    path: "/v1/sessions",
  },
  {
    tool: "create_statement",
    args: {
      kind: "fact",
      subject: "x",
      predicate: "acme:prefers",
      object: { kind: "entity", id: "e1" },
      evidence: ["42"],
    },
    method: "POST",
    path: "/v1/statements",
  },
  {
    tool: "delete_entity",
    args: { entity_id: "x" },
    method: "DELETE",
    path: "/v1/entities/x",
  },
  {
    tool: "delete_relation",
    args: { relation_id: "x" },
    method: "DELETE",
    path: "/v1/relations/x",
  },
  {
    tool: "delete_session",
    args: { session_id: 0 },
    method: "DELETE",
    path: "/v1/sessions/0",
  },
  {
    tool: "delete_statement",
    args: { statement_id: "x" },
    method: "DELETE",
    path: "/v1/statements/x",
  },
  {
    tool: "drop_schema_type",
    args: { kind: "predicate", name: "x" },
    method: "DELETE",
    path: "/v1/schema/predicate/x",
  },
  {
    tool: "entity_relations",
    args: { entity_id: "x", as_of_unix_nanos: "1000" },
    method: "GET",
    path: "/v1/entities/x/relations",
    query: { as_of_unix_nanos: "1000" },
  },
  {
    tool: "explain_query",
    args: { text: "x" },
    method: "POST",
    path: "/v1/query/explain",
  },
  { tool: "forget", args: { memory_id: "x" }, method: "DELETE", path: "/v1/memories" },
  { tool: "get_entity", args: { entity_id: "x" }, method: "GET", path: "/v1/entities/x" },
  {
    tool: "get_relation",
    args: { relation_id: "x" },
    method: "GET",
    path: "/v1/relations/x",
  },
  { tool: "get_schema", args: {}, method: "GET", path: "/v1/schema" },
  {
    tool: "get_statement",
    args: { statement_id: "x" },
    method: "GET",
    path: "/v1/statements/x",
  },
  {
    tool: "graph",
    args: { as_of_unix_nanos: "1000" },
    method: "GET",
    path: "/v1/graph",
    query: { as_of_unix_nanos: "1000" },
  },
  {
    tool: "inspect_memory",
    args: { memory_id: "42" },
    method: "GET",
    path: "/v1/memories/42/inspect",
    query: {},
  },
  {
    tool: "inspect_memory",
    args: {
      memory_id: "42",
      view: "anatomy",
      as_of: "1000",
      section_limit: 200,
      trace: true,
      limit: 3,
      cursors: inspectCursors,
    },
    method: "GET",
    path: "/v1/memories/42/inspect",
    query: {
      ...inspectCursors,
      as_of: "1000",
      section_limit: "200",
      trace: "true",
      limit: "3",
    },
  },
  {
    tool: "inspect_memory",
    args: { memory_id: "42", view: "record" },
    method: "GET",
    path: "/v1/memories/42",
    succeeds: true,
  },
  {
    tool: "inspect_memory",
    args: { memory_id: "42", view: "history", limit: 3, cursor: NEXT_CURSOR },
    method: "GET",
    path: "/v1/memories/42/history",
    query: { limit: "3", cursor: NEXT_CURSOR },
  },
  {
    tool: "inspect_memory",
    args: {
      memory_id: "42",
      view: "related",
      group: "shared_entity",
      limit: 4,
      cursor: NEXT_CURSOR,
    },
    method: "GET",
    path: "/v1/memories/42/related",
    query: { group: "shared_entity", limit: "4", cursor: NEXT_CURSOR },
  },
  {
    tool: "inspect_memory",
    args: {
      memory_id: "42",
      view: "similar",
      limit: 5,
      min_score: 0,
      same_speaker: false,
    },
    method: "GET",
    path: "/v1/memories/42/similar",
    query: { limit: "5", min_score: "0", same_speaker: "false" },
  },
  {
    tool: "link",
    args: { source: "x", target: "x", kind: "caused" },
    method: "POST",
    path: "/v1/links",
  },
  {
    tool: "list_entities",
    args: { entity_type_id: 1 },
    method: "GET",
    path: "/v1/entities",
  },
  { tool: "list_entity_types", args: {}, method: "GET", path: "/v1/entity-types" },
  { tool: "list_extractors", args: {}, method: "GET", path: "/v1/extractors" },
  {
    tool: "list_memories",
    args: { q: "dark roast", speaker: "Ada", ingested_from: "1000", ingested_to: "2000" },
    method: "GET",
    path: "/v1/memories",
    query: {
      q: "dark roast",
      speaker: "Ada",
      ingested_from: "1000",
      ingested_to: "2000",
    },
  },
  { tool: "list_schema_versions", args: {}, method: "GET", path: "/v1/schemas" },
  { tool: "list_sessions", args: {}, method: "GET", path: "/v1/sessions" },
  {
    tool: "list_sessions",
    args: { session_id: 0 },
    method: "GET",
    path: "/v1/sessions/0",
    succeeds: true,
  },
  {
    tool: "list_speakers",
    args: { limit: 10, cursor: NEXT_CURSOR },
    method: "GET",
    path: "/v1/memories/speakers",
    query: { limit: "10", cursor: NEXT_CURSOR },
  },
  { tool: "list_spaces", args: {}, method: "GET", path: "/v1/spaces" },
  {
    tool: "space_state",
    args: { space: "01a26943-6082-7f03-a038-8c6799bae39b" },
    method: "GET",
    path: "/v1/spaces/01a26943-6082-7f03-a038-8c6799bae39b/state",
  },
  {
    tool: "space_state",
    args: { space: "01a26943-6082-7f03-a038-8c6799bae39b", view: "status" },
    method: "GET",
    path: "/v1/spaces/01a26943-6082-7f03-a038-8c6799bae39b/status",
    succeeds: true,
  },
  { tool: "list_statements", args: {}, method: "GET", path: "/v1/statements" },
  { tool: "llm_credential_status", args: {}, method: "GET", path: "/v1/llm-credential" },
  {
    tool: "llm_credential_status",
    args: { defaults: true },
    method: "GET",
    path: "/v1/llm-credential/defaults",
    succeeds: true,
  },
  {
    tool: "materialize_directives",
    args: {},
    method: "POST",
    path: "/v1/procedural/materialize",
  },
  {
    tool: "memory_feedback",
    args: { items: [{ memory_id: "42", verdict: "used" }] },
    method: "POST",
    path: "/v1/memories/feedback",
    body: { items: [{ memory_id: "42", verdict: "used" }] },
  },
  {
    tool: "memory_lifecycle",
    args: { memory_id: "42", action: "restore" },
    method: "POST",
    path: "/v1/memories/42/restore",
    succeeds: true,
  },
  {
    tool: "memory_lifecycle",
    args: { memory_id: "42", action: "reextract" },
    method: "POST",
    path: "/v1/memories/42/reextract",
    succeeds: true,
  },
  {
    tool: "merge_entities",
    args: { survivor_entity_id: "x", merged_entity_id: "x" },
    method: "POST",
    path: "/v1/entities/x/merge",
  },
  { tool: "plan", args: { start: "x", goal: "x" }, method: "POST", path: "/v1/plan" },
  { tool: "reason", args: { observation: "x" }, method: "POST", path: "/v1/reason" },
  {
    tool: "recall",
    args: { query: "x", detail: "full", time_window: { reference_unix_nanos: "1000" } },
    method: "POST",
    path: "/v1/recall",
    body: { query: "x", time_window: { reference_unix_nanos: 1000 } },
  },
  {
    tool: "remember",
    args: { content: "x", subject: "test-user" },
    method: "POST",
    path: "/v1/memories",
  },
  {
    tool: "remember",
    args: { content: "x", subject: "test-user", replaces: ["42"] },
    method: "POST",
    path: "/v1/memories/42/supersede",
    succeeds: true,
  },
  {
    tool: "rename_entity",
    args: { entity_id: "x", new_canonical_name: "x" },
    method: "POST",
    path: "/v1/entities/x/rename",
  },
  {
    tool: "resolve_entity",
    args: { candidate_name: "x" },
    method: "POST",
    path: "/v1/entities/resolve",
  },
  {
    tool: "retract_statement",
    args: { statement_id: "x" },
    method: "POST",
    path: "/v1/statements/x/retract",
  },
  {
    tool: "statement_history",
    args: { statement_id: "x" },
    method: "GET",
    path: "/v1/statements/x/history",
  },
  {
    tool: "supersede_relation",
    args: {
      relation_id: "x",
      relation_type: "acme:prefers",
      from_entity: "x",
      to_entity: "x",
    },
    method: "POST",
    path: "/v1/relations/x/supersede",
  },
  {
    tool: "supersede_statement",
    args: {
      statement_id: "x",
      kind: "fact",
      subject: "x",
      predicate: "acme:prefers",
      object: { kind: "entity", id: "e1" },
    },
    method: "POST",
    path: "/v1/statements/x/supersede",
  },
  { tool: "trace_query", args: { text: "x" }, method: "POST", path: "/v1/query/trace" },
  {
    tool: "traverse_entity",
    args: { entity_id: "x", as_of_unix_nanos: "1000", include_qualified: true },
    method: "POST",
    path: "/v1/entities/x/traverse",
    body: { as_of_unix_nanos: 1000, include_qualified: true },
  },
  {
    tool: "unlink",
    args: { source: "x", target: "x", kind: "caused" },
    method: "DELETE",
    path: "/v1/links",
  },
  {
    tool: "unmerge_entity",
    args: { entity_id: "x" },
    method: "POST",
    path: "/v1/entities/x/unmerge",
  },
  {
    tool: "update_entity",
    args: { entity_id: "x", canonical_name: "x" },
    method: "PUT",
    path: "/v1/entities/x",
  },
  {
    tool: "upload_schema",
    args: { schema_document: "x" },
    method: "POST",
    path: "/v1/schema",
  },
  {
    tool: "validate_schema",
    args: { schema_document: "x" },
    method: "POST",
    path: "/v1/schema/validate",
  },
  {
    tool: "verify_llm_credential",
    args: {},
    method: "POST",
    path: "/v1/llm-credential/verify",
  },
  { tool: "whoami", args: {}, method: "GET", path: "/v1/whoami" },
  // Two requests: the confirmation is read from whoami first, and the route
  // asserted below is the last one sent — the delete itself.
  {
    tool: "delete_space",
    args: { confirm_space_id: "s" },
    method: "DELETE",
    path: "/v1/spaces",
  },
  {
    tool: "create_space",
    args: {},
    method: "POST",
    path: "/v1/spaces",
  },
  {
    tool: "replace_schema",
    args: { schema_document: "x", force_drop_existing: false },
    method: "PUT",
    path: "/v1/schema",
  },
  {
    tool: "encode_vector",
    args: {
      text: "x",
      vector: [0.1, 0.2],
      model_fingerprint: "0123456789abcdef0123456789abcdef",
    },
    method: "POST",
    path: "/v1/memories/vector",
  },
  {
    tool: "subscribe_events",
    args: { max_events: 1, wait_ms: 200 },
    method: "GET",
    path: "/v1/subscribe",
  },
  {
    tool: "delete_llm_credential",
    args: {},
    method: "DELETE",
    path: "/v1/llm-credential",
  },
  // The two key tools take an env var's NAME; the handler reads it, so the
  // variable has to exist for the call to reach a route at all. That is the
  // behaviour under test as much as the path is.
  {
    tool: "put_llm_credential",
    args: { provider: "openai", model: "gpt-4o-mini", api_key_env: KEY_ENV },
    method: "PUT",
    path: "/v1/llm-credential",
  },
];

describe("every tool's route", () => {
  it("covers every registered tool", async () => {
    const c = await client();
    const { tools } = await c.listTools();
    await c.close();
    const registered = new Set(tools.map((t) => t.name));
    const tabled = new Set(ROUTES.map((r) => r.tool));

    const missing = [...registered].filter((n) => !tabled.has(n)).sort();
    expect(missing, "tools with no route-table row").toEqual([]);

    const stale = [...tabled].filter((n) => !registered.has(n)).sort();
    expect(stale, "route-table rows for tools that do not exist").toEqual([]);
  });

  it.each(ROUTES)(
    "$tool → $method $path",
    async ({ tool, args, method, path, query, body, succeeds }) => {
      captured.length = 0;
      const c = await client();
      const result = await c.callTool({ name: tool, arguments: args });
      await c.close();
      const req = captured.at(-1);
      expect(req, `${tool} sent no request at all`).toBeDefined();
      expect(req?.method, `${tool} method`).toBe(method);
      const url = new URL(req?.url ?? "", baseUrl);
      expect(url.pathname, `${tool} path`).toBe(path);
      if (query !== undefined)
        expect(Object.fromEntries(url.searchParams)).toEqual(query);
      if (body !== undefined) expect(req?.body).toEqual(body);
      if (succeeds || query !== undefined || body !== undefined) {
        expect(result.isError, JSON.stringify(result.content)).toBeFalsy();
      }
      // Pass-through holds for every tool, not just the ones with their own test.
      expect(req?.headers.authorization, `${tool} credential`).toBe(
        "Bearer brain_test_key",
      );
      // And no tool reintroduces the scope headers the gateway ignores for keys.
      expect(
        req?.headers["x-brain-namespace"],
        `${tool} namespace header`,
      ).toBeUndefined();
      expect(req?.headers["x-brain-space"], `${tool} space header`).toBeUndefined();
    },
  );
});
