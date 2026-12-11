import fs from "node:fs";
import path from "node:path";
import { ChildProcessByStdio, spawn } from "node:child_process";
import { Readable, Writable } from "node:stream";
import { McpServerConfig, countTokens } from "./scanner.js";

export const DEFAULT_PROBE_TIMEOUT_MS = 6000;

export type ProbeStatus = "ok" | "timeout" | "error" | "remote";

export interface McpAuditResult {
  name: string;
  source: string;
  scope: "project" | "global";
  transport: "stdio" | "remote";
  toolsCount: number;
  tokens: number;
  toolTokens?: number;
  instructionTokens?: number;
  method: "live-probe" | "benchmark" | "heuristic";
  probeStatus?: ProbeStatus;
}

// Measured with `ctx-burn --probe` (o200k_base, tools/list + initialize instructions)
// on 2026-12-11. See docs/mcp-token-costs.md for versions and method.
// Order matters: the first matching entry wins, so specific packages come first.
const KNOWN_MCP_FOOTPRINTS: Array<{ match: RegExp; tools: number; tokens: number }> = [
  { match: /@sentry\/mcp-server|sentry/i, tools: 79, tokens: 71484 },
  { match: /firecrawl/i, tools: 39, tokens: 41290 },
  { match: /mongodb-mcp-server|mongodb/i, tools: 27, tokens: 17986 },
  { match: /notion/i, tools: 24, tokens: 17500 },
  { match: /desktop-commander/i, tools: 25, tokens: 10323 },
  { match: /chrome-devtools/i, tools: 37, tokens: 8089 },
  { match: /heroku/i, tools: 35, tokens: 7063 },
  { match: /playwright/i, tools: 25, tokens: 4717 },
  { match: /server-github/i, tools: 26, tokens: 3548 },
  { match: /github/i, tools: 42, tokens: 16420 },
  { match: /filesystem/i, tools: 14, tokens: 2881 },
  { match: /\bmemory\b/i, tools: 9, tokens: 2448 },
  { match: /mcp-server-git\b/i, tools: 14, tokens: 2256 },
  { match: /server-everything/i, tools: 13, tokens: 2137 },
  { match: /context7/i, tools: 2, tokens: 1699 },
  { match: /tavily/i, tools: 5, tokens: 1653 },
  { match: /\bexa\b|exa-mcp/i, tools: 3, tokens: 1500 },
  { match: /mcp-server-time/i, tools: 3, tokens: 1052 },
  { match: /sequential-thinking/i, tools: 1, tokens: 1004 },
  { match: /figma-developer-mcp/i, tools: 2, tokens: 953 },
  { match: /figma/i, tools: 14, tokens: 5620 },
  { match: /slack/i, tools: 8, tokens: 681 },
  { match: /puppeteer/i, tools: 7, tokens: 540 },
  { match: /\bfetch\b/i, tools: 1, tokens: 326 },
  { match: /brave-search/i, tools: 2, tokens: 319 },
  // Not re-measured: need a live account to list tools, or not tested yet.
  { match: /supabase/i, tools: 20, tokens: 7850 },
  { match: /stripe/i, tools: 22, tokens: 8640 },
  { match: /postgres|\bpg\b/i, tools: 6, tokens: 1180 },
  { match: /sqlite/i, tools: 6, tokens: 1320 },
  { match: /qdrant/i, tools: 4, tokens: 1240 },
  { match: /linear/i, tools: 18, tokens: 6900 },
  { match: /jira|atlassian/i, tools: 25, tokens: 9400 },
  { match: /vercel/i, tools: 16, tokens: 5980 },
  { match: /cloudflare/i, tools: 21, tokens: 8120 },
  { match: /docker/i, tools: 15, tokens: 5120 }
];

function estimateFromRegistry(srv: McpServerConfig, probeStatus?: ProbeStatus): McpAuditResult {
  const fingerprint = `${srv.name} ${srv.command ?? ""} ${srv.args.join(" ")} ${srv.url ?? ""}`;
  for (const entry of KNOWN_MCP_FOOTPRINTS) {
    if (entry.match.test(fingerprint)) {
      return {
        name: srv.name,
        source: srv.source,
        scope: srv.scope,
        transport: srv.transport,
        toolsCount: entry.tools,
        tokens: entry.tokens,
        method: "benchmark",
        ...(probeStatus ? { probeStatus } : {})
      };
    }
  }
  return {
    name: srv.name,
    source: srv.source,
    scope: srv.scope,
    transport: srv.transport,
    toolsCount: 8,
    tokens: 3040,
    method: "heuristic",
    ...(probeStatus ? { probeStatus } : {})
  };
}

