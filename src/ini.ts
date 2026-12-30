/** Etterna's metrics.ini: section -> key -> value, names in lower case. */
export function parseMetrics(text: string): Map<string, Map<string, string>> {
  const out = new Map<string, Map<string, string>>();
  let section = new Map<string, string>();
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#") || line.startsWith("//") || line.startsWith(";")) continue;
    const head = /^\[(.+?)\]/.exec(line);
    if (head) {
      const name = head[1]!.toLowerCase();
      section = out.get(name) ?? new Map();
      out.set(name, section);
      continue;
    }
    const eq = line.indexOf("=");
    if (eq > 0) section.set(line.slice(0, eq).trim().toLowerCase(), line.slice(eq + 1).replace(/\s\/\/.*$/, "").trim());
  }
  return out;
}

/** Sets keys in one section of a metrics.ini and leaves every other line alone. */
export function patchMetrics(text: string, section: string, values: Record<string, string | number>): string {
  const lines = text ? text.split(/\r?\n/) : [];
  const left = new Map(Object.entries(values).map(([k, v]) => [k.toLowerCase(), `${k}=${v}`]));
  let at = "", end = -1;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!.trim(), head = /^\[(.+?)\]/.exec(line);
    if (head) at = head[1]!.toLowerCase();
    if (at !== section.toLowerCase()) continue;
    if (line) end = i;
    const key = /^([^#=;]+)=/.exec(line)?.[1]?.trim().toLowerCase();
    if (key && left.has(key)) { lines[i] = left.get(key)!; left.delete(key); }
  }
  if (end < 0) { if (lines.length) lines.push(""); end = lines.push(`[${section}]`) - 1; }
  lines.splice(end + 1, 0, ...left.values());
  return lines.join("\n");
}

/** osu!'s skin.ini, kept as lines so that saving changes only what was edited. */
export class SkinIni {
  lines: string[];
  constructor(text: string) { this.lines = text.split(/\r?\n/); }
  private pair(line: string): [string, string] | null {
    const clean = line.replace(/\/\/.*$/, "").trim(), at = clean.indexOf(":");
    return at > 0 && !clean.startsWith("[") ? [clean.slice(0, at).trim(), clean.slice(at + 1).trim()] : null;
  }
  /** Line numbers of a section: from its heading to the next one. */
  private range(section: string, keys?: number): [number, number] | null {
    for (let i = 0; i < this.lines.length; i++) {
      if (this.lines[i]!.trim().toLowerCase() !== `[${section.toLowerCase()}]`) continue;
      let end = i + 1;
      while (end < this.lines.length && !/^\s*\[.+\]/.test(this.lines[end]!)) end++;
      if (keys === undefined) return [i, end];
      for (let j = i + 1; j < end; j++) {
        const p = this.pair(this.lines[j]!);
        if (p?.[0] === "Keys" && parseInt(p[1]) === keys) return [i, end];
      }
    }
    return null;
  }
  has(section: string, keys?: number): boolean { return this.range(section, keys) !== null; }
  read(section: string, keys?: number): Map<string, string> {
    const out = new Map<string, string>(), at = this.range(section, keys);
    if (at) for (let i = at[0] + 1; i < at[1]; i++) { const p = this.pair(this.lines[i]!); if (p) out.set(p[0], p[1]); }
    return out;
  }
  set(section: string, keys: number | undefined, values: Record<string, string | number>): void {
    let at = this.range(section, keys);
    if (!at) {
      if (this.lines.at(-1)?.trim()) this.lines.push("");
      const start = this.lines.push(`[${section}]`) - 1;
      if (keys !== undefined) this.lines.push(`Keys: ${keys}`);
      at = [start, this.lines.length];
    }
    const left = new Map(Object.entries(values));
    let last = at[0];
    for (let i = at[0] + 1; i < at[1]; i++) {
      if (this.lines[i]!.trim()) last = i;
      const p = this.pair(this.lines[i]!);
      if (p && p[0] in values) { this.lines[i] = `${p[0]}: ${values[p[0]]}`; left.delete(p[0]); } // a key can be there twice; osu! uses the last
    }
    this.lines.splice(last + 1, 0, ...[...left].map(([k, v]) => `${k}: ${v}`));
  }
  toString(): string { return this.lines.join("\n"); }
}
