/**
 * The extracted facts: statements and the relations between entities — reading
 * them, and writing them back.
 *
 * Authoring is here because a graph an agent can only read is a graph it
 * cannot correct. A created space accepts only the create tools; it refuses
 * every supersede, delete and retract.
 *
 * Registered onto a server built in `../index.ts`; see that file for why the
 * surface is shaped this way and which operations are deliberately absent.
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { BrainBackend } from "../../backend/index.js";
import { fail, ok } from "../result.js";
import {
  claimEvidence,
  cursor,
  endUserSubject,
  includeTombstoned,
  unixNanos,
} from "../schema.js";

/**
 * A statement's object, in the tagged shape the contract uses on both sides.
 *
 * The id forms differ and the difference is not cosmetic: entity and statement
 * ids are UUIDs, a MEMORY id is a 128-bit decimal string. A memory id written
 * as a UUID looks right and cannot be fed back into `inspect_memory`, `link`
 * or a recall's memory refs.
 */
const statementObject = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("entity"),
    id: z.string().min(1).describe("Entity id (UUID)."),
  }),
  z.object({
    kind: z.literal("memory"),
    id: z.string().min(1).describe("Memory id — a 128-bit DECIMAL string, not a UUID."),
  }),
  z.object({
    kind: z.literal("statement"),
    id: z.string().min(1).describe("Statement id (UUID)."),
  }),
  z.object({
    kind: z.literal("value"),
    value: z.discriminatedUnion("type", [
      z.object({ type: z.literal("text"), value: z.string() }),
      z.object({ type: z.literal("integer"), value: z.number().int() }),
      z.object({ type: z.literal("float"), value: z.number() }),
      z.object({ type: z.literal("bool"), value: z.boolean() }),
      z.object({
        type: z.literal("unix_nanos"),
        value: unixNanos.describe("ISO-8601 instant or unix nanoseconds."),
      }),
      z.object({
        type: z.literal("blob"),
        value: z.array(z.number().int().min(0).max(255)),
      }),
    ]),
  }),
]);

/** The fields a claim is made of. Shared by create and supersede, because the
 *  supersede body is a whole replacement statement rather than a patch. */
const statementFields = {
  kind: z
    .enum(["fact", "preference", "event", "attribute", "relation", "directive"])
    .describe("What sort of claim this is."),
  subject: z.string().min(1).describe("The subject entity id (UUID)."),
  predicate: z
    .string()
    .min(1)
    .describe(
      "The predicate, in `namespace:name` form — e.g. `acme:prefers`, not " +
        "`prefers`. A bare name is rejected. Use whoami to find your namespace " +
        "and get_schema for what is declared in it.",
    ),
  object: statementObject.describe("What the claim is about."),
  confidence: z.number().min(0).max(1).optional().describe("0..1. Defaults to certain."),
  event_at_unix_nanos: unixNanos
    .optional()
    .describe(
      "When the thing HAPPENED — distinct from when the claim is held true. " +
        "Only set this when `kind` is `event`; other kinds use " +
        "`valid_from_unix_nanos` / `valid_to_unix_nanos`. ISO-8601 " +
        "(`2026-03-01T00:00:00Z`) or unix nanoseconds.",
    ),
  valid_from_unix_nanos: unixNanos
    .optional()
    .describe(
      "When the claim starts being true. ISO-8601 or unix nanoseconds. " +
        "Omitted = now.",
    ),
  valid_to_unix_nanos: unixNanos
    .optional()
    .describe("When it stops. ISO-8601 or unix nanoseconds. Omitted = still valid."),
  session_id: z
    .number()
    .int()
    .nonnegative()
    .optional()
    .describe("Session to attribute it to."),
};

