/**
 * The field shapes brain-edge answers `/v1/*` with.
 *
 * GENERATED from `../brain-sdk/contract/http-routes.json`, which is itself
 * generated from brain-edge's `src/`. Edit the edge, re-vendor, and run
 * `npm run contract:refresh`; an edit made here is overwritten and proves
 * nothing about the wire.
 *
 * TWO KINDS OF OPTIONAL, and they do not mean the same thing:
 *
 *   `field?: T`       the key is ABSENT when there is no value. It never
 *                     appears in the JSON at all.
 *   `field: T | null` the key is ALWAYS there and carries `null` when there
 *                     is no value — absence stated rather than left out.
 *
 * The second is how brain-edge says a value is knowably gone rather than
 * merely unset: an unnamed entity is absent in its type, and erased names stay
 * erased, so the HTTP surface spells that absence the same way the CBOR wire
 * does. Reading one as the other is how a caller ends up treating "erased" as
 * "not loaded yet".
 *
 * Only RESPONSES are here. Request bodies and query strings stay hand-written
 * in `./index.ts`, where this client is stricter than the wire on purpose.
 */

/** Answers GET /v1/capabilities. */
export interface CapabilitiesDto {
  rerank: boolean;
  llm_extractor: boolean;
  classifier_extractor: boolean;
  pattern_extractor: boolean;
  schema_namespaces: string[];
  vector_dim: number;
}

/** Borrowed from brain-db-sdk's wire module; not defined by the contract. */
export type ClaimStateWire = number;

/** Answers POST /v1/entities. */
export interface CreateEntityResponseDto {
  entity_id: string;
}

/** Answers POST /v1/relations. */
export interface CreateRelationResponseDto {
  relation_id: string;
}

/** Answers POST /v1/statements. */
export interface CreateStatementResponseDto {
  statement_id: string;
  auto_superseded?: string;
  chain_root: string;
}

/** Answers DELETE /v1/llm-credential. */
export interface DeleteLlmCredentialDto {
  deleted: boolean;
}

export interface EdgeEventDto {
  from_kind: number;
  from_id: string;
  to_kind: number;
  to_id: string;
  edge_kind_tag: number;
  edge_kind_byte: number;
  relation_type_id: number | null;
  weight: number;
  relation_id: string | null;
  superseded_relation_id: string | null;
  origin: number;
}

/** Borrowed from brain-db-sdk's wire module; not defined by the contract. */
export type EdgeKindWire = number;

/** Borrowed from brain-db-sdk's wire module; not defined by the contract. */
export type EmptyReasonWire = number;

/**
 * Answers:
 *
 *   POST /v1/memories
 *   POST /v1/memories/vector
 */
export interface EncodeResponseDto {
  memory_id: string;
  was_deduplicated: boolean;
  salience: number;
  kind: number;
  created_at_unix_nanos: number;
  auto_edges_added: number;
  lsn: number;
  space_id: string;
  session_id: number;
  edges_out_count: number;
  embedding_model_fp: string;
  pending_stages: StageKind[];
  has_active_schema: boolean;
  trace?: EncodeTrace;
}

/** Borrowed from brain-db-sdk's wire module; not defined by the contract. */
export type EncodeTrace = unknown;

/**
 * Answers:
 *
 *   GET /v1/entities/{id}
 *   PUT /v1/entities/{id}
 *   POST /v1/entities/{id}/rename
 */
export interface EntityDetailDto {
  entity_id: string;
  entity_type_id: number;
  canonical_name: string | null;
  aliases: string[];
  attributes?: string;
  mention_count: number;
  created_at_unix_nanos: number | null;
  updated_at_unix_nanos: number | null;
  merged_into: string | null;
  resolved_from: string[];
  duplicate_candidates: string[];
}

export interface EntityTypeDto {
  entity_type_id: number;
  type_qname: string;
  declared: boolean;
  created_at_unix_nanos: number;
}

