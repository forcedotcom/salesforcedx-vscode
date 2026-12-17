# Local monitoring configuration

Replace `<binary>` with the absolute executable path. Merge into the existing map or create it if absent. For Codex and Claude Code, pass the profile explicitly even if the environment sets `GW_PROFILE`.

## Codex (`~/.codex/config.toml`)

```toml
[mcp_servers.mcp-adaptor]
command = "<binary>"
args = ["serve", "--client", "codex", "--profile", "monitoring"]
startup_timeout_sec = 60

[mcp_servers.mcp-adaptor.env]
MCP_ADAPTOR_ENV = "prod"
```

## Claude Code (`~/.claude.json`)

```json
{
  "mcpServers": {
    "mcp-adaptor": {
      "command": "<binary>",
      "args": ["serve", "--client", "claude-code", "--profile", "monitoring"],
      "env": { "MCP_ADAPTOR_ENV": "prod" }
    }
  }
}
```

## Cursor (`~/.cursor/mcp.json`)

```json
{
  "mcpServers": {
    "mcp-adaptor": {
      "command": "<binary>",
      "args": [],
      "transport": "stdio",
      "env": { "GW_PROFILE": "monitoring", "MCP_ADAPTOR_ENV": "prod", "MCP_IDE_CLIENT": "cursor" }
    }
  }
}
```

## OpenCode (`~/.config/opencode/opencode.json`)

```json
{
  "mcp": {
    "mcp-adaptor": {
      "type": "local",
      "command": ["<binary>"],
      "environment": { "GW_PROFILE": "monitoring", "MCP_ADAPTOR_ENV": "prod" },
      "enabled": true
    }
  }
}
```
