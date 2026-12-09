import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { encode } from "gpt-tokenizer/encoding/o200k_base";

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLI_PATH = path.resolve(__dirname, "..", "dist", "index.js");

function countExactTokens(text) {
  return encode(text, { disallowedSpecial: new Set() }).length;
}

function makeTempDir(prefix = "ctx-burn-test-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

async function runCli(args, options = {}) {
  const homeDir = options.homeDir ?? makeTempDir("ctx-burn-home-");
  const env = {
    ...process.env,
    HOME: homeDir,
    USERPROFILE: homeDir,
    APPDATA: path.join(homeDir, "AppData", "Roaming")
  };
  delete env.FORCE_COLOR;
  delete env.NO_COLOR;
  Object.assign(env, options.env);

  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [CLI_PATH, ...args], {
      cwd: options.cwd,
      env
    });
    return { code: 0, stdout, stderr };
  } catch (err) {
    return {
      code: typeof err.code === "number" ? err.code : 1,
      stdout: err.stdout ?? "",
      stderr: err.stderr ?? ""
    };
  } finally {
    if (!options.homeDir) {
      fs.rmSync(homeDir, { recursive: true, force: true });
    }
  }
}

test("exact tokenization of CLAUDE.md, CLAUDE.local.md, nested rule subdirs, and symlink safety", async (t) => {
  const projectDir = makeTempDir();
  const homeDir = makeTempDir();
  t.after(() => {
    fs.rmSync(projectDir, { recursive: true, force: true });
    fs.rmSync(homeDir, { recursive: true, force: true });
  });

  const claudeText = "# Project Rules\nAlways test invariants. Special literal: <|endoftext|>\n";
  const claudeLocalText = "Local overrides: prefer pnpm.\n";
  const ruleRoot = "Root cursor rule.\n";
  const ruleNested = "Nested frontend rule.\n";
  const claudeNestedA = "Backend rule A\n";
  const claudeNestedB = "Backend rule B\n";
  const globalText = "Global user instruction.\n";

  fs.writeFileSync(path.join(projectDir, "CLAUDE.md"), claudeText, "utf8");
  fs.writeFileSync(path.join(projectDir, "CLAUDE.local.md"), claudeLocalText, "utf8");

  fs.mkdirSync(path.join(projectDir, ".cursor", "rules", "frontend"), { recursive: true });
  fs.writeFileSync(path.join(projectDir, ".cursor", "rules", "00-base.md"), ruleRoot, "utf8");
  fs.writeFileSync(path.join(projectDir, ".cursor", "rules", "frontend", "react.md"), ruleNested, "utf8");
  fs.writeFileSync(path.join(projectDir, ".cursor", "rules", "ignored.txt"), "ignore me", "utf8");

  // Symlink inside rule dir should be skipped safely without crashing or infinite loops
  try {
    fs.symlinkSync(projectDir, path.join(projectDir, ".cursor", "rules", "loop-link"));
  } catch {}

  fs.mkdirSync(path.join(projectDir, ".claude", "rules", "sub"), { recursive: true });
  fs.writeFileSync(path.join(projectDir, ".claude", "rules", "a.md"), claudeNestedA, "utf8");
  fs.writeFileSync(path.join(projectDir, ".claude", "rules", "sub", "b.md"), claudeNestedB, "utf8");

  fs.mkdirSync(path.join(homeDir, ".claude"), { recursive: true });
  fs.writeFileSync(path.join(homeDir, ".claude", "CLAUDE.md"), globalText, "utf8");

  const res = await runCli([projectDir, "--json"], { homeDir });
  assert.equal(res.code, 0);
  const data = JSON.parse(res.stdout);

  const byLabel = new Map(data.rules.map((r) => [r.label, r]));
  assert.equal(byLabel.get("CLAUDE.md")?.tokens, countExactTokens(claudeText));
  assert.equal(byLabel.get("CLAUDE.local.md")?.tokens, countExactTokens(claudeLocalText));
  assert.equal(
    byLabel.get(".cursor/rules/ (2 files)")?.tokens,
    countExactTokens(`${ruleRoot}\n${ruleNested}`)
  );
  assert.equal(
    byLabel.get(".claude/rules/ (2 files)")?.tokens,
    countExactTokens(`${claudeNestedA}\n${claudeNestedB}`)
  );
  assert.equal(byLabel.get("~/.claude/CLAUDE.md")?.scope, "global");
  assert.equal(byLabel.get("~/.claude/CLAUDE.md")?.tokens, countExactTokens(globalText));

  const noGlobal = await runCli([projectDir, "--no-global", "--json"], { homeDir });
  assert.equal(noGlobal.code, 0);
  const noGlobalData = JSON.parse(noGlobal.stdout);
  assert.equal(noGlobalData.rules.some((r) => r.scope === "global"), false);
});

