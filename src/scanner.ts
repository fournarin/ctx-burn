import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { encode } from "gpt-tokenizer/encoding/o200k_base";
import { readCodexMcpServers } from "./codex-toml.js";

export interface RuleItem {
  label: string;
  scope: "project" | "global";
  tokens: number;
  bytes: number;
}

export interface ConditionalRuleSummary {
  count: number;
  deferredTokens: number;
}

/** Text that is on disk but only enters the context when something asks for it. */
export interface DeferredGroup {
  label: string;
  count: number;
  deferredTokens: number;
}

export interface RuleScanResult {
  rules: RuleItem[];
  conditionalRules: ConditionalRuleSummary;
  deferred: DeferredGroup[];
}

export interface McpServerConfig {
  name: string;
  source: string;
  scope: "project" | "global";
  transport: "stdio" | "remote";
  command?: string;
  args: string[];
  url?: string;
  env?: Record<string, string>;
}

const SPECIAL_TOKEN_OPTS = { disallowedSpecial: new Set<string>() };

/** Count exact BPE tokens (o200k_base), treating special-token literals as plain text. */
export function countTokens(text: string): number {
  if (!text) return 0;
  return encode(text, SPECIAL_TOKEN_OPTS).length;
}

function readFileSafe(filePath: string): string | null {
  try {
    const stat = fs.statSync(filePath);
    if (stat.isFile()) {
      return fs.readFileSync(filePath, "utf8");
    }
  } catch {
    return null;
  }
  return null;
}

function safeHomedir(): string {
  try {
    const h = os.homedir();
    if (h) return h;
  } catch {}
  return process.env.HOME || process.env.USERPROFILE || "";
}

function normalizePathForMatch(input: string, caseInsensitive = process.platform === "win32"): string {
  let p = input.trim().replace(/\\/g, "/");
  if (p.startsWith("//")) {
    p = "//" + p.slice(2).replace(/\/+/g, "/");
  } else {
    p = p.replace(/\/+/g, "/");
  }
  p = p.replace(/^([A-Za-z]):/, (_, drive: string) => `${drive.toLowerCase()}:`);
  if (p.length > 1 && !/^[a-z]:\/$/.test(p)) {
    p = p.replace(/\/+$/, "");
  }
  return caseInsensitive ? p.toLowerCase() : p;
}

function safeRealpath(targetPath: string): string {
  try {
    return fs.realpathSync(targetPath);
  } catch {
    return targetPath;
  }
}

interface MdcFrontmatter {
  alwaysApply?: boolean;
  hasGlobs: boolean;
  hasDescription: boolean;
}

function stripYamlQuotes(value: string): string {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2)
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function isEmptyYamlValue(value: string): boolean {
  const clean = stripYamlQuotes(value);
  return clean === "" || clean === "[]" || clean === "null" || clean === "~";
}

function parseMdcFrontmatter(content: string): MdcFrontmatter | null {
  const normalized = content.replace(/^\uFEFF/, "");
  const lines = normalized.split(/\r?\n/);
  if (lines[0]?.trim() !== "---") return null;

  let endIdx = -1;
  for (let i = 1; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (trimmed === "---" || trimmed === "...") {
      endIdx = i;
      break;
    }
  }
  if (endIdx === -1) return null;

  const fmLines = lines.slice(1, endIdx);
  let alwaysApply: boolean | undefined;
  let hasGlobs = false;
  let hasDescription = false;
  let activeKey: "globs" | "description" | null = null;

  for (const rawLine of fmLines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;

    // Handle indented continuation / YAML list items for globs or description.
    if (/^\s+/.test(rawLine) && activeKey) {
      if (activeKey === "globs") {
        const item = trimmed.replace(/^-\s*/, "");
        if (!isEmptyYamlValue(item)) hasGlobs = true;
      } else if (activeKey === "description") {
        if (!isEmptyYamlValue(trimmed)) hasDescription = true;
      }
      continue;
    }

    const kvMatch = rawLine.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
    if (!kvMatch) {
      activeKey = null;
      continue;
    }

    const key = kvMatch[1];
    // Strip unquoted trailing YAML comment on the same line.
    let val = kvMatch[2].trim();
    if (!val.startsWith('"') && !val.startsWith("'")) {
      const hashIdx = val.indexOf(" #");
      if (hashIdx !== -1) val = val.slice(0, hashIdx).trim();
    }

    if (key === "alwaysApply") {
      activeKey = null;
      const clean = stripYamlQuotes(val).toLowerCase();
      if (clean === "true") alwaysApply = true;
      else if (clean === "false") alwaysApply = false;
    } else if (key === "globs") {
      activeKey = "globs";
      if (val && !isEmptyYamlValue(val)) hasGlobs = true;
    } else if (key === "description") {
      activeKey = "description";
      if (val && val !== "|" && val !== ">" && !isEmptyYamlValue(val)) hasDescription = true;
    } else {
      activeKey = null;
    }
  }

  return { alwaysApply, hasGlobs, hasDescription };
}

