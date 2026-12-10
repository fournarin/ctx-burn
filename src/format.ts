import { ConditionalRuleSummary, RuleItem } from "./scanner.js";
import { McpAuditResult } from "./mcp-registry.js";

export const REPORT_WIDTH = 72;

export interface Palette {
  reset: string;
  bold: string;
  dim: string;
  red: string;
  yellow: string;
  green: string;
  cyan: string;
  bgRed: string;
  bgYellow: string;
  bgGreen: string;
  bgDim: string;
}

export interface AuditReportData {
  contextWindow: number;
  liveProbe: boolean;
  includeGlobal: boolean;
  rules: RuleItem[];
  conditionalRules: ConditionalRuleSummary;
  mcps: McpAuditResult[];
}

export function createPalette(isTty: boolean | undefined): Palette {
  const noColor = Boolean(process.env.NO_COLOR && process.env.NO_COLOR.length > 0);
  const forceEnv = process.env.FORCE_COLOR;
  const forceDisable = forceEnv === "0" || forceEnv?.toLowerCase() === "false";
  const forceEnable = Boolean(forceEnv && forceEnv.length > 0 && !forceDisable);
  if (noColor || forceDisable || (!isTty && !forceEnable)) {
    return {
      reset: "",
      bold: "",
      dim: "",
      red: "",
      yellow: "",
      green: "",
      cyan: "",
      bgRed: "",
      bgYellow: "",
      bgGreen: "",
      bgDim: ""
    };
  }
  return {
    reset: "\x1b[0m",
    bold: "\x1b[1m",
    dim: "\x1b[2m",
    red: "\x1b[31m",
    yellow: "\x1b[33m",
    green: "\x1b[32m",
    cyan: "\x1b[36m",
    bgRed: "\x1b[41m\x1b[37m\x1b[1m",
    bgYellow: "\x1b[43m\x1b[30m\x1b[1m",
    bgGreen: "\x1b[42m\x1b[30m\x1b[1m",
    bgDim: "\x1b[100m\x1b[37m\x1b[1m"
  };
}

export function fmtNum(n: number): string {
  return n.toLocaleString("en-US");
}

function fitColumn(text: string, width: number): string {
  if (width <= 0) return "";
  if (text.length > width) {
    return width <= 3 ? text.slice(0, width) : text.slice(0, width - 3) + "...";
  }
  return text.padEnd(width);
}

function fitServerLabel(
  name: string,
  toolsCount: number,
  width: number,
  instructionTokens?: number
): string {
  const suffixes =
    typeof instructionTokens === "number" && instructionTokens > 0
      ? [
          ` (${toolsCount} tools + ${fmtNum(instructionTokens)} inst)`,
          ` (${toolsCount}t + ${fmtNum(instructionTokens)} inst)`
        ]
      : [` (${toolsCount} tools)`];
  const hasInst = suffixes.length > 1;

  for (let i = 0; i < suffixes.length; i++) {
    const suffix = suffixes[i];
    const full = `${name}${suffix}`;
    if (full.length <= width) return full.padEnd(width);
    const minNameChars = hasInst && i === 0 ? 4 : 2;
    if (width >= suffix.length + minNameChars + 3) {
      const maxNameLen = width - suffix.length - 3;
      return `${name.slice(0, maxNameLen)}...${suffix}`;
    }
  }

  return fitColumn(`${name}${suffixes[suffixes.length - 1]}`, width);
}

function getStatusBadge(ratio: number, c: Palette): { label: string; styled: string; color: string } {
  if (ratio >= 0.15) return { label: " CRITICAL ", styled: `${c.bgRed} CRITICAL ${c.reset}`, color: c.red };
  if (ratio >= 0.10) return { label: " HIGH ", styled: `${c.bgYellow} HIGH ${c.reset}`, color: c.yellow };
  if (ratio >= 0.05) return { label: " MODERATE ", styled: `${c.bgYellow} MODERATE ${c.reset}`, color: c.yellow };
  return { label: " LEAN ", styled: `${c.bgGreen} LEAN ${c.reset}`, color: c.green };
}