export interface ExtractorDto {
  extractor_id: number;
  namespace: string;
  name: string;
  kind: number;
  schema_version: number;
  created_at_unix_nanos: number;
}

/** Answers DELETE /v1/memories. */
export interface ForgetResponseDto {
  memory_id: string;
  was_already_forgotten: boolean;
  edges_removed: number;
}

export interface GraphEdgeDto {
  from_id: string;
  to_id: string;
  kind: string;
  label: string;
}

export type GraphEventDto =
  | {
      type: "entity_created";
      entity_id: string;
      entity_type_id: number;
      canonical_name: string;
    }
  | {
      type: "entity_updated";
      entity_id: string;
      entity_type_id: number;
      canonical_name: string | null;
      embedding_version_changed: boolean;
    }
  | {
      type: "entity_renamed";
      entity_id: string;
      old_canonical_name: string | null;
      new_canonical_name: string | null;
      old_moved_to_alias: boolean;
    }
  | {
      type: "entity_merged";
      survivor: string;
      merged: string;
      audit_id: string;
      confidence: number;
      statements_rerouted: number;
      relations_rerouted: number;
    }
  | {
      type: "entity_unmerged";
      restored_entity_id: string;
      from_survivor: string;
      audit_id: string;
    }
  | { type: "entity_tombstoned"; entity_id: string; reason: string }
  | {
      type: "statement_created";
      statement_id: string;
      kind: number;
      subject: string;
      predicate: string;
      confidence: number;
    }
  | {
      type: "statement_superseded";
      old_statement_id: string;
      new_statement_id: string;
      chain_root: string;
    }
  | { type: "statement_tombstoned"; statement_id: string; reason: string }
  | {
      type: "relation_created";
      relation_id: string;
      relation_type: string;
      from: string;
      to: string;
    }
  | { type: "relation_superseded"; old_relation_id: string; new_relation_id: string }
  | { type: "relation_tombstoned"; relation_id: string; reason: string }
  | {
      type: "schema_updated";
      namespace: string;
      from_version: number;
      to_version: number;
      backward_compatible: boolean;
    };

export interface GraphNodeDto {
  id: string;
  kind: string;
  label: string;
  type_qname: string;
}

/** Answers GET /v1/graph. */
export interface GraphPageDto {
  nodes: GraphNodeDto[];
  edges: GraphEdgeDto[];
  next_cursor?: string;
}

export interface InferenceStepDto {
  step_index: number;
  claim: string;
  supporting_memories: string[];
  contradicting_memories: string[];
  confidence: number;
  inference_kind: string;
}

/** Borrowed from brain-db-sdk's wire module; not defined by the contract. */
export type KnownSpaceCounts =
  | {
      state: "exact";
      value: { memories: number; entities: number; relations: number; sessions: number };
    }
  | { state: "unknown"; reason: "rebuilding" | "unavailable" };

/** Borrowed from brain-db-sdk's wire module; not defined by the contract. */
export type KnownStoreClassBytes =
  | {
      state: "exact";
      value: { records: number; vectors: number; lexical: number; graph: number };
    }
  | { state: "unknown"; reason: "rebuilding" | "unavailable" };

/** Answers POST /v1/links. */
export interface LinkResponseDto {
  source: string;
  target: string;
  kind: string;
  weight: number;
  created_at_unix_nanos: number;
  already_existed: boolean;
}

/** Answers GET /v1/entities. */
export interface ListEntitiesResponseDto {
  entities: EntityDetailDto[];
  count: number;
  next_cursor?: string;
}

/** Answers GET /v1/entity-types. */
export interface ListEntityTypesResponseDto {
  items: EntityTypeDto[];
  total: number;
}

/** Answers GET /v1/extractors. */
export interface ListExtractorsResponseDto {
  items: ExtractorDto[];
  total: number;
}

