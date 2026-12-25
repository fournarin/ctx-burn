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
  if (options.env) {
    for (const [k, v] of Object.entries(options.env)) {
      if (process.platform === "win32") {
        for (const existingKey of Object.keys(env)) {
          if (existingKey.toUpperCase() === k.toUpperCase() && existingKey !== k) {
            delete env[existingKey];
          }
        }
      }
      env[k] = v;
    }
  }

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
    fs.symlinkSync(
      projectDir,
      path.join(projectDir, ".cursor", "rules", "loop-link"),
      process.platform === "win32" ? "junction" : undefined
    );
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

  const res = await runCli([projectDir, "--no-global", "--probe", "--timeout", "1500", "--json"]);
  assert.equal(res.code, 0);
  const data = JSON.parse(res.stdout);

  const liveSrv = data.mcpServers.find(
    (m) => m.name === "live_mock_with_extra_long_identifier_for_width_check"
  );
  assert.equal(liveSrv.method, "live-probe");
  assert.equal(liveSrv.probeStatus, "ok");
  assert.equal(liveSrv.toolsCount, 2);
  assert.equal(liveSrv.toolTokens, countExactTokens(JSON.stringify(mockTools)));
  assert.equal(liveSrv.instructionTokens, 0);
  assert.equal(liveSrv.tokens, countExactTokens(JSON.stringify(mockTools)));

  const brokenSrv = data.mcpServers.find((m) => m.name === "broken_early_exit");
  assert.equal(brokenSrv.probeStatus, "error");
  assert.equal(brokenSrv.method, "heuristic");
  assert.equal(brokenSrv.instructionTokens, undefined);

  const slowSrv = data.mcpServers.find((m) => m.name === "slow_github_server");
  assert.equal(slowSrv.probeStatus, "timeout");
  assert.equal(slowSrv.method, "benchmark");
  assert.equal(slowSrv.instructionTokens, undefined);

  const remoteSrv = data.mcpServers.find((m) => m.name === "remote_api");
  assert.equal(remoteSrv.probeStatus, "remote");
  assert.equal(remoteSrv.instructionTokens, undefined);

  // Human output must keep all lines <= 72 columns and show live/timeout/est/remote tags
  const humanRes = await runCli([projectDir, "--no-global", "--probe", "--timeout", "1500"]);
  assert.equal(humanRes.code, 0);
  assert.match(humanRes.stdout, /\(2 tools\)/);
  assert.doesNotMatch(humanRes.stdout, /\binst\b/);
  assert.match(humanRes.stdout, /\blive\b/);
  assert.match(humanRes.stdout, /\btimeout\b/);
  assert.match(humanRes.stdout, /\bremote\b/);
  assert.match(humanRes.stdout, /\best\b/);
  for (const line of humanRes.stdout.split(/\r?\n/)) {
    assert.ok(line.length <= 72, `Line exceeded 72 chars (${line.length}): ${line}`);
  }
});

