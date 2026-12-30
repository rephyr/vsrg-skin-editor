import "@fontsource-variable/maple-mono";
import "./style.css";
import { Files, type Found, findSkins } from "./files.ts";
import { type Edit, type Img, type Pic, NO_EDIT, decode, finish, isEdited, trim } from "./image.ts";
import { etterna, osu, osuHit, round } from "./numbers.ts";
import { etternaLosses, readEtterna, sheet, writeEtterna } from "./etterna.ts";
import { osuLosses, readOsu, writeOsu } from "./osu.ts";
import { type Grab, Preview, thumb } from "./preview.ts";
import { BUTTONS, JUDGES, PARTS, PART_NAMES, type Part, SNAPS, type Skin, noteHeight, pic, shown } from "./skin.ts";

type Kids = (Node | string | null | false)[];
function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...kids: Kids): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) if (v !== undefined && v !== null && v !== false) { if (k.startsWith("on")) el.addEventListener(k.slice(2), v as EventListener); else el.setAttribute(k, v === true ? "" : String(v)); }
  el.append(...kids.filter((k): k is Node | string => k !== null && k !== false));
  return el;
}

type Pick = Part | "judge";
let skin: Skin, base: Files, part: Pick = "note", cols = new Set([0, 1, 2, 3]), snap = -1, view: "picture" | "numbers" = "picture";
let opened: { files: Files; found: Found[]; now: number } | null = null;

/* undo: the pictures are shared, only edits and numbers are copied */
type Past = Pick_<Skin, "name" | "author" | "parts" | "judge" | "layout" | "osuSnap" | "delays">;
type Pick_<T, K extends keyof T> = { [P in K]: T[P] };
let past: Past[] = [], future: Past[] = [], saved = true;
const twin = (p: Pic | null): Pic | null => p && { ...p, edit: { ...p.edit } };
const copy = (s: Past): Past => ({ name: s.name, author: s.author, osuSnap: [...s.osuSnap], delays: { ...s.delays }, layout: { ...s.layout }, judge: s.judge.map(twin), parts: Object.fromEntries(PARTS.map((p) => [p, s.parts[p].map((c) => c.map(twin))])) as Skin["parts"] });
let burst = "", burstAt = 0;
/** Call before a change. Changes of the same kind close together count as one step. */
function mark(kind: string): void {
  const now = Date.now();
  if (kind !== burst || now - burstAt > 900) { past.push(copy(skin)); if (past.length > 100) past.shift(); }
  burst = kind; burstAt = now; future = []; saved = false;
}
function travel(from: Past[], to: Past[]): void { const s = from.pop(); if (!s) return; to.push(copy(skin)); Object.assign(skin, s); burst = ""; render(); }