/** Answers GET /v1/entities/{id}/relations. */
export interface ListRelationsResponseDto {
  relations: RelationDetailDto[];
  count: number;
  next_cursor?: string;
}

/** Answers GET /v1/schemas. */
export interface ListSchemasResponseDto {
  namespace: string;
  items: SchemaVersionDto[];
  total: number;
  next_cursor?: string;
}

/** Answers GET /v1/sessions. */
export interface ListSessionsResponseDto {
  space_id: string;
  brain_space_id: string;
  sessions: SessionSummaryDto[];
}

/** Answers GET /v1/spaces. */
export interface ListSpacesResponseDto {
  spaces: SpaceSummaryDto[];
  cross_shard_complete: boolean;
}

/** Answers GET /v1/statements. */
export interface ListStatementsResponseDto {
  statements: StatementDetailDto[];
  count: number;
  next_cursor?: string;
}

/** Answers POST /v1/llm-credential/verify. */
export interface LlmCredentialCheckDto {
  status: string;
  valid?: boolean;
  reason?: string;
  provider: string;
}

/** Answers GET /v1/llm-credential. */
export interface LlmCredentialDto {
  provider: string;
  model: string;
  base_url: string;
  fingerprint: string;
  created_at_unix_secs: number;
}

/** Answers POST /v1/procedural/materialize. */
export interface MaterializeProceduralResponseDto {
  system_block: string;
  statement_ids: string[];
  total_candidates: number;
  trimmed_by_budget: boolean;
}

export interface MemoryEdgeDto {
  kind: string;
  direction: string;
  peer: string;
  weight: number;
  created_at_unix_nanos: number;
  annotation?: string;
}

export interface MemoryHit {
  memory_id: string;
  text: string;
  similarity_score: number;
  fused_score: number;
  rerank_score: number | null;
  confidence: number;
  salience: number;
  kind: number;
  created_at_unix_nanos: number;
  graph?: RecallGraphDto;
  space_id: string;
  session_id: number;
  last_accessed_at_unix_nanos: number;
  edges: RecallEdgeDto[] | null;
  contributing_retrievers: RetrieverNameWire[];
  salience_initial: number;
  access_count: number;
  lsn: number;
  flags: number;
  consolidated_at_unix_nanos: number | null;
  occurred_at_unix_nanos: number | null;
  edges_out_count: number;
  edges_in_count: number;
}

/** Answers GET /v1/memories/{id}/inspect. */
export interface MemoryInspectDto {
  memory_id: string;
  text: string;
  artifact: StageArtifactDto;
  edges: MemoryEdgeDto[];
  edge_total_count: number | null;
  edges_truncated: boolean;
}

export interface MemoryListItemDto {
  memory_id: string;
  text: string;
  kind: number;
  state: number;
  created_at_unix_nanos: number;
  occurred_at_unix_nanos: number;
  last_accessed_at_unix_nanos: number;
  salience: number;
  access_count: number;
  statement_count: number;
  entity_count: number;
  relation_count: number;
  space_id: string;
  session_id: number;
  source_request_id: string;
}

/** Answers GET /v1/memories. */
export interface MemoryListPageDto {
  items: MemoryListItemDto[];
  cumulative_count: number;
  is_final: boolean;
  next_cursor?: string;
}

/** Answers POST /v1/entities/{id}/merge. */
export interface MergeEntityResponseDto {
  audit_id: string;
  grace_period_seconds: number;
}

export interface PermissionsDto {
  can_encode: boolean;
  can_recall: boolean;
  can_plan: boolean;
  can_reason: boolean;
  can_forget: boolean;
  can_admin: boolean;
  can_resolve: boolean;
}

/** Answers POST /v1/plan. */
export interface PlanResponseDto {
  steps: PlanStepDto[];
  status: string | null;
  trace?: string;
}

export interface PlanStepDto {
  step_index: number;
  memory_id: string;
  text: string;
  transition_kind: string;
  confidence: number;
  estimated_distance_to_goal: number;
}

