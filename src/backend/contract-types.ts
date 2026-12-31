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

export interface AdmissionDiagnostic {
  ordinal: number;
  kind: AdmissionDiagnosticKind;
  path: string | null;
}

export type AdmissionDiagnosticKind =
  | "stringified_field_repaired"
  | "quote_normalized"
  | "missing_fact_link"
  | "ambiguous_fact_link"
  | "self_fact_link"
  | "invalid_fact_link"
  | "declared_role_mismatch"
  | "declared_value_mismatch"
  | "missing_time_anchor"
  | "unresolved_time_anchor"
  | "slot_quote_not_found"
  | "slot_quote_ambiguous"
  | "time_invalid_edtf"
  | "time_precision_mismatch"
  | "time_duration_mismatch"
  | "time_actual_after_created_at"
  | "time_unsplit_range"
  | "time_year_from_reference"
  | "ungrounded_value"
  | "replaced_value_denied"
  | "agent_designation_ignored"
  | "time_invalid_recurrence"
  | "time_recurring_point"
  | "same_as_malformed"
  | "same_as_no_entity";

export type AdmissionDispositionDto =
  | { admitted: AssertionIdDto }
  | { dropped: AdmissionReason };

export type AdmissionReason =
  | { compose_rejected: ComposeReason }
  | "invalid_citation"
  | "invalid_reference"
  | "cyclic_reference"
  | "invalid_role_shape"
  | "incompatible_value"
  | "invalid_assertion"
  | "duplicate_identity"
  | "out_of_scope_reference"
  | "stale_reference"
  | "invalid_link"
  | "invalid_time_anchor"
  | "invalid_quantity_reference"
  | "self_relation";

export type AdmitFailure = "deferred" | "deadline" | "stale_attempt" | "owner_refused";

export type AdmitReceiptDto =
  | "not_run"
  | { failed: AdmitFailure }
  | {
      completed: {
        outcomes: ReceiptRowsOfAdmitReceiptRowDto;
        downgrades: ReceiptRowsOfSlotDowngradeView;
        diagnostics: ReceiptRowsOfAdmissionDiagnostic;
      };
    };

export interface AdmitReceiptRowDto {
  ordinal: number;
  disposition: AdmissionDispositionDto;
}

export type AgentKindDto = "person" | "agent" | "service" | "tool" | "device";

export type AnchorOffsetView = { exact: string } | { at_most: string };

export type AnchorRelation = "before" | "after" | "during" | "starts" | "ends" | "until";

export type AnchorTimePointDto = { instant: string } | { civil: CivilDateTimeDto };

export type AssertionFallbackDto =
  | "declared"
  | "open"
  | { unstructured: { created_at: CreatedAtDto | null } };

export interface AssertionFillerDto {
  slot: StructuralSlot;
  value: AssertionValueDto;
  citation: Citation;
  schema_role?: string;
  reference: RoleReferenceView | null;
  label?: string;
  question?: QuestionView;
  purpose?: boolean;
}

export interface AssertionIdDto {
  memory_id: string;
  generation: string;
  ordinal: number;
}

export interface AssertionInspectDto {
  assertions: InspectPageDtoOfAssertionInspectRowDto;
  receipt: InspectReceiptDto | null;
}

export interface AssertionInspectRowDto {
  assertion_id: AssertionIdDto;
  schema_generation_id: string;
  text: string;
  span: Span;
  kind: AssertionKind;
  predicate: AssertionPredicateView | null;
  roles: AssertionFillerDto[];
  circumstances: AssertionFillerDto[];
  polarity: Polarity;
  modality: Modality;
  recurrence: Recurrence;
  property: AssertionProperty | null;
  attribution: AttributionDto[];
  links: AssertionLinkDto[];
  nested: boolean;
  fallback: AssertionFallbackDto;
  time: AssertionTimeDto | null;
}

export type AssertionKind = "event" | "state";

export interface AssertionLinkDto {
  kind: LinkKind;
  target: AssertionIdDto;
}

export interface AssertionPredicateView {
  base_form: string;
  definition: string;
  text: string | null;
  span: Span | null;
  lang: string;
  resolution: PredicateResolution;
  symmetric: boolean;
}

export interface AssertionProperty {
  name: string;
  values: PropertyValues;
}

export interface AssertionTimeAnchorDto {
  target: AssertionIdDto;
  relation: AnchorRelation;
  offset: AnchorOffsetView | null;
}

export type AssertionTimeAxisDto = "occurred" | "valid" | "recorded";

export type AssertionTimeBoundDto =
  | { known: TimePointDto }
  | { uncertain: TimePointDto }
  | "open"
  | "unknown"
  | "unresolved";

export interface AssertionTimeDto {
  text: string | null;
  span: Span | null;
  value: string | null;
  precision: TimePrecisionDto;
  zone: Zone;
  approximate: boolean;
  anchor: AssertionTimeAnchorDto | null;
  explanation?: AssertionTimeExplanationDto;
  rule?: string;
}

export interface AssertionTimeExplanationDto {
  precision: string;
  anchor: string | null;
  reference: ReferenceBasis | null;
}

export type AssertionValueDto =
  | { entity: { id: string; text: string | null } }
  | { literal: string }
  | { quantity: QuantityDto }
  | { time: AssertionTimeDto }
  | { assertion: AssertionIdDto };

export interface Attachment {
  text: string;
  media_type: string;
}

export type AttributionAgentDto =
  | "creator"
  | "audience"
  | "source"
  | "segment_creator"
  | { entity: string }
  | { literal: string };

export type AttributionBasis =
  | "stated"
  | "observed"
  | "reported"
  | "recorded"
  | "inferred"
  | "shared";

export interface AttributionDto {
  agent: AttributionAgentDto;
  basis: AttributionBasis;
  span: Span | null;
}

export interface Audience {
  agent: string;
  primary: boolean;
}

/** Answers GET /v1/capabilities. */
export interface CapabilitiesDto {
  rerank: boolean;
  llm_extractor: boolean;
  classifier_extractor: boolean;
  pattern_extractor: boolean;
  schema_namespaces: string[];
  vector_dim: number;
}

export type Citation = { span: Span } | "creator" | "primary_audience" | "inferred";

export interface CitedAssertionTimeDto {
  assertion_id: AssertionIdDto;
  citation: Span;
  time: ProjectedAssertionTimeDto;
  recorded_at_unix_nanos: number;
}

export interface CivilDateTimeDto {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  nanosecond: number;
}

export type ClaimStateDto =
  | "current"
  | "superseded"
  | "contested"
  | "stale"
  | "unsupported"
  | "retracted"
  | "voided"
  | "unspecified";

export type ComposeDisposition = "decoded" | { rejected: ComposeRefusal };

export type ComposeFailure =
  | "deferred"
  | "deadline"
  | "provider"
  | "unavailable"
  | "invalid_output"
  | "limit_exceeded"
  | "declined";

export type ComposeReason =
  | "quote_not_found"
  | "quote_ambiguous"
  | "invalid_predicate"
  | "invalid_source"
  | "invalid_schema"
  | "malformed_candidate"
  | "malformed_citation"
  | "malformed_time"
  | "malformed_quantity"
  | "limit_exceeded"
  | "schema_mismatch"
  | "invalid_slot"
  | "invalid_reference"
  | "duplicate_identity"
  | "noun_phrase_decomposition"
  | "unsourced_denial"
  | "speech_act";

export type ComposeReceiptDto =
  | "not_run"
  | { failed: ComposeFailure }
  | {
      completed: {
        used: ReceiptRowsOfInt;
        unused: ReceiptRowsOfInt;
        outcomes: ReceiptRowsOfComposeReceiptRowView;
        opened: ReceiptRowsOfOpenedRoleView;
      };
    };

export interface ComposeReceiptRowView {
  ordinal: number;
  outcome: ComposeDisposition;
}

export interface ComposeRefusal {
  reason: ComposeReason;
  path: string;
  detail: RefusalDetail | null;
}

export type CountDto = { exactness: "exact"; value: number } | { exactness: "unindexed" };

export type CoverageDto = "empty" | "covered" | "behind" | "diverged" | "unavailable";

export interface CreatedAtDto {
  value: TimePointDto;
  precision: TimePrecisionDto;
  zone?: Zone;
}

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

export type DeclaredAgentView =
  | "creator"
  | "segment_creator"
  | "audience"
  | "audience_group"
  | "organization"
  | "source";

/** Answers DELETE /v1/llm-credential. */
export interface DeleteLlmCredentialDto {
  deleted: boolean;
}

export interface DerivationReceiptDto {
  schema_generation_id: string;
  detect: DetectReceiptDto;
  compose: ComposeReceiptDto;
  admit: AdmitReceiptDto;
}

export type DesignationFailure = "uncited";

export interface DetectedSpanView {
  id: number;
  label: number;
  span: Span;
  score: number;
}

export type DetectFailure =
  | "deferred"
  | "deadline"
  | "provider"
  | "invalid_output"
  | "limit_exceeded";

export type DetectReceiptDto =
  | "not_run"
  | { failed: DetectFailure }
  | { completed: { findings: ReceiptRowsOfDetectedSpanView } };

export type DowngradeReason =
  | "missing_entity_evidence"
  | "incompatible_entity_evidence"
  | "unresolved_entity";

export type DropReasonDto =
  | "filter"
  | "exclude"
  | "budget"
  | "diversity"
  | "lane_declined";

export type EdgeDirectionWire = "Outgoing" | "Incoming";

export type EdgeEndKindDto = "memory" | "entity";

