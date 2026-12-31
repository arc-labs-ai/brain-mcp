import { describe, expect, it } from "vitest";
import { memoryTools } from "../../src/server/tools/memory.js";

describe("recall degradation guidance", () => {
  it("explains that slot binding can omit named subjects and miss a memory", () => {
    const recall = memoryTools.find((tool) => tool.name === "recall");
    const description = recall?.description ?? "";
    const guidance = description.match(/`degraded` means [^.]+\./)?.[0];

    expect(guidance).toBe(
      "`degraded` means a memory may be missing (`semantic_partial` timed out, " +
        "`slots_partial` bound only some named subjects, " +
        "`semantic_approximate` used an approximate index).",
    );
  });
});