/** Answers PUT /v1/llm-credential. */
export interface PutLlmCredentialDto {
  provider: string;
  model: string;
  base_url: string;
  fingerprint: string;
  created_at: number;
}

/** Answers POST /v1/query/explain. */
export interface QueryExplainResponseDto {
  plan_text: string;
  estimated_cost_ms: number;
}

/** Answers POST /v1/query/trace. */
export interface QueryTraceResponseDto {
  trace_text: string;
  total_latency_ms: number;
}

/** Answers POST /v1/reason. */
export interface ReasonResponseDto {
  inferences: InferenceStepDto[];
  status: string | null;
  trace?: string;
}

export interface RecallCellDto {
  subject: string;
  predicate: string;
}

export interface RecallClaimDto {
  statement_id: string;
  object_label: string;
  object_entity_id?: string;
  state: ClaimStateWire;
  tier: number;
  confidence: number;
  valid_from_unix_nanos: number;
  valid_to_unix_nanos: number;
  evidence: string[];
}

export interface RecallEdgeDto {
  target: string;
  kind: EdgeKindWire;
  weight: number;
}

export interface RecallEntityDto {
  id: string;
  name: string | null;
  type_qname: string;
}

export interface RecallGraphDto {
  entities: RecallEntityDto[];
  statements: RecallStatementDto[];
  relations: RecallRelationDto[];
}

export interface RecallRelationDto {
  from_name: string | null;
  predicate: string;
  to_name: string | null;
}

/** Answers POST /v1/recall. */
export interface RecallResponseDto {
  shape: string;
  evidence_complete: boolean;
  memories: MemoryHit[];
  shape_disposition: ShapeDispositionWire;
  empty_reason?: EmptyReasonWire;
  emptied_by_state?: ClaimStateWire;
  cell?: RecallCellDto;
  claims: RecallClaimDto[];
  claims_next_cursor: number[];
  is_final: boolean;
  cumulative_count: number;
  estimated_remaining?: number;
  trace?: RecallTrace;
}

export interface RecallStatementDto {
  id: string;
  subject_name: string | null;
  predicate: string;
  object_label: string | null;
  object_entity_id?: string;
  confidence: number;
  event_at_unix_nanos?: number;
}

/** Borrowed from brain-db-sdk's wire module; not defined by the contract. */
export type RecallTrace = unknown;

/** Answers GET /v1/relations/{id}. */
export interface RelationDetailDto {
  relation_id: string;
  relation_type: string;
  from_entity: string;
  to_entity: string;
  confidence: number;
  valid_from_unix_nanos: number;
  valid_to_unix_nanos: number;
  is_symmetric: boolean;
  properties?: string;
  version: number;
  superseded_by?: string;
  supersedes?: string;
  chain_root: string;
  extractor_id: number;
  extracted_at_unix_nanos: number;
  tombstoned_at_unix_nanos: number;
  tombstoned: boolean;
}

/** Answers POST /v1/entities/resolve. */
export interface ResolveEntityResponseDto {
  outcome: string;
  tier: number;
  confidence: number;
  entity_id: string | null;
  candidate_ids: string[];
}

/** Answers POST /v1/statements/{id}/retract. */
export interface RetractStatementResponseDto {
  retracted_at_unix_nanos: number;
  will_zero_at_unix_nanos: number;
}

/** Borrowed from brain-db-sdk's wire module; not defined by the contract. */
export type RetrieverNameWire = number;

/** Answers DELETE /v1/schema/{kind}/{name}. */
export interface SchemaDropResponseDto {
  namespace: string;
  schema_version: number;
  target_kind: number;
  target_name: string;
  dropped: boolean;
  live_rows: number;
  validation_errors: SchemaErrorDto[];
}

