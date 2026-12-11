# Contributing to ctx-burn

Thanks for helping improve ctx-burn.

## Ways to Help

1. Open a bug report with the output and your environment.
2. Ask for a missing agent or config path, with where the file lives on each OS.
3. Add or correct MCP servers in the built-in registry (`src/mcp-registry.ts`).
4. Share a benchmark report: your turn-0 numbers before and after trimming.
5. Improve docs or examples.

## Development Setup

1. Install dependencies:

   npm ci

2. Build:

   npm run build

3. Run tests:

   npm test

## Pull Request Guidelines

- Keep changes focused and small.
- Include tests for behavior changes.
- Update README or docs for user-facing changes.
- Ensure CI is green.

## Community Templates

- Bug report: .github/ISSUE_TEMPLATE/bug-report.yml
- New agent, config path or feature: .github/ISSUE_TEMPLATE/feature-request.yml
- Benchmark report: .github/ISSUE_TEMPLATE/benchmark-report.yml
- Success story: .github/ISSUE_TEMPLATE/success-story.yml

## Code of Conduct

Please be respectful and constructive in all interactions.
