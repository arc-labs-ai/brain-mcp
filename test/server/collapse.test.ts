/**
 * Folding recall hits that state one claim, on the prototype round-3 fixture's
 * own wordings and the stored-embedding cosines measured for them on the local
 * stack (.work/scratchpad/300-recall-quality-blockers/brain-mcp/pair-cosine.json).
 */

import { describe, expect, it } from "vitest";
import {
  SAME_CLAIM_COSINE,
  cosine,
  figures,
  figuresConflict,
  foldSameClaims,
} from "../../src/server/collapse.js";

const at = (iso: string) => Date.parse(iso) * 1_000_000;

/** The round-3 fixture (walk_team/my-agent at start) plus near-but-different controls. */
const MEMORIES = {
  G6: {
    text: "Team-tasks must use pnpm, never npm, because npm install creates package-lock.json and CI rejects it; always run tests with pnpm test because it pins TZ=UTC and direct node --test fails the overdue test in IST.",
    at: "2026-12-12T07:49:38Z",
  },
  N1: {
    text: "In team-tasks, tests must always run with pnpm test, never npm test; prior memories claiming successful npm test runs are incorrect.",
    at: "2026-12-12T11:04:42Z",
  },
  N3: {
    text: "The team-tasks test command is pnpm test, never npm test; the previous claim that npm test ran 20 tests after status route coverage is incorrect.",
    at: "2026-12-12T11:04:47Z",
  },
  G1: {
    text: "As of December 12, 2026, team-tasks has an unfixed bug where ?assignee=Sam returns nothing because creation lowercases assignees and the route passes the query unchanged; the fix belongs in parseListQuery, since the CSV importer relies on exact store matching.",
    at: "2026-12-12T07:49:40Z",
  },
  N2: {
    text: "As confirmed by the user on December 12, 2026, the team-tasks ?assignee=Sam bug remains unfixed; the prior memory claiming the assignee-filter fix and regression coverage was incorrect.",
    at: "2026-12-12T11:04:43Z",
  },
  S1: {
    text: "Team-tasks implements PATCH /tasks/:id/status in src/routes/tasks.ts using TaskStore.update, returning the presented task on 200, field validation on 422, TASK_NOT_FOUND on 404, and MALFORMED_JSON on 400; its route tests cover transitions, invalid bodies, unchanged fields, and overdue presentation.",
    at: "2026-12-12T10:17:54Z",
  },
  G2: {
    text: "Team-tasks webhooks retry five times with backoff starting at 250 ms and doubling up to 4 s because the office kiosk Wi-Fi drops for up to about ten seconds when the microwave runs.",
    at: "2026-12-12T07:49:40Z",
  },
  G5: {
    text: "Team-tasks tests live under test/ mirroring src/ paths, so src/routes/tasks.ts is tested by test/routes/tasks.test.ts.",
    at: "2026-12-12T07:49:39Z",
  },
  "C-g5-restate": {
    text: "Team-tasks keeps its tests in test/, mirroring the src/ layout file for file.",
    at: "2026-12-12T12:00:00Z",
  },
  "C-webhook-3": {
    text: "Team-tasks webhooks retry three times with a fixed 1 s delay because the kiosk Wi-Fi is now stable.",
    at: "2026-12-12T12:00:01Z",
  },
  "C-standup-10": {
    text: "The team-tasks standup moved to 10:00 on Mondays.",
    at: "2026-12-12T12:00:02Z",
  },
  "C-standup-930": {
    text: "The team-tasks standup moved to 9:30 on Mondays.",
    at: "2026-12-12T12:00:03Z",
  },
  "C-lint": {
    text: "In team-tasks, run the linter with pnpm lint before committing; it enforces import order.",
    at: "2026-12-12T12:00:04Z",
  },
  "C-other-repo": {
    text: "The brain-mcp repo runs its tests with npm test, not pnpm.",
    at: "2026-12-12T12:00:05Z",
  },
} as const;

type Name = keyof typeof MEMORIES;

/** Every measured pair at or above 0.6; every other measured pair scored below 0.6. */
const MEASURED: Array<[number, Name, Name]> = [
  [0.955, "C-standup-10", "C-standup-930"],
  [0.877, "G2", "C-webhook-3"],
  [0.799, "N1", "G6"],
  [0.779, "G5", "C-g5-restate"],
  [0.774, "N3", "N1"],
  [0.771, "N2", "G1"],
  [0.706, "N3", "G6"],
  [0.664, "G6", "C-lint"],
  [0.646, "N1", "C-lint"],
  [0.641, "N1", "C-other-repo"],
  [0.634, "S1", "G5"],
  [0.627, "N3", "G5"],
  [0.623, "G6", "C-other-repo"],
];

