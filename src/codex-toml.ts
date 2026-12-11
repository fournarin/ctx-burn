/**
 * Minimal TOML reader for Codex `config.toml`.
 * Supports what MCP server tables use: table headers (dotted and quoted keys),
 * strings (basic, literal, multi-line), string arrays (multi-line too),
 * booleans, numbers, and inline tables. Anything else is skipped safely.
 */

type TomlValue = string | number | boolean | TomlValue[] | { [k: string]: TomlValue };
type TomlTable = { [k: string]: TomlValue };

class Reader {
  i = 0;
  constructor(readonly s: string) {}
  peek(): string {
    return this.s[this.i] ?? "";
  }
  eof(): boolean {
    return this.i >= this.s.length;
  }
  skipInline(): void {
    while (!this.eof()) {
      const c = this.peek();
      if (c === " " || c === "\t") this.i++;
      else if (c === "#") {
        while (!this.eof() && this.peek() !== "\n") this.i++;
      } else break;
    }
  }
  skipAll(): void {
    while (!this.eof()) {
      this.skipInline();
      const c = this.peek();
      if (c === "\n" || c === "\r") this.i++;
      else break;
    }
  }
  skipLine(): void {
    while (!this.eof() && this.peek() !== "\n") this.i++;
  }
}

function readBasicString(r: Reader): string {
  if (r.s.startsWith('"""', r.i)) {
    r.i += 3;
    if (r.peek() === "\r") r.i++;
    if (r.peek() === "\n") r.i++;
    let out = "";
    while (!r.eof() && !r.s.startsWith('"""', r.i)) {
      const c = r.s[r.i++];
      out += c === "\\" ? readEscape(r) : c;
    }
    r.i += 3;
    return out;
  }
  r.i++;
  let out = "";
  while (!r.eof()) {
    const c = r.s[r.i++];
    if (c === '"') return out;
    if (c === "\n") throw new Error("unterminated string");
    out += c === "\\" ? readEscape(r) : c;
  }
  throw new Error("unterminated string");
}

function readEscape(r: Reader): string {
  const c = r.s[r.i++];
  switch (c) {
    case "n": return "\n";
    case "t": return "\t";
    case "r": return "\r";
    case "b": return "\b";
    case "f": return "\f";
    case '"': return '"';
    case "\\": return "\\";
    case "u":
    case "U": {
      const len = c === "u" ? 4 : 8;
      const hex = r.s.slice(r.i, r.i + len);
      r.i += len;
      const cp = Number.parseInt(hex, 16);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : "";
    }
    default:
      return c ?? "";
  }
}

function readLiteralString(r: Reader): string {
  if (r.s.startsWith("'''", r.i)) {
    r.i += 3;
    if (r.peek() === "\r") r.i++;
    if (r.peek() === "\n") r.i++;
    const end = r.s.indexOf("'''", r.i);
    if (end < 0) throw new Error("unterminated string");
    const out = r.s.slice(r.i, end);
    r.i = end + 3;
    return out;
  }
  r.i++;
  const end = r.s.indexOf("'", r.i);
  const nl = r.s.indexOf("\n", r.i);
  if (end < 0 || (nl >= 0 && nl < end)) throw new Error("unterminated string");
  const out = r.s.slice(r.i, end);
  r.i = end + 1;
  return out;
}

function readKeyPart(r: Reader): string {
  r.skipInline();
  const c = r.peek();
  if (c === '"') return readBasicString(r);
  if (c === "'") return readLiteralString(r);
  const start = r.i;
  while (!r.eof() && /[A-Za-z0-9_-]/.test(r.peek())) r.i++;
  if (r.i === start) throw new Error("bad key");
  return r.s.slice(start, r.i);
}

function readDottedKey(r: Reader): string[] {
  const parts = [readKeyPart(r)];
  for (;;) {
    r.skipInline();
    if (r.peek() !== ".") break;
    r.i++;
    parts.push(readKeyPart(r));
  }
  return parts;
}

function readValue(r: Reader): TomlValue {
  r.skipInline();
  const c = r.peek();
  if (c === '"') return readBasicString(r);
  if (c === "'") return readLiteralString(r);
  if (c === "[") {
    r.i++;
    const arr: TomlValue[] = [];
    for (;;) {
      r.skipAll();
      if (r.peek() === "]") {
        r.i++;
        return arr;
      }
      arr.push(readValue(r));
      r.skipAll();
      if (r.peek() === ",") r.i++;
      else if (r.peek() === "]") {
        r.i++;
        return arr;
      } else throw new Error("bad array");
    }
  }
  if (c === "{") {
    r.i++;
    const obj: TomlTable = {};
    for (;;) {
      r.skipInline();
      if (r.peek() === "}") {
        r.i++;
        return obj;
      }
      const key = readDottedKey(r);
      r.skipInline();
      if (r.peek() !== "=") throw new Error("bad inline table");
      r.i++;
      setPath(obj, key, readValue(r));
      r.skipInline();
      if (r.peek() === ",") r.i++;
      else if (r.peek() === "}") {
        r.i++;
        return obj;
      } else throw new Error("bad inline table");
    }
  }
  const start = r.i;
  while (!r.eof() && !/[\s,\]}#]/.test(r.peek())) r.i++;
  const word = r.s.slice(start, r.i);
  if (word === "true") return true;
  if (word === "false") return false;
  const num = Number(word.replace(/_/g, ""));
  if (word.length > 0 && Number.isFinite(num)) return num;
  return word;
}

function isTable(v: unknown): v is TomlTable {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

function getTable(root: TomlTable, keys: string[]): TomlTable {
  let cur = root;
  for (const k of keys) {
    if (!Object.hasOwn(cur, k) || !isTable(cur[k])) cur[k] = {};
    cur = cur[k] as TomlTable;
  }
  return cur;
}

function setPath(root: TomlTable, keys: string[], value: TomlValue): void {
  const parent = getTable(root, keys.slice(0, -1));
  parent[keys[keys.length - 1]] = value;
}

/** Parse a TOML document leniently: lines that fail to parse are skipped. */
export function parseTomlLenient(raw: string): TomlTable {
  const r = new Reader(raw.replace(/^﻿/, ""));
  const root: TomlTable = {};
  let current = root;
  while (!r.eof()) {
    r.skipAll();
    if (r.eof()) break;
    const lineStart = r.i;
    try {
      if (r.peek() === "[") {
        const isArrayTable = r.s.startsWith("[[", r.i);
        r.i += isArrayTable ? 2 : 1;
        const keys = readDottedKey(r);
        r.skipInline();
        r.i += isArrayTable ? 2 : 1;
        // Arrays of tables are not used by MCP config; keep them out of the way.
        current = isArrayTable ? {} : getTable(root, keys);
      } else {
        const keys = readDottedKey(r);
        r.skipInline();
        if (r.peek() !== "=") throw new Error("expected =");
        r.i++;
        setPath(current, keys, readValue(r));
      }
      r.skipInline();
      if (!r.eof() && r.peek() !== "\n" && r.peek() !== "\r") throw new Error("trailing content");
    } catch {
      r.i = lineStart;
      r.skipLine();
    }
  }
  return root;
}

/**
 * Read `[mcp_servers.*]` from a Codex config.toml into the same shape as a JSON
 * `mcpServers` map, so the shared collector can handle it.
 */
export function readCodexMcpServers(raw: string): Record<string, unknown> {
  const doc = parseTomlLenient(raw);
  const servers = doc.mcp_servers;
  return isTable(servers) ? servers : {};
}
