/**
 * The tool layer's view of Brain: each method maps one tool's arguments onto a
 * `@brain-db/sdk` HTTP call and returns the answer under the wire's field
 * names.
 *
 * One instance per CALLER, not per process: the instance closes over the
 * credential the caller presented and the scope the caller named, and every
 * request goes out as that credential in that scope.
 *
 * The scope is two optional headers, sent on every request when set:
 *
 * - `x-brain-space` picks the space. A namespace-scoped key must name one on
 *   every memory route; a space-scoped key may omit it or repeat its own space,
 *   and any other value is refused by the gateway.
 * - `x-brain-subject` names the end user a write is filed under. A tool that
 *   takes its own `subject` sends that instead for its one call.
 *
 * Requests are not retried here. A tool call reports a refusal with the wait
 * the server asked for, and the agent decides whether to repeat it.
 */

import {
  BrainHttpClient,
  BrainHttpError,
  type EdgeKind,
  type LifecycleObligation,
  type LifecycleState,
  type MemoryFeedbackVerdict,
  type MemoryHistoryQuery,
  type MemoryInspectQuery,
  type MemoryKind,
  type MemoryRelatedQuery,
  type MemoryStateFilter,
  type MemorySupersedeInput,
  type MemoryTimestamp,
  NO_HTTP_RETRY,
  type Named,
  type RetireReason,
  type SourceContext,
  type StatementObject,
  type StatementValue,
} from "@brain-db/sdk/http";
import { z } from "zod";
import { brainClientHeader } from "../client-identity.js";
import type { Config } from "../config/index.js";
import type {
  MemoryInspectDto,
  RouteResponse,
  StatementObjectDto,
  StatementValueDto,
  SubscriptionEventDto,
} from "./contract-types.js";
import { EmbeddingCache } from "./embeddings.js";
import { toWire } from "./wire.js";

export { EmbeddingCache };

/**
 * What `inspect_memory` reports in place of the raw embedding.
 *
 * Enough to answer "is there an embedding and is it sane" and nothing more:
 * the floats themselves are not something an agent can act on.
 */
export interface EmbeddingSummary {
  note: string;
  dimensions: number;
  magnitude: number;
}

/**
 * The inspect record with its embedding replaced by a description of it.
 *
 * Constrained on `vector` so that if the contract stops carrying a list of
 * floats there, this stops compiling rather than quietly summarising
 * something else.
 */
type WithSummarisedVector<T extends { vector?: number[] }> = Omit<T, "vector"> & {
  vector: EmbeddingSummary;
};

/** `GET /v1/memories/{id}/inspect` as this client passes it on. */
export type InspectedMemory = WithSummarisedVector<MemoryInspectDto>;

type FeedObligation = Omit<LifecycleObligation, "token"> & { token: string };

function feedObligation({ stage, item, token }: LifecycleObligation): FeedObligation {
  return { stage, item, token: token.toString() };
}

type FeedState<T = LifecycleState> = T extends LifecycleState
  ? {
      [K in keyof T]: T[K] extends LifecycleObligation
        ? FeedObligation
        : T[K] extends bigint
          ? string
          : T[K];
    }
  : never;

function feedState(state: LifecycleState): FeedState {
  switch (state.state) {
    case "queued":
    case "started":
    case "retrying":
    case "skipped":
      return { state: state.state, obligation: feedObligation(state.obligation) };
    case "completed":
      return {
        state: state.state,
        obligation: feedObligation(state.obligation),
        count: state.count.toString(),
      };
    case "replaced":
      return {
        state: state.state,
        obligation: feedObligation(state.obligation),
        replacement: feedObligation(state.replacement),
      };
    case "accepted":
    case "repair_started":
    case "settled":
    case "failed":
    case "halted":
      return state;
  }
}

/** One change, lifecycle transition or missed range from the feed. */
export type DrainedEvent =
  | SubscriptionEventDto
  | {
      kind: "lifecycle";
      cursor: string;
      position: string;
      write_lsn: string;
      member: number;
      attempt: string;
      state: FeedState;
    }
  | { kind: "lagged"; cursor: string; first_missed: string; last_missed: string };

/**
 * The body `POST /v1/statements` and `.../supersede` both take — the supersede
 * body is a flattened create, not a wrapper, so one type serves both.
 */
export interface StatementBody {
  /** `fact` | `preference` | `event` | `attribute` | `relation` | `directive`. */
  kind: string;
  /** The subject entity (UUID). */
  subject: string;
  predicate: string;
  /**
   * The object of the claim, in the tagged shape the contract uses on both
   * sides — `POST /v1/statements` takes exactly what `GET` returns, so there
   * is one representation rather than two that can drift.
   *
   * Note which ids are which: entity and statement ids are UUID strings, a
   * MEMORY id is a 128-bit decimal string. Rendering a memory id as a UUID
   * produced something that looked right and could not be fed back into
   * `inspect_memory`, `link` or a recall's memory refs.
   */
  object: StatementObjectDto;
  /** `[0,1]`; the server defaults to certain. */
  confidence?: number;
  /** When the content HAPPENED. */
  event_at_unix_nanos?: number;
  /** When the claim starts being held true. `0`/omitted = now. */
  valid_from_unix_nanos?: number;
  /** When it stops. `0`/omitted = still valid. */
  valid_to_unix_nanos?: number;
  extractor_id?: number;
  schema_version?: number;
  session_id?: number;
  /** Memory ids this claim rests on (128-bit decimal strings). */
  evidence?: string[];
}

/** The body `POST /v1/relations` and `.../supersede` both take. */
export interface RelationBody {
  /** The relation type, as declared in the schema. */
  relation_type: string;
  /** Source entity (UUID). */
  from_entity: string;
  /** Target entity (UUID). */
  to_entity: string;
  confidence?: number;
  valid_from_unix_nanos?: number;
  valid_to_unix_nanos?: number;
  extractor_id?: number;
  session_id?: number;
  evidence?: string[];
  /** Opaque property blob, lowercase hex. A supersede REPLACES it. */
  properties?: string;
}

/**
 * Replace the raw embedding in an inspect response with a description of it.
 *
 * Measured against a live server, the embedding was 4,716 of 8,701
 * characters — 54% of the response — and it is a list of floats an agent can
 * do nothing with. Its length is the embedding model's dimension, which varies
 * by deployment. Every `inspect_memory` call spent most of its context budget
 * on noise. The shape and magnitude are kept, because "is there an embedding
 * and is it sane" is the only question the raw numbers could answer.
 */
function summariseVector(raw: MemoryInspectDto): InspectedMemory | MemoryInspectDto {
  // A record with no embedding, or one that is not a list, is passed on as
  // it came: a server that disagrees with its own contract costs the
  // summary, not the whole call.
  const vector: unknown = raw.vector;
  if (!Array.isArray(vector)) return raw;

  let sumSquares = 0;
  for (const v of vector) if (typeof v === "number") sumSquares += v * v;

  return {
    ...raw,
    vector: {
      note: "embedding omitted — raw floats are not actionable for an agent; `dimensions` is the embedding model's size",
      dimensions: vector.length,
      magnitude: Number(Math.sqrt(sumSquares).toFixed(4)),
    },
  };
}