function renderStackedBar(rulesRatio: number, mcpRatio: number, mcpColor: string, c: Palette, barWidth = 44): string {
  const rulesCells = rulesRatio > 0 ? Math.max(1, Math.round(rulesRatio * barWidth)) : 0;
  const mcpCells = mcpRatio > 0 ? Math.max(1, Math.round(mcpRatio * barWidth)) : 0;
  const clampedRules = Math.min(barWidth, rulesCells);
  const clampedMcp = Math.min(barWidth - clampedRules, mcpCells);
  const freeCells = Math.max(0, barWidth - clampedRules - clampedMcp);

  return `${c.cyan}${"█".repeat(clampedRules)}${mcpColor}${"█".repeat(clampedMcp)}${c.dim}${"░".repeat(freeCells)}${c.reset}`;
}

export function formatHelp(c: Palette): string {
  return `
${c.bold}ctx-burn${c.reset} — Audit the turn-0 context window tax of your AI coding agents

${c.bold}Usage:${c.reset}
  npx ctx-burn [dir] [options]

${c.bold}Options:${c.reset}
  -p, --probe           Spawn stdio MCP servers and measure live tools/list schemas
  -t, --timeout <ms>    Live probe timeout per server in ms (default: 6000)
  -c, --context <size>  Model context window size, e.g. 128k, 200k, 1m (default: 200k)
  -b, --budget <size>   Exit with code 1 if turn-0 tokens exceed budget (for CI)
      --no-global       Scan only project-local rules and MCP configs
      --share           Output a compact share-ready benchmark summary
  -j, --json            Output machine-readable JSON
  -h, --help            Show this help message
  -v, --version         Show version

${c.dim}Tokenizer: o200k_base BPE (exact for GPT; close est. for Claude/Gemini).${c.reset}
`;
}

export function formatShareReport(data: AuditReportData): string {
  const { contextWindow, rules, mcps } = data;

  const rulesTokens = rules.reduce((sum, r) => sum + r.tokens, 0);
  const mcpTokens = mcps.reduce((sum, m) => sum + m.tokens, 0);
  const totalTokens = rulesTokens + mcpTokens;
  const remainingTokens = Math.max(0, contextWindow - totalTokens);
  const totalRatio = totalTokens / contextWindow;
  const hasEstimatedMcp = mcps.some((m) => m.method !== "live-probe");
  const totalPrefix = hasEstimatedMcp ? "~" : "";
  const mcpPrefix = hasEstimatedMcp ? "~" : "";

  const topMcp = mcps.slice(0, 3);
  const topRules = rules.slice(0, 2);

  const lines: string[] = [
    "ctx-burn benchmark",
    `- Context window: ${fmtNum(contextWindow)} tokens`,
    `- Turn-0 tax: ${totalPrefix}${fmtNum(totalTokens)} tokens (${(totalRatio * 100).toFixed(1)}%)`,
    `- Remaining context: ${fmtNum(remainingTokens)} tokens`,
    `- Rules: ${fmtNum(rulesTokens)} tokens`,
    `- MCP: ${mcpPrefix}${fmtNum(mcpTokens)} tokens`
  ];

  if (topMcp.length > 0) {
    lines.push("- Top MCP sources:");
    for (const m of topMcp) {
      const prefix = m.method === "live-probe" ? "" : "~";
      const pct = ((m.tokens / contextWindow) * 100).toFixed(1);
      lines.push(`  - ${m.name}: ${prefix}${fmtNum(m.tokens)} (${pct}%)`);
    }
  }

  if (topRules.length > 0) {
    lines.push("- Top rule files:");
    for (const r of topRules) {
      const pct = ((r.tokens / contextWindow) * 100).toFixed(1);
      lines.push(`  - ${r.label}: ${fmtNum(r.tokens)} (${pct}%)`);
    }
  }

  lines.push("", "Run it:", "npx ctx-burn --probe", "", "Repo: https://github.com/fournarin/ctx-burn");
  return lines.join("\n");
}

