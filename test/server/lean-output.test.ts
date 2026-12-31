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
import type {
  RecallDegradedDto,
  RecallHitClaimDto,
  RecallSetDto,
} from "../../src/backend/contract-types.js";
import { BrainBackend, EmbeddingCache } from "../../src/backend/index.js";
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
let hits:
  | Array<{
      id: string;
      similarity: number;
      ingested?: string;
      claims?: RecallHitClaimDto[];
      /** Fields set on the hit over the defaults. */
      fields?: Record<string, unknown>;
    }>
  | undefined;
/** When set, the fake recall answers with these sets. */
let sets: RecallSetDto[] = [];
/** When set, the fake recall reports this degraded marker. */
let degraded: RecallDegradedDto | undefined;
/** When set, the fake gateway refuses every call for rate with this `Retry-After`. */
let limitedFor: number | undefined;
/** When true, the fake gateway refuses every forget as not found. */
let forgetFails = false;
/** Stored embeddings the fake inspect returns, by memory id; others carry none. */
let vectors: Record<string, number[]> = {};
/** When set, the fake inspect refuses this memory id with a 429. */
let inspectRefused: string | undefined;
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

const HIT_ID = "316912650057928233952118636544";
const ANA = { id: "e-ana", name: "Ana", kind: "person" };

/** A claim as brain-edge sends it, held by Ana unless `holder` says otherwise. */
function claim(
  label: string,
  value: RecallHitClaimDto["value"],
  overrides: Partial<RecallHitClaimDto> = {},
): RecallHitClaimDto {
  return {
    holder: ANA,
    subject_text: "Ana",
    relation: { class: "sense", label },
    value,
    polarity: "positive",
    modality: "actual",
    kind: "state",
    event_at_unix_nanos: null,
    assertion_times: [],
    currency: "current",
    sources: { count: 1, first: [{ memory_id: HIT_ID, session_ordinal: 0 }] },
    ...overrides,
  };
}

const literal = (text: string) => ({ type: "literal" as const, text });
const NEGATED_CLAIM = claim("like", literal("coffee"), { polarity: "negative" });
const NEGATED_LINE = "Ana · not like · coffee";

/** A hit as brain-edge sends it: the content plus scoring, lifecycle and log internals. */
function gatewayHit(
  score: number,
  id = HIT_ID,
  ingested = "1797062406000000000",
  claims: RecallHitClaimDto[] = [],
) {
  return {
    memory_id: id,
    text: "The daily standup moved to 9:30.",
    creator: null,
    similarity_score: score,
    confidence: score,
    salience_now: 0.49999535,
    kind: "episodic",
    score: 0.047630902,
    lifecycle: { state: "current" },
    pipeline: { state: "settled" },
    counts: { state: "unknown", reason: "unavailable" },
    session_ordinal: null,
    matched_question: null,
    space_id: "3841e011-7d05-5800-91fa-36ba136c1db6",
    session_id: "0",
    ingested_at: ingested,
    edges: null,
    contributing_retrievers: claims.length
      ? ["semantic", "lexical", "statement"]
      : ["semantic", "lexical"],
    fused_score: 0.047630902,
    claims,
    exchange: [
      {
        memory_id: id,
        text: "The daily standup moved to 9:30.",
        ingested_at: ingested,
        creator: null,
        matched: true,
      },
    ],
    rerank_score: null,
    salience_initial: 0.5,
    lsn: "125",
    flags: 1,
    consolidated_at_unix_nanos: null,
    edges_out_count: 0,
    edges_in_count: 0,
  };
}

