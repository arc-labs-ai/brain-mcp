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
 *  statement being ignored, so it stops instead. `default` and
 *  `deserialize_with` govern only what the edge accepts; the emitted response
 *  form is unchanged by them. */
const KNOWN_FIELD_SERDE = new Set([
  "default",
  "deserialize_with",
  "flatten",
  "rename",
  "skip_serializing_if",
]);

/** Serializers whose output the manifest already states as the field's shape,
 *  keyed by serializer, with that shape. A `with` adapter is resolved the same
 *  way: the manifest names the adapter as the shape. */
const RESOLVED_SERIALIZERS = new Map([["serialize_nanos", "string"]]);

/** `remote` names the foreign type a derive stands in for; the variants listed
 *  are the stand-in's, so the JSON is theirs. `untagged` drops the variant name
 *  from the JSON. With neither `tag` nor `untagged`, serde tags externally: the
 *  variant name is the key, or the whole value for a unit variant.
 *  `deny_unknown_fields` governs only what the edge accepts. */
const KNOWN_ENUM_SERDE = new Set([
  "deny_unknown_fields",
  "tag",
  "rename_all",
  "remote",
  "untagged",
]);

const RENAME_ALL = new Map([
  ["snake_case", (s) => s.replace(/(?<!^)([A-Z])/g, "_$1").toLowerCase()],
  ["kebab-case", (s) => s.replace(/(?<!^)([A-Z])/g, "-$1").toLowerCase()],
  ["camelCase", (s) => s.charAt(0).toLowerCase() + s.slice(1)],
  ["PascalCase", (s) => s],
  ["lowercase", (s) => s.toLowerCase()],
  ["UPPERCASE", (s) => s.toUpperCase()],
]);

/**
 * Types brain-edge's DTOs borrow from brain-db-sdk's wire module
 * (`brain_db_sdk::wire::types`), keyed by the shape string the contract
 * carries, with the JSON form to state for each. The contract names such a type
 * on a field but defines none of them. Every DTO the edge answers with is its
 * own today, so the table is empty; a borrowed name missing from it stops the
 * refresh.
 */
const BORROWED = new Map();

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

/** The arguments of a generic instance, split at its top-level commas. */
function typeArguments(text) {
  const args = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (char === "<") depth += 1;
    else if (char === ">") depth -= 1;
    else if (char === "," && depth === 0) {
      args.push(text.slice(start, i).trim());
      start = i + 1;
    }
  }
  args.push(text.slice(start).trim());
  return args;
}

/**
 * The TypeScript name for a contract type name. The manifest names each generic
 * instance it reaches, `ReceiptRows<AdmissionDiagnostic>`; TypeScript spells
 * that instance `ReceiptRowsOfAdmissionDiagnostic`, and `A<B, C>` as `AOfBAndC`.
 */
export function typeName(name) {
  if (IDENTIFIER.test(name)) return name;
  const generic = /^([A-Za-z_][A-Za-z0-9_]*)<(.+)>$/.exec(name);
  if (generic === null) {
    throw new UnmappableContractError(
      `\`${name}\` is not a name TypeScript can spell, and no rule maps it to one.`,
    );
  }
  const args = typeArguments(generic[2]).map((arg) =>
    PRIMITIVES.has(arg) ? arg.charAt(0).toUpperCase() + arg.slice(1) : typeName(arg),
  );
  return `${generic[1]}Of${args.join("And")}`;
}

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

/** Every shape a DTO or enum carries: its fields, and each variant's fields or
 *  payload. Undefined when the contract defines neither under that name. */
