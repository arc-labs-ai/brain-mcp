/**
 * The brief form of read results: what an agent acts on, and nothing else.
 *
 * A stored memory, statement, entity or relation carries scoring internals,
 * log positions, extractor bookkeeping and timing alongside its content; over
 * a recall that was three quarters of every hit. The brief form keeps the
 * content, the ids an agent passes back to other tools, when a thing happened
 * or holds, and a memory hit's similarity. `detail: "full"` returns the backend's
 * body unchanged.
 *
 * Instants are ISO-8601 to the second. A zero or absent instant means "unset"
 * on the wire and is omitted.
 */

import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { ok, okFull } from "./result.js";

/** The `detail` argument every brief-shaped read tool takes. */
export const detail = z
  .enum(["brief", "full"])
  .optional()
  .describe('"full" adds internals, for diagnostics.');

export type Detail = "brief" | "full" | undefined;

type Row = Record<string, unknown>;

function row(value: unknown): Row {
  return typeof value === "object" && value !== null ? (value as Row) : {};
}

function rows(value: unknown): Row[] {
  return Array.isArray(value) ? value.map(row) : [];
}

/** A unix-nanosecond instant as ISO-8601, or undefined when unset. */
export function isoFromNanos(value: unknown): string | undefined {
  const nanos =
    typeof value === "bigint" || (typeof value === "string" && /^\d+$/.test(value))
      ? Number(value)
      : value;
  if (typeof nanos !== "number" || !Number.isFinite(nanos) || nanos <= 0)
    return undefined;
  const date = new Date(nanos / 1_000_000);
  if (Number.isNaN(date.getTime())) return undefined;
  return date.toISOString().replace(/\.\d{3}Z$/, "Z");
}

/** Keep only the entries whose value is set, in the order given. */
function present(entries: Row): Row {
  return Object.fromEntries(
    Object.entries(entries).filter(([, v]) => v !== undefined && v !== null),
  );
}

function score(value: unknown): number | undefined {
  return typeof value === "number" ? Math.round(value * 100) / 100 : undefined;
}

/** When a memory's event happened: its event time, else when it was stored. */
function memoryAt(m: Row): string | undefined {
  return isoFromNanos(m.occurred_at_unix_nanos) ?? isoFromNanos(m.created_at_unix_nanos);
}

/**
 * One recall hit: id, text, when, similarity — and its graph when asked for.
 * Hits arrive in Brain's ranked order, which fuses several retrievers and
 * post-fusion adjustments; `similarity` is the vector similarity alone, so it
 * need not decrease down the list.
 */
export function memoryHit(value: unknown): Row {
  const m = row(value);
  return present({
    memory_id: m.memory_id,
    text: m.text,
    speaker: m.speaker,
    at: memoryAt(m),
    similarity: score(m.similarity_score),
    graph: m.graph,
  });
}

const MAX_RECALL_FACTS = 4;

/** Distinct matched statement texts, in retained-hit and statement order. */
function recallFacts(hits: readonly unknown[]): string[] | undefined {
  const facts = new Set<string>();
  for (const hit of hits) {
    const statements = row(hit).matched_statements;
    if (!Array.isArray(statements)) continue;
    for (const statement of statements) {
      const { text } = row(statement);
      if (typeof text !== "string") continue;
      facts.add(text);
      if (facts.size === MAX_RECALL_FACTS) return [...facts];
    }
  }
  return facts.size > 0 ? [...facts] : undefined;
}

export function recallHit(value: unknown, members: readonly unknown[] = [value]): Row {
  const hit = memoryHit(value);
  hit.exchange = rows(row(value).exchange).map(turn => present({
    memory_id: turn.memory_id,
    text: turn.text,
    at: memoryAt(turn),
    speaker: turn.speaker,
    matched: turn.matched,
  }));
  const facts = recallFacts(members);
  if (facts !== undefined) hit.facts = facts;
  return hit;
}

/** One listed memory: id, text, when. */
export function memoryItem(value: unknown): Row {
  const m = row(value);
  return present({ memory_id: m.memory_id, text: m.text, at: memoryAt(m) });
}

/** One claim: what it says, how sure, when it holds, and its chain links. */
export function statement(value: unknown): Row {
  const s = row(value);
  return present({
    statement_id: s.statement_id,
    kind: s.kind,
    subject: s.subject,
    subject_name: s.subject_name,
    predicate: s.predicate,
    object: s.object,
    object_name: s.object_name,
    confidence: score(s.confidence),
    event_at: isoFromNanos(s.event_at_unix_nanos),
    valid_from: isoFromNanos(s.valid_from_unix_nanos),
    valid_to: isoFromNanos(s.valid_to_unix_nanos),
    state: s.state === "current" ? undefined : s.state,
    superseded_by: s.superseded_by,
    supersedes: s.supersedes,
    tombstoned: s.tombstoned === true ? true : undefined,
  });
}

/** One entity: id, type, names, attributes, and where it was merged to. */
export function entity(value: unknown): Row {
  const e = row(value);
  const aliases =
    Array.isArray(e.aliases) && e.aliases.length > 0 ? e.aliases : undefined;
  return present({
    entity_id: e.entity_id,
    entity_type_id: e.entity_type_id,
    canonical_name: e.canonical_name,
    aliases,
    attributes: e.attributes === "" ? undefined : e.attributes,
    mention_count: e.mention_count,
    merged_into: e.merged_into,
  });
}

/** One typed edge: its endpoints, how sure, when it holds, and its chain links. */
export function relation(value: unknown): Row {
  const r = row(value);
  return present({
    relation_id: r.relation_id,
    relation_type: r.relation_type,
    from_entity: r.from_entity,
    from_name: r.from_name,
    to_entity: r.to_entity,
    to_name: r.to_name,
    confidence: score(r.confidence),
    valid_from: isoFromNanos(r.valid_from_unix_nanos),
    valid_to: isoFromNanos(r.valid_to_unix_nanos),
    superseded_by: r.superseded_by,
    supersedes: r.supersedes,
    tombstoned: r.tombstoned === true ? true : undefined,
  });
}

/**
 * A recall answer: the hits, plus `evidence_complete` only when it is false
 * (the one case an agent acts on), and claims or a trace when present.
 */
export function recallAnswer(value: unknown, memories?: Row[]): Row {
  const r = row(value);
  const claims = Array.isArray(r.claims) && r.claims.length > 0 ? r.claims : undefined;
  return present({
    memories: memories ?? rows(r.memories).map((hit) => recallHit(hit)),
    evidence_complete: r.evidence_complete === false ? false : undefined,
    claims,
    trace: r.trace,
  });
}

/**
 * A page of records under `key`, each projected, with the cursor kept.
 * Everything else on the page is envelope.
 */
export function page(value: unknown, key: string, project: (v: unknown) => Row): Row {
  const p = row(value);
  return present({ [key]: rows(p[key]).map(project), next_cursor: p.next_cursor });
}

/** Render a read result: projected by default, the backend's body under `detail: "full"`. */
export function shaped(
  level: Detail,
  value: unknown,
  project: (v: unknown) => unknown,
): CallToolResult {
  return level === "full" ? okFull(value) : ok(project(value));
}
