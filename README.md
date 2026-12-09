# ctx-burn

**Audit the turn-0 context window tax of your AI coding agents before you even type your first prompt.**

[![npm version](https://img.shields.io/npm/v/ctx-burn.svg)](https://www.npmjs.com/package/ctx-burn)
[![CI](https://github.com/fournarin/ctx-burn/actions/workflows/ci.yml/badge.svg)](https://github.com/fournarin/ctx-burn/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://github.com/fournarin/ctx-burn/blob/main/LICENSE)

Every time you start a session in **Claude Code**, **Cursor**, **Windsurf**, **VS Code Copilot**, or **Claude Desktop**, your agent silently injects instruction files (`CLAUDE.md`, `.cursor/rules`, `AGENTS.md`) and full JSON tool schemas from every enabled **MCP server** into the system prompt.

Install 4–6 MCP servers globally and you can easily burn **25,000–45,000+ tokens (15–20% of your context window)** on Turn 0—degrading reasoning quality, increasing latency, and draining rate limits on every turn.

![ctx-burn terminal demo](https://raw.githubusercontent.com/fournarin/ctx-burn/main/assets/demo.png)

## Quick Start

Run inside any project directory with zero configuration:

```bash
npx ctx-burn
```

Or audit a specific repository path:

```bash
npx ctx-burn ./path/to/repo
```

### Exact vs. Estimated Counts

`ctx-burn` never fabricates numbers:

- **Instruction & rule files:** Tokenized with **`o200k_base` BPE** via `gpt-tokenizer` (exact token count for OpenAI GPT models, and a close ~estimate for Claude and Gemini without shipping multi-MB tokenizer binaries).
- **Cursor `.mdc` frontmatter awareness:** Parses YAML frontmatter in `.cursor/rules/**/*.mdc`. Rules with `alwaysApply: true` or legacy rules without `globs`/`description` count toward Turn-0 tax; glob-scoped/conditional `.mdc` rules are reported separately as skipped so Turn-0 counts are never artificially inflated.
- **Unprobed MCP servers:** Offline pre-measured registry estimates or heuristics, always prefixed with `~` (`registry est.; pass --probe for live`).
- **Live MCP probing (`--probe`):** Spawns configured `stdio` MCP servers concurrently, sends JSON-RPC `initialize` + `tools/list`, tokenizes the live tool schemas, and marks them `live` without `~` (with `remote`, `timeout`, or `est` tags if fallback was required):

```bash
npx ctx-burn --probe
```

## What It Scans

* **Instruction & Rule Files (recursive, symlink-safe):**
  * `CLAUDE.md`, `CLAUDE.local.md`, `.claude/CLAUDE.md`, `.claude/rules/**/*.md`, `~/.claude/CLAUDE.md`
  * `.cursorrules`, `.cursor/rules/**/*.{md,mdc}` (frontmatter-aware)
  * `AGENTS.md`, `GEMINI.md`, `.windsurfrules`
  * `.github/copilot-instructions.md`, `.github/instructions/**/*.md`
* **MCP Server Configs (JSON & JSONC with `//`, `/* */` comments, trailing commas, `disabled`/`enabled` filtering):**
  * `.mcp.json`, `.cursor/mcp.json`, `.vscode/mcp.json` (`stdio` commands and remote `url`/`serverUrl`, `mcpServers` and `servers` keys)
  * `~/.claude.json` (global `mcpServers`, project-scoped `projects[cwd].mcpServers`, and `disabledMcpjsonServers`)
  * `~/.cursor/mcp.json`, `~/.codeium/windsurf/mcp_config.json`
  * `claude_desktop_config.json` across macOS (`~/Library/Application Support/Claude/`), Linux (`~/.config/Claude/`), and Windows (`%APPDATA%\Claude\`)

## Options

| Flag | Description | Default |
| :--- | :--- | :--- |
| `[dir]` | Target repository directory to audit | `.` (cwd) |
| `-p, --probe` | Spawn `stdio` MCP servers in parallel and inspect live `tools/list` JSON-RPC schemas | `false` |
| `-t, --timeout <ms>` | Live probe timeout per MCP server in milliseconds | `6000` |
| `-c, --context <size>` | Model context window size (e.g. `128k`, `200k`, `1m`) | `200k` |
| `-b, --budget <size>` | Exit with code `1` if turn-0 tokens exceed budget (for CI gates) | — |
| `--no-global` | Scan only project-local rules and MCP configs (still includes project-scoped `~/.claude.json` entries) | `false` |
| `-j, --json` | Output machine-readable JSON | `false` |
| `-h, --help` | Show help message | — |
| `-v, --version` | Show version | — |

Respects `NO_COLOR` / `FORCE_COLOR` and automatically disables ANSI escape codes when stdout/stderr is not a TTY.

## Enforce a Context Budget in CI

Prevent rule files and MCP configs from silently bloating over time by failing CI when project turn-0 overhead crosses your threshold:

```bash
npx ctx-burn --no-global --budget 20k
```

Example GitHub Actions step:

```yaml
- name: Check Turn-0 Context Budget
  run: npx --yes ctx-burn --no-global --budget 20k
```

## Privacy & Security

`ctx-burn` runs 100% locally on your machine with zero network calls and zero telemetry. No file contents, API keys, or environment variables ever leave your device.

## License

MIT