function shapesOf(contract, name) {
  const dto = contract.dtos[name];
  if (dto !== undefined) return (dto.fields ?? []).map((field) => field.shape);
  const union = contract.enums[name];
  if (union !== undefined) {
    return union.variants.flatMap((variant) => [
      ...(variant.fields ?? []).map((field) => field.shape),
      ...(variant.payload === undefined ? [] : [variant.payload]),
    ]);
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
    const shapes = shapesOf(contract, name);
    if (shapes === undefined) {
      throw new UnmappableContractError(
        `A response can reach \`${name}\`, but the contract defines neither a DTO nor an enum for it — and a shape wrapper this generator does not know reads as a type name. Teach scripts/contract-types.mjs what it means rather than letting it through.`,
      );
    }
    for (const shape of shapes) {
      const base = baseName(shape);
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
    return typeName(shape);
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

/** Refuses a serde attribute that changes the wire in a way the manifest's
 *  shape does not already state. */
function checkSerde(where, serde, shape) {
  for (const [attribute, value] of Object.entries(serde)) {
    if (KNOWN_FIELD_SERDE.has(attribute)) continue;
    if (attribute === "with" && value === shape) continue;
    if (attribute === "serialize_with" && RESOLVED_SERIALIZERS.get(value) === shape) {
      continue;
    }
    throw new UnmappableContractError(
      `${where}: unhandled serde attribute \`${attribute}\`. It changes what the wire carries, so the mapping has to account for it.`,
    );
  }
}

/**
 * One field, in the form the wire actually takes, as the key it is written
 * under and its type.
 *
 * `skip_serializing_if` is the whole distinction: with it the key is omitted
 * when there is no value, and without it the key is present carrying `null`.
 * Collapsing the two would erase a difference brain-edge spells deliberately.
 */
function fieldMember(contract, owner, field) {
  const serde = field.serde ?? {};
  const where = `${owner}.${field.name}`;
  checkSerde(where, serde, field.shape);

  const name = key(serde.rename ?? field.name);
  const omitted = serde.skip_serializing_if !== undefined;
  const optional = unwrap(field.shape, "opt");

  if (optional !== undefined) {
    const inner = tsType(contract, optional, where);
    return omitted
      ? { head: `${name}?`, type: inner }
      : { head: name, type: `${inner} | null` };
  }
  const rendered = tsType(contract, field.shape, where);
  return { head: omitted ? `${name}?` : name, type: rendered };
}

/** A member's type on one line. */
function inlineType(type) {
  if (typeof type === "string") return type;
  const members = type.map(({ head, type: inner }) => `${head}: ${inlineType(inner)}`);
  return `{ ${members.join("; ")} }`;
}

/**
 * A type as biome lays it out: on one line when `lead` columns of text before
 * it and `trail` after it leave room, otherwise one member per line at
 * `indent`, closing at `closing`.
 */
function layoutType(type, lead, trail, indent, closing) {
  const inline = inlineType(type);
  if (typeof type === "string" || lead + inline.length + trail <= LINE_WIDTH) {
    return inline;
  }
  const lines = type.map(({ head, type: inner }) => {
    const prefix = `${indent}${head}: `;
    return `${prefix}${layoutType(inner, prefix.length, 1, `${indent}  `, indent)};`;
  });
  return ["{", ...lines, `${closing}}`].join("\n");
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

/** Whether every variant of an enum serializes to a JSON object, which is what
 *  serde needs to merge its keys into a flattening struct. */
function flattensToObject(contract, union) {
  const serde = union.serde ?? {};
  return union.variants.every((variant) => {
    if (variant.payload !== undefined) {
      return contract.dtos[variant.payload] !== undefined;
    }
    return (variant.fields ?? []).length > 0 || serde.tag !== undefined;
  });
}

/**
 * A struct's JSON. A flattened DTO is merged in by `extends`; a flattened enum
 * merges one variant's keys, so a struct flattening one is spelled as an
 * intersection with the enum's union.
 */
function renderDto(contract, name, doc) {
  const tsName = typeName(name);
  const fields = contract.dtos[name].fields ?? [];
  const flattened = [];
  let flattensEnum = false;
  const own = [];
  for (const field of fields) {
    const serde = field.serde ?? {};
    if (serde.flatten === true) {
      const base = baseName(field.shape);
      if (base !== field.shape) {
        throw new UnmappableContractError(
          `${name}.${field.name} flattens \`${field.shape}\`; only a bare DTO or enum can be flattened into an object.`,
        );
      }
      const union = contract.enums[base];
      if (union !== undefined) {
        if (!flattensToObject(contract, union)) {
          throw new UnmappableContractError(
            `${name}.${field.name} flattens \`${base}\`, and a variant of it is not a JSON object, so there are no keys to merge in.`,
          );
        }
        flattensEnum = true;
      } else if (contract.dtos[base] === undefined) {
        throw new UnmappableContractError(
          `${name}.${field.name} is flattened but its shape \`${field.shape}\` is neither a DTO nor an enum, so there are no keys to merge in.`,
        );
      }
      flattened.push(typeName(base));
      continue;
    }
    const { head, type } = fieldMember(contract, name, field);
    own.push(`${head}: ${type};`);
  }

  if (flattensEnum) {
    const body = own.length === 0 ? [] : ["{", ...own.map((line) => `  ${line}`), "}"];
    const parts = [body.join("\n"), ...flattened].filter((part) => part !== "");
    return [...docComment(doc), `export type ${tsName} = ${parts.join(" & ")};`];
  }
  const head =
    flattened.length === 0
      ? `export interface ${tsName} {`
      : `export interface ${tsName} extends ${flattened.join(", ")} {`;
  if (own.length === 0 && flattened.length === 0) {
    return [...docComment(doc), `export type ${tsName} = Record<string, never>;`];
  }
  return [...docComment(doc), head, ...own.map((line) => `  ${line}`), "}"];
}

/**
 * One variant's JSON, by serde's three taggings:
 *
 *   internal (`tag`)  unit `{ tag: "x" }`, struct `{ tag: "x"; ...fields }`,
 *                     newtype over a struct `{ tag: "x" } & Payload`
 *   external          unit `"x"`, newtype `{ x: Payload }`, struct `{ x: { ...fields } }`
 *   untagged          unit `null`, newtype `Payload`, struct `{ ...fields }`
 */
function variantType(contract, name, serde, rename, variant) {
  const where = `${name}::${variant.name}`;
  const wireName = rename(variant.name);
  const fields = variant.fields ?? [];
  let payload;
  if (variant.payload !== undefined) {
    if (fields.length > 0) {
      throw new UnmappableContractError(
        `${where} carries both fields and a payload, which no Rust variant can.`,
      );
    }
    checkSerde(where, variant.payload_serde ?? {}, variant.payload);
    payload = tsType(contract, variant.payload, where);
  }
  const members = fields.map((field) => fieldMember(contract, where, field));

  if (serde.untagged === true) {
    if (payload !== undefined) return payload;
    return fields.length === 0 ? "null" : members;
  }
  if (serde.tag !== undefined) {
    const tagMember = { head: key(serde.tag), type: JSON.stringify(wireName) };
    if (payload !== undefined) {
      if (contract.dtos[variant.payload] === undefined) {
        throw new UnmappableContractError(
          `${where}: an internally tagged newtype variant merges its payload's keys with the tag, so its payload must be a struct; \`${variant.payload}\` is not one.`,
        );
      }
      return `${inlineType([tagMember])} & ${payload}`;
    }
    return [tagMember, ...members];
  }
  if (payload !== undefined) return [{ head: key(wireName), type: payload }];
  if (fields.length === 0) return JSON.stringify(wireName);
  return [{ head: key(wireName), type: members }];
}

function renderEnum(contract, name, doc) {
  const tsName = typeName(name);
  const union = contract.enums[name];
  const serde = union.serde ?? {};
  for (const attribute of Object.keys(serde)) {
    if (!KNOWN_ENUM_SERDE.has(attribute)) {
      throw new UnmappableContractError(
        `${name}: unhandled enum serde attribute \`${attribute}\`. Tagging decides what the JSON looks like, so it cannot be ignored.`,
      );
    }
  }
  if (serde.untagged === true && serde.tag !== undefined) {
    throw new UnmappableContractError(
      `${name} is both untagged and tagged by \`${serde.tag}\`; serde refuses that.`,
    );
  }
  const rename =
    serde.rename_all === undefined ? (s) => s : RENAME_ALL.get(serde.rename_all);
  if (rename === undefined) {
    throw new UnmappableContractError(
      `${name}: unhandled rename_all \`${serde.rename_all}\`, so the tag values on the wire are unknown.`,
    );
  }

  const variants = union.variants
    .map((variant) => variantType(contract, name, serde, rename, variant))
    .map((variant, _, all) =>
      all.length > 1 && typeof variant === "string" && variant.includes(" & ")
        ? `(${variant})`
        : variant,
    );
  const inline = `export type ${tsName} = ${variants.map(inlineType).join(" | ")};`;
  if (inline.length <= LINE_WIDTH) return [...docComment(doc), inline];
  const last = variants.length - 1;
  const arms = variants.map((variant, index) => {
    const trail = index === last ? 1 : 0;
    const laid = layoutType(variant, 4, trail, "      ", "    ");
    return `  | ${laid}${index === last ? ";" : ""}`;
  });
  return [...docComment(doc), `export type ${tsName} =`, ...arms];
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

  const spelled = new Map();
  for (const name of responseClosure(contract)) {
    const tsName = typeName(name);
    const other = spelled.get(tsName);
    if (other !== undefined) {
      throw new UnmappableContractError(
        `\`${other}\` and \`${name}\` would both be spelled \`${tsName}\` in TypeScript.`,
      );
    }
    spelled.set(tsName, name);
  }
  const emitted = [...spelled.keys()]
    .sort((a, b) => a.localeCompare(b))
    .map((tsName) => spelled.get(tsName));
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
    .map((route) => {
      const request = key(`${route.method} ${route.path}`);
      return `  ${request}: ${typeName(route.response)};`;
    })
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