function isMdcAlwaysLoaded(content: string): boolean {
  const fm = parseMdcFrontmatter(content);
  if (!fm) return true;
  if (fm.alwaysApply === true) return true;
  if (fm.alwaysApply === false) return false;
  // Legacy Cursor rule behavior: no globs and no description means always-on.
  return !fm.hasGlobs && !fm.hasDescription;
}

function collectRuleFilesRecursive(rootDir: string, extensions: string[]): string[] {
  try {
    const rootStat = fs.lstatSync(rootDir);
    if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) return [];
  } catch {
    return [];
  }

  const collected: string[] = [];

  const walk = (dir: string) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (entry.isFile() && extensions.some((ext) => entry.name.toLowerCase().endsWith(ext))) {
        collected.push(fullPath);
      }
    }
  };

  walk(rootDir);
  return collected;
}

interface DirScanOutcome {
  item: RuleItem | null;
  conditionalCount: number;
  deferredTokens: number;
}

function scanRuleDirectory(
  dirPath: string,
  labelPrefix: string,
  extensions: string[],
  checkMdcFrontmatter: boolean
): DirScanOutcome {
  const files = collectRuleFilesRecursive(dirPath, extensions);
  if (files.length === 0) {
    return { item: null, conditionalCount: 0, deferredTokens: 0 };
  }

  const loadedContents: string[] = [];
  let conditionalCount = 0;
  let deferredTokens = 0;

  for (const filePath of files) {
    const text = readFileSafe(filePath);
    if (text === null) continue;

    if (checkMdcFrontmatter && filePath.toLowerCase().endsWith(".mdc") && !isMdcAlwaysLoaded(text)) {
      conditionalCount += 1;
      deferredTokens += countTokens(text);
    } else {
      loadedContents.push(text);
    }
  }

  if (loadedContents.length === 0) {
    return { item: null, conditionalCount, deferredTokens };
  }

  const combined = loadedContents.join("\n");
  const unit = loadedContents.length === 1 ? "file" : "files";
  return {
    item: {
      label: `${labelPrefix} (${loadedContents.length} ${unit})`,
      scope: "project",
      tokens: countTokens(combined),
      bytes: Buffer.byteLength(combined, "utf8")
    },
    conditionalCount,
    deferredTokens
  };
}


interface SkillFrontmatter {
  name: string;
  description: string;
  disableModelInvocation: boolean;
}

/**
 * Read name, description and disable-model-invocation from SKILL.md or agent
 * frontmatter. Descriptions are often long, so folded (>) and literal (|)
 * blocks and indented continuation lines are joined back into one string.
 */