function formatEmptyState(data: AuditReportData, c: Palette): string {
  const windowK = Number((data.contextWindow / 1000).toFixed(2));
  const titleText = `ctx-burn · Turn-0 Context Audit (${fmtNum(windowK)}k window)`;
  const badgeLabel = " EMPTY ";
  const badgeStyled = `${c.bgDim}${badgeLabel}${c.reset}`;
  const padTitle = Math.max(1, REPORT_WIDTH - titleText.length - badgeLabel.length);

  const lines: string[] = [
    "",
    `${c.bold}${titleText}${c.reset}${" ".repeat(padTitle)}${badgeStyled}`,
    `${c.dim}${"─".repeat(REPORT_WIDTH)}${c.reset}`,
    `No AI agent rule files or MCP configs detected in this directory.`,
    "",
    `  ${c.dim}Rules checked:${c.reset}  CLAUDE.md, AGENTS.md, AGENTS.override.md, GEMINI.md,`,
    `                  .clinerules, .cursor/rules/, .claude/rules/,`,
    `                  .github/instructions/*.instructions.md`,
    `  ${c.dim}MCPs checked:${c.reset}   .mcp.json, .cursor/mcp.json, .vscode/mcp.json,`,
    `                  .gemini/settings.json`
  ];

  if (data.includeGlobal) {
    lines.push(`                  ~/.claude.json, ~/.cursor/mcp.json, claude_desktop,`);
    lines.push(`                  ~/.gemini/settings.json, Code/User/mcp.json`);
  } else {
    lines.push(`  ${c.dim}Scope:${c.reset}          --no-global active (user-wide configs skipped)`);
  }

  lines.push("");
  return lines.join("\n");
}

function buildMcpTags(m: McpAuditResult, c: Palette): Array<{ plain: string; styled: string }> {
  const tags: Array<{ plain: string; styled: string }> = [];

  if (m.method === "live-probe") {
    tags.push({ plain: "live", styled: `${c.green}live${c.reset}` });
  } else if (m.probeStatus === "remote") {
    tags.push({ plain: "remote", styled: `${c.dim}remote${c.reset}` });
  } else if (m.probeStatus === "timeout") {
    tags.push({ plain: "timeout", styled: `${c.yellow}timeout${c.reset}` });
  } else if (m.probeStatus === "error") {
    tags.push({ plain: "est", styled: `${c.dim}est${c.reset}` });
  } else if (m.method === "heuristic") {
    tags.push({ plain: "avg", styled: `${c.dim}avg${c.reset}` });
  }

  if (m.scope === "global") {
    tags.push({ plain: "global", styled: `${c.yellow}global${c.reset}` });
  }
  if (m.tokens >= 6000) {
    tags.push({ plain: "HEAVY", styled: `${c.red}${c.bold}HEAVY${c.reset}` });
  }

  return tags;
}

