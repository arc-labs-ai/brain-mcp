import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { expect, it } from "vitest";
import { BrainBackend } from "../../src/backend/index.js";
import { buildServer } from "../../src/server/index.js";

it.each([false, true])(
  "publishes memory and query guidance (stdio: %s)",
  async (readsLocalEnvironment) => {
    const server = buildServer(
      new BrainBackend(
        {
          backendUrl: "http://127.0.0.1:9",
          port: 0,
          host: "127.0.0.1",
          requestTimeoutMs: 1000,
        },
        "test-key",
      ),
      { readsLocalEnvironment },
    );
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "description-test", version: "0" });
    try {
      await server.connect(serverTransport);
      await client.connect(clientTransport);
      const { tools } = await client.listTools();
      const byName = new Map(tools.map((tool) => [tool.name, tool]));
      const descriptions = {
        remember: [
          "one existing space",
          "near-duplicate check",
          "soft-forgotten",
          "`replace_failed`",
        ],
        recall: [
          "one existing space",
          "up to 20 results",
          "results were cut short",
          "`evidence_complete: false`",
        ],
        forget: ["Soft-delete", "selected space", "by default"],
        list_memories: ["one existing space", "creation order", "`meta.next_cursor`"],
        inspect_memory: [
          "selected space",
          "only its own options",
          "paging requires `trace: true`",
        ],
        memory_lifecycle: [
          "selected space",
          "Hard-forgotten memories cannot be restored",
        ],
        list_speakers: [
          "current memories",
          "one existing space",
          "`meta.next_cursor`",
          "Filter by `speaker`",
        ],
        memory_feedback: [
          "1 to 64 distinct",
          "selected space",
          "`unknown` and unrecorded",
          "Foreign namespace ids are refused",
        ],
        materialize_directives: [
          "selected space's current textual preferences",
          "Omit `sessions`",
        ],
        encode_vector: [
          "Refused on a created space",
          "without a space fail with space required",
        ],
        plan: ["one existing space"],
        reason: ["one existing space"],
        explain_query: [
          "one existing space",
          "automatic retriever selection",
          "Omit kinds, predicates, time_range",
          "as_of_record_time_unix_nanos, confidence_min and fusion",
          "include_tombstoned and include_superseded off",
        ],
        trace_query: [
          "measured query stage costs",
          "requires a space and refuses query tracing on an exact space",
          "`recall` with `include_trace`",
        ],
      };
      for (const [name, phrases] of Object.entries(descriptions)) {
        for (const phrase of phrases) {
          expect(byName.get(name)?.description, name).toContain(phrase);
        }
      }

      const fields = (name: string) => byName.get(name)?.inputSchema.properties;
      expect(fields("recall")).toBeDefined();
      expect(fields("recall")).not.toHaveProperty("scope");
      expect(byName.get("recall")?.description).not.toMatch(/\bscope\b/i);

      const parameters = [
        ["remember", "content", "262,144 UTF-16 code units"],
        ["remember", "replaces", "1 to 20 memory ids"],
        ["remember", "force", "A supplied creator or content over 2,000"],
        ["recall", "max_results", "up to 1,000 results"],
        ["recall", "max_results", "defaults to 10"],
        ["recall", "include_graph", "detail: full"],
        ["recall", "time_window", "Boost said-at matches"],
        ["recall", "time_window", "reference instant alone"],
        ["forget", "hard", "Hard forget is irreversible"],
        ["list_memories", "limit", "Defaults to 50"],
        ["list_memories", "dir", "asc is oldest first"],
        ["list_memories", "ingested_from", "at or before ingested_to"],
        ["inspect_memory", "limit", "History, related and similar take 1 to 100"],
        ["inspect_memory", "section_limit", "1 to 200. Defaults to 50"],
        ["materialize_directives", "sessions", "refuses nonempty session filters"],
        ["materialize_directives", "top_k", "Defaults to 20"],
        ["materialize_directives", "categories", "32 entries of 1 to 64 UTF-8 bytes"],
        ["plan", "max_steps", "Defaults to 8. The engine can impose a lower cap"],
        [
          "plan",
          "max_branches",
          "Defaults to 32. Values above the engine cap are refused",
        ],
        ["plan", "max_wall_time_ms", "Defaults to 5,000"],
        [
          "reason",
          "depth",
          "Defaults to 3. Values above the engine traversal cap are refused",
        ],
        ["reason", "confidence_threshold", "Defaults to 0.5"],
        [
          "reason",
          "max_inferences",
          "Defaults to 10. Values above the engine result cap are refused",
        ],
        ["reason", "budget_wall_time_ms", "Defaults to 5,000"],
      ];
      for (const name of ["explain_query", "trace_query"]) {
        parameters.push(
          [name, "entity_anchor", "its presence enables graph planning"],
          [name, "sessions", "At most 1,024"],
          [name, "as_of_record_time_unix_nanos", "Refused by explain_query"],
          [name, "limit", "Defaults to 50"],
          [name, "retrievers", "explain_query requires automatic selection"],
          [name, "fusion", "explain_query refuses every fusion override"],
        );
      }
      for (const [name, field, phrase] of parameters) {
        expect(fields(name)?.[field], `${name}.${field}`).toMatchObject({
          description: expect.stringContaining(phrase),
        });
      }
      expect(fields("recall")?.time_window).toMatchObject({
        properties: {
          reference_unix_nanos: {
            description: expect.stringContaining(
              "dates in the question that omit the year",
            ),
          },
        },
      });
    } finally {
      await client.close();
      await server.close();
    }
  },
);