function safeWriteJsonLine(stream: Writable, payload: unknown): boolean {
  try {
    if (stream.destroyed || !stream.writable) return false;
    stream.write(JSON.stringify(payload) + "\n");
    return true;
  } catch {
    return false;
  }
}

function getEnvValueCaseInsensitive(env: Record<string, string | undefined>, name: string): string {
  if (typeof env[name] === "string") return env[name]!;
  const upper = name.toUpperCase();
  for (const [k, v] of Object.entries(env)) {
    if (k.toUpperCase() === upper && typeof v === "string") return v;
  }
  return "";
}

function mergeChildEnv(
  base: NodeJS.ProcessEnv,
  overrides?: Record<string, string>
): Record<string, string | undefined> {
  const merged: Record<string, string | undefined> = { ...base };
  if (!overrides) return merged;

  if (process.platform === "win32") {
    const existingKeys = new Map<string, string>();
    for (const k of Object.keys(merged)) {
      existingKeys.set(k.toUpperCase(), k);
    }
    for (const [k, v] of Object.entries(overrides)) {
      const existingKey = existingKeys.get(k.toUpperCase());
      if (existingKey && existingKey !== k) {
        delete merged[existingKey];
      }
      merged[k] = v;
      existingKeys.set(k.toUpperCase(), k);
    }
  } else {
    Object.assign(merged, overrides);
  }
  return merged;
}