function buildTipLine(data: AuditReportData, rulesTokens: number, c: Palette): string | null {
  const { rules, mcps } = data;
  const heavyGlobal = mcps.filter((m) => m.scope === "global" && m.tokens >= 5000);

  if (heavyGlobal.length > 0) {
    const saved = heavyGlobal.reduce((s, m) => s + m.tokens, 0);
    const tipPrefix = heavyGlobal.some((m) => m.method !== "live-probe") ? "~" : "";
    const tokStr = `${tipPrefix}${fmtNum(saved)}`;
    const countLabel = `${heavyGlobal.length} global MCP${heavyGlobal.length > 1 ? "s" : ""}`;
    const fullPlain = `Tip: Scoping ${countLabel} to per-project reclaims ${tokStr} tokens/session.`;
    if (fullPlain.length <= REPORT_WIDTH) {
      return `${c.yellow}Tip:${c.reset} Scoping ${c.bold}${countLabel}${c.reset} to per-project reclaims ${tokStr} tokens/session.`;
    }
    return `${c.yellow}Tip:${c.reset} Scoping ${c.bold}${countLabel}${c.reset} per-project reclaims ${tokStr} tokens.`;
  }

  if (mcps.length > 0 && mcps[0].tokens >= 5000) {
    const top = mcps[0];
    const tipPrefix = top.method !== "live-probe" ? "~" : "";
    const tokStr = `${tipPrefix}${fmtNum(top.tokens)}`;
    const fullPlain = `Tip: Disabling ${top.name} (${top.source}) reclaims ${tokStr} tokens/session.`;
    if (fullPlain.length <= REPORT_WIDTH) {
      return `${c.yellow}Tip:${c.reset} Disabling ${c.bold}${top.name}${c.reset} (${top.source}) reclaims ${tokStr} tokens/session.`;
    }
    const shortUnitPlain = `Tip: Disabling ${top.name} (${top.source}) reclaims ${tokStr} tokens.`;
    if (shortUnitPlain.length <= REPORT_WIDTH) {
      return `${c.yellow}Tip:${c.reset} Disabling ${c.bold}${top.name}${c.reset} (${top.source}) reclaims ${tokStr} tokens.`;
    }
    const noSourcePlain = `Tip: Disabling ${top.name} reclaims ${tokStr} tokens/session.`;
    if (noSourcePlain.length <= REPORT_WIDTH) {
      return `${c.yellow}Tip:${c.reset} Disabling ${c.bold}${top.name}${c.reset} reclaims ${tokStr} tokens/session.`;
    }
    const maxName = Math.max(8, REPORT_WIDTH - `Tip: Disabling  reclaims ${tokStr} tokens.`.length);
    const safeName = top.name.length > maxName ? `${top.name.slice(0, maxName - 3)}...` : top.name;
    return `${c.yellow}Tip:${c.reset} Disabling ${c.bold}${safeName}${c.reset} reclaims ${tokStr} tokens.`;
  }

  if (rulesTokens > 3000 && rules.length > 0) {
    const topRule = rules[0];
    const tokStr = fmtNum(topRule.tokens);
    const suffix = ` (${tokStr} tok) into glob-scoped rules.`;
    const prefixPlain = "Tip: Move parts of ";
    const maxLabel = Math.max(8, REPORT_WIDTH - prefixPlain.length - suffix.length);
    const safeLabel = topRule.label.length > maxLabel ? `${topRule.label.slice(0, maxLabel - 3)}...` : topRule.label;
    return `${c.yellow}Tip:${c.reset} Move parts of ${c.bold}${safeLabel}${c.reset}${suffix}`;
  }

  return null;
}

