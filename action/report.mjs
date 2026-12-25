// Turns the ctx-burn --json report into a job summary, step outputs and an optional budget check.
import fs from "node:fs";

const jsonPath = process.env.CTX_JSON;
const budgetRaw = (process.env.CTX_BUDGET || "").trim();
const report = JSON.parse(fs.readFileSync(jsonPath, "utf8"));

function parseTokenSize(val) {
  const match = val.match(/^(\d+(?:\.\d+)?)\s*([km])?$/i);
  if (!match) throw new Error(`Invalid budget "${val}" (expected e.g. 20k, 1m or a positive integer)`);
  const unit = match[2]?.toLowerCase();
  const parsed = Math.round(Number(match[1]) * (unit === "m" ? 1_000_000 : unit === "k" ? 1_000 : 1));
  if (!Number.isFinite(parsed) || parsed <= 0) throw new Error(`Invalid budget "${val}" (must be greater than 0)`);
  return parsed;
}

const METHOD = { "live-probe": "measured", benchmark: "estimate from measured table", heuristic: "rough estimate" };
const fmt = (n) => Number(n).toLocaleString("en-US");
const cell = (s) => String(s).replace(/\|/g, "\\|").replace(/[\r\n]+/g, " ");

const total = report.totalTurn0Tokens;
const pct = report.taxPercentage;
const budget = budgetRaw ? parseTokenSize(budgetRaw) : null;
const over = budget !== null && total > budget;

const rows = [
  ...(report.rules || []).map((r) => ({
    kind: /skills\/ \(/.test(r.label) ? "Skill descriptions" : /agents\/ \(/.test(r.label) ? "Subagent descriptions" : "Rule file",
    name: r.label,
    tokens: r.tokens,
    note: r.scope
  })),
  ...(report.mcpServers || []).map((s) => ({
    kind: "MCP server",
    name: s.name,
    tokens: s.tokens,
    note: [s.toolsCount ? `${s.toolsCount} tools` : "", METHOD[s.method] || ""].filter(Boolean).join(", "),
  })),
].sort((a, b) => b.tokens - a.tokens);

const lines = [];
lines.push(`## ctx-burn: ${fmt(total)} tokens before the first prompt`);
lines.push("");
lines.push(`That is **${pct}%** of a ${fmt(report.contextWindow)}-token context window.`);
if (budget !== null) {
  lines.push("");
  lines.push(over ? `:x: Over the budget of ${fmt(budget)} tokens.` : `:white_check_mark: Within the budget of ${fmt(budget)} tokens.`);
}
lines.push("");
if (rows.length) {
  lines.push("| Source | Type | Tokens | Details |");
  lines.push("| --- | --- | ---: | --- |");
  for (const r of rows) lines.push(`| ${cell(r.name)} | ${r.kind} | ${fmt(r.tokens)} | ${cell(r.note)} |`);
} else {
  lines.push("No rule files or MCP servers found.");
}
// ctx-burn 0.4+ reports every lazily loaded source in `deferred`; older versions only had conditionalRules.
const deferredGroups = Array.isArray(report.deferred)
  ? report.deferred
  : report.conditionalRules?.count
    ? [{ label: "Conditional Cursor rules", count: report.conditionalRules.count, deferredTokens: report.conditionalRules.deferredTokens }]
    : [];
if (deferredGroups.length) {
  lines.push("");
  lines.push("Loaded only when used, so not counted above:");
  for (const g of deferredGroups) lines.push(`- ${cell(g.label)}: ${g.count} (${fmt(g.deferredTokens)} tokens)`);
}
lines.push("");
lines.push("<sub>Measured with [ctx-burn](https://github.com/fournarin/ctx-burn).</sub>");

const summary = lines.join("\n") + "\n";
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
else process.stdout.write(summary);

if (process.env.GITHUB_OUTPUT) {
  fs.appendFileSync(process.env.GITHUB_OUTPUT, `tokens=${total}\npercentage=${pct}\njson=${jsonPath}\n`);
}

console.log(`ctx-burn: ${fmt(total)} turn-0 tokens (${pct}% of ${fmt(report.contextWindow)})`);
if (over) {
  console.log(`::error title=ctx-burn budget exceeded::${fmt(total)} turn-0 tokens is over the budget of ${fmt(budget)}`);
  process.exit(1);
}