/** The fields a typed edge is made of. Shared by create and supersede. */
const relationFields = {
  relation_type: z
    .string()
    .min(1)
    .describe(
      "The relation type, in `namespace:name` form — e.g. `acme:works_at`, not " +
        "`works_at`. A bare name is rejected. Use whoami to find your namespace " +
        "and get_schema for what is declared in it.",
    ),
  from_entity: z.string().min(1).describe("Source entity id (UUID)."),
  to_entity: z.string().min(1).describe("Target entity id (UUID)."),
  confidence: z.number().min(0).max(1).optional().describe("0..1. Defaults to certain."),
  /*
   * THE SAME THREE CONCEPTS THE STATEMENT FIELDS ABOVE ALREADY EXPLAIN, and
   * for a while these three carried no description at all — the relation path
   * was added later and did not inherit that care. An undescribed field is
   * not a field an agent leaves alone; it is one it guesses at, and the
   * guesses here are all silent. A validity window in the wrong epoch stores
   * cleanly and makes the edge invisible to every time-bounded query.
   */
  valid_from_unix_nanos: unixNanos
    .optional()
    .describe(
      "When the edge starts being true IN THE WORLD — object time, not when " +
        "you are recording it. ISO-8601 (`2026-03-01T00:00:00Z`) or unix " +
        "nanoseconds. Omitted = now.",
    ),
  valid_to_unix_nanos: unixNanos
    .optional()
    .describe(
      "When it stops being true in the world. ISO-8601 or unix nanoseconds. " +
        "Omitted = still valid. Set this to end an edge that is simply over; " +
        "use supersede_relation when it was REPLACED by a different one.",
    ),
  session_id: z
    .number()
    .int()
    .nonnegative()
    .optional()
    .describe(
      "Attribute this edge to a session created with create_session. " +
        "Grouping only — a session is NOT an isolation boundary, and omitting " +
        "it files the edge under session 0, the default. Leave it unset unless " +
        "a caller asked for the write to be attributed.",
    ),
  evidence: z
    .array(z.string())
    .optional()
    .describe(
      "Memory ids this edge rests on (128-bit decimal strings). On a created " +
        "space this is REQUIRED: 1-8 ids of active memories.",
    ),
  properties: z
    .string()
    .optional()
    .describe(
      "Opaque bytes the server stores and never interprets, hex-encoded " +
        "lowercase — NOT a JSON object. Refused on a created space. There is " +
        "nothing useful to put here unless you were handed the bytes; omit it.",
    ),
};

/**
 * Retirement reasons, by name rather than by number.
 *
 * The wire takes a byte and accepts only `1..=4`; `0` is rejected outright, so
 * a tool that defaulted to "unset" would fail every call that did not name a
 * reason. Naming them also stops an agent inventing a code.
 */
const RETIRE_REASON = {
  source_memory_forgotten: 1,
  user_request: 2,
  schema_invalidation: 3,
  extractor_retraction: 4,
} as const;

const retireReason = z
  .enum([
    "source_memory_forgotten",
    "user_request",
    "schema_invalidation",
    "extractor_retraction",
  ])
  .optional()
  .describe("Why it is being retired. Defaults to user_request.");

function reasonByte(name: keyof typeof RETIRE_REASON | undefined): number {
  return RETIRE_REASON[name ?? "user_request"];
}

