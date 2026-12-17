---
name: setup-moncloud-mcp
description: Set up or repair local Splunk and Huron access through the mcp-adaptor monitoring profile in Codex, Claude Code, Cursor or OpenCode. Use for missing monitoring tools, expired sessions and secret storage errors.
review: never
---

# Set up monitoring access

1. Check for internal network access, a developer account with monitoring access and an executable adaptor. Prefer the stable path so upgrades keep working.

   ```bash
   test -x "$HOME/.mcp-adaptor/bin/mcp-adaptor" && echo "$HOME/.mcp-adaptor/bin/mcp-adaptor"
   command -v mcp-adaptor
   ```

   If neither works, check `~/.mcp-adaptor/bin/` for the latest executable matching the machine's OS and architecture. If absent, use internal developer onboarding to install `mcp-adaptor`.

2. Run `~/.mcp-adaptor/bin/mcp-adaptor profiles` using the resolved path. Confirm `monitoring` appears. On macOS, retry secret storage errors outside the sandbox with Keychain access before assuming the session expired. For missing or expired sessions, run `~/.mcp-adaptor/bin/mcp-adaptor auth` with browser and Keychain access, complete sign-in and retry profiles. For a persistent 403 or missing profile, report the access issue. Never request, print or commit credentials.

3. For a setup or repair request, merge only the [active client's entry](references/clients.md) into its user configuration. Preserve other settings. Ask which client if unclear. Keep machine configuration outside the repo. Reconnect the server or restart the client for discovery.

## Verify access

Check for both `execute_query` and `query_splunk`. If the client cannot reload tools, use the [direct call](references/direct-call.md) in the same task. Retry a failed call once after authentication recovers.

Test Huron without reading logs. Expect a row with `ok = 1`.

```json
{
  "name": "execute_query",
  "arguments": {
    "catalog": "huron_iceberg",
    "schema": "events_data",
    "query": "SELECT 1 AS ok"
  }
}
```

Use the [preprod Splunk check](../query-huron-splunk/references/queries.md#splunk) to verify search access. Report binary path, client, profile, discovery method and each check's result. Tool discovery alone does not establish index or table access.