/* page */
const say = h("p", { class: "say", role: "status", hidden: true });
function tell(text: string, bad = false): void { say.textContent = text; say.hidden = !text; say.classList.toggle("bad", bad); }
const name = h("input", { type: "text", "aria-label": "Skin name", spellcheck: "false", maxlength: "80", oninput: () => { mark("name"); skin.name = name.value; } });
const filePick = h("input", { type: "file", accept: ".osk,.zip", hidden: true, onchange: () => { if (filePick.files?.[0]) void openList([...filePick.files]); filePick.value = ""; } });
const dirPick = h("input", { type: "file", webkitdirectory: true, hidden: true, onchange: () => { if (dirPick.files?.length) void openList([...dirPick.files]); dirPick.value = ""; } });
const picPick = h("input", { type: "file", accept: "image/*", hidden: true });
const undo = h("button", { class: "btn", title: "Ctrl+Z", onclick: () => travel(past, future) }, "Undo"), redo = h("button", { class: "btn", title: "Ctrl+Shift+Z", onclick: () => travel(future, past) }, "Redo");
const toOsu = h("button", { class: "btn main", onclick: () => void save("osu") }, "Save for osu!"), toEtterna = h("button", { class: "btn main", onclick: () => void save("etterna") }, "Save for Etterna");
const chooser = h("select", { "aria-label": "Skin in the opened files", hidden: true, onchange: () => { if (opened) void load(opened.found[+chooser.value]!, +chooser.value); } });
const list = h("div", { class: "parts", role: "group", "aria-label": "Parts" }), panel = h("div", { class: "panel" }), screen = h("canvas", { class: "screen", "aria-label": "Preview. Drag the receptors, the judgement or the combo to move them." });
const still = h("button", { class: "btn small", onclick: () => { preview.play(!preview.playing); still.textContent = preview.playing ? "Pause" : "Play"; } }, "Pause");
const look = h("select", { "aria-label": "Preview as", onchange: () => { preview.asOsu = look.value === "osu"; preview.set(skin); } }, h("option", { value: "etterna" }, "As in Etterna"), h("option", { value: "osu" }, "As in osu!"));
const preview = new Preview(screen, (what: Grab, dx, dy, done) => {
  if (done) { burst = ""; render(); return; }
  mark(`drag ${what}`);
  const L = skin.layout;
  if (what === "receptor") { L.recY = Math.min(480, Math.max(240, L.recY + dy)); }
  if (what === "judge") { L.judgeX += dx; L.judgeY += dy; }
  if (what === "combo") { L.comboX += dx; L.comboY += dy; }
  preview.set(skin); fillNumbers();
});
const tabs = h("div", { class: "tabs", role: "group", "aria-label": "Editor" });
document.getElementById("app")!.append(
  h("header", {}, h("h1", {}, "VSRG Skin Editor"),
    h("button", { class: "btn", onclick: () => filePick.click() }, "Open .osk or .zip"), h("button", { class: "btn", onclick: () => dirPick.click() }, "Open folder"), chooser, name,
    h("div", { class: "right" }, undo, redo, toOsu, toEtterna)),
  say,
  h("main", {}, list, h("section", { class: "stage", "aria-label": "Preview" }, screen, h("div", { class: "under" }, still, look)), h("section", { class: "side" }, tabs, panel)),
  filePick, dirPick, picPick,
);

