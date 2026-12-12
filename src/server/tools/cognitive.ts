/**
 * Planning and inference over what is already stored, rather than over the prompt.
 *
 * Registered onto a server built in `../index.ts`; see that file for why the
 * surface is shaped this way and which operations are deliberately absent.
 */

import { z } from "zod";
import type { BrainBackend } from "../../backend/index.js";
import { fail, ok } from "../result.js";
import { type ToolDefinition, defineTool } from "../surface.js";

export const cognitiveTools: readonly ToolDefinition[] = [
  defineTool(
    "plan",
    {
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
      title: "Plan",
      description:
        "Find a route from a start state to a goal over stored facts. " +
        "Reads namespace data, not space memories.",
      inputSchema: {
        start: z.string().min(1),
        goal: z.string().min(1),
        max_steps: z
          .number()
          .int()
          .min(1)
          // Brain's planner refuses more than its `max_traversal_depth`,
          // which defaults to 10.
          .max(10)
          .optional(),
        max_branches: z.number().int().min(1).optional(),
        max_wall_time_ms: z.number().int().min(1).optional(),
        strategy: z.enum(["auto", "astar", "mcts", "attractor"]).optional(),
        include_trace: z.boolean().optional().describe("Add the search trace."),
      },
    },
    async (
      backend,
      { start, goal, max_steps, max_branches, max_wall_time_ms, strategy, include_trace },
    ) => {
      try {
        return ok(
          await backend.plan(start, goal, {
            max_steps,
            max_branches,
            max_wall_time_ms,
            strategy,
            include_trace,
          }),
        );
      } catch (err) {
        return fail(err);
      }
    },
  ),
  defineTool(
    "reason",
    {
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
      title: "Reason",
      description:
        "Infer what follows from an observation, given what is stored. " +
        "Reads namespace data, not space memories.",
      inputSchema: {
        observation: z.string().min(1),
        depth: z.number().int().min(1).optional().describe("Inference hops."),
        confidence_threshold: z.number().min(0).max(1).optional(),
        max_inferences: z.number().int().min(1).optional(),
        budget_wall_time_ms: z.number().int().min(1).optional(),
        include_trace: z.boolean().optional().describe("Add the evidence walk."),
      },
    },
    async (
      backend,
      {
        observation,
        depth,
        confidence_threshold,
        max_inferences,
        budget_wall_time_ms,
        include_trace,
      },
    ) => {
      try {
        return ok(
          await backend.reason(observation, {
            depth,
            confidence_threshold,
            max_inferences,
            budget_wall_time_ms,
            include_trace,
          }),
        );
      } catch (err) {
        return fail(err);
      }
    },
  ),
];