function parseSkillFrontmatter(content: string): SkillFrontmatter | null {
  const lines = content.replace(/^\uFEFF/, "").split(/\r?\n/);
  if (lines[0]?.trim() !== "---") return null;
  let endIdx = -1;
  for (let i = 1; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (trimmed === "---" || trimmed === "...") {
      endIdx = i;
      break;
    }
  }
  if (endIdx === -1) return null;

  const values: Record<string, string> = {};
  let activeKey: string | null = null;
  for (const rawLine of lines.slice(1, endIdx)) {
    if (activeKey && (/^\s+\S/.test(rawLine) || rawLine.trim() === "")) {
      const piece = rawLine.trim();
      if (piece) values[activeKey] = values[activeKey] ? `${values[activeKey]} ${piece}` : piece;
      continue;
    }
    const kv = rawLine.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
    if (!kv) {
      activeKey = null;
      continue;
    }
    const key = kv[1].toLowerCase();
    const raw = kv[2].trim();
    if (/^[>|][-+]?$/.test(raw) || raw === "") {
      values[key] = "";
      activeKey = key;
    } else {
      values[key] = stripYamlQuotes(raw);
      activeKey = raw.startsWith('"') || raw.startsWith("'") ? null : key;
    }
  }

  return {
    name: values.name ?? "",
    description: values.description ?? "",
    disableModelInvocation: (values["disable-model-invocation"] ?? "").toLowerCase() === "true"
  };
}

interface SkillScanOutcome {
  item: RuleItem | null;
  deferred: DeferredGroup | null;
}

/**
 * Skills and subagents load lazily: at session start the agent sees only each
 * one's name and description, and reads the rest when it uses it. So the
 * descriptions count towards turn 0 and the bodies are reported as deferred.
 * A skill with disable-model-invocation: true keeps even its description out
 * until it is called by name, so all of it is deferred.
 */
function scanLazyDefinitions(
  files: string[],
  label: string,
  noun: [string, string],
  scope: "project" | "global"
): SkillScanOutcome {
  const loaded: string[] = [];
  let deferredCount = 0;
  let deferredTokens = 0;

  for (const filePath of files) {
    const text = readFileSafe(filePath);
    if (text === null) continue;
    const fm = parseSkillFrontmatter(text);
    const fallbackName =
      path.basename(filePath).toUpperCase() === "SKILL.MD" ? path.basename(path.dirname(filePath)) : path.basename(filePath, ".md");
    const name = fm?.name || fallbackName;
    const description = fm?.description ?? "";
    deferredCount += 1;
    if (fm?.disableModelInvocation || !description) {
      deferredTokens += countTokens(text);
      continue;
    }
    const summary = `${name}: ${description}`;
    loaded.push(summary);
    deferredTokens += Math.max(0, countTokens(text) - countTokens(summary));
  }

  const combined = loaded.join("\n");
  const unit = loaded.length === 1 ? noun[0] : noun[1];
  return {
    item:
      loaded.length > 0
        ? {
            label: `${label} (${loaded.length} ${unit})`,
            scope,
            tokens: countTokens(combined),
            bytes: Buffer.byteLength(combined, "utf8")
          }
        : null,
    deferred: deferredCount > 0 ? { label: `${label} (bodies)`, count: deferredCount, deferredTokens } : null
  };
}

/** <root>/<skill>/SKILL.md, one level down, skipping symlinks like the rule scanners do. */
function collectSkillFiles(root: string): string[] {
  try {
    const stat = fs.lstatSync(root);
    if (stat.isSymbolicLink() || !stat.isDirectory()) return [];
    return fs
      .readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !entry.isSymbolicLink())
      .map((entry) => path.join(root, entry.name, "SKILL.md"))
      .filter((file) => readFileSafe(file) !== null)
      .sort();
  } catch {
    return [];
  }
}

/** Subagent definitions: <root>/*.md. */
function collectAgentFiles(root: string): string[] {
  try {
    const stat = fs.lstatSync(root);
    if (stat.isSymbolicLink() || !stat.isDirectory()) return [];
    return fs
      .readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith(".md"))
      .map((entry) => path.join(root, entry.name))
      .sort();
  } catch {
    return [];
  }
}

/** Scan project and optional global AI instruction files and recursive rule directories. */
/** Codex keeps its config in $CODEX_HOME, defaulting to ~/.codex. */
function codexHomeDir(home: string): string {
  const fromEnv = process.env.CODEX_HOME?.trim();
  if (fromEnv) return fromEnv;
  return home ? path.join(home, ".codex") : "";
}

