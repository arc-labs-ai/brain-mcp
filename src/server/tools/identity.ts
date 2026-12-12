/**
 * Who a request runs as, what the deployment supports, and whether a provider key is installed.
 *
 * Registered onto a server built in `../index.ts`; see that file for why the
 * surface is shaped this way and which operations are deliberately absent.
 */

import { z } from "zod";
import type { BrainBackend } from "../../backend/index.js";
import { fail, ok, refuse } from "../result.js";
import { type ToolDefinition, defineTool } from "../surface.js";

/**
 * Read a provider key out of this process's environment.
 *
 * The agent names the variable; the VALUE never appears in a tool argument,
 * a tool result, or an error message. That is the whole point: a live
 * provider key passed as an argument is written into the model's context and
 * into every transcript and log of the session, and it stays valid there.
 *
 * Only meaningful on stdio, where the client started this process and its
 * environment is the user's own. On HTTP the environment belongs to whoever
 * runs the deployment, so reading it would hand one tenant another's secret
 * — which is why the tools below are not registered there at all.
 */
type EnvLookup = { ok: true; key: string } | { ok: false; problem: string; fix: string };

function keyFromEnv(name: string): EnvLookup {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
    return {
      ok: false,
      problem: `\`${name}\` is not a valid environment variable name`,
      fix:
        "this argument is the NAME of the variable holding the key, such as " +
        "OPENAI_API_KEY — not the key. If you were about to paste a key " +
        "here, do not: set it in the MCP client config that launches this " +
        "server and pass the variable's name instead.",
    };
  }
  const value = process.env[name];
  if (value === undefined || value.trim() === "") {
    return {
      ok: false,
      problem: `environment variable \`${name}\` is not set in this server's process`,
      fix:
        "set it in the MCP client config that launches brain-mcp — the same " +
        "place BRAIN_MCP_API_KEY is set — and restart the client. Passing " +
        "the key as an argument instead is not an alternative: it would be " +
        "written into this conversation and every log of it.",
    };
  }
  return { ok: true, key: value.trim() };
}

/** The provider names the edge routes, and the argument shape both key
 *  tools share. */
const credentialFields = {
  provider: z.enum(["openai", "anthropic"]),
  model: z
    .string()
    .min(1)
    .describe("Extraction model, run on every write: pick a cheap one (`gpt-4o-mini`)."),
  api_key_env: z
    .string()
    .min(1)
    .describe(
      "The NAME of the env var holding the key (`OPENAI_API_KEY`), never " +
        "the key: an argument is written into the conversation.",
    ),
};

export const identityTools: readonly ToolDefinition[] = [
  defineTool(
    "whoami",
    {
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
      title: "Who am I",
      description:
        "The namespace and space this connection runs as. Call it first " +
        "when reads look like the wrong workspace.",
      inputSchema: {},
    },
    async (backend) => {
      try {
        return ok(await backend.whoami());
      } catch (err) {
        return fail(err);
      }
    },
  ),
  defineTool(
    "capabilities",
    {
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
      title: "Capabilities",
      description: "This deployment's limits, extractor tiers and protocol version.",
      inputSchema: {},
    },
    async (backend) => {
      try {
        return ok(await backend.capabilities());
      } catch (err) {
        return fail(err);
      }
    },
  ),
  defineTool(
    "llm_credential_status",
    {
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
      title: "LLM provider key status",
      description:
        "Whether this workspace has an LLM provider key, for which provider " +
        "and model. Never returns the key.",
      inputSchema: {},
    },
    async (backend) => {
      try {
        return ok(await backend.getLlmCredential());
      } catch (err) {
        return fail(err);
      }
    },
  ),
  defineTool(
    "verify_llm_credential",
    {
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
      title: "Verify LLM credential",
      description: "Re-check the registered provider key with the provider.",
      inputSchema: {},
    },
    async (backend) => {
      try {
        return ok(await backend.verifyLlmCredential());
      } catch (err) {
        return fail(err);
      }
    },
  ),
];

// --- BYOK provider key -------------------------------------------------
//
// Served only on stdio. On HTTP the process environment belongs to the
// operator, not the caller, so `api_key_env` would read a secret the caller
// does not own — and there is no safe argument to replace it with.
export const localKeyTools: readonly ToolDefinition[] = [
  defineTool(
    "put_llm_credential",
    {
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
      },
      title: "Register provider key",
      description:
        "Install this workspace's LLM provider key; without one every write " +
        "is refused. Replaces any existing key; verified before it is stored.",
      inputSchema: credentialFields,
    },
    async (backend, { provider, model, api_key_env }) => {
      const found = keyFromEnv(api_key_env);
      if (!found.ok) return refuse(found.problem, found.fix);
      try {
        return ok(await backend.putLlmCredential(provider, model, found.key));
      } catch (err) {
        return fail(err);
      }
    },
  ),
  defineTool(
    "test_llm_credential",
    {
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
      title: "Test a provider key",
      description:
        "Check a provider key WITHOUT storing it. For the registered key use " +
        "`verify_llm_credential`.",
      inputSchema: credentialFields,
    },
    async (backend, { provider, model, api_key_env }) => {
      const found = keyFromEnv(api_key_env);
      if (!found.ok) return refuse(found.problem, found.fix);
      try {
        return ok(await backend.testLlmCredential(provider, model, found.key));
      } catch (err) {
        return fail(err);
      }
    },
  ),
  defineTool(
    "delete_llm_credential",
    {
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
      },
      title: "Revoke the provider key",
      description:
        "Remove the provider key: EVERY WRITE IS THEN REFUSED until one is " +
        "registered again. For a leaked key, not cleanup.",
      inputSchema: {},
    },
    async (backend) => {
      try {
        return ok(await backend.deleteLlmCredential());
      } catch (err) {
        return fail(err);
      }
    },
  ),
];
