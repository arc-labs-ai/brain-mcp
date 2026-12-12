/**
 * The SDK's results, in the form an agent reads: Brain's wire field names.
 *
 * `@brain-db/sdk` speaks camelCase, with 64-bit integers as `bigint`, ids as
 * byte arrays and stage timings as `Map`s. Tool arguments and tool output use
 * the edge's snake_case names, so a field an agent reads in one call is the
 * field it passes to the next. Integers that fit a JSON number are numbers;
 * wider ones stay `bigint` and are written with every digit by {@link toJson}.
 * A server request id is the 32-digit hex the edge sends, and a receipt's
 * stage timings are keyed by stage name, as on the wire.
 */

import { receiptStageName } from "@brain-db/sdk/http";

const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);

function snakeCase(key: string): string {
  return key.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();
}

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** A 128-bit server request id as the edge writes it. */
function requestIdHex(id: bigint): string {
  return id.toString(16).padStart(32, "0");
}

/** A field whose wire form differs from the generic rule. */
function fieldToWire(key: string, value: unknown): unknown {
  if (key === "serverRequestId" && typeof value === "bigint") return requestIdHex(value);
  if (key === "stagesUs" && value instanceof Map) {
    return Object.fromEntries(
      Array.from(value, ([stage, micros]) => [
        receiptStageName(Number(stage)) ?? String(stage),
        toWire(micros),
      ]),
    );
  }
  return toWire(value);
}

/** A decoded SDK value as plain JSON data under the wire's field names. */
export function toWire(value: unknown): unknown {
  if (typeof value === "bigint") {
    return value <= MAX_SAFE && value >= -MAX_SAFE ? Number(value) : value;
  }
  if (value instanceof Uint8Array) return hex(value);
  if (Array.isArray(value)) return value.map(toWire);
  if (value instanceof Map) {
    return Object.fromEntries(
      Array.from(value, ([k, v]) => [snakeCase(String(k)), toWire(v)]),
    );
  }
  if (value === null || typeof value !== "object") return value;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    if (v !== undefined) out[snakeCase(k)] = fieldToWire(k, v);
  }
  return out;
}

/** `JSON.stringify` that writes a `bigint` as its exact integer literal. */
export function toJson(value: unknown): string {
  if (typeof value === "bigint") return value.toString();
  if (Array.isArray(value)) {
    return `[${value.map((v) => (v === undefined ? "null" : toJson(v))).join(",")}]`;
  }
  if (value !== null && typeof value === "object") {
    const parts: string[] = [];
    for (const [k, v] of Object.entries(value)) {
      if (v !== undefined) parts.push(`${JSON.stringify(k)}:${toJson(v)}`);
    }
    return `{${parts.join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}
