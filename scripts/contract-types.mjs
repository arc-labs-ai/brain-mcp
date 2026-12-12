// Turns the vendored HTTP contract into the TypeScript shapes brain-edge's
// `/v1/*` responses actually carry.
//
// Only what the backend client RECEIVES is emitted. Request bodies and query
// strings are deliberately absent: this client's request side is not the
// contract's shape (option bags rename `relation_type` to `type`, omit
// `max_inflight`, and tool inputs are stricter than the wire on purpose), and
// a generated type that nothing imports cannot fail a build, so it would read
// as coverage while catching nothing. Request-side drift is covered instead by
// the field-name snapshot in `contract/brain-routes.json`.
//
// Anything the mapping cannot express throws. An `any` emitted in its place
// would be the same silent hole this file exists to close.

/** A shape, serde attribute or route the mapping has no rule for. The refresh
 *  stops rather than emitting a type that claims more than the contract says. */
export class UnmappableContractError extends Error {
  constructor(message) {
    super(message);
    this.name = "UnmappableContractError";
  }
}

const PRIMITIVES = new Map([
  ["string", "string"],
  ["int", "number"],
  ["float", "number"],
  ["bool", "boolean"],
]);

/** serde attributes this generator understands. One it does not is a contract
 *  statement being ignored, so it stops instead. */
const KNOWN_FIELD_SERDE = new Set([
  "default",
  "flatten",
  "rename",
  "skip_serializing_if",
]);

const KNOWN_ENUM_SERDE = new Set(["tag", "rename_all"]);

const RENAME_ALL = new Map([
  ["snake_case", (s) => s.replace(/(?<!^)([A-Z])/g, "_$1").toLowerCase()],
  ["kebab-case", (s) => s.replace(/(?<!^)([A-Z])/g, "-$1").toLowerCase()],
  ["camelCase", (s) => s.charAt(0).toLowerCase() + s.slice(1)],
  ["PascalCase", (s) => s],
  ["lowercase", (s) => s.toLowerCase()],
  ["UPPERCASE", (s) => s.toUpperCase()],
]);

/** A repr enum's JSON form: its integer discriminant. */
const DISCRIMINANT = "number";

const KNOWN_UNKNOWN_REASON = '"rebuilding" | "unavailable"';

/**
 * Types brain-edge's DTOs borrow from brain-db-sdk's wire module
 * (`brain_db_sdk::wire::types`). The contract names them on fields but defines
 * none of them, so their JSON form is stated here, keyed by the shape string
 * the contract carries. A borrowed name missing from this table still stops
 * the refresh.
 *
 * The traces are `unknown`: this server passes them through and reads no field
 * of them.
 */
const BORROWED = new Map([
  ["ClaimStateWire", { name: "ClaimStateWire", ts: DISCRIMINANT }],
  ["EdgeKindWire", { name: "EdgeKindWire", ts: DISCRIMINANT }],
  ["EmptyReasonWire", { name: "EmptyReasonWire", ts: DISCRIMINANT }],
  ["MemoryKindWire", { name: "MemoryKindWire", ts: DISCRIMINANT }],
  ["MemoryListSortWire", { name: "MemoryListSortWire", ts: DISCRIMINANT }],
  ["MemoryListTimeAxisWire", { name: "MemoryListTimeAxisWire", ts: DISCRIMINANT }],
  ["RetrieverNameWire", { name: "RetrieverNameWire", ts: DISCRIMINANT }],
  ["ShapeDispositionWire", { name: "ShapeDispositionWire", ts: DISCRIMINANT }],
  ["StageKind", { name: "StageKind", ts: DISCRIMINANT }],
  ["WaitMode", { name: "WaitMode", ts: DISCRIMINANT }],
  ["WantWire", { name: "WantWire", ts: DISCRIMINANT }],
  ["EncodeTrace", { name: "EncodeTrace", ts: "unknown" }],
  ["Box<RecallTrace>", { name: "RecallTrace", ts: "unknown" }],
  [
    "Known<SpaceCounts>",
    {
      name: "KnownSpaceCounts",
      ts: `\n  | {\n      state: "exact";\n      value: { memories: number; entities: number; relations: number; sessions: number };\n    }\n  | { state: "unknown"; reason: ${KNOWN_UNKNOWN_REASON} }`,
    },
  ],
  [
    "Known<StoreClassBytes>",
    {
      name: "KnownStoreClassBytes",
      ts: `\n  | {\n      state: "exact";\n      value: { records: number; vectors: number; lexical: number; graph: number };\n    }\n  | { state: "unknown"; reason: ${KNOWN_UNKNOWN_REASON} }`,
    },
  ],
]);