// ---------------------------------------------------------------------
// Option bags
// ---------------------------------------------------------------------
//
// One per route that takes more than its required arguments, named for the
// route rather than the tool so the mapping to the edge's DTO stays visible.
// Field names are the WIRE names, so a handler forwards its arguments without
// a translation step that could silently drop one.

/** `POST /v1/memories` beyond the text. */
export interface RememberOptions {
  /** Author of the memory, stored as its source's `creator`. */
  creator?: string;
  /** Session to attribute the write to. */
  session?: number;
  /** When the source was said or written, in unix nanoseconds, as opposed to
   *  when Brain ingested it. Stored as the source's `created_at`, an instant at
   *  nanosecond precision. */
  created_at?: number;
  /** The end user this write is filed under, sent as `x-brain-subject` in
   *  place of the caller's scope subject.
   *
   *  A write requires this argument or the caller's scope subject. The
   *  value is sent exactly as given and may be at most 256 bytes.
   *
   *  A subject partitions data and confers no capability; the credential's
   *  `act_as` grant still bounds what the write may do. */
  subject?: string;
  client_request_id?: string;
}

/** `POST /v1/recall` beyond the cue. */
export interface RecallOptions {
  max_results?: number;
  /** Narrow the cue to claims about one subject. */
  subject?: string;
  /** Return the read-pipeline trace. Large — it grows with the space, not with
   *  `max_results`. */
  include_trace?: boolean;
  /** Return each hit's typed-graph enrichment. */
  include_graph?: boolean;
  speaker?: string;
  time_window?: {
    from_unix_nanos?: number;
    until_unix_nanos?: number;
    reference_unix_nanos?: number;
  };
}

/** `GET /v1/memories`. */
export interface ListMemoriesOptions {
  limit?: number;
  cursor?: string;
  /** `desc` (default, newest first) or `asc`. */
  dir?: "asc" | "desc";
  /** `current` (default), `superseded` or `forgotten`. */
  state?: MemoryStateFilter;
  q?: string;
  speaker?: string;
  ingested_from?: MemoryTimestamp;
  ingested_to?: MemoryTimestamp;
}

/**
 * One cursor page of `GET /v1/sessions`, `/v1/spaces`, `/v1/entity-types`,
 * `/v1/extractors` or `/v1/memories/speakers`. A page may hold fewer than `limit` rows, even none, while
 * `meta.next_cursor` is present; the listing ends only when it is absent.
 */
export interface ListPage {
  limit?: number;
  /** Lowercase hex, exactly as a previous page's `meta.next_cursor`. */
  cursor?: string;
}

/** One caller verdict on a recalled memory, for `POST /v1/memories/feedback`. */
export interface MemoryVerdict {
  /** Decimal memory id. */
  memory_id: string;
  /** `used`, `not_used`, or `wrong` for a memory whose content is false. */
  verdict: MemoryFeedbackVerdict;
}

/** One page of `GET /v1/spaces`, optionally of the named spaces only. */
export interface ListSpacesPage extends ListPage {
  /** 1-200 distinct `space_id`s; sent comma-joined as `ids`. */
  ids?: string[];
}

/** `GET /v1/graph`. */
export interface GraphOptions {
  limit?: number;
  cursor?: string;
  include_statements?: boolean;
  include_memories?: boolean;
  /** Requires `include_memories`; rejected on its own. */
  include_memory_edges?: boolean;
  include_tombstoned?: boolean;
  as_of_unix_nanos?: number;
}

/** `GET /v1/entities`, beyond the required type. */
export interface ListEntitiesOptions {
  limit?: number;
  cursor?: string;
  /** Name-prefix filter. */
  prefix?: string;
  mention_count_min?: number;
  include_tombstoned?: boolean;
  /** Include entities merged away into a survivor. */
  include_merged?: boolean;
}

/** `POST /v1/entities/resolve`, beyond the candidate name. */
export interface ResolveEntityOptions {
  /** Free text that disambiguates which of several same-named things is meant. */
  resolution_context?: string;
  /** Entity type to resolve within; omitted resolves across every type. */
  type_hint?: number;
  /** Mint a new entity on a miss. Default false — resolve is a read. */
  allow_create?: boolean;
}

/** `POST /v1/entities/{id}/traverse`. */
export interface TraverseOptions {
  /** `outgoing` (default), `incoming`, or `both`. */
  direction?: "outgoing" | "incoming" | "both";
  /** Relation types to follow; empty follows every type. */
  relation_types?: string[];
  max_depth?: number;
  max_nodes?: number;
  include_superseded?: boolean;
  as_of_unix_nanos?: number;
  include_qualified?: boolean;
}

/** `GET /v1/entities/{id}/relations`. */
export interface EntityRelationsOptions {
  limit?: number;
  cursor?: string;
  /** `from` (default): the entity is the source; `to`: it is the target. */
  direction?: "from" | "to";
  /** Relation-type filter. Sent as `type`, which is the query field's name. */
  relation_type?: string;
  include_superseded?: boolean;
  include_tombstoned?: boolean;
  as_of_unix_nanos?: number;
}

/** `GET /v1/statements`. */
export interface ListStatementsOptions {
  limit?: number;
  cursor?: string;
  /** Subject entity id (UUID). */
  subject?: string;
  predicate?: string;
  /** `fact`, `preference`, … */
  kind?: string;
  min_confidence?: number;
  /** Only non-superseded statements. Defaults to TRUE server-side. */
  only_current?: boolean;
  include_tombstoned?: boolean;
}

/** `GET /v1/statements/{id}/history`. */
export interface StatementHistoryOptions {
  limit?: number;
  cursor?: string;
  include_tombstoned?: boolean;
}

/** `POST /v1/reason`, beyond the observation. */
export interface ReasonOptions {
  /** Inference hops to take. */
  depth?: number;
  /** Floor an inference must clear to be reported. */
  confidence_threshold?: number;
  max_inferences?: number;
  budget_wall_time_ms?: number;
  include_trace?: boolean;
}

/** `POST /v1/plan`, beyond the endpoints. */
export interface PlanOptions {
  max_steps?: number;
  max_wall_time_ms?: number;
  max_branches?: number;
  strategy?: string;
  include_trace?: boolean;
}

