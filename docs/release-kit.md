# Release Kit (48-Hour Star Sprint)

Use this checklist to maximize discovery and star conversion in the first 48 hours after update.

## Hour 0: Publish

1. Push changes and publish npm update if needed.
2. Add a GitHub Release with concise notes.
3. Post on X and LinkedIn using templates in docs/social-posts.md.

## Hour 2: Engage

1. Reply to every comment quickly.
2. Ask early users to share benchmark report or success story.
3. Pin strongest social post.

## Hour 8: Proof

1. Publish one before/after benchmark screenshot.
2. Link benchmark issue template.
3. Repost with one-line insight.

## Hour 24: Round 2

1. Post a short "what we learned" update.
2. Mention CI budget guardrail command.
3. Ask for one specific feedback question.

## Hour 48: Recap

1. Publish recap thread/post with best benchmark.
2. Thank contributors by name.
3. Invite more reports and feature requests.

## Suggested GitHub Release Notes

Title:
ctx-burn: conversion and community update

Body:
- README upgraded with stronger quick-start and sharing flow
- Added benchmark and success-story issue templates
- Added launch and release kits for repeatable community growth
- Added sponsor metadata and contribution guide

Quick run:

```bash
npx ctx-burn --probe
```

CI gate:

```bash
npx ctx-burn --no-global --budget 20k
```

## Suggested Pinned Comment (GitHub/X/LinkedIn)

If ctx-burn saved your context window, three fast ways to help:
1) Star the repo
2) Share one screenshot of `ctx-burn --probe`
3) Submit a benchmark report with before/after numbers

Repo: https://github.com/fournarin/ctx-burn
