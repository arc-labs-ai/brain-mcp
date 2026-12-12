/**
 * Guards the one property the rest of the suite cannot see: every operation
 * Brain exposes is reachable through this server.
 */

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

interface Route {
  method: string;
  path: string;
}

interface RouteSnapshot {
  source: string;
  generated_from: number;
  routes: Route[];
  fields: string[];
}

// `max_inflight` tunes how far ahead of a slow reader Brain may run; drainEvents
// reads to a deadline and closes immediately, so the server default is correct
// and Brain clamps it anyway.
// `move_to_alias` is accepted by Brain, but `rename` with move_to_alias=false
// is not yet supported (400), while true is what the server does anyway, so
// the tool does not offer a value that would be useful to send.
// The claim-cell read (`resolved_cell`, `claims_cursor`), the recall
// filters (`include_text`, `include_edges`, `kind_filter`, `session_filter`,
// `salience_floor`, `age_bound_unix_nanos`), the memory-list filters (`sort`,
// `time_axis`, `from_unix_nanos`, `to_unix_nanos`, `salience_min`,
// `salience_max`, `text_contains`) and `allow_duplicates` are not offered as
// tool arguments: every argument is paid for in every tool listing, and
// `remember` refuses near-duplicates on purpose.
const EXEMPT_PARAMETER_NAMES = new Set([
  "max_inflight",
  "move_to_alias",
  "resolved_cell",
  "claims_cursor",
  "include_text",
  "include_edges",
  "kind_filter",
  "session_filter",
  "salience_floor",
  "age_bound_unix_nanos",
  "sort",
  "time_axis",
  "from_unix_nanos",
  "to_unix_nanos",
  "salience_min",
  "salience_max",
  "text_contains",
  "allow_duplicates",
]);

// The generated response shapes mirror the contract, so a parameter name
// occurring there says nothing about whether a TOOL can send it. Counting it
// would let a parameter drop out of the surface while this test still passed.
const GENERATED = "contract-types.ts";

function readTypeScriptFiles(directory: string): string {
  return readdirSync(directory, { withFileTypes: true })
    .flatMap((entry) => {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) return [readTypeScriptFiles(path)];
      return entry.isFile() && entry.name.endsWith(".ts") && entry.name !== GENERATED
        ? [readFileSync(path, "utf8")]
        : [];
    })
    .join("\n");
}

function routeKey(route: Route): string {
  return `${route.method} ${route.path}`;
}

/**
 * The route each public method of the SDK's HTTP client sends, read off the
 * installed build: a method's body names its HTTP method and path literal.
 */
function sdkMethodRoutes(): Map<string, string> {
  const source = readFileSync(
    new URL("../../node_modules/@brain-db/sdk/dist/http/client.js", import.meta.url),
    "utf8",
  );
  const routes = new Map<string, string>();
  const methodHead = /^ {4}(?:async )?([a-z][A-Za-z]*)\(/gm;
  const heads = [...source.matchAll(methodHead)];
  heads.forEach((head, i) => {
    const end = heads[i + 1]?.index ?? source.length;
    const body = source.slice(head.index, end);
    const call = /"(GET|POST|PUT|DELETE|PATCH)",\s*[`"](\/v1\/[^`"]*)[`"]/.exec(body);
    if (call === null) return;
    routes.set(
      head[1] as string,
      `${call[1]} ${(call[2] as string).replace(/\$\{[^}]+\}/g, "{id}")}`,
    );
  });
  return routes;
}

/** The routes the backend reaches, through the SDK methods it calls. */
function extractClientRoutes(source: string): Set<string> {
  const byMethod = sdkMethodRoutes();
  const routes = new Set<string>();
  for (const match of source.matchAll(/this\.sdk\([^)]*\)\.([a-zA-Z]+)\(/g)) {
    const route = byMethod.get(match[1] as string);
    if (route !== undefined) routes.add(route);
  }
  return routes;
}

/** `snake_case` as the SDK spells its inputs. */
function camel(field: string): string {
  return field.replace(/_([a-z0-9])/g, (_m, c: string) => c.toUpperCase());
}

describe("Brain route coverage", () => {
  it("keeps every contract route reachable through the backend client", () => {
    const source = readFileSync(
      new URL("../../src/backend/index.ts", import.meta.url),
      "utf8",
    );
    const snapshot = JSON.parse(
      readFileSync(new URL("../../contract/brain-routes.json", import.meta.url), "utf8"),
    ) as RouteSnapshot;
    const clientRoutes = extractClientRoutes(source);
    const snapshotRoutes = new Set(snapshot.routes.map(routeKey));

    expect(clientRoutes.size).toBeGreaterThan(50);

    const missingFromClient = [...snapshotRoutes]
      .filter((route) => !clientRoutes.has(route))
      .sort();
    expect(
      missingFromClient,
      `The MCP surface is missing these Brain routes: ${missingFromClient.join(", ")}`,
    ).toEqual([]);

    const missingFromSnapshot = [...clientRoutes]
      .filter((route) => !snapshotRoutes.has(route))
      .sort();
    expect(
      missingFromSnapshot,
      `The client calls routes not in the snapshot; re-run the refresh script: ${missingFromSnapshot.join(", ")}`,
    ).toEqual([]);
  });

  /** The route test proves every OPERATION is reachable; this proves every PARAMETER of those operations is. */
  it("keeps every contract parameter reachable through the backend client", () => {
    const source = readTypeScriptFiles(new URL("../../src", import.meta.url).pathname);
    const snapshot = JSON.parse(
      readFileSync(new URL("../../contract/brain-routes.json", import.meta.url), "utf8"),
    ) as RouteSnapshot;
    const staleExemptions = [...EXEMPT_PARAMETER_NAMES]
      .filter((field) => !snapshot.fields.includes(field))
      .sort();
    expect(
      staleExemptions,
      `The exemption lists a parameter Brain no longer accepts, so it should be removed: ${staleExemptions.join(", ")}`,
    ).toEqual([]);
    // A comment explaining an omission must not read as the omission being undone.
    const sourceWithoutComments = source.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
    const usedExemptions = [...EXEMPT_PARAMETER_NAMES]
      .filter((field) => new RegExp(`\\b${field}\\b`).test(sourceWithoutComments))
      .sort();
    expect(
      usedExemptions,
      `The exemption claims these parameters are unreachable, but the code uses them: ${usedExemptions.join(", ")}`,
    ).toEqual([]);

    const nonIdentifierFields = snapshot.fields.filter(
      (field) => !/^[a-z][a-z0-9_]*$/.test(field),
    );
    expect(
      nonIdentifierFields,
      `Contract parameter names must be identifiers before they can be matched: ${nonIdentifierFields.join(", ")}`,
    ).toEqual([]);
    const missingFields = snapshot.fields
      .filter((field) => !EXEMPT_PARAMETER_NAMES.has(field))
      .filter(
        (field) =>
          !new RegExp(`\\b${field}\\b`).test(source) &&
          !new RegExp(`\\b${camel(field)}\\b`).test(source),
      )
      .sort();

    expect(
      missingFields,
      `A parameter Brain accepts is not reachable through any tool: ${missingFields.join(", ")}`,
    ).toEqual([]);
  });
});
