# MCP Center

Manage MCP servers and sync skills across local clients and paired Paseo hosts.

MCP Center scans MCP server definitions across local clients on each host and displays them in a dedicated sidebar screen:

- Claude Code (`~/.claude.json`)
- Claude Internal (`~/.claude-internal/.claude.json`)
- Codex (`~/.codex/config.toml`)
- Cursor (`~/.cursor/mcp.json`)
- Antigravity (`~/.gemini/config/mcp_config.json`)
- Agents (`~/.agents/mcp.json`)
- Paseo runtime injection (`agent.open.before` hook)

## How it works

Cross-machine changes start from an explicit sync or migration action. When multiple hosts are paired in Paseo (`~/.paseo/hosts.json`), MCP Center connects to online peers through Paseo's existing encrypted relay channel to inspect remote inventories, toggle individual or all clients, compare parameter drift across clients and align them to a chosen baseline, run live connectivity and `tools/list` probes, and perform explicit manual migrations with diff previews and pre-write parameter overrides.

Every file write creates a `.mcp-center.bak` backup beside the target file before replacing it atomically. Disabling a JSON-client MCP saves its definition in plugin data so re-enabling restores it without data loss.

## Skills

Use the Skills tab to copy a skill directory to another paired host or link clients on the same host. Each machine stores one shared copy per managed skill. Selected clients access it through directory symlinks. An edit through any of those links updates the shared copy on that machine. Existing content conflicts are skipped by default, and replacing any existing copy creates a backup.

## Requirements

- Paseo `>=0.17.1` on each participating host.
- Install and enable `paseo-mcp-center` on each host you want to manage or migrate across via Paseo Relay.