export function scanInstructionFiles(cwd: string, includeGlobal = true): RuleScanResult {
  const home = safeHomedir();
  const candidates: Array<{ path: string; label: string; scope: "project" | "global" }> = [
    { path: path.join(cwd, "CLAUDE.md"), label: "CLAUDE.md", scope: "project" },
    { path: path.join(cwd, "CLAUDE.local.md"), label: "CLAUDE.local.md", scope: "project" },
    { path: path.join(cwd, ".claude", "CLAUDE.md"), label: ".claude/CLAUDE.md", scope: "project" },
    { path: path.join(cwd, "AGENTS.md"), label: "AGENTS.md", scope: "project" },
    { path: path.join(cwd, "AGENTS.override.md"), label: "AGENTS.override.md", scope: "project" },
    { path: path.join(cwd, "GEMINI.md"), label: "GEMINI.md", scope: "project" },
    { path: path.join(cwd, ".clinerules"), label: ".clinerules", scope: "project" },
    { path: path.join(cwd, ".cursorrules"), label: ".cursorrules", scope: "project" },
    { path: path.join(cwd, ".windsurfrules"), label: ".windsurfrules", scope: "project" },
    { path: path.join(cwd, ".github", "copilot-instructions.md"), label: ".github/copilot-instructions.md", scope: "project" }
  ];

  if (includeGlobal && home) {
    candidates.push({ path: path.join(home, ".claude", "CLAUDE.md"), label: "~/.claude/CLAUDE.md", scope: "global" });
    const codexHome = codexHomeDir(home);
    if (codexHome) {
      candidates.push(
        { path: path.join(codexHome, "AGENTS.override.md"), label: "~/.codex/AGENTS.override.md", scope: "global" },
        { path: path.join(codexHome, "AGENTS.md"), label: "~/.codex/AGENTS.md", scope: "global" }
      );
    }
  }

  const rules: RuleItem[] = [];
  const seenPaths = new Set<string>();

  for (const item of candidates) {
    const resolvedKey = normalizePathForMatch(safeRealpath(item.path));
    if (seenPaths.has(resolvedKey)) continue;

    const content = readFileSafe(item.path);
    if (content !== null) {
      seenPaths.add(resolvedKey);
      rules.push({
        label: item.label,
        scope: item.scope,
        tokens: countTokens(content),
        bytes: Buffer.byteLength(content, "utf8")
      });
    }
  }

  const dirScans = [
    scanRuleDirectory(path.join(cwd, ".cursor", "rules"), ".cursor/rules/", [".md", ".mdc"], true),
    scanRuleDirectory(path.join(cwd, ".claude", "rules"), ".claude/rules/", [".md"], false),
    scanRuleDirectory(path.join(cwd, ".clinerules"), ".clinerules/", [".md"], false),
    scanRuleDirectory(path.join(cwd, ".github", "instructions"), ".github/instructions/", [".instructions.md"], false)
  ];

  let conditionalCount = 0;
  let deferredTokens = 0;
  for (const dirResult of dirScans) {
    if (dirResult.item) rules.push(dirResult.item);
    conditionalCount += dirResult.conditionalCount;
    deferredTokens += dirResult.deferredTokens;
  }

  const deferred: DeferredGroup[] = [];
  if (conditionalCount > 0) {
    deferred.push({ label: ".cursor/rules/ (conditional)", count: conditionalCount, deferredTokens });
  }

  const lazySources: Array<{ files: string[]; label: string; noun: [string, string]; scope: "project" | "global" }> = [
    { files: collectSkillFiles(path.join(cwd, ".claude", "skills")), label: ".claude/skills/", noun: ["skill", "skills"], scope: "project" },
    { files: collectSkillFiles(path.join(cwd, ".agents", "skills")), label: ".agents/skills/", noun: ["skill", "skills"], scope: "project" },
    { files: collectAgentFiles(path.join(cwd, ".claude", "agents")), label: ".claude/agents/", noun: ["agent", "agents"], scope: "project" }
  ];
  if (includeGlobal && home) {
    const codexHome = codexHomeDir(home);
    lazySources.push(
      { files: collectSkillFiles(path.join(home, ".claude", "skills")), label: "~/.claude/skills/", noun: ["skill", "skills"], scope: "global" },
      { files: collectAgentFiles(path.join(home, ".claude", "agents")), label: "~/.claude/agents/", noun: ["agent", "agents"], scope: "global" }
    );
    if (codexHome) {
      lazySources.push({ files: collectSkillFiles(path.join(codexHome, "skills")), label: "~/.codex/skills/", noun: ["skill", "skills"], scope: "global" });
    }
  }

  const seenLazy = new Set<string>();
  for (const source of lazySources) {
    const files = source.files.filter((file) => {
      const key = normalizePathForMatch(safeRealpath(file));
      if (seenLazy.has(key)) return false;
      seenLazy.add(key);
      return true;
    });
    const outcome = scanLazyDefinitions(files, source.label, source.noun, source.scope);
    if (outcome.item) rules.push(outcome.item);
    if (outcome.deferred) deferred.push(outcome.deferred);
  }

  return {
    rules: rules.sort((a, b) => b.tokens - a.tokens),
    conditionalRules: { count: conditionalCount, deferredTokens },
    deferred
  };
}

