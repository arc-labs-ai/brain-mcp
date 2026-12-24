/**
 * Storing, retrieving and removing memories — the core loop most agents need.
 *
 * Registered onto a server built in `../index.ts`; see that file for why the
 * surface is shaped this way and which operations are deliberately absent.
 */

import { z } from "zod";
import type { BrainBackend } from "../../backend/index.js";
import {
  detail,
  memoryHit,
  memoryPage,
  recallAnswer,
  recallHit,
  shaped,
} from "../brief.js";
import { ClaimFold, type FoldableHit, cosine } from "../collapse.js";
import { fail, ok } from "../result.js";
import { cursor, endUserSubject, listPage, unixNanos } from "../schema.js";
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
  excluding: readonly string[],
): Promise<Record<string, unknown> | undefined> {
  if (content.length > NEAR_DUPLICATE_MAX_CHARS) return undefined;
  try {
    const answer = await backend.recall(content, {
      max_results: NEAR_DUPLICATE_CANDIDATES,
    });
    let best: (typeof answer.memories)[number] | undefined;
    for (const hit of answer.memories ?? []) {
      if (excluding.includes(hit.memory_id)) continue;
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

/** The most ids one `remember` call forgets through `replaces`. */
const MAX_REPLACES = 20;

/** The most verdicts one `memory_feedback` call carries; Brain refuses more. */
const MAX_FEEDBACK_VERDICTS = 64;

/**
 * Forget each of `memoryIds`, listing the forgotten under `replaced` and each
 * failure under `replace_failed`. A failure never stops the others.
 */
async function forgetReplaced(
  backend: BrainBackend,
  memoryIds: readonly string[],
  result: Record<string, unknown>,
): Promise<void> {
  const replaced: string[] = [];
  const failed: string[] = [];
  await Promise.all(
    memoryIds.map(async (id) => {
      try {
        await backend.forget(id, false);
        replaced.push(id);
      } catch (err) {
        failed.push(
          `${id} was not forgotten: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }),
  );
  if (replaced.length > 0)
    result.replaced = memoryIds.filter((id) => replaced.includes(id));
  if (failed.length > 0) result.replace_failed = failed;
}

/** How many memories a recall returns when the caller does not say. */
const DEFAULT_RECALL_RESULTS = 10;

/**
 * Recalls asking for more than this many memories are returned unfolded: the
 * fold reads hits' embeddings, and a large recall is for evidence, where every
 * record counts.
 */
const FOLD_MAX_RESULTS = 20;

/**
 * A recall answer with same-claim hits folded, cut to `want` entries.
 *
 * Hits are admitted in rank order, and an embedding is read only for a hit
 * that may be shown: the first `want`, then as many more as folding freed.
 * Once one embedding read fails, the rest of the hits are admitted unfolded,
 * so a refused read (a rate limit) is never repeated within one recall.
 * `evidence_complete` is false when a fetched hit is neither shown nor folded.
 */
async function foldedRecall(
  backend: BrainBackend,
  answer: { memories?: unknown; evidence_complete?: unknown },
  want: number,
): Promise<Record<string, unknown>> {
  const hits = (Array.isArray(answer.memories) ? answer.memories : []) as FoldableHit[];
  const vectors = new Map<string, Float32Array | undefined>();
  let reading = hits.length > 1;
  const read = async (hit: FoldableHit) => {
    if (!reading || vectors.has(hit.memory_id)) return;
    try {
      vectors.set(hit.memory_id, await backend.memoryVector(hit.memory_id));
    } catch {
      // An unread embedding leaves its hit unfolded; it never fails the recall.
      reading = false;
    }
  };
  const fold = new ClaimFold<FoldableHit>((a, b) =>
    cosine(vectors.get(a.memory_id), vectors.get(b.memory_id)),
  );
  let next = 0;
  while (next < hits.length && fold.size < want) {
    const batch = hits.slice(next, next + (want - fold.size));
    next += batch.length;
    await Promise.all(batch.map(read));
    for (const hit of batch) fold.add(hit);
  }
  const entries = fold.entries().slice(0, want);
  const accounted = entries.reduce((n, e) => n + 1 + e.collapsed.length, 0);
  const memories = entries.map(({ hit, members, collapsed }) => {
    const row = recallHit(hit, members);
    if (collapsed.length > 0) row.collapsed = collapsed;
    return row;
  });
  return recallAnswer(
    {
      ...answer,
      evidence_complete: accounted < hits.length ? false : answer.evidence_complete,
    },
    memories,
  );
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
        "is stored and `existing` names it. To correct, pass the wrong " +
        "memories' ids (with their `collapsed` ids) as `replaces`; they are " +
        "forgotten. If a stored memory already says the correction, nothing " +
        "new is stored. Provide subject unless the caller already has a configured subject.",
      inputSchema: {
        content: z
          .string()
          .min(1)
          // The MCP transport caps a request body at 1 MB; over that the
          // client sees a transport crash rather than a tool error.
          .max(262_144, "content must be at most 262144 characters (~256 KB)")
          .describe("The text to remember, up to ~256 KB."),
        creator: z.string().optional().describe("The author of the memory, if known."),
        replaces: z
          .array(z.string().min(1))
          .min(1)
          .max(MAX_REPLACES)
          .optional()
          .describe("Ids this corrects; forgotten once it is stored."),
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
        created_at: unixNanos
          .optional()
          .describe(
            "When it was said or written, if not now. ISO-8601 or unix nanoseconds.",
          ),
        subject: endUserSubject
          .optional()
          .describe(
            "End user for this write. Required unless the caller has a configured subject.",
          ),
      },
    },
    async (
      backend,
      { content, creator, replaces, force, session, created_at, subject },
    ) => {
      try {
        backend.requireRememberSubject(subject);
        if (force !== true && creator === undefined) {
          const existing = await nearDuplicate(backend, content, replaces ?? []);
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
            await forgetReplaced(backend, [...new Set(replaces)], result);
            result.note =
              result.replace_failed === undefined
                ? "A stored memory already says this, so nothing was stored; the replaced memories were forgotten."
                : "A stored memory already says this, so nothing was stored, and some memories to replace could not be forgotten.";
            return ok(result);
          }
        }
        const written = await backend.remember(content, {
          creator,
          session,
          created_at,
          subject,
        });
        const result: Record<string, unknown> = { memory_id: written.memory_id };
        if (written.was_deduplicated) result.was_deduplicated = true;
        const retired = [...new Set(replaces ?? [])].filter(
          (id) => id !== written.memory_id,
        );
        if (retired.length > 0) await forgetReplaced(backend, retired, result);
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
        "The memories that answer a question: `memories` of " +
        "{memory_id, text, creator?, at, similarity}, ranked by Brain, " +
        "which weighs more than `similarity`. A fact and its correction can " +
        "both appear: prefer the user's word over an agent's; ask when unclear. " +
        "Same-claim hits fold into the newest; `collapsed` lists the rest. " +
        "When present, `claims` lists up to four per entry as " +
        "`holder · relation · value [qualifiers]`, and `sets` lists one holder's " +
        "members under the readings a cue bound, each with its occurrence " +
        'count. A cut set carries `truncation`: `"budget"` with the exact ' +
        '`total`, or `"deadline"` with `total_at_least`, a lower bound; ' +
        "an uncut set has none. " +
        "Empty is a real answer. `evidence_complete: false`: more exists " +
        "than returned; raise `max_results`. `degraded` (`semantic_partial`: " +
        "timed out, `semantic_approximate`: approximate index): a memory may " +
        "be missing. To browse, `list_memories`.",
      inputSchema: {
        query: z.string().min(1).describe("What you want to know."),
        max_results: z.number().int().min(1).max(1000).optional(),
        subject: z
          .string()
          .min(1)
          .optional()
          .describe('A NAME the question is about ("Priya Nair"); does not filter.'),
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
      { query, max_results, subject, include_graph, include_trace, detail },
    ) => {
      try {
        const want = max_results ?? DEFAULT_RECALL_RESULTS;
        const folding = detail !== "full" && want <= FOLD_MAX_RESULTS;
        const answer = await backend.recall(query, {
          // Fetch twice what was asked so folding still fills `want` entries.
          max_results: folding ? want * 2 : max_results,
          subject,
          include_graph,
          include_trace,
        });
        if (!folding) return shaped(detail, answer, recallAnswer);
        return ok(await foldedRecall(backend, answer, want));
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
        state: z
          .enum(["current", "superseded", "forgotten"])
          .optional()
          .describe("Which memories: `current` (default), `superseded` or `forgotten`."),
        detail,
      },
    },
    async (backend, { limit, cursor, dir, state, detail }) => {
      try {
        const listed = await backend.listMemories({ limit, cursor, dir, state });
        return shaped(detail, listed, memoryPage);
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
    "list_speakers",
    {
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
      title: "List speakers",
      description:
        "Who is mentioned or remembered in this space: one page of the " +
        "speakers' names, `{data: [{name}], meta}`. To ask about one, `recall`.",
      inputSchema: {
        // Brain's speakers page caps at 100.
        limit: z.number().int().min(1).max(100).optional(),
        cursor: listPage.cursor,
      },
    },
    async (backend, { limit, cursor }) => {
      try {
        return ok(await backend.listMemorySpeakers({ limit, cursor }));
      } catch (err) {
        return fail(err);
      }
    },
  ),
  defineTool(
    "memory_feedback",
    {
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
      },
      title: "Memory feedback",
      description:
        "After a `recall`, report which memories you `used`, which you did " +
        "not (`not_used`) and which were `wrong`: `wrong` is only for a memory " +
        "whose content is false. A ranking signal, not a correction; to " +
        "correct, `remember` with `replaces`.",
      inputSchema: {
        items: z
          .array(
            z.object({
              memory_id: z
                .string()
                .regex(/^[0-9]+$/, "memory_id is a decimal memory id from `recall`"),
              verdict: z.enum(["used", "not_used", "wrong"]),
            }),
          )
          .min(1)
          .max(MAX_FEEDBACK_VERDICTS)
          .refine(
            (items) => new Set(items.map((item) => item.memory_id)).size === items.length,
            { message: "each memory takes one verdict" },
          ),
      },
    },
    async (backend, { items }) => {
      try {
        return ok(await backend.memoryFeedback(items));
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
