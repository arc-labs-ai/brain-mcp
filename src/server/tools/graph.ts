/**
 * Typed edges between memories, and reading the graph they form.
 *
 * Registered onto a server built in `../index.ts`; see that file for why the
 * surface is shaped this way and which operations are deliberately absent.
 */

import { z } from "zod";
import type { BrainBackend } from "../../backend/index.js";
import { fail, ok } from "../result.js";
import { cursor, includeTombstoned, unixNanos } from "../schema.js";
import { type ToolDefinition, defineTool } from "../surface.js";

const memoryEdgeKinds = [
  "caused",
  "followed_by",
  "derived_from",
  "similar_to",
  "contradicts",
  "supports",
  "references",
  "part_of",
] as const;

const memoryEdgeKind = z.preprocess(
  (value) => (typeof value === "string" ? value.toLowerCase() : value),
  z.enum(memoryEdgeKinds),
);

const memoryEdgeKindDescription =
  "Bare kind. similar_to and contradicts are symmetric. Others go source to target.";

export const graphTools: readonly ToolDefinition[] = [
  defineTool(
    "link",
    {
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
      },
      title: "Link memories",
      description:
        "Create or replace a typed edge for two distinct live memories in the selected space.",
      inputSchema: {
        source: z.string().min(1).describe("Source id."),
        target: z.string().min(1).describe("Target id."),
        kind: memoryEdgeKind.describe(memoryEdgeKindDescription),
        weight: z
          .number()
          .min(-1)
          .max(1)
          .optional()
          .describe("Default 1. 0..1 (`contradicts`: -1..1)."),
      },
    },
    async (backend, { source, target, kind, weight }) => {
      try {
        return ok(await backend.link(source, target, kind, weight));
      } catch (err) {
        return fail(err);
      }
    },
  ),
  defineTool(
    "unlink",
    {
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
      },
      title: "Unlink memories",
      description:
        "Remove a typed edge between distinct memories in the selected space. Missing edge: removed: false.",
      inputSchema: {
        source: z.string().min(1).describe("Source id."),
        target: z.string().min(1).describe("Target id."),
        kind: memoryEdgeKind.describe(memoryEdgeKindDescription),
      },
    },
    async (backend, { source, target, kind }) => {
      try {
        return ok(await backend.unlink(source, target, kind));
      } catch (err) {
        return fail(err);
      }
    },
  ),
  defineTool(
    "graph",
    {
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
      title: "Read the graph",
      description:
        "Export one graph page from the selected space. Follow next_cursor until absent, even after a short or empty page.",
      inputSchema: {
        limit: z
          .number()
          .int()
          .min(1)
          .max(500)
          .optional()
          .describe("Scan budget (default 200), not a row count."),
        cursor: cursor.optional(),
        include_statements: z
          .boolean()
          .optional()
          .describe("Add literal-valued statement nodes."),
        include_memories: z
          .boolean()
          .optional()
          .describe("Add source memories and `mentions` edges."),
        include_memory_edges: z
          .boolean()
          .optional()
          .describe(
            "Add memory-to-memory edges. Refused unless include_memories is true.",
          ),
        include_tombstoned: includeTombstoned.optional(),
        as_of_unix_nanos: unixNanos
          .optional()
          .describe("Relations and statements valid then."),
      },
    },
    async (backend, options) => {
      try {
        return ok(await backend.graph(options));
      } catch (err) {
        return fail(err);
      }
    },
  ),
];
