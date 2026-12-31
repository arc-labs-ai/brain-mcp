# brain-mcp

A **managed MCP server** for the [Brain](https://github.com/arc-labs-ai) memory
database. It exposes Brain's tenant surface as MCP tools over **remote
Streamable HTTP**, so any MCP client (Claude, ChatGPT, Cursor, Copilot, …) can
give its agent durable, current-truth memory in one connection.

It is a thin, stateless front for Brain's REST surface (`/v1/*`): point
`BRAIN_MCP_BACKEND_URL` at the hosted **gateway** or a self-hosted
**brain-edge** — the JSON contract is the same. It defaults to
`https://api.stg.arc-labs.ai`, the Brain that is publicly reachable today, so
a first run needs a key and nothing else.

**It holds no credential of its own.** Each request carries the caller's own
Brain API key, which the backend resolves to that caller's namespace and space.
So one hosted deployment serves every user at their own identity, and the
isolation between them is the backend's existing per-key scoping rather than
anything this server decides. See [Identity](#identity).

## Quick start

**Do not install this package directly.** It is the server; the thing that sets
a machine up is `@brain-db/cli`:

```bash
npx @brain-db/cli
```

That opens your browser, asks you to confirm a code shown in your terminal, and
configures every MCP client it finds — including this server, the Claude Code
plugin, and the skills that tell an agent when memory is worth writing. No key
is copied by hand.

```
  brain connect
  Give the agents on this machine a memory they keep between sessions.

  backend    https://api.stg.arc-labs.ai
  machine    your-laptop
  clients    Claude Code, Codex CLI, Claude Desktop

  ┌──────────────────────────────────────────┐
  │   Confirm this code in your browser      │
  │                                          │
  │                WXYZ-2345                 │
  │                                          │
  └──────────────────────────────────────────┘

  configured
    ✓ Claude Code       plugin brain installed, key in your keychain
    ✓ Codex CLI         via `codex mcp add`
    ✓ Claude Desktop    …/claude_desktop_config.json
    ✓ skill: brain-memory  ~/.agents/skills/brain-memory
```

### Why this package has no installer any more

It had one — `brain-mcp init` — and it is gone rather than deprecated, because
setting a machine up and serving an agent are different jobs:

- the installer is **one-shot and interactive**: it opens a browser, waits on a
  human, shells out to other CLIs, and can change freely because every run is
  somebody's first;
- this is **long-lived and on the hot path**: an agent starts it on every cold
  start, and it should do nothing but speak the protocol.

Fusing them also made this package the wrong thing to recommend. Nobody wants
an MCP server — they want their agent to remember things — and a tool surface
with no skill beside it is a tool surface an agent picks wrongly from. The CLI
ships both. This ships the server.

## Configuring it by hand

If you would rather not run an installer, this is what it writes:

```json
{
  "mcpServers": {
    "brain": {
      "command": "npx",
      "args": ["-y", "@brain-db/mcp", "--stdio"],
      "env": {
        "BRAIN_MCP_BACKEND_URL": "https://api.stg.arc-labs.ai",
        "BRAIN_MCP_API_KEY": "brain_…"
      }
    }
  }
}
```

Get the key from the dashboard under **API Keys**.

## Run from source

```bash
npm install
cp .env.example .env      # set BRAIN_MCP_BACKEND_URL (and _API_KEY for stdio)
npm run build
npm start                 # HTTP on :3333, MCP endpoint at POST /mcp
npm start -- --stdio      # or stdio, for a client that owns the process
```

Liveness: `curl -fsS localhost:3333/healthz`.

### Configuration

| Env var | Required | Default | Meaning |
|---|---|---|---|
| `BRAIN_MCP_BACKEND_URL` | no | `https://api.stg.arc-labs.ai` | Brain REST base URL (gateway or brain-edge). |
| `BRAIN_MCP_API_KEY` | stdio only | — | The caller's Brain key. Required with `--stdio`; **ignored** over HTTP, where each request carries its own. |
| `BRAIN_SPACE` | stdio, namespace keys | — | The space every call addresses (slug or UUID), sent as `X-Brain-Space`. A namespace-scoped key must set it; a space-scoped key may leave it unset. **Ignored** over HTTP. |
| `BRAIN_SUBJECT` | no | — | The end user writes are filed under (≤256 bytes), sent as `X-Brain-Subject`. Without one Brain keeps the text and discards the extracted graph. **Ignored** over HTTP. |
| `BRAIN_MCP_STDIO` | no | `false` | Serve MCP over stdin/stdout instead of HTTP (same as `--stdio`). The port/host settings are unused in that mode. |
| `BRAIN_MCP_PORT` | no | `3333` | Listen port (HTTP only). |
| `BRAIN_MCP_HOST` | no | `0.0.0.0` | Bind interface. |
| `BRAIN_MCP_REQUEST_TIMEOUT_MS` | no | `30000` | Per-request backend timeout. |
| `BRAIN_MCP_LOG_LEVEL` | no | `info` | Lowest level of the per-call log: one JSON line on stderr per tool call with `tool`, `status` (`ok` or the problem code, plus `http`), `ms` and `result_bytes`; never arguments or the key. Success logs at `debug`; a 429 or 5xx at `warn`; any other failure at `info`. |

## Container

Published to GHCR on every version tag, multi-arch (`linux/amd64`,
`linux/arm64`):

```bash
docker run -p 3333:3333 \
  -e BRAIN_MCP_BACKEND_URL=https://brain-edge.internal \
  ghcr.io/arc-labs-ai/brain-mcp:latest
```

That is the whole configuration. The image holds no credential and has no
default for one — each caller's `Authorization: Bearer brain_…` is what the
request runs as, so the same container serves every user at their own
identity. Pin a digest rather than a tag in a deploy manifest; each release
prints one.

Two things the image commits to, because a deploy depends on them:

- **`curl` is installed.** Our ECS task definition hardcodes its container
  health check as `curl -f`, so an image without it fails every probe and is
  killed and replaced in a loop that reads as the app being broken. The
  image's own `HEALTHCHECK` uses curl for the same reason — if it went
  missing, the image would fail at build time rather than in a deploy.
- **The health path is `/healthz`**, and it is unauthenticated: a load
  balancer has no bearer to send. A target group pointed at anything else
  will never see a healthy target.

The published image is smoke-tested before its manifest is tagged — it must
come up healthy, refuse an unauthenticated `POST /mcp` with a `401` and a
`WWW-Authenticate` challenge, accept a credentialed one, carry no baked-in
key, and run as a non-root user.

## Tools

61 tools over the tenant surface. `?` marks an optional argument. No tool takes
a customer or tenant id: the identity is the caller's credential, resolved
server-side, so there is nothing for an agent to set — or to get wrong.

Use `namespace:name` for predicates and relation types — `acme:prefers`.
`whoami` gives you the namespace. `drop_schema_type` also accepts the bare
local name, such as `prefers`; its qualified form must name your own
namespace. A foreign prefix or more than one `:` is refused with an
invalid-request error.

On a created space the graph is written only by extraction, `create_entity`
and `create_relation`: entity updates, renames, merges, unmerges and deletes,
relation supersedes and deletes, statement supersedes, deletes and retracts,
`delete_space`, `delete_session` and `encode_vector` are refused with
`is not supported on an exact space`. To correct a fact, `forget` the wrong
memory when another stored memory already states the right fact. Otherwise,
`remember` the correction with the wrong memory's id first in `replaces` and
its duplicate ids after it. Brain stores the correction and supersedes the first
memory atomically. The superseded memory stays in history and can be listed
with `list_memories` and `state: "superseded"`. The remaining ids are forgotten
after the write. You can cite the new memory as `evidence` in `create_statement`.
A space that does not exist is created on first use when the key allows it.

**Memory** — The core loop. Most agents only ever call the first three.

Read tools that return memories, statements, entities or relations answer in a
brief form: the content, the ids other tools take, when it happened or holds,
and, for a recall hit, its `similarity`. Pass `detail: "full"` for every stored field and the
timing receipt. Those tools are `recall`, `list_memories`, `list_statements`,
`get_statement`, `statement_history`, `get_relation`, `list_entities`,
`get_entity` and `entity_relations`. No tool result carries the receipt by
default.

| Tool | Args | What it does |
|---|---|---|
| `remember` | `content`, `creator?`, `created_at?`, `session?`, `subject?`, `client_request_id?`, `replaces?`, `force?` | Store a fact, event, or conversation turn. `creator` and `created_at` (ISO-8601 or Unix nanoseconds) describe the source. Supply `subject` or configure a caller subject. `client_request_id` records your correlation id in provenance (1–128 UTF-8 bytes). When a near duplicate is found, returns it as `existing`. With `replaces` (up to 20 ids), the check skips those ids. If another memory already says the correction, the listed memories are forgotten. Otherwise the first id is superseded and the rest are forgotten. A successful write returns the new `memory_id`. `replaced` lists the superseded and forgotten ids, and `replace_failed` lists failed forgets. `force` skips the duplicate check. |
| `recall` | `query`, `max_results?`, `subject?`, `include_graph?`, `include_trace?`, `speaker?`, `time_window?`, `detail?` | Retrieve the memories that answer a query, as `{memory_id, text, creator?, at, similarity}`, best first by Brain's ranking. That ranking fuses several retrievers and adjusts for recency and diversity, so `similarity` (the vector similarity alone) need not decrease down the list. An old fact and its correction can both appear. Hits stating the same claim are folded into one entry: two hits fold when their stored embeddings have a cosine of 0.70 or more and neither carries a number the other lacks (so "moved to 10:00" and "moved to 9:30" stay apart). The entry takes the rank of the group's best hit and shows its most recently stored member; `collapsed` lists the other ids. `claims` lists up to 4 distinct claim lines the hits evidence, merged across the folded group with the shown hit's first, and is omitted when they evidence none. Up to 20 results, recall fetches twice `max_results` from Brain so folding still fills the answer, and reads each shown hit's embedding (`GET /v1/memories/{id}/inspect?include=vector`, cached per caller for the process's life); a refused read leaves the rest unfolded. Above 20 results and with `detail: "full"` nothing is folded. |
| `forget` | `memory_id`, `hard?` | Delete a specific memory. Soft by default (tombstone with a grace window); set hard=true to zero it immediately. Cascades to dependent facts. Use `memory_lifecycle` to restore a soft forget within its restore window. |
| `list_memories` | `limit?`, `cursor?`, `dir?`, `state?`, `q?`, `speaker?`, `ingested_from?`, `ingested_to?`, `detail?` | Browse stored memories, newest first. Filter by text, speaker, lifecycle state or ingestion time. |
| `inspect_memory` | `memory_id`, `view?`, view-specific args | `anatomy` (default) shows extracted facts, provenance, scoring and edges. It accepts `section_limit`, `as_of` and `trace`. With `trace: true`, use `limit` and per-collection `cursors` to page assertions and stage receipts. `record` returns the canonical record and lifecycle. `history` accepts `limit` and `cursor`. `related` also accepts `group`, which is required with a cursor. `similar` accepts `limit`, `min_score` and `same_speaker`. |
| `memory_lifecycle` | `memory_id`, `action` | `restore` undoes soft `forget` within the restore window. `reextract` reruns extraction for one memory. |
| `list_speakers` | `limit?`, `cursor?` | One page of the speaker names this space's current memories carry, as `{data: [{name}], meta}` — who is mentioned or remembered here. `limit` is 1 to 100 (Brain's default is 50); pass the previous page's `meta.next_cursor` as `cursor` and read on until it is absent. Each name is one the memory list's `speaker` filter accepts. The order is stable and carries no meaning. |
| `memory_feedback` | `items` | After a recall, report what happened to each returned memory: 1 to 64 `{memory_id, verdict}` items, one per memory, with `verdict` `used`, `not_used`, or `wrong` for a memory whose content is false. A ranking signal for Brain, not a correction — a claim changes only by `remember` with `replaces`, a supersede or a retract. Returns `recorded`, the `unknown` ids the space does not hold (not recorded), and the `wrong_claims` statement ids the `wrong` memories evidence. |
| `materialize_directives` | `top_k?`, `min_confidence?`, `categories?` | Render this workspace's learned standing instructions into a system-prompt block, with the statement ids behind each line. Call it once at the start of a session rather than recalling directives one at a time. Reads namespace data, not space memories. |
| `encode_vector` | `text`, `vector`, `model_fingerprint`, `session?`, `kind?`, `salience_hint?`, `deduplicate?` | Store a memory whose embedding you already computed. **Almost certainly not what you want** — `remember` embeds with the model the workspace was indexed under. This is for a program driving the server: a bulk import. A vector from a different embedder is refused rather than stored as noise. Refused on a created space. |

Recall searches the caller's own space. Use `subject` for a name such as `"Priya Nair"` to help rank matches
without filtering them. Use `speaker` to filter by author and `time_window` to
rank by when memories were said. Supply a range (`from_unix_nanos` inclusive
and/or `until_unix_nanos` exclusive) or a `reference_unix_nanos` instant to
anchor dates in the query. Set `include_graph: true` to add each returned hit's
entities, statements and relations. Set `include_trace: true` to include the
retrieval trace for diagnosis. Both switches are optional and default to off.

A brief hit's `at` is its source's `created_at` cut to the precision the
source stated (a day-precision date reads `2026-12-21`), else when Brain
ingested it.

Brief `claims` on a hit lists at most four distinct claims as
`holder · relation · value [qualifiers]`: the relation is prefixed `not` when
the source denies it, and the brackets carry a modality other than `actual`, a
currency other than `current` (`ended`, `superseded`, `contested`) and the
event day. Brief `sets` lists what one holder has under the readings a cue
bound as `{holder, readings, members, truncation?, total?, total_at_least?}`: `readings` are the distinct
reading labels across the set's spans, and each member is
`{value, occurrences}`, its value (or the claim's holder when the set's holder
is the claim's object) and how many occurrences cite it. A set the server cut
carries `truncation`: `"budget"` with `total`, the exact member count, or
`"deadline"` with `total_at_least`, a lower bound on it. An uncut set has none
of the three. Use
`detail: "full"` for the HTTP shapes: each hit's `claims` (at most six, each
with `holder`, `subject_text`, `relation {class, label[, cardinality]}`,
`value {type: entity|literal|quantity|time}`, `polarity`, `modality`, `kind`,
`event_at_unix_nanos`, `currency` and `sources {count, first}`), the
response's `sets` (each with `holder`, `spans`, `members` carrying `role`,
`occurrences`, `occurrence_total` and `evidence` tagged by `type`, `total` and
`truncation`, bounded by the response's byte budget) and, with `include_trace`,
`trace.diagnostics.omitted_evidence`, naming `claims` or `sets` a read fault
left out.

**Reasoning** — Ask Brain to plan or answer over what it knows.

| Tool | Args | What it does |
|---|---|---|
| `plan` | `start`, `goal`, `max_steps?` | Find a route from a start state to a goal across what is known. Use for 'how do we get from here to there' questions; it reasons over stored facts rather than inventing steps. Reads namespace data, not space memories. |
| `reason` | `observation` | Infer what follows from an observation, given what is already known. Use to check an implication before acting on it. Reads namespace data, not space memories. |

**Entities** — The typed entity layer. `entity_type_id` comes from `get_schema`.

| Tool | Args | What it does |
|---|---|---|
| `create_entity` | `entity_type_id`, `canonical_name`, `aliases?`, `subject?` | Declare an entity of a known type. Creating one whose name already exists returns the existing entity's id — no conflict and no duplicate. |
| `list_entities` | `entity_type_id`, `limit?`, `cursor?` | Entities of one type. The type is required — listing across every type is refused rather than silently paged. |
| `resolve_entity` | `candidate_name` | Map a surface form ('the Acme account', 'Priya') to the entity it refers to, or report no match. Use before creating, and before assuming two mentions are the same thing. |
| `get_entity` | `entity_id` | One entity by id, with its canonical name, type and attributes. |
| `traverse_entity` | `entity_id`, `direction?`, `relation_types?`, `max_depth?`, `max_nodes?`, `include_superseded?`, `as_of_unix_nanos?`, `include_qualified?` | Walk from an entity along its relations. Filter by validity at an instant or include relations of any polarity or modality. |
| `entity_relations` | `entity_id`, `limit?`, `cursor?`, `direction?`, `relation_type?`, `include_superseded?`, `include_tombstoned?`, `as_of_unix_nanos?`, `detail?` | The relations attached to one entity. Filter by validity at an instant. |
| `update_entity` | `entity_id`, `canonical_name`, `aliases?`, `attributes?` | Refused on a created space. Elsewhere, replace an entity's fields **wholesale** — omitting `aliases` clears them. Read with `get_entity` first. For a name change prefer `rename_entity`. |
| `rename_entity` | `entity_id`, `new_canonical_name` | Refused on a created space. Elsewhere, changes the canonical name and retains the replaced spelling as an alias. |
| `merge_entities` | `survivor_entity_id`, `merged_entity_id`, `confidence?`, `reason?` | Refused on a created space. Elsewhere, fold a duplicate into the entity that remains. The direction is not symmetric; `unmerge_entity` is the way back. |
| `unmerge_entity` | `entity_id` | Refused on a created space. Elsewhere, pull an entity back out of the survivor it was merged into. Pass the absorbed id, not the survivor's. |
| `delete_entity` | `entity_id`, `reason?` | Refused on a created space. Elsewhere, tombstone an entity. If it is a duplicate rather than a mistake, `merge_entities` keeps its mentions instead of stranding them. |

**Graph** — Typed relations between entities.

| Tool | Args | What it does |
|---|---|---|
| `link` | `source`, `target`, `kind` | Connect two memories with a typed edge (caused, followed_by, derived_from, similar_to, contradicts, supports, references, part_of). Use when the relationship is real but neither memory states it. |
| `unlink` | `source`, `target`, `kind` | Remove a typed edge between two memories. Idempotent. |
| `graph` | `limit?`, `cursor?`, `include_statements?`, `include_memories?`, `include_memory_edges?`, `include_tombstoned?`, `as_of_unix_nanos?` | A page of the workspace's knowledge graph. Filter relations and statements by validity at an instant. |

**Knowledge** — Read the statements and relations Brain extracted.

| Tool | Args | What it does |
|---|---|---|
| `list_statements` | `limit?`, `cursor?` | Page through the subject–predicate–object facts extracted from this workspace's memories. Use to audit what Brain believes, not to answer a question. |
| `get_statement` | `statement_id` | One statement by id, with the memory it came from. |
| `get_relation` | `relation_id` | One relation by id, with its endpoints and type. |
| `statement_history` | `statement_id` | The full supersession chain, oldest to newest. Reach for it when a recall and a statement disagree: recall ranks by similarity, so a superseded claim can outrank the one that replaced it. |
| `create_statement` | `kind`, `subject`, `predicate`, `object`, `confidence?`, `event_at_unix_nanos?`, `valid_from_unix_nanos?`, `valid_to_unix_nanos?`, `session_id?`, `evidence`, `end_user_subject?` | Assert a claim directly instead of waiting for extraction. `evidence` is 1-8 distinct memory ids and required. `event_at` is when it HAPPENED; `valid_from`/`valid_to` are when the claim is held true. `end_user_subject` is sent as `X-Brain-Subject` (`subject` is the claim's entity). |
| `supersede_statement` | `statement_id` + every `create_statement` field | Refused on a created space, where a corrected fact is stored with `remember` or `create_statement`. Elsewhere, replace a claim with a corrected one, keeping both and the link between them. |
| `delete_statement` | `statement_id`, `reason?`, `message?` | Refused on a created space. Elsewhere, soft-tombstone a claim; the row survives for audit. |
| `retract_statement` | `statement_id`, `reason?`, `message?` | Marks the claim for a reclamation worker that is off by default, so it is not an erasure path. Refused on a created space; needs a key with the resolve permission elsewhere. |
| `create_relation` | `relation_type`, `from_entity`, `to_entity`, `confidence?`, `valid_from_unix_nanos?`, `valid_to_unix_nanos?`, `session_id?`, `evidence?`, `properties?`, `subject?` | Assert a typed edge between two entities. On a created space `evidence` must name 1-8 active memory ids and `properties` is refused. For an untyped edge between two **memories**, use `link`. |
| `supersede_relation` | `relation_id` + every `create_relation` field | Refused on a created space. Elsewhere, replace an edge with a corrected one, keeping the chain. `properties` is replaced, not merged. |
| `delete_relation` | `relation_id`, `reason?` | Refused on a created space. Elsewhere, tombstone a typed edge; traversals stop crossing it. |

**Schema** — Declare the entity and relation types this namespace uses.

| Tool | Args | What it does |
|---|---|---|
| `get_schema` | — | The entity and relation types declared for this workspace. Read this before creating entities — `entity_type_id` comes from here. |
| `validate_schema` | `schema_document` | Check a schema document without storing it. Use before upload_schema so a malformed document is caught before it changes anything. |
| `upload_schema` | `schema_document` | Add declarations to the workspace schema. Additive: it cannot drop a declaration, and changing an existing one is a conflict. Replacing a schema destructively is not available here. |
| `list_schema_versions` | `limit?`, `cursor?` | The schema's version history, as opposed to `get_schema`'s one current document. Use to see when a declaration appeared. |
| `list_entity_types` | `limit?`, `cursor?` | One page of the entity types this workspace can use, by name, each with the numeric `entity_type_id` that `create_entity` and `list_entities` require. Read it when you have a `namespace:Name` and need the id. |
| `list_extractors` | `limit?`, `cursor?` | One page of what will read a new memory and what it is allowed to produce, by qualified name. Read-only: extraction is always on. |
| `drop_schema_type` | `kind`, `name`, `force?`, `scope?` | Remove one declared `predicate` or `relation_type` — the only two droppable kinds. `force` is not a confirmation flag: it consents specifically to orphaning live rows. |
| `replace_schema` | `schema_document`, `force_drop_existing`, `scope?` | Replace the whole document instead of merging. Anything the new document omits is a removal, and the rows bound to a dropped declaration go with it. `force_drop_existing` is required with no default; run it `false` first to see what would go. |

**Query** — What Brain would do, and what it did.

| Tool | Args | What it does |
|---|---|---|
| `explain_query` | `text` | The plan for a query and its estimated cost, **without running it**. Use when a recall was slow or empty and you want to know why before retrying. |
| `trace_query` | `text` | Runs the query and reports what each stage actually cost. Note that it RUNS — it is not the free counterpart to `explain_query`. Reads namespace data, not space memories. |

**Workspace** — Sessions and spaces.

| Tool | Args | What it does |
|---|---|---|
| `create_session` | `session_id`, `title?` | Provision a session so one conversation's memories can be told from another's. The id is yours to choose and the call is idempotent on it. |
| `list_sessions` | `session_id?`, `limit?`, `cursor?` | With `session_id`, read one session and omit paging. Otherwise, page through the workspace's sessions, most recently active first. |
| `delete_session` | `session_id`, `hard?` | Retire a session. Soft by default, which leaves its memories in place. Refused on a created space. |
| `list_spaces` | `limit?`, `cursor?`, `ids?` | One page of the spaces this credential can see, by space id; `ids` (1-200 distinct `space_id`s) keeps only those, and one naming no space of the namespace is absent; `meta.cross_shard_complete: false` means the listing is partial. Reads namespace data, not space memories. It can be empty while your space exists; `whoami` says which one you write to. |
| `space_state` | `space` (`space_id` from `whoami`), `view?` | `state` (default) returns counts and stored bytes. A figure reads `unknown` while it rebuilds. `status` returns the settlement frontier and write failures. |
| `create_space` | `metadata?` | Provision the space this connection addresses — the key's own, or the one named by `X-Brain-Space` / `BRAIN_SPACE` — and report its stats. A key allowed to create spaces creates one on first use, so this is rarely needed. Idempotent: `created: false` means it already existed. A space is an isolation boundary, unlike a session. |
| `delete_space` | `confirm_space_id` | Erase the space this connection addresses — every memory, and the typed graph derived from it. Refused on a created space. No soft mode and nothing restores it. `confirm_space_id` is required and must equal the `space_id` `whoami` reports; a value that does not match is refused and deletes nothing. |
| `subscribe_events` | `from_cursor?`, `include_history?`, `max_events?`, `wait_ms?`, `sessions?`, `memories?` | Read what changed since a point in the feed. Returns a **bounded slice and closes** — it does not stream. Pass the returned `final_cursor` back unchanged as `from_cursor` to resume after that position. The feed reports missed ranges as lag events. |

**Identity** — What this request runs as, and what the deployment can do.

| Tool | Args | What it does |
|---|---|---|
| `whoami` | — | Report the identity this connection runs as — the namespace and space your API key resolves to on the server. Call it first when anything looks like it is reading the wrong workspace. |
| `capabilities` | — | What this deployment supports — limits and enabled extractor tiers. Use to check a limit before hitting it. |
| `llm_credential_status` | `defaults?` | Read the installed provider and model, with a display fingerprint. With `defaults: true`, read the deployment's default model per provider, available before a key is registered. |
| `verify_llm_credential` | — | Re-check the stored key by asking the provider. Takes nothing and sends no secret. A key that worked at registration can be revoked later, and without this the first sign is an opaque upstream failure on a write. |
| `put_llm_credential` | `provider`, `model`, `api_key_env` | Install this workspace's provider key, so writes can be extracted. Takes the **name of an environment variable**, never a key — the handler reads it, so the secret never enters a tool argument. Verified with the provider before it is stored. **stdio only.** |
| `delete_llm_credential` | — | Revoke the provider key. **Every subsequent write is refused** until one is registered again. Incident response, not cleanup. **stdio only.** |
### How the hazardous routes are shaped

The line is not "is it a write" — entity merges, statement supersessions and
schema drops are all writes and all tools, because each is recoverable, scoped
to one record, or both. What matters is whether a confused or steered agent
could leak a secret or lose something unrecoverably. Five routes that once had
no tool now have one, because each found a shape that keeps its hazard out of
reach:

- **`PUT` / `POST /v1/llm-credential[/test]`** take a raw provider key. The
  tools take the **name of an environment variable** instead and read it in the
  handler, so the key never occupies a tool argument — where it would be
  written into the model's context and into every transcript and log of the
  session, and stay valid there. They are registered **on stdio only**: over
  HTTP the process environment belongs to whoever runs the deployment, not to
  the caller, so the same argument would read someone else's secret.
  `DELETE` carries no secret and is a plain tool, marked destructive because
  revoking stops every write.
- **`PUT /v1/schema`** replaces rather than merges, and `force_drop_existing`
  takes the rows bound to a dropped declaration with it. The flag is
  **required with no default**, so the destructive choice cannot be made by
  omission, and running it `false` first reports what would go.
- **`POST /v1/memories/vector`** takes a caller-computed embedding, which an
  agent cannot produce. The tool exists for a program driving this server; its
  description sends an agent to `remember`.
- **`GET /v1/subscribe`** is Server-Sent Events, which request/response cannot
  represent. `subscribe_events` drains a **bounded** slice — to a deadline and
  an event count — and returns the resume LSN, so following the feed is a loop
  the caller drives rather than a tool that hangs.
- **`DELETE /v1/spaces`** takes no path parameter, because every space verb
  acts on the caller's *own* space — so it is "erase this workspace" from a
  single call, with no id in the request that could fail to match and nothing
  that undoes it. `delete_space` supplies the missing id: `confirm_space_id`
  is **required with no default** and is checked against the space the
  credential actually resolves to, so a caller that is in a different
  workspace than it believes gets a refusal and loses nothing. Read the id
  from `whoami` immediately before the call. It is the only tool that reads
  before it writes, and the extra `whoami` is the price of that check.

**Every route on the tenant surface now has a tool.**

## Identity

Every request runs as the caller, and nothing about that is this server's
decision.

The caller's `brain_…` API key goes to the backend verbatim as
`Authorization: Bearer`. The backend resolves it to the `(namespace, space)`
the key and the caller's `X-Brain-Space` select, and runs the operation as that tenant — the same path the
SDK and plain `curl` take. Rate limiting, metering and billing key off the same
resolved scope, so a hosted deployment accounts per user without being told who
anyone is.

### Space and subject

A key has one scope. A **space** key addresses its one bound space. A
**namespace** key addresses any space in its namespace and must name one on
every call with `X-Brain-Space: <slug or UUID>`; with `space:create` the gateway
creates an unknown slug on first use. `X-Brain-Subject` names the end user
writes are filed under, so extraction builds the typed graph under that user.

Over HTTP the MCP client sets both headers, and this server forwards them on
every backend call. On stdio they come from `BRAIN_SPACE` and `BRAIN_SUBJECT`.
`remember`, `create_entity` and `create_relation` take `subject` and
`create_statement` takes `end_user_subject` to file one write under a
different end user.

Every backend call also sends `X-Brain-Client: brain-mcp/<version>`, plus a host-app token (`claude-code`, `claude-desktop`, `cursor`, `codex`, `windsurf`, `vscode`, `zed`) when the MCP client that initialized the session is a known app; a stateless HTTP call never sees `initialize`, so it names no host app. The format is the one every Brain client sends: `<client>/<version>[ <host-app>]`, printable ASCII, at most 64 bytes.

```json
{
  "mcpServers": {
    "brain": {
      "type": "http",
      "url": "http://localhost:3333/mcp",
      "headers": {
        "Authorization": "Bearer brain_…",
        "X-Brain-Space": "my-project",
        "X-Brain-Subject": "my-user-id"
      }
    }
  }
}
```

To check which identity a connection has, call `whoami`. It reports what the
backend resolved, not what this server was configured with, so it cannot agree
with a mistake.

### Running one

Public, no shared secret, no network boundary required:

```bash
BRAIN_MCP_BACKEND_URL=https://brain-edge.internal brain-mcp
```

A request with no bearer gets a `401` and reaches the backend not at all. There
is deliberately no env-var fallback on the HTTP path: a server-held key would
make a client that forgot its header succeed as somebody — the one failure mode
that is invisible in production, because it looks exactly like working.

### No OAuth today

`BRAIN_MCP_OAUTH_ENABLED` is gone, and setting it is a startup failure rather
than a no-op.

OAuth and pass-through are not two settings; they are two answers to "what is
in the `Authorization` header", and there is one header. The OAuth mode put a
JWT there, called the backend with a server-held service key, and selected a
namespace from a token claim — a claim both backends ignore for key callers. It
authenticated the caller and then served them the service key's workspace. A
deployment that set the flag believed it was isolating tenants, so the flag
fails loudly instead of quietly.

Real OAuth needs an authorization server that signs asymmetrically and
publishes JWKS, and a way to map a verified token to a Brain identity. Neither
exists yet. When they do, this is where it goes.

## Errors

Every tool funnels failures through one renderer, so a condition reads the same
whichever tool hit it. A failed call comes back as an `isError` result (never a
thrown exception, which an MCP client reports as a transport fault) with four
labelled lines, plus a fifth when the backend supplied a trace id:

```
error: namespace acme has no LLM credential registered
code: llm_credential.missing http 409
retry: no — this call will fail identically until the cause below is fixed
fix: this workspace has no LLM provider key configured. Brain extracts typed
     facts … a workspace admin needs to add an OpenAI or Anthropic key in the
     Arc Labs dashboard under Settings → Providers.
trace_id: 01a1a1f6-0134-7ae1-8525-aaa6952f8d9d
```

The `trace_id` line appears only when the backend sent one — the gateway does
on every problem response, and it is the difference between "something broke"
and a line an operator can search, because the gateway withholds 5xx detail
from the response on purpose and logs it under that id.

The `retry:` line is the part that changes agent behaviour. Left to infer it, an
agent either retries a terminal failure until it gives up and tells the user
their data was lost, or abandons a transient one that would have succeeded a
second later. The two conditions that are easiest to confuse are kept
distinct on purpose: `llm_credential.missing` (409, terminal, needs an admin)
and `llm_credential.unavailable` (503, transient, needs nothing).

All thirty-one codes **either backend** can emit have their own guidance, and
that span matters: the gateway and brain-edge barely overlap — `unauthorized`
and `bad_request` against `auth.invalid_key` and `request.malformed` — so a
table built from one leaves the other almost entirely unrecognised. A code
either backend grows later renders as `(unrecognised)` with a status-derived
verdict rather than being passed through silently. The mapping and its drift
guard live in `src/server/result.ts` and `test/server/errors.test.ts`.

## License

Apache-2.0.