function reply(method: string, url: URL): unknown {
  const path = url.pathname;
  if (path === "/v1/recall") {
    const memories = hits?.map((h) => ({
      ...gatewayHit(h.similarity, h.id, h.ingested, h.claims),
      ...h.fields,
    })) ?? [gatewayHit(topScore)];
    return {
      shape: "passages",
      evidence_complete: true,
      relevance: "matched",
      memories,
      sets,
      paths: [],
      shape_disposition: "not_declared",
      claims: [],
      checked_answer: null,
      is_final: true,
      cumulative_count: memories.length,
      estimated_remaining: 0,
      settled_through_lsn: "125",
      accepted_write_lsn: "125",
      ...(degraded === undefined ? {} : { degraded }),
      receipt: RECEIPT,
    };
  }
  if (path === "/v1/statements") {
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
  const inspected = /^\/v1\/memories\/([^/]+)\/inspect$/.exec(path);
  if (method === "GET" && inspected !== null) {
    const id = inspected[1] as string;
    const vector = url.searchParams.get("include") === "vector" ? vectors[id] : undefined;
    return {
      memory_id: id,
      text: "t",
      sections: { links: { items: [], total: 0, truncated: false } },
      pending: [],
      ...(vector === undefined ? {} : { vector }),
      receipt: RECEIPT,
    };
  }
  if (method === "POST" && path === "/v1/memories") {
    return {
      memory_id: "77",
      was_deduplicated: false,
      salience: 0.5,
      kind: "episodic",
      ingested_at: "1797062406000000000",
      auto_edges_added: 0,
      lsn: "126",
      space_id: "3841e011-7d05-5800-91fa-36ba136c1db6",
      session_id: "0",
      edges_out_count: 0,
      embedding_model_fp: "fp",
      pending_stages: [],
      has_active_schema: false,
      processing_lag: 0,
      receipt: RECEIPT,
    };
  }
  const superseded = /^\/v1\/memories\/(\d+)\/supersede$/.exec(path);
  if (method === "POST" && superseded !== null) {
    return {
      memory_id: "77",
      superseded_id: superseded[1],
      lsn: "126",
      pending_stages: [],
    };
  }
  return {
    memory_id: "41",
    was_already_forgotten: false,
    edges_removed: 0,
    restore_until: null,
    receipt: RECEIPT,
  };
}

beforeAll(async () => {
  server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString();
      const method = req.method ?? "";
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      seen.push({ method, url: url.pathname, body: raw ? JSON.parse(raw) : undefined });
      if (
        inspectRefused !== undefined &&
        url.pathname === `/v1/memories/${inspectRefused}/inspect`
      ) {
        res.statusCode = 429;
        res.setHeader("content-type", "application/problem+json");
        res.setHeader("retry-after", "30");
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
  sets = [];
  degraded = undefined;
  forgetFails = false;
  vectors = {};
  inspectRefused = undefined;
  limitedFor = undefined;
  logged.length = 0;
});

async function connected(
  readsLocalEnvironment = false,
  logLevel: LogLevel = "debug",
  embeddings?: EmbeddingCache,
): Promise<Client> {
  const cfg = { backendUrl: baseUrl, requestTimeoutMs: 5000 } as Config;
  const backend = new BrainBackend(
    cfg,
    "brain_test_key",
    { subject: "test-user" },
    { embeddings },
  );
  const mcp = buildServer(backend, {
    readsLocalEnvironment,
    callLog: new CallLog(logLevel, (line) => logged.push(line)),
  });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await mcp.connect(serverTransport);
  const client = new Client({ name: "test", version: "0" });
  await client.connect(clientTransport);
  return client;
}

async function call(
  name: string,
  args: Record<string, unknown>,
  embeddings?: EmbeddingCache,
) {
  const client = await connected(false, "debug", embeddings);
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
    expect(tools.find((tool) => tool.name === "recall")?.description).toContain(
      "`claims`",
    );
    // The budget bounds the serialized tools/list result sent to HTTP clients.
    expect(Buffer.byteLength(JSON.stringify({ tools }))).toBeLessThan(48_000);
  });

  it("still validates a bound the listing no longer shows", async () => {
    const result = await call("recall", { query: "" });
    expect(result.isError).toBe(true);
    expect(seen).toEqual([]);
  });
});

