/**
 * How this server names itself to Brain and to MCP clients.
 *
 * Every backend request carries `X-Brain-Client: brain-mcp/<version>`, plus a
 * ` <host-app>` token when the MCP client that launched the session is a known
 * app. The value is the grammar every Brain client sends: `<client>/<version>`
 * with an optional host token, printable ASCII, at most 64 bytes, naming
 * software and never a person.
 */

import { createRequire } from "node:module";

/**
 * This package's version, read from the `package.json` it ships with. The file
 * sits one level above this module in both `src/` and `dist/`, and npm and the
 * Docker image both ship it.
 */
export const PACKAGE_VERSION: string = (
  createRequire(import.meta.url)("../package.json") as { version: string }
).version;

/**
 * Known MCP host apps, matched against the lowercased `clientInfo.name` an MCP
 * client sends on `initialize`. Clients choose that name themselves, so a
 * pattern matches the forms seen in the wild (`claude-code`, `claude-ai`,
 * `cursor-vscode`, `codex-mcp-client`, `Visual Studio Code`). Order matters:
 * Cursor's name contains `vscode`.
 */
const HOST_APPS: ReadonlyArray<readonly [RegExp, string]> = [
  [/claude[- ]?code/, "claude-code"],
  [/claude[- ]?(?:ai|desktop)/, "claude-desktop"],
  [/cursor/, "cursor"],
  [/codex/, "codex"],
  [/windsurf/, "windsurf"],
  [/visual studio code|vscode/, "vscode"],
  [/^zed\b/, "zed"],
];

/**
 * The stable lowercase token for a known MCP host app, or undefined for an
 * unknown or absent name. An unknown name is never forwarded: it is free text
 * chosen by the client.
 */
export function hostApp(clientName: string | undefined): string | undefined {
  if (clientName === undefined) return undefined;
  const name = clientName.toLowerCase();
  return HOST_APPS.find(([pattern]) => pattern.test(name))?.[1];
}

/** The `X-Brain-Client` value for a session whose MCP client sent `clientName`. */
export function brainClientHeader(clientName: string | undefined): string {
  const host = hostApp(clientName);
  return host === undefined
    ? `brain-mcp/${PACKAGE_VERSION}`
    : `brain-mcp/${PACKAGE_VERSION} ${host}`;
}