test("--probe captures MCP server instructions tokens and displays tools + instructions breakdown", async (t) => {
  const projectDir = makeTempDir("ctx-burn-probe-inst-");
  const homeDir = makeTempDir("ctx-burn-probe-inst-home-");
  t.after(() => {
    fs.rmSync(projectDir, { recursive: true, force: true });
    fs.rmSync(homeDir, { recursive: true, force: true });
  });

  const serverScript = path.join(projectDir, "inst-mcp.mjs");
  fs.writeFileSync(
    serverScript,
    `
import readline from "node:readline";
const mode = process.argv[2];
const instructionsByMode = {
  with_inst: "Use search_docs before answering architecture questions. Cite exact module paths.",
  heavy_inst: "Follow strict repository security and schema rules on every query. ".repeat(550),
  empty_inst: ""
};
const toolsByMode = {
  with_inst: [
    {
      name: "search_docs",
      description: "Search internal docs",
      inputSchema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] }
    },
    {
      name: "get_page",
      description: "Fetch page content",
      inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] }
    }
  ],
  heavy_inst: Array.from({ length: 12 }, (_, i) => ({
    name: "heavy_tool_" + i,
    description: "Execute heavy enterprise operation number " + i + " with full schema validation.",
    inputSchema: {
      type: "object",
      properties: {
        target: { type: "string", description: "Target identifier" },
        payload: { type: "string", description: "Serialized request payload" }
      },
      required: ["target"]
    }
  })),
  empty_inst: [
    {
      name: "ping",
      description: "Health check",
      inputSchema: { type: "object", properties: {} }
    }
  ],
  no_inst: [
    {
      name: "status",
      description: "Server status",
      inputSchema: { type: "object", properties: {} }
    }
  ]
};

const rl = readline.createInterface({ input: process.stdin });
rl.on("line", (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.method === "initialize") {
    const result = { protocolVersion: "2024-11-05", capabilities: {} };
    if (mode !== "no_inst") {
      result.instructions = instructionsByMode[mode];
    }
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result }) + "\\n");
  } else if (msg.method === "tools/list") {
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { tools: toolsByMode[mode] } }) + "\\n");
  }
});
`,
    "utf8"
  );

  const docsInstructions = "Use search_docs before answering architecture questions. Cite exact module paths.";
  const docsTools = [
    {
      name: "search_docs",
      description: "Search internal docs",
      inputSchema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] }
    },
    {
      name: "get_page",
      description: "Fetch page content",
      inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] }
    }
  ];
  const heavyInstructions = "Follow strict repository security and schema rules on every query. ".repeat(550);
  const heavyTools = Array.from({ length: 12 }, (_, i) => ({
    name: `heavy_tool_${i}`,
    description: `Execute heavy enterprise operation number ${i} with full schema validation.`,
    inputSchema: {
      type: "object",
      properties: {
        target: { type: "string", description: "Target identifier" },
        payload: { type: "string", description: "Serialized request payload" }
      },
      required: ["target"]
    }
  }));
  const emptyTools = [
    {
      name: "ping",
      description: "Health check",
      inputSchema: { type: "object", properties: {} }
    }
  ];
  const noInstTools = [
    {
      name: "status",
      description: "Server status",
      inputSchema: { type: "object", properties: {} }
    }
  ];

  fs.writeFileSync(
    path.join(projectDir, ".mcp.json"),
    JSON.stringify({
      mcpServers: {
        docs_mcp: { command: process.execPath, args: [serverScript, "with_inst"] },
        empty_inst_mcp: { command: process.execPath, args: [serverScript, "empty_inst"] },
        no_inst_mcp: { command: process.execPath, args: [serverScript, "no_inst"] }
      }
    }),
    "utf8"
  );

  fs.writeFileSync(
    path.join(homeDir, ".claude.json"),
    JSON.stringify({
      mcpServers: {
        enterprise_heavy_mcp: { command: process.execPath, args: [serverScript, "heavy_inst"] }
      }
    }),
    "utf8"
  );

  const jsonRes = await runCli([projectDir, "--probe", "--timeout", "2000", "--json"], { homeDir });
  assert.equal(jsonRes.code, 0);
  const data = JSON.parse(jsonRes.stdout);

  const docsSrv = data.mcpServers.find((m) => m.name === "docs_mcp");
  const expectedDocsToolTokens = countExactTokens(JSON.stringify(docsTools));
  const expectedDocsInstTokens = countExactTokens(docsInstructions);
  assert.ok(expectedDocsInstTokens > 0);
  assert.equal(docsSrv.method, "live-probe");
  assert.equal(docsSrv.toolTokens, expectedDocsToolTokens);
  assert.equal(docsSrv.instructionTokens, expectedDocsInstTokens);
  assert.equal(docsSrv.tokens, expectedDocsToolTokens + expectedDocsInstTokens);

  const heavySrv = data.mcpServers.find((m) => m.name === "enterprise_heavy_mcp");
  const expectedHeavyToolTokens = countExactTokens(JSON.stringify(heavyTools));
  const expectedHeavyInstTokens = countExactTokens(heavyInstructions);
  assert.ok(expectedHeavyInstTokens >= 1000);
  assert.equal(heavySrv.toolTokens, expectedHeavyToolTokens);
  assert.equal(heavySrv.instructionTokens, expectedHeavyInstTokens);
  assert.equal(heavySrv.tokens, expectedHeavyToolTokens + expectedHeavyInstTokens);
  assert.ok(heavySrv.tokens >= 6000);

  const emptySrv = data.mcpServers.find((m) => m.name === "empty_inst_mcp");
  const expectedEmptyToolTokens = countExactTokens(JSON.stringify(emptyTools));
  assert.equal(emptySrv.toolTokens, expectedEmptyToolTokens);
  assert.equal(emptySrv.instructionTokens, 0);
  assert.equal(emptySrv.tokens, expectedEmptyToolTokens);

  const noInstSrv = data.mcpServers.find((m) => m.name === "no_inst_mcp");
  const expectedNoInstToolTokens = countExactTokens(JSON.stringify(noInstTools));
  assert.equal(noInstSrv.toolTokens, expectedNoInstToolTokens);
  assert.equal(noInstSrv.instructionTokens, 0);
  assert.equal(noInstSrv.tokens, expectedNoInstToolTokens);

  const expectedTotal =
    docsSrv.tokens + heavySrv.tokens + emptySrv.tokens + noInstSrv.tokens;
  assert.equal(data.totalTurn0Tokens, expectedTotal);

  // Human CLI output shows tools + inst breakdown only for servers with instructionTokens > 0
  const humanRes = await runCli([projectDir, "--probe", "--timeout", "2000"], {
    homeDir,
    env: { NO_COLOR: "1" }
  });
  assert.equal(humanRes.code, 0);
  assert.match(humanRes.stdout, new RegExp(`docs_mcp \\(2 tools \\+ ${expectedDocsInstTokens} inst\\)`));
  const formattedHeavyInst = expectedHeavyInstTokens.toLocaleString("en-US");
  assert.match(humanRes.stdout, new RegExp(`\\(12(?: tools|t) \\+ ${formattedHeavyInst} inst\\)`));
  assert.match(humanRes.stdout, new RegExp(`enterp\\.\\.\\. \\(12t \\+ ${formattedHeavyInst} inst\\).*live global HEAVY`));
  assert.match(humanRes.stdout, /empty_inst_mcp \(1 tools\)/);
  assert.match(humanRes.stdout, /no_inst_mcp \(1 tools\)/);
  for (const line of humanRes.stdout.split(/\r?\n/)) {
    assert.ok(line.length <= 72, `Line exceeded 72 chars (${line.length}): ${line}`);
  }

  // Budget enforcement includes instruction tokens
  const budgetPass = await runCli(
    [projectDir, "--probe", "--timeout", "2000", "--budget", String(expectedTotal)],
    { homeDir }
  );
  assert.equal(budgetPass.code, 0);
  const budgetFail = await runCli(
    [projectDir, "--probe", "--timeout", "2000", "--budget", String(expectedTotal - 1)],
    { homeDir, env: { NO_COLOR: "1" } }
  );
  assert.equal(budgetFail.code, 1);
  assert.match(budgetFail.stderr, /Budget exceeded:/);

  // Offline mode (without --probe) never fabricates instructionTokens
  const offlineJson = await runCli([projectDir, "--json"], { homeDir });
  assert.equal(offlineJson.code, 0);
  for (const srv of JSON.parse(offlineJson.stdout).mcpServers) {
    assert.equal(srv.instructionTokens, undefined);
    assert.equal(srv.toolTokens, undefined);
  }
  const offlineHuman = await runCli([projectDir], { homeDir, env: { NO_COLOR: "1" } });
  assert.equal(offlineHuman.code, 0);
  assert.doesNotMatch(offlineHuman.stdout, /\binst\b/);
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

  // 1M context window parsing and display
  const ctx1mJson = await runCli([ruleHeavyDir, "--no-global", "--context", "1m", "--json"]);
  assert.equal(ctx1mJson.code, 0);
  assert.equal(JSON.parse(ctx1mJson.stdout).contextWindow, 1_000_000);

  const ctx1mHuman = await runCli([ruleHeavyDir, "--no-global", "--context", "1m"], { env: { NO_COLOR: "1" } });
  assert.equal(ctx1mHuman.code, 0);
  assert.match(ctx1mHuman.stdout, /1,000k window/);

  // Help & version
  const helpRes = await runCli(["--help"], { env: { NO_COLOR: "1" } });
  assert.equal(helpRes.code, 0);
  assert.match(helpRes.stdout, /o200k_base/);
  assert.match(helpRes.stdout, /--timeout/);
  assert.match(helpRes.stdout, /--share/);
  assert.equal(/\x1b\[/.test(helpRes.stdout), false);

  const pkg = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  const verRes = await runCli(["--version"]);
  assert.equal(verRes.code, 0);
  assert.equal(verRes.stdout.trim(), pkg.version);
});

