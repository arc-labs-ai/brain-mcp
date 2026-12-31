/**
 * Guards the property the type system cannot state about itself: the generated
 * response shapes say what brain-edge actually sends, including WHICH of the
 * two absences a field spells.
 *
 * The contract itself lives in a sibling checkout CI does not have, so the
 * cases that need it skip there; everything else runs against a contract this
 * file writes, which is also how a shape the generator cannot express is
 * exercised without waiting for brain-edge to grow one.
 */

import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  UnmappableContractError,
  generateResponseTypes,
  responseClosure,
  typeName,
} from "../../scripts/contract-types.mjs";

const CONTRACT = new URL("../../../brain-sdk/contract/http-routes.json", import.meta.url);
const GENERATED = new URL("../../src/backend/contract-types.ts", import.meta.url);
const SNAPSHOT = new URL("../../contract/brain-routes.json", import.meta.url);

/** A contract with one route and whatever DTOs a case needs. */
function contractOf(dtos: object, enums: object = {}) {
  return {
    dtos,
    enums,
    routes: [
      {
        handler: "t::t",
        method: "GET",
        path: "/v1/thing",
        plane: "data",
        query: null,
        request_body: null,
        response: "ThingDto",
      },
    ],
    unparsed: [],
  };
}

describe("the two kinds of optional", () => {
  it("omits the key for a field serde skips, and spells null for one it does not", () => {
    const emitted = generateResponseTypes(
      contractOf({
        ThingDto: {
          fields: [
            {
              name: "attributes",
              serde: { skip_serializing_if: "Option::is_none" },
              shape: "opt(string)",
            },
            { name: "canonical_name", serde: {}, shape: "opt(string)" },
          ],
        },
      }),
    );

    expect(emitted).toContain("attributes?: string;");
    expect(emitted).toContain("canonical_name: string | null;");
    // The whole point: neither form may degrade into the other.
    expect(emitted).not.toContain("attributes: string | null");
    expect(emitted).not.toContain("canonical_name?: string");
  });

  it("keeps the distinction in the file that ships", () => {
    const emitted = readFileSync(GENERATED, "utf8");
    // An entity's attributes are simply unset when nobody wrote any.
    expect(emitted).toContain("attributes?: string;");
    // An entity merged away names its survivor; one that was not says so.
    expect(emitted).toContain("merged_into: string | null;");
  });

  it("spells a nested optional as null, having no key of its own to omit", () => {
    const emitted = generateResponseTypes(
      contractOf({
        ThingDto: { fields: [{ name: "ids", serde: {}, shape: "list(opt(string))" }] },
      }),
    );
    expect(emitted).toContain("ids: (string | null)[];");
  });
});

describe("shapes the mapping cannot express", () => {
  it("refuses a shape it has no rule for rather than emitting `any`", () => {
    expect(() =>
      generateResponseTypes(
        contractOf({
          ThingDto: { fields: [{ name: "when", serde: {}, shape: "datetime" }] },
        }),
      ),
    ).toThrow(UnmappableContractError);
  });

  it("refuses a serde attribute that changes the wire and it does not handle", () => {
    expect(() =>
      generateResponseTypes(
        contractOf({
          ThingDto: {
            fields: [{ name: "id", serde: { with: "hex" }, shape: "string" }],
          },
        }),
      ),
    ).toThrow(UnmappableContractError);
  });

  it("refuses a route that declares no response", () => {
    const contract = contractOf({ ThingDto: { fields: [] } });
    contract.routes[0].response = null;
    expect(() => generateResponseTypes(contract)).toThrow(UnmappableContractError);
  });

  it("widens nothing to `any` or `unknown` for the contract that ships", () => {
    const emitted = readFileSync(GENERATED, "utf8");
    // Type positions only: a field is `: T`, an element `T[]`, a member `| T`.
    expect(emitted).not.toMatch(/(?::\s*|\|\s*|<)(any|unknown)\b/);
    expect(emitted).not.toMatch(/\b(any|unknown)\[\]/);
  });
});