export interface EdgeEventDto {
  from_kind: EdgeEndKindDto;
  from_id: string;
  to_kind: EdgeEndKindDto;
  to_id: string;
  kind: string;
  relation_type_id: number | null;
  weight: number;
  relation_id: string | null;
  superseded_relation_id: string | null;
  origin: EdgeOriginDto;
}

export type EdgeOriginDto = "explicit" | "auto_derived";

export type EmptyReasonDto = "no_cell" | "no_current_claim" | "not_in_force";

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
  kind: MemoryKindDto;
  ingested_at: string;
  auto_edges_added: number;
  lsn: string;
  space_id: string;
  session_id: string | null;
  edges_out_count: number;
  embedding_model_fp: string;
  pending_stages: StageKindDto[];
  has_active_schema: boolean;
  trace?: EncodeTraceDto;
  processing_lag: number;
}

export interface EncodeTraceArtifactsDto {
  entities: EncodeTraceEntityDto[];
  statements: EncodeTraceStatementDto[];
  relations: EncodeTraceRelationDto[];
  indexes: EncodeTraceIndexDto[];
  dedup: EncodeTraceDedupDto;
}

export interface EncodeTraceDedupDto {
  was_deduplicated: boolean;
  matched_memory_id: string | null;
}

export interface EncodeTraceDto {
  stages: EncodeTraceStageDto[];
  artifacts: EncodeTraceArtifactsDto;
  total_latency_us: number;
}

export interface EncodeTraceEntityDto {
  id: string;
  name: string | null;
  type_qname: string;
}

export interface EncodeTraceIndexDto {
  name: string;
  status: TraceStatusDto;
}

export interface EncodeTraceRelationDto {
  source_name: string | null;
  predicate: string;
  target_name: string | null;
  polarity: Polarity;
  modality: Modality;
  recurrence: Recurrence;
}

export interface EncodeTraceStageDto {
  name: string;
  status: TraceStatusDto;
  latency_us: number;
  detail: string;
  artifact?: StageArtifactDto;
}

export interface EncodeTraceStatementDto {
  id: string;
  subject_name: string | null;
  predicate: string;
  object_name: string | null;
  confidence: number;
  event_at_unix_nanos?: number;
}

/**
 * Answers:
 *
 *   GET /v1/entities/{id}
 *   PUT /v1/entities/{id}
 *   POST /v1/entities/{id}/rename
 */
export interface EntityDetailDto {
  entity_id: string;
  entity_type_id: number | null;
  kind: string | null;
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

export interface ExchangeMemberDto {
  memory_id: string;
  text: string | null;
  created_at?: CreatedAtDto;
  assertion?: PromotedAssertionDto;
  ingested_at: string;
  creator: string | null;
  attachments?: Attachment[];
  matched: boolean;
}

export interface ExtractorDto {
  extractor_id: number;
  namespace: string;
  name: string;
  kind: ExtractorKindDto;
  schema_version: number;
  created_at_unix_nanos: number;
}

export type ExtractorKindDto = "pattern" | "classifier" | "llm";

/** Answers DELETE /v1/memories. */
export interface ForgetResponseDto {
  memory_id: string;
  was_already_forgotten: boolean;
  edges_removed: number;
  restore_until: number | null;
}

export type GenericRelationSlot =
  | "object"
  | "recipient"
  | "participant"
  | "destination"
  | "location"
  | "origin"
  | "qualifier"
  | "subject"
  | "content"
  | "about"
  | "time"
  | "reason"
  | "manner"
  | "condition"
  | "quantity";

export type GraphEdgeDto = {
  from_id: string;
  to_id: string;
  kind: string;
  statement?: GraphStatementDto;
  polarity?: Polarity;
  modality?: Modality;
  recurrence?: Recurrence;
} & GraphEdgeIdentityDto;

export type GraphEdgeIdentityDto = RelationIdentityDto | { label: string };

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
      kind: string;
      subject: string;
      predicate: string;
      confidence: number;
      polarity: Polarity;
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
    };

export interface GraphNodeDto {
  id: string;
  kind: string;
  label: string;
  type_qname: string | null;
  entity_kind: string | null;
  state?: ClaimStateDto;
}

/** Answers GET /v1/graph. */
export interface GraphPageDto {
  nodes: GraphNodeDto[];
  edges: GraphEdgeDto[];
  next_cursor?: string;
}

export interface GraphStatementDto {
  statement_id: string;
  predicate: string;
  state: ClaimStateDto;
  polarity: Polarity;
}

export type IdentityRuleView = "short_form";

export interface InferenceStepDto {
  step_index: number;
  claim: string;
  supporting_memories: string[];
  contradicting_memories: string[];
  confidence: number;
  inference_kind: string;
}

export type InspectAdmitReceiptDto =
  | "not_run"
  | { failed: AdmitFailure }
  | {
      completed: {
        outcomes: InspectPageDtoOfAdmitReceiptRowDto;
        downgrades: InspectPageDtoOfSlotDowngradeView;
        diagnostics: InspectPageDtoOfAdmissionDiagnostic;
      };
    };

export type InspectComposeReceiptDto =
  | "not_run"
  | { failed: ComposeFailure }
  | {
      completed: {
        used: InspectPageDtoOfInt;
        unused: InspectPageDtoOfInt;
        outcomes: InspectPageDtoOfComposeReceiptRowView;
        opened: ReceiptRowsOfOpenedRoleView;
      };
    };

export type InspectDetectReceiptDto =
  | "not_run"
  | { failed: DetectFailure }
  | { completed: { findings: InspectPageDtoOfDetectedSpanView } };

export interface InspectEntityDto {
  id: string;
  name: string | null;
  type_qname: string;
  kind: string | null;
  aliases: string[];
}

export interface InspectIndexDto {
  index: InspectIndexNameWire;
  state: string;
  at: number | null;
  holds?: InspectIndexHoldsDto;
}

export type InspectIndexHoldsDto =
  | { terms: number; fields: number }
  | { dims: number }
  | { questions: number }
  | { entities: number; relations: number }
  | { links: number };

export type InspectIndexNameWire =
  | "text"
  | "meaning"
  | "question"
  | "graph"
  | "relationship_search";

export interface InspectKeywordWire {
  field: string;
  term: string;
  ranges: InspectTextRangeWire[];
}

export interface InspectPageDtoOfAdmissionDiagnostic {
  rows: AdmissionDiagnostic[];
  total: number;
  next?: string;
}

export interface InspectPageDtoOfAdmitReceiptRowDto {
  rows: AdmitReceiptRowDto[];
  total: number;
  next?: string;
}

export interface InspectPageDtoOfAssertionInspectRowDto {
  rows: AssertionInspectRowDto[];
  total: number;
  next?: string;
}

export interface InspectPageDtoOfComposeReceiptRowView {
  rows: ComposeReceiptRowView[];
  total: number;
  next?: string;
}

export interface InspectPageDtoOfDetectedSpanView {
  rows: DetectedSpanView[];
  total: number;
  next?: string;
}

export interface InspectPageDtoOfInt {
  rows: number[];
  total: number;
  next?: string;
}

export interface InspectPageDtoOfSlotDowngradeView {
  rows: SlotDowngradeView[];
  total: number;
  next?: string;
}

export interface InspectQuestionWire {
  ordinal: number;
  text: string;
  source: MatchedQuestionSourceWire;
  answer_range?: InspectTextRangeWire;
}

export interface InspectReceiptDto {
  schema_generation_id: string;
  detect: InspectDetectReceiptDto;
  compose: InspectComposeReceiptDto;
  admit: InspectAdmitReceiptDto;
}

export interface InspectRelationDto {
  id: string;
  subject: string;
  predicate: string;
  object: string;
  valid_from: number | null;
  valid_to: number | null;
  assertion_times: CitedAssertionTimeDto[];
  state: InspectRelationStateWire;
  polarity: Polarity;
}

export type InspectRelationStateWire = "active" | "superseded" | "tombstoned";

export interface InspectSectionDtoOfExchangeMemberDto {
  items: ExchangeMemberDto[];
  total: number | null;
  truncated: boolean;
}

export interface InspectSectionDtoOfInspectEntityDto {
  items: InspectEntityDto[];
  total: number | null;
  truncated: boolean;
}

export interface InspectSectionDtoOfInspectIndexDto {
  items: InspectIndexDto[];
  total: number | null;
  truncated: boolean;
}

export interface InspectSectionDtoOfInspectKeywordWire {
  items: InspectKeywordWire[];
  total: number | null;
  truncated: boolean;
}

export interface InspectSectionDtoOfInspectQuestionWire {
  items: InspectQuestionWire[];
  total: number | null;
  truncated: boolean;
}

export interface InspectSectionDtoOfInspectRelationDto {
  items: InspectRelationDto[];
  total: number | null;
  truncated: boolean;
}

export interface InspectSectionDtoOfInspectStatementDto {
  items: InspectStatementDto[];
  total: number | null;
  truncated: boolean;
}

export interface InspectSectionDtoOfMemoryEdgeDto {
  items: MemoryEdgeDto[];
  total: number | null;
  truncated: boolean;
}

export interface InspectStatementDto {
  id: string;
  subject: string;
  predicate: string;
  object: StatementObjectDto;
  polarity: Polarity;
  kind: string;
  confidence: number;
  state: ClaimStateDto;
  valid_from: number | null;
  valid_to: number | null;
  assertion_times: CitedAssertionTimeDto[];
  superseded_by: string | null;
  templated_questions: string[];
}

export interface InspectTextRangeWire {
  start: number;
  end: number;
}

export type IvfCacheTemperatureDto = "unobserved" | "cold" | "mixed" | "warm";

export type KnownBytesDto =
  | { state: "exact"; value: StoreClassBytesDto }
  | { state: "unknown"; reason: UnknownReasonDto };

