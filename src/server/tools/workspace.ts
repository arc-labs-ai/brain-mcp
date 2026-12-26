/** Sessions, space lifecycle and the change feed for the addressed workspace. */

import { z } from "zod";
import type { BrainBackend } from "../../backend/index.js";
import { fail, ok, refuse } from "../result.js";
import { listPage, spaceIds } from "../schema.js";
import { type ToolDefinition, defineTool } from "../surface.js";

export const workspaceTools: readonly ToolDefinition[] = [
  defineTool(
    "create_session",
    {
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
      },
      title: "Create session",
      description:
        "Group memory writes in a new session in this space. Existing session: `created: false`.",
      inputSchema: {
        session_id: z
          .number()
          .int()
          .nonnegative()
          .describe("Nonzero integer session ID."),
        title: z.string().optional().describe("Title, max 256 UTF-8 bytes."),
      },
    },
    async (backend, { session_id, title }) => {
      try {
        return ok(await backend.createSession(session_id, title));
      } catch (err) {
        return fail(err);
      }
    },
  ),
  defineTool(
    "list_sessions",
    {
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
      title: "List sessions",
      description:
        "Read by ID or page through sessions in this space, most recently active first.",
      inputSchema: {
        ...listPage,
        session_id: z
          .number()
          .int()
          .nonnegative()
          .optional()
          .describe("Omit limit and cursor when reading by ID."),
      },
    },
    async (backend, { limit, cursor, session_id }) => {
      if (session_id !== undefined && (limit !== undefined || cursor !== undefined)) {
        return refuse(
          "session_id cannot be combined with limit or cursor",
          "omit the paging arguments to read one session",
        );
      }
      try {
        if (session_id !== undefined) return ok(await backend.getSession(session_id));
        return ok(await backend.listSessions({ limit, cursor }));
      } catch (err) {
        return fail(err);
      }
    },
  ),
  defineTool(
    "delete_session",
    {
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
      },
      title: "Delete session",
      description:
        "Delete a session and forget its memories in this space. A hard delete is refused under legal hold.",
      inputSchema: {
        session_id: z.number().int().nonnegative().describe("Nonzero session ID."),
        hard: z
          .boolean()
          .optional()
          .describe("True permanently erases memories. Default: soft deletion."),
      },
    },
    async (backend, { session_id, hard }) => {
      try {
        return ok(await backend.deleteSession(session_id, hard));
      } catch (err) {
        return fail(err);
      }
    },
  ),
  defineTool(
    "list_spaces",
    {
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
      title: "List spaces",
      description:
        "List visible spaces by ID. Reads namespace data, not space " +
        "memories; `whoami` names yours. `meta.cross_shard_complete: false` " +
        "marks a partial list.",
      inputSchema: { ...listPage, ids: spaceIds.optional() },
    },
    async (backend, { limit, cursor, ids }) => {
      try {
        return ok(await backend.listSpaces({ limit, cursor, ids }));
      } catch (err) {
        return fail(err);
      }
    },
  ),

  defineTool(
    "space_state",
    {
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
      title: "Space state",
      description:
        "`state` (default): counts and stored bytes, " +
        "`unknown` while rebuilding. `status`: " +
        "settlement frontier and write failures.",
      inputSchema: {
        space: z
          .string()
          .min(1)
          .describe(
            "Addressed `space_id` or slug from `whoami`. Other spaces return 404.",
          ),
        view: z.enum(["state", "status"]).default("state"),
      },
    },
    async (backend, { space, view }) => {
      try {
        return ok(
          view === "status"
            ? await backend.spaceStatus(space)
            : await backend.spaceState(space),
        );
      } catch (err) {
        return fail(err);
      }
    },
  ),

  defineTool(
    "create_space",
    {
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
      },
      title: "Provision this space",
      description:
        "Explicitly create the space addressed by this connection before memory use. " +
        "Existing space: `created: false`.",
      inputSchema: {
        metadata: z.string().optional().describe("Opaque write-only labels."),
      },
    },
    async (backend, { metadata }) => {
      try {
        return ok(await backend.createSpace(metadata));
      } catch (err) {
        return fail(err);
      }
    },
  ),
  defineTool(
    "delete_space",
    {
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
      },
      title: "Erase this workspace",
      description:
        "Irreversibly erase the exact space addressed by this connection and all its data. " +
        "Requires forget permission. Legal hold blocks deletion.",
      inputSchema: {
        confirm_space_id: z
          .string()
          .min(1)
          .describe(
            "Exact `space_id` from `whoami`. A missing or mismatched ID refuses deletion.",
          ),
      },
    },
    async (backend, { confirm_space_id }) => {
      try {
        // The confirmation is checked against the space the CREDENTIAL
        // resolves to, not against anything the caller supplied twice, so it
        // catches the case the id exists for: a caller acting on the wrong
        // workspace. This is the one tool that reads before it writes.
        const identity = await backend.whoami();
        const actual = typeof identity.space_id === "string" ? identity.space_id : "";
        if (actual === "") {
          return refuse(
            "this backend did not report a space_id for the current credential, so the confirmation cannot be checked and nothing was deleted",
            "call whoami and check what it returns; a credential with no space is not one this tool can erase",
          );
        }
        if (confirm_space_id.trim() !== actual) {
          return refuse(
            `confirm_space_id does not name this workspace: the credential resolves to ${actual}. Nothing was deleted`,
            "call whoami, pass the space_id it reports, and make sure that is the workspace you meant to erase",
          );
        }
        return ok(await backend.deleteSpace());
      } catch (err) {
        return fail(err);
      }
    },
  ),
  defineTool(
    "subscribe_events",
    {
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: false,
      },
      title: "Drain change events",
      description:
        "Drain a bounded batch of space changes, including lifecycle " +
        "transitions and lagged ranges. Resume with unchanged `final_cursor` as " +
        "`from_cursor`.",
      inputSchema: {
        from_cursor: z
          .string()
          .min(1)
          .optional()
          .describe("Opaque cursor. Resume after that position."),
        include_history: z
          .boolean()
          .optional()
          .describe("Replay retained history before live events."),
        max_events: z.number().int().min(1).max(500).optional().describe("Default 50."),
        wait_ms: z
          .number()
          .int()
          .min(100)
          .max(30_000)
          .optional()
          .describe("Default 5000. Quiet feeds wait in full."),
        sessions: z
          .array(z.number().int().nonnegative())
          .optional()
          .describe("Session ID filter."),
        memories: z
          .array(z.string().min(1))
          .optional()
          .describe("Decimal memory ID filter."),
      },
    },
    async (
      backend,
      { from_cursor, include_history, max_events, wait_ms, sessions, memories },
    ) => {
      try {
        return ok(
          await backend.drainEvents(
            {
              from_cursor,
              include_history,
              sessions,
              memories,
            },
            max_events ?? 50,
            wait_ms ?? 5000,
          ),
        );
      } catch (err) {
        return fail(err);
      }
    },
  ),
];
