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
  method: "live-probe" | "benchmark" | "heuristic";
  probeStatus?: ProbeStatus;
}

const KNOWN_MCP_FOOTPRINTS: Array<{ match: RegExp; tools: number; tokens: number }> = [
  { match: /github/i, tools: 42, tokens: 16420 },
  { match: /playwright/i, tools: 24, tokens: 9810 },
  { match: /chrome-devtools/i, tools: 26, tokens: 10450 },
  { match: /puppeteer/i, tools: 7, tokens: 2450 },
  { match: /filesystem/i, tools: 11, tokens: 3420 },
  { match: /postgres|\bpg\b/i, tools: 6, tokens: 1180 },
  { match: /supabase/i, tools: 20, tokens: 7850 },
  { match: /sqlite/i, tools: 6, tokens: 1320 },
  { match: /qdrant/i, tools: 4, tokens: 1240 },
  { match: /brave-search/i, tools: 2, tokens: 790 },
  { match: /firecrawl/i, tools: 8, tokens: 3560 },
  { match: /tavily|\bexa\b/i, tools: 4, tokens: 1680 },
  { match: /\bfetch\b/i, tools: 1, tokens: 480 },
  { match: /sequential-thinking/i, tools: 1, tokens: 1150 },
  { match: /\bmemory\b/i, tools: 9, tokens: 2640 },
  { match: /context7/i, tools: 2, tokens: 940 },
  { match: /figma/i, tools: 14, tokens: 5620 },
  { match: /linear/i, tools: 18, tokens: 6900 },
  { match: /notion/i, tools: 19, tokens: 7410 },
  { match: /slack/i, tools: 8, tokens: 2890 },
  { match: /sentry/i, tools: 12, tokens: 4380 },
  { match: /stripe/i, tools: 22, tokens: 8640 },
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
    let child: ChildProcessByStdio<Writable, Readable, null>;

    try {
      child = spawn(srv.command!, srv.args, {
        env: { ...process.env, ...(srv.env ?? {}) },
        stdio: ["pipe", "pipe", "ignore"],
        shell: isWin,
        detached: detachedGroup,
        windowsHide: true
      });
    } catch {
      resolve({ status: "error", result: null });
      return;
    }

    let settled = false;
    let buffer = "";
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
        result?: { tools?: unknown };
        error?: unknown;
      };

      if (msg.id === 1) {
        if (msg.error || !msg.result) {
          finish({ status: "error", result: null });
          return;
        }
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
        finish({
          status: "ok",
          result: {
            name: srv.name,
            source: srv.source,
            scope: srv.scope,
            transport: srv.transport,
            toolsCount: tools.length,
            tokens: countTokens(serialized),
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
  clientVersion = "0.1.0"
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