/** Strip // and /* *\/ comments outside JSON string literals. */
function stripJsonComments(input: string): string {
  let out = "";
  let inString = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (inString) {
      out += ch;
      if (ch === "\\" && i + 1 < input.length) {
        out += input[i + 1];
        i += 1;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      out += ch;
    } else if (ch === "/" && input[i + 1] === "/") {
      while (i < input.length && input[i] !== "\n" && input[i] !== "\r") {
        i += 1;
      }
      i -= 1;
    } else if (ch === "/" && input[i + 1] === "*") {
      i += 2;
      while (i < input.length && !(input[i] === "*" && input[i + 1] === "/")) {
        i += 1;
      }
      i += 1;
    } else {
      out += ch;
    }
  }

  return out;
}

/** Remove trailing commas before } or ] outside JSON string literals. */
function stripTrailingCommas(input: string): string {
  let out = "";
  let inString = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (inString) {
      out += ch;
      if (ch === "\\" && i + 1 < input.length) {
        out += input[i + 1];
        i += 1;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      out += ch;
    } else if (ch === ",") {
      let j = i + 1;
      while (j < input.length && /\s/.test(input[j])) {
        j += 1;
      }
      if (input[j] !== "}" && input[j] !== "]") {
        out += ch;
      }
    } else {
      out += ch;
    }
  }

  return out;
}

function parseJsoncObject(raw: string): Record<string, unknown> | null {
  try {
    const clean = stripTrailingCommas(stripJsonComments(raw.replace(/^\uFEFF/, "")));
    const parsed = JSON.parse(clean) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

function sanitizeEnv(raw: unknown): Record<string, string> | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === "string") out[k] = v;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function collectServerMap(
  map: unknown,
  sourceLabel: string,
  scope: "project" | "global",
  out: McpServerConfig[]
): void {
  if (!map || typeof map !== "object" || Array.isArray(map)) return;

  for (const [name, rawCfg] of Object.entries(map)) {
    if (!rawCfg || typeof rawCfg !== "object" || Array.isArray(rawCfg)) continue;
    const cfg = rawCfg as Record<string, unknown>;

    if (cfg.disabled === true || cfg.enabled === false) continue;

    if (typeof cfg.command === "string" && cfg.command.trim().length > 0) {
      out.push({
        name,
        source: sourceLabel,
        scope,
        transport: "stdio",
        command: cfg.command,
        args: Array.isArray(cfg.args) ? cfg.args.filter((a): a is string => typeof a === "string") : [],
        env: sanitizeEnv(cfg.env)
      });
    } else {
      const urlCandidate =
        (typeof cfg.url === "string" && cfg.url.trim()) ||
        (typeof cfg.httpUrl === "string" && cfg.httpUrl.trim()) ||
        (typeof cfg.serverUrl === "string" && cfg.serverUrl.trim()) ||
        "";
      if (urlCandidate) {
        out.push({
          name,
          source: sourceLabel,
          scope,
          transport: "remote",
          args: [],
          url: urlCandidate
        });
      }
    }
  }
}

function resolveClaudeProjectEntry(obj: Record<string, unknown>, cwd: string): Record<string, unknown> | null {
  if (!obj.projects || typeof obj.projects !== "object" || Array.isArray(obj.projects)) return null;
  const projects = obj.projects as Record<string, unknown>;
  const resolvedCwd = safeRealpath(cwd);

  const directKey = Object.hasOwn(projects, cwd)
    ? cwd
    : Object.hasOwn(projects, resolvedCwd)
      ? resolvedCwd
      : null;
  if (directKey) {
    const entry = projects[directKey];
    return entry && typeof entry === "object" && !Array.isArray(entry)
      ? (entry as Record<string, unknown>)
      : null;
  }

  const targetNorms = new Set([
    normalizePathForMatch(cwd),
    normalizePathForMatch(resolvedCwd)
  ]);

  for (const [k, entry] of Object.entries(projects)) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    if (targetNorms.has(normalizePathForMatch(k))) {
      return entry as Record<string, unknown>;
    }
  }
  return null;
}

