/**
 * Storing, retrieving and removing memories — the core loop most agents need.
 *
 * Registered onto a server built in `../index.ts`; see that file for why the
 * surface is shaped this way and which operations are deliberately absent.
 */

import { z } from "zod";
import type { BrainBackend } from "../../backend/index.js";
import { detail, memoryHit, memoryItem, page, recallAnswer, shaped } from "../brief.js";
import { fail, ok } from "../result.js";
import { cursor, endUserSubject, includeTombstoned, unixNanos } from "../schema.js";
import { type ToolDefinition, defineTool } from "../surface.js";

/**
 * The recall similarity at or above which a stored memory counts as already
 * saying what `remember` was asked to store.
 *
 * Measured on the local stack: restatements of one fact score 0.84-0.97
 * against each other, and corrections of it ("moved to 10:00" against "moved
 * to 9:30") 0.80-0.87. Similarity cannot tell a restatement from a
 * correction, so the threshold sits above the corrections measured, and a
 * correction that still crosses it is stored with `replaces`.
 */
const NEAR_DUPLICATE_SCORE = 0.9;

/** Content longer than this is not checked for a near duplicate. */
const NEAR_DUPLICATE_MAX_CHARS = 2000;

/**
 * How many recall hits the near-duplicate check reads. Recall orders hits by
 * Brain's fused ranking, not by similarity, and a correction's own target is
 * usually among them, so the check reads a few and takes the most similar.
 */
const NEAR_DUPLICATE_CANDIDATES = 3;

/**
 * The stored memory most similar to `content` when it is a near duplicate,
 * else undefined. `excluding` is never returned: a memory being replaced is
 * not a duplicate of its own correction.
 */
async function nearDuplicate(
  backend: BrainBackend,
  content: string,
  excluding?: string,
): Promise<Record<string, unknown> | undefined> {
  if (content.length > NEAR_DUPLICATE_MAX_CHARS) return undefined;
  try {
    const answer = await backend.recall(content, {
      max_results: NEAR_DUPLICATE_CANDIDATES,
    });
    let best: (typeof answer.memories)[number] | undefined;
    for (const hit of answer.memories ?? []) {
      if (hit.memory_id === excluding) continue;
      if (best === undefined || hit.similarity_score > best.similarity_score) best = hit;
    }
    if (best !== undefined && best.similarity_score >= NEAR_DUPLICATE_SCORE) {
      return memoryHit(best);
    }
  } catch {
    // The check guards against noise; it never blocks a write.
  }
  return undefined;
}

/** Forget `memoryId`, reporting the outcome under `replaced` or `replace_failed`. */
async function forgetReplaced(
  backend: BrainBackend,
  memoryId: string,
  result: Record<string, unknown>,
): Promise<void> {
  try {
    await backend.forget(memoryId, false);
    result.replaced = memoryId;
  } catch (err) {
    result.replace_failed = `${memoryId} was not forgotten: ${err instanceof Error ? err.message : String(err)}`;
  }
}