function isExistingFile(filePath: string): boolean {
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function resolveWindowsCommand(command: string, env: Record<string, string | undefined>): string {
  const trimmed = command.trim();
  const hasSeparator = trimmed.includes("/") || trimmed.includes("\\") || /^[A-Za-z]:/.test(trimmed);
  const pathExtsRaw = getEnvValueCaseInsensitive(env, "PATHEXT") || ".COM;.EXE;.BAT;.CMD";
  const pathExts = pathExtsRaw
    .split(";")
    .map((e) => e.trim())
    .filter(Boolean);
  const hasExt = path.extname(trimmed).length > 0;

  if (hasSeparator) {
    if (hasExt && isExistingFile(trimmed)) return trimmed;
    if (!hasExt) {
      for (const ext of pathExts) {
        const candidate = `${trimmed}${ext}`;
        if (isExistingFile(candidate)) return candidate;
      }
    }
    if (isExistingFile(trimmed)) return trimmed;
    return trimmed;
  }

  const pathDirs = getEnvValueCaseInsensitive(env, "PATH")
    .split(path.delimiter)
    .map((d) => d.trim().replace(/^"(.*)"$/, "$1"))
    .filter(Boolean);

  for (const dir of pathDirs) {
    const base = path.join(dir, trimmed);
    if (hasExt && isExistingFile(base)) return base;
    for (const ext of pathExts) {
      const candidate = `${base}${ext}`;
      if (isExistingFile(candidate)) return candidate;
    }
  }

  return trimmed;
}

function escapeCmdArgForBatch(arg: string): string {
  let escaped = arg.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\*)$/, "$1$1");
  escaped = `"${escaped}"`;
  const escapeMeta = (s: string) => s.replace(/[()%!^"<>&|]/g, "^$&");
  return escapeMeta(escapeMeta(escaped));
}

interface SpawnSpec {
  file: string;
  args: string[];
  windowsVerbatimArguments: boolean;
}

function buildSpawnSpec(
  command: string,
  args: string[],
  env: Record<string, string | undefined>
): SpawnSpec | null {
  if (process.platform !== "win32") {
    return { file: command, args, windowsVerbatimArguments: false };
  }

  const resolved = resolveWindowsCommand(command, env);
  if (!/\.(cmd|bat)$/i.test(resolved)) {
    return { file: resolved, args, windowsVerbatimArguments: false };
  }

  // Reject characters that cannot be safely neutralized when invoking cmd.exe /c for .cmd/.bat shims.
  if (/[\0\r\n"%]/.test(resolved) || args.some((a) => /[\0\r\n]/.test(a))) {
    return null;
  }

  const escapedArgs = args.map(escapeCmdArgForBatch);
  const inner = escapedArgs.length > 0 ? `"${resolved}" ${escapedArgs.join(" ")}` : `"${resolved}"`;
  const comspec = getEnvValueCaseInsensitive(env, "ComSpec") || "cmd.exe";
  return {
    file: comspec,
    args: ["/d", "/s", "/c", `"${inner}"`],
    windowsVerbatimArguments: true
  };
}

function sendSignalToTree(
  child: ChildProcessByStdio<Writable, Readable, null>,
  detachedGroup: boolean,
  signal: NodeJS.Signals
): void {
  if (detachedGroup && child.pid && process.platform !== "win32") {
    try {
      process.kill(-child.pid, signal);
      return;
    } catch {
      // Fall back to direct child signal if process group no longer exists.
    }
  }
  try {
    child.kill(signal);
  } catch {}
}

function cleanupChildProcess(
  child: ChildProcessByStdio<Writable, Readable, null>,
  detachedGroup: boolean
): Promise<void> {
  try {
    child.stdin.destroy();
    child.stdout.destroy();
  } catch {}

  if (child.exitCode !== null || child.signalCode !== null) {
    try {
      child.unref();
    } catch {}
    return Promise.resolve();
  }

  if (process.platform === "win32" && child.pid) {
    return new Promise((done) => {
      let finished = false;
      const finishCleanup = () => {
        if (finished) return;
        finished = true;
        clearTimeout(fallbackTimer);
        try {
          child.unref();
        } catch {}
        done();
      };

      child.once("exit", finishCleanup);

      try {
        const killer = spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
          stdio: "ignore",
          windowsHide: true
        });
        killer.unref();
        killer.on("error", () => {
          try {
            child.kill("SIGKILL");
          } catch {}
          finishCleanup();
        });
        killer.on("exit", () => {
          if (child.exitCode === null && child.signalCode === null) {
            try {
              child.kill("SIGKILL");
            } catch {}
          }
          finishCleanup();
        });
      } catch {
        try {
          child.kill("SIGKILL");
        } catch {}
        finishCleanup();
        return;
      }

      const fallbackTimer = setTimeout(() => {
        try {
          child.kill("SIGKILL");
        } catch {}
        finishCleanup();
      }, 1500);
      fallbackTimer.unref();
    });
  }

  return new Promise((done) => {
    let finished = false;
    const finishCleanup = () => {
      if (finished) return;
      finished = true;
      clearTimeout(escalateTimer);
      try {
        child.unref();
      } catch {}
      done();
    };

    child.once("exit", finishCleanup);
    sendSignalToTree(child, detachedGroup, "SIGTERM");

    // Escalate to SIGKILL quickly so stubborn wrappers (e.g. npx) never leave zombies.
    const escalateTimer = setTimeout(() => {
      sendSignalToTree(child, detachedGroup, "SIGKILL");
      finishCleanup();
    }, 100);
    escalateTimer.unref();
  });
}

type ProbeOutcome =
  | { status: "ok"; result: McpAuditResult }
  | { status: "timeout" | "error" | "remote"; result: null };

