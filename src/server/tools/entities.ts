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
import { cursor, endUserSubject, includeTombstoned, listPage } from "../schema.js";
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
        "Declare an entity you will query across (person, service, repo). " +
        "An existing name returns the existing entity's id, as resolve_entity would.",
      inputSchema: {
        entity_type_id: z.number().int().min(1).describe("From list_entity_types."),
        canonical_name: z.string().min(1),
        aliases: z
          .array(z.string().min(1))
          .optional()
          .describe("Other names people use for it."),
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
        "Entity types by name, with the numeric `entity_type_id` other tools take.",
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
      description: "Page through the entities of one type, by name.",
      inputSchema: {
        entity_type_id: z.number().int().min(1),
        limit: z.number().int().min(1).max(1000).optional(),
        cursor: cursor.optional(),
        prefix: z.string().min(1).optional().describe("Canonical-name prefix."),
        mention_count_min: z.number().int().nonnegative().optional(),
        include_tombstoned: includeTombstoned.optional(),
        include_merged: z
          .boolean()
          .optional()
          .describe("Add entities merged into another."),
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
        "Find an entity by exact name or alias (case-insensitive). " +
        "`resolved`; `ambiguous`: see `candidate_ids` and narrow with " +
        "type_hint, do not treat it as a miss; `not_found`; `created`.",
      inputSchema: {
        candidate_name: z.string().min(1),
        resolution_context: z
          .string()
          .min(1)
          .optional()
          .describe('Which one is meant: "the Priya on the billing team".'),
        type_hint: z
          .number()
          .int()
          .positive()
          .optional()
          .describe("Entity type to search."),
        allow_create: z
          .boolean()
          .optional()
          .describe(
            "Create on a miss; type_hint is required for that. Refused on a " +
              "created space. Prefer create_entity.",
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
      description: "One entity by id: names, type, attributes.",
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
      description: 'Walk out from an entity along its relations: "what depends on this".',
      inputSchema: {
        entity_id: z.string().min(1),
        direction: z.enum(["outgoing", "incoming", "both"]).optional(),
        relation_types: z
          .array(z.string().min(1))
          .optional()
          .describe("`namespace:name` types to follow; omitted follows all."),
        max_depth: z.number().int().min(1).max(5).optional().describe("Default 3."),
        max_nodes: z.number().int().min(1).max(1000).optional().describe("Default 100."),
        include_superseded: z
          .boolean()
          .optional()
          .describe(
            "Also follow superseded edges; at most one path per target, so " +
              "use entity_relations to see both.",
          ),
      },
    },
    async (
      backend,
      { entity_id, direction, relation_types, max_depth, max_nodes, include_superseded },
    ) => {
      try {
        return ok(
          await backend.traverseEntity(entity_id, {
            direction,
            relation_types,
            max_depth,
            max_nodes,
            include_superseded,
          }),
        );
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
      description: "The relations on one entity, without walking further.",
      inputSchema: {
        entity_id: z.string().min(1),
        limit: z.number().int().min(1).max(1000).optional(),
        cursor: cursor.optional(),
        direction: z
          .enum(["from", "to"])
          .optional()
          .describe("`from` (default): it is the source; `to`: the target."),
        relation_type: z.string().min(1).optional().describe("A `namespace:name` type."),
        include_superseded: z.boolean().optional(),
        include_tombstoned: includeTombstoned.optional(),
        detail,
      },
    },
    async (
      backend,
      {
        entity_id,
        limit,
        cursor,
        direction,
        relation_type,
        include_superseded,
        include_tombstoned,
        detail,
      },
    ) => {
      try {
        const listed = await backend.entityRelations(entity_id, {
          limit,
          cursor,
          direction,
          relation_type,
          include_superseded,
          include_tombstoned,
        });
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
        "Replace an entity's name, aliases and attributes WHOLESALE; for a " +
        "name alone, rename_entity. Refused on a created space.",
      inputSchema: {
        entity_id: z.string().min(1),
        canonical_name: z.string().min(1),
        aliases: z
          .array(z.string())
          .optional()
          .describe("The COMPLETE list; omitted clears it."),
        attributes: z
          .string()
          .optional()
          .describe("Lowercase hex blob; omitted clears it."),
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
        "Give an entity a new canonical name, keeping the old one as an " +
        "alias (update_entity would drop it). Refused on a created space.",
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
        "Fold a duplicate entity into another, on clear evidence only. " +
        "Refused on a created space.",
      inputSchema: {
        survivor_entity_id: z.string().min(1).describe("The entity that remains."),
        merged_entity_id: z.string().min(1).describe("The entity folded into it."),
        confidence: z.number().min(0).max(1).optional(),
        reason: z.string().optional().describe("Kept in the merge audit record."),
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
        "Undo merge_entities. Pass the absorbed entity's id, not the " +
        "survivor's. Refused on a created space.",
      inputSchema: {
        entity_id: z.string().min(1).describe("The entity merged away."),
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
      description: "Tombstone an entity. Refused on a created space.",
      inputSchema: {
        entity_id: z.string().min(1),
        reason: z.string().optional().describe("Kept on the tombstone record."),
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