test(".cursor/rules/*.mdc frontmatter: alwaysApply vs legacy vs conditional glob-scoped rules", async (t) => {
  const projectDir = makeTempDir();
  t.after(() => fs.rmSync(projectDir, { recursive: true, force: true }));

  fs.mkdirSync(path.join(projectDir, ".cursor", "rules", "nested"), { recursive: true });

  const alwaysApplyMdc = `---
description: Core architecture rules
globs: src/**/*.ts
alwaysApply: true
---
Always enforce strict boundaries.
`;
  const legacyMdc = `---
---
Legacy always-on rule without globs or description.
`;
  const conditionalGlobMdc = `---
description: React component styling
globs:
  - "src/components/**/*.tsx"
alwaysApply: false
---
${"Prefer CSS variables and semantic tokens in every component.\n".repeat(30)}
`;
  const implicitConditionalMdc = `---
globs: "*.sql"
---
${"Always use parameterized SQL queries.\n".repeat(20)}
`;

  fs.writeFileSync(path.join(projectDir, ".cursor", "rules", "always.mdc"), alwaysApplyMdc, "utf8");
  fs.writeFileSync(path.join(projectDir, ".cursor", "rules", "legacy.mdc"), legacyMdc, "utf8");
  fs.writeFileSync(path.join(projectDir, ".cursor", "rules", "nested", "react.mdc"), conditionalGlobMdc, "utf8");
  fs.writeFileSync(path.join(projectDir, ".cursor", "rules", "sql.mdc"), implicitConditionalMdc, "utf8");

  const jsonRes = await runCli([projectDir, "--no-global", "--json"]);
  assert.equal(jsonRes.code, 0);
  const data = JSON.parse(jsonRes.stdout);

  assert.equal(data.rules.length, 1);
  assert.equal(data.rules[0].label, ".cursor/rules/ (2 files)");
  assert.equal(data.rules[0].tokens, countExactTokens(`${alwaysApplyMdc}\n${legacyMdc}`));
  assert.equal(data.conditionalRules.count, 2);
  assert.equal(
    data.conditionalRules.deferredTokens,
    countExactTokens(conditionalGlobMdc) + countExactTokens(implicitConditionalMdc)
  );
  assert.equal(data.totalTurn0Tokens, data.rules[0].tokens);

  const humanRes = await runCli([projectDir, "--no-global"]);
  assert.equal(humanRes.code, 0);
  assert.match(humanRes.stdout, /\.cursor\/rules\/ \(conditional\)/);
  assert.match(humanRes.stdout, /2 skipped/);
});

