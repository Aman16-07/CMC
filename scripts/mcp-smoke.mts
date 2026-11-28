/** Spawns the MCP server over stdio and calls both tools with a preset. npm run mcp:smoke */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const transport = new StdioClientTransport({
  command: process.execPath,
  args: ["--import", "tsx", "--env-file-if-exists=.env.local", "mcp/server.mts"],
  env: process.env as Record<string, string>,
});
const client = new Client({ name: "premise-smoke", version: "1.0.0" });
await client.connect(transport);
const tools = await client.listTools();
console.log("tools:", tools.tools.map((t) => t.name).join(", "));
const check = await client.callTool({ name: "check_thesis", arguments: { preset: "paxg" } });
console.log("\ncheck_thesis(preset=paxg):\n" + (check.content as Array<{ text: string }>)[0].text);
const replay = await client.callTool({ name: "replay_thesis", arguments: { preset: "eth-btc", days: 30 } });
console.log("\nreplay_thesis(preset=eth-btc, days=30):\n" + (replay.content as Array<{ text: string }>)[0].text);
await client.close();