describe("read results are brief by default", () => {
  it("recall omits claims and sets when no hit carries a claim and the answer has no set", async () => {
    const { json, text } = await call("recall", { query: "when is the standup" });
    expect(json).toEqual({
      memories: [
        {
          memory_id: "316912650057928233952118636544",
          text: "The daily standup moved to 9:30.",
          at: "2026-12-12T08:00:06Z",
          similarity: 0.5,
          exchange: [
            {
              memory_id: "316912650057928233952118636544",
              text: "The daily standup moved to 9:30.",
              at: "2026-12-12T08:00:06Z",
              matched: true,
            },
          ],
        },
      ],
    });
    expect(text).not.toContain("\n");
  });

  it.each([
    ["semantic_unavailable", 5],
    ["graph_walk", 5],
    ["semantic_partial", 5],
    ["semantic_partial", 21],
    ["slots_partial", 5],
    ["slots_partial", 21],
    ["semantic_approximate", 5],
    ["semantic_approximate", 21],
  ] as const)(
    "recall keeps degraded %s in the brief answer (max_results %i)",
    async (marker, max) => {
      degraded = marker;
      const { json } = await call("recall", {
        query: "when is the standup",
        max_results: max,
      });
      expect(json.degraded).toBe(marker);
      expect(json.memories).toHaveLength(1);
    },
  );

  it("recall omits degraded when the read was whole", async () => {
    const { json } = await call("recall", { query: "when is the standup" });
    expect(json).not.toHaveProperty("degraded");
  });

  it.each([10, 21])(
    "recall projects a hit's claims as lines within the byte budget (max_results %i)",
    async (max_results) => {
      hits = [{ id: HIT_ID, similarity: 0.5, claims: [NEGATED_CLAIM] }];
      const { json, text } = await call("recall", { query: "coffee", max_results });
      expect(json.memories[0].claims).toEqual([NEGATED_LINE]);
      expect(Buffer.byteLength(text)).toBeLessThan(350);
    },
  );

  it("recall spells each claim value type and the qualifiers a claim is not plain without", async () => {
    const dog = { id: "e-rex", name: "Rex", kind: null };
    hits = [
      {
        id: HIT_ID,
        similarity: 0.5,
        claims: [
          claim(
            "has",
            { type: "entity", entity: dog, classes: ["dog"] },
            {
              relation: { class: "holding", label: "has" },
            },
          ),
          claim(
            "ran",
            { type: "quantity", value: "5", high: "10", unit: "km" },
            {
              modality: "intended",
              event_at_unix_nanos: 1797062406000000000,
            },
          ),
          claim(
            "moved",
            { type: "time", stated: "2025-03" },
            {
              holder: null,
              subject_text: "the team",
              currency: "ended",
            },
          ),
          claim(
            "weighs",
            { type: "quantity", value: "12", high: null, unit: null },
            {
              relation: { class: "property", label: "weighs", cardinality: "one" },
              currency: "superseded",
            },
          ),
        ],
      },
    ];
    const { json } = await call("recall", { query: "Ana" });
    expect(json.memories[0].claims).toEqual([
      "Ana · has · Rex",
      "Ana · ran · 5–10 km [intended, 2026-12-12]",
      "the team · moved · 2025-03 [ended]",
      "Ana · weighs · 12 [superseded]",
    ]);
  });

  it.each([
    {
      cut: "budget",
      truncation: "budget",
      total: 9,
      summary: { truncation: "budget", total: 9 },
    },
    {
      cut: "deadline",
      truncation: "deadline",
      total: 9,
      summary: { truncation: "deadline", total_at_least: 9 },
    },
    { cut: "uncut", truncation: null, total: 2, summary: {} },
  ] as const)(
    "recall lists sets with $cut truncation metadata",
    async ({ truncation, total, summary }) => {
      const occurrence = { memory_id: HIT_ID, session_ordinal: 0, at_unix_nanos: 1 };
      const hit = { type: "hit", rank: 0 } as const;
      sets = [
        {
          holder: ANA,
          spans: [
            {
              readings: [
                { label: "visited", kind: "relation" },
                { label: "city", kind: "class" },
              ],
              relaxed: false,
              occurrences: { occurrences: 3, open_ended: 0, possibly_restated: 0 },
            },
            { readings: [{ label: "visited", kind: "relation" }], relaxed: true },
          ],
          members: [
            {
              claim: claim("visited", literal("Lisbon")),
              role: "object",
              occurrences: [occurrence, { ...occurrence, session_ordinal: 1 }],
              occurrence_total: 2,
              evidence: hit,
            },
            {
              claim: claim("visited", literal("Porto"), { polarity: "negative" }),
              role: "object",
              occurrences: [occurrence],
              occurrence_total: 1,
              evidence: { type: "quote", memory_id: HIT_ID, text: "not Porto" },
            },
          ],
          total,
          truncation,
        },
        {
          holder: { id: "e-x", name: null, kind: null },
          spans: [{ readings: [{ label: "pet", kind: "class" }], relaxed: false }],
          members: [
            {
              claim: claim("has", literal("a cat")),
              role: "object",
              occurrences: [occurrence],
              occurrence_total: 1,
              evidence: hit,
            },
          ],
          total: 1,
          truncation: null,
        },
        {
          holder: { id: "e-lisbon", name: "Lisbon", kind: "place" },
          spans: [
            { readings: [{ label: "visited", kind: "relation_of" }], relaxed: false },
          ],
          members: [
            {
              claim: claim("visited", {
                type: "entity",
                entity: { id: "e-lisbon", name: "Lisbon", kind: "place" },
                classes: [],
              }),
              role: "subject",
              occurrences: [occurrence],
              occurrence_total: 1,
              evidence: hit,
            },
          ],
          total: 1,
          truncation: null,
        },
      ];
      const { json } = await call("recall", { query: "where has Ana been" });
      expect(json.sets).toEqual([
        {
          holder: "Ana",
          readings: ["visited", "city"],
          members: [
            { value: "Lisbon", occurrences: 2 },
            { value: "not Porto", occurrences: 1 },
          ],
          ...summary,
        },
        {
          holder: "e-x",
          readings: ["pet"],
          members: [{ value: "a cat", occurrences: 1 }],
        },
        {
          holder: "Lisbon",
          readings: ["visited"],
          members: [{ value: "Ana", occurrences: 1 }],
        },
      ]);
    },
  );

  it("recall dates a hit by its source's creation time at its precision, and names its creator", async () => {
    hits = [
      {
        id: "170",
        similarity: 0.5,
        claims: [],
        fields: {
          creator: "Ada",
          created_at: {
            value: {
              civil: {
                year: 2026,
                month: 12,
                day: 21,
                hour: 9,
                minute: 30,
                second: 0,
                nanosecond: 0,
              },
            },
            precision: "day",
          },
          exchange: [
            {
              memory_id: "170",
              text: "my dog Rex",
              created_at: {
                value: { instant: "1797062406000000000" },
                precision: "minute",
              },
              ingested_at: "1797062406000000000",
              creator: "Ada",
              matched: true,
            },
            {
              memory_id: "171",
              text: null,
              ingested_at: "1797062406000000000",
              creator: null,
              matched: false,
            },
          ],
        },
      },
    ];
    const { json } = await call("recall", { query: "Ada" });
    expect(json.memories[0]).toEqual({
      memory_id: "170",
      text: "The daily standup moved to 9:30.",
      creator: "Ada",
      at: "2026-12-21",
      similarity: 0.5,
      exchange: [
        {
          memory_id: "170",
          text: "my dog Rex",
          at: "2026-12-12T08:00Z",
          creator: "Ada",
          matched: true,
        },
        { memory_id: "171", at: "2026-12-12T08:00:06Z", matched: false },
      ],
    });
  });

  it('recall with detail: "full" returns the backend body unchanged', async () => {
    hits = [{ id: HIT_ID, similarity: 0.5, claims: [NEGATED_CLAIM] }];
    const { json } = await call("recall", { query: "q", detail: "full" });
    expect(json.receipt).toEqual({ ...RECEIPT, provider_usage: [] });
    expect(json.memories[0].lsn).toBe(125);
    expect(json.memories[0].claims).toEqual([NEGATED_CLAIM]);
    expect(json.memories[0].contributing_retrievers).toEqual([
      "semantic",
      "lexical",
      "statement",
    ]);
    expect(json.sets).toEqual([]);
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
    expect(json).toEqual({
      memory_id: "41",
      was_already_forgotten: false,
      edges_removed: 0,
      restore_until: null,
    });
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

  it("replaces: excludes the superseded memory from the near-duplicate check", async () => {
    hits = [
      { id: "41", similarity: 0.99 },
      { id: "52", similarity: 0.6 },
    ];
    const { json } = await call("remember", {
      content: "Standup is 10:00.",
      replaces: ["41"],
    });
    expect(json).toEqual({ memory_id: "77", replaced: ["41"] });
    expect(seen.map((s) => `${s.method} ${s.url}`)).toEqual([
      "POST /v1/recall",
      "POST /v1/memories/41/supersede",
    ]);
  });

  it("replaces: forgets the wrong memory and writes nothing when a correct one exists", async () => {
    hits = [
      { id: "41", similarity: 0.97 },
      { id: "316912650057928233952118636544", similarity: 0.95 },
    ];
    const { json } = await call("remember", {
      content: "Standup is 10:00.",
      replaces: ["41"],
    });
    expect(json.stored).toBe(false);
    expect(json.existing.memory_id).toBe("316912650057928233952118636544");
    expect(json.replaced).toEqual(["41"]);
    expect(json.note).toMatch(/nothing was stored; the replaced memories were forgotten/);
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
      replaces: ["41"],
    });
    expect(json.stored).toBe(false);
    expect(json.replaced).toBeUndefined();
    expect(json.replace_failed).toHaveLength(1);
    expect(json.replace_failed[0]).toMatch(/^41 was not forgotten/);
    expect(json.note).toMatch(/could not be forgotten/);
  });

  it("replaces with force: supersedes without checking for a duplicate", async () => {
    hits = [{ id: "316912650057928233952118636544", similarity: 0.99 }];
    const { json } = await call("remember", {
      content: "Standup is 10:00.",
      replaces: ["41"],
      force: true,
    });
    expect(json).toEqual({ memory_id: "77", replaced: ["41"] });
    expect(seen.map((s) => s.url)).toEqual(["/v1/memories/41/supersede"]);
  });
});