/** Whether a contract `unparsed` entry is a field typed with a borrowed type. */
export function isBorrowedReference(item) {
  const match =
    /^\w+\.\w+ references `(.+)`, which has no definition in this manifest$/.exec(item);
  return match !== null && BORROWED.has(match[1]);
}

/** The borrowed entry an emitted alias name stands for. */
const BORROWED_BY_NAME = new Map(
  [...BORROWED.values()].map((entry) => [entry.name, entry]),
);

const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

/** Biome's configured line width; the generator wraps the same way it would,
 *  so a refresh never leaves `biome check` with something to fix. */
const LINE_WIDTH = 90;

function unwrap(shape, wrapper) {
  return shape.startsWith(`${wrapper}(`) && shape.endsWith(")")
    ? shape.slice(wrapper.length + 1, -1)
    : undefined;
}

/** The named DTO or enum a shape bottoms out in, or undefined for a primitive. */
function baseName(shape) {
  const inner = unwrap(shape, "opt") ?? unwrap(shape, "list");
  if (inner !== undefined) return baseName(inner);
  return PRIMITIVES.has(shape) ? undefined : shape;
}

function fieldsOf(contract, name) {
  const dto = contract.dtos[name];
  if (dto !== undefined) return dto.fields ?? [];
  const union = contract.enums[name];
  if (union !== undefined) {
    return union.variants.flatMap((variant) => variant.fields ?? []);
  }
  return undefined;
}

/**
 * Every DTO and enum reachable from a route's response, following field shapes
 * outward. The boundary is computed, not curated: a type is in because some
 * response can carry it.
 */
export function responseClosure(contract) {
  const reached = new Set();
  const pending = [];
  for (const route of contract.routes) {
    if (route.response === null || route.response === undefined) {
      throw new UnmappableContractError(
        `${route.method} ${route.path} declares no response type. An empty body is a wire condition this client has to be taught, not guessed at.`,
      );
    }
    pending.push(route.response);
  }
  while (pending.length > 0) {
    const name = pending.pop();
    const borrowed = BORROWED.get(name);
    if (borrowed !== undefined) {
      reached.add(borrowed.name);
      continue;
    }
    if (reached.has(name)) continue;
    reached.add(name);
    const fields = fieldsOf(contract, name);
    if (fields === undefined) {
      throw new UnmappableContractError(
        `A response can reach \`${name}\`, but the contract defines neither a DTO nor an enum for it — and a shape wrapper this generator does not know reads as a type name. Teach scripts/contract-types.mjs what it means rather than letting it through.`,
      );
    }
    for (const field of fields) {
      const base = baseName(field.shape);
      if (base !== undefined) pending.push(base);
    }
  }
  return reached;
}

function tsType(contract, shape, where) {
  const primitive = PRIMITIVES.get(shape);
  if (primitive !== undefined) return primitive;

  const listed = unwrap(shape, "list");
  if (listed !== undefined) {
    const element = tsType(contract, listed, where);
    return /[ |&]/.test(element) ? `(${element})[]` : `${element}[]`;
  }

  // A nested optional has no key of its own to omit, so the only absence it
  // can express on the wire is `null`.
  const optional = unwrap(shape, "opt");
  if (optional !== undefined) return `${tsType(contract, optional, where)} | null`;

  if (contract.dtos[shape] !== undefined || contract.enums[shape] !== undefined) {
    return shape;
  }
  const borrowed = BORROWED.get(shape);
  if (borrowed !== undefined) return borrowed.name;
  throw new UnmappableContractError(
    `${where}: no TypeScript mapping for the shape \`${shape}\`. Teach scripts/contract-types.mjs what it means rather than letting it through.`,
  );
}

function key(name) {
  return IDENTIFIER.test(name) ? name : JSON.stringify(name);
}

/**
 * One field, in the form the wire actually takes.
 *
 * `skip_serializing_if` is the whole distinction: with it the key is omitted
 * when there is no value, and without it the key is present carrying `null`.
 * Collapsing the two would erase a difference brain-edge spells deliberately.
 */