/** `POST /v1/query/explain` and `/trace`, beyond the cue text. */
export interface QueryOptions {
  /** Entity id to anchor the query on. */
  entity_anchor?: string;
  kinds?: string[];
  predicates?: string[];
  sessions?: number[];
  time_range?: { from_unix_ms?: number; to_unix_ms?: number };
  as_of_record_time_unix_nanos?: number;
  confidence_min?: number;
  include_tombstoned?: boolean;
  include_superseded?: boolean;
  limit?: number;
  /** Retriever lanes to run; omitted runs the planner's choice. */
  retrievers?: string[];
  /** All four or none: the edge reads no partial fusion config. */
  fusion?: {
    k: number;
    semantic_weight: number;
    lexical_weight: number;
    graph_weight: number;
  };
}

/** `POST /v1/schema` and `/validate`. */
export interface SchemaOptions {
  /** Validate and report without committing. */
  dry_run?: boolean;
  /** Permit a change that invalidates existing data. */
}

/**
 * The space and end user a caller addresses, forwarded as `x-brain-space` and
 * `x-brain-subject`. A space-scoped key needs no space header. A subject is required for remember.
 */
export interface RequestScope {
  /** A space slug or space UUID. */
  space?: string;
  /** The end user writes are filed under. */
  subject?: string;
}

/** A tool's integer argument as the SDK's 64-bit integer, or undefined. */
function big(value: number | undefined): bigint | undefined {
  return value === undefined ? undefined : BigInt(value);
}

/** A write's source context: its creator and creation instant, when given. */
function sourceContext({
  creator,
  created_at,
}: RememberOptions): SourceContext | undefined {
  if (creator === undefined && created_at === undefined) return undefined;
  return {
    ...(creator === undefined ? {} : { creator }),
    ...(created_at === undefined
      ? {}
      : { createdAt: { value: { instant: BigInt(created_at) }, precision: "nanos" } }),
  };
}

function memoryWrite(content: string, opts: RememberOptions): MemorySupersedeInput {
  return {
    text: content,
    session: big(opts.session),
    sourceContext: sourceContext(opts),
    clientRequestId: opts.client_request_id,
  };
}

/**
 * The SDK's answer under the wire's field names, typed as the route DTO the
 * calling method declares. Both sides are checked against the same contract:
 * the SDK by brain-sdk's contract gate, the DTOs by this package's generator.
 */
function wire<T>(value: unknown): T {
  // An empty 2xx body (a 204) is an answer with no fields, not a missing one.
  return (value === undefined ? {} : toWire(value)) as T;
}

const schemaRevision = z.number().int().nonnegative();
const schemaTimestamp = z.union([
  z.number().int().nonnegative(),
  z.bigint().nonnegative(),
]);
const responseMetadata = { server_request_id: z.string().optional() };
const schemaDocumentResponse = z.strictObject({
  namespace: z.string(),
  schema_version: schemaRevision,
  schema_document: z.string(),
  uploaded_at_unix_nanos: schemaTimestamp,
  ...responseMetadata,
});
const schemaHistoryResponse = z.strictObject({
  namespace: z.string(),
  items: z.array(
    z.strictObject({
      schema_version: schemaRevision,
      uploaded_at_unix_nanos: schemaTimestamp,
      has_source_text: z.boolean(),
    }),
  ),
  total: z.number().int().nonnegative(),
  next_cursor: z.string().optional(),
  ...responseMetadata,
});
const schemaUploadResponse = z.strictObject({
  namespace: z.string(),
  schema_version: schemaRevision,
  validation_errors: z.array(
    z.strictObject({
      code: z.string(),
      message: z.string(),
      line: z.number().int().nonnegative(),
      column: z.number().int().nonnegative(),
      length: z.number().int().nonnegative(),
      severity: z.enum(["info", "warning", "error"]),
    }),
  ),
  ...responseMetadata,
});
const schemaUpdatedEvent = z.strictObject({
  type: z.literal("schema_updated"),
  namespace: z.string(),
  from_version: schemaRevision,
  to_version: schemaRevision,
});

/** A statement object from the tool layer's wire spelling to the SDK's. */
function statementObject(object: StatementObjectDto): StatementObject {
  if (object.kind !== "value") return object;
  return { kind: "value", value: statementValue(object.value) };
}

function statementValue(value: StatementValueDto): StatementValue {
  switch (value.type) {
    case "integer":
    case "unix_nanos":
      return { type: value.type, value: BigInt(value.value) };
    default:
      return value;
  }
}

function statementInput(body: StatementBody) {
  return {
    kind: body.kind,
    subject: body.subject,
    predicate: body.predicate,
    object: statementObject(body.object),
    confidence: body.confidence,
    eventAtUnixNanos: big(body.event_at_unix_nanos),
    validFromUnixNanos: big(body.valid_from_unix_nanos),
    validToUnixNanos: big(body.valid_to_unix_nanos),
    extractorId: body.extractor_id,
    schemaVersion: body.schema_version,
    sessionId: big(body.session_id),
    evidence: body.evidence,
  };
}

function relationInput(body: RelationBody) {
  return {
    relationType: body.relation_type,
    fromEntity: body.from_entity,
    toEntity: body.to_entity,
    confidence: body.confidence,
    validFromUnixNanos: big(body.valid_from_unix_nanos),
    validToUnixNanos: big(body.valid_to_unix_nanos),
    extractorId: body.extractor_id,
    sessionId: big(body.session_id),
    evidence: body.evidence,
    properties: body.properties,
  };
}

function queryInput(text: string, opts: QueryOptions) {
  return {
    text,
    entityAnchor: opts.entity_anchor,
    kinds: opts.kinds,
    predicates: opts.predicates,
    sessions: opts.sessions?.map((id) => BigInt(id)),
    timeRange:
      opts.time_range === undefined
        ? undefined
        : {
            fromUnixMs: opts.time_range.from_unix_ms,
            toUnixMs: opts.time_range.to_unix_ms,
          },
    asOfRecordTimeUnixNanos: big(opts.as_of_record_time_unix_nanos),
    confidenceMin: opts.confidence_min,
    includeTombstoned: opts.include_tombstoned,
    includeSuperseded: opts.include_superseded,
    limit: opts.limit,
    retrievers: opts.retrievers,
    fusion:
      opts.fusion === undefined
        ? undefined
        : {
            k: opts.fusion.k,
            semanticWeight: opts.fusion.semantic_weight,
            lexicalWeight: opts.fusion.lexical_weight,
            graphWeight: opts.fusion.graph_weight,
          },
  };
}

/** Per-process settings a backend is built with, beyond the caller's own. */
export interface BackendOptions {
  /** Sent as `User-Agent` on every request, naming this server and version. */
  userAgent?: string;
  /** Stored embeddings shared by every caller of this process, each under its own key. */
  embeddings?: EmbeddingCache;
}

export class BrainBackend {
  private client: BrainHttpClient | undefined;
  private clientName: () => string | undefined = () => undefined;