describe("tagged unions", () => {
  it("discriminates on the tag the contract names, with serde's own casing", () => {
    const emitted = generateResponseTypes(
      contractOf(
        { ThingDto: { fields: [{ name: "o", serde: {}, shape: "ObjectDto" }] } },
        {
          ObjectDto: {
            serde: { rename_all: "snake_case", tag: "kind" },
            variants: [
              { name: "Entity", fields: [{ name: "id", shape: "string" }] },
              { name: "UnixNanos", fields: [{ name: "value", shape: "int" }] },
            ],
          },
        },
      ),
    );
    expect(emitted).toContain('| { kind: "entity"; id: string }');
    expect(emitted).toContain('| { kind: "unix_nanos"; value: number }');
  });

  it("tags externally by default: a unit variant is its name, a data variant an object keyed by it", () => {
    const emitted = generateResponseTypes(
      contractOf(
        { ThingDto: { fields: [{ name: "o", serde: {}, shape: "ReceiptDto" }] } },
        {
          ReceiptDto: {
            serde: { rename_all: "snake_case" },
            variants: [
              { name: "NotRun" },
              { name: "Failed", payload: "string" },
              { name: "Completed", fields: [{ name: "rows", serde: {}, shape: "int" }] },
            ],
          },
        },
      ),
    );
    expect(emitted).toContain(
      'export type ReceiptDto = "not_run" | { failed: string } | { completed: { rows: number } };',
    );
  });

  it("renders an enum that denies unknown fields as it would without, since that only governs decoding", () => {
    const emitted = generateResponseTypes(
      contractOf(
        { ThingDto: { fields: [{ name: "o", serde: {}, shape: "BasisDto" }] } },
        {
          BasisDto: {
            serde: { deny_unknown_fields: true, rename_all: "snake_case", tag: "kind" },
            variants: [
              { name: "Stated", fields: [{ name: "id", serde: {}, shape: "string" }] },
            ],
          },
        },
      ),
    );
    expect(emitted).toContain('export type BasisDto = { kind: "stated"; id: string };');
  });

  it("drops the variant name when untagged: a payload is itself, fields an object", () => {
    const emitted = generateResponseTypes(
      contractOf(
        {
          ThingDto: { fields: [{ name: "o", serde: {}, shape: "IdentityDto" }] },
          RelationDto: { fields: [{ name: "relation_id", serde: {}, shape: "string" }] },
        },
        {
          IdentityDto: {
            serde: { untagged: true },
            variants: [
              { name: "Relation", payload: "RelationDto" },
              {
                name: "Display",
                fields: [{ name: "label", serde: {}, shape: "string" }],
              },
            ],
          },
        },
      ),
    );
    expect(emitted).toContain(
      "export type IdentityDto = RelationDto | { label: string };",
    );
  });

  it("spells an internally tagged newtype over a struct as the tag merged with its fields", () => {
    const emitted = generateResponseTypes(
      contractOf(
        {
          ThingDto: { fields: [{ name: "o", serde: {}, shape: "ObjectDto" }] },
          EntityDto: { fields: [{ name: "id", serde: {}, shape: "string" }] },
        },
        {
          ObjectDto: {
            serde: { tag: "kind", rename_all: "snake_case" },
            variants: [
              { name: "Claim", fields: [{ name: "n", serde: {}, shape: "string" }] },
              { name: "Entity", payload: "EntityDto" },
            ],
          },
        },
      ),
    );
    expect(emitted).toContain(
      'export type ObjectDto = { kind: "claim"; n: string } | ({ kind: "entity" } & EntityDto);',
    );
  });

  it("refuses an internally tagged newtype variant over a non-struct, whose keys it cannot merge", () => {
    expect(() =>
      generateResponseTypes(
        contractOf(
          { ThingDto: { fields: [{ name: "o", serde: {}, shape: "ObjectDto" }] } },
          {
            ObjectDto: {
              serde: { tag: "kind" },
              variants: [{ name: "Entity", payload: "string" }],
            },
          },
        ),
      ),
    ).toThrow(UnmappableContractError);
  });
});

