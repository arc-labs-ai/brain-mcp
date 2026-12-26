/**
 * Storing, retrieving and removing memories — the core loop most agents need.
 *
 * Registered onto a server built in `../index.ts`; see that file for why the
 * surface is shaped this way and which operations are deliberately absent.
 */

import type { InspectCollection, MemoryRelatedGroup } from "@brain-db/sdk/http";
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
import { fail, ok, refuse } from "../result.js";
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

/** The most ids one `remember` call replaces. */
const MAX_REPLACES = 20;

/** The most verdicts one `memory_feedback` call carries; Brain refuses more. */
const MAX_FEEDBACK_VERDICTS = 64;

/**
 * Report the superseded and forgotten ids under `replaced` and each failed
 * forget under `replace_failed`. A failure never stops the others.
 */
async function forgetReplaced(
  backend: BrainBackend,
  memoryIds: readonly string[],
  result: Record<string, unknown>,
  supersededId?: string,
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
  const replacedIds = memoryIds.filter((id) => replaced.includes(id));
  if (supersededId !== undefined) replacedIds.unshift(supersededId);
  if (replacedIds.length > 0) result.replaced = replacedIds;
  if (failed.length > 0) result.replace_failed = failed;
}

const inspectCursor = z.string().min(1).optional();
const inspectCursors = z.strictObject({
  assertions: inspectCursor,
  detect_findings: inspectCursor,
  compose_used: inspectCursor,
  compose_unused: inspectCursor,
  compose_outcomes: inspectCursor,
  admit_outcomes: inspectCursor,
  admit_downgrades: inspectCursor,
  admit_diagnostics: inspectCursor,
} satisfies Record<InspectCollection, typeof inspectCursor>);

const inspectLimit = z
  .number()
  .int()
  .min(1)
  .max(0xffff_ffff)
  .optional()
  .describe("Trace page size. History, related and similar take 1 to 100.");
const inspectHistory = { limit: inspectLimit, cursor: cursor.optional() };
const inspectViews = {
  anatomy: {
    section_limit: z
      .number()
      .int()
      .min(1)
      .max(200)
      .optional()
      .describe("Section size, 1 to 200. Defaults to 50."),
    as_of: unixNanos.optional().describe("Anatomy at this instant."),
    trace: z.boolean().optional().describe("Include source context and receipts."),
    limit: inspectLimit,
    cursors: inspectCursors
      .optional()
      .describe("Per-collection cursors (requires trace)."),
  },
  record: {},
  history: inspectHistory,
  related: {
    ...inspectHistory,
    group: z
      .enum([
        "shared_entity",
        "shared_relation",
        "contradicts",
        "supersedes",
        "superseded_by",
        "same_exchange",
      ] satisfies MemoryRelatedGroup["group"][])
      .optional()
      .describe("Group required with cursor."),
  },
  similar: {
    limit: inspectLimit,
    min_score: z.number().min(0).max(1).optional(),
    same_speaker: z.boolean().optional(),
  },
};