test("JSONC parsing preserves URLs while stripping comments/trailing commas, skips disabled servers, and avoids double-counting", async (t) => {
  const projectDir = makeTempDir();
  const homeDir = makeTempDir();
  t.after(() => {
    fs.rmSync(projectDir, { recursive: true, force: true });
    fs.rmSync(homeDir, { recursive: true, force: true });
  });

  // .vscode/mcp.json with // comments, /* block */ comments, trailing commas, and https:// URLs
  fs.mkdirSync(path.join(projectDir, ".vscode"), { recursive: true });
  fs.writeFileSync(
    path.join(projectDir, ".vscode", "mcp.json"),
    `{
      // Project VS Code MCP servers
      "servers": {
        "remote_docs": {
          "type": "http",
          "url": "https://example.com/mcp/*keep*/?mode=stream//v1", /* inline comment */
        },
        "disabled_one": {
          "command": "npx",
          "args": ["some-mcp"],
          "disabled": true,
        },
        "disabled_two": {
          "command": "npx",
          "args": ["other-mcp"],
          "enabled": false,
        },
      },
    }`,
    "utf8"
  );

  // Project .mcp.json defines github (project scope) + suppressed_srv (disabled via ~/.claude.json)
  fs.writeFileSync(
    path.join(projectDir, ".mcp.json"),
    JSON.stringify({
      mcpServers: {
        github: { command: "npx", args: ["-y", "@modelcontextprotocol/server-github"] },
        suppressed_srv: { command: "npx", args: ["suppressed"] }
      }
    }),
    "utf8"
  );

  // Malformed JSON should be safely ignored
  fs.mkdirSync(path.join(projectDir, ".cursor"), { recursive: true });
  fs.writeFileSync(path.join(projectDir, ".cursor", "mcp.json"), "{ invalid json !!!", "utf8");

  // Global ~/.claude.json also defines github (must dedupe to project github) + playwright + disabledMcpjsonServers
  const resolvedProjectDir = fs.realpathSync(projectDir);
  fs.writeFileSync(
    path.join(homeDir, ".claude.json"),
    JSON.stringify({
      mcpServers: {
        github: { command: "npx", args: ["-y", "@modelcontextprotocol/server-github"] },
        playwright: { command: "npx", args: ["@playwright/mcp"] }
      },
      projects: {
        [resolvedProjectDir]: {
          disabledMcpjsonServers: ["suppressed_srv"]
        }
      }
    }),
    "utf8"
  );

  const res = await runCli([projectDir, "--json"], { homeDir });
  assert.equal(res.code, 0);
  const data = JSON.parse(res.stdout);

  const names = data.mcpServers.map((m) => m.name);
  assert.equal(names.filter((n) => n === "github").length, 1);
  assert.equal(names.includes("remote_docs"), true);
  assert.equal(names.includes("playwright"), true);
  assert.equal(names.includes("disabled_one"), false);
  assert.equal(names.includes("disabled_two"), false);
  assert.equal(names.includes("suppressed_srv"), false);

  const githubSrv = data.mcpServers.find((m) => m.name === "github");
  assert.equal(githubSrv.scope, "project");
  assert.equal(githubSrv.source, ".mcp.json");
  assert.equal(githubSrv.transport, "stdio");

  const remoteSrv = data.mcpServers.find((m) => m.name === "remote_docs");
  assert.equal(remoteSrv.transport, "remote");
  assert.equal(remoteSrv.method, "heuristic");
});

test("--probe spawns live stdio JSON-RPC server, ignores non-JSON banners, handles timeouts, and leaves no hanging processes", async (t) => {
  const projectDir = makeTempDir();
  t.after(() => fs.rmSync(projectDir, { recursive: true, force: true }));

  const mockTools = [
    {
      name: "search_code",
      description: "Search repository files",
      inputSchema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] }
    },
    {
      name: "read_symbol",
      description: "Inspect symbol AST",
      inputSchema: { type: "object", properties: { name: { type: "string" } } }
    }
  ];

  const mockServerPath = path.join(projectDir, "mock-mcp.mjs");
  fs.writeFileSync(
    mockServerPath,
    `
import readline from "node:readline";
process.stdout.write("mock-mcp v1.0 starting on stdio...\\n");
const rl = readline.createInterface({ input: process.stdin });
rl.on("line", (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.method === "initialize") {
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: "2024-11-05", capabilities: {} } }) + "\\n");
  } else if (msg.method === "tools/list") {
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { tools: ${JSON.stringify(mockTools)} } }) + "\\n");
  }
});
`,
    "utf8"
  );

  const slowServerPath = path.join(projectDir, "slow-mcp.mjs");
  fs.writeFileSync(
    slowServerPath,
    `setInterval(() => {}, 10000);`,
    "utf8"
  );

  fs.writeFileSync(
    path.join(projectDir, ".mcp.json"),
    JSON.stringify({
      mcpServers: {
        live_mock_with_extra_long_identifier_for_width_check: {
          command: process.execPath,
          args: [mockServerPath]
        },
        broken_early_exit: {
          command: process.execPath,
          args: ["-e", "process.exit(1)"]
        },
        slow_github_server: {
          command: process.execPath,
          args: [slowServerPath]
        },
        remote_api: {
          url: "https://example.com/mcp"
        }
      }
    }),
    "utf8"
  );

  const res = await runCli([projectDir, "--no-global", "--probe", "--timeout", "350", "--json"]);
  assert.equal(res.code, 0);
  const data = JSON.parse(res.stdout);

  const liveSrv = data.mcpServers.find(
    (m) => m.name === "live_mock_with_extra_long_identifier_for_width_check"
  );
  assert.equal(liveSrv.method, "live-probe");
  assert.equal(liveSrv.probeStatus, "ok");
  assert.equal(liveSrv.toolsCount, 2);
  assert.equal(liveSrv.tokens, countExactTokens(JSON.stringify(mockTools)));

  const brokenSrv = data.mcpServers.find((m) => m.name === "broken_early_exit");
  assert.equal(brokenSrv.probeStatus, "error");
  assert.equal(brokenSrv.method, "heuristic");

  const slowSrv = data.mcpServers.find((m) => m.name === "slow_github_server");
  assert.equal(slowSrv.probeStatus, "timeout");
  assert.equal(slowSrv.method, "benchmark");

  const remoteSrv = data.mcpServers.find((m) => m.name === "remote_api");
  assert.equal(remoteSrv.probeStatus, "remote");

  // Human output must keep all lines <= 72 columns and show live/timeout/est/remote tags
  const humanRes = await runCli([projectDir, "--no-global", "--probe", "--timeout", "350"]);
  assert.equal(humanRes.code, 0);
  assert.match(humanRes.stdout, /\blive\b/);
  assert.match(humanRes.stdout, /\btimeout\b/);
  assert.match(humanRes.stdout, /\bremote\b/);
  assert.match(humanRes.stdout, /\best\b/);
  for (const line of humanRes.stdout.split("\n")) {
    assert.ok(line.length <= 72, `Line exceeded 72 chars (${line.length}): ${line}`);
  }
});