  /**
   * @param cfg   Process-wide settings: where the backend is, how long to wait.
   * @param credential The CALLER's bearer credential, forwarded verbatim as
   *   `Authorization`. Never read from the environment on the HTTP path — a
   *   server-held fallback is ambient authority, and one misconfigured
   *   deployment would put every anonymous caller in that key's workspace.
   * @param scope The space and end user every request addresses.
   * @param options Per-process settings shared by every caller.
   */
  constructor(
    private readonly cfg: Config,
    private readonly credential: string,
    private readonly scope: RequestScope = {},
    private readonly options: BackendOptions = {},
  ) {}

  /**
   * Name the MCP client this backend serves, for `X-Brain-Client`. Read when
   * the SDK client is built, on the first tool call, which follows
   * `initialize`; a session that never initialized here (a stateless HTTP
   * request) names no host app.
   */
  nameClient(clientName: () => string | undefined): void {
    this.clientName = clientName;
  }

  /**
   * The SDK client for this caller, built on first use so a malformed scope
   * header or credential is refused by the tool call that needs it, through
   * the same error path as any other refusal.
   */
  private sdk(subject?: string): BrainHttpClient {
    if (this.client === undefined) {
      this.client = new BrainHttpClient({
        apiKey: this.credential,
        baseUrl: this.cfg.backendUrl,
        timeoutMs: this.cfg.requestTimeoutMs,
        retry: NO_HTTP_RETRY,
        client: brainClientHeader(this.clientName()),
        ...(this.scope.space === undefined ? {} : { space: this.scope.space }),
        ...(this.scope.subject === undefined ? {} : { subject: this.scope.subject }),
        ...(this.options.userAgent === undefined
          ? {}
          : { userAgent: this.options.userAgent }),
      });
    }
    return subject === undefined ? this.client : this.client.withSubject(subject);
  }

  /** Resolve the end user required by a memory write. */
  requireRememberSubject(subject?: string): void {
    const resolved = subject ?? this.scope.subject;
    if (!resolved) {
      throw new Error(
        "remember requires a subject argument, X-Brain-Subject header, or BRAIN_SUBJECT in stdio mode.",
      );
    }
  }

  /** Ingest text as a memory in the caller's workspace. */
  async remember(
    content: string,
    opts: RememberOptions = {},
  ): Promise<RouteResponse<"POST /v1/memories">> {
    this.requireRememberSubject(opts.subject);
    return wire(await this.sdk(opts.subject).encode(memoryWrite(content, opts)));
  }

  /** Store a correction and supersede the original in the same write. */
  async supersedeMemory(
    memoryId: string,
    content: string,
    opts: RememberOptions = {},
  ): Promise<RouteResponse<"POST /v1/memories/{id}/supersede">> {
    this.requireRememberSubject(opts.subject);
    return wire(
      await this.sdk(opts.subject).memorySupersede(memoryId, memoryWrite(content, opts)),
    );
  }

  /** Recall the current, consistent truth for the caller against `query`. */
  async recall(
    query: string,
    opts: RecallOptions = {},
  ): Promise<RouteResponse<"POST /v1/recall">> {
    const window = opts.time_window;
    return wire(
      await this.sdk().recall({
        query,
        maxResults: opts.max_results,
        subject: opts.subject,
        includeTrace: opts.include_trace,
        includeGraph: opts.include_graph,
        speaker: opts.speaker,
        timeWindow: window && {
          fromUnixNanos: big(window.from_unix_nanos),
          untilUnixNanos: big(window.until_unix_nanos),
          referenceUnixNanos: big(window.reference_unix_nanos),
        },
      }),
    );
  }

  /** Tombstone (soft) or zero (hard) a memory. */
  async forget(
    memoryId: string,
    hard: boolean,
  ): Promise<RouteResponse<"DELETE /v1/memories">> {
    return wire(await this.sdk().forget({ memoryId, hard }));
  }

  async restoreMemory(
    memoryId: string,
  ): Promise<RouteResponse<"POST /v1/memories/{id}/restore">> {
    return wire(await this.sdk().memoryRestore(memoryId));
  }

  async reextractMemory(
    memoryId: string,
  ): Promise<RouteResponse<"POST /v1/memories/{id}/reextract">> {
    return wire(await this.sdk().memoryReextract(memoryId));
  }

  /**
   * The identity the backend resolves from the caller's credential.
   *
   * No fallback. `/v1/whoami` is a real route (brain-edge mounts it and the
   * gateway mounts that router), and this is the one tool a caller uses to
   * answer "am I connected as me?" — synthesising an answer from local config
   * would make the single most load-bearing check the one most able to lie.
   */
  async whoami(): Promise<RouteResponse<"GET /v1/whoami">> {
    return wire(await this.sdk().whoami());
  }

  // ---------------------------------------------------------------------
  // Memory reads
  // ---------------------------------------------------------------------

  /** List stored memories, newest first. */
  async listMemories(
    opts: ListMemoriesOptions = {},
  ): Promise<RouteResponse<"GET /v1/memories">> {
    return wire(
      await this.sdk().memoryList({
        limit: opts.limit,
        cursor: opts.cursor,
        dir: opts.dir,
        state: opts.state,
        q: opts.q,
        speaker: opts.speaker,
        ingestedFrom: opts.ingested_from,
        ingestedTo: opts.ingested_to,
      }),
    );
  }

  /** One page of the speakers this space's current memories name, in a
   *  stable order that carries no meaning. */
  async listMemorySpeakers(
    page: ListPage = {},
  ): Promise<RouteResponse<"GET /v1/memories/speakers">> {
    return wire(await this.sdk().listMemorySpeakers(page));
  }

  /**
   * Record the caller's verdicts on recalled memories: 1 to 64, each on a
   * distinct memory. A verdict is a ranking signal, never a correction;
   * memories the space does not hold come back under `unknown`, unrecorded.
   */
  async memoryFeedback(
    items: readonly MemoryVerdict[],
  ): Promise<RouteResponse<"POST /v1/memories/feedback">> {
    return wire(
      await this.sdk().memoryFeedback({
        items: items.map(({ memory_id, verdict }) => ({ memoryId: memory_id, verdict })),
      }),
    );
  }

  /**
   * Store a memory whose embedding the CALLER computed.
   *
   * The vector must match the engine's dimension and the model that produced
   * it — `model_fingerprint` is how Brain refuses a vector from a different
   * embedder, which would otherwise be stored and retrieved as noise.
   * `capabilities` reports the dimension this deployment expects.
   */
  async encodeVector(
    text: string,
    vector: number[],
    modelFingerprint: string,
    opts: {
      session?: number;
      kind?: Named<MemoryKind>;
      salience_hint?: number;
      deduplicate?: boolean;
    } = {},
  ): Promise<RouteResponse<"POST /v1/memories/vector">> {
    return wire(
      await this.sdk().encodeVector({
        text,
        vector,
        modelFingerprint,
        session: big(opts.session),
        kind: opts.kind,
        salienceHint: opts.salience_hint,
        deduplicate: opts.deduplicate,
      }),
    );
  }