/* opening */
async function openList(files: File[]): Promise<void> {
  const all = new Files();
  tell("Opening…");
  try {
    let label = files[0]!.name.replace(/\.(osk|zip)$/i, "");
    for (const f of files) {
      const path = (f as File & { path_?: string }).path_ || f.webkitRelativePath || f.name;
      if (/\.(osk|zip)$/i.test(f.name) && files.length === 1) { const z = Files.fromZip(new Uint8Array(await f.arrayBuffer())); for (const p of z.paths()) all.set(p, z.get(p)!); }
      else if (f.size < 40e6) all.set(path, new Uint8Array(await f.arrayBuffer()));
    }
    if (files.length > 1) label = all.paths()[0]?.split("/")[0] ?? label;
    if (files.length === 1 && /^image\//.test(files[0]!.type)) { await usePicture(files[0]!); return; }
    const found = findSkins(all, label);
    if (!found.length) throw new Error("No skin in there. An osu! skin has a skin.ini, an Etterna noteskin has a metrics.ini or NoteSkin.lua.");
    opened = { files: all, found, now: 0 };
    await load(found[0]!, 0);
  } catch (e) { tell(problem(e), true); }
}
const problem = (e: unknown): string => (e instanceof Error ? e.message : String(e));
async function load(f: Found, index: number): Promise<void> {
  tell("Opening…");
  try {
    const next = f.game === "osu" ? await readOsu(opened!.files.under(f.dir), f.name) : await readEtterna(opened!.files, f.dir, base, f.name);
    opened!.now = index;
    start(next);
    const guess = next.from === "osu" && !/speed\s*[\d.]+/i.test(next.name) ? ["A skin doesn't say which scroll speed you use: set yours under Numbers first, Visual Delay and C-Mod follow from it."] : [];
    tell([`Opened ${next.name} (${next.from === "osu" ? "osu!" : "Etterna"}).`, ...guess, ...next.notes].join(" "), next.notes.length > 0);
  } catch (e) { tell(`${f.name}: ${problem(e)}`, true); }
  chooser.hidden = opened!.found.length < 2;
  chooser.replaceChildren(...opened!.found.map((x, i) => h("option", { value: i }, x.name)));
  chooser.value = String(opened!.now);
}
function start(next: Skin): void { skin = next; past = []; future = []; burst = ""; saved = true; snap = -1; look.value = next.from; preview.asOsu = next.from === "osu"; render(); }

async function dropped(items: DataTransferItemList): Promise<File[]> {
  const out: File[] = [];
  const walk = async (e: FileSystemEntry): Promise<void> => {
    if (e.isFile) { const f = await new Promise<File>((ok, no) => (e as FileSystemFileEntry).file(ok, no)); Object.assign(f, { path_: e.fullPath.slice(1) }); out.push(f); return; }
    const r = (e as FileSystemDirectoryEntry).createReader();
    for (;;) { const some = await new Promise<FileSystemEntry[]>((ok, no) => r.readEntries(ok, no)); if (!some.length) break; for (const x of some) await walk(x); }
  };
  const entries = [...items].map((i) => i.webkitGetAsEntry()).filter((e): e is FileSystemEntry => !!e);
  for (const e of entries) await walk(e);
  return out;
}
window.addEventListener("dragover", (e) => { e.preventDefault(); document.body.classList.add("drop"); });
window.addEventListener("dragleave", (e) => { if (!e.relatedTarget) document.body.classList.remove("drop"); });
window.addEventListener("drop", (e) => { e.preventDefault(); document.body.classList.remove("drop"); if (e.dataTransfer) void dropped(e.dataTransfer.items).then((f) => { if (f.length) return openList(f); }).catch((x) => tell(problem(x), true)); });
window.addEventListener("keydown", (e) => {
  if (!(e.ctrlKey || e.metaKey) || (e.target instanceof HTMLInputElement && e.target.type === "text")) return;
  const k = e.key.toLowerCase();
  if (k === "z") { e.preventDefault(); if (e.shiftKey) travel(future, past); else travel(past, future); }
  if (k === "y") { e.preventDefault(); travel(future, past); }
});
window.addEventListener("beforeunload", (e) => { if (!saved) e.preventDefault(); });

/* saving */
async function save(game: "osu" | "etterna"): Promise<void> {
  for (const b of [toOsu, toEtterna]) b.disabled = true;
  tell("Saving…");
  try {
    const files = game === "osu" ? await writeOsu(skin) : await writeEtterna(skin);
    if (game === "etterna") files.set(`${skin.name.replace(/[\\/:*?"<>|]/g, " ")} numbers.txt`, numbersText());
    const blob = new Blob([files.zip() as BlobPart], { type: "application/octet-stream" }), url = URL.createObjectURL(blob);
    h("a", { href: url, download: `${skin.name.replace(/[\\/:*?"<>|]/g, " ").trim() || "skin"}${game === "osu" ? ".osk" : ".zip"}` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    saved = true;
    tell(game === "osu" ? `Saved. Open the .osk with osu!, then set the scroll speed to ${round(osu.ScrollSpeed.get(skin.layout), 1)}.` : "Saved. Unpack the .zip into your Etterna folder. The numbers to set in the game are in numbers.txt and under Numbers here.");
  } catch (e) { tell(`Could not save: ${problem(e)}`, true); }
  for (const b of [toOsu, toEtterna]) b.disabled = false;
}

/* pictures */
const chosen = (): Pic[] => (part === "judge"
  ? skin.judge.filter((p, i): p is Pic => !!p && (snap < 0 || snap === i))
  : [...cols].flatMap((c) => skin.parts[part as Part][c]!.filter((p, f): p is Pic => !!p && (snap < 0 || !hasSnaps() || f === snap))));
const hasSnaps = (): boolean => (part === "note" || part === "head") && skin.parts[part].some((c) => c.length === 8);
function change(kind: string, fn: (e: Edit) => void): void { mark(`${kind} ${part}`); for (const p of chosen()) fn(p.edit); refresh(); }

async function usePicture(file: File): Promise<void> {
  try {
    const c = await decode(new Uint8Array(await file.arrayBuffer()), file.name);
    if (part === "judge" && / \d+x\d+/.test(file.name)) { const all = await sheet(c, file.name); mark("picture"); skin.judge = all.map((p) => p && { ...p, swapped: true }); render(); tell("Judgement pictures replaced."); return; }
    const fresh: Img | null = trim({ c, w: 64, h: (c.height / c.width) * 64, x: 0, y: 0 });
    if (!fresh) throw new Error("That picture is empty");
    mark("picture");
    if (part === "judge") { const old = skin.judge.find(Boolean)?.img; skin.judge.forEach((p, i) => { if (snap < 0 || snap === i) { const w = p?.img.w ?? old?.w ?? 200; skin.judge[i] = { img: { ...fresh, x: 0, y: 0, w, h: (fresh.h / fresh.w) * w }, edit: { ...NO_EDIT }, swapped: true }; } }); }
    else for (const col of cols) {
      const f = skin.parts[part][col]!, one = (): Pic => ({ img: part === "body" ? { c, w: 64, h: (c.height / c.width) * 64, x: 0, y: 0 } : { ...fresh }, edit: { ...NO_EDIT }, swapped: true });
      if (hasSnaps() && snap >= 0) f[snap] = one();
      else skin.parts[part][col] = hasSnaps() ? f.map(one) : [one()];
    }
    if (part !== "judge" && part !== "note" && part !== "head") skin.delays[part] = [1];
    render(); tell("Picture replaced.");
  } catch (e) { tell(problem(e), true); }
}
picPick.onchange = () => { if (picPick.files?.[0]) void usePicture(picPick.files[0]); picPick.value = ""; };

/** Eight versions of one picture in the usual snap colours: red, blue, purple, yellow, pink, orange, teal, green. */
const SNAP_COLOURS = ["#ff3b4e", "#3f7bff", "#a04bff", "#ffd83b", "#ff6fc4", "#ff9a3b", "#4be3e0", "#4be36a"];
function makeSnaps(): void {
  mark("snaps");
  for (const p of ["note", "head"] as const) skin.parts[p] = skin.parts[p].map((c) => { const first = c[0]; return first ? SNAP_COLOURS.map((paint) => ({ img: first.img, swapped: true, edit: { ...first.edit, paint } })) : c; });
  render();
}

function render(): void {
  name.value = skin.name;
  refresh();
}
function refresh(): void {
  undo.disabled = !past.length; redo.disabled = !future.length;
  preview.set(skin);
  list.replaceChildren(...[...PARTS, "judge" as const].map((p) => {
    const img = p === "judge" ? finish(skin.judge[0]) : shown(skin, p, 1) ?? shown(skin, p, 0);
    return h("button", { class: "part", "aria-pressed": String(p === part && view === "picture"), onclick: () => { part = p; snap = -1; view = "picture"; refresh(); } }, img ? thumb(img, 96) : h("span", { class: "none" }), h("span", {}, p === "judge" ? "Judgements" : PART_NAMES[p]));
  }));
  tabs.replaceChildren(...([["picture", "Pictures"], ["numbers", "Numbers"]] as const).map(([v, t]) => h("button", { "aria-pressed": String(view === v), onclick: () => { view = v; refresh(); } }, t)));
  const focus = (document.activeElement as HTMLElement | null)?.dataset?.key;
  panel.replaceChildren(...(view === "picture" ? pictures() : numbers()));
  if (focus) panel.querySelector<HTMLElement>(`[data-key="${focus}"]`)?.focus();
  fillNumbers();
}

function slider(label: string, key: "hue" | "sat" | "light" | "scale" | "alpha", min: number, max: number, unit: string): HTMLElement {
  const now = chosen()[0]?.edit[key] ?? NO_EDIT[key], n = h("input", { type: "number", min, max, value: now, "data-key": `${key}n`, "aria-label": label }), r = h("input", { type: "range", min, max, value: now, "data-key": key, "aria-label": label });
  const put = (v: number): void => { if (!Number.isFinite(v)) return; v = Math.min(max, Math.max(min, v)); mark(`${key} ${part}`); for (const p of chosen()) p.edit[key] = v; preview.set(skin); tiles(); };
  r.oninput = () => { n.value = r.value; put(+r.value); };
  n.oninput = () => { r.value = n.value; put(n.valueAsNumber); };
  r.onchange = n.onchange = () => refresh();
  return h("div", { class: "row" }, h("span", {}, label), r, n, h("span", { class: "unit" }, unit));
}
const grid = h("div", { class: "tiles" }), snapsRow = h("div", { class: "snaps" });
function tiles(): void {
  if (part === "judge") {
    grid.className = "tiles words";
    grid.replaceChildren(...skin.judge.map((p, i) => { const img = finish(p); return h("button", { "aria-pressed": String(snap < 0 || snap === i), "aria-label": JUDGES[i], onclick: () => { snap = snap === i ? -1 : i; refresh(); } }, img ? strip(img) : h("span", {}, JUDGES[i]!)); }));
    snapsRow.replaceChildren(); return;
  }
  const p = part;
  grid.className = "tiles";
  grid.replaceChildren(...BUTTONS.map((b, c) => h("button", { "aria-pressed": String(cols.has(c)), "aria-label": `Column ${c + 1}, ${b}`, onclick: () => { if (cols.size === 4) cols = new Set([c]); else if (cols.has(c) && cols.size === 1) cols = new Set([0, 1, 2, 3]); else if (cols.has(c)) cols.delete(c); else cols.add(c); refresh(); } }, thumb(shown(skin, p, c, Math.max(0, snap)), 128))));
  snapsRow.replaceChildren(...(hasSnaps() ? SNAPS.map((s, i) => h("button", { "aria-pressed": String(snap === i), onclick: () => { snap = snap === i ? -1 : i; refresh(); } }, thumb(shown(skin, p, [...cols][0] ?? 0, i), 64), h("span", {}, s))) : []));
}
function strip(img: Img): HTMLCanvasElement { const c = document.createElement("canvas"); c.width = 240; c.height = 56; const k = Math.min(240 / img.w, 56 / img.h); c.getContext("2d")!.drawImage(img.c, 120 - (img.w * k) / 2, 28 - (img.h * k) / 2, img.w * k, img.h * k); return c; }

function pictures(): Node[] {
  tiles();
  const has = chosen().length > 0, paint = chosen()[0]?.edit.paint, colour = h("input", { type: "color", value: paint ?? "#f7a8d0", "aria-label": "Colour", "data-key": "paint" });
  colour.oninput = () => { mark(`paint ${part}`); for (const p of chosen()) p.edit.paint = colour.value; preview.set(skin); tiles(); };
  colour.onchange = () => refresh();
  const which = part === "judge" ? (snap < 0 ? "All six are selected." : `${JUDGES[snap]} is selected.`) : `${cols.size === 4 ? "All columns are" : `Column ${[...cols].sort().map((c) => c + 1).join(", ")} ${cols.size > 1 ? "are" : "is"}`} selected.${hasSnaps() ? (snap < 0 ? " All snaps." : ` Only ${SNAPS[snap]}.`) : ""}`;
  return [
    h("h2", {}, part === "judge" ? "Judgements" : PART_NAMES[part]), grid, snapsRow, h("p", { class: "note" }, which),
    h("div", { class: "acts" },
      h("button", { class: "btn", onclick: () => picPick.click() }, has ? "Replace picture" : "Add picture"),
      has && h("button", { class: "btn", onclick: () => change("turn", (e) => { e.turn = (e.turn + 90) % 360; }) }, "Turn"),
      has && h("button", { class: "btn", onclick: () => change("flip", (e) => { e.flip = !e.flip; }) }, "Mirror"),
      has && part !== "judge" && cols.size === 1 && h("button", { class: "btn", onclick: toAll }, "Copy to all columns"),
      has && h("button", { class: "btn", onclick: () => { mark("remove"); if (part === "judge") skin.judge = skin.judge.map((p, i) => (snap < 0 || snap === i ? null : p)); else for (const p of chosen()) { p.edit.alpha = 0; } refresh(); } }, "Hide"),
      chosen().some(isEdited) && h("button", { class: "btn", onclick: () => change("reset", (e) => Object.assign(e, NO_EDIT)) }, "Reset"),
      part === "note" && h("button", { class: "btn", title: "For skins with up and down the other way round. Changes every part.", onclick: () => { mark("swap"); for (const q of PARTS) { const c = skin.parts[q]; [c[1], c[2]] = [c[2]!, c[1]!]; for (const x of [...c[1], ...c[2]]) if (x) x.swapped = true; } refresh(); } }, "Swap the middle columns"),
      part === "note" && !hasSnaps() && h("button", { class: "btn", onclick: makeSnaps }, "Make snap colours")),
    ...(has ? [
      h("div", { class: "row" }, h("span", {}, "One colour"), colour, h("button", { class: "btn small", disabled: !paint, onclick: () => change("paint off", (e) => { e.paint = null; }) }, "Off")),
      slider("Hue", "hue", -180, 180, "°"), slider("Saturation", "sat", 0, 200, "%"), slider("Brightness", "light", 0, 200, "%"), slider("Size", "scale", 20, 200, "%"), slider("Opacity", "alpha", 0, 100, "%")] : [h("p", { class: "note" }, "This skin has no picture here.")]),
  ];
}
function toAll(): void {
  mark("to all");
  const p = part as Part, from = [...cols][0]!, spin = [90, 0, 180, 270]; // Left, Down, Up, Right, from an arrow that points down
  for (let c = 0; c < 4; c++) if (c !== from) skin.parts[p][c] = skin.parts[p][from]!.map((x) => { const t = twin(x); if (t) { t.swapped = true; if (p !== "body" && p !== "tail") t.edit.turn = (t.edit.turn + spin[c]! - spin[from]! + 360) % 360; } return t; });
  cols = new Set([0, 1, 2, 3]); refresh();
}

/* numbers */
type Cell = { get(): number; set(v: number): void; name: string; digits?: number; unit?: string } | string;
const L = (): Skin["layout"] => skin.layout;
const from = (n: { get(l: Skin["layout"]): number; set(l: Skin["layout"], v: number): void }, name: string, digits = 0, unit = ""): Cell => ({ name, digits, unit, get: () => n.get(L()), set: (v) => n.set(L(), v) });
const ROWS = (): [string, Cell, Cell][] => [
  ["Arrow size", from(osu.ColumnWidth, "ColumnWidth", 1), from(etterna.ReceptorSize, "Receptor Size", 0, "%")],
  ["Receptor height", { name: "HitPosition", digits: 1, get: () => osuHit(L(), noteHeight(skin)), set: (v) => { L().recY = v - (noteHeight(skin) * L().size) / 2 + L().early; } }, from(etterna.NotefieldY, "NotefieldY")],
  ["Arrows late by", "part of HitPosition", from(etterna.VisualDelay, "Visual Delay", 0, "ms")],
  ["Scroll speed", from(osu.ScrollSpeed, "Scroll speed", 1), from(etterna.CMod, "C-Mod")],
  ["Gap between columns", from(osu.ColumnSpacing, "ColumnSpacing", 1), from(etterna.NotefieldSpacing, "NotefieldSpacing", 1)],
  ["Playfield sideways", from(osu.ColumnStart, "ColumnStart"), from(etterna.NotefieldX, "NotefieldX")],
  ["Judgement height", from(osu.ScorePosition, "ScorePosition"), from(etterna.JudgeY, "JudgeY")],
  ["Judgement sideways", "in the pictures", from(etterna.JudgeX, "JudgeX")],
  ["Judgement size", "in the pictures", from(etterna.JudgeZoom, "JudgeZoom", 2)],
  ["Combo height", from(osu.ComboPosition, "ComboPosition"), from(etterna.ComboY, "ComboY")],
  ["Combo sideways", "in lazer's skin editor", from(etterna.ComboX, "ComboX")],
  ["Combo size", "in lazer's skin editor", from(etterna.ComboZoom, "ComboZoom", 2)],
];
let boxes: [HTMLInputElement, Exclude<Cell, string>][] = [];
function fillNumbers(): void { for (const [el, c] of boxes) if (el !== document.activeElement) el.value = String(round(c.get(), c.digits)); }
function numbers(): Node[] {
  boxes = [];
  const cell = (c: Cell, what: string, game: string): HTMLElement => {
    if (typeof c === "string") return h("td", { class: "soft" }, c);
    const el = h("input", { type: "number", step: c.digits ? 10 ** -c.digits : 1, "aria-label": `${what}, ${game} ${c.name}`, "data-key": `${game} ${c.name}` });
    el.oninput = () => { if (!Number.isFinite(el.valueAsNumber)) return; mark(`number ${c.name}`); c.set(el.valueAsNumber); L().size = Math.min(200, Math.max(8, L().size)); L().speed = Math.min(6000, Math.max(50, L().speed)); preview.set(skin); fillNumbers(); undo.disabled = false; };
    el.onblur = () => fillNumbers();
    boxes.push([el, c]);
    return h("td", {}, h("span", { class: "key" }, c.name), h("span", { class: "in" }, el, c.unit ? h("span", { class: "unit" }, c.unit) : null));
  };
  const ways = h("select", { "aria-label": "Scroll direction", onchange: () => { mark("way"); L().up = ways.value === "up"; refresh(); } }, h("option", { value: "down" }, "Down"), h("option", { value: "up" }, "Up"));
  ways.value = L().up ? "up" : "down";
  const lost = (title: string, all: Skin["left"]): Node[] => (all.length ? [h("h2", {}, title), h("dl", {}, ...all.flatMap((x) => [h("dt", {}, x.what), h("dd", {}, x.why)]))] : []);
  const snapPick = skin.parts.note.some((c) => c.length > 1) ? [h("h2", {}, "Arrow colours in osu!"), h("div", { class: "pickers" }, ...BUTTONS.map((b, c) => {
    const s = h("select", { "aria-label": `osu! colour, column ${c + 1}`, onchange: () => { mark("snap"); skin.osuSnap[c] = +s.value; refresh(); } }, ...SNAPS.map((n, i) => h("option", { value: i }, n)));
    s.value = String(skin.osuSnap[c]); void b;
    return h("label", {}, thumb(shown(skin, "note", c, skin.osuSnap[c]), 96), s);
  }))] : [];
  return [
    h("table", {}, h("thead", {}, h("tr", {}, h("th", {}, ""), h("th", { scope: "col" }, "osu!"), h("th", { scope: "col" }, "Etterna"))),
      h("tbody", {}, ...ROWS().map(([what, a, b]) => h("tr", {}, h("th", { scope: "row" }, what), cell(a, what, "osu!"), cell(b, what, "Etterna"))), h("tr", {}, h("th", { scope: "row" }, "Scroll direction"), h("td", { colspan: 2 }, ways)))),
    h("p", { class: "note" }, "Change either side and the other follows. The osu! numbers are saved in the skin, except scroll speed. The Etterna ones you set in the game: a noteskin can't hold them. They are for the Til Death theme."),
    ...snapPick,
    ...(skin.from === "osu" ? lost("Not carried over to Etterna", [...etternaLosses(skin), ...skin.left]) : lost("Not carried over to osu!", [...osuLosses(skin), ...skin.left])),
  ];
}
function numbersText(): string {
  const rows = ROWS().map(([what, , e]) => (typeof e === "string" ? "" : `${what.padEnd(22)}${e.name.padEnd(18)}${round(e.get(), e.digits)}${e.unit ?? ""}`));
  const lost = [...(skin.from === "osu" ? [...etternaLosses(skin), ...skin.left] : [])].map((x) => `- ${x.what}: ${x.why}`);
  return [`${skin.name}: numbers to set in Etterna (Til Death theme, ${L().up ? "upscroll" : "downscroll (Reverse)"})`, "", ...rows, "",
    "Put the NoteSkins and Assets folders from this .zip into your Etterna folder.", ...(lost.length ? ["", "Not carried over:", ...lost] : []), ""].join("\r\n");
}

/* first view: Etterna's DivideByZero */
void (async () => {
  try {
    base = Files.fromZip(new Uint8Array(await (await fetch("./etterna-base.zip")).arrayBuffer()));
    const first = await readEtterna(base.under("NoteSkins/dance"), "DivideByZero", base, "DivideByZero");
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) { preview.playing = false; still.textContent = "Play"; }
    start(first);
    tell("This is DivideByZero, from Etterna. Open or drop your own skin to edit it. Nothing is uploaded.");
  } catch (e) { tell(problem(e), true); }
})();
// for driving the page from a test
Object.assign(window, { editor: { get skin() { return skin; }, preview } });