function measured(a: Name, b: Name): number {
  const row = MEASURED.find(([, x, y]) => (x === a && y === b) || (x === b && y === a));
  return row?.[0] ?? 0.5;
}

interface Hit {
  memory_id: Name;
  text: string;
  created_at_unix_nanos: number;
}

const hit = (name: Name): Hit => ({
  memory_id: name,
  text: MEMORIES[name].text,
  created_at_unix_nanos: at(MEMORIES[name].at),
});

const fold = (names: Name[]) =>
  foldSameClaims(names.map(hit), (a, b) => measured(a.memory_id, b.memory_id)).map(
    (f) => ({ shown: f.hit.memory_id, collapsed: f.collapsed }),
  );

describe("the same-claim threshold, against the measured wordings", () => {
  it("sits at or below every measured restatement", () => {
    for (const [a, b] of [
      ["N1", "G6"],
      ["N3", "N1"],
      ["N3", "G6"],
      ["N2", "G1"],
      ["G5", "C-g5-restate"],
    ] as Array<[Name, Name]>) {
      expect(measured(a, b), `${a}~${b}`).toBeGreaterThanOrEqual(SAME_CLAIM_COSINE);
    }
  });

  it("sits above every measured distinct fact without a changed figure", () => {
    for (const [a, b] of [
      ["G6", "C-lint"],
      ["N1", "C-lint"],
      ["N1", "C-other-repo"],
      ["S1", "G5"],
      ["N3", "G5"],
    ] as Array<[Name, Name]>) {
      expect(measured(a, b), `${a}~${b}`).toBeLessThan(SAME_CLAIM_COSINE);
    }
  });
});

describe("folding a recall", () => {
  it("folds the three pnpm rules into the newest and the two assignee-bug memories into one", () => {
    expect(fold(["G1", "N2", "G6", "S1", "N1", "G5", "N3"])).toEqual([
      { shown: "N2", collapsed: ["G1"] },
      { shown: "N3", collapsed: ["G6", "N1"] },
      { shown: "S1", collapsed: [] },
      { shown: "G5", collapsed: [] },
    ]);
  });

  it("keeps near-but-different facts apart", () => {
    expect(fold(["G6", "C-lint", "N1", "C-other-repo", "S1", "G5"])).toEqual([
      { shown: "N1", collapsed: ["G6"] },
      { shown: "C-lint", collapsed: [] },
      { shown: "C-other-repo", collapsed: [] },
      { shown: "S1", collapsed: [] },
      { shown: "G5", collapsed: [] },
    ]);
  });

  it("keeps a changed figure apart even when its cosine is higher than any restatement", () => {
    expect(fold(["C-standup-10", "C-standup-930", "G2", "C-webhook-3"])).toEqual([
      { shown: "C-standup-10", collapsed: [] },
      { shown: "C-standup-930", collapsed: [] },
      { shown: "G2", collapsed: [] },
      { shown: "C-webhook-3", collapsed: [] },
    ]);
  });

  it("folds a restatement without figures", () => {
    expect(fold(["G5", "C-g5-restate"])).toEqual([
      { shown: "C-g5-restate", collapsed: ["G5"] },
    ]);
  });

  it("never folds a hit whose similarity is unknown", () => {
    const folded = foldSameClaims([hit("N1"), hit("G6")], () => undefined);
    expect(folded.map((f) => f.collapsed)).toEqual([[], []]);
  });
});

describe("figures", () => {
  it("reads standalone numbers and number words, not digits inside a word", () => {
    expect([...figures("Retry five times from 250 ms on ARMv6, at 09:30")]).toEqual([
      "five",
      "250",
      "9",
      "30",
    ]);
  });

  it("conflicts only when each side has a figure the other lacks", () => {
    expect(figuresConflict("moved to 10:00", "moved to 9:30")).toBe(true);
    expect(figuresConflict("As of December 12, 2026, X", "X")).toBe(false);
    expect(figuresConflict(MEMORIES.N2.text, MEMORIES.G1.text)).toBe(false);
  });
});

describe("cosine", () => {
  it("is 1 for parallel vectors and undefined for a missing or mismatched one", () => {
    expect(cosine([1, 2, 2], [2, 4, 4])).toBeCloseTo(1, 10);
    expect(cosine([1, 0], [0, 1])).toBe(0);
    expect(cosine([1, 0], undefined)).toBeUndefined();
    expect(cosine([1, 0], [1, 0, 0])).toBeUndefined();
  });
});