  /** Full detail for one memory: the extracted graph, provenance, scoring. */
  async inspectMemory(
    memoryId: string,
    opts: {
      section_limit?: number;
      as_of?: MemoryTimestamp;
      trace?: boolean;
      limit?: number;
      cursors?: MemoryInspectQuery["cursors"];
    } = {},
  ): Promise<InspectedMemory | MemoryInspectDto> {
    return summariseVector(
      wire<MemoryInspectDto>(
        await this.sdk().memoryInspect(memoryId, {
          sectionLimit: opts.section_limit,
          asOf: opts.as_of,
          trace: opts.trace,
          limit: opts.limit,
          cursors: opts.cursors,
        }),
      ),
    );
  }

  async memoryRecord(memoryId: string): Promise<RouteResponse<"GET /v1/memories/{id}">> {
    return wire(await this.sdk().memoryGet(memoryId));
  }

  async memoryHistory(
    memoryId: string,
    query: MemoryHistoryQuery = {},
  ): Promise<RouteResponse<"GET /v1/memories/{id}/history">> {
    return wire(await this.sdk().memoryHistory(memoryId, query));
  }

  async memoryRelated(
    memoryId: string,
    query: MemoryRelatedQuery = {},
  ): Promise<RouteResponse<"GET /v1/memories/{id}/related">> {
    return wire(await this.sdk().memoryRelated(memoryId, query));
  }

  async memorySimilar(
    memoryId: string,
    opts: { limit?: number; min_score?: number; same_speaker?: boolean } = {},
  ): Promise<RouteResponse<"GET /v1/memories/{id}/similar">> {
    return wire(
      await this.sdk().memorySimilar(memoryId, {
        limit: opts.limit,
        minScore: opts.min_score,
        sameSpeaker: opts.same_speaker,
      }),
    );
  }

  /**
   * The stored embedding of one memory, or undefined when its record carries
   * none. Read from Brain once per caller and memory while the process's
   * embedding cache holds it.
   */
  async memoryVector(memoryId: string): Promise<Float32Array | undefined> {
    const cache = this.options.embeddings;
    const caller =
      cache === undefined
        ? ""
        : EmbeddingCache.callerKey(this.credential, this.scope.space);
    const cached = cache?.get(caller, memoryId);
    if (cached !== undefined) return cached;
    const raw = wire<MemoryInspectDto>(
      await this.sdk().memoryInspect(memoryId, { include: "vector" }),
    );
    const vector: unknown = raw.vector;
    if (!Array.isArray(vector) || vector.length === 0) return undefined;
    if (!vector.every((v) => typeof v === "number")) return undefined;
    return cache === undefined
      ? Float32Array.from(vector as number[])
      : cache.set(caller, memoryId, vector as number[]);
  }

  // ---------------------------------------------------------------------
  // Cognitive operations
  // ---------------------------------------------------------------------

  /** Plan a route from a start state to a goal over the stored graph. */
  async plan(
    start: string,
    goal: string,
    opts: PlanOptions = {},
  ): Promise<RouteResponse<"POST /v1/plan">> {
    return wire(
      await this.sdk().plan({
        start: { text: start },
        goal: { text: goal },
        maxSteps: opts.max_steps,
        maxWallTimeMs: opts.max_wall_time_ms,
        maxBranches: opts.max_branches,
        strategy: opts.strategy,
        includeTrace: opts.include_trace,
      }),
    );
  }

  /** Infer over the stored graph from an observation. */
  async reason(
    observation: string,
    opts: ReasonOptions = {},
  ): Promise<RouteResponse<"POST /v1/reason">> {
    return wire(
      await this.sdk().reason({
        observation: { text: observation },
        depth: opts.depth,
        confidenceThreshold: opts.confidence_threshold,
        maxInferences: opts.max_inferences,
        budgetWallTimeMs: opts.budget_wall_time_ms,
        includeTrace: opts.include_trace,
      }),
    );
  }

  // ---------------------------------------------------------------------
  // Graph edges
  // ---------------------------------------------------------------------

  /** Link two memories with a typed edge. */
  async link(
    source: string,
    target: string,
    kind: EdgeKind,
    weight?: number,
  ): Promise<RouteResponse<"POST /v1/links">> {
    return wire(await this.sdk().link({ source, target, kind, weight }));
  }

  /** Remove a typed edge between two memories. */
  async unlink(
    source: string,
    target: string,
    kind: EdgeKind,
  ): Promise<RouteResponse<"DELETE /v1/links">> {
    return wire(await this.sdk().unlink({ source, target, kind }));
  }

  /** A page of the knowledge graph. */
  async graph(opts: GraphOptions = {}): Promise<RouteResponse<"GET /v1/graph">> {
    return wire(
      await this.sdk().graphFetch({
        limit: opts.limit,
        cursor: opts.cursor,
        includeStatements: opts.include_statements,
        includeMemories: opts.include_memories,
        includeMemoryEdges: opts.include_memory_edges,
        includeTombstoned: opts.include_tombstoned,
        asOfUnixNanos: big(opts.as_of_unix_nanos),
      }),
    );
  }

  // ---------------------------------------------------------------------
  // Entities
  // ---------------------------------------------------------------------

  /** Create an entity of a declared type. */
  async createEntity(
    entityTypeId: number,
    canonicalName: string,
    aliases?: string[],
    subject?: string,
  ): Promise<RouteResponse<"POST /v1/entities">> {
    return wire(
      await this.sdk(subject).createEntity({ entityTypeId, canonicalName, aliases }),
    );
  }

  /** List entities. `entity_type_id` is required by the edge — a list across
   *  every type is refused rather than silently paged. */
  async listEntities(
    entityTypeId: number,
    opts: ListEntitiesOptions = {},
  ): Promise<RouteResponse<"GET /v1/entities">> {
    return wire(
      await this.sdk().listEntities({
        typeId: entityTypeId,
        limit: opts.limit,
        cursor: opts.cursor,
        prefix: opts.prefix,
        mentionCountMin: opts.mention_count_min,
        includeTombstoned: opts.include_tombstoned,
        includeMerged: opts.include_merged,
      }),
    );
  }

  /** Resolve a surface form to an existing entity (or report no match). */
  async resolveEntity(
    candidateName: string,
    opts: ResolveEntityOptions = {},
  ): Promise<RouteResponse<"POST /v1/entities/resolve">> {
    return wire(
      await this.sdk().resolveEntity({
        candidateName,
        resolutionContext: opts.resolution_context,
        typeHint: opts.type_hint,
        allowCreate: opts.allow_create,
      }),
    );
  }

  /** One entity by id. */
  async getEntity(entityId: string): Promise<RouteResponse<"GET /v1/entities/{id}">> {
    return wire(await this.sdk().getEntity(entityId));
  }

