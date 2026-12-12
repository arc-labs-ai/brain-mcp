/**
 * Folding recall hits that state the same claim into one entry.
 *
 * Two hits state the same claim when their stored embeddings have a cosine of
 * at least {@link SAME_CLAIM_COSINE} and neither carries a figure (a number or
 * a number word) the other lacks. A group keeps the position of its
 * highest-ranked member and shows its most recently stored member; the other
 * members' ids are listed so an agent can retire them. Hits without an
 * embedding are never folded.
 */

/**
 * The stored-embedding cosine at or above which two hits state one claim.
 *
 * Measured on the local stack against the round-3 fixture's own wordings:
 * restatements of one claim score 0.71-0.80 (the three "use pnpm" memories
 * 0.71, 0.77 and 0.80; the two "assignee bug unfixed" memories 0.77), while
 * the closest distinct facts score 0.66 and below ("run the linter with pnpm
 * lint" against "must use pnpm" 0.66; another repo's "npm test" rule 0.64).
 * A changed figure scores higher than any restatement ("standup moved to
 * 10:00" against "to 9:30" 0.96; webhook retries five against three 0.88),
 * which the figure rule keeps apart.
 */
export const SAME_CLAIM_COSINE = 0.7;

const NUMBER_WORDS = new Set([
  "zero",
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "ten",
  "eleven",
  "twelve",
  "once",
  "twice",
]);

/** The standalone numbers and number words in `text`, lowercased. */
export function figures(text: string): Set<string> {
  const found = new Set<string>();
  for (const word of text.toLowerCase().match(/\b[a-z0-9]+\b/g) ?? []) {
    if (/^\d+$/.test(word)) found.add(String(Number(word)));
    else if (NUMBER_WORDS.has(word)) found.add(word);
  }
  return found;
}

/** True when each text carries a figure the other lacks: a changed value, not a restatement. */
export function figuresConflict(a: string, b: string): boolean {
  const fa = figures(a);
  const fb = figures(b);
  const onlyA = [...fa].some((f) => !fb.has(f));
  const onlyB = [...fb].some((f) => !fa.has(f));
  return onlyA && onlyB;
}

/** Cosine of two equal-length vectors; undefined when either is missing or they differ in length. */
export function cosine(
  a: ArrayLike<number> | undefined,
  b: ArrayLike<number> | undefined,
): number | undefined {
  if (a === undefined || b === undefined || a.length !== b.length || a.length === 0)
    return undefined;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i] as number;
    const y = b[i] as number;
    dot += x * y;
    na += x * x;
    nb += y * y;
  }
  return na === 0 || nb === 0 ? undefined : dot / Math.sqrt(na * nb);
}

/** What the fold reads from a hit. */
export interface FoldableHit {
  memory_id: string;
  text: string;
  created_at_unix_nanos?: unknown;
}

/** One entry of a folded answer, with members ordered from the retained hit. */
export interface Folded<T> {
  hit: T;
  members: readonly T[];
  collapsed: string[];
}

/** When a hit was stored, in unix nanoseconds; 0 when unknown. */
function storedAt(hit: FoldableHit): bigint {
  const v = hit.created_at_unix_nanos;
  if (typeof v === "bigint") return v;
  if (typeof v === "string" && /^\d+$/.test(v)) return BigInt(v);
  if (typeof v === "number" && Number.isFinite(v) && v > 0) return BigInt(Math.trunc(v));
  return 0n;
}

/**
 * Hits folded as they are added, in rank order. A hit joins the first group
 * whose highest-ranked member it matches; `similarity` gives the cosine of two
 * hits, or undefined when unknown (never folded).
 */
export class ClaimFold<T extends FoldableHit> {
  private readonly groups: T[][] = [];

  constructor(private readonly similarity: (a: T, b: T) => number | undefined) {}

  /** Groups so far: the entries a folded answer would show. */
  get size(): number {
    return this.groups.length;
  }

  add(hit: T): void {
    const group = this.groups.find((g) => {
      const leader = g[0] as T;
      const score = this.similarity(leader, hit);
      return (
        score !== undefined &&
        score >= SAME_CLAIM_COSINE &&
        !figuresConflict(leader.text, hit.text)
      );
    });
    if (group === undefined) this.groups.push([hit]);
    else group.push(hit);
  }

  /** One entry per group, in the rank of its highest-ranked member. */
  entries(): Folded<T>[] {
    return this.groups.map((group) => {
      let shown = group[0] as T;
      for (const member of group) if (storedAt(member) > storedAt(shown)) shown = member;
      const others = group.filter((member) => member !== shown);
      return {
        hit: shown,
        members: [shown, ...others],
        collapsed: others.map((member) => member.memory_id),
      };
    });
  }
}

/** Fold every one of `hits` (in rank order). */
export function foldSameClaims<T extends FoldableHit>(
  hits: readonly T[],
  similarity: (a: T, b: T) => number | undefined,
): Folded<T>[] {
  const fold = new ClaimFold(similarity);
  for (const hit of hits) fold.add(hit);
  return fold.entries();
}
