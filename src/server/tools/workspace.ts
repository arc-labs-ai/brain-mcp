/**
 * Sessions and spaces — the containers the memories sit in.
 *
 * None of `POST`/`GET`/`DELETE /v1/spaces` takes a path parameter, because
 * all three act on the CALLER'S OWN space, which Brain resolves from the
 * credential. A delete is therefore not "remove a space" but "erase this
 * workspace", and the request carries no id that could fail to match.
 *
 * `delete_space` supplies that missing id itself: the caller has to name the
 * space it believes it is erasing, and the name is checked against the one
 * the credential actually resolves to before anything is deleted. A caller
 * that is in a different workspace than it thinks gets a refusal instead of
 * an erasure.
 *
 * Registered onto a server built in `../index.ts`.
 */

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
      description: "Provision a session to file writes under; idempotent on the id.",
      inputSchema: {
        session_id: z
          .number()
          .int()
          .nonnegative()
          .describe("Yours to choose, e.g. the conversation id."),
        title: z.string().optional(),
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
        "Read one session by id or page through this space's sessions, most recently active first.",
      inputSchema: {
        ...listPage,
        session_id: z
          .number()
          .int()
          .nonnegative()
          .optional()
          .describe("Read this session. Omit limit and cursor."),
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
      description: "Retire a session; `hard` erases it. Refused on a created space.",
      inputSchema: {
        session_id: z.number().int().nonnegative(),
        hard: z.boolean().optional().describe("Erase rather than tombstone."),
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
        "The spaces this key can see, by id. Reads namespace data, not space " +
        "memories; `whoami` names yours. `meta.cross_shard_complete: false` " +
        "means the listing is partial.",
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
        "`state` (default) shows counts and stored bytes for this space. " +
        "A figure reads `unknown` while it rebuilds. `status` shows the " +
        "settlement frontier and write failures.",
      inputSchema: {
        space: z
          .string()
          .min(1)
          .describe("The addressed space: `space_id` from `whoami`."),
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
        "Ensure this connection's space exists; rarely needed, as first use " +
        "creates it.",
      inputSchema: {
        metadata: z
          .string()
          .optional()
          .describe("Opaque labels; write-only, no read returns them."),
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
        "Erase this connection's whole space, irreversibly. Refused on a " +
        "created space.",
      inputSchema: {
        confirm_space_id: z
          .string()
          .min(1)
          .describe(
            "The `space_id` `whoami` reports, as confirmation; a mismatch deletes nothing.",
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
        "Drain a bounded slice of this space's change feed, including lifecycle " +
        "transitions and lagged ranges. Pass `final_cursor` back unchanged as " +
        "`from_cursor` to resume.",
      inputSchema: {
        from_cursor: z
          .string()
          .min(1)
          .optional()
          .describe("Opaque cursor from a previous drain. Resume after that position."),
        include_history: z.boolean().optional().describe("Replay the log first."),
        max_events: z.number().int().min(1).max(500).optional().describe("Default 50."),
        wait_ms: z
          .number()
          .int()
          .min(100)
          .max(30_000)
          .optional()
          .describe("Default 5000; a quiet feed uses all of it."),
        sessions: z.array(z.number().int().nonnegative()).optional(),
        memories: z.array(z.string().min(1)).optional(),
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
