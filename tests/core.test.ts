import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { Files, findSkins } from "../src/files.ts";
import { SkinIni, patchMetrics, parseMetrics } from "../src/ini.ts";
import { NoteskinLua, type Actor } from "../src/lua.ts";
import { START, etterna, osu, osuHit, round } from "../src/numbers.ts";

const base = Files.fromZip(readFileSync(new URL("../public/etterna-base.zip", import.meta.url)));
const dirOf = (files: Files) => (name: string) =>
  name.toLowerCase() === "common" ? "NoteSkins/common/common" : files.paths().find((p) => p.toLowerCase().includes(`/${name.toLowerCase()}/`))?.split("/").slice(0, 3).join("/") ?? null;
const textures = (a: Actor | null): string[] => (a ? [...(a.tex ? [a.tex.split("/").pop()!] : []), ...a.kids.flatMap(textures)] : []);

test("numbers: a real Etterna layout gives the osu! numbers that were matched by hand", () => {
  // size 96, NotefieldY -15, judgement -150, C1111, 18 ms -> ColumnWidth 61, HitPosition 392, speed 32.5
  const l = { ...START };
  etterna.ReceptorSize.set(l, 96); etterna.NotefieldY.set(l, -15); etterna.JudgeY.set(l, -150); etterna.CMod.set(l, 1111); etterna.VisualDelay.set(l, 18);
  assert.equal(round(osu.ColumnWidth.get(l)), 61);
  assert.ok(Math.abs(osuHit(l, 1) - 392) < 1); // 392.7; by hand the column was rounded to 61 first
  assert.equal(osu.ScorePosition.get(l), 90);
  assert.equal(round(osu.ScrollSpeed.get(l), 1), 32.5);
});

test("numbers: every setting comes back the same", () => {
  for (const up of [false, true]) for (const game of [osu, etterna]) for (const [name, n] of Object.entries(game)) {
    const l = { ...START, up, size: 58, early: 12 };
    n.set(l, 77.5);
    assert.ok(Math.abs(n.get(l) - 77.5) < 1e-9, name);
  }
});

test("skin.ini: only the edited lines change, and only for 4K", () => {
  const text = "[General]\nName: a // b\n\n[Mania]\nKeys: 7\nHitPosition: 400\n\n[Mania]\nKeys: 4\nStageLight: x\nHitPosition: 402\nStageLight: y\n\n// end";
  const ini = new SkinIni(text);
  assert.equal(ini.read("Mania", 4).get("StageLight"), "y");
  ini.set("Mania", 4, { HitPosition: 390, NoteImage0: "n" });
  assert.equal(ini.read("Mania", 7).get("HitPosition"), "400");
  assert.equal(ini.read("Mania", 4).get("HitPosition"), "390");
  assert.equal(ini.read("Mania", 4).get("NoteImage0"), "n");
  assert.ok(ini.toString().startsWith("[General]\nName: a // b\n"));
});

test("metrics.ini: patches in place and adds what is missing", () => {
  const out = parseMetrics(patchMetrics("[Global]\nFallbackNoteSkin=x\n[NoteDisplay]\nA=1\n#B=2\n[Press]\nA=5", "NoteDisplay", { A: 3, B: 4 }));
  assert.deepEqual([out.get("notedisplay")!.get("a"), out.get("notedisplay")!.get("b"), out.get("press")!.get("a")], ["3", "4", "5"]);
});

test("DivideByZero: turned arrows, snap colours, blank caps", () => {
  const skin = new NoteskinLua(base, "NoteSkins/dance/DivideByZero", dirOf(base));
  assert.deepEqual(["Left", "Down", "Up", "Right"].map((b) => skin.element(b, "Tap Note")!.rot), [90, 0, 180, -90]);
  assert.deepEqual(textures(skin.element("Up", "Tap Note")), ["_Down Tap Note 1x8.png"]);
  assert.equal(skin.number("TapNoteNoteColorTextureCoordSpacingY"), 0.125);
  assert.deepEqual(skin.element("Left", "Receptor")!.kids[0]!.frames, [{ f: 0, d: 0.2 }, { f: 1, d: 0.8 }]);
  assert.deepEqual(textures(skin.element("Left", "Hold Topcap Active", true)), ["_blank.png"]);
});

test("default: the flash shows only while a key is down", () => {
  const skin = new NoteskinLua(base, "NoteSkins/dance/default", dirOf(base));
  const flash = (c: string[]) => skin.element("Left", "Receptor", false, c)!.kids[1]!.alpha;
  assert.equal(flash([]), 0);
  assert.ok(flash(["Press"]) > 0);
});

test("a skin that never stops is stopped", () => {
  const f = new Files();
  for (const p of base.paths()) f.set(p, base.get(p)!);
  f.set("NoteSkins/dance/bad/NoteSkin.lua", "while true do end");
  assert.throws(() => new NoteskinLua(f, "NoteSkins/dance/bad", dirOf(f)), /too long/);
});

const own = `${homedir()}/Games/etterna/NoteSkins`; // only where Etterna is installed
test("every noteskin in a real install loads", { skip: !existsSync(own) }, () => {
  const f = new Files();
  for (const p of readdirSync(own, { recursive: true, withFileTypes: true })) if (p.isFile()) f.set(`${p.parentPath}/${p.name}`.replace(own, "NoteSkins"), readFileSync(`${p.parentPath}/${p.name}`));
  for (const { dir, game } of findSkins(f, "x")) {
    assert.equal(game, "etterna");
    const skin = new NoteskinLua(f, dir, dirOf(f));
    if (process.env.SHOW) console.log(dir, skin.dirs, skin.missing);
    for (const e of ["Tap Note", "Receptor", "Hold Head Active", "Tap Explosion Bright", "Hold Explosion", "Tap Mine"]) for (const b of ["Left", "Up"]) skin.element(b, e, false, ["Press"]);
    for (const e of ["Hold Body Active", "Hold Bottomcap Active", "Roll Body Active"]) assert.ok(textures(skin.element("Left", e, true)).length, `${dir} ${e}`);
    assert.ok(textures(skin.element("Left", "Tap Note")).length, dir);
  }
});
