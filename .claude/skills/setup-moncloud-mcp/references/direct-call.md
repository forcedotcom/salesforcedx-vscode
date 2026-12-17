# Call monitoring tools from an active task

Use this fallback when a client cannot reload the monitoring profile. Use the repo's Node version and install workspace dependencies with `pnpm install --frozen-lockfile` if needed. The MCP SDK resolves from `packages/drivable-vscode`. Run from the repository root with access to Keychain and the internal network.

Leave `request` empty to inspect tool names and input schemas. For a call, replace the value with one of the JSON objects in [verification](../SKILL.md#verify-access) or [Splunk](../../query-huron-splunk/references/queries.md#splunk). Use only bounded read queries. Keep identifiers out of command history and redact results before sharing.

```bash
(cd packages/drivable-vscode && node --input-type=module <<'NODE'
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { homedir } from 'node:os';

const request = null;
const client = new Client({ name: 'monitoring-check', version: '1.0.0' });
const transport = new StdioClientTransport({
  command: homedir() + '/.mcp-adaptor/bin/mcp-adaptor',
  args: ['serve', '--client', 'codex', '--profile', 'monitoring'],
  env: { MCP_ADAPTOR_ENV: 'prod' },
  stderr: 'ignore'
});
try {
  await client.connect(transport);
  if (request) {
    if (!['execute_query', 'query_splunk'].includes(request.name)) throw Error('Unexpected tool');
    const result = await client.callTool(request);
    console.log(JSON.stringify(result.content));
    if (result.isError) process.exitCode = 1;
  } else {
    let cursor;
    do {
      const page = await client.listTools({ cursor });
      for (const tool of page.tools) {
        if (['execute_query', 'query_splunk'].includes(tool.name)) console.log(tool.name, JSON.stringify(tool.inputSchema));
      }
      cursor = page.nextCursor;
    } while (cursor);
  }
} finally {
  await client.close();
}
NODE
)
```

If the binary lives elsewhere, substitute the verified absolute path. The example uses the Codex client ID. For Claude Code use `claude-code`. If neither tool appears, check the profile and access grants before reporting success.