export const memoryTools: readonly ToolDefinition[] = [
  defineTool(
    "remember",
    {
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
      },
      title: "Remember",
      /*
       * The standing instruction lives in this description, not only in the
       * skill: a tool description is in context on every turn, a skill body
       * only once an agent decides to load it.
       */
      description:
        "Store what a FUTURE session would need. Call it WITHOUT BEING ASKED " +
        "when one goes past: a decision and why, a hard-won constraint, a " +
        "convention, who owns what. One self-contained sentence; do not " +
        "announce it. NEVER store secrets, file contents, what the repo " +
        "says, or a restatement. If a stored memory already says it, nothing " +
        "is stored and `existing` names it. To correct a memory, pass its id " +
        "as `replaces` and the old one is forgotten; if a stored memory " +
        "already says the correction, nothing new is stored.",
      inputSchema: {
        content: z
          .string()
          .min(1)
          // The MCP transport caps a request body at 1 MB; over that the
          // client sees a transport crash rather than a tool error.
          .max(262_144, "content must be at most 262144 characters (~256 KB)")
          .describe("The text to remember, up to ~256 KB."),
        replaces: z
          .string()
          .min(1)
          .optional()
          .describe(
            "Memory id this corrects; it is forgotten once the new one is stored.",
          ),
        force: z
          .boolean()
          .optional()
          .describe("Store even when a stored memory says nearly the same."),
        session: z
          .number()
          .int()
          .nonnegative()
          .optional()
          .describe("Session to file it under."),
        occurred_at_unix_nanos: unixNanos
          .optional()
          .describe("When it HAPPENED, if not now. ISO-8601 or unix nanoseconds."),
        subject: endUserSubject.optional(),
      },
    },
    async (
      backend,
      { content, replaces, force, session, occurred_at_unix_nanos, subject },
    ) => {
      try {
        if (force !== true) {
          const existing = await nearDuplicate(backend, content, replaces);
          if (existing !== undefined && replaces === undefined) {
            return ok({
              stored: false,
              existing,
              note:
                "Already known. To correct it, call again with replaces: " +
                "its memory_id; to keep both, force: true.",
            });
          }
          if (existing !== undefined && replaces !== undefined) {
            const result: Record<string, unknown> = { stored: false, existing };
            await forgetReplaced(backend, replaces, result);
            result.note =
              result.replaced === undefined
                ? "A stored memory already says this, so nothing was stored, and the memory to replace could not be forgotten."
                : "A stored memory already says this, so nothing was stored; the replaced memory was forgotten.";
            return ok(result);
          }
        }
        const written = await backend.remember(content, {
          session,
          occurred_at_unix_nanos,
          subject,
        });
        const result: Record<string, unknown> = { memory_id: written.memory_id };
        if (written.was_deduplicated) result.was_deduplicated = true;
        if (replaces !== undefined && replaces !== written.memory_id) {
          await forgetReplaced(backend, replaces, result);
        }
        return ok(result);
      } catch (err) {
        return fail(err);
      }
    },
  ),
  defineTool(
    "recall",
    {
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
      title: "Recall",
      description:
        "Ask a question, get the memories that answer it: `memories` of " +
        "{memory_id, text, at, similarity}, best first by Brain's ranking, " +
        "which weighs more than `similarity`. An old fact and its correction " +
        "can both appear: prefer what the user stated over what an agent " +
        "recorded, and ask when unclear. " +
        "Empty is a real answer. `evidence_complete: false`: more exists " +
        "than returned; raise `max_results`. To browse, `list_memories`.",
      inputSchema: {
        query: z.string().min(1).describe("What you want to know."),
        max_results: z.number().int().min(1).max(1000).optional(),
        subject: z
          .string()
          .min(1)
          .optional()
          .describe('A NAME the question is about ("Priya Nair"); does not filter.'),
        scope: z
          .enum(["space", "namespace"])
          .optional()
          .describe("Leave unset: a space refuses `namespace`."),
        include_graph: z
          .boolean()
          .optional()
          .describe("Add each hit's entities, statements and relations."),
        include_trace: z
          .boolean()
          .optional()
          .describe("Add the retrieval trace (~100 KB), to diagnose one bad answer."),
        detail,
      },
    },
    async (
      backend,
      { query, max_results, subject, scope, include_graph, include_trace, detail },
    ) => {
      try {
        const answer = await backend.recall(query, {
          max_results,
          subject,
          scope,
          include_graph,
          include_trace,
        });
        return shaped(detail, answer, recallAnswer);
      } catch (err) {
        return fail(err);
      }
    },
  ),
  defineTool(
    "forget",
    {
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
      },
      title: "Forget",
      description:
        "Delete ONE memory by id: wrong, private or noise. When a stored " +
        "memory already states the right fact, this alone is the correction; " +
        "otherwise `remember` the right one with `replaces`.",
      inputSchema: {
        memory_id: z.string().min(1),
        hard: z.boolean().optional().describe("Also zero the content now."),
      },
    },
    async (backend, { memory_id, hard }) => {
      try {
        return ok(await backend.forget(memory_id, hard ?? false));
      } catch (err) {
        return fail(err);
      }
    },
  ),
  defineTool(
    "list_memories",
    {
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
      title: "List memories",
      description:
        "Page through stored memories, newest first, for BROWSING or an " +
        "audit. To answer a question use `recall`.",
      inputSchema: {
        // Brain's MEMORY_LIST caps the page at 100.
        limit: z.number().int().min(1).max(100).optional(),
        cursor: cursor.optional(),
        dir: z.enum(["desc", "asc"]).optional(),
        include_tombstoned: includeTombstoned
          .optional()
          .describe("Does not reveal memories removed by `forget`."),
        detail,
      },
    },
    async (backend, { limit, cursor, dir, include_tombstoned, detail }) => {
      try {
        const listed = await backend.listMemories({
          limit,
          cursor,
          dir,
          include_tombstoned,
        });
        return shaped(detail, listed, (v) => page(v, "items", memoryItem));
      } catch (err) {
        return fail(err);
      }
    },
  ),
  defineTool(
    "inspect_memory",
    {
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
      title: "Inspect memory",
      description:
        "Everything behind ONE memory: extracted facts, provenance, scoring, " + "edges.",
      inputSchema: {
        memory_id: z.string().min(1),
      },
    },
    async (backend, { memory_id }) => {
      try {
        return ok(await backend.inspectMemory(memory_id));
      } catch (err) {
        return fail(err);
      }
    },
  ),
  defineTool(
    "materialize_directives",
    {
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
      title: "Materialize directives",
      description:
        "Stored directives as a system-prompt block. Reads namespace data, " +
        "not space memories.",
      inputSchema: {
        sessions: z.array(z.number().int().nonnegative()).optional(),
        top_k: z
          .number()
          .int()
          .min(1)
          .max(100)
          .optional()
          .describe("Directives to consider, 1 to 100."),
        min_confidence: z.number().min(0).max(1).optional(),
        categories: z.array(z.string()).optional(),
      },
    },
    async (backend, { sessions, top_k, min_confidence, categories }) => {
      try {
        return ok(
          await backend.materialiseDirectives({
            sessions,
            top_k,
            min_confidence,
            categories,
          }),
        );
      } catch (err) {
        return fail(err);
      }
    },
  ),

  defineTool(
    "encode_vector",
    {
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
      },
      title: "Store a pre-computed embedding",
      description:
        "Store a memory with a program-computed embedding; agents use " +
        "`remember`. Refused on a created space.",
      inputSchema: {
        text: z.string().min(1).describe("The text the vector was computed from."),
        vector: z
          .array(z.number())
          .min(1)
          .describe(
            "Length = `vector_dim` from `capabilities`; L2 norm in " +
              "[0.999000, 1.001000].",
          ),
        model_fingerprint: z
          .string()
          .regex(
            /^[0-9a-f]{32}$/,
            "model_fingerprint must be 32 lowercase hex characters (16 bytes)",
          )
          .describe("The index's embedding model id; ask the operator."),
        session: z.number().int().nonnegative().optional(),
        kind: z
          .enum(["episodic", "semantic"])
          .optional()
          .describe("`episodic` (default) or `semantic`."),
        salience_hint: z.number().min(0).max(1).optional(),
        deduplicate: z
          .boolean()
          .optional()
          .describe("Skip an identical existing memory."),
      },
    },
    async (
      backend,
      { text, vector, model_fingerprint, session, kind, salience_hint, deduplicate },
    ) => {
      try {
        return ok(
          await backend.encodeVector(text, vector, model_fingerprint, {
            session,
            kind,
            salience_hint,
            deduplicate,
          }),
        );
      } catch (err) {
        return fail(err);
      }
    },
  ),
];
