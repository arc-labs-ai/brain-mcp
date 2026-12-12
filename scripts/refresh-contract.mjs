// The contract lives in a sibling repo that CI does not check out, so the
// committed copy is what CI compares against, and this script is how it is updated.

import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  UnmappableContractError,
  generateResponseTypes,
  isBorrowedReference,
} from "./contract-types.mjs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
/* WHERE THE CONTRACT IS READ FROM.
   The sibling SDK's vendored copy by default, which is the committed chain:
   brain-edge's src -> brain-sdk/contract -> here. An explicit path overrides
   it, so this can also be pointed straight at a manifest generated from a
   local brain-edge checkout — the only way to see what a contract change does
   to this package BEFORE the edge commits and the SDK re-vendors. Whatever is
   used is recorded in the snapshot below rather than assumed, because an
   artifact that names a source it was not built from is worse than one that
   names none. */
const DEFAULT_SOURCE = "../brain-sdk/contract/http-routes.json";
const sourceArg = process.argv[2] ?? process.env.BRAIN_CONTRACT ?? DEFAULT_SOURCE;
const sourcePath = resolve(repoRoot, sourceArg);
const snapshotPath = resolve(repoRoot, "contract/brain-routes.json");
const typesPath = resolve(repoRoot, "src/backend/contract-types.ts");

let sourceText;
try {
  sourceText = await readFile(sourcePath, "utf8");
} catch (error) {
  if (error?.code === "ENOENT") {
    console.error(
      "Cannot refresh the Brain route snapshot: the brain-sdk checkout must be a sibling directory to refresh it.",
    );
  } else {
    console.error(`Cannot read the Brain route contract at ${sourcePath}:`, error);
  }
  process.exitCode = 1;
}

if (sourceText === undefined) process.exit();

const contract = JSON.parse(sourceText);
const routes = contract.routes.map(({ method, path }) => ({
  method,
  path: path.replace(/\{[^}]+\}/g, "{id}"),
}));

routes.sort((a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method));

const fields = new Set();
for (const route of contract.routes) {
  for (const dtoName of [route.request_body, route.query]) {
    if (dtoName === null) continue;
    for (const field of contract.dtos[dtoName].fields) fields.add(field.name);
  }
}

const snapshot = {
  source: sourceArg,
  /* The source bytes, pinned. `source` says WHERE this came from, which is
     only as durable as that path; the digest says WHAT it was, which survives
     the path moving, the SDK re-vendoring, or a manifest regenerated from an
     uncommitted edge. The SDK's own vendoring uses the same device when it has
     no commit to cite. */
  source_sha256: createHash("sha256").update(sourceText).digest("hex"),
  generated_from: routes.length,
  routes,
  fields: [...fields].sort(),
};

// The same read also produces the response shapes, so the routes and the types
// can never be refreshed one without the other. Both are built before either is
// written: a half-refreshed pair would be a contract no single commit states.
let types;
try {
  types = generateResponseTypes(contract);
} catch (error) {
  if (error instanceof UnmappableContractError) {
    console.error(
      `The contract carries something this generator cannot express, and nothing was written:\n  ${error.message}`,
    );
    process.exit(1);
  }
  throw error;
}

await mkdir(dirname(snapshotPath), { recursive: true });
await writeFile(snapshotPath, `${JSON.stringify(snapshot, null, 2)}\n`, "utf8");
await writeFile(typesPath, types, "utf8");

// A field typed with a brain-db-sdk wire type is reported as a reference with
// no definition; the generator states those types itself, so only the rest
// are real gaps.
const unparsed = contract.unparsed.filter((item) => !isBorrowedReference(item));
if (unparsed.length > 0) {
  console.error(
    `The contract reports ${unparsed.length} unparsed item(s); routes or fields may be missing from what was just written:\n  ${unparsed.join("\n  ")}`,
  );
  process.exitCode = 1;
}
