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

/** How many characters of a full ISO-8601 date-time each precision keeps. */
const PRECISION_LENGTH: Record<string, number> = {
  year: 4,
  season: 7,
  month: 7,
  week: 10,
  day: 10,
  part_of_day: 10,
  hour: 16,
  minute: 16,
  second: 19,
  nanos: 19,
};

function pad(value: unknown, width: number): string | undefined {
  return typeof value === "number" && Number.isInteger(value)
    ? String(value).padStart(width, "0")
    : undefined;
}

/** A civil wall-clock reading as ISO-8601 with no zone, or undefined when malformed. */
function civilIso(civil: Row): string | undefined {
  const parts = [
    pad(civil.year, 4),
    pad(civil.month, 2),
    pad(civil.day, 2),
    pad(civil.hour, 2),
    pad(civil.minute, 2),
    pad(civil.second, 2),
  ];
  if (parts.some((part) => part === undefined)) return undefined;
  const [year, month, day, hour, minute, second] = parts;
  return `${year}-${month}-${day}T${hour}:${minute}:${second}`;
}

/**
 * A source's creation time as ISO-8601, cut to its stated precision: an
 * instant in UTC with `Z` when it keeps a time of day, a civil reading as the
 * wall clock gave it.
 */
function createdAtIso(value: unknown): string | undefined {
  const created = row(value);
  const point = row(created.value);
  const length =
    typeof created.precision === "string"
      ? PRECISION_LENGTH[created.precision]
      : undefined;
  if (length === undefined) return undefined;
  if (point.instant !== undefined) {
    const iso = isoFromNanos(point.instant)?.slice(0, length);
    return iso === undefined || length <= 10 ? iso : `${iso}Z`;
  }
  return civilIso(row(point.civil))?.slice(0, length);
}

/** When a memory's source was created, else when Brain ingested it. */
function memoryAt(m: Row): string | undefined {
  return createdAtIso(m.created_at) ?? isoFromNanos(m.ingested_at);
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
    creator: m.creator,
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
      creator: turn.creator,
      matched: turn.matched,
    }),
  );
  const claims = recallClaims(members);
  if (claims !== undefined) hit.claims = claims;
  return hit;
}

/**
 * A set member: the end of its claim the member holds (the claim's value, or
 * its holder when the set's holder is the claim's object), `not` when denied,
 * then its qualifiers; and how many occurrences cite it. Undefined when that
 * end has no readable text.
 */
function setMember(value: unknown): Row | undefined {
  const m = row(value);
  const c = row(m.claim);
  const stated =
    m.role === "subject"
      ? (entityName(c.holder) ??
        (typeof c.subject_text === "string" ? c.subject_text : undefined))
      : claimValue(c.value);
  if (stated === undefined) return undefined;
  const denied = c.polarity === "negative" ? "not " : "";
  return {
    value: `${denied}${stated}${claimQualifiers(c)}`,
    occurrences: m.occurrence_total,
  };
}

/** A set's reading labels across its spans, distinct, in cue order. */
function setReadings(spans: readonly unknown[]): string[] {
  const labels = new Set<string>();
  for (const span of spans) {
    for (const reading of rows(row(span).readings)) {
      if (typeof reading.label === "string") labels.add(reading.label);
    }
  }
  return [...labels];
}

/**
 * One set describes its holder, the readings bounded by its spans, and its
 * members with their occurrence counts. A set with `truncation: "budget"`
 * carries the exact `total`. A set with `truncation: "deadline"` carries
 * `total_at_least`, a lower bound on the member count. An uncut set omits
 * `truncation`, `total`, and `total_at_least`.
 */
function recallSet(value: unknown): Row {
  const s = row(value);
  return present({
    holder: entityName(s.holder),
    readings: setReadings(rows(s.spans)),
    members: rows(s.members)
      .map(setMember)
      .filter((m): m is Row => m !== undefined),
    truncation: s.truncation,
    total: s.truncation === "budget" ? s.total : undefined,
    total_at_least: s.truncation === "deadline" ? s.total : undefined,
  });
}

/** One listed memory: id, text, when. */
export function memoryItem(value: unknown): Row {
  const m = row(value);
  return present({ memory_id: m.memory_id, text: m.text, at: memoryAt(m) });
}

/** A page of listed memories: the rows under `items`, and the cursor for the next page. */
export function memoryPage(value: unknown): Row {
  const p = row(value);
  return present({
    items: rows(p.data).map(memoryItem),
    next_cursor: row(p.meta).next_cursor,
  });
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
 * (the one case an agent acts on), and `degraded`, claims, sets or a trace
 * when present. `degraded` names the part of the read the answer was served
 * without, so a missing hit can mean the read was cut, not that nothing exists.
 */
export function recallAnswer(value: unknown, memories?: Row[]): Row {
  const r = row(value);
  const claims = Array.isArray(r.claims) && r.claims.length > 0 ? r.claims : undefined;
  const sets = rows(r.sets).map(recallSet);
  return present({
    memories: memories ?? rows(r.memories).map((hit) => recallHit(hit)),
    evidence_complete: r.evidence_complete === false ? false : undefined,
    degraded: r.degraded,
    claims,
    sets: sets.length > 0 ? sets : undefined,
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