/** Answers GET /v1/schema. */
export interface SchemaDto {
  namespace: string;
  schema_version: number;
  schema_document: string;
  uploaded_at_unix_nanos: number;
  validator_version: number;
}

export interface SchemaErrorDto {
  code: string;
  message: string;
  line: number;
  column: number;
  length: number;
  severity: number;
}

/** Answers PUT /v1/schema. */
export interface SchemaReplaceDto {
  namespace: string;
  schema_version: number;
  dropped_count: number;
  validation_errors: SchemaErrorDto[];
}

/** Answers POST /v1/schema. */
export interface SchemaUploadDto {
  namespace: string;
  schema_version: number;
  backward_compatible: boolean;
  validation_errors: SchemaErrorDto[];
}

/** Answers POST /v1/schema/validate. */
export interface SchemaValidateDto {
  namespace: string;
  would_be_version: number;
  validation_errors: SchemaErrorDto[];
}

export interface SchemaVersionDto {
  schema_version: number;
  uploaded_at_unix_nanos: number;
  validator_version: number;
  has_source_text: boolean;
}

/** Answers DELETE /v1/sessions/{id}. */
export interface SessionErasedDto {
  space_id: string;
  brain_space_id: string;
  session_id: number;
  existed: boolean;
  memories_forgotten: number;
}

/** Answers POST /v1/sessions. */
export interface SessionProvisionDto {
  space_id: string;
  brain_space_id: string;
  session_id: number;
  created: boolean;
  created_at_unix_nanos: number;
  last_active_unix_nanos: number;
  memory_count: number;
}

export interface SessionSummaryDto {
  session_id: number;
  created_at_unix_nanos: number;
  last_active_unix_nanos: number;
  title: string | null;
  memory_count: number;
}

/** Borrowed from brain-db-sdk's wire module; not defined by the contract. */
export type ShapeDispositionWire = number;

/** Answers DELETE /v1/spaces. */
export interface SpaceErasedDto {
  space: string;
  existed: boolean;
  memories_forgotten: number;
}

/** Answers POST /v1/spaces. */
export interface SpaceProvisionDto {
  space: string;
  created: boolean;
  created_at_unix_nanos: number;
  last_active_unix_nanos: number;
  memory_count: number;
  session_count: number;
}

/** Answers GET /v1/spaces/{space}/state. */
export interface SpaceStateDto {
  counts: KnownSpaceCounts;
  stored_bytes: KnownStoreClassBytes;
  stats_epoch: number;
}

export interface SpaceSummaryDto {
  space: string;
  created_at_unix_nanos: number;
  last_active_unix_nanos: number;
  memory_count: number;
  session_count: number;
}

export interface StageArtifactDto {
  vector: number[];
  record: StageRecordDto | null;
  keyword_fields: StageKeywordFieldDto[];
  graph: StageGraphDto | null;
}

export type StageEventDto =
  | { type: "auto_edge"; edges_written: number }
  | { type: "temporal_edge"; edges_written: number }
  | {
      type: "extractor";
      entity_count: number;
      statement_count: number;
      relation_count: number;
      error_message: string;
    };

export interface StageGraphDto {
  nodes: StageGraphNodeDto[];
  edges: StageGraphEdgeDto[];
}

export interface StageGraphEdgeDto {
  source: string;
  target: string;
  predicate: string;
  kind: string;
  confidence: number;
  event_at_unix_nanos?: number;
}

export interface StageGraphNodeDto {
  id: string;
  name: string | null;
  kind: string;
  type_qname: string;
}

export interface StageKeywordFieldDto {
  field: string;
  terms: string[];
}

/** Borrowed from brain-db-sdk's wire module; not defined by the contract. */
export type StageKind = number;

export interface StageRecordDto {
  memory_id: string;
  kind: number;
  salience: number;
  created_at_unix_nanos: number;
  occurred_at_unix_nanos: number;
  vector_dim: number;
  text_len: number;
  lsn: number;
}

