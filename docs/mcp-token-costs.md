# How many tokens do popular MCP servers cost?

Every enabled MCP server sends its tool list (names, descriptions and JSON schemas) and any `initialize` instructions to your agent at the start of every session. This table shows that cost for 23 popular servers, measured live.

**All 23 together come to 201,449 tokens, more than an entire 200k context window.**

Measured on 2026-12-11 with `ctx-burn --probe` (tokenizer `o200k_base`). Tokens = `tools/list` schemas + `initialize` instructions, as the server returned them over stdio.

| # | Server | Package | Tools | Tokens | % of 200k |
| ---: | :--- | :--- | ---: | ---: | ---: |
| 1 | sentry | `@sentry/mcp-server@4.8.0` | 79 | 71,484 | 35.7% |
| 2 | firecrawl | `firecrawl-mcp@3.43.1` | 39 | 41,290 | 20.6% |
| 3 | mongodb | `mongodb-mcp-server@3.5.0` | 27 | 17,986 | 9.0% |
| 4 | notion | `@notionhq/notion-mcp-server@2.6.2` | 24 | 17,500 | 8.8% |
| 5 | desktop-commander | `@wonderwhy-er/desktop-commander@0.3.5` | 25 | 10,323 | 5.2% |
| 6 | chrome-devtools | `chrome-devtools-mcp@1.16.0` | 37 | 8,089 | 4.0% |
| 7 | heroku | `@heroku/mcp-server@1.3.0` | 35 | 7,063 | 3.5% |
| 8 | playwright | `@playwright/mcp@0.0.87` | 25 | 4,717 | 2.4% |
| 9 | github (archived) | `@modelcontextprotocol/server-github@2025.4.8` | 26 | 3,548 | 1.8% |
| 10 | filesystem | `@modelcontextprotocol/server-filesystem@1.0.0` | 14 | 2,881 | 1.4% |
| 11 | memory | `@modelcontextprotocol/server-memory@1.0.0` | 9 | 2,448 | 1.2% |
| 12 | git | `mcp-server-git` (PyPI 2026.12.5) | 14 | 2,256 | 1.1% |
| 13 | everything | `@modelcontextprotocol/server-everything@1.0.0` | 13 | 2,137 | 1.1% |
| 14 | context7 | `@upstash/context7-mcp@4.9.9` | 2 | 1,699 | 0.8% |
| 15 | tavily | `tavily-mcp@0.2.22` | 5 | 1,653 | 0.8% |
| 16 | exa | `exa-mcp-server@3.5.1` | 3 | 1,500 | 0.8% |
| 17 | time | `mcp-server-time` (PyPI 2026.12.5) | 3 | 1,052 | 0.5% |
| 18 | sequential-thinking | `@modelcontextprotocol/server-sequential-thinking@1.0.0` | 1 | 1,004 | 0.5% |
| 19 | figma | `figma-developer-mcp@0.13.2` | 2 | 953 | 0.5% |
| 20 | slack | `@modelcontextprotocol/server-slack@2025.4.25` | 8 | 681 | 0.3% |
| 21 | puppeteer | `@modelcontextprotocol/server-puppeteer@2025.5.12` | 7 | 540 | 0.3% |
| 22 | fetch | `mcp-server-fetch` (PyPI 2026.12.5) | 1 | 326 | 0.2% |
| 23 | brave-search | `@modelcontextprotocol/server-brave-search@0.6.2` | 2 | 319 | 0.2% |

## What this means

- Tool count is a poor guide. Sentry's 79 tools cost 71k tokens, while Puppeteer's 7 tools cost 540. Long descriptions and deep schemas are what add up.
- One heavy server can outweigh all of your rule files. Two of the servers above take more than 20% of a 200k window each.
- If you only use a server in one project, add it to that project's config (`.mcp.json`, `.cursor/mcp.json`) instead of your global one.

## Check your own setup

```bash
npx ctx-burn --probe
```

Your numbers can differ from this table: servers change between versions, some expose different tools depending on your account, flags or enabled toolsets, and some add tools after you sign in.

## How it was measured

- Each server was installed at the version shown (npm `latest`, or PyPI via `uvx`), listed in one `.mcp.json`, and probed with `ctx-burn --no-global --probe --timeout 45000 --json`.
- Servers that need an API key were started with a placeholder key. This is enough for them to answer `initialize` and `tools/list` without calling their API.
- Servers were started with a minimal environment (only `PATH` and `HOME`) so no real credentials were available to them.
- Not included: `@supabase/mcp-server-supabase` and `@stripe/mcp`, which need a real account to list their tools, and the official `github/github-mcp-server`, which ships as a Go binary or Docker image rather than an npm package. The archived npm GitHub server is listed instead.

Found a number that looks wrong, or want a server added? [Open an issue](https://github.com/fournarin/ctx-burn/issues/new/choose).

ctx-burn uses these measurements as its offline estimates when you run it without `--probe`.
