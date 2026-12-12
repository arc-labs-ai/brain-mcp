/**
 * The error contract. `fail` is the single place a backend condition becomes
 * text an agent reads, so what it says decides whether the agent retries, asks
 * the user to change something, or tells the user their data was lost.
 *
 * These assert the parts that change behaviour: the code is identified from
 * the real wire shape, the retry verdict matches the condition, and the two
 * conditions that are easy to confuse — a missing provider key (terminal,
 * needs an admin) and a briefly unreachable one (transient, needs nothing) —
 * never render as each other.
 */

import { readFileSync } from "node:fs";
import { BrainHttpError } from "@brain-db/sdk/http";
import { describe, expect, it } from "vitest";
import { KNOWN_PROBLEM_CODES, fail } from "../../src/server/result.js";

/** A code in the minimal problem document: just `code` and `detail`. */
function wire(code: string, message = "detail from brain"): string {
  return JSON.stringify({ code, detail: message });
}

/**
 * The refusal `@brain-db/sdk` raises for an HTTP answer with this status, body
 * and `Retry-After` seconds: the problem document's `code`, its `detail` (or
 * `title`) as the message, and its `trace_id`. A body with no code is
 * `http_error` carrying the raw text.
 */
function httpError(
  status: number,
  body: string,
  retryAfterSecs?: number,
): BrainHttpError {
  let parsed: Record<string, unknown> | undefined;
  try {
    parsed = JSON.parse(body) as Record<string, unknown>;
  } catch {
    parsed = undefined;
  }
  const str = (v: unknown) => (typeof v === "string" ? v : undefined);
  return new BrainHttpError(
    status,
    str(parsed?.code) ?? "http_error",
    str(parsed?.detail) ?? str(parsed?.title) ?? body,
    {
      traceId: str(parsed?.trace_id),
      retryAfterMs: retryAfterSecs === undefined ? undefined : retryAfterSecs * 1000,
    },
  );
}

/**
 * The gateway's shape instead: a flat RFC 7807 problem document. Captured
 * verbatim from a live gateway — it shares no field with the edge's envelope
 * except `code`, and puts the human text in `detail`, not `message`.
 */
function problem(
  code: string,
  status: number,
  detail = "detail from gateway",
  extra: Record<string, unknown> = {},
): string {
  return JSON.stringify({
    type: `https://errors.arc-labs.ai/${code.replace(".", "/")}`,
    title: "Something",
    status,
    code,
    detail,
    trace_id: "01a15c7b-dfe4-7420-8615-454aff2a9ef5",
    ...extra,
  });
}

function textOf(err: unknown): string {
  const res = fail(err);
  expect(res.isError).toBe(true);
  return (res.content[0] as { text: string }).text;
}

/**
 * Every code `brain-edge` can put on the wire, transcribed from its
 * `src/error/mod.rs` with the status each one carries. This list is the
 * contract; if the edge grows a code, this test fails until the guidance table
 * is taught about it — which is the point, because an untaught code degrades
 * to a status-only guess at whether retrying helps.
 */
const GATEWAY_CODES: ReadonlyArray<[code: string, status: number]> = [
  ["auth.missing_key", 401],
  ["auth.invalid_key", 401],
  ["auth.forbidden", 403],
  ["auth.unavailable", 503],
  ["rate_limited", 429],
  ["idempotency.conflict", 409],
  ["resource.not_found", 404],
  ["resource.conflict", 409],
  ["llm_credential.missing", 409],
  ["request.malformed", 400],
  ["request.unsupported_media", 415],
  ["validation.failed", 422],
  ["engine.unavailable", 503],
  ["engine.error", 502],
  ["server.overloaded", 503],
  ["server.timeout", 504],
  ["server.error", 500],
  ["not_implemented", 501],
  ["scope.space_required", 400],
  ["scope.space_forbidden", 403],
  ["scope.space_invalid", 400],
  ["space.not_found", 404],
  ["space.limit_reached", 403],
];