  /** Walk the relation graph outward from an entity. */
  async traverseEntity(
    entityId: string,
    opts: TraverseOptions = {},
  ): Promise<RouteResponse<"POST /v1/entities/{id}/traverse">> {
    return wire(
      await this.sdk().traverseRelations(entityId, {
        direction: opts.direction,
        relationTypes: opts.relation_types,
        maxDepth: opts.max_depth,
        maxNodes: opts.max_nodes,
        includeSuperseded: opts.include_superseded,
        asOfUnixNanos: big(opts.as_of_unix_nanos),
        includeQualified: opts.include_qualified,
      }),
    );
  }

  /** Relations attached to an entity. */
  async entityRelations(
    entityId: string,
    opts: EntityRelationsOptions = {},
  ): Promise<RouteResponse<"GET /v1/entities/{id}/relations">> {
    return wire(
      await this.sdk().listRelations(entityId, {
        limit: opts.limit,
        cursor: opts.cursor,
        direction: opts.direction,
        type: opts.relation_type,
        includeSuperseded: opts.include_superseded,
        includeTombstoned: opts.include_tombstoned,
        asOfUnixNanos: big(opts.as_of_unix_nanos),
      }),
    );
  }

  // ---------------------------------------------------------------------
  // Statements and relations
  // ---------------------------------------------------------------------

  /** List statements (subject–predicate–object facts). */
  async listStatements(
    opts: ListStatementsOptions = {},
  ): Promise<RouteResponse<"GET /v1/statements">> {
    return wire(
      await this.sdk().listStatements({
        limit: opts.limit,
        cursor: opts.cursor,
        subject: opts.subject,
        predicate: opts.predicate,
        kind: opts.kind,
        minConfidence: opts.min_confidence,
        onlyCurrent: opts.only_current,
        includeTombstoned: opts.include_tombstoned,
      }),
    );
  }

  /** One statement by id. */
  async getStatement(
    statementId: string,
    followSupersession?: boolean,
  ): Promise<RouteResponse<"GET /v1/statements/{id}">> {
    return wire(await this.sdk().getStatement(statementId, { followSupersession }));
  }

  /** One relation by id. */
  async getRelation(
    relationId: string,
    followSupersession?: boolean,
  ): Promise<RouteResponse<"GET /v1/relations/{id}">> {
    return wire(await this.sdk().getRelation(relationId, { followSupersession }));
  }

  // ---------------------------------------------------------------------
  // Schema
  // ---------------------------------------------------------------------

  /** The active schema document, or a clean 404 when none is declared. */
  async getSchema(
    opts: { namespace?: string; version?: number } = {},
  ): Promise<RouteResponse<"GET /v1/schema">> {
    return schemaDocumentResponse.parse(
      toWire(await this.sdk().getSchema(opts)),
    ) as RouteResponse<"GET /v1/schema">;
  }

  /** Validate a schema document WITHOUT storing it. */
  async validateSchema(
    document: string,
    scope?: string,
  ): Promise<RouteResponse<"POST /v1/schema/validate">> {
    return wire(await this.sdk().validateSchema({ schemaDocument: document, scope }));
  }

  /**
   * REPLACE the active schema rather than merging into it.
   *
   * `force_drop_existing` consents to dropping declarations the new document
   * omits — and the rows bound to them go with their declaration. Upload
   * merges; this is the verb that can remove.
   */
  async replaceSchema(
    document: string,
    opts: { force_drop_existing: boolean; scope?: string },
  ): Promise<RouteResponse<"PUT /v1/schema">> {
    return wire(
      await this.sdk().replaceSchema({
        schemaDocument: document,
        forceDropExisting: opts.force_drop_existing,
        scope: opts.scope,
      }),
    );
  }

  /** Upload (merge) a schema document. */
  async uploadSchema(
    document: string,
    opts: SchemaOptions & { scope?: "namespace" | "space" } = {},
  ): Promise<RouteResponse<"POST /v1/schema">> {
    return schemaUploadResponse.parse(
      toWire(
        await this.sdk().uploadSchema({
          schemaDocument: document,
          dryRun: opts.dry_run,
          scope: opts.scope,
        }),
      ),
    );
  }

  // ---------------------------------------------------------------------
  // Entity lifecycle
  //
  // The typed graph was write-once without these: an entity could be created
  // and read, never corrected. `merge`/`unmerge` in particular are how a graph
  // stays usable — extraction produces duplicates, and a duplicate that cannot
  // be folded in is a permanent split in everything that traverses it.
  // ---------------------------------------------------------------------

  /** Replace an entity's name, aliases and attributes wholesale.
   *
   *  PUT, not PATCH, on the wire too: `ENTITY_UPDATE` replaces, so an omitted
   *  `aliases` CLEARS the list rather than leaving it alone. Read the entity
   *  first and send the whole thing back. */
  async updateEntity(
    entityId: string,
    canonicalName: string,
    opts: { aliases?: string[]; attributes?: string } = {},
  ): Promise<RouteResponse<"PUT /v1/entities/{id}">> {
    return wire(
      await this.sdk().updateEntity(entityId, {
        canonicalName,
        aliases: opts.aliases,
        attributes: opts.attributes,
      }),
    );
  }

  /** Rename an entity, keeping the old name as an alias.
   *
   *  The default matters: a name an entity was known by is how a later mention
   *  still resolves to it, so dropping it silently breaks resolution for text
   *  that predates the rename. */
  async renameEntity(
    entityId: string,
    newCanonicalName: string,
  ): Promise<RouteResponse<"POST /v1/entities/{id}/rename">> {
    return wire(await this.sdk().renameEntity(entityId, { newCanonicalName }));
  }

  /** Fold `merged` into `survivor`. The path id is the one that REMAINS. */
  async mergeEntities(
    survivorId: string,
    mergedId: string,
    opts: { confidence?: number; reason?: string } = {},
  ): Promise<RouteResponse<"POST /v1/entities/{id}/merge">> {
    return wire(
      await this.sdk().mergeEntities(survivorId, {
        merged: mergedId,
        confidence: opts.confidence,
        reason: opts.reason,
      }),
    );
  }

  /** Pull an entity back out of the survivor it was merged into. */
  async unmergeEntity(
    entityId: string,
  ): Promise<RouteResponse<"POST /v1/entities/{id}/unmerge">> {
    return wire(await this.sdk().unmergeEntity(entityId));
  }

  /** Tombstone an entity. Soft: it stops appearing in listings, and the rows
   *  that referenced it keep referring to something that still exists. */
  async deleteEntity(
    entityId: string,
    reason?: string,
  ): Promise<RouteResponse<"DELETE /v1/entities/{id}">> {
    return wire(await this.sdk().tombstoneEntity(entityId, { reason }));
  }

  // ---------------------------------------------------------------------
  // Statement authoring
  //
  // Without these a caller could only ever see what the extractor decided,
  // never correct it. `supersede` is the one that carries the product claim:
  // it keeps both versions and the link between them, so "what did we believe
  // last week" survives the correction.
  // ---------------------------------------------------------------------