/** Render the 72-column aligned terminal audit report. */
export function formatReport(data: AuditReportData, c: Palette): string {
  const { contextWindow, liveProbe, rules, conditionalRules, mcps } = data;

  if (rules.length === 0 && mcps.length === 0 && conditionalRules.count === 0) {
    return formatEmptyState(data, c);
  }

  const rulesTokens = rules.reduce((sum, r) => sum + r.tokens, 0);
  const mcpTokens = mcps.reduce((sum, m) => sum + m.tokens, 0);
  const totalTokens = rulesTokens + mcpTokens;
  const remainingTokens = Math.max(0, contextWindow - totalTokens);
  const totalRatio = totalTokens / contextWindow;
  const hasEstimatedMcp = mcps.some((m) => m.method !== "live-probe");

  const status = getStatusBadge(totalRatio, c);
  const windowK = Number((contextWindow / 1000).toFixed(2));
  const titleText = `ctx-burn · Turn-0 Context Audit (${fmtNum(windowK)}k window)`;
  const padTitle = Math.max(1, REPORT_WIDTH - titleText.length - status.label.length);

  const lines: string[] = [
    "",
    `${c.bold}${titleText}${c.reset}${" ".repeat(padTitle)}${status.styled}`,
    `${c.dim}${"─".repeat(REPORT_WIDTH)}${c.reset}`,
    `${c.bold}${c.cyan}Rules & Instructions${c.reset} ${c.dim}(exact tokenizer count)${c.reset}`
  ];

  if (rules.length === 0 && conditionalRules.count === 0) {
    lines.push(`  ${c.dim}No instruction files found (CLAUDE.md, AGENTS.md, .cursor/rules)${c.reset}`);
  } else {
    for (const r of rules) {
      const tokStr = fmtNum(r.tokens).padStart(8);
      const pct = `${((r.tokens / contextWindow) * 100).toFixed(1)}%`.padStart(5);
      const scopePlain = r.scope === "global" ? " global" : "";
      const scopeStyled = r.scope === "global" ? ` ${c.yellow}global${c.reset}` : "";
      const rightWidth = 1 + tokStr.length + 9 + pct.length + scopePlain.length;
      const labelWidth = Math.max(16, Math.min(34, REPORT_WIDTH - 2 - rightWidth));
      lines.push(
        `  ${fitColumn(r.label, labelWidth)} ${tokStr} tokens  ${c.dim}${pct}${c.reset}${scopeStyled}`
      );
    }

    if (conditionalRules.count > 0) {
      const skippedText = `${conditionalRules.count} skipped`.padStart(15);
      const deferredText = `(${fmtNum(conditionalRules.deferredTokens)} deferred)`;
      const rightWidth = 1 + skippedText.length + 2 + deferredText.length;
      const labelWidth = Math.max(16, Math.min(34, REPORT_WIDTH - 2 - rightWidth));
      lines.push(
        `  ${c.dim}${fitColumn(".cursor/rules/ (conditional)", labelWidth)} ${skippedText}  ${deferredText}${c.reset}`
      );
    }
  }

  const mcpSubtitle = !liveProbe
    ? "registry est.; pass --probe for live"
    : hasEstimatedMcp
      ? "live stdio JSON-RPC probe; ~ = est."
      : "live stdio JSON-RPC probe";

  lines.push("");
  lines.push(`${c.bold}${c.cyan}MCP Servers${c.reset} ${c.dim}(${mcpSubtitle})${c.reset}`);

  if (mcps.length === 0) {
    lines.push(`  ${c.dim}No MCP server configs found${c.reset}`);
  } else {
    for (const m of mcps) {
      const pct = `${((m.tokens / contextWindow) * 100).toFixed(1)}%`.padStart(5);
      const prefix = m.method === "live-probe" ? "" : "~";
      const tokStr = `${prefix}${fmtNum(m.tokens)}`.padStart(8);
      const tags = buildMcpTags(m, c);
      const plainSuffix = tags.length > 0 ? `  ${tags.map((t) => t.plain).join(" ")}` : "";
      const styledSuffix = tags.length > 0 ? `  ${tags.map((t) => t.styled).join(" ")}` : "";

      const rightWidth = 1 + tokStr.length + 9 + pct.length + plainSuffix.length;
      const labelWidth = Math.max(14, Math.min(34, REPORT_WIDTH - 2 - rightWidth));
      const label = fitServerLabel(m.name, m.toolsCount, labelWidth, m.instructionTokens);

      lines.push(`  ${label} ${tokStr} tokens  ${c.dim}${pct}${c.reset}${styledSuffix}`);
    }
  }

  lines.push(`${c.dim}${"─".repeat(REPORT_WIDTH)}${c.reset}`);

  const pctStr = (totalRatio * 100).toFixed(1);
  const totalPrefix = hasEstimatedMcp ? "~" : "";
  const mcpColor = totalRatio >= 0.15 ? c.red : c.yellow;

  lines.push(
    `${c.bold}TURN-0 TAX:${c.reset}  ${status.color}${c.bold}${totalPrefix}${fmtNum(totalTokens)} tokens (${pctStr}%)${c.reset}   ${c.dim}Remaining: ${fmtNum(remainingTokens)}${c.reset}`
  );
  lines.push(
    `  ${renderStackedBar(rulesTokens / contextWindow, mcpTokens / contextWindow, mcpColor, c, 44)}  ${c.dim}${pctStr}% burned${c.reset}`
  );
  lines.push(
    `  ${c.cyan}■${c.reset} ${c.dim}Rules (${fmtNum(rulesTokens)})${c.reset}   ${mcpColor}■${c.reset} ${c.dim}MCP (${totalPrefix}${fmtNum(mcpTokens)})${c.reset}   ${c.dim}░ Free (${fmtNum(remainingTokens)})${c.reset}`
  );

  const tipLine = buildTipLine(data, rulesTokens, c);
  if (tipLine) {
    lines.push("");
    lines.push(tipLine);
  }

  lines.push("");
  return lines.join("\n");
}