const EDGE_CODES: ReadonlyArray<[code: string, status: number]> = [
  ["unauthorized", 401],
  ["forbidden", 403],
  ["bad_request", 400],
  ["not_found", 404],
  ["conflict", 409],
  ["llm_credential.missing", 409],
  ["llm_credential.unavailable", 503],
  ["engine.unavailable", 503],
  ["engine.error", 502],
  ["upstream.error", 502],
  ["not_implemented", 501],
  ["internal", 500],
];

describe("fail() error contract", () => {
  it("has guidance for every code either backend can emit, and no others", () => {
    // brain-mcp fronts two backends that share almost no error vocabulary.
    // Built from the edge alone, the table left 13 of the gateway's 18 codes
    // unrecognised — on the deployment the README calls the intended one.
    const expected = [
      ...new Set([...EDGE_CODES, ...GATEWAY_CODES].map(([c]) => c)),
    ].sort();
    expect([...KNOWN_PROBLEM_CODES].sort()).toEqual(expected);
  });

  /**
   * The README states this count in prose, and prose does not typecheck. It
   * said "twelve" while eighteen codes were mapped — stale, and the kind of
   * number a reader trusts precisely because it is specific. The tool count
   * drifted the same way in package.json; same fix.
   */
  it("agrees with the code count the README advertises", () => {
    const readme = readFileSync(new URL("../../README.md", import.meta.url), "utf8");
    const words: Record<string, number> = {
      ten: 10,
      eleven: 11,
      twelve: 12,
      thirteen: 13,
      fourteen: 14,
      fifteen: 15,
      sixteen: 16,
      seventeen: 17,
      eighteen: 18,
      nineteen: 19,
      twenty: 20,
      "twenty-one": 21,
      "twenty-two": 22,
      "twenty-three": 23,
      "twenty-four": 24,
      "twenty-five": 25,
      "twenty-six": 26,
      "twenty-seven": 27,
      "twenty-eight": 28,
      "twenty-nine": 29,
      thirty: 30,
      "thirty-one": 31,
    };
    const m = /All ([\w-]+) codes \*\*either backend\*\* can emit/.exec(readme);
    expect(
      m,
      "README must state 'All <N> codes **either backend** can emit'",
    ).not.toBeNull();
    const claimed = words[(m as RegExpExecArray)[1] as string];
    expect(
      claimed,
      `unrecognised number word: ${(m as RegExpExecArray)[1]}`,
    ).toBeDefined();
    expect(claimed, "README code count disagrees with KNOWN_PROBLEM_CODES").toBe(
      KNOWN_PROBLEM_CODES.length,
    );
  });

  it("reads the gateway's RFC 7807 shape, not just the edge's envelope", () => {
    for (const [code, status] of GATEWAY_CODES) {
      const text = textOf(httpError(status, problem(code, status)));
      expect(text, code).toContain(`code: ${code} http ${status}`);
      expect(text, code).toContain("error: detail from gateway");
      expect(text, code).not.toContain("(unrecognised)");
      // `detail`, not `message` — reading only `message` left the headline
      // empty and fell back to dumping the raw JSON at the agent.
      expect(text, code).not.toContain('"type"');
    }
  });

  it("carries the trace id so an operator can find the request", () => {
    // The gateway withholds 5xx detail from the response on purpose and logs
    // it under this id. Without it the agent reports an unfindable failure.
    const text = textOf(httpError(500, problem("server.error", 500)));
    expect(text).toContain("trace_id: 01a15c7b-dfe4-7420-8615-454aff2a9ef5");
  });

  it("prefers the server's own backoff hint over generic retry wording", () => {
    const text = textOf(httpError(429, problem("rate_limited", 429, "slow down"), 30));
    expect(text).toMatch(/^retry: yes — wait 30s/m);
  });

  it("ignores a retry_after on a terminal failure", () => {
    // A stray hint must not turn "never retry" into "retry".
    const text = textOf(httpError(409, problem("resource.conflict", 409, "dup"), 5));
    expect(text).toMatch(/^retry: no\b/m);
  });

  it("renders a code, a retry verdict and a fix for each of them", () => {
    for (const [code, status] of EDGE_CODES) {
      const text = textOf(httpError(status, wire(code)));
      expect(text, code).toContain(`code: ${code} http ${status}`);
      expect(text, code).toMatch(/^retry: (no|yes|maybe)\b/m);
      expect(text, code).toMatch(/^fix: \S/m);
      expect(text, code).not.toContain("(unrecognised)");
      // The backend's own message is the headline; it describes this request.
      expect(text, code).toContain("error: detail from brain");
    }
  });

  it("marks a missing provider key terminal and names who fixes it", () => {
    const text = textOf(httpError(409, wire("llm_credential.missing", "no key")));
    expect(text).toContain("no LLM provider key configured");
    expect(text).toContain("Settings → Providers");
    expect(text).toMatch(/^retry: no\b/m);
  });

  it("does not tell the operator to add a key when the key is merely unreachable", () => {
    // 'missing' and 'unavailable' differ by one word and by everything that
    // matters: one needs an admin, the other needs a few seconds. Rendering
    // the transient one as the terminal one sends an operator to configure a
    // key they already hold, and stops the agent retrying a write that would
    // have succeeded.
    const text = textOf(httpError(503, wire("llm_credential.unavailable")));
    expect(text).toMatch(/^retry: yes\b/m);
    expect(text).not.toContain("Settings → Providers");
    expect(text).not.toContain("no LLM provider key configured");
  });

  it("does not mistake an ordinary conflict for a missing key", () => {
    const text = textOf(httpError(409, wire("conflict")));
    expect(text).not.toContain("no LLM provider key configured");
    expect(text).toMatch(/^retry: no\b/m);
  });

  it("calls a rejected request terminal and an unavailable engine transient", () => {
    expect(textOf(httpError(400, wire("bad_request")))).toMatch(/^retry: no\b/m);
    expect(textOf(httpError(503, wire("engine.unavailable")))).toMatch(/^retry: yes\b/m);
  });

  it("does not match a code that only appears inside the message", () => {
    // The previous implementation substring-searched the whole body, so a
    // message *mentioning* a code was read as that code.
    const text = textOf(
      httpError(
        409,
        wire("conflict", "could not resolve llm_credential.missing for this namespace"),
      ),
    );
    expect(text).toContain("code: conflict http 409");
    expect(text).not.toContain("Settings → Providers");
  });

  it("tells the agent a missing space is created on first use, else to ask the user", () => {
    const message =
      "space not found: this space was never created; create it with SPACE_CREATE first";
    for (const [status, body] of [
      [400, wire("bad_request", message)],
      [400, problem("validation.failed", 400, message)],
      [404, problem("space.not_found", 404, "space not found")],
    ] as const) {
      const text = textOf(httpError(status, body));
      expect(text).toMatch(/^retry: no\b/m);
      expect(text).toMatch(/^fix: .*created on first use/m);
      expect(text).toMatch(/^fix: .*Ask the user/m);
    }
  });

  it("gives a claim edit refused on a space the correction recipe", () => {
    for (const message of [
      "ENTITY_UPDATE is not supported on an exact space: its graph is written by extraction, ENTITY_CREATE and RELATION_CREATE",
      "STATEMENT_SUPERSEDE is not supported on an exact space: its claims are read through STATEMENT_GET, STATEMENT_LIST, STATEMENT_HISTORY and RECALL",
      "STATEMENT_DELETE is not supported on an exact space: its claims are read through STATEMENT_GET, STATEMENT_LIST, STATEMENT_HISTORY and RECALL",
    ]) {
      const text = textOf(httpError(400, wire("bad_request", message)));
      expect(text, message).toMatch(/^retry: no\b/m);
      expect(text, message).toContain("`remember` the corrected fact");
      expect(text, message).toContain("`forget` the memory that states the wrong one");
      expect(text, message).toContain("`create_statement` with `evidence`");
      expect(
        text.split("\n").find((l) => l.startsWith("fix:")),
        message,
      ).not.toMatch(/supersede/i);
      expect(text, message).not.toContain("Re-read the tool's schema");
    }
  });

  it("says a space-wide operation is unavailable on spaces, with no correction advice", () => {
    for (const [op, tool] of [
      ["SPACE_DELETE", "delete_space"],
      ["SESSION_DELETE", "delete_session"],
      ["ENCODE_VECTOR_DIRECT", "encode_vector"],
    ] as const) {
      const message = `${op} is not supported on an exact space`;
      for (const body of [
        wire("bad_request", message),
        problem("validation.failed", 400, message),
      ]) {
        const text = textOf(httpError(400, body));
        expect(text, op).toMatch(/^retry: no\b/m);
        expect(text, op).toContain("unavailable on spaces");
        expect(text, op).toContain(`\`${tool}\``);
        expect(text, op).toContain("nothing was changed");
        expect(text, op).not.toContain("`remember`");
        expect(text, op).not.toContain("`forget`");
        expect(text, op).not.toContain("create_statement");
      }
    }
  });

  it("tells a namespace-wide recall to drop scope namespace", () => {
    const text = textOf(
      httpError(400, wire("bad_request", "recall requires exactly one space")),
    );
    expect(text).toMatch(/^retry: no\b/m);
    expect(text).toContain('Drop `scope: "namespace"`');
    expect(text).not.toContain("`forget`");
  });

  it("names the narrower fix for relation properties and resolve-with-create", () => {
    const props = textOf(
      httpError(
        400,
        wire(
          "bad_request",
          "RELATION_CREATE properties are not supported on an exact space",
        ),
      ),
    );
    expect(props).toContain("without it");
    expect(props).not.toContain("`forget`");
    const resolve = textOf(
      httpError(
        400,
        wire(
          "bad_request",
          "ENTITY_RESOLVE is not supported on an exact space: its graph is written by extraction, ENTITY_CREATE and RELATION_CREATE",
        ),
      ),
    );
    expect(resolve).toContain("`allow_create`");
    expect(resolve).toContain("`create_entity`");
    expect(resolve).not.toContain("`forget`");
  });

  it("tells a namespace key with no space to have the client name one", () => {
    const text = textOf(httpError(400, problem("scope.space_required", 400)));
    expect(text).toContain("code: scope.space_required http 400");
    expect(text).toContain("`X-Brain-Space`");
    expect(text).toContain("`BRAIN_SPACE`");
  });

  it("keeps generic argument guidance for other bad requests", () => {
    const text = textOf(httpError(400, wire("bad_request", "limit must be in 1..=100")));
    expect(text).toContain("Re-read the tool's schema");
    expect(text).not.toContain("create_space");
  });

  it("does not read a space phrase in a 5xx message as the space condition", () => {
    const text = textOf(
      httpError(502, wire("engine.error", "space not found while replaying")),
    );
    expect(text).toMatch(/^retry: maybe\b/m);
    expect(text).not.toContain("create_space");
  });

  it("reads a problem body that carries only a code", () => {
    const text = textOf(httpError(404, JSON.stringify({ code: "not_found" })));
    expect(text).toContain("code: not_found http 404");
  });

  it("flags a code it has not been taught instead of guessing silently", () => {
    const text = textOf(httpError(451, wire("policy.blocked")));
    expect(text).toContain("code: policy.blocked (unrecognised) http 451");
    expect(text).toMatch(/^retry: no\b/m);
  });

  it("falls back to the status when there is no parseable problem body", () => {
    const text = textOf(httpError(500, "<html>502 Bad Gateway</html>"));
    expect(text).toContain("code: (none) http 500");
    expect(text).toMatch(/^retry: /m);
  });

  it("warns that a timed-out write may still have landed", () => {
    // The client mints this one itself: the request was abandoned, so whether
    // Brain applied it is genuinely unknown. An agent told only 'timed out'
    // will re-send and duplicate the memory.
    const aborted = Object.assign(new Error("This operation was aborted"), {
      name: "AbortError",
    });
    const text = textOf(
      new BrainHttpError(0, "transport", "request to /v1/memories failed: aborted", {
        cause: aborted,
      }),
    );
    expect(text).toMatch(/^retry: yes\b/m);
    expect(text).toContain("may or may not have landed");
  });

  it("sends a rejected key back to the caller, not to an operator", () => {
    // This test used to assert the opposite — that a 401 names `BRAIN_API_KEY`
    // and points at an operator — which pinned guidance left over from the
    // removed shared-service-key mode. There is no server-held key on the
    // HTTP path, so a 401 is the CALLER's credential being refused.
    const text = textOf(httpError(401, wire("unauthorized")));
    expect(text).toMatch(/^retry: no\b/m);
    expect(text).toContain("YOUR key");
    expect(text).toContain("BRAIN_MCP_API_KEY");
    expect(text).not.toContain("operator");
  });

  it("still sends a stripped header to an operator, because that is theirs", () => {
    // The one auth condition that genuinely is server-side: this server
    // refuses an uncredentialed request itself, so a key missing at the
    // gateway was lost in transit.
    const text = textOf(httpError(401, JSON.stringify({ code: "auth.missing_key" })));
    expect(text).toContain("operator");
    expect(text).toContain("Authorization");
  });

  /**
   * The guard that stops the original bug coming back.
   *
   * The stale text named `BRAIN_API_KEY`, a variable this server has never
   * read — so an agent quoting it sent its user looking for configuration
   * that does not exist. Any env var mentioned in guidance has to be one the
   * server actually reads.
   */
  it("never names an environment variable the server does not read", () => {
    const READS = new Set([
      "BRAIN_MCP_BACKEND_URL",
      "BRAIN_MCP_API_KEY",
      "BRAIN_MCP_STDIO",
      "BRAIN_MCP_PORT",
      "BRAIN_MCP_HOST",
      "BRAIN_MCP_REQUEST_TIMEOUT_MS",
      "BRAIN_MCP_OAUTH_ENABLED",
      "BRAIN_SPACE",
      "BRAIN_SUBJECT",
    ]);

    const invented = new Set<string>();
    for (const code of KNOWN_PROBLEM_CODES) {
      for (const name of textOf(httpError(400, wire(code))).match(
        /\b[A-Z][A-Z0-9_]{4,}\b/g,
      ) ?? []) {
        if (!READS.has(name)) invented.add(`${code} → ${name}`);
      }
    }
    expect([...invented]).toEqual([]);
  });

  /**
   * And the guard for the model itself.
   *
   * "Service key" is the vocabulary of the removed mode. The server holds no
   * credential on the HTTP path, so any guidance describing one is describing
   * a system that no longer exists.
   */
  it("never describes a credential the server holds", () => {
    const offenders = KNOWN_PROBLEM_CODES.filter((code) =>
      /service key|the server's (own )?key|server-held/i.test(
        textOf(httpError(400, wire(code))),
      ),
    );
    expect(offenders).toEqual([]);
  });

  it("sends an unreachable backend to an operator as transient", () => {
    const text = textOf(
      new BrainHttpError(0, "transport", "request failed: ECONNREFUSED", {
        cause: new TypeError("fetch failed"),
      }),
    );
    expect(text).toContain("http 502");
    expect(text).toMatch(/^retry: yes\b/m);
    expect(text).toContain("BRAIN_MCP_BACKEND_URL");
  });

  it("calls a request the SDK refused before sending terminal", () => {
    const text = textOf(
      new BrainHttpError(0, "config", "space must be a space UUID or a slug"),
    );
    expect(text).toContain("space must be a space UUID or a slug");
    expect(text).toMatch(/^retry: no\b/m);
  });

  it("survives an error that is not an HTTP refusal without throwing", () => {
    expect(textOf(new Error("boom"))).toContain("error: boom");
    expect(textOf("a bare string")).toContain("a bare string");
  });
});
