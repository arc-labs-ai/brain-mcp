import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { expect, it } from "vitest";
import { BrainBackend } from "../../src/backend/index.js";
import { buildServer } from "../../src/server/index.js";

async function discover(readsLocalEnvironment: boolean) {
  const backend = new BrainBackend(
    {
      backendUrl: "http://127.0.0.1:9",
      host: "127.0.0.1",
      port: 0,
      requestTimeoutMs: 1000,
    },
    "test-key",
  );
  const server = buildServer(backend, { readsLocalEnvironment });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "description-test", version: "0" });
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  try {
    const { tools } = await client.listTools();
    return new Map(tools.map((tool) => [tool.name, tool]));
  } finally {
    await client.close();
  }
}

const sharedDescriptions = [
  ["link", "kind", /similar_to and contradicts are symmetric/],
  ["unlink", "kind", /similar_to and contradicts are symmetric/],
  ["create_statement", "kind", /Event claims are refused in an exact space/],
  [
    "create_statement",
    "event_at_unix_nanos",
    /Event instants are refused in an exact space/,
  ],
  ["create_relation", "subject", /A user subject is required/],
  [
    "create_entity",
    "",
    /selected space.*held canonical name.*existing entity's id.*records the supplied spellings/,
  ],
  ["create_entity", "aliases", /Up to 8.*256 bytes.*Deduplicated/],
  [
    "list_entity_types",
    "",
    /selected space by qualified name.*Default 50, max 200.*meta.next_cursor/,
  ],
  ["list_entities", "", /one type.*selected space in id order.*Default 100.*cursor/],
  [
    "list_entities",
    "prefix",
    /Normalized canonical-name prefix.*aliases.*resolve_entity/,
  ],
  [
    "resolve_entity",
    "",
    /selected space.*canonical names take precedence over aliases.*candidate_ids.*create_entity/,
  ],
  [
    "resolve_entity",
    "resolution_context",
    /embedding lookup after a typed miss.*first 100 characters/,
  ],
  ["resolve_entity", "type_hint", /fuzzy candidates.*exact names across types/],
  [
    "resolve_entity",
    "allow_create",
    /True is refused in an exact space, even on a match/,
  ],
  ["get_entity", "", /selected space.*merged id resolves to the surviving entity/],
  ["traverse_entity", "", /selected space.*at most one path/],
  ["entity_relations", "", /direct relations.*selected space.*Default 100.*cursor/],
  [
    "update_entity",
    "",
    /Record spellings and set attributes.*selected space.*rename_entity/,
  ],
  [
    "update_entity",
    "aliases",
    /up to 7 aliases.*distinct spellings.*Existing aliases remain/,
  ],
  ["update_entity", "attributes", /16 KiB.*Omission sends an empty blob/],
  ["rename_entity", "", /keeping the old one as an alias.*selected space/],
  ["merge_entities", "", /distinct surviving entity in the same space.*grace period/],
  ["unmerge_entity", "", /selected space within its grace period.*absorbed entity/],
  ["delete_entity", "", /selected space, removing it from name resolution/],
  ["link", "", /Create or replace.*two distinct live memories in the selected space/],
  ["unlink", "", /distinct memories in the selected space.*removed: false/],
  ["graph", "", /selected space.*next_cursor until absent.*short or empty page/],
  ["graph", "include_memory_edges", /Refused unless include_memories is true/],
  [
    "list_statements",
    "",
    /authored and extracted claims.*selected space.*Default 100.*cursor/,
  ],
  ["get_statement", "", /selected space by id.*Follows supersession by default/],
  ["get_relation", "", /selected space by id.*Follows supersession by default/],
  ["statement_history", "", /selected space, oldest first.*Default 100.*cursor/],
  [
    "create_statement",
    "",
    /selected space.*remember first.*1-8 distinct active memories/,
  ],
  [
    "create_statement",
    "evidence",
    /1-8 distinct active memory ids from the selected space/,
  ],
  [
    "supersede_statement",
    "",
    /selected space.*Keep its subject and predicate.*Contested claims and event replacements are refused/,
  ],
  ["supersede_statement", "subject", /Same subject entity id as the old claim/],
  ["supersede_statement", "predicate", /Same qualified predicate as the old claim/],
  ["supersede_statement", "kind", /Event is refused/],
  [
    "supersede_statement",
    "event_at_unix_nanos",
    /Omit for a replacement.*instant is refused/,
  ],
  [
    "supersede_statement",
    "evidence",
    /Required by the engine.*1-8 distinct active memory ids from the selected space/,
  ],
  ["delete_statement", "", /selected space.*keep the row for audit/],
  [
    "retract_statement",
    "",
    /selected space.*zeroing timestamp.*operator enabling its worker.*Requires resolve permission.*different reason returns a conflict/,
  ],
  [
    "create_relation",
    "",
    /two distinct live entities in the selected space.*Evidence is required/,
  ],
  [
    "create_relation",
    "evidence",
    /REQUIRED: 1-8 distinct active memory ids from the selected space/,
  ],
  ["create_relation", "properties", /Non-empty properties are refused in an exact space/],
  ["supersede_relation", "", /selected space.*Keep its type and endpoints/],
  ["supersede_relation", "relation_type", /Same qualified type as the old relation/],
  [
    "supersede_relation",
    "evidence",
    /Up to 8 distinct active memory ids.*Omission supplies no evidence/,
  ],
  [
    "supersede_relation",
    "properties",
    /Non-empty properties are refused in an exact space/,
  ],
  ["delete_relation", "", /selected space so current traversals stop following it/],
  ["whoami", "", /effective namespace, space, and permissions/],
  [
    "capabilities",
    "",
    /extractor tiers, reranking, schema namespaces, and vector dimension/,
  ],
  ["llm_credential_status", "", /namespace credential.*not found/],
  [
    "llm_credential_status",
    "defaults",
    /deployment defaults per provider, even before registration/,
  ],
  ["verify_llm_credential", "", /namespace credential.*llm_credential.missing/],
] as const;

function expectDescriptions(
  tools: Awaited<ReturnType<typeof discover>>,
  cases: readonly (readonly [string, string, RegExp])[],
) {
  for (const [name, field, pattern] of cases) {
    const tool = tools.get(name);
    const properties = tool?.inputSchema.properties as
      | Record<string, { description?: string }>
      | undefined;
    const description = field ? properties?.[field]?.description : tool?.description;
    expect(description ?? "", field ? `${name}.${field}` : name).toMatch(pattern);
  }
}

it.each([false, true])(
  "publishes shared graph and identity guidance with local environment access %s",
  async (readsLocalEnvironment) => {
    expectDescriptions(await discover(readsLocalEnvironment), sharedDescriptions);
  },
);

it("publishes the namespace credential write guidance on stdio only", async () => {
  const [http, stdio] = await Promise.all([discover(false), discover(true)]);
  expect(http.has("put_llm_credential")).toBe(false);
  expect(http.has("delete_llm_credential")).toBe(false);
  expectDescriptions(stdio, [
    [
      "put_llm_credential",
      "",
      /Verify and install a namespace credential for LLM derivation.*replaces the existing credential/,
    ],
    [
      "put_llm_credential",
      "model",
      /LLM derivation.*llm_credential_status with defaults: true/,
    ],
    [
      "delete_llm_credential",
      "",
      /namespace credential used for LLM derivation.*whether a credential was deleted/,
    ],
  ]);
});