test("invalid --context, --budget, --timeout, unknown flags, and nonexistent directory exit 1 cleanly", async () => {
  const cases = [
    ["--not-a-flag"],
    ["/nonexistent-ctx-burn-path-xyz"],
    [".", "--context", "abck"],
    [".", "--context", "0"],
    [".", "--context", "-128k"],
    [".", "--budget", "0"],
    [".", "--budget", "abck"],
    [".", "--timeout", "0"],
    [".", "--timeout", "5s"]
  ];

  for (const args of cases) {
    const res = await runCli(args, { env: { NO_COLOR: "1" } });
    assert.equal(res.code, 1, `Expected exit 1 for args: ${args.join(" ")}`);
    assert.match(res.stderr, /^Error:/m);
    assert.equal(/\bat\s+.*:\d+:\d+/.test(res.stderr), false);
    assert.equal(/\x1b\[/.test(res.stderr), false);
  }
});

test("--budget pass/fail, empty state, smart rule tip, and NO_COLOR behavior", async (t) => {
  const emptyDir = makeTempDir("ctx-burn-empty-");
  const ruleHeavyDir = makeTempDir("ctx-burn-rules-");
  t.after(() => {
    fs.rmSync(emptyDir, { recursive: true, force: true });
    fs.rmSync(ruleHeavyDir, { recursive: true, force: true });
  });

  // Empty directory shows helpful EMPTY state rather than green LEAN badge
  const emptyRes = await runCli([emptyDir, "--no-global"], { env: { NO_COLOR: "1" } });
  assert.equal(emptyRes.code, 0);
  assert.match(emptyRes.stdout, /\bEMPTY\b/);
  assert.doesNotMatch(emptyRes.stdout, /\bLEAN\b/);
  assert.match(emptyRes.stdout, /No AI agent rule files or MCP configs detected/);
  assert.equal(/\x1b\[/.test(emptyRes.stdout), false);

  // Instruction file > 3,000 tokens triggers actionable rule-splitting Tip
  const bigRule = "Always write strict, deterministic, well-documented code and unit tests.\n".repeat(320);
  fs.writeFileSync(path.join(ruleHeavyDir, "CLAUDE.md"), bigRule, "utf8");
  const expectedTokens = countExactTokens(bigRule);
  assert.ok(expectedTokens > 3000);

  const tipRes = await runCli([ruleHeavyDir, "--no-global"], { env: { NO_COLOR: "1" } });
  assert.equal(tipRes.code, 0);
  assert.match(tipRes.stdout, /Tip: Move parts of CLAUDE\.md/);
  assert.equal(/\x1b\[/.test(tipRes.stdout), false);

  // Budget checks
  const passBudget = await runCli([ruleHeavyDir, "--no-global", "--budget", String(expectedTokens)]);
  assert.equal(passBudget.code, 0);

  const failBudget = await runCli([ruleHeavyDir, "--no-global", "--budget", String(expectedTokens - 1)]);
  assert.equal(failBudget.code, 1);
  assert.match(failBudget.stderr, /Budget exceeded/);

  // Help & version
  const helpRes = await runCli(["--help"], { env: { NO_COLOR: "1" } });
  assert.equal(helpRes.code, 0);
  assert.match(helpRes.stdout, /o200k_base/);
  assert.match(helpRes.stdout, /--timeout/);
  assert.equal(/\x1b\[/.test(helpRes.stdout), false);

  const verRes = await runCli(["--version"]);
  assert.equal(verRes.code, 0);
  assert.equal(verRes.stdout.trim(), "0.1.0");
});
