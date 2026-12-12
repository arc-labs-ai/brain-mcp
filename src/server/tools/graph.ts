/**
 * Typed edges between memories, and reading the graph they form.
 *
 * Registered onto a server built in `../index.ts`; see that file for why the
 * surface is shaped this way and which operations are deliberately absent.
 */

import { z } from "zod";
import type { BrainBackend } from "../../backend/index.js";
import { fail, ok } from "../result.js";
import { cursor, includeTombstoned } from "../schema.js";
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

const memoryEdgeKindDescription = "Bare kind, not `brain:caused`; read source → target.";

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
      description: "Connect two memories with a typed edge; `unlink` removes it.",
      inputSchema: {
        source: z.string().min(1).describe("Source memory id."),
        target: z.string().min(1).describe("Target memory id."),
        kind: memoryEdgeKind.describe(memoryEdgeKindDescription),
        weight: z
          .number()
          .min(-1)
          .max(1)
          .optional()
          .describe("Default 1. 0..1, except `contradicts` takes -1..1."),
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
      description: "Remove a typed edge between two memories.",
      inputSchema: {
        source: z.string().min(1).describe("Source memory id."),
        target: z.string().min(1).describe("Target memory id."),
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
      description: "A page of the entity graph: entities and their relations.",
      inputSchema: {
        limit: z
          .number()
          .int()
          .min(1)
          .max(500)
          .optional()
          .describe("Scan budget (default 200), not a row count; follow `next_cursor`."),
        cursor: cursor.optional(),
        include_statements: z
          .boolean()
          .optional()
          .describe("Add literal-valued statement nodes."),
        include_memories: z
          .boolean()
          .optional()
          .describe("Add source memories and their `mentions` edges."),
        include_memory_edges: z
          .boolean()
          .optional()
          .describe("Add memory-to-memory edges; needs include_memories."),
        include_tombstoned: includeTombstoned.optional(),
      },
    },
    async (
      backend,
      {
        limit,
        cursor,
        include_statements,
        include_memories,
        include_memory_edges,
        include_tombstoned,
      },
    ) => {
      try {
        return ok(
          await backend.graph({
            limit,
            cursor,
            include_statements,
            include_memories,
            include_memory_edges,
            include_tombstoned,
          }),
        );
      } catch (err) {
        return fail(err);
      }
    },
  ),
];