describe("generic instances, flattened enums and resolved adapters", () => {
  it("spells a generic instance as one TypeScript name, everywhere it is named", () => {
    const emitted = generateResponseTypes(
      contractOf({
        ThingDto: {
          fields: [
            { name: "rows", serde: {}, shape: "ReceiptRows<AdmissionDiagnostic>" },
          ],
        },
        "ReceiptRows<AdmissionDiagnostic>": {
          fields: [{ name: "total", serde: {}, shape: "int" }],
        },
      }),
    );
    expect(typeName("ReceiptRows<AdmissionDiagnostic>")).toBe(
      "ReceiptRowsOfAdmissionDiagnostic",
    );
    expect(typeName("InspectPageDto<int>")).toBe("InspectPageDtoOfInt");
    expect(typeName("Pair<A, B<C>>")).toBe("PairOfAAndBOfC");
    expect(emitted).toContain("export interface ReceiptRowsOfAdmissionDiagnostic {");
    expect(emitted).toContain("rows: ReceiptRowsOfAdmissionDiagnostic;");
    expect(emitted).not.toContain("<AdmissionDiagnostic>");
  });

  it("spells a struct flattening an enum as an intersection with the enum's union", () => {
    const emitted = generateResponseTypes(
      contractOf(
        {
          ThingDto: {
            fields: [
              { name: "from_id", serde: {}, shape: "string" },
              { name: "identity", serde: { flatten: true }, shape: "IdentityDto" },
            ],
          },
        },
        {
          IdentityDto: {
            serde: { untagged: true },
            variants: [
              {
                name: "Display",
                fields: [{ name: "label", serde: {}, shape: "string" }],
              },
            ],
          },
        },
      ),
    );
    expect(emitted).toContain(
      "export type ThingDto = {\n  from_id: string;\n} & IdentityDto;",
    );
  });

  it("refuses to flatten an enum with a variant that is not an object", () => {
    expect(() =>
      generateResponseTypes(
        contractOf(
          {
            ThingDto: {
              fields: [{ name: "state", serde: { flatten: true }, shape: "StateDto" }],
            },
          },
          { StateDto: { serde: {}, variants: [{ name: "Open" }] } },
        ),
      ),
    ).toThrow(UnmappableContractError);
  });

  it("takes the shape the manifest states for a resolved adapter, and ignores decode-only ones", () => {
    const emitted = generateResponseTypes(
      contractOf(
        {
          ThingDto: {
            fields: [
              { name: "at", serde: { with: "TimeDto" }, shape: "TimeDto" },
              {
                name: "path",
                serde: { deserialize_with: "diagnostic_path" },
                shape: "opt(string)",
              },
            ],
          },
        },
        {
          TimeDto: {
            serde: { remote: "Time", rename_all: "snake_case" },
            variants: [
              {
                name: "Instant",
                payload: "string",
                payload_serde: { serialize_with: "serialize_nanos" },
              },
            ],
          },
        },
      ),
    );
    expect(emitted).toContain("at: TimeDto;");
    expect(emitted).toContain("path: string | null;");
    expect(emitted).toContain("export type TimeDto = { instant: string };");
  });

  it("refuses a serializer whose output the manifest does not state", () => {
    expect(() =>
      generateResponseTypes(
        contractOf({
          ThingDto: {
            fields: [{ name: "n", serde: { serialize_with: "to_hex" }, shape: "string" }],
          },
        }),
      ),
    ).toThrow(UnmappableContractError);
  });
});

describe("the committed file against the contract", () => {
  const available = existsSync(CONTRACT);

  it.skipIf(!available)("is exactly what the generator produces today", () => {
    const contract = JSON.parse(readFileSync(CONTRACT, "utf8"));
    expect(
      generateResponseTypes(contract),
      "src/backend/contract-types.ts is stale or was hand-edited — run `npm run contract:refresh`",
    ).toBe(readFileSync(GENERATED, "utf8"));
  });

  it.skipIf(!available)("carries every type a response can reach, and no more", () => {
    const contract = JSON.parse(readFileSync(CONTRACT, "utf8"));
    const closure = responseClosure(contract);
    const emitted = readFileSync(GENERATED, "utf8");
    for (const name of closure) {
      expect(emitted).toMatch(
        new RegExp(`^export (interface|type) ${typeName(name)}\\b`, "m"),
      );
    }
    // Request bodies and query strings are hand-written; a generated copy of
    // one would be a second authority over the same wire fields.
    for (const name of Object.keys(contract.dtos)) {
      if (closure.has(name)) continue;
      expect(emitted).not.toMatch(
        new RegExp(`^export (interface|type) ${typeName(name)}\\b`, "m"),
      );
    }
  });

  it("answers every route the snapshot lists", () => {
    const snapshot = JSON.parse(readFileSync(SNAPSHOT, "utf8")) as {
      routes: { method: string; path: string }[];
    };
    const emitted = readFileSync(GENERATED, "utf8");
    const answered = new Set(
      [...emitted.matchAll(/^ {2}"([A-Z]+ \/v1\/[^"]*)": \w+;$/gm)].map((match) =>
        (match[1] as string).replace(/\{[^}]+\}/g, "{id}"),
      ),
    );
    const unanswered = snapshot.routes
      .map((route) => `${route.method} ${route.path}`)
      .filter((route) => !answered.has(route))
      .sort();
    expect(
      unanswered,
      `No response type is bound to these routes; re-run \`npm run contract:refresh\`: ${unanswered.join(", ")}`,
    ).toEqual([]);
  });
});
