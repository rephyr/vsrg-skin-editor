import { unzipSync, zipSync, strFromU8, strToU8 } from "fflate";

/** A folder of files by path. Lookups ignore case and slash direction, like both games do. */
export class Files {
  private map = new Map<string, { path: string; data: Uint8Array }>();

  static key(path: string): string {
    const out: string[] = [];
    for (const part of path.replaceAll("\\", "/").split("/")) {
      if (part === "..") out.pop();
      else if (part && part !== ".") out.push(part);
    }
    return out.join("/").toLowerCase();
  }
  static fromZip(data: Uint8Array): Files {
    const files = new Files();
    let all: Record<string, Uint8Array>;
    try { all = unzipSync(data); } catch { throw new Error("This file is broken or not an .osk or .zip"); }
    for (const [path, bytes] of Object.entries(all)) if (!path.endsWith("/")) files.set(path, bytes);
    return files;
  }
  set(path: string, data: Uint8Array | string): void {
    const clean = path.replaceAll("\\", "/").replace(/^\/+/, "");
    this.map.set(Files.key(clean), { path: clean, data: typeof data === "string" ? strToU8(data) : data });
  }
  get(path: string): Uint8Array | undefined { return this.map.get(Files.key(path))?.data; }
  has(path: string): boolean { return this.map.has(Files.key(path)); }
  text(path: string): string | undefined {
    const data = this.get(path);
    return data && strFromU8(data).replace(/^\uFEFF/, "");
  }
  delete(path: string): void { this.map.delete(Files.key(path)); }
  paths(): string[] { return [...this.map.values()].map((f) => f.path); }
  get size(): number { return this.map.size; }
  /** Files directly inside a folder: [name, full path]. */
  list(dir: string): [string, string][] {
    const at = Files.key(dir), out: [string, string][] = [];
    for (const { path } of this.map.values()) {
      const cut = path.lastIndexOf("/");
      if (Files.key(path.slice(0, Math.max(0, cut))) === at) out.push([path.slice(cut + 1), path]);
    }
    return out.sort((a, b) => (a[0].toLowerCase() < b[0].toLowerCase() ? -1 : 1));
  }
  /** Everything under a folder, with the folder cut off. */
  under(dir: string): Files {
    const at = Files.key(dir), out = new Files();
    for (const { path, data } of this.map.values()) {
      if (!at) out.set(path, data);
      else if (Files.key(path).startsWith(at + "/")) out.set(path.split("/").slice(at.split("/").length).join("/"), data);
    }
    return out;
  }
  zip(): Uint8Array {
    return zipSync(Object.fromEntries([...this.map.values()].map((f) => [f.path, f.data])));
  }
}

export type Found = { game: "osu" | "etterna"; dir: string; name: string };

/** Every skin in the files: an osu! skin has a skin.ini, a noteskin has a metrics.ini or NoteSkin.lua. */
export function findSkins(files: Files, fallbackName: string): Found[] {
  const found = new Map<string, Found>();
  for (const path of files.paths()) {
    const cut = path.lastIndexOf("/"), dir = path.slice(0, Math.max(0, cut)), file = path.slice(cut + 1).toLowerCase();
    const name = dir.split("/").pop() || fallbackName;
    if (file === "skin.ini") found.set("o" + dir, { game: "osu", dir, name });
    // a theme also has a metrics.ini, so ask for noteskin-like company
    if (file === "noteskin.lua" || (file === "metrics.ini" && /\[NoteDisplay\]|FallbackNoteSkin/i.test(files.text(path) ?? "")))
      if (!/(^|\/)common\/common$/i.test(dir) && !/(^|\/)noteskins\/(?!dance\/)[^/]+\/[^/]+$/i.test(dir)) found.set("e" + dir, { game: "etterna", dir, name });
  }
  if (!found.size) {
    const loose = files.paths().find((p) => /(^|\/)mania-(note|key)[12s]/i.test(p));
    if (loose !== undefined) {
      const dir = loose.slice(0, Math.max(0, loose.lastIndexOf("/")));
      found.set("o" + dir, { game: "osu", dir, name: dir.split("/").pop() || fallbackName });
    }
  }
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name));
}