  /** Assert a claim directly.
   *
   *  `eventAt` is when the thing HAPPENED; `validFrom`/`validTo` are when the
   *  claim is held to be true. A meeting held on Monday and believed from
   *  Tuesday has different values for the two, and collapsing them is how
   *  bi-temporal data stops being bi-temporal. */
  async createStatement(
    body: StatementBody,
    subject?: string,
  ): Promise<RouteResponse<"POST /v1/statements">> {
    return wire(await this.sdk(subject).createStatement(statementInput(body)));
  }

  /** Replace a claim with a revised one, keeping both and the link between
   *  them. The replacement is a whole statement, not a patch. */
  async supersedeStatement(
    statementId: string,
    body: StatementBody,
  ): Promise<RouteResponse<"POST /v1/statements/{id}/supersede">> {
    return wire(await this.sdk().supersedeStatement(statementId, statementInput(body)));
  }

  /** Soft-tombstone a claim, keeping the row for audit. */
  async deleteStatement(
    statementId: string,
    opts: { reason?: RetireReason; message?: string } = {},
  ): Promise<RouteResponse<"DELETE /v1/statements/{id}">> {
    return wire(await this.sdk().tombstoneStatement(statementId, opts));
  }

  /** Retract a claim — the content does not survive.
   *
   *  A separate verb from delete because the two differ in whether the content
   *  survives, which is not a difference to hide in a flag. */
  async retractStatement(
    statementId: string,
    opts: { reason?: RetireReason; message?: string } = {},
  ): Promise<RouteResponse<"POST /v1/statements/{id}/retract">> {
    return wire(await this.sdk().retractStatement(statementId, opts));
  }

  /** The full supersession chain for a claim, oldest to newest. */
  async statementHistory(
    statementId: string,
    opts: StatementHistoryOptions = {},
  ): Promise<RouteResponse<"GET /v1/statements/{id}/history">> {
    return wire(
      await this.sdk().statementHistory(statementId, {
        limit: opts.limit,
        cursor: opts.cursor,
        includeTombstoned: opts.include_tombstoned,
      }),
    );
  }

  // ---------------------------------------------------------------------
  // Relation authoring
  // ---------------------------------------------------------------------

  /** Assert a typed edge between two entities. */
  async createRelation(
    body: RelationBody,
    subject?: string,
  ): Promise<RouteResponse<"POST /v1/relations">> {
    return wire(await this.sdk(subject).createRelation(relationInput(body)));
  }

  /** Replace an edge with a revised one, keeping the chain. */
  async supersedeRelation(
    relationId: string,
    body: RelationBody,
  ): Promise<RouteResponse<"POST /v1/relations/{id}/supersede">> {
    return wire(await this.sdk().supersedeRelation(relationId, relationInput(body)));
  }

  /** Tombstone an edge. */
  async deleteRelation(
    relationId: string,
    opts: { reason?: RetireReason; message?: string } = {},
  ): Promise<RouteResponse<"DELETE /v1/relations/{id}">> {
    return wire(await this.sdk().tombstoneRelation(relationId, opts));
  }

  // ---------------------------------------------------------------------
  // Schema introspection
  // ---------------------------------------------------------------------

  /** Page through the schema's version history — distinct from `getSchema`,
   *  which returns one document. */
  async listSchemaVersions(
    opts: { limit?: number; cursor?: string } = {},
  ): Promise<RouteResponse<"GET /v1/schemas">> {
    return schemaHistoryResponse.parse(
      toWire(await this.sdk().listSchemas(opts)),
    ) as RouteResponse<"GET /v1/schemas">;
  }

  /** One page of the extractors this scope resolves, by qualified name.
   *  Read-only: extraction is always on and cannot be toggled. */
  async listExtractors(
    page: ListPage = {},
  ): Promise<RouteResponse<"GET /v1/extractors">> {
    return wire(await this.sdk().listExtractors(page));
  }

  /** One page of the entity types this workspace can use, by name, with
   *  their numeric ids. */
  async listEntityTypes(
    page: ListPage = {},
  ): Promise<RouteResponse<"GET /v1/entity-types">> {
    return wire(await this.sdk().listEntityTypes(page));
  }

  /** Drop one declared predicate or relation type.
   *
   *  `kind` is `predicate` or `relation_type` and nothing else — entity types
   *  are global in the storage model, so dropping one would race rows in
   *  other namespaces that share it.
   *
   *  `force` is not a "yes I'm sure" flag. It is specifically consent to
   *  orphan live rows, which survive as plain memories no longer enriched from
   *  the typed-graph tables. Without live rows the drop needs no force. */
  async dropSchemaType(
    kind: string,
    name: string,
    opts: { force?: boolean; scope?: string } = {},
  ): Promise<RouteResponse<"DELETE /v1/schema/{kind}/{name}">> {
    return wire(await this.sdk().dropSchema(kind, name, opts));
  }

  // ---------------------------------------------------------------------
  // Query introspection
  // ---------------------------------------------------------------------

  /** Plan a query without running it. */
  async explainQuery(
    text: string,
    opts: QueryOptions = {},
  ): Promise<RouteResponse<"POST /v1/query/explain">> {
    return wire(await this.sdk().queryExplain(queryInput(text, opts)));
  }

  /** Run a query and report what each stage actually cost. The query RUNS. */
  async traceQuery(
    text: string,
    opts: QueryOptions = {},
  ): Promise<RouteResponse<"POST /v1/query/trace">> {
    return wire(await this.sdk().queryTrace(queryInput(text, opts)));
  }

  // ---------------------------------------------------------------------
  // Procedural memory
  // ---------------------------------------------------------------------

  /** Render this workspace's stored directives into a system-prompt block. */
  async materialiseDirectives(
    opts: {
      sessions?: number[];
      top_k?: number;
      min_confidence?: number;
      categories?: string[];
    } = {},
  ): Promise<RouteResponse<"POST /v1/procedural/materialize">> {
    return wire(
      await this.sdk().materializeProcedural({
        sessions: opts.sessions?.map((id) => BigInt(id)),
        topK: opts.top_k,
        minConfidence: opts.min_confidence,
        categories: opts.categories,
      }),
    );
  }

  // ---------------------------------------------------------------------
  // Sessions and spaces
  //
  // No space verb takes a path parameter: all three act on the CALLER'S OWN
  // space, which Brain resolves from the credential. So a delete here is not
  // "remove a space" but "erase this workspace", and there is no id in the
  // request that could fail to match. The tool layer supplies one — see
  // `delete_space` in ../server/tools/workspace.ts.
  // ---------------------------------------------------------------------

  /** Provision a session. Idempotent on the client-chosen id. */
  async createSession(
    sessionId: number,
    title?: string,
  ): Promise<RouteResponse<"POST /v1/sessions">> {
    return wire(await this.sdk().createSession({ sessionId: BigInt(sessionId), title }));
  }