export function registerKnowledgeTools(server: McpServer, backend: BrainBackend): void {
  server.registerTool(
    "list_statements",
    {
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
      title: "List statements",
      description:
        "Page through the subject–predicate–object facts extracted from this " +
        "workspace's memories. Use to audit what Brain believes, not to answer " +
        "a question.",
      inputSchema: {
        limit: z
          .number()
          .int()
          .min(1)
          .max(1000)
          .optional()
          .describe("Page size, 1-1000."),
        cursor: cursor.optional(),
        subject: z
          .string()
          .min(1)
          .optional()
          .describe(
            "Subject entity id (UUID) — every claim about one thing. Resolve " +
              "the name with `resolve_entity` first.",
          ),
        predicate: z
          .string()
          .min(1)
          .optional()
          .describe(
            "Only claims using this predicate, e.g. `brain:reports_to`. The " +
              "predicate is in `namespace:name` form — e.g. `acme:reports_to`, " +
              "not `reports_to`. A bare name is rejected.",
          ),
        kind: z
          .enum(["fact", "preference", "event", "attribute", "relation", "directive"])
          .optional()
          .describe("Only claims of this kind."),
        min_confidence: z
          .number()
          .min(0)
          .max(1)
          .optional()
          .describe("Drop claims the extractor was less sure of than this."),
        only_current: z
          .boolean()
          .optional()
          .describe(
            "Only claims nothing has superseded. Defaults to TRUE — pass " +
              "false to see the history alongside the current answer.",
          ),
        include_tombstoned: includeTombstoned.optional(),
      },
    },
    async ({
      limit,
      cursor,
      subject,
      predicate,
      kind,
      min_confidence,
      only_current,
      include_tombstoned,
    }) => {
      try {
        return ok(
          await backend.listStatements({
            limit,
            cursor,
            subject,
            predicate,
            kind,
            min_confidence,
            only_current,
            include_tombstoned,
          }),
        );
      } catch (err) {
        return fail(err);
      }
    },
  );
  server.registerTool(
    "get_statement",
    {
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
      title: "Get statement",
      description: "One statement by id, with the memory it came from.",
      inputSchema: {
        statement_id: z.string().min(1).describe("The statement id."),
        follow_supersession: z
          .boolean()
          .default(true)
          .describe(
            "By default, follow the supersession chain to the current head. " +
              "Set this to false to read the exact version you named; on that " +
              "historical read, superseded_by identifies its replacement.",
          ),
      },
    },
    async ({ statement_id, follow_supersession }) => {
      try {
        return ok(await backend.getStatement(statement_id, follow_supersession));
      } catch (err) {
        return fail(err);
      }
    },
  );
  server.registerTool(
    "get_relation",
    {
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
      title: "Get relation",
      description: "One relation by id, with its endpoints and type.",
      inputSchema: {
        relation_id: z.string().min(1).describe("The relation id."),
        follow_supersession: z
          .boolean()
          .default(true)
          .describe(
            "By default, follow the supersession chain to the current head. " +
              "Set this to false to read the exact relation version you named; " +
              "on that historical read, superseded_by identifies its replacement.",
          ),
      },
    },
    async ({ relation_id, follow_supersession }) => {
      try {
        return ok(await backend.getRelation(relation_id, follow_supersession));
      } catch (err) {
        return fail(err);
      }
    },
  );
  server.registerTool(
    "statement_history",
    {
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
      title: "Statement history",
      description:
        "The full supersession chain for a claim, oldest to newest. Reach for " +
        "this when a recall and a statement disagree, or before correcting " +
        "something: recall ranks by similarity, so a superseded claim can " +
        "outrank the one that replaced it, and the chain is what tells them " +
        "apart.",
      inputSchema: {
        statement_id: z.string().min(1).describe("Any statement in the chain."),
        limit: z
          .number()
          .int()
          .min(1)
          .max(1000)
          .optional()
          .describe("Page size, 1-1000."),
        cursor: cursor.optional(),
        include_tombstoned: includeTombstoned.optional(),
      },
    },
    async ({ statement_id, limit, cursor, include_tombstoned }) => {
      try {
        return ok(
          await backend.statementHistory(statement_id, {
            limit,
            cursor,
            include_tombstoned,
          }),
        );
      } catch (err) {
        return fail(err);
      }
    },
  );

  // --- authoring ---------------------------------------------------------

  server.registerTool(
    "create_statement",
    {
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
      },
      title: "Create statement",
      description:
        "Assert a claim directly, rather than waiting for extraction to infer " +
        "one. Use when the user states a fact outright. Both temporal fields " +
        "are worth getting right: event_at is when the thing HAPPENED, " +
        "valid_from/valid_to are when the claim is held to be true — a meeting " +
        "held Monday and learned about Tuesday has different values for each. " +
        "On a space `evidence` is required: `remember` the fact first and cite " +
        "that memory id.",
      inputSchema: {
        ...statementFields,
        evidence: claimEvidence.describe(
          "1-8 distinct ids of active memories this claim rests on (128-bit " +
            "decimal strings). Required on a space.",
        ),
        end_user_subject: endUserSubject.optional(),
      },
    },
    async ({ end_user_subject, ...body }) => {
      try {
        return ok(await backend.createStatement(body, end_user_subject));
      } catch (err) {
        return fail(err);
      }
    },
  );
  server.registerTool(
    "supersede_statement",
    {
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
      },
      title: "Supersede statement",
      description:
        "Replace a claim with a corrected one. BOTH survive, " +
        'linked, and the new one becomes current, so "what changed and when" ' +
        'stays answerable. Example: "Priya owns billing" superseded by "Raj ' +
        'owns billing". Send every field of the replacement; this is not a ' +
        "patch. " +
        "Refused on a created space: correct a claim there by storing the " +
        "corrected fact with `remember` or asserting it with `create_statement`.",
      inputSchema: {
        statement_id: z.string().min(1).describe("The claim being replaced."),
        ...statementFields,
        evidence: z
          .array(z.string())
          .optional()
          .describe("Memory ids this claim rests on (128-bit decimal strings)."),
      },
    },
    async ({ statement_id, ...body }) => {
      try {
        return ok(await backend.supersedeStatement(statement_id, body));
      } catch (err) {
        return fail(err);
      }
    },
  );
  server.registerTool(
    "delete_statement",
    {
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
      },
      title: "Delete statement",
      description:
        "Soft-tombstone a claim: the row survives for audit and " +
        "stops being returned. To CORRECT a claim use `supersede_statement` " +
        "where it is accepted; to destroy the content use `retract_statement`. " +
        "Refused on a created space: correct a claim there by storing the " +
        "corrected fact with `remember` or asserting it with `create_statement`.",
      inputSchema: {
        statement_id: z.string().min(1).describe("The claim to tombstone."),
        reason: retireReason,
        message: z.string().optional().describe("A human note kept alongside it."),
      },
    },
    async ({ statement_id, reason, message }) => {
      try {
        return ok(
          await backend.deleteStatement(statement_id, {
            reason: reasonByte(reason),
            message,
          }),
        );
      } catch (err) {
        return fail(err);
      }
    },
  );
  server.registerTool(
    "retract_statement",
    {
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
      },
      title: "Retract statement",
      description:
        "Retract MARKS a claim for physical removal by the reclamation worker; it " +
        "does not erase anything at call time. That worker is off by default, and " +
        "when enabled, it waits a thirty-day grace, so the content stays readable through " +
        "`get_statement` and `list_statements` until it runs — and on most deployments it never runs. " +
        "Therefore, do NOT use this to remove a leaked secret or satisfy a deletion request: the " +
        "wire protocol has no immediate-erasure path by design; operator tooling against the store itself is required. " +
        "Needs a key with the resolve permission. Where they are accepted, prefer `delete_statement` (keeps an " +
        "audit row) or `supersede_statement` (keeps the chain). " +
        "Refused on a created space: correct a claim there by storing the " +
        "corrected fact with `remember` or asserting it with `create_statement`.",
      inputSchema: {
        statement_id: z.string().min(1).describe("The claim to retract."),
        reason: retireReason,
        message: z.string().optional().describe("A human note kept alongside it."),
      },
    },
    async ({ statement_id, reason, message }) => {
      try {
        return ok(
          await backend.retractStatement(statement_id, {
            reason: reasonByte(reason),
            message,
          }),
        );
      } catch (err) {
        return fail(err);
      }
    },
  );
  server.registerTool(
    "create_relation",
    {
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
      },
      title: "Create relation",
      description:
        "Assert a typed edge between two entities. The relation type is " +
        "`namespace:name` — a bare name is rejected — and must already be " +
        "declared in the schema; check get_schema if a call is refused. On a " +
        "created space `evidence` must name 1-8 active memory ids (an id that " +
        "is not active is a 400 on `evidence`, not a 404) and " +
        "`properties` is refused. For an untyped association between two " +
        "MEMORIES, use `link` instead.",
      inputSchema: { ...relationFields, subject: endUserSubject.optional() },
    },
    async ({ subject, ...body }) => {
      try {
        return ok(await backend.createRelation(body, subject));
      } catch (err) {
        return fail(err);
      }
    },
  );
  server.registerTool(
    "supersede_relation",
    {
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
      },
      title: "Supersede relation",
      description:
        "Replace an edge with a corrected one, keeping the chain. " +
        "Send every field: the replacement is whole, and its properties blob " +
        "REPLACES the old one rather than merging into it. " +
        "Refused on a created space, where the graph is written only by " +
        "extraction, `create_entity` and `create_relation`.",
      inputSchema: {
        relation_id: z.string().min(1).describe("The edge being replaced."),
        ...relationFields,
      },
    },
    async ({ relation_id, ...body }) => {
      try {
        return ok(await backend.supersedeRelation(relation_id, body));
      } catch (err) {
        return fail(err);
      }
    },
  );
  server.registerTool(
    "delete_relation",
    {
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
      },
      title: "Delete relation",
      description:
        "Tombstone a typed edge BETWEEN ENTITIES. Traversals stop crossing " +
        "it; supersede_relation keeps the history instead. To " +
        "remove an untyped edge between two MEMORIES, use `unlink`. " +
        "Refused on a created space, where the graph is written only by " +
        "extraction, `create_entity` and `create_relation`.",
      inputSchema: {
        relation_id: z.string().min(1).describe("The edge to tombstone."),
        reason: retireReason,
        message: z.string().optional().describe("A human note kept alongside it."),
      },
    },
    async ({ relation_id, reason, message }) => {
      try {
        return ok(
          await backend.deleteRelation(relation_id, {
            reason: reasonByte(reason),
            message,
          }),
        );
      } catch (err) {
        return fail(err);
      }
    },
  );
}
