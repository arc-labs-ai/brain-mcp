/**
 * The extracted facts: statements and the relations between entities — reading
 * them, and writing them back.
 *
 * Authored claims and relations are created and edited in the selected space.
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
      return typeof raw === "string" && /^(?:[0-9a-f]{2})*$/.test(raw)
        ? { type, value: raw }
        : issue("blob takes lowercase hex bytes");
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

const qualifiedName = "`namespace:name`.";

/** The fields a claim is made of. Shared by create and supersede, because the
 *  supersede body is a whole replacement statement rather than a patch. */
const statementFields = {
  kind: z.enum(STATEMENT_KINDS).describe("Event claims are refused in an exact space."),
  subject: z.string().min(1).describe("Subject UUID."),
  predicate: z.string().min(1).describe(qualifiedName),
  object: statementObject,
  confidence: z.number().min(0).max(1).optional(),
  event_at_unix_nanos: unixNanos
    .optional()
    .describe(
      "Omit for an authored claim. Event instants are refused in an exact space.",
    ),
  valid_from_unix_nanos: unixNanos.optional().describe("Valid from. Defaults to now."),
  valid_to_unix_nanos: unixNanos.optional().describe("Valid until. Omit if ongoing."),
  session_id: z.number().int().nonnegative().optional(),
};

/** The fields a typed edge is made of. Shared by create and supersede. */
const relationFields = {
  relation_type: z.string().min(1).describe(qualifiedName),
  from_entity: z.string().min(1).describe("Source UUID."),
  to_entity: z.string().min(1).describe("Target UUID."),
  confidence: z.number().min(0).max(1).optional(),
  valid_from_unix_nanos: unixNanos.optional().describe("Valid from. Defaults to now."),
  valid_to_unix_nanos: unixNanos.optional().describe("Valid until. Omit if ongoing."),
  session_id: z.number().int().nonnegative().optional(),
  evidence: z
    .array(z.string())
    .optional()
    .describe("REQUIRED: 1-8 distinct active memory ids from the selected space."),
  properties: z
    .string()
    .optional()
    .describe("Non-empty properties are refused in an exact space."),
};

/** Why a statement or relation is retired; `user_request` when omitted. */
const retireReason = z
  .enum([
    "source_memory_forgotten",
    "user_request",
    "schema_invalidation",
    "extractor_retraction",
  ])
  .optional();

const followSupersession = z
  .boolean()
  .default(true)
  .describe("false reads the exact version.");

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
      description:
        "List authored and extracted claims in the selected space. Default 100. Follow cursor.",
      inputSchema: {
        limit: z.number().int().min(1).max(1000).optional(),
        cursor: cursor.optional(),
        subject: z.string().min(1).optional().describe("Subject UUID."),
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
      description:
        "Read a claim in the selected space by id. Follows supersession by default.",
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
      description:
        "Read a relation in the selected space by id. Follows supersession by default.",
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
      description:
        "List a claim's supersession chain in the selected space, oldest first. Default 100. Follow cursor.",
      inputSchema: {
        statement_id: z.string().min(1).describe("Any id in the chain."),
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
        "Assert a claim in the selected space. Use remember first. Cite 1-8 distinct active memories.",
      inputSchema: {
        ...statementFields,
        evidence: claimEvidence.describe(
          "1-8 distinct active memory ids from the selected space.",
        ),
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
      description:
        "Replace a claim in the selected space, keeping its history. Keep its subject and predicate. Contested claims and event replacements are refused.",
      inputSchema: {
        statement_id: z.string().min(1).describe("Claim to replace."),
        ...statementFields,
        subject: statementFields.subject.describe(
          "Same subject entity id as the old claim (UUID).",
        ),
        predicate: statementFields.predicate.describe(
          "Same qualified predicate as the old claim.",
        ),
        kind: statementFields.kind.describe("Event is refused."),
        event_at_unix_nanos: statementFields.event_at_unix_nanos.describe(
          "Omit for a replacement. An event instant is refused.",
        ),
        evidence: z
          .array(z.string())
          .optional()
          .describe(
            "Required by the engine: 1-8 distinct active memory ids from the selected space.",
          ),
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
      description:
        "Tombstone a claim in the selected space and keep the row for audit. Use supersede_statement to correct.",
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
            reason,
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
      description:
        "Retract a claim in the selected space. Returns zeroing timestamp. Reclamation depends on the operator enabling its worker. Requires resolve permission. Prior withdrawal for a different reason returns a conflict. Use supersede_statement to correct.",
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
            reason,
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
        "Assert a declared relation between two distinct live entities in the selected space. Evidence is required. Use link for memory edges.",
      inputSchema: {
        ...relationFields,
        subject: endUserSubject
          .optional()
          .describe(
            "A user subject is required. Supply one if absent from the credential.",
          ),
      },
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
        "Replace a relation in the selected space and keep its history. Keep its type and endpoints.",
      inputSchema: {
        relation_id: z.string().min(1).describe("Relation to replace."),
        ...relationFields,
        relation_type: relationFields.relation_type.describe(
          "Same qualified type as the old relation.",
        ),
        evidence: relationFields.evidence.describe(
          "Up to 8 distinct active memory ids from the selected space. Omission supplies no evidence.",
        ),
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
      description:
        "Tombstone a relation in the selected space so current traversals stop following it.",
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
            reason,
            message,
          }),
        );
      } catch (err) {
        return fail(err);
      }
    },
  ),
];
