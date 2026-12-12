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

import { z } from "zod";
import type {
  StatementObjectDto,
  StatementValueDto,
} from "../../backend/contract-types.js";
import type { BrainBackend } from "../../backend/index.js";
import { detail, page, relation, shaped, statement } from "../brief.js";
import { fail, ok } from "../result.js";
import {
  claimEvidence,
  cursor,
  endUserSubject,
  includeTombstoned,
  unixNanos,
} from "../schema.js";
import { type ToolDefinition, defineTool } from "../surface.js";

const VALUE_TYPES = ["text", "integer", "float", "bool", "unix_nanos", "blob"] as const;

/** A literal statement value, checked against its declared type. */
function literal(
  type: (typeof VALUE_TYPES)[number],
  raw: unknown,
  ctx: z.RefinementCtx,
): StatementValueDto | undefined {
  const issue = (message: string) => {
    ctx.addIssue({ code: "custom", path: ["value", "value"], message });
    return undefined;
  };
  switch (type) {
    case "text":
      return typeof raw === "string"
        ? { type, value: raw }
        : issue("text takes a string");
    case "integer":
      return Number.isSafeInteger(raw)
        ? { type, value: raw as number }
        : issue("integer takes a whole number");
    case "float":
      return typeof raw === "number"
        ? { type, value: raw }
        : issue("float takes a number");
    case "bool":
      return typeof raw === "boolean"
        ? { type, value: raw }
        : issue("bool takes true or false");
    case "unix_nanos": {
      const parsed = unixNanos.safeParse(raw);
      return parsed.success
        ? { type, value: parsed.data }
        : issue(parsed.error.issues[0]?.message ?? "unix_nanos takes an instant");
    }
    case "blob":
      return Array.isArray(raw) &&
        raw.every(
          (b) => Number.isInteger(b) && (b as number) >= 0 && (b as number) <= 255,
        )
        ? { type, value: raw as number[] }
        : issue("blob takes an array of bytes 0-255");
  }
}

/**
 * A statement's object, in the tagged shape the wire uses on both sides.
 * Entity and statement ids are UUIDs; a MEMORY id is a 128-bit decimal string.
 */
const statementObject = z
  .object({
    kind: z.enum(["entity", "memory", "statement", "value"]),
    id: z.string().min(1).optional(),
    value: z.object({ type: z.enum(VALUE_TYPES), value: z.unknown() }).optional(),
  })
  .transform((o, ctx): StatementObjectDto => {
    if (o.kind !== "value") {
      if (o.id !== undefined) return { kind: o.kind, id: o.id };
      ctx.addIssue({ code: "custom", path: ["id"], message: `kind ${o.kind} needs id` });
      return z.NEVER;
    }
    if (o.value === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["value"],
        message: "kind value needs value",
      });
      return z.NEVER;
    }
    const value = literal(o.value.type, o.value.value, ctx);
    return value === undefined ? z.NEVER : { kind: "value", value };
  })
  .describe('{kind, id} (memory ids are decimal) or {kind:"value", value:{type, value}}');

const STATEMENT_KINDS = [
  "fact",
  "preference",
  "event",
  "attribute",
  "relation",
  "directive",
] as const;

const qualifiedName = "`namespace:name`, e.g. `acme:works_at`.";

/** The fields a claim is made of. Shared by create and supersede, because the
 *  supersede body is a whole replacement statement rather than a patch. */
const statementFields = {
  kind: z.enum(STATEMENT_KINDS),
  subject: z.string().min(1).describe("Subject entity id (UUID)."),
  predicate: z.string().min(1).describe(qualifiedName),
  object: statementObject,
  confidence: z.number().min(0).max(1).optional(),
  event_at_unix_nanos: unixNanos
    .optional()
    .describe("When it HAPPENED. Only set this when `kind` is `event`."),
  valid_from_unix_nanos: unixNanos
    .optional()
    .describe("When it starts holding. Omitted = now."),
  valid_to_unix_nanos: unixNanos
    .optional()
    .describe("When it stops. Omitted = still valid."),
  session_id: z.number().int().nonnegative().optional(),
};

