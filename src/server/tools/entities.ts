/**
 * Creating, finding and walking out from entities.
 *
 * Registered onto a server built in `../index.ts`; see that file for why the
 * surface is shaped this way and which operations are deliberately absent.
 */

import { z } from "zod";
import type { BrainBackend } from "../../backend/index.js";
import { detail, entity, page, relation, shaped } from "../brief.js";
import { fail, ok } from "../result.js";
import {
  cursor,
  endUserSubject,
  includeTombstoned,
  listPage,
  unixNanos,
} from "../schema.js";
import { type ToolDefinition, defineTool } from "../surface.js";

export const entityTools: readonly ToolDefinition[] = [
  defineTool(
    "create_entity",
    {
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
      },
      title: "Create entity",
      description:
        "Create a declared entity in the selected space. A held canonical name returns the existing entity's id and records the supplied spellings. For read-only lookup use resolve_entity.",
      inputSchema: {
        entity_type_id: z.number().int().min(1).describe("From list_entity_types."),
        canonical_name: z.string().min(1),
        aliases: z
          .array(z.string().min(1))
          .optional()
          .describe(
            "Up to 8 nonblank aliases, ≤256 bytes each. Deduplicated after normalization.",
          ),
        subject: endUserSubject.optional(),
      },
    },
    async (backend, { entity_type_id, canonical_name, aliases, subject }) => {
      try {
        return ok(
          await backend.createEntity(entity_type_id, canonical_name, aliases, subject),
        );
      } catch (err) {
        return fail(err);
      }
    },
  ),
  defineTool(
    "list_entity_types",
    {
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
      title: "List entity types",
      description:
        "List entity types in the selected space by qualified name, with numeric ids. Default 50, max 200. Use `meta.next_cursor`.",
      inputSchema: listPage,
    },
    async (backend, { limit, cursor }) => {
      try {
        return ok(await backend.listEntityTypes({ limit, cursor }));
      } catch (err) {
        return fail(err);
      }
    },
  ),
  defineTool(
    "list_entities",
    {
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
      title: "List entities",
      description:
        "List one type in the selected space in id order. Default 100. Follow cursor.",
      inputSchema: {
        entity_type_id: z.number().int().min(1),
        limit: z.number().int().min(1).max(1000).optional(),
        cursor: cursor.optional(),
        prefix: z
          .string()
          .min(1)
          .optional()
          .describe("Normalized canonical-name prefix. For aliases use resolve_entity."),
        mention_count_min: z.number().int().nonnegative().optional(),
        include_tombstoned: includeTombstoned.optional(),
        include_merged: z.boolean().optional().describe("Include merged entities."),
        detail,
      },
    },
    async (
      backend,
      {
        entity_type_id,
        limit,
        cursor,
        prefix,
        mention_count_min,
        include_tombstoned,
        include_merged,
        detail,
      },
    ) => {
      try {
        const listed = await backend.listEntities(entity_type_id, {
          limit,
          cursor,
          prefix,
          mention_count_min,
          include_tombstoned,
          include_merged,
        });
        return shaped(detail, listed, (v) => page(v, "entities", entity));
      } catch (err) {
        return fail(err);
      }
    },
  ),
  defineTool(
    "resolve_entity",
    {
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
      title: "Resolve entity",
      description:
        "Resolve in the selected space. Exact canonical names take precedence over aliases. `resolved`, `not_found`, or `ambiguous`: narrow `candidate_ids` with type_hint, do not treat it as a miss. Use create_entity to write.",
      inputSchema: {
        candidate_name: z.string().min(1),
        resolution_context: z
          .string()
          .min(1)
          .optional()
          .describe(
            "For embedding lookup after a typed miss. Uses first 100 characters.",
          ),
        type_hint: z
          .number()
          .int()
          .positive()
          .optional()
          .describe(
            "One type, then fuzzy candidates on miss. Omit for exact names across types.",
          ),
        allow_create: z
          .boolean()
          .optional()
          .describe(
            "True is refused in an exact space, even on a match. Use create_entity.",
          ),
      },
    },
    async (backend, { candidate_name, resolution_context, type_hint, allow_create }) => {
      try {
        return ok(
          await backend.resolveEntity(candidate_name, {
            resolution_context,
            type_hint,
            allow_create,
          }),
        );
      } catch (err) {
        return fail(err);
      }
    },
  ),
  defineTool(
    "get_entity",
    {
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
      title: "Get entity",
      description:
        "Read by id in the selected space. A merged id resolves to the surviving entity.",
      inputSchema: {
        entity_id: z.string().min(1),
        detail,
      },
    },
    async (backend, { entity_id, detail }) => {
      try {
        return shaped(detail, await backend.getEntity(entity_id), entity);
      } catch (err) {
        return fail(err);
      }
    },
  ),
  defineTool(
    "traverse_entity",
    {
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
      title: "Traverse from entity",
      description: "Walk relations in the selected space, at most one path per target.",
      inputSchema: {
        entity_id: z.string().min(1),
        direction: z.enum(["outgoing", "incoming", "both"]).optional(),
        relation_types: z
          .array(z.string().min(1))
          .optional()
          .describe("`namespace:name` types. Omit for all."),
        max_depth: z.number().int().min(1).max(5).optional().describe("Default 3."),
        max_nodes: z.number().int().min(1).max(1000).optional().describe("Default 100."),
        as_of_unix_nanos: unixNanos.optional().describe("Follow relations valid then."),
        include_qualified: z
          .boolean()
          .optional()
          .describe("Allow any polarity or modality."),
        include_superseded: z
          .boolean()
          .optional()
          .describe(
            "Follow superseded edges too, at most one path per target. Use entity_relations for both versions.",
          ),
      },
    },
    async (backend, { entity_id, ...options }) => {
      try {
        return ok(await backend.traverseEntity(entity_id, options));
      } catch (err) {
        return fail(err);
      }
    },
  ),
  defineTool(
    "entity_relations",
    {
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
      title: "Entity relations",
      description:
        "List direct relations in the selected space. Default 100. Follow cursor.",
      inputSchema: {
        entity_id: z.string().min(1),
        limit: z.number().int().min(1).max(1000).optional(),
        cursor: cursor.optional(),
        direction: z
          .enum(["from", "to"])
          .optional()
          .describe("`from` (default) = source, `to` = target."),
        relation_type: z.string().min(1).optional().describe("`namespace:name`."),
        as_of_unix_nanos: unixNanos.optional().describe("Relations valid then."),
        include_superseded: z.boolean().optional(),
        include_tombstoned: includeTombstoned.optional(),
        detail,
      },
    },
    async (backend, { entity_id, detail, ...options }) => {
      try {
        const listed = await backend.entityRelations(entity_id, options);
        return shaped(detail, listed, (v) => page(v, "relations", relation));
      } catch (err) {
        return fail(err);
      }
    },
  ),
  // --- lifecycle ---------------------------------------------------------
  //
  // Extraction produces duplicates; a duplicate that cannot be folded in is a
  // permanent split in everything that traverses the graph. These are the
  // tools that let an agent clean up after itself.

  defineTool(
    "update_entity",
    {
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
      },
      title: "Update entity",
      description:
        "Record spellings and set attributes in the selected space. This replaces existing attributes even on omission. Use rename_entity for canonical identity.",
      inputSchema: {
        entity_id: z.string().min(1),
        canonical_name: z.string().min(1),
        aliases: z
          .array(z.string())
          .optional()
          .describe(
            "Add up to 7 aliases. Use distinct spellings after normalization, including canonical_name. Existing aliases remain.",
          ),
        attributes: z
          .string()
          .optional()
          .describe("Lowercase hex, ≤16 KiB. Omission sends an empty blob."),
      },
    },
    async (backend, { entity_id, canonical_name, aliases, attributes }) => {
      try {
        return ok(
          await backend.updateEntity(entity_id, canonical_name, { aliases, attributes }),
        );
      } catch (err) {
        return fail(err);
      }
    },
  ),
  defineTool(
    "rename_entity",
    {
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
      },
      title: "Rename entity",
      description:
        "Set the canonical name, keeping the old one as an alias, in the selected space. Use update_entity for spellings or attributes.",
      inputSchema: {
        entity_id: z.string().min(1),
        new_canonical_name: z.string().min(1),
      },
    },
    async (backend, { entity_id, new_canonical_name }) => {
      try {
        return ok(await backend.renameEntity(entity_id, new_canonical_name));
      } catch (err) {
        return fail(err);
      }
    },
  ),
  defineTool(
    "merge_entities",
    {
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
      },
      title: "Merge entities",
      description:
        "Fold a duplicate into a distinct surviving entity in the same space. Returns the undo grace period.",
      inputSchema: {
        survivor_entity_id: z.string().min(1).describe("Retained id."),
        merged_entity_id: z.string().min(1).describe("Absorbed id."),
        confidence: z.number().min(0).max(1).optional(),
        reason: z.string().optional().describe("Merge audit reason."),
      },
    },
    async (backend, { survivor_entity_id, merged_entity_id, confidence, reason }) => {
      try {
        return ok(
          await backend.mergeEntities(survivor_entity_id, merged_entity_id, {
            confidence,
            reason,
          }),
        );
      } catch (err) {
        return fail(err);
      }
    },
  ),
  defineTool(
    "unmerge_entity",
    {
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
      },
      title: "Unmerge entity",
      description:
        "Undo a merge in the selected space within its grace period. Pass the absorbed entity's id.",
      inputSchema: {
        entity_id: z.string().min(1).describe("Absorbed id."),
      },
    },
    async (backend, { entity_id }) => {
      try {
        return ok(await backend.unmergeEntity(entity_id));
      } catch (err) {
        return fail(err);
      }
    },
  ),
  defineTool(
    "delete_entity",
    {
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
      },
      title: "Delete entity",
      description:
        "Tombstone an entity in the selected space, removing it from name resolution.",
      inputSchema: {
        entity_id: z.string().min(1),
        reason: z.string().optional().describe("Tombstone reason."),
      },
    },
    async (backend, { entity_id, reason }) => {
      try {
        return ok(await backend.deleteEntity(entity_id, reason));
      } catch (err) {
        return fail(err);
      }
    },
  ),
];
