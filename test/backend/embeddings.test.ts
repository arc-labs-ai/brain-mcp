/**
 * The process-wide embedding cache: bounded, least recently used out first,
 * and one caller's entries never served to another.
 */

import { describe, expect, it } from "vitest";
import { EmbeddingCache } from "../../src/backend/embeddings.js";

describe("EmbeddingCache", () => {
  it("keeps callers apart and never keys on the credential itself", () => {
    const cache = new EmbeddingCache(8);
    const alice = EmbeddingCache.callerKey("brain_alice_secret", undefined);
    const bob = EmbeddingCache.callerKey("brain_bob_secret", undefined);
    const aliceOther = EmbeddingCache.callerKey("brain_alice_secret", "other-space");
    expect(alice).not.toContain("alice");
    expect(new Set([alice, bob, aliceOther]).size).toBe(3);
    cache.set(alice, "41", [1, 0]);
    expect(cache.get(alice, "41")).toEqual(Float32Array.from([1, 0]));
    expect(cache.get(bob, "41")).toBeUndefined();
    expect(cache.get(aliceOther, "41")).toBeUndefined();
  });

  it("drops the least recently used entry past its capacity", () => {
    const cache = new EmbeddingCache(2);
    cache.set("c", "1", [1]);
    cache.set("c", "2", [2]);
    cache.get("c", "1");
    cache.set("c", "3", [3]);
    expect(cache.size).toBe(2);
    expect(cache.get("c", "2")).toBeUndefined();
    expect(cache.get("c", "1")).toEqual(Float32Array.from([1]));
    expect(cache.get("c", "3")).toEqual(Float32Array.from([3]));
  });

  it("refuses a capacity below one", () => {
    expect(() => new EmbeddingCache(0)).toThrow(RangeError);
  });
});
