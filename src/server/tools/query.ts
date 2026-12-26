/**
 * Query introspection: what Brain WOULD do, and what it actually did.
 *
 * Two tools rather than one with a flag, because the difference is whether
 * work is done. `explain_query` plans and returns an estimate; `trace_query`
 * runs the query and reports measured latency stage by stage. A single tool
 * with a `run: bool` would make that the easiest detail to miss.
 *
 * Registered onto a server built in `../index.ts`.
 */

import { z } from "zod";
import type { BrainBackend } from "../../backend/index.js";
import { fail, ok } from "../result.js";
import { includeTombstoned, unixNanos } from "../schema.js";
import { type ToolDefinition, defineTool } from "../surface.js";

/**
 * The query shape both tools take.
 *
 * Shared because the whole point of the pair is that they answer the same
 * question about the SAME query — a filter available to one and not the other
 * would make the plan you explained a different plan from the one you traced.
 */
const queryFields = {
  entity_anchor: z
    .string()
    .min(1)
    .optional()
    .describe("Entity UUID. In explain_query, its presence enables graph planning."),
  kinds: z
    .array(z.enum(["fact", "preference", "event", "attribute", "relation", "directive"]))
    .optional(),
  predicates: z.array(z.string().min(1)).optional(),
  sessions: z
    .array(z.number().int().nonnegative())
    .optional()
    .describe("At most 1,024 session IDs."),
  time_range: z
    .object({
      from_unix_ms: z.number().int().nonnegative().optional(),
      to_unix_ms: z.number().int().nonnegative().optional(),
    })
    .optional()
    .describe("Event window (Unix ms)."),
  as_of_record_time_unix_nanos: unixNanos
    .optional()
    .describe("Record time (Unix ns). Refused by explain_query."),
  confidence_min: z.number().min(0).max(1).optional(),
  include_tombstoned: includeTombstoned.optional(),
  include_superseded: z.boolean().optional(),
  limit: z.number().int().min(1).optional().describe("Defaults to 50."),
  retrievers: z
    .array(z.enum(["auto", "semantic", "lexical", "graph"]))
    .optional()
    .describe("explain_query requires automatic selection (omit or pass [auto])."),
  fusion: z
    .object({
      k: z.number().int().min(1),
      semantic_weight: z.number(),
      lexical_weight: z.number(),
      graph_weight: z.number(),
    })
    .optional()
    .describe(
      "All-or-nothing: a partial object is refused. explain_query refuses every fusion override.",
    ),
};

export const queryTools: readonly ToolDefinition[] = [
  defineTool(
    "explain_query",
    {
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
      title: "Explain query",
      description:
        "Estimate the cost of passage retrieval in one existing space. " +
        "Plans with automatic retriever selection. Omit kinds, predicates, time_range, " +
        "as_of_record_time_unix_nanos, confidence_min and fusion. Keep include_tombstoned and include_superseded off.",
      inputSchema: {
        text: z.string().min(1),
        ...queryFields,
      },
    },
    async (backend, { text, ...opts }) => {
      try {
        return ok(await backend.explainQuery(text, opts));
      } catch (err) {
        return fail(err);
      }
    },
  ),
  defineTool(
    "trace_query",
    {
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
      title: "Trace query",
      description:
        "Get measured query stage costs. Brain requires a space and refuses query tracing on an exact space. " +
        "Plan with `explain_query` or use `recall` with `include_trace`.",
      inputSchema: {
        text: z.string().min(1),
        ...queryFields,
      },
    },
    async (backend, { text, ...opts }) => {
      try {
        return ok(await backend.traceQuery(text, opts));
      } catch (err) {
        return fail(err);
      }
    },
  ),
];
