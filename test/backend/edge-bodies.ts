/**
 * Bodies brain-edge answers with, per route, in the HTTP shape its DTOs
 * serialize: decimal-string ids and log positions, tagged lifecycle and total
 * objects. A fake gateway answers with these so the SDK's decoders accept the
 * response and a test can assert on the request that produced it.
 */

export const STATEMENT = {
  statement_id: "01a26944-af31-7891-b6f4-c7130ff406ca",
  kind: "fact",
  subject: "00000004-0000-0000-0c15-000000010000",
  subject_name: null,
  subject_kind: null,
  predicate: "acme:owns",
  object: { kind: "value", value: { type: "text", value: "billing" } },
  object_name: null,
  object_kind: null,
  polarity: "positive",
  evidence: [],
  confidence: 0.6,
  state: "current",
  event_at_unix_nanos: 0,
  event_time: null,
  valid_from_unix_nanos: 0,
  valid_to_unix_nanos: 0,
  tombstoned: false,
  version: 1,
  chain_root: "01a26944-af31-7891-b6f4-c7130ff406ca",
  extractor_id: 4,
  extracted_at_unix_nanos: 1,
  schema_version: 1,
  tombstoned_at_unix_nanos: 0,
  tombstone_reason: 0,
};

export const RELATION = {
  relation_id: "r-1",
  relation_type: "acme:owns",
  open_label: null,
  symmetric: false,
  evidence: { count: 0, sources: [] },
  polarity: "positive",
  modality: "actual",
  recurrence: "single",
  from_entity: "e-1",
  from_name: null,
  from_kind: null,
  to_entity: "e-2",
  to_name: null,
  to_kind: null,
  record: {
    confidence: 0.7,
    valid_from_unix_nanos: 0,
    valid_to_unix_nanos: 0,
    properties: null,
    version: 1,
    superseded_by: null,
    supersedes: null,
    chain_root: "r-1",
    extractor_id: 4,
    extracted_at_unix_nanos: 1,
    tombstoned_at_unix_nanos: 0,
    tombstoned: false,
  },
};

/** A body brain-edge answers the routes these tests read results from with. */
export function edgeResponse(method: string, path: string): unknown {
  if (path === "/v1/recall") {
    return {
      shape: "passages",
      evidence_complete: true,
      relevance: "matched",
      memories: [],
      sets: [],
      paths: [],
      shape_disposition: "not_declared",
      claims: [],
      is_final: true,
      cumulative_count: 0,
      estimated_remaining: 0,
      settled_through_lsn: "0",
      accepted_write_lsn: "0",
    };
  }
  if ((path === "/v1/memories" || path === "/v1/memories/vector") && method === "POST") {
    return {
      memory_id: "77",
      was_deduplicated: false,
      salience: 0.5,
      kind: "episodic",
      ingested_at: "1",
      auto_edges_added: 0,
      lsn: "1",
      space_id: "s",
      session_id: "4",
      edges_out_count: 0,
      embedding_model_fp: "fp",
      pending_stages: [],
      has_active_schema: false,
      processing_lag: 0,
    };
  }
  if (path === "/v1/memories/feedback" && method === "POST") return FEEDBACK;
  if (path === "/v1/memories" && method === "GET") {
    return { data: [], meta: { total: { exactness: "exact", value: 0 } } };
  }
  if (/^\/v1\/entities\/[^/]+\/traverse$/.test(path)) {
    return { paths: [], nodes: [], total_paths: 0, truncated: false };
  }
  if (/^\/v1\/entities\/[^/]+\/relations$/.test(path)) {
    return { relations: [], count: 0 };
  }
  if (/^\/v1\/memories\/[^/]+\/inspect$/.test(path)) {
    return {
      memory_id: path.split("/")[3],
      text: "t",
      sections: { links: { items: [], total: 0, truncated: false } },
      pending: [],
    };
  }
  if (/^\/v1\/statements\/[^/]+$/.test(path)) return STATEMENT;
  if (/^\/v1\/relations\/[^/]+$/.test(path)) return RELATION;
  if (path === "/v1/graph") return { nodes: [], edges: [] };
  if (/^\/v1\/spaces\/[^/]+\/state$/.test(path)) {
    const unknown = { state: "unknown", reason: "unavailable" };
    return {
      extraction: "enabled",
      counts: unknown,
      by_kind: unknown,
      stored_bytes: unknown,
      stats_epoch: 0,
    };
  }
  if (method === "GET" && path in LIST_PAGES) return LIST_PAGES[path];
  return undefined;
}

/** What brain-edge answers a feedback call with: two of three recorded. */
export const FEEDBACK = {
  recorded: 2,
  unknown: ["99"],
  wrong_claims: ["01a26944-af31-7891-b6f4-c7130ff406ca"],
  recorded_at_unix_nanos: 1_700,
};

/** The cursor every list page below continues with. */
export const NEXT_CURSOR = "00000000000000070000000000000003";

/**
 * One non-final cursor page of each unfiltered list route, as brain-edge
 * answers it: rows under `data`, the continuation under `meta.next_cursor`.
 */
export const LIST_PAGES: Record<string, unknown> = {
  "/v1/sessions": {
    data: [
      {
        session_id: "3",
        created_at_unix_nanos: 1,
        last_active_unix_nanos: 7,
        title: null,
        memory_count: 2,
      },
    ],
    meta: { space_id: "01a26943-6082-7f03-a038-8c6799bae39b", next_cursor: NEXT_CURSOR },
  },
  "/v1/spaces": {
    data: [
      {
        space_id: "01a26943-6082-7f03-a038-8c6799bae39b",
        created_at_unix_nanos: 1,
        last_active_unix_nanos: 7,
        memory_count: 2,
        session_count: 1,
      },
    ],
    meta: { next_cursor: NEXT_CURSOR, cross_shard_complete: true },
  },
  "/v1/entity-types": {
    data: [
      {
        entity_type_id: 4,
        type_qname: "acme:Person",
        declared: true,
        created_at_unix_nanos: 1,
      },
    ],
    meta: { next_cursor: NEXT_CURSOR },
  },
  "/v1/memories/speakers": {
    data: [{ name: "Priya Nair" }],
    meta: { next_cursor: NEXT_CURSOR },
  },
  "/v1/extractors": {
    data: [
      {
        extractor_id: 4,
        namespace: "acme",
        name: "people",
        kind: "llm",
        schema_version: 1,
        created_at_unix_nanos: 1,
      },
    ],
    meta: { next_cursor: NEXT_CURSOR },
  },
};
