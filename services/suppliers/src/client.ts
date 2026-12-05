/**
 * Helper for the agent: spawn a supplier MCP server and connect to it over stdio.
 */
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { REPO_ROOT, type SupplierId } from "./catalog.ts";

const NOISE = ["bigint: Failed to load bindings", "punycode", "--trace-deprecation", "MCP server ready"];

export async function connectSupplier(id: SupplierId): Promise<Client> {
  const transport = new StdioClientTransport({
    // node --import tsx works the same on Windows, macOS and Linux (no npx.cmd issues)
    command: process.execPath,
    args: ["--import", "tsx", path.join(REPO_ROOT, "services", "suppliers", "src", "server.ts"), "--supplier", id],
    cwd: REPO_ROOT,
    env: { ...(process.env as Record<string, string>), NODE_NO_WARNINGS: "1" },
    stderr: "pipe",
  });
  // forward the server's log lines, minus known harmless library noise
  transport.stderr?.on("data", (chunk: Buffer) => {
    for (const line of chunk.toString().split(/\r?\n/)) {
      if (line && !NOISE.some((n) => line.includes(n))) console.error(line);
    }
  });
  const client = new Client({ name: "medisupply-agent", version: "0.1.0" });
  await client.connect(transport);
  return client;
}

/** Call a tool and parse its JSON text result. Throws on tool errors. */
export async function callJson<T = unknown>(client: Client, name: string, args: Record<string, unknown>): Promise<T> {
  const result = await client.callTool({ name, arguments: args });
  const first = (result.content as Array<{ type: string; text?: string }>)[0];
  const parsed = JSON.parse(first?.text ?? "null");
  if (result.isError) throw new Error(`${name} failed: ${parsed?.error ?? "unknown error"}`);
  return parsed as T;
}