/** The fields a typed edge is made of. Shared by create and supersede. */
const relationFields = {
  relation_type: z.string().min(1).describe(qualifiedName),
  from_entity: z.string().min(1).describe("Source entity id (UUID)."),
  to_entity: z.string().min(1).describe("Target entity id (UUID)."),
  confidence: z.number().min(0).max(1).optional(),
  valid_from_unix_nanos: unixNanos
    .optional()
    .describe("When it starts holding. Omitted = now."),
  valid_to_unix_nanos: unixNanos
    .optional()
    .describe("When it stops. Omitted = still valid."),
  session_id: z.number().int().nonnegative().optional(),
  evidence: z
    .array(z.string())
    .optional()
    .describe("Memory ids it rests on. On a created space REQUIRED: 1-8 active ids."),
  properties: z
    .string()
    .optional()
    .describe("Opaque lowercase hex bytes, not JSON. Refused on a created space."),
};

/**
 * Retirement reasons, by name rather than by number. The wire takes a byte in
 * `1..=4` and refuses `0`.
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
  .optional();

function reasonByte(name: keyof typeof RETIRE_REASON | undefined): number {
  return RETIRE_REASON[name ?? "user_request"];
}

const REFUSED_ON_SPACE = "Refused on a created space.";

const followSupersession = z
  .boolean()
  .default(true)
  .describe("false reads this exact version, not the current head.");

export const knowledgeTools: readonly ToolDefinition[] = [
  defineTool(
    "list_statements",
    {
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
      title: "List statements",
      description: "Page through the facts extracted from memories, for auditing.",
      inputSchema: {
        limit: z.number().int().min(1).max(1000).optional(),
        cursor: cursor.optional(),
        subject: z.string().min(1).optional().describe("Subject entity id (UUID)."),
        predicate: z.string().min(1).optional().describe(qualifiedName),
        kind: z.enum(STATEMENT_KINDS).optional(),
        min_confidence: z.number().min(0).max(1).optional(),
        only_current: z
          .boolean()
          .optional()
          .describe("Default true; false adds superseded history."),
        include_tombstoned: includeTombstoned.optional(),
        detail,
      },
    },
    async (backend, { detail, ...filters }) => {
      try {
        return shaped(detail, await backend.listStatements(filters), (v) =>
          page(v, "statements", statement),
        );
      } catch (err) {
        return fail(err);
      }
    },
  ),
  defineTool(
    "get_statement",
    {
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
      title: "Get statement",
      description: "One statement by id, at its current version.",
      inputSchema: {
        statement_id: z.string().min(1),
        follow_supersession: followSupersession,
        detail,
      },
    },
    async (backend, { statement_id, follow_supersession, detail }) => {
      try {
        return shaped(
          detail,
          await backend.getStatement(statement_id, follow_supersession),
          statement,
        );
      } catch (err) {
        return fail(err);
      }
    },
  ),
  defineTool(
    "get_relation",
    {
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
      title: "Get relation",
      description: "One relation by id, with its two endpoints.",
      inputSchema: {
        relation_id: z.string().min(1),
        follow_supersession: followSupersession,
        detail,
      },
    },
    async (backend, { relation_id, follow_supersession, detail }) => {
      try {
        return shaped(
          detail,
          await backend.getRelation(relation_id, follow_supersession),
          relation,
        );
      } catch (err) {
        return fail(err);
      }
    },
  ),
  defineTool(
    "statement_history",
    {
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
      title: "Statement history",
      description: "A claim's supersession chain, oldest first.",
      inputSchema: {
        statement_id: z.string().min(1).describe("Any statement in the chain."),
        limit: z.number().int().min(1).max(1000).optional(),
        cursor: cursor.optional(),
        include_tombstoned: includeTombstoned.optional(),
        detail,
      },
    },
    async (backend, { statement_id, limit, cursor, include_tombstoned, detail }) => {
      try {
        const history = await backend.statementHistory(statement_id, {
          limit,
          cursor,
          include_tombstoned,
        });
        return shaped(detail, history, (v) => page(v, "items", statement));
      } catch (err) {
        return fail(err);
      }
    },
  ),

  // --- authoring ---------------------------------------------------------

  defineTool(
    "create_statement",
    {
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
      },
      title: "Create statement",
      description:
        "Assert a claim directly. `evidence` is required: `remember` the " +
        "fact first and cite that memory id.",
      inputSchema: {
        ...statementFields,
        evidence: claimEvidence.describe("1-8 distinct active memory ids."),
        end_user_subject: endUserSubject.optional(),
      },
    },
    async (backend, { end_user_subject, ...body }) => {
      try {
        return ok(await backend.createStatement(body, end_user_subject));
      } catch (err) {
        return fail(err);
      }
    },
  ),
  defineTool(
    "supersede_statement",
    {
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
      },
      title: "Supersede statement",
      description: `Replace a claim with a corrected one, keeping the chain. Send every field: not a patch. ${REFUSED_ON_SPACE}`,
      inputSchema: {
        statement_id: z.string().min(1).describe("The claim being replaced."),
        ...statementFields,
        evidence: z.array(z.string()).optional().describe("Memory ids it rests on."),
      },
    },
    async (backend, { statement_id, ...body }) => {
      try {
        return ok(await backend.supersedeStatement(statement_id, body));
      } catch (err) {
        return fail(err);
      }
    },
  ),
  defineTool(
    "delete_statement",
    {
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
      },
      title: "Delete statement",
      description: `Tombstone a claim, kept for audit; to correct one, supersede_statement. ${REFUSED_ON_SPACE}`,
      inputSchema: {
        statement_id: z.string().min(1),
        reason: retireReason,
        message: z.string().optional(),
      },
    },
    async (backend, { statement_id, reason, message }) => {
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
  ),
  defineTool(
    "retract_statement",
    {
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
      },
      title: "Retract statement",
      description: `Mark a claim for removal by a worker that is off by default and waits 30 days: NOT for erasing a secret. Prefer delete_statement or supersede_statement. ${REFUSED_ON_SPACE}`,
      inputSchema: {
        statement_id: z.string().min(1),
        reason: retireReason,
        message: z.string().optional(),
      },
    },
    async (backend, { statement_id, reason, message }) => {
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
  ),
  defineTool(
    "create_relation",
    {
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
      },
      title: "Create relation",
      description:
        "Assert a declared typed edge between two entities. On a created " +
        "space `evidence` must name 1-8 active memory ids. Memories: `link`.",
      inputSchema: { ...relationFields, subject: endUserSubject.optional() },
    },
    async (backend, { subject, ...body }) => {
      try {
        return ok(await backend.createRelation(body, subject));
      } catch (err) {
        return fail(err);
      }
    },
  ),
  defineTool(
    "supersede_relation",
    {
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
      },
      title: "Supersede relation",
      description:
        "Replace an edge with a corrected one, keeping the chain. Send every " +
        "field. Refused on a created space.",
      inputSchema: {
        relation_id: z.string().min(1).describe("The edge being replaced."),
        ...relationFields,
      },
    },
    async (backend, { relation_id, ...body }) => {
      try {
        return ok(await backend.supersedeRelation(relation_id, body));
      } catch (err) {
        return fail(err);
      }
    },
  ),
  defineTool(
    "delete_relation",
    {
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
      },
      title: "Delete relation",
      description: "Tombstone a typed edge between entities. Refused on a created space.",
      inputSchema: {
        relation_id: z.string().min(1),
        reason: retireReason,
        message: z.string().optional(),
      },
    },
    async (backend, { relation_id, reason, message }) => {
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
  ),
];