function renderField(contract, dtoName, field) {
  const serde = field.serde ?? {};
  for (const attribute of Object.keys(serde)) {
    if (!KNOWN_FIELD_SERDE.has(attribute)) {
      throw new UnmappableContractError(
        `${dtoName}.${field.name}: unhandled serde attribute \`${attribute}\`. It changes what the wire carries, so the mapping has to account for it.`,
      );
    }
  }

  const where = `${dtoName}.${field.name}`;
  const name = serde.rename ?? field.name;
  const omitted = serde.skip_serializing_if !== undefined;
  const optional = unwrap(field.shape, "opt");

  if (optional !== undefined) {
    const inner = tsType(contract, optional, where);
    return omitted ? `${key(name)}?: ${inner};` : `${key(name)}: ${inner} | null;`;
  }
  const rendered = tsType(contract, field.shape, where);
  return omitted ? `${key(name)}?: ${rendered};` : `${key(name)}: ${rendered};`;
}

function docComment(lines, indent = "") {
  if (lines.length === 0) return [];
  if (lines.length === 1) return [`${indent}/** ${lines[0]} */`];
  return [
    `${indent}/**`,
    ...lines.map((line) => (line === "" ? `${indent} *` : `${indent} * ${line}`)),
    `${indent} */`,
  ];
}

function renderDto(contract, name, doc) {
  const fields = contract.dtos[name].fields ?? [];
  const flattened = [];
  const own = [];
  for (const field of fields) {
    const serde = field.serde ?? {};
    if (serde.flatten === true) {
      const base = baseName(field.shape);
      if (base === undefined || contract.dtos[base] === undefined) {
        throw new UnmappableContractError(
          `${name}.${field.name} is flattened but its shape \`${field.shape}\` is not a DTO, so there are no keys to merge in.`,
        );
      }
      if (base !== field.shape) {
        throw new UnmappableContractError(
          `${name}.${field.name} flattens \`${field.shape}\`; only a bare DTO can be flattened into an object.`,
        );
      }
      flattened.push(base);
      continue;
    }
    own.push(renderField(contract, name, field));
  }

  const head =
    flattened.length === 0
      ? `export interface ${name} {`
      : `export interface ${name} extends ${flattened.join(", ")} {`;
  if (own.length === 0 && flattened.length === 0) {
    return [...docComment(doc), `export type ${name} = Record<string, never>;`];
  }
  return [...docComment(doc), head, ...own.map((line) => `  ${line}`), "}"];
}

function renderEnum(contract, name, doc) {
  const union = contract.enums[name];
  const serde = union.serde ?? {};
  for (const attribute of Object.keys(serde)) {
    if (!KNOWN_ENUM_SERDE.has(attribute)) {
      throw new UnmappableContractError(
        `${name}: unhandled enum serde attribute \`${attribute}\`. Tagging decides what the JSON looks like, so it cannot be ignored.`,
      );
    }
  }
  const rename =
    serde.rename_all === undefined ? (s) => s : RENAME_ALL.get(serde.rename_all);
  if (rename === undefined) {
    throw new UnmappableContractError(
      `${name}: unhandled rename_all \`${serde.rename_all}\`, so the tag values on the wire are unknown.`,
    );
  }

  if (serde.tag === undefined) {
    const withFields = union.variants.filter(
      (variant) => (variant.fields ?? []).length > 0,
    );
    if (withFields.length > 0) {
      throw new UnmappableContractError(
        `${name}: variants carry fields but the enum is untagged, so nothing in the JSON says which variant it is.`,
      );
    }
    const members = union.variants.map(
      (variant) => `  | ${JSON.stringify(rename(variant.name))}`,
    );
    return [...docComment(doc), `export type ${name} =`, ...members].map(
      (line, i, all) => (i === all.length - 1 ? `${line};` : line),
    );
  }

  const last = union.variants.length - 1;
  const variants = union.variants.map((variant, index) => {
    const members = [
      `${key(serde.tag)}: ${JSON.stringify(rename(variant.name))};`,
      ...(variant.fields ?? []).map((field) =>
        renderField(contract, `${name}::${variant.name}`, field),
      ),
    ];
    const terminator = index === last ? ";" : "";
    const inline = `  | { ${members.join(" ").replace(/;$/, "")} }${terminator}`;
    if (inline.length <= LINE_WIDTH) return inline;
    return [
      "  | {",
      ...members.map((member) => `      ${member}`),
      `    }${terminator}`,
    ].join("\n");
  });
  return [...docComment(doc), `export type ${name} =`, ...variants];
}

