/**
 * Stored memory embeddings, kept per process so a recall reads each memory's
 * embedding from Brain once.
 *
 * An embedding never changes after its memory is written, so an entry never
 * goes stale. Entries are keyed by a digest of the credential and the space it
 * addresses, so one caller's entries are never served to another. The cache is
 * bounded: past `capacity` entries the least recently used is dropped.
 */

import { createHash } from "node:crypto";

/** Embeddings kept at once: 4096 x 1024 dimensions x 4 bytes is 16 MiB. */
export const DEFAULT_EMBEDDING_CAPACITY = 4096;

export class EmbeddingCache {
  private readonly entries = new Map<string, Float32Array>();

  constructor(private readonly capacity: number = DEFAULT_EMBEDDING_CAPACITY) {
    if (!Number.isInteger(capacity) || capacity < 1)
      throw new RangeError("EmbeddingCache capacity must be a positive integer");
  }

  /** The key prefix for one caller: a digest, never the credential itself. */
  static callerKey(credential: string, space: string | undefined): string {
    return createHash("sha256")
      .update(credential)
      .update("\0")
      .update(space ?? "")
      .digest("hex")
      .slice(0, 32);
  }

  get(caller: string, memoryId: string): Float32Array | undefined {
    const key = `${caller}/${memoryId}`;
    const hit = this.entries.get(key);
    if (hit === undefined) return undefined;
    this.entries.delete(key);
    this.entries.set(key, hit);
    return hit;
  }

  set(caller: string, memoryId: string, vector: readonly number[]): Float32Array {
    const key = `${caller}/${memoryId}`;
    const stored = Float32Array.from(vector);
    this.entries.delete(key);
    this.entries.set(key, stored);
    if (this.entries.size > this.capacity) {
      const oldest = this.entries.keys().next().value;
      if (oldest !== undefined) this.entries.delete(oldest);
    }
    return stored;
  }

  get size(): number {
    return this.entries.size;
  }
}