function probeLiveStdioServer(
  srv: McpServerConfig,
  timeoutMs: number,
  clientVersion: string
): Promise<ProbeOutcome> {
  if (srv.transport !== "stdio" || !srv.command) {
    return Promise.resolve({ status: "remote", result: null });
  }

  return new Promise((resolve) => {
    const isWin = process.platform === "win32";
    const detachedGroup = !isWin;
    const childEnv = mergeChildEnv(process.env, srv.env);
    const spawnSpec = buildSpawnSpec(srv.command!, srv.args, childEnv);
    if (!spawnSpec) {
      resolve({ status: "error", result: null });
      return;
    }

    let child: ChildProcessByStdio<Writable, Readable, null>;

    try {
      child = spawn(spawnSpec.file, spawnSpec.args, {
        env: childEnv,
        stdio: ["pipe", "pipe", "ignore"],
        shell: false,
        windowsVerbatimArguments: spawnSpec.windowsVerbatimArguments,
        detached: detachedGroup,
        windowsHide: true
      });
    } catch {
      resolve({ status: "error", result: null });
      return;
    }

    let settled = false;
    let buffer = "";
    let instructionTokens = 0;
    let exitFallbackTimer: ReturnType<typeof setTimeout> | undefined;

    const finish = (outcome: ProbeOutcome) => {
      if (settled) return;
      settled = true;
      clearTimeout(probeTimer);
      if (exitFallbackTimer) clearTimeout(exitFallbackTimer);
      void cleanupChildProcess(child, detachedGroup).then(() => resolve(outcome));
    };

    const handleLine = (line: string) => {
      const trimmed = line.trim();
      if (!trimmed || settled) return;

      let parsed: unknown;
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        // Ignore non-JSON startup banners emitted on stdout.
        return;
      }

      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return;
      const msg = parsed as {
        id?: unknown;
        result?: { tools?: unknown; instructions?: unknown };
        error?: unknown;
      };

      if (msg.id === 1) {
        if (msg.error || !msg.result) {
          finish({ status: "error", result: null });
          return;
        }
        instructionTokens =
          typeof msg.result.instructions === "string" && msg.result.instructions.length > 0
            ? countTokens(msg.result.instructions)
            : 0;
        const okInit = safeWriteJsonLine(child.stdin, {
          jsonrpc: "2.0",
          method: "notifications/initialized"
        });
        const okList = safeWriteJsonLine(child.stdin, {
          jsonrpc: "2.0",
          id: 2,
          method: "tools/list",
          params: {}
        });
        if (!okInit || !okList) finish({ status: "error", result: null });
      } else if (msg.id === 2) {
        if (msg.error || !Array.isArray(msg.result?.tools)) {
          finish({ status: "error", result: null });
          return;
        }
        const tools = msg.result.tools;
        const serialized = JSON.stringify(tools);
        const toolTokens = countTokens(serialized);
        finish({
          status: "ok",
          result: {
            name: srv.name,
            source: srv.source,
            scope: srv.scope,
            transport: srv.transport,
            toolsCount: tools.length,
            tokens: toolTokens + instructionTokens,
            toolTokens,
            instructionTokens,
            method: "live-probe",
            probeStatus: "ok"
          }
        });
      }
    };

    const probeTimer = setTimeout(() => finish({ status: "timeout", result: null }), timeoutMs);

    child.on("error", () => finish({ status: "error", result: null }));
    child.stdin.on("error", () => finish({ status: "error", result: null }));
    child.stdout.on("error", () => {});

    child.stdout.on("data", (chunk: Buffer) => {
      buffer += chunk.toString("utf8");
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        handleLine(line);
      }
    });

    child.on("exit", () => {
      if (settled) return;
      // Allow a brief window for buffered stdout close before failing fast.
      exitFallbackTimer = setTimeout(() => finish({ status: "error", result: null }), 50);
      exitFallbackTimer.unref();
    });

    child.on("close", () => {
      if (buffer.trim()) handleLine(buffer);
      finish({ status: "error", result: null });
    });

    const sent = safeWriteJsonLine(child.stdin, {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2024-11-05",
        capabilities: {},
        clientInfo: { name: "ctx-burn", version: clientVersion }
      }
    });
    if (!sent) finish({ status: "error", result: null });
  });
}

/** Audit configured MCP servers concurrently using live stdio probes (if requested) or registry estimates. */
export async function auditMcpServers(
  servers: McpServerConfig[],
  liveProbe: boolean,
  timeoutMs = DEFAULT_PROBE_TIMEOUT_MS,
  clientVersion = "0.2.0"
): Promise<McpAuditResult[]> {
  const results = await Promise.all(
    servers.map(async (srv) => {
      if (liveProbe) {
        const outcome = await probeLiveStdioServer(srv, timeoutMs, clientVersion);
        if (outcome.status === "ok") return outcome.result;
        return estimateFromRegistry(srv, outcome.status);
      }
      return estimateFromRegistry(srv);
    })
  );

  return results.sort((a, b) => b.tokens - a.tokens);
}
