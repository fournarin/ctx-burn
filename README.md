# ctx-burn

**Stop burning context before prompt #1.**

[![npm version](https://img.shields.io/npm/v/ctx-burn.svg)](https://www.npmjs.com/package/ctx-burn)
[![npm downloads](https://img.shields.io/npm/dm/ctx-burn.svg)](https://www.npmjs.com/package/ctx-burn)
[![GitHub stars](https://img.shields.io/github/stars/fournarin/ctx-burn?style=social)](https://github.com/fournarin/ctx-burn/stargazers)
[![CI](https://github.com/fournarin/ctx-burn/actions/workflows/ci.yml/badge.svg)](https://github.com/fournarin/ctx-burn/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://github.com/fournarin/ctx-burn/blob/main/LICENSE)

Run once, see hidden token tax instantly, and protect your context budget forever.

[Run in 10 seconds](#10-second-start) • [Open Benchmark Challenge](#benchmark-challenge-help-this-repo-grow) • [Star the repo](https://github.com/fournarin/ctx-burn)

If you want to support this project in 30 seconds:

1. Star this repo.
2. Share one `ctx-burn --probe` screenshot.
3. Post your before/after benchmark.

![ctx-burn terminal demo gif](https://raw.githubusercontent.com/fournarin/ctx-burn/main/assets/demo.gif)

Most AI coding sessions start with a hidden tax:

- Rule files (`CLAUDE.md`, `.cursor/rules`, `AGENTS.md`, Copilot instructions)
- MCP tool schemas from enabled servers

That can cost **25k-45k+ tokens on turn 0** before your first prompt.

`ctx-burn` audits that cost fast, offline, and across multiple agents in one command.

If this saves your context window, please star the repo so more builders can find it.

## Why People Star This

- Shows a single number for turn-0 context tax in seconds.
- Catches quality-killing bloat before long sessions degrade.
- Works across Claude Code, Cursor, Windsurf, Cline, VS Code Copilot, Gemini CLI, and Claude Desktop.
- Enforces a CI guardrail with `--budget` to prevent silent regressions.
- Supports live MCP probing for real `initialize` instructions + `tools/list` schema size.

## Who Should Use This

- Solo builders using multiple agents and MCP servers.
- AI teams that need stable quality across machines.
- DevRel/tooling teams that want measurable setup diagnostics.
- Security-conscious workflows that prefer local-first tooling.

Detailed examples:

- [Use Cases](./docs/use-cases.md)

## 10-Second Start

```bash
npx ctx-burn
```

Audit another repo:

```bash
npx ctx-burn ./path/to/repo
```

Live-probe stdio MCP servers for precise `tools + inst` counts:

```bash
npx ctx-burn --probe
```

CI budget gate:

```bash
npx ctx-burn --no-global --budget 20k
```

Share-ready benchmark summary:

```bash
npx ctx-burn --probe --share
```

## Real Output You Can Act On

```text
Turn-0 Context Tax (200k window)
  Rules + instructions:         9,842 tokens
  MCP servers:                 17,331 tokens
  Total turn-0 tax:            27,173 tokens (13.59%)

MCP Servers (live stdio JSON-RPC probe)
  postgres (6 tools + 246 inst)           428 tokens   0.2%  live
  plain_mcp (4 tools)                     122 tokens   0.1%  live
```

Decision flow:

1. If total tax is high, reduce always-on rules and global MCP servers.
2. Re-run to confirm reduction.
3. Add `--budget` in CI to lock in improvements.

## Benchmark Challenge (Help This Repo Grow)

Want to help this project reach 16+ stars fast?

1. Run `npx ctx-burn --probe` on your setup.
2. Optimize your rules or MCP config.
3. Run it again and share before/after numbers.

Open a benchmark report here:

- [Benchmark report template](./.github/ISSUE_TEMPLATE/benchmark-report.yml)

Your report gives other developers confidence that this works in real projects.

## Share in 30 Seconds

Use one of these quick links after you run `ctx-burn` once:

First, generate a compact summary you can paste:

```bash
npx ctx-burn --probe --share
```

- [Share on X](https://twitter.com/intent/tweet?text=I%20just%20audited%20turn-0%20context%20tax%20for%20my%20AI%20coding%20setup%20with%20ctx-burn.%20Useful%20if%20you%20use%20Cursor%2FClaude%2FCopilot%2FGemini.%20%23mcp%20%23aiagents&url=https%3A%2F%2Fgithub.com%2Ffournarin%2Fctx-burn)
- [Share on LinkedIn](https://www.linkedin.com/sharing/share-offsite/?url=https%3A%2F%2Fgithub.com%2Ffournarin%2Fctx-burn)
- [Post to Reddit (draft title)](https://www.reddit.com/submit?url=https%3A%2F%2Fgithub.com%2Ffournarin%2Fctx-burn&title=CLI%20to%20audit%20turn-0%20context%20tax%20for%20AI%20coding%20agents)

Want ready-to-paste post copy?

- [Launch Kit](./docs/launch-kit.md)
- [Social Posts (TH/EN)](./docs/social-posts.md)
- [48-Hour Release Kit](./docs/release-kit.md)
- [Community Playbook](./docs/community-playbook.md)

## What Gets Counted

- Instruction and rule files, recursively and symlink-safe.
- Conditional `.cursor/rules/*.mdc` parsing (deferred rules are separated instead of over-counted).
- MCP config files across local + global locations for major agent ecosystems.
- Optional live stdio probing (`--probe`) for actual `initialize` instructions and live tool schemas.

## Accuracy Model

- Rule and instruction files are tokenized with `o200k_base` using `gpt-tokenizer`.
- Unprobed MCP servers use offline registry estimates or heuristics and are shown with `~`.
- `--probe` switches stdio servers to live JSON-RPC `initialize` + `tools/list` measurement.
- For non-GPT tokenizers (for example Claude/Gemini), treat values as an operational baseline with normal model variance.

## Use It In CI (Prevent Regressions)

```yaml
- name: Enforce turn-0 context budget
  run: npx --yes ctx-burn --no-global --budget 20k
```

## CLI Options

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

## JSON Mode (For Tooling)

```bash
npx ctx-burn --probe --json
```

Returns fields like:

- `totalTurn0Tokens`
- `remainingTokens`
- `taxPercentage`
- `rules`
- `conditionalRules`
- `mcpServers` (including `toolTokens` and `instructionTokens` when live-probed)

## Launch Kit

For copy/paste social posts, release checklist, and community launch steps:

- [Launch Kit](./docs/launch-kit.md)
- [Social Posts (TH/EN)](./docs/social-posts.md)
- [48-Hour Release Kit](./docs/release-kit.md)
- [Community Playbook](./docs/community-playbook.md)
- [Use Cases](./docs/use-cases.md)
- [Contributing Guide](./CONTRIBUTING.md)

## Privacy and Security

Default mode is fully offline and telemetry-free.

- No file contents leave your machine.
- No API keys or env vars are uploaded.
- `--probe` only runs configured local stdio MCP commands (`initialize` + `tools/list`).

Run `--probe` only with MCP configs you trust.

## License

MIT
