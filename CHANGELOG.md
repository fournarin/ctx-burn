# Changelog

All notable changes to `ctx-burn` are documented in this file.

## [Unreleased]

- Count skills and subagents the way the agents load them: the name and description of each skill in `.claude/skills/`, `~/.claude/skills/`, `.agents/skills/` and `~/.codex/skills/`, and of each subagent in `.claude/agents/` and `~/.claude/agents/`, count towards turn 0; the rest of each file is listed as deferred. Skills with `disable-model-invocation: true` are deferred whole.
- `--json` adds `deferred`, a list of every source that loads only when used (conditional Cursor rules, skill and subagent bodies). `conditionalRules` stays for existing scripts.
- The GitHub Action labels skill and subagent rows and lists every deferred source under the table.

## [0.3.1] - 2026-12-11

- GitHub Action only: shorter `action.yml` description so it can be listed in GitHub Marketplace. The npm package is unchanged and the action still runs `ctx-burn@0.3.0`.

## [0.3.0] - 2026-12-11

- Add a GitHub Action (`uses: fournarin/ctx-burn@v0.3.0`): writes a per-source token table to the job summary, exposes `tokens` and `percentage` outputs, and can fail the job over a `budget`

## [0.2.0] - 2026-12-11

- Add OpenAI Codex support: MCP servers from `.codex/config.toml` and `~/.codex/config.toml` (respects `CODEX_HOME`, skips `enabled = false`), plus global `~/.codex/AGENTS.md` and `AGENTS.override.md`
- Built-in TOML reader for Codex config, no new dependencies
- Replace offline MCP estimates with live measurements of 23 popular servers (Sentry, Firecrawl, MongoDB, Notion, Playwright, Chrome DevTools, Context7 and more); several earlier estimates were off by 2x or more
- Add `docs/mcp-token-costs.md` with the full measured table, versions and method

## [0.1.2] - 2026-12-10

- Capture and tokenize MCP server `instructions` returned in the JSON-RPC `initialize` handshake during `--probe`
- Display per-server `tools + inst` breakdown in the CLI report while keeping 72-column alignment
- Add `toolTokens` and `instructionTokens` fields to `--json` output while keeping combined `tokens` for sorting and `--budget` enforcement

## [0.1.1] - 2026-12-09

- Full Windows, macOS, and Linux support (CI matrix across Node 20 and 22)
- Safe Windows `--probe` execution without `shell: true` and reliable process-tree teardown
- Added scanners for `AGENTS.override.md`, `.clinerules`, `.github/instructions/**/*.instructions.md`, and Gemini CLI (`GEMINI.md`, `settings.json`)
- Added `FORCE_COLOR` support and improved resilience for broken symlinks and empty/comment-only JSONC files

## [0.1.0] - 2026-12-09

- Initial release of `ctx-burn` (`o200k_base` rule/instruction tokenizer, `.cursor/rules/*.mdc` frontmatter parsing, multi-agent MCP config scanner, `--probe`, `--budget`, and `--json`)