/** Answers GET /v1/statements/{id}. */
export interface StatementDetailDto {
  statement_id: string;
  kind: string;
  subject: string;
  predicate: string;
  object: StatementObjectDto;
  confidence: number;
  state: string;
  event_at_unix_nanos: number;
  valid_from_unix_nanos: number;
  valid_to_unix_nanos: number;
  tombstoned: boolean;
  version: number;
  superseded_by?: string;
  supersedes?: string;
  chain_root: string;
  extractor_id: number;
  extracted_at_unix_nanos: number;
  schema_version: number;
  tombstoned_at_unix_nanos: number;
  tombstone_reason: number;
}

/** Answers GET /v1/statements/{id}/history. */
export interface StatementHistoryResponseDto {
  items: StatementDetailDto[];
  chain_root: string;
  total_versions: number;
  next_cursor?: string;
}

export type StatementObjectDto =
  | { kind: "entity"; id: string }
  | { kind: "value"; value: StatementValueDto }
  | { kind: "memory"; id: string }
  | { kind: "statement"; id: string };

export type StatementValueDto =
  | { type: "text"; value: string }
  | { type: "integer"; value: number }
  | { type: "float"; value: number }
  | { type: "bool"; value: boolean }
  | { type: "unix_nanos"; value: number }
  | { type: "blob"; value: number[] };

/** Answers GET /v1/subscribe (one event of the stream, not a body). */
export interface SubscriptionEventDto {
  event_type: string;
  memory_id: string;
  session_id: number;
  text: string;
  kind: number;
  salience: number;
  timestamp_unix_nanos: number;
  lsn: number;
  graph?: GraphEventDto;
  edge?: EdgeEventDto;
  stage_kind?: string;
  stage_outcome?: string;
  stage?: StageEventDto;
}

/** Answers POST /v1/relations/{id}/supersede. */
export interface SupersedeRelationResponseDto {
  new_relation_id: string;
  version: number;
}

/** Answers POST /v1/statements/{id}/supersede. */
export interface SupersedeStatementResponseDto {
  new_statement_id: string;
  chain_root: string;
  version: number;
}

/** Answers DELETE /v1/entities/{id}. */
export interface TombstoneEntityResponseDto {
  tombstoned_at_unix_nanos: number;
}

/** Answers DELETE /v1/relations/{id}. */
export interface TombstoneRelationResponseDto {
  tombstoned_at_unix_nanos: number;
}

/** Answers DELETE /v1/statements/{id}. */
export interface TombstoneStatementResponseDto {
  tombstoned_at_unix_nanos: number;
}

export interface TraversalPathDto {
  steps: TraversalStepDto[];
}

export interface TraversalStepDto {
  relation_id: string;
  from: string;
  to: string;
  relation_type: string;
  depth: number;
}

/** Answers POST /v1/entities/{id}/traverse. */
export interface TraverseResponseDto {
  paths: TraversalPathDto[];
  total_paths: number;
  truncated: boolean;
}

/** Answers DELETE /v1/links. */
export interface UnlinkResponseDto {
  source: string;
  target: string;
  kind: string;
  removed: boolean;
}

/** Answers POST /v1/entities/{id}/unmerge. */
export interface UnmergeEntityResponseDto {
  restored_entity_id: string;
}

/** Answers GET /v1/whoami. */
export interface WhoamiDto {
  namespace: string;
  space_id: string;
  space: string | null;
  brain_space_id: string;
  permissions: PermissionsDto;
}

/**
 * What each route answers with, keyed by the request that reaches it.
 *
 * A route brain-edge drops disappears from this map, so the backend method
 * that still calls it stops compiling — which is the point of naming the
 * route rather than the type in a method's signature.
 */
