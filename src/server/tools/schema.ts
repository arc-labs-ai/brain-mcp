/** Read, validate and write declared space schemas. */

import { z } from "zod";
import type { BrainBackend } from "../../backend/index.js";
import { fail, ok } from "../result.js";
import { listPage } from "../schema.js";
import { type ToolDefinition, defineTool } from "../surface.js";

/** The DSL by example; the brain-schema skill's reference holds the full grammar. */
const schemaDocumentDescription =
  "Brain schema DSL, NOT JSON:\n" +
  "namespace acme\n" +
  "define entity_type Person { attributes {} }\n" +
  "define entity_type Org { attributes {} }\n" +
  "define predicate born { kind: Event subject: Entity<Person> object: Value<timestamp> }\n" +
  "define relation_type reports_into { from: Person to: Org cardinality: many-to-one }\n" +
  "Predicate kinds: Fact Preference Event Attribute Relation Directive Any. " +
  "Relation options: symmetric:, properties { }, description:.";

/** The other schema writers point at the example rather than repeat it. */
const schemaDocumentReference = "Brain schema DSL, NOT JSON. See `upload_schema`.";

const writeScopeDescription =
  'Use "space" on an exact space. Namespace scope, including omission, is refused.';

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
        "Read the declared schema document and its version. Use the namespace schema " +
        "if the addressed space has no declaration. A missing schema or version returns 404. A space with no declaration can still store memories.",
      inputSchema: {
        namespace: z
          .string()
          .min(1)
          .optional()
          .describe("Default: your namespace. Use brain for the public system schema."),
        version: z
          .number()
          .int()
          .min(1)
          .optional()
          .describe("Defaults to active. Past versions require namespace schema."),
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
      description:
        "Check a space schema merge without storing it. Refusals appear in `validation_errors`.",
      inputSchema: {
        schema_document: z.string().min(1).describe(schemaDocumentReference),
        scope: z
          .enum(["namespace", "space"])
          .optional()
          .describe('Defaults to "space". Requires an exact space. Refuses namespace.'),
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
      strictInput: true,
      description:
        'Merge declarations into an exact space with `scope: "space"`. ' +
        "Changes to existing declarations conflict.",
      inputSchema: {
        schema_document: z.string().min(1).describe(schemaDocumentDescription),
        dry_run: z
          .boolean()
          .optional()
          .describe("Check without committing. Returns the prospective version."),
        scope: z.enum(["namespace", "space"]).optional().describe(writeScopeDescription),
      },
    },
    async (backend, { schema_document, dry_run, scope }) => {
      try {
        return ok(await backend.uploadSchema(schema_document, { dry_run, scope }));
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
      description: "List the addressed space’s active schema version only.",
      inputSchema: {
        limit: z.number().int().min(1).max(200).optional(),
        cursor: z
          .string()
          .optional()
          .describe("Hex `next_cursor` from the previous page."),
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
      description: "Page through visible extractors by qualified name.",
      inputSchema: listPage,
    },
    async (backend, { limit, cursor }) => {
      try {
        return ok(await backend.listExtractors({ limit, cursor }));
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
        'Drop a predicate or relation type from an exact space with `scope: "space"`. ' +
        "A drop can commit with `force: false` and returns `live_rows: 0`. Refuses types in use.",
      inputSchema: {
        kind: z.enum(["predicate", "relation_type"]),
        name: z
          .string()
          .min(1)
          .describe(
            "Bare (`prefers`) or own namespace (`acme:prefers`). " +
              "Undeclared: `dropped: false`. Refusals: `validation_errors`.",
          ),
        force: z
          .boolean()
          .optional()
          .describe(
            "A drop can commit with false or omission. The space ignores this flag.",
          ),
        scope: z.enum(["namespace", "space"]).optional().describe(writeScopeDescription),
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
        'Replace the whole schema in an exact space with `scope: "space"`. ' +
        "Changes to in-use declarations can be refused. Requires `force_drop_existing: true`.",
      inputSchema: {
        schema_document: z
          .string()
          .min(1)
          .describe(
            `${schemaDocumentReference} Supply the full schema. Each declaration it omits is a removal.`,
          ),
        force_drop_existing: z
          .boolean()
          .describe(
            "Must be true to confirm replacement. False is refused before the document is evaluated.",
          ),
        scope: z.enum(["namespace", "space"]).optional().describe(writeScopeDescription),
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
