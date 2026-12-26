import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import { BrainBackend } from "../../src/backend/index.js";
import type { Config } from "../../src/config/index.js";
import { buildServer } from "../../src/server/index.js";

const config: Config = {
  backendUrl: "http://127.0.0.1:9",
  port: 0,
  host: "127.0.0.1",
  requestTimeoutMs: 1000,
};

async function discover(readsLocalEnvironment: boolean) {
  const server = buildServer(new BrainBackend(config, "test-key"), {
    readsLocalEnvironment,
  });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "0" });
  await server.connect(serverTransport);
  try {
    await client.connect(clientTransport);
    const { tools } = await client.listTools();
    return {
      tools: new Map(tools.map((tool) => [tool.name, tool])),
      instructions: client.getInstructions(),
    };
  } finally {
    await client.close();
  }
}

describe.each([
  { transport: "HTTP", readsLocalEnvironment: false },
  { transport: "stdio", readsLocalEnvironment: true },
])("$transport schema and workspace discovery", ({ readsLocalEnvironment }) => {
  it("requires true confirmation for schema replacement", async () => {
    const { tools } = await discover(readsLocalEnvironment);
    const replace = tools.get("replace_schema");
    expect(replace?.description).toContain("Requires `force_drop_existing: true`");
    expect(replace?.description).not.toMatch(/false|preview/i);
    expect(replace?.inputSchema.required).toContain("force_drop_existing");
    expect(replace?.inputSchema.properties?.force_drop_existing).toMatchObject({
      description:
        "Must be true to confirm replacement. False is refused before the document is evaluated.",
    });
  });

  it("requires exact-space scope for schema writes", async () => {
    const { tools } = await discover(readsLocalEnvironment);
    for (const name of ["upload_schema", "replace_schema", "drop_schema_type"]) {
      const tool = tools.get(name);
      expect(tool?.description, name).toContain('with `scope: "space"`');
      expect(tool?.inputSchema.properties?.scope, name).toMatchObject({
        description: expect.stringContaining(
          "exact space. Namespace scope, including omission, is refused",
        ),
      });
    }
  });

  it("warns that schema drop can commit with force false and reports zero live rows", async () => {
    const { tools } = await discover(readsLocalEnvironment);
    const drop = tools.get("drop_schema_type");
    expect(drop?.description).toContain(
      "can commit with `force: false` and returns `live_rows: 0`",
    );
    expect(drop?.inputSchema.properties?.force).toMatchObject({
      description: expect.stringContaining("A drop can commit with false or omission"),
    });
  });

  it("describes explicit space creation", async () => {
    const { tools } = await discover(readsLocalEnvironment);
    expect(tools.get("create_space")?.description).toContain(
      "Explicitly create the space addressed by this connection",
    );
    expect(tools.get("create_space")?.description).not.toMatch(/first use/i);
  });

  it("publishes the deletion scope and confirmation rules on initialization and discovery", async () => {
    const { tools, instructions } = await discover(readsLocalEnvironment);
    expect(instructions).toContain(
      "`delete_space` irreversibly erases only the exact space addressed by this connection",
    );
    expect(instructions).toContain(
      "`confirm_space_id` matching the `space_id` from `whoami`",
    );
    expect(instructions).toContain("requires forget permission");
    expect(instructions).toContain("legal hold");
    expect(instructions).toContain("identity has no space ID");
    const tool = tools.get("delete_space");
    expect(tool?.description).toContain("exact space addressed by this connection");
    expect(tool?.inputSchema.required).toContain("confirm_space_id");
    expect(tool?.inputSchema.properties?.confirm_space_id).toMatchObject({
      description: expect.stringContaining("A missing or mismatched ID refuses deletion"),
    });
  });
});