export type KnownCountsDto =
  | { state: "exact"; value: SpaceCountsDto }
  | { state: "unknown"; reason: UnknownReasonDto };

export type KnownMemoryKindCountsDto =
  | { state: "exact"; value: MemoryKindCountsDto }
  | { state: "unknown"; reason: UnknownReasonDto };

export type KnownOfMemoryRowCounts =
  | { state: "exact"; value: MemoryRowCounts }
  | { state: "unknown"; reason: UnknownReason };

export interface LaneScoreDto {
  retriever: RetrieverNameDto;
  score: number;
}

export type LinkFailure = "no_window_fact" | "no_prior_fact";

export type LinkKind =
  | "corrects"
  | "exception_to"
  | "instead_of"
  | "part_of"
  | "supports";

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

export interface ListEntityTypesMetaDto {
  next_cursor?: string;
}

/** Answers GET /v1/entity-types. */
export interface ListEntityTypesResponseDto {
  data: EntityTypeDto[];
  meta: ListEntityTypesMetaDto;
}

export interface ListExtractorsMetaDto {
  next_cursor?: string;
}

/** Answers GET /v1/extractors. */
export interface ListExtractorsResponseDto {
  data: ExtractorDto[];
  meta: ListExtractorsMetaDto;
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

export interface ListSessionsMetaDto {
  space_id: string;
  next_cursor?: string;
}

/** Answers GET /v1/sessions. */
export interface ListSessionsResponseDto {
  data: SessionSummaryDto[];
  meta: ListSessionsMetaDto;
}

export interface ListSpacesMetaDto {
  next_cursor?: string;
  cross_shard_complete: boolean;
}

/** Answers GET /v1/spaces. */
export interface ListSpacesResponseDto {
  data: SpaceSummaryDto[];
  meta: ListSpacesMetaDto;
}

/** Answers GET /v1/statements. */
export interface ListStatementsResponseDto {
  statements: StatementDetailDto[];
  count: number;
  next_cursor?: string;
}

/** Answers POST /v1/llm-credential/verify. */
export interface LlmCredentialCheckDto {
  status: LlmCredentialVerifyOutcome;
  valid?: boolean;
  reason?: string;
  provider: string;
}

/** Answers GET /v1/llm-credential. */
export interface LlmCredentialDto {
  provider: string;
  model: string;
  base_url: string;
  base_url_allowed: boolean;
  fingerprint: string;
  created_at_unix_nanos: number;
}

export type LlmCredentialVerifyOutcome =
  | "ok"
  | "unauthorized"
  | "not_found"
  | "unreachable"
  | "refused_by_policy"
  | "tls_error"
  | "timeout"
  | "rate_limited";

/** Answers GET /v1/llm-credential/defaults. */
export interface LlmProviderDefaultsDto {
  openai: string;
  anthropic: string;
}

export interface MatchedQuestion {
  ordinal: number;
  source: MatchedQuestionSourceWire;
  text: string;
  answer_range: InspectTextRangeWire;
}

export type MatchedQuestionSourceWire = "hyde" | "turn";

/** Answers POST /v1/procedural/materialize. */
export interface MaterializeProceduralResponseDto {
  system_block: string;
  statement_ids: string[];
  total_candidates: number;
  trimmed_by_budget: boolean;
}

/** Answers GET /v1/memories/{id}. */
export interface MemoryDetailDto {
  memory_id: string;
  text: string;
  kind: MemoryKindDto;
  speaker: string | null;
  space_id: string;
  session_id: string | null;
  session_ordinal: number | null;
  lifecycle: MemoryLifecycleDto;
  ingested_at: string;
  created_at?: CreatedAtDto;
  salience_now: number;
  salience_initial: number;
  counts: KnownOfMemoryRowCounts;
  text_len: number;
  lsn: string;
  stored_at: number;
  supersedes?: string;
  superseded_by?: string;
  restore_until?: number;
  pipeline: MemoryPipelineDetailWire | null;
  source?: MemorySourceDto;
}

export interface MemoryEdgeDto {
  kind: string;
  direction: string;
  peer: string;
  weight: number;
  created_at_unix_nanos: number;
  annotation?: string;
}

/** Answers POST /v1/memories/feedback. */
export interface MemoryFeedbackResponseDto {
  recorded: number;
  unknown: string[];
  wrong_claims: string[];
  recorded_at_unix_nanos: number;
}

export type MemoryHistoryActorKindDto = "extraction" | "subject";

export type MemoryHistoryChangeDto =
  | "stored"
  | "fact_added"
  | "fact_superseded"
  | "fact_retracted"
  | "relation_added"
  | "relation_superseded"
  | "linked"
  | "unlinked"
  | "superseded"
  | "forgotten"
  | "restored"
  | "reextracted";

export interface MemoryHistoryEntryDto {
  at: number;
  change: MemoryHistoryChangeDto;
  object_id?: string;
  by_memory?: string;
  actor?: string;
  actor_kind?: MemoryHistoryActorKindDto;
}

export interface MemoryHistoryMetaDto {
  next_cursor?: string;
  truncated_before?: number;
}

/** Answers GET /v1/memories/{id}/history. */
export interface MemoryHistoryPageDto {
  data: MemoryHistoryEntryDto[];
  meta: MemoryHistoryMetaDto;
}

export interface MemoryHit {
  creator: string | null;
  memory_id: string;
  text: string;
  attachments?: Attachment[];
  similarity_score: number;
  score: number;
  fused_score: number;
  rerank_score: number | null;
  confidence: number;
  salience_now: number;
  kind: MemoryKindDto;
  ingested_at: string;
  graph?: RecallGraphDto;
  space_id: string | null;
  session_id: string | null;
  session_ordinal: number | null;
  lifecycle: MemoryLifecycleDto;
  counts: KnownOfMemoryRowCounts;
  pipeline: MemoryPipelineWire;
  edges: RecallEdgeDto[] | null;
  contributing_retrievers: RetrieverNameDto[];
  claims: RecallHitClaimDto[];
  matched_question: MatchedQuestion | null;
  exchange: ExchangeMemberDto[];
  salience_initial: number;
  lsn: string;
  flags: number;
  consolidated_at_unix_nanos: number | null;
  created_at?: CreatedAtDto;
  assertion?: PromotedAssertionDto;
  edges_out_count: number;
  edges_in_count: number;
}

/** Answers GET /v1/memories/{id}/inspect. */
export interface MemoryInspectDto {
  memory_id: string;
  text: string;
  sections: MemoryInspectSectionsDto;
  pending: MemoryInspectSectionName[];
  vector?: number[];
  source_context?: SourceContextDto;
  assertion_inspect?: AssertionInspectDto;
}

export type MemoryInspectSectionName =
  | "statements"
  | "entities"
  | "relations"
  | "links"
  | "questions"
  | "keywords"
  | "indexing"
  | "exchange";

export interface MemoryInspectSectionsDto {
  statements?: InspectSectionDtoOfInspectStatementDto;
  entities?: InspectSectionDtoOfInspectEntityDto;
  relations?: InspectSectionDtoOfInspectRelationDto;
  links: InspectSectionDtoOfMemoryEdgeDto;
  questions?: InspectSectionDtoOfInspectQuestionWire;
  keywords?: InspectSectionDtoOfInspectKeywordWire;
  indexing?: InspectSectionDtoOfInspectIndexDto;
  exchange?: InspectSectionDtoOfExchangeMemberDto;
}

export interface MemoryKindCountsDto {
  episodic: CountDto;
  semantic: CountDto;
  consolidated: CountDto;
}

export type MemoryKindDto = "episodic" | "semantic" | "consolidated" | "unknown";

export type MemoryLifecycleDto =
  | { state: "current" }
  | { state: "superseded"; superseded_by: string }
  | { state: "forgotten"; forgotten_at: number; restore_until?: number };

export interface MemoryListItemDto {
  memory_id: string;
  text: string;
  kind: MemoryKindDto;
  speaker: string | null;
  space_id: string;
  session_id: string | null;
  session_ordinal: number | null;
  lifecycle: MemoryLifecycleDto;
  ingested_at: string;
  created_at?: CreatedAtDto;
  salience_now: number;
  salience_initial: number;
  counts: KnownOfMemoryRowCounts;
  pipeline: MemoryPipelineWire;
  source?: MemorySourceDto;
}

export interface MemoryListMetaDto {
  next_cursor?: string;
  total: MemoryListTotalWire;
  scanned_through?: number;
}

/** Answers GET /v1/memories. */
export interface MemoryListPageDto {
  data: MemoryListItemDto[];
  meta: MemoryListMetaDto;
}

export type MemoryListTotalWire =
  | { exactness: "exact"; value: number }
  | { exactness: "estimate"; value: number }
  | { exactness: "unknown" };

export type MemoryPipelineCauseWire =
  | "permanent_provider_failure"
  | "retry_exhausted"
  | "publication_failed"
  | "invalid_data";

export interface MemoryPipelineDetailWire {
  settled: boolean;
  halted: boolean;
  stages: MemoryPipelineStageRecordWire[];
}

export type MemoryPipelineStageRecordWire = {
  stage: MemoryPipelineStageWire;
  attempt: number;
  at: number | null;
  queued_at?: number;
} & MemoryPipelineStageStateWire;

export type MemoryPipelineStageStateWire =
  | { state: "queued" }
  | { state: "started" }
  | { state: "retrying" }
  | { state: "completed" }
  | { state: "failed"; cause: MemoryPipelineCauseWire }
  | { state: "skipped" };

export type MemoryPipelineStageWire =
  | "embedding"
  | "extraction"
  | "entity_resolution"
  | "statement_indexing"
  | "lexical_publication"
  | "statement_vectors"
  | "auto_edges"
  | "temporal_edges";

export type MemoryPipelineWire =
  | { state: "settled" }
  | { state: "processing"; stage?: MemoryPipelineStageWire }
  | { state: "failed"; stage: MemoryPipelineStageWire; cause: MemoryPipelineCauseWire }
  | { state: "unknown"; reason: UnknownReason };

export type MemoryReextractOutcomeDto = "queued" | "already_extracted";

/** Answers POST /v1/memories/{id}/reextract. */
export interface MemoryReextractResponseDto {
  memory_id: string;
  outcome: MemoryReextractOutcomeDto;
  write_lsn: string;
}

export interface MemoryRelatedGroupDto {
  group: MemoryRelatedGroupKind;
  count: number;
  count_exact: boolean;
  items: MemoryRelatedItemDto[];
  next_cursor?: string;
}

export type MemoryRelatedGroupKind =
  | "shared_entity"
  | "shared_relation"
  | "contradicts"
  | "supersedes"
  | "superseded_by"
  | "same_exchange";

export interface MemoryRelatedItemDto extends MemoryListItemDto {
  via: string[];
}

export type MemoryRelatedMetaDto = Record<string, never>;

/** Answers GET /v1/memories/{id}/related. */
export interface MemoryRelatedPageDto {
  data: MemoryRelatedGroupDto[];
  meta: MemoryRelatedMetaDto;
}

export type MemoryRestoreOutcomeDto = "restored" | "already_active";

/** Answers POST /v1/memories/{id}/restore. */
export interface MemoryRestoreResponseDto {
  memory_id: string;
  outcome: MemoryRestoreOutcomeDto;
}

export interface MemoryRowCounts {
  statements: number;
  entities: number;
  people: number;
  relations: number;
  links_in: number;
  links_out: number;
}

export interface MemorySimilarItemDto extends MemoryListItemDto {
  score: number;
}

export interface MemorySimilarMetaDto {
  incomplete: boolean;
}

/** Answers GET /v1/memories/{id}/similar. */
export interface MemorySimilarPageDto {
  data: MemorySimilarItemDto[];
  meta: MemorySimilarMetaDto;
}

export interface MemorySourceDto {
  client_request_id?: string;
  key_id?: string;
}

export interface MemorySpeakerDto {
  name: string;
}

export interface MemorySpeakersMetaDto {
  next_cursor?: string;
}

/** Answers GET /v1/memories/speakers. */
export interface MemorySpeakersPageDto {
  data: MemorySpeakerDto[];
  meta: MemorySpeakersMetaDto;
}

/** Answers POST /v1/memories/{id}/supersede. */
export interface MemorySupersedeResponseDto {
  memory_id: string;
  superseded_id: string;
  lsn: string;
  pending_stages: StageKindDto[];
}

/** Answers POST /v1/entities/{id}/merge. */
export interface MergeEntityResponseDto {
  audit_id: string;
  grace_period_seconds: number;
}

export type Modality =
  | "actual"
  | "possible"
  | "expected"
  | "intended"
  | "scheduled"
  | "desired"
  | "required"
  | "permitted"
  | "counterfactual"
  | "recommended"
  | "asked";

export interface MultihopRecallTraceDto {
  identity: RecallTraceIdentityDto;
  slots?: RecallTraceSectionDtoOfRecallTraceSlotDto;
  clauses?: RecallTraceSectionDtoOfRecallTraceClause;
  lanes?: RecallTraceSectionDtoOfRecallTraceLaneBudget;
  dispositions?: RecallTraceSectionDtoOfRecallTraceDispositionDto;
  ranks?: RecallTraceSectionDtoOfRecallTraceRanksDto;
  coverage?: RecallTraceSectionDtoOfRecallTraceCoverageRowDto;
  hydration?: RecallTraceSectionDtoOfRecallTraceHydrationDto;
}

export interface OpenedRoleView {
  ordinal: number;
  path: string;
  slot: StructuralSlot;
  label: ReferenceLabelView;
  key: ReferentKey | null;
  words: string | null;
  cause: PlacementFailure;
}

export interface OpenRelationLabelDto {
  text: string;
  definition: string;
  role: RelationRole | null;
  source_role: RelationRole | null;
  predicate_id: number | null;
}

export type PathStopWire = "deadline" | "rows" | "no_edge" | "kind_mismatch";

export interface PermissionsDto {
  can_encode: boolean;
  can_recall: boolean;
  can_plan: boolean;
  can_reason: boolean;
  can_forget: boolean;
  can_admin: boolean;
  can_resolve: boolean;
}

export type PlacementFailure =
  | "no_agent"
  | "no_identity"
  | "contradicted"
  | "no_referent"
  | "no_members";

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

export type Polarity = "positive" | "negative";

export type PredicateResolution = { declared: number } | "open";

export type PremiseBasisWire =
  | { basis: "declared"; agent: DeclaredAgentView }
  | { basis: "composer"; label: ReferenceLabelView | null }
  | { basis: "unrecorded" };

export type PremiseContradictionDto = "other_subject" | "value" | "denied";

export type PremiseExtractionDto = "settled" | "pending" | "failed" | "read_fault";

export type PremiseStateDto =
  | "supported"
  | "contradicted"
  | "no_evidence"
  | "contested"
  | "unknown";

export type PremiseUnknownDto =
  | "unresolved"
  | "extraction_pending"
  | "extraction_failed"
  | "read_fault"
  | "other_holder";

export type ProjectedAssertionTimeAnchorDto =
  | { type: "absolute" }
  | { type: "source_created"; at: AnchorTimePointDto | null }
  | { type: "source_recorded"; at: AnchorTimePointDto | null }
  | { type: "assertion"; ordinal: number; relation: AnchorRelation };

export type ProjectedAssertionTimeDto =
  | { state: "unknown"; axis: AssertionTimeAxisDto }
  | {
      state: "stated";
      axis: AssertionTimeAxisDto;
      start: AssertionTimeBoundDto;
      end: AssertionTimeBoundDto;
      precision: TimePrecisionDto;
      approximate: boolean;
      anchor: ProjectedAssertionTimeAnchorDto;
    };

export type ProjectorDropCauseDto =
  | "not_memory_backed"
  | "statement_has_no_evidence_memory"
  | "duplicate_memory"
  | "memory_row_missing"
  | "memory_tombstoned"
  | "out_of_caller_scope";

export interface PromotedAssertionDto {
  id: AssertionIdDto;
  time: PromotedTimeDto | null;
}

export interface PromotedTimeDto {
  start: AssertionTimeBoundDto;
  end: AssertionTimeBoundDto;
  precision: TimePrecisionDto;
  approximate: boolean;
  span: Span | null;
  anchor: AssertionTimeAnchorDto | null;
  text?: string;
}

export type PropertyValues = "one" | "many";

/** Answers PUT /v1/llm-credential. */
export interface PutLlmCredentialDto {
  provider: string;
  model: string;
  base_url: string;
  fingerprint: string;
  created_at_unix_nanos: number;
}

export type QuantityBoundView = "exact" | "approximate" | "at_least" | "at_most";

export interface QuantityDto {
  value: QuantityValue;
  unit: QuantityUnit;
  property: string;
  of: QuantityOfDto | null;
  bound: QuantityBoundView;
  subset_of: QuantityReferenceDto | null;
  inferred: boolean;
  derived: boolean;
  spans: QuantitySpans;
}

export type QuantityOfDto = { entity: string } | { role: string };

export interface QuantityReferenceDto {
  assertion: AssertionIdDto;
  ordinal: number;
}

export interface QuantitySpans {
  value: Span | null;
  unit: Span | null;
  of: Span | null;
}

export interface QuantityUnit {
  text: string;
  code: string | null;
}

export type QuantityValue = { value: string } | { range: { low: string; high: string } };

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

export type QuestionView = "whether" | { which: StructuralSlot };

export type ReadStrategyDto =
  | "rescore"
  | "codes_then_rescore"
  | "resident_hnsw"
  | "shared_hnsw"
  | "mixed"
  | "disk_ivf";

/** Answers POST /v1/reason. */
export interface ReasonResponseDto {
  inferences: InferenceStepDto[];
  status: string | null;
  trace?: string;
}

export interface RecallAssertionPathEdgeDto {
  relation_id: string;
  from_role: RelationRole;
  to_role: RelationRole;
  time: ProjectedAssertionTimeDto;
}

export interface RecallCellDto {
  subject: string;
  predicate: string;
}

export type RecallCheckedAnswerDto =
  | { state: "value"; row: RecallCheckedRowDto }
  | { state: "list"; rows: RecallCheckedRowDto[] }
  | { state: "count"; count: string; sources: string[] }
  | { state: "absent" }
  | { state: "ambiguous" }
  | { state: "incomplete"; reason: RecallCheckedStopDto };

export interface RecallCheckedRowDto {
  value: RecallCheckedValueDto;
  sources: string[];
}

export type RecallCheckedStopDto =
  | "unbound"
  | "binding_budget"
  | "unavailable"
  | "deadline"
  | "row_budget"
  | "work_budget"
  | "frontier_budget"
  | "page_budget"
  | "source_unavailable"
  | "unsupported_projection"
  | "premise_unproven"
  | "execution";

export type RecallCheckedValueDto =
  | { type: "claim"; value: RecallClaimValueDto }
  | { type: "boolean"; value: boolean }
  | { type: "statement"; value: StatementObjectDto };

export type RecallClaimCurrencyDto = "current" | "ended" | "superseded" | "contested";

export interface RecallClaimDto {
  statement_id: string;
  object_label: string;
  object_entity_id?: string;
  object_value?: StatementValueDto;
  state: ClaimStateDto;
  polarity: Polarity;
  tier: TrustTierDto;
  confidence: number;
  valid_from_unix_nanos: number;
  valid_to_unix_nanos: number;
  evidence: string[];
}

export type RecallClaimKindDto = "event" | "state";

export type RecallClaimRelationDto =
  | { class: "holding"; label: string }
  | { class: "property"; label: string; cardinality: RecallPropertyCardinalityDto }
  | { class: "sense"; label: string }
  | { class: "declared"; label: string };

export interface RecallClaimSourceDto {
  memory_id: string;
  session_ordinal: number | null;
}

export interface RecallClaimSourcesDto {
  count: number;
  first: RecallClaimSourceDto[];
}

export type RecallClaimValueDto =
  | { type: "entity"; entity: RecallEntityRefDto; classes: string[] }
  | { type: "literal"; text: string }
  | { type: "quantity"; value: string; high: string | null; unit: string | null }
  | { type: "time"; stated: string };

export type RecallDegradedDto =
  | "semantic_unavailable"
  | "graph_walk"
  | "semantic_partial"
  | "semantic_approximate"
  | "slots_partial";

export interface RecallEdgeDto {
  target: string;
  kind: string;
  weight: number;
}

export interface RecallEntityDto {
  id: string;
  name: string | null;
  type_qname: string;
}

export interface RecallEntityRefDto {
  id: string;
  name: string | null;
  kind: string | null;
}

export interface RecallGraphDto {
  entities: RecallEntityDto[];
  statements: RecallStatementDto[];
  relations: RecallRelationDto[];
}

export interface RecallHitClaimDto {
  holder: RecallEntityRefDto | null;
  subject_text: string;
  relation: RecallClaimRelationDto;
  value: RecallClaimValueDto;
  polarity: Polarity;
  modality: Modality;
  kind: RecallClaimKindDto;
  event_at_unix_nanos: number | null;
  assertion_times: CitedAssertionTimeDto[];
  currency: RecallClaimCurrencyDto;
  sources: RecallClaimSourcesDto;
}

export type RecallMemberEvidenceDto =
  | { type: "hit"; rank: number }
  | { type: "quote"; memory_id: string; text: string | null };

export type RecallMemberRoleDto = "object" | "subject";

export interface RecallPathAnchorDto {
  entity: RecallEntityRefDto;
  operand: number;
  ambiguous: boolean;
}

export type RecallPathCompletionDto =
  | { state: "complete" }
  | { state: "partial"; reached: number; of: number; stop: RecallPathStopDto };

export type RecallPathDirectionDto = "forward" | "backward";

export interface RecallPathDto {
  anchor: RecallPathAnchorDto;
  edges: RecallPathEdgeDto[];
  answer: RecallClaimValueDto | null;
  completion: RecallPathCompletionDto;
  score: number;
  truncated_steps: number;
}

export interface RecallPathEdgeDto {
  evidence: RecallPathEdgeEvidenceDto;
  relation: RecallClaimRelationDto;
  direction: RecallPathDirectionDto;
  from: RecallEntityRefDto;
  to: RecallClaimValueDto;
  memories: RecallPathMemoryDto[];
}

export type RecallPathEdgeEvidenceDto =
  | { type: "claim"; statement_id: string }
  | ({ type: "assertion_relation" } & RecallAssertionPathEdgeDto);

export interface RecallPathMemoryDto {
  memory_id: string;
  quote: string | null;
}

export type RecallPathStopDto = "deadline" | "rows" | "no_edge" | "kind_mismatch";

export interface RecallPremiseClaimDto {
  statement: string;
  memory: string;
  subject: string;
  basis: PremiseBasisWire;
}

export interface RecallPremiseDto {
  state: PremiseStateDto;
  asked: string[];
  found: string[];
  contradiction?: PremiseContradictionDto;
  unknown?: PremiseUnknownDto;
  claims: RecallPremiseClaimDto[];
  memories: RecallPremiseMemoryDto[];
}

export interface RecallPremiseMemoryDto {
  memory: string;
  extraction: PremiseExtractionDto;
  unresolved: number;
}

export type RecallPropertyCardinalityDto = "one" | "many";

export interface RecallRelationDto {
  from_name: string | null;
  predicate: string;
  to_name: string | null;
  polarity: Polarity;
  modality: Modality;
  recurrence: Recurrence;
}

export type RecallRelevanceDto = "unjudged" | "matched" | "no_match";

/** Answers POST /v1/recall. */
export interface RecallResponseDto {
  shape: string;
  evidence_complete: boolean;
  relevance: RecallRelevanceDto;
  premise?: RecallPremiseDto;
  memories: MemoryHit[];
  shape_disposition: ShapeDispositionDto;
  empty_reason?: EmptyReasonDto;
  emptied_by_state?: ClaimStateDto;
  cell?: RecallCellDto;
  claims: RecallClaimDto[];
  sets: RecallSetDto[];
  paths: RecallPathDto[];
  checked_answer: RecallCheckedAnswerDto | null;
  claims_next_cursor?: string;
  is_final: boolean;
  cumulative_count: number;
  estimated_remaining?: number;
  trace?: RecallTraceDto;
  settled_through_lsn: string;
  accepted_write_lsn: string;
  degraded?: RecallDegradedDto;
}

export interface RecallSetDto {
  holder: RecallEntityRefDto;
  spans: RecallSetSpanDto[];
  members: RecallSetMemberDto[];
  total: number;
  truncation: RecallSetTruncationDto | null;
}

export interface RecallSetMemberDto {
  claim: RecallHitClaimDto;
  role: RecallMemberRoleDto;
  occurrences: RecallSetOccurrenceDto[];
  occurrence_total: number;
  evidence: RecallMemberEvidenceDto;
}

export interface RecallSetOccurrenceDto {
  memory_id: string;
  session_ordinal: number | null;
  at_unix_nanos: number | null;
}

export interface RecallSetOccurrencesDto {
  occurrences: number;
  open_ended: number;
  possibly_restated: number;
}

export interface RecallSetReadingDto {
  label: string;
  kind: RecallSetReadingKindDto;
}

export type RecallSetReadingKindDto = "relation" | "relation_of" | "class" | "holds";

export interface RecallSetSpanDto {
  readings: RecallSetReadingDto[];
  relaxed: boolean;
  occurrences?: RecallSetOccurrencesDto;
}

export type RecallSetTruncationDto = "budget" | "deadline";

export interface RecallStatementDto {
  id: string;
  subject_name: string | null;
  predicate: string;
  object_label: string | null;
  object_entity_id?: string;
  confidence: number;
  polarity: Polarity;
  event_at_unix_nanos?: number;
}

export type RecallTraceAdmission =
  | { status: "admitted" }
  | { status: "refused"; reason: RecallTraceRefusal };

export interface RecallTraceAssemblyDto {
  graph_only: string[];
  statement_sourced: RecallTraceStatementSourceDto[];
  projector_dropped: RecallTraceProjectorDropDto[];
  order_into_resolution: string[];
}

export interface RecallTraceCandidateDto {
  kind: TraceItemKindDto;
  id: string;
  text: string;
  score: number;
}

export interface RecallTraceClause {
  lane: RecallTraceLane;
  field: TracePostingField;
  occurrence: RecallTraceClauseOccurrence;
  kind: RecallTraceClauseKind;
  label?: string;
}

export type RecallTraceClauseKind =
  | { kind: "term" }
  | { kind: "phrase"; slop: number }
  | { kind: "filter" };

export type RecallTraceClauseOccurrence = "required" | "optional" | "excluded";

export interface RecallTraceCosineScaleDto {
  answering: number;
  other: number;
  floor: number | null;
}

export type RecallTraceCoverageDecision =
  | "adds_evidence"
  | "fills_remaining_slot"
  | "repeated_window"
  | "no_new_evidence"
  | "outside_limit"
  | "unrenderable";

export interface RecallTraceCoverageRowDto {
  memory_id: string;
  window_anchor_id: string;
  decision: RecallTraceCoverageDecision;
  new_evidence?: RecallTraceSectionDtoOfTraceEvidenceIdDto;
}

export interface RecallTraceDiagnosticsDto {
  lexical_terms: string[];
  scorer_promotions: RecallTraceScorerPromotionDto[];
  scores: RecallTraceScoreDto[];
  graph_seed_ids: string[];
  graph_peer_ids: string[];
  graph_truncations: number;
  multihop?: MultihopRecallTraceDto;
  relevance?: RecallTraceRelevanceDto;
  omitted_evidence: RecallTraceEvidencePartDto[];
}

export interface RecallTraceDiskIvfDto {
  planned_lists: number;
  lists_read: number;
  chunks_opened: number;
  chunks_erased: number;
  codes_scored: number;
  rows_opened: number;
  rows_reranked: number;
  bytes_read: number;
  cache_hits: number;
  cache_temperature: IvfCacheTemperatureDto;
  io_wait_us: number;
  hop_us: number;
  complete: boolean;
}

export interface RecallTraceDispositionDto {
  lane: RecallTraceLane;
  admission: RecallTraceAdmission;
  count: number;
  source_memory_id?: string;
  document_id?: string;
  document_kind?: TraceDocumentKind;
  evidence?: TraceEvidenceIdDto;
}

export interface RecallTraceDto {
  matched_questions: RecallTraceMatchedQuestionDto[];
  occurrence: RecallTraceOccurrenceDto;
  diagnostics: RecallTraceDiagnosticsDto;
  retrievers: RecallTraceRetrieverDto[];
  space_reads: RecallTraceSpaceReadDto[];
  filter_chain: RecallTraceFilterChainDto;
  rerank: RecallTraceRerankDto | null;
  total_latency_ms: number;
  fusion: RecallTraceFusionDto | null;
  assembly: RecallTraceAssemblyDto;
  resolution: RecallTraceResolutionDto;
  embed: RecallTraceEmbedDto;
  walk?: RecallTraceWalk;
}

export interface RecallTraceEmbedDto {
  cue_latency_ms: number;
  query_latency_ms: number;
  query_reused_cue: boolean;
  query_hedge_fired: boolean;
  query_hedge_won: boolean;
  semantic_unavailable: boolean;
}

export type RecallTraceEvidencePartDto = "claims" | "sets";

export interface RecallTraceFilterChainDto {
  before: number;
  after_salience: number;
  after_type: number;
  after_temporal: number;
  after_confidence: number;
  after_tombstone: number;
  after_supersession: number;
  after_as_of: number;
  after_summary: number;
  after_limit: number;
  dropped_by_salience: TraceItemDto[];
  dropped_by_type: string[];
  dropped_by_temporal: string[];
  dropped_by_confidence: string[];
  dropped_by_tombstone: string[];
  dropped_by_supersession: TraceItemDto[];
  dropped_by_as_of: TraceItemDto[];
  dropped_by_summary: TraceItemDto[];
  dropped_by_limit: TraceItemDto[];
}

export interface RecallTraceFusionDto {
  items: RecallTraceFusionItemDto[];
}

export interface RecallTraceFusionItemDto {
  memory_id: string;
  rrf_score: number;
  lane_scores: LaneScoreDto[];
}

export interface RecallTraceGapDto {
  item: TraceItemDto;
  reason: DropReasonDto | null;
}

export interface RecallTraceHitEvidenceDto {
  memory_id: string;
  cosine: number | null;
  memory: number | null;
  question_cosine: number | null;
  question: number | null;
  statement_cosine: number | null;
  statement: number | null;
  terms: number | null;
  structured: boolean;
  confidence: number;
}

export interface RecallTraceHopDto {
  reads: number;
  hubs_skipped: number;
  steps_rejected_by_witness: number;
  paths: RecallTraceHopPathDto[];
}

export interface RecallTraceHopPathDto {
  seed: string;
  r1: string | null;
  entity: string;
  r2: string | null;
  target: string;
  path_score: number;
  depth: number;
  admitted: boolean;
}

export interface RecallTraceHydrationDto {
  window_anchor_id: string;
  outcome: RecallTraceHydrationOutcome;
  tokens_used: number;
  witnesses?: RecallTraceSectionDtoOfTraceCitationDto;
}

export type RecallTraceHydrationOutcome =
  | "returned"
  | "trimmed_for_budget"
  | "duplicate"
  | "not_visible"
  | "not_live"
  | "missing"
  | "deadline";

export interface RecallTraceIdentityDto {
  build_id: string;
  query_id: string;
  namespace_id: string;
  space_id: string;
  generation_id: string;
  records_frontier: number;
  overlay?: RecallTraceOverlayDto;
}

export type RecallTraceLane =
  | "semantic"
  | "memory_lexical"
  | "statement_lexical"
  | "statement_vector"
  | "hype"
  | "statement_subject"
  | "reverse_index"
  | "typed_graph"
  | "occurrence_walk"
  | "coverage"
  | "hydration";

export interface RecallTraceLaneBudget {
  lane: RecallTraceLane;
  statement_bucket?: RecallTraceStatementBucket;
  backend?: TraceReadBackend;
  lexical_fallback?: RecallTraceLexicalFallback;
  work: RecallTraceWork;
  ceiling: number;
  consumed: number;
  first_stop?: RecallTraceStop;
}

export type RecallTraceLexicalFallback =
  | "no_reader"
  | "search_failed"
  | "query_rejected"
  | "search_timed_out"
  | "unproven_frontier"
  | "records_frontier_unavailable"
  | "wrong_generation"
  | "ahead_of_records"
  | "regressed"
  | "malformed_hits"
  | "inconsistent_covered_hit"
  | "shortlist_limit"
  | "missing_covered_match";

export interface RecallTraceMatchedQuestionDto {
  memory_id: string;
  question: MatchedQuestion;
}

export type RecallTraceOccurrenceCapDto =
  | "record_seeds"
  | "peers"
  | "visited"
  | "candidates"
  | "hydration"
  | "deadline";

export interface RecallTraceOccurrenceDto {
  seeds: number;
  admissions: number;
  reached: number;
  visited: number;
  cap: RecallTraceOccurrenceCapDto | null;
  hop: RecallTraceHopDto;
}

export interface RecallTraceOverlayDto {
  transaction_id: string;
  frontier: number;
}

export interface RecallTraceProjectorDropDto {
  item: TraceItemDto;
  cause: ProjectorDropCauseDto;
}

export interface RecallTraceRanksDto {
  memory_id: string;
  backend?: TraceReadBackend;
  lane?: RecallTraceLane;
  raw_rank?: number;
  fused_rank?: number;
  weighted_rank?: number;
}

export type RecallTraceRefusal =
  | "unresolved_slot"
  | "subject_mismatch"
  | "relation_mismatch"
  | "missing_evidence"
  | "not_visible"
  | "not_live"
  | "outside_time"
  | "duplicate"
  | "work_limit"
  | "deadline";

export interface RecallTraceRelevanceDto {
  verdict: RecallRelevanceDto;
  memory_scale: RecallTraceCosineScaleDto | null;
  question_scale: RecallTraceCosineScaleDto | null;
  statement_scale: RecallTraceCosineScaleDto | null;
  hits: RecallTraceHitEvidenceDto[];
}

export interface RecallTraceRerankDto {
  applied: boolean;
  candidates: number;
  latency_ms: number;
  before_order: string[];
  after_order: string[];
}

export interface RecallTraceResolutionDto {
  outcome: ResolutionOutcomeDto;
  gaps: RecallTraceGapDto[];
}

export interface RecallTraceRetrieverDto {
  name: RetrieverNameDto;
  lane: RecallTraceLane;
  status: RetrieverStatusDto;
  status_detail: string;
  latency_ms: number;
  candidate_count: number;
  candidates: RecallTraceCandidateDto[];
}

export interface RecallTraceScoreDto {
  memory_id: string;
  before_weight: number;
  after_weight: number | null;
  rank_before_diversity: number | null;
  rank_after_diversity: number | null;
}

export interface RecallTraceScorerPromotionDto {
  scorer: string;
  memory_ids: string[];
}

export interface RecallTraceSectionDtoOfRecallTraceClause {
  observed: number;
  rows: RecallTraceClause[];
  truncated: boolean;
}

export interface RecallTraceSectionDtoOfRecallTraceCoverageRowDto {
  observed: number;
  rows: RecallTraceCoverageRowDto[];
  truncated: boolean;
}

export interface RecallTraceSectionDtoOfRecallTraceDispositionDto {
  observed: number;
  rows: RecallTraceDispositionDto[];
  truncated: boolean;
}

export interface RecallTraceSectionDtoOfRecallTraceHydrationDto {
  observed: number;
  rows: RecallTraceHydrationDto[];
  truncated: boolean;
}

export interface RecallTraceSectionDtoOfRecallTraceLaneBudget {
  observed: number;
  rows: RecallTraceLaneBudget[];
  truncated: boolean;
}

export interface RecallTraceSectionDtoOfRecallTraceRanksDto {
  observed: number;
  rows: RecallTraceRanksDto[];
  truncated: boolean;
}

export interface RecallTraceSectionDtoOfRecallTraceSlotDto {
  observed: number;
  rows: RecallTraceSlotDto[];
  truncated: boolean;
}

export interface RecallTraceSectionDtoOfTraceCitationDto {
  observed: number;
  rows: TraceCitationDto[];
  truncated: boolean;
}

export interface RecallTraceSectionDtoOfTraceEvidenceIdDto {
  observed: number;
  rows: TraceEvidenceIdDto[];
  truncated: boolean;
}

export type RecallTraceSlotDto =
  | {
      kind: "subject";
      operand: number;
      direction?: EdgeDirectionWire;
      resolution: RecallTraceSlotResolutionDtoOfString;
    }
  | { kind: "relation"; resolution: RecallTraceSlotResolutionDtoOfInt }
  | { kind: "answer_type"; resolution: RecallTraceSlotResolutionDtoOfInt }
  | { kind: "time"; resolution: RecallTraceSlotResolutionDtoOfTraceTimeBounds }
  | { kind: "shape"; resolution: RecallTraceSlotResolutionDtoOfWantWire };

export type RecallTraceSlotResolutionDtoOfInt =
  | { status: "unknown" }
  | { status: "ambiguous"; matches: number }
  | { status: "resolved"; value: number };

export type RecallTraceSlotResolutionDtoOfString =
  | { status: "unknown" }
  | { status: "ambiguous"; matches: number }
  | { status: "resolved"; value: string };

export type RecallTraceSlotResolutionDtoOfTraceTimeBounds =
  | { status: "unknown" }
  | { status: "ambiguous"; matches: number }
  | { status: "resolved"; value: TraceTimeBounds };

export type RecallTraceSlotResolutionDtoOfWantWire =
  | { status: "unknown" }
  | { status: "ambiguous"; matches: number }
  | { status: "resolved"; value: WantWire };

export interface RecallTraceSpaceReadDto {
  space_id: string | null;
  tip: RecallTraceSpaceTipDto | null;
  coverage: CoverageDto;
  strategy: ReadStrategyDto;
  frames_opened: number | null;
  rows_visited: number | null;
  rows_scored: number | null;
  rows_dropped_dead: number | null;
  hits: number;
  latency_micros: number;
  planned: RecallTraceVectorPlanDto | null;
  disk_ivf?: RecallTraceDiskIvfDto;
}

export interface RecallTraceSpaceTipDto {
  frames: number;
  rows: number;
}

export type RecallTraceStatementBucket =
  | "facts"
  | "occurrence_and_relationship_documents"
  | "generated_questions";

export interface RecallTraceStatementSourceDto {
  memory_id: string;
  statement_id: string;
  fused_rank: number;
  fused_score: number;
}

export type RecallTraceStop =
  | "work_limit"
  | "candidate_limit"
  | "evidence_limit"
  | "window_limit"
  | "token_limit"
  | "deadline"
  | "cancelled";

export interface RecallTraceVectorPlanDto {
  path: VectorPathDto;
  regime: VectorRegimeDto;
  ef: number | null;
  rows: number | null;
  estimate_micros: number | null;
  share_micros: number | null;
  index_wanted: boolean;
}

export interface RecallTraceWalk {
  depths: RecallTraceWalkDepth[];
  refused: RecallTraceWalkRefusals;
  cycles_skipped: number;
  witness_rejects: number;
  stop: RecallTraceWalkStop | null;
  reads: number;
  elapsed_us: number;
  slowest_read_us: number;
  paths: RecallTraceWalkPath[];
}

export interface RecallTraceWalkDepth {
  rows_allowed: number;
  rows_read: number;
  states_expanded: number;
  pruned: number;
  truncated: number;
}

export interface RecallTraceWalkPath {
  complete: boolean;
  reserved: number;
}

export interface RecallTraceWalkRefusals {
  superseded: number;
  denied: number;
  modality: number;
  unbound: number;
  not_admitted: number;
  out_of_window: number;
}

export interface RecallTraceWalkStop {
  reason: PathStopWire;
  depth: number;
}

export type RecallTraceWork =
  | "candidates"
  | "posting_visits"
  | "evidence_lookups"
  | "decoded_citations"
  | "edge_visits"
  | "windows"
  | "tokens";

export interface ReceiptRowsOfAdmissionDiagnostic {
  rows: AdmissionDiagnostic[];
  total: number;
  returned: number;
}

export interface ReceiptRowsOfAdmitReceiptRowDto {
  rows: AdmitReceiptRowDto[];
  total: number;
  returned: number;
}

export interface ReceiptRowsOfComposeReceiptRowView {
  rows: ComposeReceiptRowView[];
  total: number;
  returned: number;
}

export interface ReceiptRowsOfDetectedSpanView {
  rows: DetectedSpanView[];
  total: number;
  returned: number;
}

export interface ReceiptRowsOfInt {
  rows: number[];
  total: number;
  returned: number;
}

export interface ReceiptRowsOfOpenedRoleView {
  rows: OpenedRoleView[];
  total: number;
  returned: number;
}

export interface ReceiptRowsOfSlotDowngradeView {
  rows: SlotDowngradeView[];
  total: number;
  returned: number;
}

export type Recurrence = "single" | "recurring";

export type ReferenceBasis = "said_at" | "ingested_at";

export type ReferenceLabelView =
  | "speaker"
  | "addressee"
  | "reader"
  | "speaker_group"
  | "narrator"
  | "named"
  | "pro_form"
  | "described";

export type ReferenceResolutionView =
  | { basis: "declared"; agent: DeclaredAgentView }
  | { basis: "composer" }
  | { basis: "identity"; rule: IdentityRuleView }
  | { basis: "generic" };

export type ReferentKey = "name" | "description";

export type RefusalDetail =
  | {
      kind: "role";
      relation: string | null;
      slot: StructuralSlot;
      label: ReferenceLabelView;
      words: string | null;
      cause: DesignationFailure;
    }
  | { kind: "link"; relation: string | null; cause: LinkFailure };

/** Answers GET /v1/relations/{id}. */
export interface RelationDetailDto extends RelationIdentityDto {
  polarity: Polarity;
  modality: Modality;
  recurrence: Recurrence;
  from_entity: string;
  from_name: string | null;
  from_kind: string | null;
  to_entity: string;
  to_name: string | null;
  to_kind: string | null;
  record: RelationRecordDto;
}

export interface RelationEvidenceDto {
  count: number;
  sources: RelationSourceDto[];
  assertion_times: CitedAssertionTimeDto[];
}

export interface RelationIdentityDto {
  relation_id: string;
  relation_type: string;
  open_label: OpenRelationLabelDto | null;
  symmetric: boolean;
  evidence: RelationEvidenceDto;
}

export interface RelationRecordDto {
  confidence: number;
  valid_from_unix_nanos: number;
  valid_to_unix_nanos: number;
  properties: string | null;
  version: number;
  superseded_by: string | null;
  supersedes: string | null;
  chain_root: string;
  extractor_id: number;
  extracted_at_unix_nanos: number;
  tombstoned_at_unix_nanos: number;
  tombstoned: boolean;
}

export interface RelationRole {
  slot: GenericRelationSlot;
  name?: string;
}

export interface RelationSourceDto {
  memory_id: string;
  assertion_id: AssertionIdDto | null;
}

export type ResolutionOutcomeDto =
  | "not_declared"
  | "honoured"
  | "displaced_contested"
  | "displaced_empty_no_cell"
  | "displaced_empty_no_current_claim"
  | "displaced_empty_not_in_force"
  | "displaced_one_current_claim"
  | "displaced_multi_valued";

export type ResolutionTierDto =
  | "none"
  | "exact"
  | "fuzzy"
  | "embedding"
  | "disambiguated"
  | "created"
  | "unknown";

/** Answers POST /v1/entities/resolve. */
export interface ResolveEntityResponseDto {
  outcome: string;
  tier: ResolutionTierDto;
  confidence: number;
  entity_id: string | null;
  candidate_ids: string[];
}

/** Answers POST /v1/statements/{id}/retract. */
export interface RetractStatementResponseDto {
  retracted_at_unix_nanos: number;
  will_zero_at_unix_nanos: number;
}

export type RetrieverNameDto = "semantic" | "lexical" | "graph" | "statement";

export type RetrieverStatusDto = "success" | "skipped" | "timeout" | "failure";

export interface RoleReferenceView {
  span: Span | null;
  label: ReferenceLabelView;
  resolution: ReferenceResolutionView;
}

/** Answers DELETE /v1/schema/{kind}/{name}. */
export interface SchemaDropResponseDto {
  namespace: string;
  schema_version: number;
  target_kind: SchemaDropTargetDto;
  target_name: string;
  dropped: boolean;
  live_rows: number;
  validation_errors: SchemaErrorDto[];
}

export type SchemaDropTargetDto = "predicate" | "relation_type";

/** Answers GET /v1/schema. */
export interface SchemaDto {
  namespace: string;
  schema_version: number;
  schema_document: string;
  uploaded_at_unix_nanos: number;
}

export interface SchemaErrorDto {
  code: string;
  message: string;
  line: number;
  column: number;
  length: number;
  severity: SchemaSeverityDto;
}

export type SchemaRederivationState = "idle" | "running" | "complete" | "failed";

export interface SchemaRederivationStatusDto {
  schema_generation_id: string;
  state: SchemaRederivationState;
  scan_complete: boolean;
  examined: string;
  replaced: string;
  skipped: string;
  pending: string;
  failed: string;
}

/** Answers PUT /v1/schema. */
export interface SchemaReplaceDto {
  namespace: string;
  schema_version: number;
  dropped_count: number;
  validation_errors: SchemaErrorDto[];
}

export type SchemaSeverityDto = "info" | "warning" | "error";

/** Answers POST /v1/schema. */
export interface SchemaUploadDto {
  namespace: string;
  schema_version: number;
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
  has_source_text: boolean;
}

export interface SegmentSourceDto {
  span: Span;
  created_at?: CreatedAtDto;
  creator?: string;
}

/** Answers GET /v1/sessions/{id}. */
export interface SessionDetailDto {
  session_id: string;
  title?: string;
  memory_count: number;
  created_at: number;
  last_active: number;
}

/** Answers DELETE /v1/sessions/{id}. */
export interface SessionErasedDto {
  space_id: string;
  session_id: string;
  existed: boolean;
  memories_forgotten: number;
}

/** Answers POST /v1/sessions. */
export interface SessionProvisionDto {
  space_id: string;
  session_id: string;
  created: boolean;
  created_at_unix_nanos: number;
  last_active_unix_nanos: number;
  memory_count: number;
}

export interface SessionSummaryDto {
  session_id: string;
  created_at_unix_nanos: number;
  last_active_unix_nanos: number;
  title: string | null;
  memory_count: number;
}

export type ShapeDispositionDto = "not_declared" | "honoured" | "displaced";

export interface SlotDowngradeView {
  ordinal: number;
  slot: StructuralSlot;
  filler: number;
  reason: DowngradeReason;
}

export interface Source {
  id: string | null;
  title: string | null;
  part_of: string | null;
}

export interface SourceContextDto {
  created_at?: CreatedAtDto;
  creator?: string;
  submitter?: string;
  audience?: Audience[];
  source?: Source;
  attachments?: Attachment[];
  lang?: string;
  region?: string;
  segments: SegmentSourceDto[];
  source_kind?: SourceKindDto;
  creator_kind?: AgentKindDto;
  participants?: string[];
  audience_group?: string;
  on_behalf_of?: string;
  organization?: string;
}

export type SourceKindDto =
  | "conversation_turn"
  | "document"
  | "email"
  | "note"
  | "log"
  | "tool_output"
  | "instructions"
  | "narrative"
  | "form";

export interface SpaceCountsDto {
  memories: CountDto;
  entities: CountDto;
  relations: CountDto;
  sessions: CountDto;
  statements: CountDto;
  forgotten: CountDto;
}

/** Answers DELETE /v1/spaces. */
export interface SpaceErasedDto {
  space_id: string;
  existed: boolean;
  memories_forgotten: number;
}

/** Answers POST /v1/spaces. */
export interface SpaceProvisionDto {
  space_id: string;
  created: boolean;
  created_at_unix_nanos: number;
  last_active_unix_nanos: number;
  memory_count: number;
  session_count: number;
}

/** Answers GET /v1/spaces/{space}/state. */
export interface SpaceStateDto {
  extraction: string;
  counts: KnownCountsDto;
  by_kind: KnownMemoryKindCountsDto;
  stored_bytes: KnownBytesDto;
  stats_epoch: number;
}

/** Answers GET /v1/spaces/{space}/status. */
export interface SpaceStatusDto {
  accepted_write_lsn: string;
  settled_through_lsn: string;
  settled: boolean;
  quiescent: boolean;
  embedding_pending: number;
  extraction_pending: number;
  entity_resolution_pending: number;
  statement_indexing_pending: number;
  lexical_publication_pending: number;
  statement_vectors_queued: number;
  statement_vectors_in_flight: number;
  links_pending: number;
  auto_edges_pending: number;
  temporal_edges_pending: number;
  consolidation_pending: number;
  failed_writes: number;
  open_references: number;
  ambiguous_references: number;
  unkeyed_references: number;
  refused_facts: number;
  first_failure: SpaceStatusFailureDto | null;
  latest_failure: SpaceStatusFailureDto | null;
  schema_rederivation: SchemaRederivationStatusDto;
  processing_lag: number;
  processing_lag_budget: number;
}

export interface SpaceStatusFailureDto {
  write_lsn: string;
  member: number;
  stage: string;
  cause: string;
  at_unix_nanos: number | null;
  memory_id: string | null;
}

export interface SpaceSummaryDto {
  space_id: string;
  created_at_unix_nanos: number;
  last_active_unix_nanos: number;
  memory_count: number;
  session_count: number;
}

export interface Span {
  start: number;
  end: number;
}

export interface StageArtifactDto {
  vector: number[];
  record: StageRecordDto | null;
  keyword_fields: StageKeywordFieldDto[];
  graph: StageGraphDto | null;
  receipt?: DerivationReceiptDto;
}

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
  polarity?: Polarity;
  modality?: Modality;
  recurrence?: Recurrence;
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

export type StageKindDto = "auto_edge" | "temporal_edge" | "extractor" | "embedding";

export interface StageRecordDto {
  memory_id: string;
  kind: MemoryKindDto;
  salience: number;
  ingested_at: string;
  created_at?: CreatedAtDto;
  vector_dim: number;
  text_len: number;
  lsn: string;
}

/** Answers GET /v1/statements/{id}. */
export interface StatementDetailDto {
  statement_id: string;
  kind: string;
  subject: string;
  subject_name: string | null;
  subject_kind: string | null;
  predicate: string;
  object: StatementObjectDto;
  object_name: string | null;
  object_kind: string | null;
  polarity: Polarity;
  evidence: string[];
  confidence: number;
  state: string;
  event_at_unix_nanos: number | null;
  event_time: string | null;
  valid_from_unix_nanos: number | null;
  valid_to_unix_nanos: number | null;
  assertion_times: CitedAssertionTimeDto[];
  tombstoned: boolean;
  version: number;
  superseded_by?: string;
  supersedes?: string;
  chain_root: string;
  extractor_id: number;
  extracted_at_unix_nanos: number;
  schema_version: number;
  tombstoned_at_unix_nanos: number;
  tombstone_reason: TombstoneReasonDto;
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
  | { type: "blob"; value: string }
  | { type: "time"; value: string };

export type StepDirectionDto = "forward" | "reverse";

export interface StoreClassBytesDto {
  records: number;
  vectors: number;
  lexical: number;
  graph: number;
}

export type StructuralSlot =
  | "subject"
  | "object"
  | "recipient"
  | "participant"
  | "content"
  | "origin"
  | "destination"
  | "qualifiers"
  | "about"
  | "location"
  | "time"
  | "reason"
  | "manner"
  | "condition"
  | "quantity";

/** Answers GET /v1/subscribe (one event of the stream, not a body). */
export interface SubscriptionEventDto {
  event_type: string;
  memory_id?: string;
  session_id: string | null;
  text: string;
  kind: MemoryKindDto;
  salience: number;
  timestamp_unix_nanos: number;
  lsn: string;
  graph?: GraphEventDto;
  edge?: EdgeEventDto;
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

export type TimePointDto = { instant: string } | { civil: CivilDateTimeDto };

export type TimePrecisionDto =
  | "year"
  | "season"
  | "month"
  | "week"
  | "day"
  | "part_of_day"
  | "hour"
  | "minute"
  | "second"
  | "nanos"
  | "unknown"
  | "unknown_within_range";

/** Answers DELETE /v1/entities/{id}. */
export interface TombstoneEntityResponseDto {
  tombstoned_at_unix_nanos: number;
}

export type TombstoneReasonDto =
  | "none"
  | "source_memory_forgotten"
  | "user_request"
  | "schema_invalidation"
  | "extractor_retraction"
  | "retract"
  | "retention_expired"
  | "unknown";

/** Answers DELETE /v1/relations/{id}. */
export interface TombstoneRelationResponseDto {
  tombstoned_at_unix_nanos: number;
}

/** Answers DELETE /v1/statements/{id}. */
export interface TombstoneStatementResponseDto {
  tombstoned_at_unix_nanos: number;
}

export interface TraceCitationDto {
  memory_id: string;
  span: TraceSpanDto;
}

export type TraceDocumentKind = "occurrence" | "relationship" | "generated_question";

export type TraceEvidenceIdDto =
  | { memory: string }
  | { fact: string }
  | { event: string }
  | { episode: string };

export interface TraceItemDto {
  kind: TraceItemKindDto;
  id: string;
}

export type TraceItemKindDto = "memory" | "statement" | "entity" | "relation";

export type TracePostingField =
  | "body"
  | "keyword"
  | "memory_kind"
  | "speaker"
  | "session"
  | "record_time"
  | "event_time"
  | "entity"
  | "subject"
  | "predicate"
  | "object"
  | "role"
  | "question";

export type TraceReadBackend = "records" | "native_postings" | "tantivy";

export interface TraceSpanDto {
  start: number;
  end: number;
}

export type TraceStatusDto = "ok" | "skipped" | "failed" | "timeout";

export interface TraceTimeBounds {
  from_unix_nanos?: number;
  until_unix_nanos?: number;
}

export interface TraversalNodeDto {
  entity_id: string;
  name: string | null;
  kind: string | null;
}

export interface TraversalPathDto {
  steps: TraversalStepDto[];
}

export interface TraversalStepDto extends RelationIdentityDto {
  from: string;
  to: string;
  direction: StepDirectionDto;
  depth: number;
  polarity: Polarity;
  modality: Modality;
  recurrence: Recurrence;
}

/** Answers POST /v1/entities/{id}/traverse. */
export interface TraverseResponseDto {
  paths: TraversalPathDto[];
  nodes: TraversalNodeDto[];
  total_paths: number;
  truncated: boolean;
}

export type TrustTierDto = "reported" | "observed" | "asserted" | "curated" | "unknown";

export type UnknownReason = "rebuilding" | "unavailable";

export type UnknownReasonDto = "rebuilding" | "unavailable";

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

export type VectorPathDto = "exact" | "ann" | "exact_bounded" | "ivf";

export type VectorRegimeDto =
  | "unfiltered"
  | "scan_filtered"
  | "over_matches"
  | "match_aware"
  | "deepened";

export type WantWire =
  | "Singular"
  | "Set"
  | "Scalar"
  | "Passages"
  | "Checked"
  | "CheckedList"
  | "CheckedCount";

/** Answers GET /v1/whoami. */
export interface WhoamiDto {
  namespace: string;
  space_id: string;
  space: string;
  permissions: PermissionsDto;
}

export type Zone = { iana: string } | { offset: number } | "floating";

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
  "GET /v1/llm-credential/defaults": LlmProviderDefaultsDto;
  "GET /v1/memories": MemoryListPageDto;
  "GET /v1/memories/{id}": MemoryDetailDto;
  "GET /v1/memories/{id}/history": MemoryHistoryPageDto;
  "GET /v1/memories/{id}/inspect": MemoryInspectDto;
  "GET /v1/memories/{id}/related": MemoryRelatedPageDto;
  "GET /v1/memories/{id}/similar": MemorySimilarPageDto;
  "GET /v1/memories/speakers": MemorySpeakersPageDto;
  "GET /v1/relations/{id}": RelationDetailDto;
  "GET /v1/schema": SchemaDto;
  "GET /v1/schemas": ListSchemasResponseDto;
  "GET /v1/sessions": ListSessionsResponseDto;
  "GET /v1/sessions/{id}": SessionDetailDto;
  "GET /v1/spaces": ListSpacesResponseDto;
  "GET /v1/spaces/{space}/state": SpaceStateDto;
  "GET /v1/spaces/{space}/status": SpaceStatusDto;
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
  "POST /v1/memories/{id}/reextract": MemoryReextractResponseDto;
  "POST /v1/memories/{id}/restore": MemoryRestoreResponseDto;
  "POST /v1/memories/{id}/supersede": MemorySupersedeResponseDto;
  "POST /v1/memories/feedback": MemoryFeedbackResponseDto;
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