describe("replaces with several ids", () => {
  it("reports the superseded memory alongside the forgotten memories", async () => {
    hits = [{ id: "41", similarity: 0.95 }];
    const { json } = await call("remember", {
      content: "Team-tasks uses pnpm, never npm.",
      replaces: ["41", "42", "43"],
    });
    expect(json).toEqual({ memory_id: "77", replaced: ["41", "42", "43"] });
    const forgets = seen
      .filter((s) => s.method === "DELETE")
      .map((s) => s.body?.memory_id);
    expect(forgets.sort()).toEqual(["42", "43"]);
    expect(
      seen.filter((s) => s.method === "POST" && s.url === "/v1/memories/41/supersede"),
    ).toHaveLength(1);
  });

  it("refuses a bare id string and an empty list before any request", async () => {
    expect((await call("remember", { content: "x", replaces: "41" })).isError).toBe(true);
    expect((await call("remember", { content: "x", replaces: [] })).isError).toBe(true);
    expect(seen).toEqual([]);
  });
});

describe("recall folds hits that state one claim", () => {
  const A = "316912650057928233952118636544";
  const B = "316912650057928233952118636545";
  const C = "316912650057928233952118636546";

  it("over-fetches, folds a same-claim pair into one entry and lists the folded id", async () => {
    hits = [
      { id: A, similarity: 0.8 },
      { id: B, similarity: 0.7 },
      { id: C, similarity: 0.6 },
    ];
    vectors = { [A]: [1, 0, 0], [B]: [0.8, 0.6, 0], [C]: [0, 0, 1] };
    const { json } = await call("recall", { query: "standup", max_results: 2 });
    expect(seen[0]?.body).toMatchObject({ query: "standup", max_results: 4 });
    expect(json.memories.map((m: { memory_id: string }) => m.memory_id)).toEqual([A, C]);
    expect(json.memories[0].collapsed).toEqual([B]);
    expect(json.memories[1].collapsed).toBeUndefined();
    expect(json.evidence_complete).toBeUndefined();
  });

  it("shows the most recently stored member at the group's best position", async () => {
    hits = [
      { id: A, similarity: 0.8, ingested: "1797065495634920400" },
      { id: B, similarity: 0.7, ingested: "1797065498527532500" },
      { id: C, similarity: 0.6 },
    ];
    vectors = { [A]: [1, 0, 0], [B]: [0.8, 0.6, 0], [C]: [0, 0, 1] };
    const { json } = await call("recall", { query: "standup", max_results: 2 });
    expect(json.memories.map((m: { memory_id: string }) => m.memory_id)).toEqual([B, C]);
    expect(json.memories[0].collapsed).toEqual([A]);
  });

  it("folds the first four distinct claim lines in retained-first encounter order", async () => {
    const variant = claim("like", literal("Coffee"), { polarity: "negative" });
    const shared = claim("attends", literal("standup"));
    const fourth = claim("works", literal("remotely"));
    hits = [
      { id: A, similarity: 0.8, ingested: "100", claims: [NEGATED_CLAIM, variant] },
      { id: B, similarity: 0.7, ingested: "200", claims: [NEGATED_CLAIM, shared] },
      {
        id: C,
        similarity: 0.6,
        ingested: "150",
        claims: [shared, fourth, claim("works", literal("Fridays"))],
      },
    ];
    vectors = { [A]: [1, 0], [B]: [1, 0], [C]: [1, 0] };
    const { json, text } = await call("recall", { query: "Ana", max_results: 3 });
    expect(json.memories).toHaveLength(1);
    expect(json.memories[0]).toMatchObject({
      memory_id: B,
      collapsed: [A, C],
      claims: [
        NEGATED_LINE,
        "Ana · attends · standup",
        "Ana · not like · Coffee",
        "Ana · works · remotely",
      ],
    });
    expect(Buffer.byteLength(text)).toBeLessThan(500);
  });

  it("keeps distinct hits, cuts to max_results and says more exists", async () => {
    hits = [
      { id: A, similarity: 0.8 },
      { id: B, similarity: 0.7 },
      { id: C, similarity: 0.6 },
    ];
    vectors = { [A]: [1, 0, 0], [B]: [0, 1, 0], [C]: [0, 0, 1] };
    const { json } = await call("recall", { query: "standup", max_results: 2 });
    expect(json.memories.map((m: { memory_id: string }) => m.memory_id)).toEqual([A, B]);
    expect(json.evidence_complete).toBe(false);
  });

  it("leaves hits unfolded when their embeddings cannot be read", async () => {
    hits = [
      { id: A, similarity: 0.8 },
      { id: B, similarity: 0.7 },
    ];
    const { json } = await call("recall", { query: "standup" });
    expect(seen[0]?.body).toMatchObject({ max_results: 20 });
    expect(json.memories).toHaveLength(2);
  });

  it("reads embeddings only for hits that may be shown, and none after a refused read", async () => {
    const A2 = "316912650057928233952118636547";
    const D = "316912650057928233952118636548";
    hits = [
      { id: A, similarity: 0.9 },
      { id: A2, similarity: 0.85 },
      { id: B, similarity: 0.8 },
      { id: C, similarity: 0.7 },
      { id: D, similarity: 0.6 },
    ];
    vectors = { [A]: [1, 0], [A2]: [1, 0], [C]: [0, 1], [D]: [0, 1] };
    inspectRefused = B;
    const { json } = await call("recall", { query: "q", max_results: 3 });
    const inspected = seen.filter((s) => s.url.endsWith("/inspect")).map((s) => s.url);
    expect(inspected.sort()).toEqual(
      [A, A2, B].map((id) => `/v1/memories/${id}/inspect`).sort(),
    );
    expect(json.memories.map((m: { memory_id: string }) => m.memory_id)).toEqual([
      A,
      B,
      C,
    ]);
    expect(json.memories[0].collapsed).toEqual([A2]);
    expect(json.evidence_complete).toBe(false);
  });

  it("reads each embedding once per caller while the process cache holds it", async () => {
    hits = [
      { id: A, similarity: 0.8 },
      { id: B, similarity: 0.7 },
    ];
    vectors = { [A]: [1, 0], [B]: [0, 1] };
    const cache = new EmbeddingCache(16);
    await call("recall", { query: "q" }, cache);
    await call("recall", { query: "q" }, cache);
    expect(seen.filter((s) => s.url.endsWith("/inspect"))).toHaveLength(2);
    expect(seen.filter((s) => s.url === "/v1/recall")).toHaveLength(2);
  });

  it('does not fold under detail: "full" or above 20 results', async () => {
    hits = [
      { id: A, similarity: 0.8 },
      { id: B, similarity: 0.7 },
    ];
    vectors = { [A]: [1, 0], [B]: [1, 0] };
    await call("recall", { query: "q", detail: "full", max_results: 5 });
    await call("recall", { query: "q", max_results: 21 });
    expect(seen.map((s) => `${s.method} ${s.url} ${s.body?.max_results}`)).toEqual([
      "POST /v1/recall 5",
      "POST /v1/recall 21",
    ]);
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