type ServerMapKey = "mcpServers" | "servers";

function collectConfiguredServerMaps(
  parsed: Record<string, unknown>,
  label: string,
  scope: "project" | "global",
  keys: readonly ServerMapKey[],
  out: McpServerConfig[]
): void {
  for (const key of keys) {
    collectServerMap(parsed[key], label, scope, out);
  }
}

/** Scan project and optional global MCP server configs with JSONC support and deduplication. */
export function scanMcpConfigs(cwd: string, includeGlobal = true): McpServerConfig[] {
  const home = safeHomedir();
  const claudeJsonPath = home ? path.join(home, ".claude.json") : "";
  const claudeJsonRaw = claudeJsonPath ? readFileSafe(claudeJsonPath) : null;
  const claudeJsonObj = claudeJsonRaw ? parseJsoncObject(claudeJsonRaw) : null;
  const claudeProjectEntry = claudeJsonObj ? resolveClaudeProjectEntry(claudeJsonObj, cwd) : null;

  const disabledMcpjson = new Set<string>();
  if (claudeProjectEntry && Array.isArray(claudeProjectEntry.disabledMcpjsonServers)) {
    for (const name of claudeProjectEntry.disabledMcpjsonServers) {
      if (typeof name === "string") disabledMcpjson.add(name);
    }
  }

  const projectConfigFiles: Array<{
    path: string;
    label: string;
    filterDisabledMcpjson: boolean;
    keys: readonly ServerMapKey[];
  }> = [
    { path: path.join(cwd, ".mcp.json"), label: ".mcp.json", filterDisabledMcpjson: true, keys: ["mcpServers", "servers"] },
    { path: path.join(cwd, ".cursor", "mcp.json"), label: ".cursor/mcp.json", filterDisabledMcpjson: false, keys: ["mcpServers", "servers"] },
    { path: path.join(cwd, ".vscode", "mcp.json"), label: ".vscode/mcp.json", filterDisabledMcpjson: false, keys: ["mcpServers", "servers"] },
    { path: path.join(cwd, ".gemini", "settings.json"), label: ".gemini/settings.json", filterDisabledMcpjson: false, keys: ["mcpServers"] }
  ];

  const candidateServers: McpServerConfig[] = [];
  const seenConfigPaths = new Set<string>();

  for (const cfg of projectConfigFiles) {
    const resolvedKey = normalizePathForMatch(safeRealpath(cfg.path));
    if (seenConfigPaths.has(resolvedKey)) continue;

    const raw = readFileSafe(cfg.path);
    if (!raw) continue;
    const parsed = parseJsoncObject(raw);
    if (!parsed) continue;
    seenConfigPaths.add(resolvedKey);

    const localBatch: McpServerConfig[] = [];
    collectConfiguredServerMaps(parsed, cfg.label, "project", cfg.keys, localBatch);

    for (const srv of localBatch) {
      if (cfg.filterDisabledMcpjson && disabledMcpjson.has(srv.name)) continue;
      candidateServers.push(srv);
    }
  }

  const projectCodexToml = path.join(cwd, ".codex", "config.toml");
  {
    const resolvedKey = normalizePathForMatch(safeRealpath(projectCodexToml));
    const raw = seenConfigPaths.has(resolvedKey) ? null : readFileSafe(projectCodexToml);
    if (raw) {
      seenConfigPaths.add(resolvedKey);
      collectServerMap(readCodexMcpServers(raw), ".codex/config.toml", "project", candidateServers);
    }
  }

  if (claudeProjectEntry) {
    collectConfiguredServerMaps(claudeProjectEntry, "~/.claude.json (project)", "project", ["mcpServers", "servers"], candidateServers);
  }

  if (includeGlobal && home) {
    if (claudeJsonObj) {
      collectConfiguredServerMaps(claudeJsonObj, "~/.claude.json", "global", ["mcpServers", "servers"], candidateServers);
    }

    const globalFiles: Array<{
      path: string;
      label: string;
      keys: readonly ServerMapKey[];
    }> = [
      { path: path.join(home, ".cursor", "mcp.json"), label: "~/.cursor/mcp.json", keys: ["mcpServers", "servers"] },
      { path: path.join(home, ".codeium", "windsurf", "mcp_config.json"), label: "~/.codeium/windsurf/mcp_config.json", keys: ["mcpServers", "servers"] },
      { path: path.join(home, ".gemini", "settings.json"), label: "~/.gemini/settings.json", keys: ["mcpServers"] },
      { path: path.join(home, "Library", "Application Support", "Claude", "claude_desktop_config.json"), label: "claude_desktop_config.json", keys: ["mcpServers", "servers"] },
      { path: path.join(home, ".config", "Claude", "claude_desktop_config.json"), label: "claude_desktop_config.json", keys: ["mcpServers", "servers"] },
      { path: path.join(home, "Library", "Application Support", "Code", "User", "mcp.json"), label: "Code/User/mcp.json", keys: ["mcpServers", "servers"] },
      { path: path.join(home, ".config", "Code", "User", "mcp.json"), label: "Code/User/mcp.json", keys: ["mcpServers", "servers"] }
    ];

    const xdgConfigHome = process.env.XDG_CONFIG_HOME?.trim();
    if (xdgConfigHome) {
      globalFiles.push(
        { path: path.join(xdgConfigHome, "Claude", "claude_desktop_config.json"), label: "claude_desktop_config.json", keys: ["mcpServers", "servers"] },
        { path: path.join(xdgConfigHome, "Code", "User", "mcp.json"), label: "Code/User/mcp.json", keys: ["mcpServers", "servers"] }
      );
    }

    const appData = process.env.APPDATA || (process.platform === "win32" ? path.join(home, "AppData", "Roaming") : "");
    if (appData) {
      globalFiles.push(
        { path: path.join(appData, "Claude", "claude_desktop_config.json"), label: "claude_desktop_config.json", keys: ["mcpServers", "servers"] },
        { path: path.join(appData, "Code", "User", "mcp.json"), label: "Code/User/mcp.json", keys: ["mcpServers", "servers"] }
      );
    }

    for (const cfg of globalFiles) {
      const resolvedKey = normalizePathForMatch(safeRealpath(cfg.path));
      if (seenConfigPaths.has(resolvedKey)) continue;

      const raw = readFileSafe(cfg.path);
      if (!raw) continue;
      const parsed = parseJsoncObject(raw);
      if (!parsed) continue;
      seenConfigPaths.add(resolvedKey);

      collectConfiguredServerMaps(parsed, cfg.label, "global", cfg.keys, candidateServers);
    }

    const codexHome = codexHomeDir(home);
    if (codexHome) {
      const codexToml = path.join(codexHome, "config.toml");
      const resolvedKey = normalizePathForMatch(safeRealpath(codexToml));
      const raw = seenConfigPaths.has(resolvedKey) ? null : readFileSafe(codexToml);
      if (raw) {
        seenConfigPaths.add(resolvedKey);
        collectServerMap(readCodexMcpServers(raw), "~/.codex/config.toml", "global", candidateServers);
      }
    }
  }

  // Project configs are collected before global configs, so deduping by name preserves project precedence.
  const deduped: McpServerConfig[] = [];
  const seenNames = new Set<string>();
  for (const srv of candidateServers) {
    if (seenNames.has(srv.name)) continue;
    seenNames.add(srv.name);
    deduped.push(srv);
  }

  return deduped;
}
