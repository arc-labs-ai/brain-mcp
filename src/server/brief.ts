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

const MAX_RECALL_CLAIMS = 4;

/** An entity by its name, else its id. */
function entityName(value: unknown): string | undefined {
  const e = row(value);
  const name = typeof e.name === "string" ? e.name : e.id;
  return typeof name === "string" ? name : undefined;
}

/** A claim value as text: an entity's name, a literal, a quantity range with its unit, a stated time. */
function claimValue(value: unknown): string | undefined {
  const v = row(value);
  switch (v.type) {
    case "entity":
      return entityName(v.entity);
    case "literal":
      return typeof v.text === "string" ? v.text : undefined;
    case "quantity": {
      if (typeof v.value !== "string") return undefined;
      const amount = typeof v.high === "string" ? `${v.value}–${v.high}` : v.value;
      return typeof v.unit === "string" ? `${amount} ${v.unit}` : amount;
    }
    case "time":
      return typeof v.stated === "string" ? v.stated : undefined;
    default:
      return undefined;
  }
}

/**
 * The qualifiers a claim is not plain without, in brackets: a modality other
 * than actual, a currency other than current, and the event day.
 */
function claimQualifiers(c: Row): string {
  const day = isoFromNanos(c.event_at_unix_nanos)?.slice(0, 10);
  const marks = [
    c.modality !== "actual" && typeof c.modality === "string" ? c.modality : undefined,
    c.currency !== "current" && typeof c.currency === "string" ? c.currency : undefined,
    day,
  ].filter((mark): mark is string => mark !== undefined);
  return marks.length > 0 ? ` [${marks.join(", ")}]` : "";
}

/**
 * One claim as a line: `holder · relation · value`, the relation prefixed
 * `not` when the source denies it, then its qualifiers. Undefined when the
 * claim carries no readable relation or value.
 */
function claimLine(value: unknown): string | undefined {
  const c = row(value);
  const label = row(c.relation).label;
  const stated = claimValue(c.value);
  if (typeof label !== "string" || stated === undefined) return undefined;
  const holder =
    entityName(c.holder) ?? (typeof c.subject_text === "string" ? c.subject_text : "?");
  const relation = c.polarity === "negative" ? `not ${label}` : label;
  return `${holder} · ${relation} · ${stated}${claimQualifiers(c)}`;
}

/** Distinct claim lines, in retained-hit and claim order, at most four. */
function recallClaims(hits: readonly unknown[]): string[] | undefined {
  const claims = new Set<string>();
  for (const hit of hits) {
    for (const claim of rows(row(hit).claims)) {
      const line = claimLine(claim);
      if (line === undefined) continue;
      claims.add(line);
      if (claims.size === MAX_RECALL_CLAIMS) return [...claims];
    }
  }
  return claims.size > 0 ? [...claims] : undefined;
}

export function recallHit(value: unknown, members: readonly unknown[] = [value]): Row {
  const hit = memoryHit(value);
  hit.exchange = rows(row(value).exchange).map((turn) =>
    present({
      memory_id: turn.memory_id,
      text: turn.text,
      at: memoryAt(turn),
      speaker: turn.speaker,
      matched: turn.matched,
    }),
  );
  const claims = recallClaims(members);
  if (claims !== undefined) hit.claims = claims;
  return hit;
}

/** A facet member as text: its value, `not` when denied, then its qualifiers. */
function facetMember(value: unknown): string | undefined {
  const c = row(row(value).claim);
  const stated = claimValue(c.value);
  if (stated === undefined) return undefined;
  const denied = c.polarity === "negative" ? "not " : "";
  return `${denied}${stated}${claimQualifiers(c)}`;
}

/**
 * One facet: who holds it, under what key, and its members' values; `total`
 * only when the server listed fewer members than it holds.
 */
function facet(value: unknown): Row {
  const f = row(value);
  return present({
    holder: entityName(f.holder),
    key: row(f.key).label,
    members: rows(f.members)
      .map(facetMember)
      .filter((m): m is string => m !== undefined),
    total: f.truncated === true ? f.total : undefined,
  });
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
 * (the one case an agent acts on), and claims, facets or a trace when present.
 */
export function recallAnswer(value: unknown, memories?: Row[]): Row {
  const r = row(value);
  const claims = Array.isArray(r.claims) && r.claims.length > 0 ? r.claims : undefined;
  const facets = rows(r.facets).map(facet);
  return present({
    memories: memories ?? rows(r.memories).map((hit) => recallHit(hit)),
    evidence_complete: r.evidence_complete === false ? false : undefined,
    claims,
    facets: facets.length > 0 ? facets : undefined,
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
