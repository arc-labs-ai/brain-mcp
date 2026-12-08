/**
 * Creating, finding and walking out from entities.
 *
 * Registered onto a server built in `../index.ts`; see that file for why the
 * surface is shaped this way and which operations are deliberately absent.
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { BrainBackend } from "../../backend/index.js";
import { fail, ok } from "../result.js";
import { cursor, endUserSubject, includeTombstoned } from "../schema.js";

export function registerEntitiesTools(server: McpServer, backend: BrainBackend): void {
  server.registerTool(
    "create_entity",
    {
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
      },
      title: "Create entity",
      description:
        "Declare an entity of a type the workspace already knows (see " +
        "`get_schema` — an undeclared type is rejected, not invented). " +
        "Creating a name that already exists returns the existing entity's " +
        "id rather than a conflict or a duplicate; `resolve_entity` finds it " +
        "by an alias as well. Build " +
        "entities when the domain has objects you will QUERY ACROSS — people, " +
        "services, repositories. For loose prose, `remember` already extracts " +
        "what it can.",
      inputSchema: {
        entity_type_id: z.number().int().min(1).describe("Declared entity type id."),
        canonical_name: z.string().min(1).describe("Canonical name for the entity."),
        aliases: z
          .array(z.string().min(1))
          .optional()
          .describe(
            "Other surface forms that mean this same thing, so `resolve_entity` " +
              "finds it by any of them. Supplying them at creation avoids the " +
              "duplicate that gets created later under the other name.",
          ),
        subject: endUserSubject.optional(),
      },
    },
    async ({ entity_type_id, canonical_name, aliases, subject }) => {
      try {
        return ok(
          await backend.createEntity(entity_type_id, canonical_name, aliases, subject),
        );
      } catch (err) {
        return fail(err);
      }
    },
  );
  server.registerTool(
    "list_entity_types",
    {
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
      title: "List entity types",
      description:
        "The entity types this workspace can use, each with the numeric " +
        "`entity_type_id` that `create_entity` and `list_entities` require. " +
        "Read this FIRST when you have a type name rather than a number: a " +
        "recalled memory reports a type as `namespace:Name`, and nothing " +
        "else maps that back to the id. Covers the built-ins, the types the " +
        "workspace declared, and the ones extraction coined — `declared` " +
        "tells them apart.",
      inputSchema: {},
    },
    async () => {
      try {
        return ok(await backend.listEntityTypes());
      } catch (err) {
        return fail(err);
      }
    },
  );
  server.registerTool(
    "list_entities",
    {
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
      title: "List entities",
      description:
        "Entities of one type. The type is required — listing across every type " +
        "is refused rather than silently paged.",
      inputSchema: {
        entity_type_id: z.number().int().min(1).describe("Entity type to list."),
        limit: z
          .number()
          .int()
          .min(1)
          .max(1000)
          .optional()
          .describe("Page size, 1-1000."),
        cursor: cursor.optional(),
        prefix: z
          .string()
          .min(1)
          .optional()
          .describe("Only entities whose canonical name starts with this."),
        mention_count_min: z
          .number()
          .int()
          .nonnegative()
          .optional()
          .describe(
            "Only entities mentioned at least this many times — the cheap way " +
              "to skip one-off extractions and see what the workspace is " +
              "actually about.",
          ),
        include_tombstoned: includeTombstoned.optional(),
        include_merged: z
          .boolean()
          .optional()
          .describe(
            "Include entities that were merged away into a survivor. Default " +
              "false. Useful when tracing where a duplicate went.",
          ),
      },
    },
    async ({
      entity_type_id,
      limit,
      cursor,
      prefix,
      mention_count_min,
      include_tombstoned,
      include_merged,
    }) => {
      try {
        return ok(
          await backend.listEntities(entity_type_id, {
            limit,
            cursor,
            prefix,
            mention_count_min,
            include_tombstoned,
            include_merged,
          }),
        );
      } catch (err) {
        return fail(err);
      }
    },
  );
  server.registerTool(
    "resolve_entity",
    {
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
      title: "Resolve entity",
      description:
        "Match a candidate name exactly, ignoring case and surrounding whitespace, " +
        "against the canonical name or recorded aliases. Matching is not fuzzy or " +
        "partial. `create_entity` with a name that already exists returns the " +
        "existing entity, so resolve first only to find it by an alias. Outcomes are `resolved` for one match, `ambiguous` when multiple " +
        "candidates match, `not_found` when none match, and `created` only when " +
        "`allow_create` is true. For `ambiguous`, use `candidate_ids` to " +
        "disambiguate, such as with `type_hint`; do not treat it as a miss. " +
        "`not_found` does not prove absence: use `list_entities` before creating. " +
        "Record the short forms people actually use as aliases.",
      inputSchema: {
        candidate_name: z.string().min(1).describe("The name or mention to resolve."),
        resolution_context: z
          .string()
          .min(1)
          .optional()
          .describe(
            "Free text that disambiguates WHICH one is meant when the name is " +
              'shared — "the Priya on the billing team".',
          ),
        type_hint: z
          .number()
          .int()
          .positive()
          .optional()
          .describe(
            "Resolve only within this entity type. Omitted resolves across " +
              "every declared type.",
          ),
        allow_create: z
          .boolean()
          .optional()
          .describe(
            "Mint the entity when nothing matches; refused on a created space, " +
              "where `create_entity` creates. type_hint is required for creation. " +
              "Without type_hint, the call returns not_found and creates nothing. " +
              "Default false — resolve is a read. " +
              "Prefer leaving this off and calling `create_entity` deliberately, " +
              "so an unintended near-miss does not silently become a second entity " +
              "for the same thing.",
          ),
      },
    },
    async ({ candidate_name, resolution_context, type_hint, allow_create }) => {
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
  );
  server.registerTool(
    "get_entity",
    {
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
      title: "Get entity",
      description: "One entity by id, with its canonical name, type and attributes.",
      inputSchema: {
        entity_id: z.string().min(1).describe("The entity id."),
      },
    },
    async ({ entity_id }) => {
      try {
        return ok(await backend.getEntity(entity_id));
      } catch (err) {
        return fail(err);
      }
    },
  );
  server.registerTool(
    "traverse_entity",
    {
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
      title: "Traverse from entity",
      description:
        'Walk outward from an entity along its relations — "what does this ' +
        'depend on", "who else touches this service". Use this rather than ' +
        "fetching entities one at a time and joining them yourself. For the " +
        "edges on a single entity without walking further, use " +
        "`entity_relations`.",
      inputSchema: {
        entity_id: z.string().min(1).describe("Entity to start from."),
        direction: z
          .enum(["outgoing", "incoming", "both"])
          .optional()
          .describe(
            "`outgoing` (default) follows edges this entity is the source of; " +
              "`incoming` follows edges pointing at it; `both` walks either way.",
          ),
        relation_types: z
          .array(z.string().min(1))
          .optional()
          .describe(
            "Only follow these relation types. Omitted follows every type — " +
              "narrow it when one kind of edge dominates the neighbourhood. " +
              "Each relation type is in `namespace:name` form — e.g. " +
              "`acme:works_at`, not `works_at`. A bare name is rejected.",
          ),
        max_depth: z
          .number()
          .int()
          .min(1)
          .max(5)
          .optional()
          .describe("Hops to walk. Default 3."),
        max_nodes: z
          .number()
          .int()
          .min(1)
          .max(1000)
          .optional()
          .describe("Cap on nodes visited. Default 100."),
        include_superseded: z
          .boolean()
          .optional()
          .describe(
            "Also follow superseded relations. The walk returns at most one " +
              "path per target, so a superseded edge and its replacement to " +
              "the same node collapse to one — possibly the superseded row. " +
              "Use `entity_relations` to see both. Default false.",
          ),
      },
    },
    async ({
      entity_id,
      direction,
      relation_types,
      max_depth,
      max_nodes,
      include_superseded,
    }) => {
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
  );
  server.registerTool(
    "entity_relations",
    {
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
      title: "Entity relations",
      description: "The relations attached to one entity, without walking further out.",
      inputSchema: {
        entity_id: z.string().min(1).describe("The entity id."),
        limit: z
          .number()
          .int()
          .min(1)
          .max(1000)
          .optional()
          .describe("Page size, 1-1000."),
        cursor: cursor.optional(),
        direction: z
          .enum(["from", "to"])
          .optional()
          .describe(
            "`from` (default) returns edges where this entity is the source; " +
              "`to` returns edges pointing at it.",
          ),
        relation_type: z
          .string()
          .min(1)
          .optional()
          .describe(
            "Only relations of this type. Omitted returns every type. The relation " +
              "type is in `namespace:name` form — e.g. `acme:works_at`, not " +
              "`works_at`. A bare name is rejected.",
          ),
        include_superseded: z
          .boolean()
          .optional()
          .describe("Include relations a later one replaced. Default false."),
        include_tombstoned: includeTombstoned.optional(),
      },
    },
    async ({
      entity_id,
      limit,
      cursor,
      direction,
      relation_type,
      include_superseded,
      include_tombstoned,
    }) => {
      try {
        return ok(
          await backend.entityRelations(entity_id, {
            limit,
            cursor,
            direction,
            relation_type,
            include_superseded,
            include_tombstoned,
          }),
        );
      } catch (err) {
        return fail(err);
      }
    },
  );
  // --- lifecycle ---------------------------------------------------------
  //
  // Extraction produces duplicates; a duplicate that cannot be folded in is a
  // permanent split in everything that traverses the graph. These are the
  // tools that let an agent clean up after itself.

  server.registerTool(
    "update_entity",
    {
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
      },
      title: "Update entity",
      description:
        "Replace an entity's name, aliases and attributes WHOLESALE — " +
        "anything you omit is dropped, so send every field you mean to keep. " +
        "When only the name changed, use `rename_entity` instead: it keeps " +
        "the old name as an alias, which is what lets `resolve_entity` still " +
        "find it by what people used to call it. " +
        "Refused on a created space, where the graph is written only by " +
        "extraction, `create_entity` and `create_relation`.",
      inputSchema: {
        entity_id: z.string().min(1).describe("The entity to update."),
        canonical_name: z.string().min(1).describe("The new canonical display name."),
        aliases: z
          .array(z.string())
          .optional()
          .describe("The COMPLETE alias list. Omitting it clears every alias."),
        attributes: z
          .string()
          .optional()
          .describe("The complete attribute blob, lowercase hex. Omitting it clears it."),
      },
    },
    async ({ entity_id, canonical_name, aliases, attributes }) => {
      try {
        return ok(
          await backend.updateEntity(entity_id, canonical_name, { aliases, attributes }),
        );
      } catch (err) {
        return fail(err);
      }
    },
  );
  server.registerTool(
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
        "alias. Use this rather than `update_entity` when only the name " +
        "changed — `update_entity` replaces wholesale and would drop the " +
        "alias, after which `resolve_entity` can no longer find it by its old " +
        "name. " +
        "Refused on a created space, where the graph is written only by " +
        "extraction, `create_entity` and `create_relation`.",
      inputSchema: {
        entity_id: z.string().min(1).describe("The entity to rename."),
        new_canonical_name: z.string().min(1).describe("The new canonical display name."),
      },
    },
    async ({ entity_id, new_canonical_name }) => {
      try {
        return ok(await backend.renameEntity(entity_id, new_canonical_name));
      } catch (err) {
        return fail(err);
      }
    },
  );
  server.registerTool(
    "merge_entities",
    {
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
      },
      title: "Merge entities",
      description:
        "Fold one entity into another when both describe the same thing — two " +
        "records for one person, a service under two names. Reversible with " +
        "`unmerge_entity`. Merge on clear evidence only: a merged graph reads " +
        "as settled fact to everything downstream, so when it is a guess, ask " +
        "first. " +
        "Refused on a created space, where the graph is written only by " +
        "extraction, `create_entity` and `create_relation`.",
      inputSchema: {
        survivor_entity_id: z.string().min(1).describe("The entity that remains."),
        merged_entity_id: z.string().min(1).describe("The entity folded into it."),
        confidence: z
          .number()
          .min(0)
          .max(1)
          .optional()
          .describe("How sure you are these are the same thing, 0..1."),
        reason: z.string().optional().describe("Why. Kept in the merge audit record."),
      },
    },
    async ({ survivor_entity_id, merged_entity_id, confidence, reason }) => {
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
  );
  server.registerTool(
    "unmerge_entity",
    {
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
      },
      title: "Unmerge entity",
      description:
        "Pull an entity back out of the survivor it was merged into — the " +
        "undo for merge_entities. Pass the id of the entity that was absorbed, " +
        "not the survivor. " +
        "Refused on a created space, where the graph is written only by " +
        "extraction, `create_entity` and `create_relation`.",
      inputSchema: {
        entity_id: z.string().min(1).describe("The entity that was merged away."),
      },
    },
    async ({ entity_id }) => {
      try {
        return ok(await backend.unmergeEntity(entity_id));
      } catch (err) {
        return fail(err);
      }
    },
  );
  server.registerTool(
    "delete_entity",
    {
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
      },
      title: "Delete entity",
      description:
        "Tombstone an entity so it stops appearing in listings and traversals. " +
        "Soft: rows that referenced it still refer to something that exists. If " +
        "the entity is a duplicate rather than a mistake, merge_entities keeps " +
        "its mentions instead of stranding them. " +
        "Refused on a created space, where the graph is written only by " +
        "extraction, `create_entity` and `create_relation`.",
      inputSchema: {
        entity_id: z.string().min(1).describe("The entity to tombstone."),
        reason: z.string().optional().describe("Why. Kept on the tombstone record."),
      },
    },
    async ({ entity_id, reason }) => {
      try {
        return ok(await backend.deleteEntity(entity_id, reason));
      } catch (err) {
        return fail(err);
      }
    },
  );
}