export interface BrainRouteResponses {
  "DELETE /v1/entities/{id}": TombstoneEntityResponseDto;
  "DELETE /v1/links": UnlinkResponseDto;
  "DELETE /v1/llm-credential": DeleteLlmCredentialDto;
  "DELETE /v1/memories": ForgetResponseDto;
  "DELETE /v1/relations/{id}": TombstoneRelationResponseDto;
  "DELETE /v1/schema/{kind}/{name}": SchemaDropResponseDto;
  "DELETE /v1/sessions/{id}": SessionErasedDto;
  "DELETE /v1/spaces": SpaceErasedDto;
  "DELETE /v1/statements/{id}": TombstoneStatementResponseDto;
  "GET /v1/capabilities": CapabilitiesDto;
  "GET /v1/entities": ListEntitiesResponseDto;
  "GET /v1/entities/{id}": EntityDetailDto;
  "GET /v1/entities/{id}/relations": ListRelationsResponseDto;
  "GET /v1/entity-types": ListEntityTypesResponseDto;
  "GET /v1/extractors": ListExtractorsResponseDto;
  "GET /v1/graph": GraphPageDto;
  "GET /v1/llm-credential": LlmCredentialDto;
  "GET /v1/memories": MemoryListPageDto;
  "GET /v1/memories/{id}/inspect": MemoryInspectDto;
  "GET /v1/relations/{id}": RelationDetailDto;
  "GET /v1/schema": SchemaDto;
  "GET /v1/schemas": ListSchemasResponseDto;
  "GET /v1/sessions": ListSessionsResponseDto;
  "GET /v1/spaces": ListSpacesResponseDto;
  "GET /v1/spaces/{space}/state": SpaceStateDto;
  "GET /v1/statements": ListStatementsResponseDto;
  "GET /v1/statements/{id}": StatementDetailDto;
  "GET /v1/statements/{id}/history": StatementHistoryResponseDto;
  "GET /v1/subscribe": SubscriptionEventDto;
  "GET /v1/whoami": WhoamiDto;
  "POST /v1/entities": CreateEntityResponseDto;
  "POST /v1/entities/{id}/merge": MergeEntityResponseDto;
  "POST /v1/entities/{id}/rename": EntityDetailDto;
  "POST /v1/entities/{id}/traverse": TraverseResponseDto;
  "POST /v1/entities/{id}/unmerge": UnmergeEntityResponseDto;
  "POST /v1/entities/resolve": ResolveEntityResponseDto;
  "POST /v1/links": LinkResponseDto;
  "POST /v1/llm-credential/verify": LlmCredentialCheckDto;
  "POST /v1/memories": EncodeResponseDto;
  "POST /v1/memories/vector": EncodeResponseDto;
  "POST /v1/plan": PlanResponseDto;
  "POST /v1/procedural/materialize": MaterializeProceduralResponseDto;
  "POST /v1/query/explain": QueryExplainResponseDto;
  "POST /v1/query/trace": QueryTraceResponseDto;
  "POST /v1/reason": ReasonResponseDto;
  "POST /v1/recall": RecallResponseDto;
  "POST /v1/relations": CreateRelationResponseDto;
  "POST /v1/relations/{id}/supersede": SupersedeRelationResponseDto;
  "POST /v1/schema": SchemaUploadDto;
  "POST /v1/schema/validate": SchemaValidateDto;
  "POST /v1/sessions": SessionProvisionDto;
  "POST /v1/spaces": SpaceProvisionDto;
  "POST /v1/statements": CreateStatementResponseDto;
  "POST /v1/statements/{id}/retract": RetractStatementResponseDto;
  "POST /v1/statements/{id}/supersede": SupersedeStatementResponseDto;
  "PUT /v1/entities/{id}": EntityDetailDto;
  "PUT /v1/llm-credential": PutLlmCredentialDto;
  "PUT /v1/schema": SchemaReplaceDto;
}

/** The body of `R`'s response, where `R` names method and path. */
export type RouteResponse<R extends keyof BrainRouteResponses> = BrainRouteResponses[R];
