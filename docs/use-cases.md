# Use Cases

Who benefits most from ctx-burn and what outcome they get.

## Solo Builder

- Situation: many MCP servers enabled, long sessions feel slower.
- Move: run `npx ctx-burn --probe` once and trim heavy always-on sources.
- Outcome: faster sessions and more room for real task context.

## AI Engineering Team

- Situation: inconsistent quality between developers due to different local setups.
- Move: define a context budget and enforce with CI.
- Outcome: predictable baseline across team machines.

Commands:

```bash
npx ctx-burn --no-global --budget 20k
```

## DevRel / Tooling Team

- Situation: users report "agent quality feels random" without a clear metric.
- Move: ask users for turn-0 benchmark before/after.
- Outcome: measurable proof and better issue triage.

Use templates:

- Benchmark report: .github/ISSUE_TEMPLATE/benchmark-report.yml
- Success story: .github/ISSUE_TEMPLATE/success-story.yml

## Security-Conscious Environment

- Situation: policy requires local-first tooling.
- Move: use default offline mode and only enable `--probe` for trusted configs.
- Outcome: insight without sending data off-machine.

## Recommended First Run Checklist

1. Run `npx ctx-burn`.
2. If MCP-heavy, run `npx ctx-burn --probe`.
3. Reduce high-cost global rules/servers.
4. Re-run and confirm reduction.
5. Add CI budget guardrail.
