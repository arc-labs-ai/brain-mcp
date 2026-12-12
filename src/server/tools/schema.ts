/**
 * The declared entity and relation types. Destructive replace is deliberately absent — see `../index.ts`.
 *
 * Registered onto a server built in `../index.ts`; see that file for why the
 * surface is shaped this way and which operations are deliberately absent.
 */

import { z } from "zod";
import type { BrainBackend } from "../../backend/index.js";
import { fail, ok } from "../result.js";
import { type ToolDefinition, defineTool } from "../surface.js";

/** The DSL by example; the brain-schema skill's reference holds the full grammar. */
const schemaDocumentDescription =
  "Brain schema DSL, NOT JSON. Example:\n" +
  "namespace acme\n" +
  "define entity_type Person { attributes {} }\n" +
  "define entity_type Org { attributes {} }\n" +
  "define predicate works_at { kind: Fact subject: Entity<Person> object: Entity<Org> }\n" +
  "define predicate born { kind: Event subject: Entity<Person> object: Value<timestamp> }\n" +
  "define relation_type reports_into { from: Person to: Org cardinality: many-to-one }\n" +
  "Predicate kinds: Fact Preference Event Attribute Relation Directive Any. " +
  "Relation types also take symmetric:, properties { } and description:.";

/** The other schema writers point at the example rather than repeat it. */
const schemaDocumentReference =
  "Brain schema DSL, NOT JSON; `upload_schema` shows the form.";

const scopeDescription = "`namespace` (default) or this `space` only.";

export const schemaTools: readonly ToolDefinition[] = [
  defineTool(
    "get_schema",
    {
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
      title: "Get schema",
      description:
        "The declared schema document and its version. A 404 means none is " +
        "declared yet, a normal working state.",
      inputSchema: {
        namespace: z.string().min(1).optional().describe("Defaults to your own."),
        version: z
          .number()
          .int()
          .min(1)
          .optional()
          .describe("A past version; default active."),
      },
    },
    async (backend, { namespace, version }) => {
      try {
        return ok(await backend.getSchema({ namespace, version }));
      } catch (err) {
        return fail(err);
      }
    },
  ),
  defineTool(
    "validate_schema",
    {
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
      title: "Validate schema",
      description: "Check a schema document without storing it.",
      inputSchema: {
        schema_document: z.string().min(1).describe(schemaDocumentReference),
        scope: z.enum(["namespace", "space"]).optional().describe(scopeDescription),
      },
    },
    async (backend, { schema_document, scope }) => {
      try {
        return ok(await backend.validateSchema(schema_document, scope));
      } catch (err) {
        return fail(err);
      }
    },
  ),
  defineTool(
    "upload_schema",
    {
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
      },
      title: "Upload schema",
      description:
        "Merge new declarations into the schema. Additive: it cannot drop " +
        "one, and changing one is a conflict.",
      inputSchema: {
        schema_document: z.string().min(1).describe(schemaDocumentDescription),
        dry_run: z
          .boolean()
          .optional()
          .describe("Report what would change; commit nothing."),
        allow_breaking: z.boolean().optional().describe("Consent to a breaking change."),
        scope: z.enum(["namespace", "space"]).optional().describe(scopeDescription),
      },
    },
    async (backend, { schema_document, dry_run, allow_breaking, scope }) => {
      try {
        return ok(
          await backend.uploadSchema(schema_document, { dry_run, allow_breaking, scope }),
        );
      } catch (err) {
        return fail(err);
      }
    },
  ),
  defineTool(
    "list_schema_versions",
    {
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
      title: "List schema versions",
      description: "Page through the schema's version history.",
      inputSchema: {
        limit: z.number().int().min(1).max(200).optional(),
        cursor: z.string().optional(),
      },
    },
    async (backend, { limit, cursor }) => {
      try {
        return ok(await backend.listSchemaVersions({ limit, cursor }));
      } catch (err) {
        return fail(err);
      }
    },
  ),
  defineTool(
    "list_extractors",
    {
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
      title: "List extractors",
      description: "The extractors that read each new memory, and what they may produce.",
      inputSchema: {},
    },
    async (backend) => {
      try {
        return ok(await backend.listExtractors());
      } catch (err) {
        return fail(err);
      }
    },
  ),
  defineTool(
    "drop_schema_type",
    {
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
      },
      title: "Drop schema type",
      description:
        "Remove one declared predicate or relation type (entity types cannot " +
        "be dropped). An unused type drops without `force`.",
      inputSchema: {
        kind: z.enum(["predicate", "relation_type"]),
        name: z
          .string()
          .min(1)
          .describe(
            "Bare (`prefers`) or in your namespace (`acme:prefers`). " +
              "`dropped: false`: undeclared or invalid, see `validation_errors`.",
          ),
        force: z.boolean().optional().describe("Consent to orphan rows still using it."),
        scope: z.enum(["namespace", "space"]).optional().describe(scopeDescription),
      },
    },
    async (backend, { kind, name, force, scope }) => {
      try {
        return ok(await backend.dropSchemaType(kind, name, { force, scope }));
      } catch (err) {
        return fail(err);
      }
    },
  ),

  defineTool(
    "replace_schema",
    {
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
      },
      title: "Replace schema",
      description:
        "Replace the whole schema; omitted declarations are removed with " +
        "their rows. Run with force_drop_existing: false first.",
      inputSchema: {
        schema_document: z
          .string()
          .min(1)
          .describe(
            `${schemaDocumentReference} The complete document: anything it omits is a removal.`,
          ),
        force_drop_existing: z
          .boolean()
          .describe("false refuses if anything would drop; true drops it and its rows."),
        scope: z.enum(["namespace", "space"]).optional().describe(scopeDescription),
      },
    },
    async (backend, { schema_document, force_drop_existing, scope }) => {
      try {
        return ok(
          await backend.replaceSchema(schema_document, { force_drop_existing, scope }),
        );
      } catch (err) {
        return fail(err);
      }
    },
  ),
];
