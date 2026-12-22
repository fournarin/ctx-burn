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

Every session with Claude Code, Cursor, Copilot or Gemini CLI starts by loading your rule files (`CLAUDE.md`, `AGENTS.md`, `.cursor/rules`) and the tool schemas of every enabled MCP server. One popular MCP server can take over 20% of a 200k window before your first prompt, and you never see it.

`ctx-burn` shows that number per file and per server, offline, for every agent on your machine in one run.

## Why use it

- **Find the heavy server.** Per-server MCP cost, so you know which one to turn off or scope to a project.
- **Measure, don't guess.** `--probe` starts your local stdio MCP servers and counts their real `tools/list` schemas and `initialize` instructions.
- **Counts what actually loads.** Cursor `.mdc` frontmatter is parsed, so glob-scoped rules show as deferred instead of being counted. Skills and subagents load lazily too: the agent sees each one's name and description at the start and reads the rest when it uses it, so ctx-burn counts the descriptions and lists the bodies as deferred. A skill with `disable-model-invocation: true` is deferred whole.
- **One run, every agent.** Claude Code, Codex, Claude Desktop, Cursor, Windsurf, VS Code Copilot, Gemini CLI and Cline.
- **Keep it small in CI.** The GitHub Action posts a per-server table to the job summary and can fail the job when overhead grows past a budget.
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
  notion (24 tools)                   ~17,500 tokens   8.8%  HEAVY
  playwright (25 tools)                ~4,717 tokens   2.4%
  context7 (2 tools)                   ~1,699 tokens   0.8%
────────────────────────────────────────────────────────────────────────
TURN-0 TAX:  ~23,939 tokens (12.0%)   Remaining: 176,061
  ██████░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░  12.0% burned
  ■ Rules (23)   ■ MCP (~23,916)   ░ Free (176,061)

Tip: Disabling notion (.mcp.json) reclaims ~17,500 tokens/session.
```

Numbers marked `~` come from ctx-burn's built-in measurements of popular servers. Add `--probe` to measure your own servers live.

## How heavy are popular MCP servers?

Measured live on 2026-12-11 (`tools/list` schemas + `initialize` instructions, `o200k_base`):

| Server | Tools | Tokens | % of 200k |
| :--- | ---: | ---: | ---: |
| Sentry (`@sentry/mcp-server`) | 79 | 71,484 | 35.7% |
| Firecrawl (`firecrawl-mcp`) | 39 | 41,290 | 20.6% |
| MongoDB (`mongodb-mcp-server`) | 27 | 17,986 | 9.0% |
| Notion (`@notionhq/notion-mcp-server`) | 24 | 17,500 | 8.8% |
| Desktop Commander | 25 | 10,323 | 5.2% |
| Chrome DevTools (`chrome-devtools-mcp`) | 37 | 8,089 | 4.0% |
| Playwright (`@playwright/mcp`) | 25 | 4,717 | 2.4% |
| Context7 (`@upstash/context7-mcp`) | 2 | 1,699 | 0.8% |

All 23 servers we measured add up to 201,449 tokens, more than a whole 200k window. [Full table, versions and method](./docs/mcp-token-costs.md).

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
| Claude Code | `CLAUDE.md`, `CLAUDE.local.md`, `.claude/CLAUDE.md`, `.claude/rules/`, `~/.claude/CLAUDE.md`; skill and subagent descriptions in `.claude/skills/`, `.claude/agents/` and the same under `~/.claude/` | `.mcp.json`, `~/.claude.json` (global and per-project) |
| Codex | `~/.codex/AGENTS.md`, `~/.codex/AGENTS.override.md` (plus shared `AGENTS.md`); skill descriptions in `.agents/skills/` and `~/.codex/skills/` | `.codex/config.toml`, `~/.codex/config.toml` (respects `CODEX_HOME`) |
| Claude Desktop | | `claude_desktop_config.json` |
| Cursor | `.cursor/rules/*.mdc` (frontmatter-aware), `.cursorrules` | `.cursor/mcp.json`, `~/.cursor/mcp.json` |
| Windsurf | `.windsurfrules` | `~/.codeium/windsurf/mcp_config.json` |
| VS Code Copilot | `.github/copilot-instructions.md`, `.github/instructions/**/*.instructions.md` | `.vscode/mcp.json`, user `mcp.json` |
| Gemini CLI | `GEMINI.md` | `.gemini/settings.json`, `~/.gemini/settings.json` |
| Cline | `.clinerules` (file or folder) | |
| Shared | `AGENTS.md`, `AGENTS.override.md` | |

Missing a client or a config path? [Open an issue](https://github.com/fournarin/ctx-burn/issues/new/choose).

## Use it in CI

### GitHub Action

```yaml
- uses: actions/checkout@v4
- uses: fournarin/ctx-burn@v0.3.1
  with:
    budget: 20k   # optional: fail the job above 20k tokens
```

The action writes a table of every rule file and MCP server to the job summary, so a pull request that adds a heavy MCP server shows up in review.

| Input | Default | What it does |
| --- | --- | --- |
| `path` | `.` | Directory to scan |
| `budget` | empty | Fail the step above this many tokens, e.g. `20k` |
| `context` | `200k` | Context window used for the percentage |
| `probe` | `false` | Start stdio MCP servers and measure their real schemas |
| `version` | this release | ctx-burn version from npm |

Outputs: `tokens`, `percentage` and `json` (path to the full report).

### Any other CI

```yaml
- name: Enforce turn-0 context budget
  run: npx --yes ctx-burn --no-global --budget 20k
```

`--no-global` keeps the check to files in the repo, so it gives the same result on every machine. The GitHub Action always runs this way.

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

`--json` returns `totalTurn0Tokens`, `remainingTokens`, `taxPercentage`, `rules`, `conditionalRules`, `deferred` (every source that loads only when used, with its count and tokens) and `mcpServers` (with `toolTokens` and `instructionTokens` when live-probed).

## Contributing

Bug reports, new config paths and MCP registry updates are welcome. See [CONTRIBUTING.md](./CONTRIBUTING.md). If you cut your turn-0 overhead with ctx-burn, a [benchmark report](https://github.com/fournarin/ctx-burn/issues/new?template=benchmark-report.yml) helps others see what to trim.

## License

MIT
