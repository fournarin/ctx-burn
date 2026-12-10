# ctx-burn

**Audit the turn-0 context window tax of your AI coding agents before you even type your first prompt.**

[![npm version](https://img.shields.io/npm/v/ctx-burn.svg)](https://www.npmjs.com/package/ctx-burn)
[![CI](https://github.com/fournarin/ctx-burn/actions/workflows/ci.yml/badge.svg)](https://github.com/fournarin/ctx-burn/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://github.com/fournarin/ctx-burn/blob/main/LICENSE)

Every time you start a session in **Claude Code**, **Cursor**, **Windsurf**, **Cline**, **VS Code Copilot**, **Gemini CLI**, or **Claude Desktop**, your agent can inject instruction files (`CLAUDE.md`, `.cursor/rules`, `AGENTS.md`) and large JSON tool schemas from every enabled **MCP server** into the system prompt.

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

- **Instruction & rule files:** Tokenized with `o200k_base` BPE via `gpt-tokenizer`, with `.cursor/rules/**/*.mdc` YAML frontmatter parsed so conditional/glob-scoped rules are reported separately as skipped instead of inflating Turn-0 counts.
- **Unprobed MCP servers:** Offline registry estimates or heuristics, always prefixed with `~`.
- **Live MCP probing (`--probe`):** Spawns configured `stdio` MCP servers concurrently, sends JSON-RPC `initialize` + `tools/list`, and tokenizes both `instructions` (when returned by `initialize`) and live tool schemas, showing a `tools + inst` breakdown per server (marked `live` without `~`, falling back to `remote`, `timeout`, or `est` when needed):

```bash
npx ctx-burn --probe
```

```text
MCP Servers (live stdio JSON-RPC probe)
  postgres (6 tools + 246 inst)           428 tokens   0.2%  live
  plain_mcp (4 tools)                     122 tokens   0.1%  live
```

## Why not just `/context`? & Accuracy Notes

- **Cross-agent pre-flight & CI gate:** Audits all configs simultaneously before opening a session—catching global MCP leaks across Cursor, Claude, VS Code, Windsurf, and Gemini—separates `.mdc` frontmatter, and runs as a CI gate (`--budget`).
- **Offline tokenizer (~5–10% variance):** Uses `o200k_base` for 100% offline speed with zero native/multi-MB binaries (exact for GPT; ~5–10% variance on Claude and Gemini).
- **Static/probed schema baseline:** Measures static/probed `tools/list` schemas (plus `initialize` `instructions` in `--probe` mode) up front—your pre-optimization baseline before dynamic or deferred tool loading in some clients.

## What It Scans

* **Instruction & Rule Files (recursive, symlink-safe):**
  * `CLAUDE.md`, `CLAUDE.local.md`, `.claude/CLAUDE.md`, `.claude/rules/**/*.md`, `~/.claude/CLAUDE.md`
  * `.cursorrules`, `.cursor/rules/**/*.{md,mdc}` (frontmatter-aware)
  * `AGENTS.md`, `AGENTS.override.md`, `GEMINI.md`, `.windsurfrules`, `.clinerules` (file or `.clinerules/**/*.md`)
  * `.github/copilot-instructions.md`, `.github/instructions/**/*.instructions.md`
* **MCP Server Configs (JSON & JSONC with `//`, `/* */` comments, trailing commas, `disabled`/`enabled` filtering):**
  * `.mcp.json`, `.cursor/mcp.json`, `.vscode/mcp.json`, `.gemini/settings.json` (`mcpServers` / `servers`)
  * `~/.claude.json` (global `mcpServers`, project-scoped `projects[cwd].mcpServers`, and `disabledMcpjsonServers`)
  * `~/.cursor/mcp.json`, `~/.codeium/windsurf/mcp_config.json`, `~/.gemini/settings.json`
  * `claude_desktop_config.json` & VS Code global `Code/User/mcp.json` across macOS (`~/Library/Application Support/`), Linux (`~/.config/`), and Windows (`%APPDATA%\`)

## Options

| Flag | Description | Default |
| :--- | :--- | :--- |
| `[dir]` | Target repository directory to audit | `.` (cwd) |
| `-p, --probe` | Spawn `stdio` MCP servers in parallel and inspect live `initialize` `instructions` + `tools/list` schemas | `false` |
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

<details>
<summary>Machine-readable JSON output (<code>--json</code>)</summary>

Run `npx ctx-burn --probe --json` for structured output in CI scripts (`totalTurn0Tokens`, `remainingTokens`, `taxPercentage`, `rules`, `conditionalRules`, and per-server `mcpServers` including `toolTokens` and `instructionTokens` for live-probed servers).

</details>

## Privacy & Security

By default, `ctx-burn` runs 100% offline on your machine with zero network calls and zero telemetry—no file contents, API keys, or environment variables ever leave your device. Only when you explicitly pass `--probe` does it spawn your configured local `stdio` MCP server commands to run `initialize` and `tools/list` (only run `--probe` on configs you trust).

## License

MIT