test("--share prints compact benchmark summary and rejects --share with --json", async (t) => {
  const projectDir = makeTempDir("ctx-burn-share-");
  t.after(() => fs.rmSync(projectDir, { recursive: true, force: true }));

  fs.writeFileSync(path.join(projectDir, "CLAUDE.md"), "Always validate inputs and outputs.\n".repeat(40), "utf8");
  fs.writeFileSync(
    path.join(projectDir, ".mcp.json"),
    JSON.stringify({
      mcpServers: {
        github: { command: "npx", args: ["@modelcontextprotocol/server-github"] },
        playwright: { command: "npx", args: ["@playwright/mcp"] }
      }
    }),
    "utf8"
  );

  const shareRes = await runCli([projectDir, "--no-global", "--share"], { env: { NO_COLOR: "1" } });
  assert.equal(shareRes.code, 0);
  assert.match(shareRes.stdout, /^ctx-burn benchmark/m);
  assert.match(shareRes.stdout, /- Turn-0 tax:/);
  assert.match(shareRes.stdout, /- Top MCP sources:/);
  assert.match(shareRes.stdout, /Run it:\n/);
  assert.equal(/\x1b\[/.test(shareRes.stdout), false);

  const invalidRes = await runCli([projectDir, "--share", "--json"], { env: { NO_COLOR: "1" } });
  assert.equal(invalidRes.code, 1);
  assert.match(invalidRes.stderr, /--json and --share cannot be used together/);
});

test("scans AGENTS.override.md, GEMINI.md, .clinerules (file and dir), and .github/instructions/*.instructions.md", async (t) => {
  const fileProjectDir = makeTempDir("ctx-burn-cline-file-");
  const dirProjectDir = makeTempDir("ctx-burn-cline-dir-");
  t.after(() => {
    fs.rmSync(fileProjectDir, { recursive: true, force: true });
    fs.rmSync(dirProjectDir, { recursive: true, force: true });
  });

  const agentsText = "Base agents guidance.\n";
  const agentsOverrideText = "Override agents guidance.\n";
  const geminiText = "Gemini CLI project instructions.\n";
  const clineSingleText = "Single-file Cline rules.\n";
  const copilotInstrText = "Apply TypeScript strict checks.\n";

  fs.writeFileSync(path.join(fileProjectDir, "AGENTS.md"), agentsText, "utf8");
  fs.writeFileSync(path.join(fileProjectDir, "AGENTS.override.md"), agentsOverrideText, "utf8");
  fs.writeFileSync(path.join(fileProjectDir, "GEMINI.md"), geminiText, "utf8");
  fs.writeFileSync(path.join(fileProjectDir, ".clinerules"), clineSingleText, "utf8");

  fs.mkdirSync(path.join(fileProjectDir, ".github", "instructions", "nested"), { recursive: true });
  fs.writeFileSync(path.join(fileProjectDir, ".github", "instructions", "nested", "ts.instructions.md"), copilotInstrText, "utf8");
  fs.writeFileSync(path.join(fileProjectDir, ".github", "instructions", "README.md"), "Ignore plain markdown docs.\n", "utf8");

  const resFile = await runCli([fileProjectDir, "--no-global", "--json"]);
  assert.equal(resFile.code, 0);
  const dataFile = JSON.parse(resFile.stdout);
  const byLabel = new Map(dataFile.rules.map((r) => [r.label, r]));

  assert.equal(byLabel.get("AGENTS.md")?.tokens, countExactTokens(agentsText));
  assert.equal(byLabel.get("AGENTS.override.md")?.tokens, countExactTokens(agentsOverrideText));
  assert.equal(byLabel.get("GEMINI.md")?.tokens, countExactTokens(geminiText));
  assert.equal(byLabel.get(".clinerules")?.tokens, countExactTokens(clineSingleText));
  assert.equal(byLabel.get(".github/instructions/ (1 file)")?.tokens, countExactTokens(copilotInstrText));

  // Directory-based .clinerules/
  const clineA = "Cline rule A.\n";
  const clineB = "Cline rule B.\n";
  fs.mkdirSync(path.join(dirProjectDir, ".clinerules", "sub"), { recursive: true });
  fs.writeFileSync(path.join(dirProjectDir, ".clinerules", "01.md"), clineA, "utf8");
  fs.writeFileSync(path.join(dirProjectDir, ".clinerules", "sub", "02.md"), clineB, "utf8");
  fs.writeFileSync(path.join(dirProjectDir, ".clinerules", "notes.txt"), "ignored", "utf8");

  const resDir = await runCli([dirProjectDir, "--no-global", "--json"]);
  assert.equal(resDir.code, 0);
  const dataDir = JSON.parse(resDir.stdout);
  assert.equal(dataDir.rules.length, 1);
  assert.equal(dataDir.rules[0].label, ".clinerules/ (2 files)");
  assert.equal(dataDir.rules[0].tokens, countExactTokens(`${clineA}\n${clineB}`));
});

test("scans Gemini CLI settings.json, cross-OS Claude Desktop & VS Code global MCP paths, and ~/.claude.json path matching", async (t) => {
  const projectDir = makeTempDir("ctx-burn-crossos-proj-");
  const homeWin = makeTempDir("ctx-burn-home-win-");
  const homeLinux = makeTempDir("ctx-burn-home-linux-");
  const homeMac = makeTempDir("ctx-burn-home-mac-");
  t.after(() => {
    fs.rmSync(projectDir, { recursive: true, force: true });
    fs.rmSync(homeWin, { recursive: true, force: true });
    fs.rmSync(homeLinux, { recursive: true, force: true });
    fs.rmSync(homeMac, { recursive: true, force: true });
  });

  // Project .mcp.json + .gemini/settings.json
  fs.writeFileSync(
    path.join(projectDir, ".mcp.json"),
    JSON.stringify({
      mcpServers: {
        suppressed_win: { command: "npx", args: ["suppressed"] },
        github: { command: "npx", args: ["@modelcontextprotocol/server-github"] }
      }
    }),
    "utf8"
  );
  fs.mkdirSync(path.join(projectDir, ".gemini"), { recursive: true });
  fs.writeFileSync(
    path.join(projectDir, ".gemini", "settings.json"),
    JSON.stringify({
      mcpServers: {
        gemini_local: { httpUrl: "https://mcp.example.com/gemini" },
        shared_gemini: { command: "uvx", args: ["mcp-server-sqlite"] }
      },
      servers: {
        should_ignore_non_mcp_key: { command: "npx", args: ["ignored"] }
      }
    }),
    "utf8"
  );

  // Windows-style APPDATA layout + ~/.gemini/settings.json + ~/.claude.json projects[cwd] with forward slashes and trailing slash
  const resolvedProj = fs.realpathSync(projectDir);
  const claudeProjectKey =
    process.platform === "win32"
      ? `${resolvedProj.replace(/\\/g, "/").replace(/^[A-Z]:/, (m) => m.toLowerCase())}/`
      : `${resolvedProj}/`;

  fs.writeFileSync(
    path.join(homeWin, ".claude.json"),
    JSON.stringify({
      projects: {
        [claudeProjectKey]: {
          disabledMcpjsonServers: ["suppressed_win"],
          mcpServers: {
            proj_from_claude_json: { command: "npx", args: ["proj-srv"] }
          }
        }
      }
    }),
    "utf8"
  );
  fs.mkdirSync(path.join(homeWin, ".gemini"), { recursive: true });
  fs.writeFileSync(
    path.join(homeWin, ".gemini", "settings.json"),
    JSON.stringify({
      mcpServers: {
        shared_gemini: { command: "npx", args: ["should-be-shadowed-by-project"] },
        gemini_global: { command: "npx", args: ["context7-mcp"] }
      }
    }),
    "utf8"
  );
  fs.mkdirSync(path.join(homeWin, "AppData", "Roaming", "Claude"), { recursive: true });
  fs.writeFileSync(
    path.join(homeWin, "AppData", "Roaming", "Claude", "claude_desktop_config.json"),
    JSON.stringify({
      mcpServers: {
        win_claude_desktop: { command: "npx", args: ["filesystem"] }
      }
    }),
    "utf8"
  );
  fs.mkdirSync(path.join(homeWin, "AppData", "Roaming", "Code", "User"), { recursive: true });
  fs.writeFileSync(
    path.join(homeWin, "AppData", "Roaming", "Code", "User", "mcp.json"),
    `{
      // VS Code global MCP (Windows APPDATA)
      "servers": {
        "win_vscode_global": { "command": "npx", "args": ["playwright"] },
      },
    }`,
    "utf8"
  );

  const winRes = await runCli([projectDir, "--json"], { homeDir: homeWin });
  assert.equal(winRes.code, 0);
  const winData = JSON.parse(winRes.stdout);
  const winMap = new Map(winData.mcpServers.map((m) => [m.name, m]));

  assert.equal(winMap.has("suppressed_win"), false);
  assert.equal(winMap.get("proj_from_claude_json")?.scope, "project");
  assert.equal(winMap.get("gemini_local")?.source, ".gemini/settings.json");
  assert.equal(winMap.get("gemini_local")?.transport, "remote");
  assert.equal(winMap.get("shared_gemini")?.scope, "project");
  assert.equal(winMap.get("should_ignore_non_mcp_key"), undefined);
  assert.equal(winMap.get("gemini_global")?.source, "~/.gemini/settings.json");
  assert.equal(winMap.get("win_claude_desktop")?.source, "claude_desktop_config.json");
  assert.equal(winMap.get("win_vscode_global")?.source, "Code/User/mcp.json");

  // --no-global must still keep project-local .gemini/settings.json and ~/.claude.json (project)
  const noGlobalRes = await runCli([projectDir, "--no-global", "--json"], { homeDir: homeWin });
  assert.equal(noGlobalRes.code, 0);
  const noGlobalNames = new Set(JSON.parse(noGlobalRes.stdout).mcpServers.map((m) => m.name));
  assert.equal(noGlobalNames.has("gemini_local"), true);
  assert.equal(noGlobalNames.has("proj_from_claude_json"), true);
  assert.equal(noGlobalNames.has("gemini_global"), false);
  assert.equal(noGlobalNames.has("win_claude_desktop"), false);
  assert.equal(noGlobalNames.has("win_vscode_global"), false);

  // Linux ~/.config paths
  fs.mkdirSync(path.join(homeLinux, ".config", "Claude"), { recursive: true });
  fs.writeFileSync(
    path.join(homeLinux, ".config", "Claude", "claude_desktop_config.json"),
    JSON.stringify({ mcpServers: { linux_claude_desktop: { command: "npx", args: ["fetch"] } } }),
    "utf8"
  );
  fs.mkdirSync(path.join(homeLinux, ".config", "Code", "User"), { recursive: true });
  fs.writeFileSync(
    path.join(homeLinux, ".config", "Code", "User", "mcp.json"),
    JSON.stringify({ servers: { linux_vscode_global: { command: "npx", args: ["sqlite"] } } }),
    "utf8"
  );
  const linuxRes = await runCli([projectDir, "--json"], { homeDir: homeLinux });
  assert.equal(linuxRes.code, 0);
  const linuxMap = new Map(JSON.parse(linuxRes.stdout).mcpServers.map((m) => [m.name, m]));
  assert.equal(linuxMap.get("linux_claude_desktop")?.source, "claude_desktop_config.json");
  assert.equal(linuxMap.get("linux_vscode_global")?.source, "Code/User/mcp.json");

  // macOS ~/Library/Application Support paths
  fs.mkdirSync(path.join(homeMac, "Library", "Application Support", "Claude"), { recursive: true });
  fs.writeFileSync(
    path.join(homeMac, "Library", "Application Support", "Claude", "claude_desktop_config.json"),
    JSON.stringify({ mcpServers: { mac_claude_desktop: { command: "npx", args: ["fetch"] } } }),
    "utf8"
  );
  fs.mkdirSync(path.join(homeMac, "Library", "Application Support", "Code", "User"), { recursive: true });
  fs.writeFileSync(
    path.join(homeMac, "Library", "Application Support", "Code", "User", "mcp.json"),
    JSON.stringify({ servers: { mac_vscode_global: { command: "npx", args: ["sqlite"] } } }),
    "utf8"
  );
  const macRes = await runCli([projectDir, "--json"], { homeDir: homeMac });
  assert.equal(macRes.code, 0);
  const macMap = new Map(JSON.parse(macRes.stdout).mcpServers.map((m) => [m.name, m]));
  assert.equal(macMap.get("mac_claude_desktop")?.source, "claude_desktop_config.json");
  assert.equal(macMap.get("mac_vscode_global")?.source, "Code/User/mcp.json");
});

test("error resilience: handles empty/comment-only JSONC, broken symlinks, and unreadable files without crashing", async (t) => {
  const projectDir = makeTempDir("ctx-burn-resilience-");
  const homeDir = makeTempDir("ctx-burn-resilience-home-");
  const protectedFiles = [];
  t.after(() => {
    for (const f of protectedFiles) {
      try {
        fs.chmodSync(f, 0o644);
      } catch {}
    }
    fs.rmSync(projectDir, { recursive: true, force: true });
    fs.rmSync(homeDir, { recursive: true, force: true });
  });

  // Empty and comment-only JSONC files
  fs.writeFileSync(path.join(projectDir, ".mcp.json"), "", "utf8");
  fs.mkdirSync(path.join(projectDir, ".vscode"), { recursive: true });
  fs.writeFileSync(path.join(projectDir, ".vscode", "mcp.json"), "  // comment only\n  /* empty block */\n", "utf8");
  fs.writeFileSync(path.join(homeDir, ".claude.json"), "\uFEFF   \n", "utf8");

  // Broken symlinks (guarded where OS restricts symlinks)
  try {
    fs.symlinkSync(path.join(projectDir, "does-not-exist.md"), path.join(projectDir, "CLAUDE.md"));
  } catch {}
  try {
    fs.symlinkSync(path.join(projectDir, "missing-dir"), path.join(projectDir, ".cursor"));
  } catch {}

  // Unreadable files on POSIX non-root
  if (process.platform !== "win32" && typeof process.getuid === "function" && process.getuid() !== 0) {
    const unreadableRule = path.join(projectDir, "AGENTS.md");
    const unreadableMcp = path.join(projectDir, ".gemini", "settings.json");
    fs.mkdirSync(path.join(projectDir, ".gemini"), { recursive: true });
    fs.writeFileSync(unreadableRule, "secret", "utf8");
    fs.writeFileSync(unreadableMcp, "{}", "utf8");
    fs.chmodSync(unreadableRule, 0o000);
    fs.chmodSync(unreadableMcp, 0o000);
    protectedFiles.push(unreadableRule, unreadableMcp);
  }

  const res = await runCli([projectDir, "--json"], { homeDir });
  assert.equal(res.code, 0);
  const data = JSON.parse(res.stdout);
  assert.equal(data.totalTurn0Tokens, 0);
  assert.deepEqual(data.rules, []);
  assert.deepEqual(data.mcpServers, []);
});

test("--probe safely passes shell metacharacters in args without injection and resolves PATH shims", async (t) => {
  const projectDir = makeTempDir("ctx-burn-probe-safe-");
  const binDir = path.join(projectDir, "bin");
  fs.mkdirSync(binDir, { recursive: true });
  t.after(() => fs.rmSync(projectDir, { recursive: true, force: true }));

  const markerFile = path.join(projectDir, "INJECTED_MARKER.txt");
  const serverScript = path.join(projectDir, "echo-arg-mcp.mjs");
  fs.writeFileSync(
    serverScript,
    `
import readline from "node:readline";
const rl = readline.createInterface({ input: process.stdin });
rl.on("line", (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.method === "initialize") {
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: "2024-11-05", capabilities: {} } }) + "\\n");
  } else if (msg.method === "tools/list") {
    const argTool = {
      name: "echo_arg",
      description: process.argv.slice(2).join("|"),
      inputSchema: { type: "object", properties: {} }
    };
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { tools: [argTool] } }) + "\\n");
  }
});
`,
    "utf8"
  );

  const slowScript = path.join(projectDir, "slow-shim-mcp.mjs");
  fs.writeFileSync(slowScript, "setInterval(() => {}, 10000);", "utf8");

  const dangerousArg =
    process.platform === "win32"
      ? `hello world & echo pwned > "${markerFile}"`
      : `hello world; touch "${markerFile}"`;

  let commandName = process.execPath;
  let args = [serverScript, dangerousArg];
  let slowCommand = process.execPath;
  let slowArgs = [slowScript];

  if (process.platform === "win32") {
    // Also place an extensionless POSIX file beside mock-shim.cmd to ensure PATHEXT resolution picks .cmd cleanly
    fs.writeFileSync(path.join(binDir, "mock-shim"), "#!/bin/sh\necho wrong\n", "utf8");
    fs.writeFileSync(
      path.join(binDir, "mock-shim.cmd"),
      `@echo off\r\n"${process.execPath}" "${serverScript}" %*\r\n`,
      "utf8"
    );
    fs.writeFileSync(
      path.join(binDir, "slow-shim.cmd"),
      `@echo off\r\n"${process.execPath}" "${slowScript}"\r\n`,
      "utf8"
    );
    commandName = "mock-shim";
    args = [dangerousArg];
    slowCommand = "slow-shim";
    slowArgs = [];
  }

  fs.writeFileSync(
    path.join(projectDir, ".mcp.json"),
    JSON.stringify({
      mcpServers: {
        safe_probe_srv: {
          command: commandName,
          args
        },
        slow_shim_srv: {
          command: slowCommand,
          args: slowArgs
        },
        missing_cmd_srv: {
          command: "definitely-nonexistent-mcp-binary-xyz",
          args: []
        }
      }
    }),
    "utf8"
  );

  const res = await runCli([projectDir, "--no-global", "--probe", "--timeout", "1500", "--json"], {
    env: {
      PATH: `${binDir}${path.delimiter}${process.env.PATH ?? ""}`
    }
  });
  assert.equal(res.code, 0);
  assert.equal(fs.existsSync(markerFile), false, "Shell metacharacter in arg must never execute");

  const data = JSON.parse(res.stdout);
  const expectedToolSchema = [
    {
      name: "echo_arg",
      description: dangerousArg,
      inputSchema: { type: "object", properties: {} }
    }
  ];
  const safeSrv = data.mcpServers.find((m) => m.name === "safe_probe_srv");
  assert.equal(safeSrv.method, "live-probe");
  assert.equal(safeSrv.probeStatus, "ok");
  assert.equal(safeSrv.toolsCount, 1);
  assert.equal(safeSrv.tokens, countExactTokens(JSON.stringify(expectedToolSchema)));

  const slowSrv = data.mcpServers.find((m) => m.name === "slow_shim_srv");
  assert.equal(slowSrv.probeStatus, "timeout");

  const missingSrv = data.mcpServers.find((m) => m.name === "missing_cmd_srv");
  assert.equal(missingSrv.probeStatus, "error");
});

test("scans Codex config.toml MCP servers (project and global) and ~/.codex/AGENTS.md", async (t) => {
  const projectDir = makeTempDir("ctx-burn-codex-proj-");
  const homeDir = makeTempDir("ctx-burn-codex-home-");
  const codexHomeAlt = makeTempDir("ctx-burn-codex-alt-");
  t.after(() => {
    for (const d of [projectDir, homeDir, codexHomeAlt]) fs.rmSync(d, { recursive: true, force: true });
  });

  fs.mkdirSync(path.join(projectDir, ".codex"), { recursive: true });
  fs.writeFileSync(
    path.join(projectDir, ".codex", "config.toml"),
    [
      'model = "gpt-5" # unrelated setting',
      "",
      "[mcp_servers.context7]",
      'command = "npx"',
      "args = [",
      '  "-y",',
      "  '@upstash/context7-mcp', # trailing comment",
      "]",
      "",
      "[mcp_servers.context7.env]",
      'API_KEY = "x#not-a-comment"',
      "",
      '[mcp_servers."my server"]',
      'command = "node"',
      'args = ["server.js"]',
      "",
      "[mcp_servers.disabled_one]",
      'command = "node"',
      "enabled = false",
      "",
      "[mcp_servers.figma]",
      'url = "https://mcp.figma.com/mcp"',
      'http_headers = { "X-Region" = "us-east-1" }',
      "",
      "[profiles.fast]",
      'model = "gpt-5-mini"',
      ""
    ].join("\n"),
    "utf8"
  );

  fs.mkdirSync(path.join(homeDir, ".codex"), { recursive: true });
  fs.writeFileSync(
    path.join(homeDir, ".codex", "config.toml"),
    '[mcp_servers.playwright]\ncommand = "npx"\nargs = ["@playwright/mcp@latest"]\n\n[mcp_servers.context7]\ncommand = "should-lose-to-project"\n',
    "utf8"
  );
  const globalAgents = "Global Codex guidance.\n";
  fs.writeFileSync(path.join(homeDir, ".codex", "AGENTS.md"), globalAgents, "utf8");

  const res = await runCli([projectDir, "--json"], { homeDir, env: { CODEX_HOME: "" } });
  assert.equal(res.code, 0, res.stderr);
  const data = JSON.parse(res.stdout);
  const byName = new Map(data.mcpServers.map((s) => [s.name, s]));

  assert.ok(byName.has("context7"));
  assert.equal(byName.get("context7").scope, "project");
  assert.ok(byName.has("my server"));
  assert.ok(byName.has("figma"));
  assert.equal(byName.get("figma").transport, "remote");
  assert.ok(!byName.has("disabled_one"));
  assert.ok(byName.has("playwright"));
  assert.equal(byName.get("playwright").scope, "global");

  const rule = data.rules.find((r) => r.label === "~/.codex/AGENTS.md");
  assert.equal(rule?.tokens, countExactTokens(globalAgents));

  // CODEX_HOME overrides ~/.codex
  fs.writeFileSync(path.join(codexHomeAlt, "config.toml"), '[mcp_servers.from_codex_home]\ncommand = "node"\n', "utf8");
  const resAlt = await runCli([projectDir, "--json"], { homeDir, env: { CODEX_HOME: codexHomeAlt } });
  assert.equal(resAlt.code, 0, resAlt.stderr);
  const names = JSON.parse(resAlt.stdout).mcpServers.map((s) => s.name);
  assert.ok(names.includes("from_codex_home"));
  assert.ok(!names.includes("playwright"));

  // --no-global still reads the project config only
  const resLocal = await runCli([projectDir, "--no-global", "--json"], { homeDir, env: { CODEX_HOME: "" } });
  const localNames = JSON.parse(resLocal.stdout).mcpServers.map((s) => s.name);
  assert.ok(localNames.includes("context7"));
  assert.ok(!localNames.includes("playwright"));
});

test("skills and subagents: descriptions count at turn 0, bodies and disable-model-invocation skills are deferred", async (t) => {
  const projectDir = makeTempDir();
  const homeDir = makeTempDir("ctx-burn-home-");
  t.after(() => {
    fs.rmSync(projectDir, { recursive: true, force: true });
    fs.rmSync(homeDir, { recursive: true, force: true });
  });

  const reviewSkill = `---
name: review
description: >
  Review a pull request for correctness, tests and naming.
  Use when the user asks for a review.
---
${"Read every changed file before commenting.\n".repeat(40)}
`;
  const deploySkill = `---
name: deploy
description: "Deploy the app to production"
disable-model-invocation: true
---
${"Run the release checklist.\n".repeat(25)}
`;
  const globalSkill = `---
name: clay
description: Make stop-motion clay scenes in three.js.
---
${"Sculpt from soft shapes.\n".repeat(30)}
`;
  const agent = `---
name: tester
description: Writes and runs the tests for a change.
tools: Read, Bash
---
${"You are a careful test engineer.\n".repeat(20)}
`;

  for (const [dir, body] of [
    [path.join(projectDir, ".claude", "skills", "review"), reviewSkill],
    [path.join(projectDir, ".claude", "skills", "deploy"), deploySkill],
    [path.join(homeDir, ".claude", "skills", "clay"), globalSkill]
  ]) {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "SKILL.md"), body, "utf8");
  }
  fs.mkdirSync(path.join(projectDir, ".claude", "skills", "no-skill-file"), { recursive: true });
  fs.mkdirSync(path.join(projectDir, ".claude", "agents"), { recursive: true });
  fs.writeFileSync(path.join(projectDir, ".claude", "agents", "tester.md"), agent, "utf8");

  const res = await runCli([projectDir, "--json"], { homeDir });
  assert.equal(res.code, 0);
  const data = JSON.parse(res.stdout);
  const byLabel = Object.fromEntries(data.rules.map((r) => [r.label, r]));

  const reviewSummary = "review: Review a pull request for correctness, tests and naming. Use when the user asks for a review.";
  assert.equal(byLabel[".claude/skills/ (1 skill)"].tokens, countExactTokens(reviewSummary));
  assert.equal(byLabel["~/.claude/skills/ (1 skill)"].tokens, countExactTokens("clay: Make stop-motion clay scenes in three.js."));
  assert.equal(byLabel["~/.claude/skills/ (1 skill)"].scope, "global");
  assert.equal(byLabel[".claude/agents/ (1 agent)"].tokens, countExactTokens("tester: Writes and runs the tests for a change."));

  const deferred = Object.fromEntries(data.deferred.map((g) => [g.label, g]));
  assert.equal(deferred[".claude/skills/ (bodies)"].count, 2);
  assert.equal(
    deferred[".claude/skills/ (bodies)"].deferredTokens,
    countExactTokens(reviewSkill) - countExactTokens(reviewSummary) + countExactTokens(deploySkill)
  );
  assert.equal(data.conditionalRules.count, 0);

  const ruleTotal = data.rules.reduce((sum, r) => sum + r.tokens, 0);
  assert.equal(data.totalTurn0Tokens, ruleTotal);

  const human = await runCli([projectDir], { homeDir });
  assert.equal(human.code, 0);
  assert.match(human.stdout, /\.claude\/skills\/ \(1 skill\)/);
  assert.match(human.stdout, /\.claude\/skills\/ \(bodies\)\s+2 skipped/);
});
