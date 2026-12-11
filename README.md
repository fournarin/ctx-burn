# ctx-burn

**See how many tokens your AI coding agent loads before you type anything.**

[![npm version](https://img.shields.io/npm/v/ctx-burn.svg)](https://www.npmjs.com/package/ctx-burn)
[![npm downloads](https://img.shields.io/npm/dm/ctx-burn.svg)](https://www.npmjs.com/package/ctx-burn)
[![CI](https://github.com/fournarin/ctx-burn/actions/workflows/ci.yml/badge.svg)](https://github.com/fournarin/ctx-burn/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://github.com/fournarin/ctx-burn/blob/main/LICENSE)

```bash
npx ctx-burn
```

![ctx-burn terminal demo](https://raw.githubusercontent.com/fournarin/ctx-burn/main/assets/demo.gif)

Every session with Claude Code, Cursor, Copilot or Gemini CLI starts by loading your rule files (`CLAUDE.md`, `AGENTS.md`, `.cursor/rules`) and the tool schemas of every enabled MCP server. A few popular MCP servers can take 15-20% of a 200k window before your first prompt, and you never see it.

`ctx-burn` shows that number per file and per server, offline, for every agent on your machine in one run.

## Why use it

- **Find the heavy server.** Per-server MCP cost, so you know which one to turn off or scope to a project.
- **Measure, don't guess.** `--probe` starts your local stdio MCP servers and counts their real `tools/list` schemas and `initialize` instructions.
- **Counts what actually loads.** Cursor `.mdc` frontmatter is parsed, so glob-scoped rules show as deferred instead of being counted.
- **One run, every agent.** Claude Code, Codex, Claude Desktop, Cursor, Windsurf, VS Code Copilot, Gemini CLI and Cline.
- **Keep it small in CI.** `--budget 20k` exits 1 when project-level overhead grows past a limit.
- **Private by default.** No network calls, no telemetry, one runtime dependency.

## Example output

```text
$ npx ctx-burn --no-global

ctx-burn · Turn-0 Context Audit (200k window)                      HIGH
────────────────────────────────────────────────────────────────────────
Rules & Instructions (exact tokenizer count)
  .cursor/rules/ (1 file)                  12 tokens   0.0%
  CLAUDE.md                                11 tokens   0.0%
  .cursor/rules/ (conditional)             1 skipped  (11 deferred)

MCP Servers (registry est.; pass --probe for live)
  github (42 tools)                   ~16,420 tokens   8.2%  HEAVY
  playwright (24 tools)                ~9,810 tokens   4.9%  HEAVY
────────────────────────────────────────────────────────────────────────
TURN-0 TAX:  ~26,253 tokens (13.1%)   Remaining: 173,747
  ███████░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░  13.1% burned
  ■ Rules (23)   ■ MCP (~26,230)   ░ Free (173,747)

Tip: Disabling github (.mcp.json) reclaims ~16,420 tokens/session.
```

Numbers marked `~` are registry estimates. Add `--probe` to replace them with live counts.

## Usage

```bash
npx ctx-burn                      # current project + your global configs
npx ctx-burn ./path/to/repo       # another project
npx ctx-burn --probe              # live-count local stdio MCP servers
npx ctx-burn --no-global --budget 20k   # CI gate: exit 1 above 20k tokens
npx ctx-burn --json               # machine-readable output
npx ctx-burn --probe --share      # short text summary to paste in an issue or post
```

Or install it: `npm install -g ctx-burn`. Requires Node 18+. Works on macOS, Linux and Windows.

## What gets scanned

| Agent | Rule and instruction files | MCP configs |
| :--- | :--- | :--- |
| Claude Code | `CLAUDE.md`, `CLAUDE.local.md`, `.claude/CLAUDE.md`, `.claude/rules/`, `~/.claude/CLAUDE.md` | `.mcp.json`, `~/.claude.json` (global and per-project) |
| Codex | `~/.codex/AGENTS.md`, `~/.codex/AGENTS.override.md` (plus shared `AGENTS.md`) | `.codex/config.toml`, `~/.codex/config.toml` (respects `CODEX_HOME`) |
| Claude Desktop | | `claude_desktop_config.json` |
| Cursor | `.cursor/rules/*.mdc` (frontmatter-aware), `.cursorrules` | `.cursor/mcp.json`, `~/.cursor/mcp.json` |
| Windsurf | `.windsurfrules` | `~/.codeium/windsurf/mcp_config.json` |
| VS Code Copilot | `.github/copilot-instructions.md`, `.github/instructions/**/*.instructions.md` | `.vscode/mcp.json`, user `mcp.json` |
| Gemini CLI | `GEMINI.md` | `.gemini/settings.json`, `~/.gemini/settings.json` |
| Cline | `.clinerules` (file or folder) | |
| Shared | `AGENTS.md`, `AGENTS.override.md` | |

Missing a client or a config path? [Open an issue](https://github.com/fournarin/ctx-burn/issues/new/choose).

## Use it in CI

```yaml
- name: Enforce turn-0 context budget
  run: npx --yes ctx-burn --no-global --budget 20k
```

`--no-global` keeps the check to files in the repo, so it gives the same result on every machine.

## FAQ

**How is this different from `/context` in Claude Code?**
`/context` shows one agent's usage inside a running session. `ctx-burn` checks every agent's config before you open a session, breaks MCP cost down per server, and can fail a CI job.

**How accurate are the numbers?**
Rule files are tokenized with `o200k_base` via `gpt-tokenizer`. That's exact for GPT models and typically within 5-10% for Claude and Gemini. Unprobed MCP servers use a built-in registry or a heuristic and are marked `~`. With `--probe`, stdio servers are measured live over JSON-RPC (`initialize` + `tools/list`).

**Does it send anything anywhere?**
No. File contents, keys and env vars stay on your machine. `--probe` only starts the local stdio commands already in your MCP configs, so use it only with configs you trust.

## CLI options

| Flag | Description | Default |
| :--- | :--- | :--- |
| `[dir]` | Target repository directory to audit | `.` (cwd) |
| `-p, --probe` | Probe stdio MCP servers and measure live `initialize` + `tools/list` | `false` |
| `-t, --timeout <ms>` | Live probe timeout per MCP server in milliseconds | `6000` |
| `-c, --context <size>` | Context window size (for example `128k`, `200k`, `1m`) | `200k` |
| `-b, --budget <size>` | Exit `1` when turn-0 tokens exceed budget | — |
| `--no-global` | Scan only project-local sources | `false` |
| `--share` | Output compact benchmark summary for sharing | `false` |
| `-j, --json` | Output machine-readable JSON | `false` |
| `-h, --help` | Show help | — |
| `-v, --version` | Show version | — |

Respects `NO_COLOR` and `FORCE_COLOR`, and disables ANSI when output is non-TTY.

`--json` returns `totalTurn0Tokens`, `remainingTokens`, `taxPercentage`, `rules`, `conditionalRules` and `mcpServers` (with `toolTokens` and `instructionTokens` when live-probed).

## Contributing

Bug reports, new config paths and MCP registry updates are welcome. See [CONTRIBUTING.md](./CONTRIBUTING.md). If you cut your turn-0 overhead with ctx-burn, a [benchmark report](https://github.com/fournarin/ctx-burn/issues/new?template=benchmark-report.yml) helps others see what to trim.

## License

MIT