  /** One page of this space's sessions, most recently active first. */
  async listSessions(page: ListPage = {}): Promise<RouteResponse<"GET /v1/sessions">> {
    return wire(await this.sdk().listSessions(page));
  }

  async getSession(sessionId: number): Promise<RouteResponse<"GET /v1/sessions/{id}">> {
    return wire(await this.sdk().getSession(BigInt(sessionId)));
  }

  /** Retire a session. Soft by default; `hard` erases it. */
  async deleteSession(
    sessionId: number,
    hard?: boolean,
  ): Promise<RouteResponse<"DELETE /v1/sessions/{id}">> {
    return wire(await this.sdk().deleteSession(BigInt(sessionId), { hard }));
  }

  /** One page of the spaces this credential can see, by space id; `ids`
   * keeps only the named ones. */
  async listSpaces(page: ListSpacesPage = {}): Promise<RouteResponse<"GET /v1/spaces">> {
    return wire(await this.sdk().listSpaces(page));
  }

  /** Counts and stored bytes for one space; the edge answers only for the
   *  space the request addresses. */
  async spaceState(
    space: string,
  ): Promise<RouteResponse<"GET /v1/spaces/{space}/state">> {
    return wire(await this.sdk().spaceState(space));
  }

  async spaceStatus(
    space: string,
  ): Promise<RouteResponse<"GET /v1/spaces/{space}/status">> {
    return wire(await this.sdk().spaceStatus(space));
  }

  /** Create a space under the caller's namespace. */
  async createSpace(metadata?: string): Promise<RouteResponse<"POST /v1/spaces">> {
    return wire(await this.sdk().createSpace({ metadata }));
  }

  /**
   * Erase the caller's own workspace: its memories, and the typed graph
   * derived from them.
   *
   * There is no id in the request, so nothing here can distinguish one space
   * from another — the credential decides which one is erased. Whatever
   * confirms that intent has to be checked before this is called.
   */
  async deleteSpace(): Promise<RouteResponse<"DELETE /v1/spaces">> {
    return wire(await this.sdk().deleteSpace());
  }

  // ---------------------------------------------------------------------
  // Capabilities and BYOK credential
  // ---------------------------------------------------------------------

  /** What this shard supports — limits, enabled extractor tiers. */
  async capabilities(): Promise<RouteResponse<"GET /v1/capabilities">> {
    return wire(await this.sdk().capabilities());
  }

  /** Which provider key is installed. Returns provider/model/fingerprint —
   *  never the key itself; the response shape has no field for one. */
  async getLlmCredential(): Promise<RouteResponse<"GET /v1/llm-credential">> {
    return wire(await this.sdk().getLlmCredential());
  }

  async getLlmCredentialDefaults(): Promise<
    RouteResponse<"GET /v1/llm-credential/defaults">
  > {
    return wire(await this.sdk().getLlmCredentialDefaults());
  }

  /**
   * Register (or replace) this tenant's provider key.
   *
   * `apiKey` is a live secret. It is a parameter rather than something this
   * method reads, so the one place that touches the environment is the tool
   * handler — and the value never passes through a tool ARGUMENT, which is
   * what would put it in the model's context.
   *
   * The edge verifies the key with the provider before storing it, so a
   * typo fails here rather than on every later write with an opaque 401.
   */
  async putLlmCredential(
    provider: string,
    model: string | undefined,
    apiKey: string,
  ): Promise<RouteResponse<"PUT /v1/llm-credential">> {
    return wire(await this.sdk().putLlmCredential({ provider, model, apiKey }));
  }

  /** Revoke this tenant's provider key. Reports whether anything was
   *  removed, so "revoked" and "there was nothing there" stay distinct. */
  async deleteLlmCredential(): Promise<RouteResponse<"DELETE /v1/llm-credential">> {
    return wire(await this.sdk().deleteLlmCredential());
  }

  /** Re-probe the key already installed, by asking the provider. No secret is
   *  in flight. A key that worked at registration can be revoked later, and
   *  without this the first sign is an opaque upstream 401 on a write. */
  async verifyLlmCredential(): Promise<RouteResponse<"POST /v1/llm-credential/verify">> {
    return wire(await this.sdk().verifyLlmCredential());
  }

  /**
   * Read a BOUNDED slice of the change feed and return it.
   *
   * `GET /v1/subscribe` is Server-Sent Events: it opens and stays open. MCP
   * tools drain it to a deadline or an event limit, then close it. Pass the
   * returned cursor back unchanged to resume after that position.
   *
   * The drain ends at `maxEvents`, `waitMs`, or server close. Lifecycle
   * transitions and lag notices each count toward the event limit.
   */
  async drainEvents(
    opts: {
      from_cursor?: string;
      sessions?: number[];
      kinds?: Named<MemoryKind>[];
      memories?: string[];
      include_history?: boolean;
    },
    maxEvents: number,
    waitMs: number,
  ): Promise<{
    events: DrainedEvent[];
    final_cursor: string | null;
    truncated: boolean;
  }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), waitMs);
    const events: DrainedEvent[] = [];
    let finalCursor = opts.from_cursor ?? null;
    try {
      const feed = await this.sdk().subscribe(
        {
          fromCursor: opts.from_cursor,
          sessions: opts.sessions?.map((id) => BigInt(id)),
          kinds: opts.kinds,
          memories: opts.memories,
          includeHistory: opts.include_history,
        },
        { signal: controller.signal },
      );
      try {
        for await (const item of feed) {
          if (item.kind === "closed") {
            finalCursor = item.closed.finalCursor;
            break;
          }
          if (item.kind === "receipt") continue;
          if (item.kind === "lifecycle") {
            const event = item.event;
            events.push({
              kind: "lifecycle",
              cursor: event.cursor,
              position: event.position.toString(),
              write_lsn: event.writeLsn.toString(),
              member: event.member,
              attempt: event.attempt.toString(),
              state: feedState(event.state),
            });
            finalCursor = event.cursor;
          } else if (item.kind === "lagged") {
            const event = item.event;
            events.push({
              kind: "lagged",
              cursor: event.cursor,
              first_missed: event.firstMissed.toString(),
              last_missed: event.lastMissed.toString(),
            });
            finalCursor = event.cursor;
          } else {
            const event = wire<SubscriptionEventDto>(item.event);
            if (event.graph?.type === "schema_updated") {
              schemaUpdatedEvent.parse(event.graph);
            }
            events.push(event);
            finalCursor = feed.lastEventId ?? finalCursor;
          }
          if (events.length >= maxEvents) break;
        }
      } finally {
        await feed.close();
      }
    } catch (err) {
      // The deadline ending the drain is the drain doing its job.
      const deadline =
        controller.signal.aborted &&
        (err === controller.signal.reason ||
          (err instanceof BrainHttpError && err.code === "aborted"));
      if (!deadline) throw err;
    } finally {
      clearTimeout(timer);
    }
    return { events, final_cursor: finalCursor, truncated: events.length >= maxEvents };
  }
}
