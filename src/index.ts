#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { scanInstructionFiles, scanMcpConfigs } from "./scanner.js";
import { auditMcpServers, DEFAULT_PROBE_TIMEOUT_MS } from "./mcp-registry.js";
import { createPalette, fmtNum, formatHelp, formatReport, formatShareReport, Palette } from "./format.js";

function readPackageVersion(): string {
  try {
    const pkgRaw = fs.readFileSync(new URL("../package.json", import.meta.url), "utf8");
    const pkg = JSON.parse(pkgRaw) as { version?: unknown };
    if (typeof pkg.version === "string" && pkg.version.trim()) {
      return pkg.version.trim();
    }
  } catch {}
  return "0.3.0";
}

function parseTokenSize(val: string, flagName: string): number {
  const match = val.trim().match(/^(\d+(?:\.\d+)?)\s*([km])?$/i);
  if (!match) {
    throw new Error(`Invalid value for ${flagName}: "${val}" (expected e.g. 128k, 200k, 1m, or positive integer)`);
  }
  const num = Number(match[1]);
  const unit = match[2]?.toLowerCase();
  const multiplier = unit === "m" ? 1_000_000 : unit === "k" ? 1_000 : 1;
  const parsed = Math.round(num * multiplier);

  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error(`Invalid value for ${flagName}: "${val}" (must be greater than 0)`);
  }
  return parsed;
}

function parseTimeoutMs(val: string): number {
  const trimmed = val.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new Error(`Invalid value for --timeout: "${val}" (expected positive milliseconds, e.g. 6000)`);
  }
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new Error(`Invalid value for --timeout: "${val}" (must be greater than 0)`);
  }
  return parsed;
}

function fail(message: string, cErr: Palette): never {
  console.error(`${cErr.red}Error:${cErr.reset} ${message}`);
  process.exit(1);
}

async function main(): Promise<void> {
  const version = readPackageVersion();
  const c = createPalette(process.stdout.isTTY);
  const cErr = createPalette(process.stderr.isTTY);

  let values: Record<string, string | boolean | undefined>;
  let positionals: string[];

  try {
    const parsed = parseArgs({
      allowPositionals: true,
      options: {
        probe: { type: "boolean", short: "p", default: false },
        timeout: { type: "string", short: "t", default: String(DEFAULT_PROBE_TIMEOUT_MS) },
        json: { type: "boolean", short: "j", default: false },
        share: { type: "boolean", default: false },
        context: { type: "string", short: "c", default: "200k" },
        budget: { type: "string", short: "b" },
        "no-global": { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
        version: { type: "boolean", short: "v", default: false }
      }
    });
    values = parsed.values;
    positionals = parsed.positionals;
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    fail(`${msg}. Run ${cErr.bold}ctx-burn --help${cErr.reset} for usage.`, cErr);
  }

  if (values.help) {
    console.log(formatHelp(c));
    return;
  }

  if (values.version) {
    console.log(version);
    return;
  }

  if (positionals.length > 1) {
    fail(`Unexpected argument: ${positionals[1]}. Run ${cErr.bold}ctx-burn --help${cErr.reset} for usage.`, cErr);
  }

  const targetDir = positionals[0] ? path.resolve(positionals[0]) : process.cwd();
  let isDir = false;
  try {
    isDir = fs.statSync(targetDir).isDirectory();
  } catch {
    isDir = false;
  }
  if (!isDir) {
    fail(`Directory not found: ${targetDir}`, cErr);
  }

  let contextWindow: number;
  let timeoutMs: number;
  let budgetLimit: number | null = null;
  try {
    contextWindow = parseTokenSize(String(values.context ?? "200k"), "--context");
    timeoutMs = parseTimeoutMs(String(values.timeout ?? DEFAULT_PROBE_TIMEOUT_MS));
    if (typeof values.budget === "string") {
      budgetLimit = parseTokenSize(values.budget, "--budget");
    }
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    fail(msg, cErr);
  }

  const includeGlobal = !values["no-global"];
  const liveProbe = Boolean(values.probe);
  const jsonOutput = Boolean(values.json);
  const shareOutput = Boolean(values.share);

  if (jsonOutput && shareOutput) {
    fail(`--json and --share cannot be used together. Run ${cErr.bold}ctx-burn --help${cErr.reset} for usage.`, cErr);
  }

  const { rules, conditionalRules, deferred } = scanInstructionFiles(targetDir, includeGlobal);
  const mcpConfigs = scanMcpConfigs(targetDir, includeGlobal);
  const stdioCount = mcpConfigs.filter((s) => s.transport === "stdio").length;
  const showProbeStatus = liveProbe && !jsonOutput && Boolean(process.stderr.isTTY) && stdioCount > 0;

  if (showProbeStatus) {
    process.stderr.write(`${cErr.dim}Probing ${stdioCount} MCP server${stdioCount === 1 ? "" : "s"}...${cErr.reset}`);
  }

  let mcps;
  try {
    mcps = await auditMcpServers(mcpConfigs, liveProbe, timeoutMs, version);
  } finally {
    if (showProbeStatus) {
      process.stderr.write("\r\x1b[K");
    }
  }

  const rulesTokens = rules.reduce((sum, r) => sum + r.tokens, 0);
  const mcpTokens = mcps.reduce((sum, m) => sum + m.tokens, 0);
  const totalTokens = rulesTokens + mcpTokens;
  const remainingTokens = Math.max(0, contextWindow - totalTokens);
  const totalRatio = totalTokens / contextWindow;

  if (jsonOutput) {
    console.log(
      JSON.stringify(
        {
          directory: targetDir,
          contextWindow,
          totalTurn0Tokens: totalTokens,
          remainingTokens,
          taxPercentage: Number((totalRatio * 100).toFixed(2)),
          rules,
          conditionalRules,
          deferred,
          mcpServers: mcps
        },
        null,
        2
      )
    );
  } else if (shareOutput) {
    console.log(
      formatShareReport({
        contextWindow,
        liveProbe,
        includeGlobal,
        rules,
        conditionalRules,
        deferred,
        mcps
      })
    );
  } else {
    console.log(
      formatReport(
        {
          contextWindow,
          liveProbe,
          includeGlobal,
          rules,
          conditionalRules,
          deferred,
          mcps
        },
        c
      )
    );
  }

  if (budgetLimit !== null && totalTokens > budgetLimit) {
    if (!jsonOutput) {
      console.error(
        `${cErr.red}Budget exceeded:${cErr.reset} ${fmtNum(totalTokens)} tokens > ${fmtNum(budgetLimit)} budget.`
      );
    }
    process.exit(1);
  }
}

main().catch((err: unknown) => {
  const cErr = createPalette(process.stderr.isTTY);
  const msg = err instanceof Error ? err.message : String(err);
  fail(msg, cErr);
});