/** Routes, grouped by the type each one answers with. */
function routeDocs(contract) {
  const byDto = new Map();
  for (const route of contract.routes) {
    const where = `${route.method} ${route.path}`;
    const label =
      route.streaming === "sse"
        ? `${where} (one event of the stream, not a body)`
        : where;
    byDto.set(route.response, [...(byDto.get(route.response) ?? []), label]);
  }
  return byDto;
}

const HEADER = `/**
 * The field shapes brain-edge answers \`/v1/*\` with.
 *
 * GENERATED from \`../brain-sdk/contract/http-routes.json\`, which is itself
 * generated from brain-edge's \`src/\`. Edit the edge, re-vendor, and run
 * \`npm run contract:refresh\`; an edit made here is overwritten and proves
 * nothing about the wire.
 *
 * TWO KINDS OF OPTIONAL, and they do not mean the same thing:
 *
 *   \`field?: T\`       the key is ABSENT when there is no value. It never
 *                     appears in the JSON at all.
 *   \`field: T | null\` the key is ALWAYS there and carries \`null\` when there
 *                     is no value — absence stated rather than left out.
 *
 * The second is how brain-edge says a value is knowably gone rather than
 * merely unset: an unnamed entity is absent in its type, and erased names stay
 * erased, so the HTTP surface spells that absence the same way the CBOR wire
 * does. Reading one as the other is how a caller ends up treating "erased" as
 * "not loaded yet".
 *
 * Only RESPONSES are here. Request bodies and query strings stay hand-written
 * in \`./index.ts\`, where this client is stricter than the wire on purpose.
 */
`;

/** The whole module text, ready to be written verbatim. */
export function generateResponseTypes(contract) {
  if (
    contract === null ||
    typeof contract !== "object" ||
    typeof contract.dtos !== "object" ||
    typeof contract.enums !== "object" ||
    !Array.isArray(contract.routes)
  ) {
    throw new UnmappableContractError(
      "The contract is not in the expected shape: `dtos`, `enums` and `routes` are all required.",
    );
  }

  const emitted = [...responseClosure(contract)].sort((a, b) => a.localeCompare(b));
  const docs = routeDocs(contract);
  const blocks = [];
  for (const name of emitted) {
    const routes = docs.get(name);
    let doc = [];
    if (routes !== undefined) {
      doc =
        routes.length === 1
          ? [`Answers ${routes[0]}.`]
          : ["Answers:", "", ...routes.map((route) => `  ${route}`)];
    }
    const borrowed = BORROWED_BY_NAME.get(name);
    if (borrowed !== undefined) {
      blocks.push(
        [
          ...docComment([
            "Borrowed from brain-db-sdk's wire module; not defined by the contract.",
          ]),
          `export type ${name} =${borrowed.ts.startsWith("\n") ? "" : " "}${borrowed.ts};`,
        ].join("\n"),
      );
      continue;
    }
    blocks.push(
      contract.dtos[name] !== undefined
        ? renderDto(contract, name, doc).join("\n")
        : renderEnum(contract, name, doc).join("\n"),
    );
  }

  const routeMap = contract.routes
    .map((route) => `  ${key(`${route.method} ${route.path}`)}: ${route.response};`)
    .sort((a, b) => a.localeCompare(b));

  blocks.push(
    [
      "/**",
      " * What each route answers with, keyed by the request that reaches it.",
      " *",
      " * A route brain-edge drops disappears from this map, so the backend method",
      " * that still calls it stops compiling — which is the point of naming the",
      " * route rather than the type in a method's signature.",
      " */",
      "export interface BrainRouteResponses {",
      ...routeMap,
      "}",
    ].join("\n"),
  );

  blocks.push(
    [
      "/** The body of `R`'s response, where `R` names method and path. */",
      "export type RouteResponse<R extends keyof BrainRouteResponses> = BrainRouteResponses[R];",
    ].join("\n"),
  );

  return `${HEADER}\n${blocks.join("\n\n")}\n`;
}
