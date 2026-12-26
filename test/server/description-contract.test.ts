import { type Server, createServer } from "node:http";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BrainBackend } from "../../src/backend/index.js";
import type { Config } from "../../src/config/index.js";
import { buildServer } from "../../src/server/index.js";
import { edgeResponse } from "../backend/edge-bodies.js";

const schemaConfig: Config = {
  backendUrl: "http://127.0.0.1:9",
  port: 0,
  host: "127.0.0.1",
  requestTimeoutMs: 1000,
};

async function listTools() {
  const server = buildServer(new BrainBackend(schemaConfig, "test-key"), {
    readsLocalEnvironment: true,
  });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const client = new Client({ name: "test", version: "0" });
  await client.connect(clientTransport);
  const { tools } = await client.listTools();
  await client.close();
  return tools;
}

describe("descriptions and defaults match the wire contract", () => {
  it("advertises supersession following as the default for both reads", async () => {
    const tools = await listTools();
    for (const [name, field] of [
      ["get_statement", "statement_id"],
      ["get_relation", "relation_id"],
    ] as const) {
      const tool = tools.find((candidate) => candidate.name === name);
      expect(tool, `${name} should be registered`).toBeDefined();
      const properties = (tool?.inputSchema.properties ?? {}) as Record<
        string,
        { default?: unknown }
      >;
      expect(properties[field]).toBeDefined();
      const follow = properties.follow_supersession;
      expect(follow?.default, `${name} should default to the current head`).toBe(true);
    }
  });

  it("describes exact-space edits, provisioning and encoding", async () => {
    const tools = await listTools();
    const describedAs = new Map(tools.map((t) => [t.name, t.description ?? ""]));
    const behavior = {
      update_entity: ["selected space", "replaces existing attributes"],
      rename_entity: ["keeping the old one", "selected space"],
      merge_entities: ["surviving entity in the same space", "grace period"],
      unmerge_entity: ["within its grace period", "absorbed entity's id"],
      delete_entity: ["removing it from name resolution"],
      supersede_relation: ["keep its history", "Keep its type and endpoints"],
      delete_relation: ["current traversals stop following it"],
      supersede_statement: ["keeping its history", "Keep its subject and predicate"],
      delete_statement: ["keep the row for audit"],
      retract_statement: ["zeroing timestamp", "Use supersede_statement to correct"],
      delete_space: ["Irreversibly erase the exact space"],
      delete_session: ["forget its memories", "hard delete is refused under legal hold"],
      encode_vector: ["Refused on a created space"],
      create_entity: ["returns the existing entity's id"],
      create_relation: ["two distinct live entities", "Evidence is required"],
      create_space: ["Explicitly create", "`created: false`"],
    };
    for (const [name, phrases] of Object.entries(behavior)) {
      for (const phrase of phrases) expect(describedAs.get(name), name).toContain(phrase);
    }

    const relationProps = (tools.find((t) => t.name === "create_relation")?.inputSchema
      .properties ?? {}) as Record<string, { description?: string }>;
    expect(relationProps.evidence?.description).toContain(
      "REQUIRED: 1-8 distinct active memory ids",
    );
    expect(relationProps.properties?.description).toContain(
      "Non-empty properties are refused",
    );
  });

  it("describes supersession only for explicit memory replacement", async () => {
    const describedAs = new Map(
      (await listTools()).map((t) => [t.name, t.description ?? ""]),
    );
    for (const name of ["recall", "forget"]) {
      expect(describedAs.get(name), name).not.toMatch(/supersed|resolved server-side/i);
    }
    expect(describedAs.get("remember")).toContain("first in `replaces` to supersede");
    expect(describedAs.get("resolve_entity")).not.toContain("duplicate is an error");
  });

  it("distinguishes space reads, namespace listing and unavailable query tracing", async () => {
    const describedAs = new Map(
      (await listTools()).map((t) => [t.name, t.description ?? ""]),
    );
    for (const name of ["reason", "plan"]) {
      expect(describedAs.get(name), name).toContain("one existing space");
    }
    expect(describedAs.get("materialize_directives")).toContain(
      "selected space's current textual preferences",
    );
    expect(describedAs.get("trace_query")).toContain(
      "refuses query tracing on an exact space",
    );
    expect(describedAs.get("list_spaces")).toContain(
      "Reads namespace data, not space memories",
    );
  });

  it("requires create_statement evidence and offers the subject on the create tools", async () => {
    const tools = await listTools();
    const schemaOf = (name: string) =>
      tools.find((t) => t.name === name)?.inputSchema as {
        properties: Record<string, { minItems?: number; maxItems?: number }>;
        required?: string[];
      };
    const statement = schemaOf("create_statement");
    expect(statement.required).toContain("evidence");
    expect(statement.properties.evidence).toMatchObject({ minItems: 1, maxItems: 8 });
    expect(statement.properties).toHaveProperty("end_user_subject");
    expect(schemaOf("supersede_statement").required ?? []).not.toContain("evidence");
    for (const name of ["create_entity", "create_relation", "remember"]) {
      expect(schemaOf(name).properties, name).toHaveProperty("subject");
    }
  });

  it("states recall's answer fields and enumerates no unreachable shape", async () => {
    const tools = await listTools();
    const recall = tools.find((tool) => tool.name === "recall");
    const description = recall?.description ?? "";
    expect(description).toContain("{memory_id, text, creator?, at, similarity}");
    expect(description).toContain("evidence_complete");
    for (const marker of [
      "degraded",
      "semantic_partial",
      "slots_partial",
      "semantic_approximate",
    ]) {
      expect(description).toContain(`\`${marker}\``);
    }
    expect(description).not.toContain("answer_kind");
    // A cell-shaped answer needs a declared (subject, predicate), which the
    // recall body cannot carry, so `shape` is always `passages` here. Naming
    // the other values invites a branch the model can never take.
    const unreachable = ["`singular`", "`set`", "`contested`", "`scalar`", "`empty`"];
    for (const value of unreachable) expect(description).not.toContain(value);
  });

  it("explains that resolve_entity refuses creation in an exact space", async () => {
    const tools = await listTools();
    const resolve = tools.find((tool) => tool.name === "resolve_entity");
    const allowCreate = (
      (resolve?.inputSchema.properties ?? {}) as Record<string, { description?: string }>
    ).allow_create;
    const description = allowCreate?.description ?? "";
    expect(description).toContain("True is refused in an exact space, even on a match");
    expect(description).toContain("Use create_entity");
  });

  it("documents every resolve_entity outcome and ambiguity candidates", async () => {
    const tools = await listTools();
    const resolve = tools.find((tool) => tool.name === "resolve_entity");
    const description = resolve?.description ?? "";

    for (const outcome of ["resolved", "ambiguous", "not_found"]) {
      expect(description).toContain(`\`${outcome}\``);
    }
    expect(description).not.toContain("`created`");
    expect(description).toContain("Use create_entity");
    expect(description).toContain("candidate_ids");
    expect(description).toContain("type_hint");
    expect(description).toContain("do not treat it as a miss");
  });

  it("describes fusion as an all-or-nothing lane override", async () => {
    const tools = await listTools();

    for (const name of ["explain_query", "trace_query"]) {
      const tool = tools.find((candidate) => candidate.name === name);
      const fusion = (
        (tool?.inputSchema.properties ?? {}) as Record<
          string,
          { description?: string; properties?: Record<string, { description?: string }> }
        >
      ).fusion;
      expect(fusion?.description?.toLowerCase(), `${name} fusion description`).toContain(
        "all-or-nothing",
      );
      expect(fusion?.description).toContain("partial object is refused");
      expect(Object.keys(fusion?.properties ?? {})).toEqual([
        "k",
        "semantic_weight",
        "lexical_weight",
        "graph_weight",
      ]);
    }
  });

  it("documents the schema DSL forms needed by all schema writers", async () => {
    const tools = await listTools();
    const descriptions = new Map(
      tools.map((tool) => [
        tool.name,
        ((tool.inputSchema.properties ?? {}) as Record<string, { description?: string }>)
          .schema_document?.description ?? "",
      ]),
    );
    // The example lives once, on upload_schema; the other writers point at it.
    const example = descriptions.get("upload_schema") ?? "";
    expect(example).toContain("define relation_type");
    expect(example).toContain("Value<");
    expect(example).toContain("from:");
    expect(example).toContain("to:");
    expect(example).toContain("Preference");
    expect(example).toContain("properties { }");
    for (const name of ["validate_schema", "replace_schema"]) {
      expect(descriptions.get(name), name).toContain("NOT JSON");
      expect(descriptions.get(name), name).toContain("`upload_schema`");
    }
    expect(descriptions.get("replace_schema")).toContain("omits is a removal");
  });

  it("describes get_schema's document response and normal missing-schema state", async () => {
    const tools = await listTools();
    const getSchema = tools.find((tool) => tool.name === "get_schema");
    const description = getSchema?.description ?? "";

    expect(description).toContain("declared schema document and its version");
    expect(description).toContain("A missing schema or version returns 404");
    expect(description).toContain("A space with no declaration can still store memories");
    expect(description).not.toContain("entity_type_id` comes from here");
  });

  it("documents encode_vector's normalization and fingerprint prerequisites", async () => {
    const tools = await listTools();
    const encode = tools.find((tool) => tool.name === "encode_vector");
    const properties = (encode?.inputSchema.properties ?? {}) as Record<
      string,
      { description?: string }
    >;
    expect(properties.vector?.description).toContain("[0.999000, 1.001000]");
    expect(properties.model_fingerprint?.description).toContain("ask the operator");
  });

  it("pins descriptions and bounds for measured wire behavior", async () => {
    const tools = await listTools();
    const property = (toolName: string, fieldName: string) =>
      (
        (tools.find((tool) => tool.name === toolName)?.inputSchema.properties ??
          {}) as Record<string, { description?: string; maximum?: number }>
      )[fieldName];

    expect(property("drop_schema_type", "name").description).toContain("`prefers`");
    expect(property("drop_schema_type", "name").description).toContain("acme:prefers");
    expect(property("drop_schema_type", "name").description).toContain("dropped: false");
    expect(property("subscribe_events", "from_cursor").description).toContain(
      "Opaque cursor",
    );
    expect(property("subscribe_events", "from_cursor").description).toContain(
      "Resume after that position",
    );
    expect(property("graph", "limit").description).not.toContain("Page size");
    expect(property("traverse_entity", "include_superseded").description).toContain(
      "at most one path per target",
    );
    expect(property("recall", "include_trace").description).toContain("~100 KB");
    expect(property("encode_vector", "kind").enum).toEqual(["episodic", "semantic"]);
    expect(property("materialize_directives", "top_k").maximum).toBe(100);
    expect(property("materialize_directives", "top_k").description).toContain("1 to 100");
    expect(property("create_statement", "event_at_unix_nanos").description).toContain(
      "Event instants are refused in an exact space",
    );
    expect(property("supersede_statement", "event_at_unix_nanos").description).toContain(
      "An event instant is refused",
    );

    expect(property("list_memories", "state").enum).toEqual([
      "current",
      "superseded",
      "forgotten",
    ]);
    expect(property("forget", "hard").description).toContain("zero the content");
  });
});

