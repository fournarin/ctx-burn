# Launch Kit for ctx-burn

Use this file to promote ctx-burn consistently and convert views into stars.

## Goal

Reach 16+ GitHub stars with repeatable proof-based promotion.

## Positioning

- Problem: hidden turn-0 token tax hurts quality, latency, and limits.
- Promise: measure context tax in seconds before prompt #1.
- Trust signal: works across major agent ecosystems and supports CI budgets.

## 7-Day Execution Plan

1. Day 1: Publish release post with GIF and one real output snippet.
2. Day 2: Share a short tip about `--budget` in CI.
3. Day 3: Post a benchmark comparison (before/after).
4. Day 4: Post a thread showing cross-agent config coverage.
5. Day 5: Ask users for benchmark reports using issue template.
6. Day 6: Repost strongest benchmark with credit.
7. Day 7: Publish recap with best numbers and lessons.

## Post Templates

### X / Twitter (short)

I found a hidden token leak in AI coding workflows.

ctx-burn audits turn-0 context tax from rule files + MCP schemas before prompt #1.

```bash
npx ctx-burn --probe
```

If you use Cursor / Claude / Copilot / Gemini, check your setup once.

Repo: https://github.com/fournarin/ctx-burn

### LinkedIn

Most AI coding sessions start with a hidden token tax.

I have been using ctx-burn to audit how many tokens are consumed before the first prompt by rule files and MCP tool schemas.

What I like:
- quick CLI workflow
- offline by default
- CI budget support to prevent regressions

Quick run:

```bash
npx ctx-burn --probe
```

If this saves your context window, consider starring the repo:
https://github.com/fournarin/ctx-burn

### Reddit (dev tools)

Title:
I built a CLI that audits turn-0 context tax for AI coding agents (MCP + rules)

Body:
I kept seeing reasoning quality drop in long agent sessions and traced it back to heavy turn-0 instructions and MCP schemas.

I made a small CLI called ctx-burn to measure this quickly:

```bash
npx ctx-burn --probe
```

It scans rule files and MCP configs, and can enforce a budget in CI.

Would love feedback and benchmark reports from real setups:
https://github.com/fournarin/ctx-burn

## GIF + Output Pairing

When posting, always include:

1. The demo GIF from assets/demo.gif
2. One real terminal output block
3. One clear CTA: "Star if useful"

## Community Loop

1. Ask users to post benchmark reports.
2. Reply quickly and thank contributors by name.
3. Add top reports to README when verified.
4. Re-share every improvement as a mini update.

## Conversion Checklist

- README opens with GIF and 10-second command.
- NPM metadata is searchable (description + keywords).
- At least one weekly benchmark post is published.
- Every post includes repo link and a star CTA.
