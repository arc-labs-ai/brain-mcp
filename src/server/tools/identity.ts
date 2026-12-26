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
    .describe("Model for LLM derivation. See llm_credential_status with defaults: true."),
  api_key_env: z
    .string()
    .min(1)
    .describe("Pass the key's env var name only. Arguments appear in the conversation."),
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
        "Check the effective namespace, space, and permissions of this connection.",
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
      description:
        "Connected shard's extractor tiers, reranking, schema namespaces, and vector dimension.",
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
        "Show the namespace credential's provider and model. Missing credential: not found.",
      inputSchema: {
        defaults: z
          .boolean()
          .optional()
          .describe("Show deployment defaults per provider, even before registration."),
      },
    },
    async (backend, { defaults }) => {
      try {
        return ok(
          defaults
            ? await backend.getLlmCredentialDefaults()
            : await backend.getLlmCredential(),
        );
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
      description:
        "Re-check the namespace credential with its provider. If absent: llm_credential.missing.",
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
        "Verify and install a namespace credential for LLM derivation. Success replaces the existing credential.",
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
    "delete_llm_credential",
    {
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
      },
      title: "Revoke the provider key",
      description:
        "Remove the namespace credential used for LLM derivation. Returns whether a credential was deleted.",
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