let backend: Server;
let backendUrl: string;
const requests: string[] = [];

beforeAll(async () => {
  backend = createServer((req, res) => {
    requests.push(req.url ?? "");
    res.setHeader("content-type", "application/json");
    const path = new URL(req.url ?? "/", "http://localhost").pathname;
    res.end(JSON.stringify(edgeResponse(req.method ?? "GET", path) ?? { ok: true }));
  });
  await new Promise<void>((resolve) => backend.listen(0, "127.0.0.1", resolve));
  const address = backend.address();
  if (address === null || typeof address === "string") throw new Error("no port");
  backendUrl = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => backend.close(() => resolve()));
});

async function callRead(
  name: "get_statement" | "get_relation",
  args: Record<string, unknown>,
) {
  const config: Config = { backendUrl, requestTimeoutMs: 5000 } as Config;
  const server = buildServer(new BrainBackend(config, "test-key"), {
    readsLocalEnvironment: true,
  });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const client = new Client({ name: "test", version: "0" });
  await client.connect(clientTransport);
  const result = await client.callTool({ name, arguments: args });
  await client.close();
  expect(result.isError).toBeFalsy();
}

function followSupersessionAt(index: number): string | null {
  return new URL(requests[index] ?? "", backendUrl).searchParams.get(
    "follow_supersession",
  );
}

describe("supersession defaults reach the backend", () => {
  it("forwards true when omitted and false when explicitly requested", async () => {
    requests.length = 0;
    await callRead("get_statement", { statement_id: "s-1" });
    await callRead("get_statement", { statement_id: "s-1", follow_supersession: false });
    await callRead("get_relation", { relation_id: "r-1" });
    await callRead("get_relation", { relation_id: "r-1", follow_supersession: false });

    expect(followSupersessionAt(0)).toBe("true");
    expect(followSupersessionAt(1)).toBe("false");
    expect(followSupersessionAt(2)).toBe("true");
    expect(followSupersessionAt(3)).toBe("false");
  });
});