const speakerFilter = z.string().min(1).optional().describe("Filter by speaker.");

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
        "Save durable decisions, reasons, constraints, conventions or ownership in one existing space. " +
        "Silently save one standalone sentence. Exclude secrets, file contents, repo facts and repeats. " +
        "A near-duplicate check hit returns `existing` without writing. Put the wrong id first in `replaces` to supersede it and retain history. " +
        "Other ids are soft-forgotten. An existing correction soft-forgets all listed ids. See `replace_failed`.",
      inputSchema: {
        content: z
          .string()
          .min(1)
          // The MCP transport caps a request body at 1 MB; over that the
          // client sees a transport crash rather than a tool error.
          .max(262_144, "content must be at most 262144 characters (~256 KB)")
          .describe("Up to 262,144 UTF-16 code units."),
        creator: z.string().optional().describe("Memory author."),
        replaces: z
          .array(z.string().min(1))
          .min(1)
          .max(MAX_REPLACES)
          .optional()
          .describe("1 to 20 memory ids to correct."),
        force: z
          .boolean()
          .optional()
          .describe(
            "Skip near-duplicate check. A supplied creator or content over 2,000 UTF-16 code units also skips it.",
          ),
        session: z.number().int().nonnegative().optional().describe("Storage session."),
        created_at: unixNanos
          .optional()
          .describe("Said-at time (ISO-8601 or Unix ns, default now)."),
        client_request_id: z
          .string()
          .min(1)
          .refine((id) => Buffer.byteLength(id, "utf8") <= 128, {
            message: "client_request_id must be 1 to 128 UTF-8 bytes",
          })
          .optional()
          .describe("Provenance ID (1–128 UTF-8 bytes)."),
        subject: endUserSubject
          .optional()
          .describe("End user, required without a configured subject."),
      },
    },
    async (
      backend,
      {
        content,
        creator,
        replaces,
        force,
        session,
        created_at,
        client_request_id,
        subject,
      },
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
        const opts = { creator, session, created_at, client_request_id, subject };
        const [first, ...remaining] = replaces ?? [];
        if (first !== undefined) {
          const written = await backend.supersedeMemory(first, content, opts);
          const result: Record<string, unknown> = { memory_id: written.memory_id };
          const retired = [...new Set(remaining)].filter(
            (id) =>
              id !== first && id !== written.superseded_id && id !== written.memory_id,
          );
          await forgetReplaced(backend, retired, result, written.superseded_id);
          return ok(result);
        }
        const written = await backend.remember(content, opts);
        const result: Record<string, unknown> = { memory_id: written.memory_id };
        if (written.was_deduplicated) result.was_deduplicated = true;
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
        "Find ranked `memories` in one existing space ({memory_id, text, creator?, at, similarity}). " +
        "Facts may coexist with corrections. Prefer the user's word and clarify ambiguity. " +
        "Brief recall of up to 20 results keeps the newest same-claim hit and lists older IDs in `collapsed`. " +
        "`claims`: up to four per hit. `sets`: members and counts. Truncation reports " +
        '"budget" with exact `total` or "deadline" with lower bound `total_at_least`. ' +
        "Raise `max_results` if results were cut short. `evidence_complete: false` flags gaps. " +
        "`degraded` means a memory may be missing (`semantic_partial` timed out, " +
        "`slots_partial` bound only some named subjects, " +
        "`semantic_approximate` used an approximate index). Browse with `list_memories`.",
      inputSchema: {
        query: z.string().min(1).describe("Question to answer."),
        max_results: z
          .number()
          .int()
          .min(1)
          .max(1000)
          .optional()
          .describe("Return up to 1,000 results (brief defaults to 10)."),
        subject: z.string().min(1).optional().describe("Subject name (no filtering)."),
        include_graph: z
          .boolean()
          .optional()
          .describe("Graph data (detail: full for backend fields)."),
        include_trace: z.boolean().optional().describe("Retrieval trace (~100 KB)."),
        speaker: speakerFilter,
        time_window: z
          .strictObject({
            from_unix_nanos: unixNanos.optional().describe("Inclusive said-at bound."),
            until_unix_nanos: unixNanos.optional().describe("Exclusive said-at bound."),
            reference_unix_nanos: unixNanos
              .optional()
              .describe("Anchor dates in the question that omit the year."),
          })
          .optional()
          .describe(
            "Boost said-at matches using one or both ordered bounds or a reference instant alone.",
          ),
        detail,
      },
    },
    async (
      backend,
      {
        query,
        max_results,
        subject,
        include_graph,
        include_trace,
        speaker,
        time_window,
        detail,
      },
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
          speaker,
          time_window,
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
        "Soft-delete by default in the selected space. If the correction still needs storing, use `remember` with `replaces`.",
      inputSchema: {
        memory_id: z.string().min(1),
        hard: z
          .boolean()
          .optional()
          .describe("Also zero the content. Hard forget is irreversible."),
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
        "Browse one existing space in creation order (newest first by default). " +
        "Page via `next_cursor` (`meta.next_cursor` in full detail). Ask with `recall`.",
      inputSchema: {
        // Brain's MEMORY_LIST caps the page at 100.
        limit: z
          .number()
          .int()
          .min(1)
          .max(100)
          .optional()
          .describe("1 to 100 per page. Defaults to 50."),
        cursor: cursor.optional(),
        dir: z
          .enum(["desc", "asc"])
          .optional()
          .describe("desc is newest first, asc is oldest first."),
        state: z
          .enum(["current", "superseded", "forgotten"])
          .optional()
          .describe("Defaults to `current`."),
        q: z.string().optional().describe("Filter by text."),
        speaker: speakerFilter,
        ingested_from: unixNanos
          .optional()
          .describe("Ingestion start, at or before ingested_to."),
        ingested_to: unixNanos.optional().describe("Ingestion end."),
        detail,
      },
    },
    async (backend, { detail, ...filters }) => {
      try {
        const listed = await backend.listMemories(filters);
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
        "Inspect a memory in the selected space. Default `anatomy`: facts, provenance, scores and edges. " +
        "Trace adds source context, paged assertions and stage receipts. `record`: canonical data and lifecycle. " +
        "`history`: paged changes. `related`: grouped connections. `similar`: ranked matches. " +
        "Each view takes only its own options. Anatomy paging requires `trace: true`.",
      strictInput: true,
      inputSchema: {
        memory_id: z.string().min(1),
        view: z
          .enum(["anatomy", "record", "history", "related", "similar"])
          .default("anatomy"),
        ...inspectViews.anatomy,
        ...inspectViews.related,
        ...inspectViews.similar,
      },
    },
    async (backend, { memory_id, view, ...options }) => {
      const foreign = Object.keys(options).find(
        (key) => !Object.hasOwn(inspectViews[view], key),
      );
      if (foreign !== undefined) {
        return refuse(
          `${foreign} is not accepted for the ${view} view`,
          "remove the argument or select its view",
        );
      }
      const {
        section_limit,
        as_of,
        trace,
        limit,
        cursors,
        cursor,
        group,
        min_score,
        same_speaker,
      } = options;
      if (
        view === "anatomy" &&
        trace !== true &&
        (limit !== undefined || cursors !== undefined)
      ) {
        return refuse(
          "anatomy paging requires trace: true",
          "enable trace or omit limit and cursors",
        );
      }
      if (view !== "anatomy" && limit !== undefined && limit > 100) {
        return refuse(
          "limit must be at most 100 for this view",
          "use a limit from 1 to 100",
        );
      }
      try {
        switch (view) {
          case "anatomy":
            return ok(
              await backend.inspectMemory(memory_id, {
                section_limit,
                as_of,
                trace,
                limit,
                cursors,
              }),
            );
          case "record":
            return ok(await backend.memoryRecord(memory_id));
          case "history":
            return ok(await backend.memoryHistory(memory_id, { limit, cursor }));
          case "related":
            return ok(await backend.memoryRelated(memory_id, { group, limit, cursor }));
          case "similar":
            return ok(
              await backend.memorySimilar(memory_id, { limit, min_score, same_speaker }),
            );
        }
      } catch (err) {
        return fail(err);
      }
    },
  ),
  defineTool(
    "memory_lifecycle",
    {
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
      },
      title: "Memory lifecycle",
      description:
        "In the selected space, `restore` undoes soft forget within the restore window. " +
        "`reextract` requests fresh extraction. Hard-forgotten memories cannot be restored.",
      inputSchema: {
        memory_id: z.string().min(1),
        action: z.enum(["restore", "reextract"]),
      },
    },
    async (backend, { memory_id, action }) => {
      try {
        return ok(
          action === "restore"
            ? await backend.restoreMemory(memory_id)
            : await backend.reextractMemory(memory_id),
        );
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
        "List speakers of current memories in one existing space (stable order). " +
        "Page via `meta.next_cursor`. Filter by `speaker` in `recall` or `list_memories`.",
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
        "Rate 1 to 64 distinct `recall` IDs in the selected space: " +
        "`used`, `not_used` or `wrong` (false content only). Ratings guide ranking. Correct via `remember` and `replaces`. " +
        "Missing namespace ids are `unknown` and unrecorded. Foreign namespace ids are refused.",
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
        "Format the selected space's current textual preferences for a system prompt. Omit `sessions`.",
      inputSchema: {
        sessions: z
          .array(z.number().int().nonnegative())
          .optional()
          .describe("Brain refuses nonempty session filters."),
        top_k: z
          .number()
          .int()
          .min(1)
          .max(100)
          .optional()
          .describe("1 to 100 directives. Defaults to 20."),
        min_confidence: z.number().min(0).max(1).optional(),
        categories: z
          .array(z.string())
          .optional()
          .describe(
            "Local or qualified predicates, up to 32 entries of 1 to 64 UTF-8 bytes each.",
          ),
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
        "Store a precomputed embedding. Agents use `remember`. " +
        "Refused on a created space. Calls without a space fail with space required.",
      inputSchema: {
        text: z.string().min(1).describe("Embedded text."),
        vector: z
          .array(z.number())
          .min(1)
          .describe(
            "Length from `capabilities` (`vector_dim`), L2 norm " +
              "[0.999000, 1.001000].",
          ),
        model_fingerprint: z
          .string()
          .regex(
            /^[0-9a-f]{32}$/,
            "model_fingerprint must be 32 lowercase hex characters (16 bytes)",
          )
          .describe("Index model ID (ask the operator)."),
        session: z.number().int().nonnegative().optional(),
        kind: z
          .enum(["episodic", "semantic"])
          .optional()
          .describe("Default: `episodic`."),
        salience_hint: z.number().min(0).max(1).optional(),
        deduplicate: z.boolean().optional().describe("Skip identical memories."),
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
