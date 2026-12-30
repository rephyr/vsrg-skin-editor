import { Files } from "./files.ts";
import { SkinIni } from "./ini.ts";
import { type Img, Pictures, canvas, cell, density, finish, flipY, plain, png, reach, straight, trim } from "./image.ts";
import { JUDGE_SHRINK, PX, START, type Layout, osu, osuHit, round } from "./numbers.ts";
import { type Part, type Skin, changedParts, noteHeight, pic, shown } from "./skin.ts";

const HITS = ["Hit300g", "Hit300", "Hit200", "Hit100", "Hit50", "Hit0"];
const HIT_FILES = ["mania-hit300g", "mania-hit300", "mania-hit200", "mania-hit100", "mania-hit50", "mania-hit0"];
const KIND = ["1", "2", "2", "1"]; // osu!'s own names for the columns of 4K

type Raw = { c: HTMLCanvasElement; w: number; h: number }; // size in osu! pixels: an @2x file counts half

export async function readOsu(files: Files, fallbackName: string): Promise<Skin> {
  const ini = new SkinIni(files.text("skin.ini") ?? ""), general = ini.read("General"), mania = ini.read("Mania", 4), fonts = ini.read("Fonts");
  if (!mania.size && ini.has("Mania") && !files.paths().some((p) => /^mania-note[12]/i.test(p))) throw new Error("This osu! skin has no 4K part. Only 4K works here for now.");
  const pictures = new Pictures(files), version = parseFloat(general.get("Version") ?? "1") || (general.get("Version") === "latest" ? 2.7 : 1);

  const find = (name: string): [string, number] | null => {
    for (const [end, k] of [["@2x.png", 2], [".png", 1], ["@2x.jpg", 2], [".jpg", 1]] as const) if (files.has(name + end)) return [files.paths().find((p) => Files.key(p) === Files.key(name + end))!, k];
    return null;
  };
  const load = async (name: string): Promise<Raw[]> => {
    name = name.replace(/\.(png|jpg)$/i, "");
    const names: [string, number][] = [];
    for (let i = 0; i < 120; i++) { const f = find(`${name}-${i}`); if (!f) break; names.push(f); }
    if (!names.length) { const f = find(name); if (f) names.push(f); }
    return Promise.all(names.map(async ([path, k]) => { const c = await pictures.get(path); return { c, w: c.width / k, h: c.height / k }; }));
  };
  const image = async (key: string, fallback: string): Promise<Raw[]> => load(mania.get(key) || fallback);
  const num = (key: string, or: number): number => { const v = parseFloat(mania.get(key) ?? ""); return Number.isFinite(v) ? v : or; };
  const list = (key: string, or: number, n = 4): number[] => { const v = (mania.get(key) ?? "").split(",").map(parseFloat); return Array.from({ length: n }, (_, i) => (Number.isFinite(v[i]!) ? v[i]! : or)); };

  const notes: string[] = [], left: Skin["left"] = [];
  const widths = list("ColumnWidth", 30), gaps = list("ColumnSpacing", 0, 3), size = Math.max(1, widths[0]!);
  if (widths.some((w) => w !== size) || gaps.some((g) => g !== gaps[0])) left.push({ what: "Different column widths or gaps", why: `One width and gap is used for all four: ${size} and ${gaps[0]}.` });
  const unit = 64 / size, heightScale = num("WidthForNoteHeightScale", 0) || size; // screen units -> picture units

  const raw = await Promise.all([0, 1, 2, 3].map(async (c) => {
    const k = KIND[c]!, note = await image(`NoteImage${c}`, `mania-note${k}`), head = await image(`NoteImage${c}H`, `mania-note${k}H`), tail = await image(`NoteImage${c}T`, `mania-note${k}T`);
    return {
      note, head: head.length ? head : note, tail: tail.length ? tail : head.length ? head : note,
      body: await image(`NoteImage${c}L`, `mania-note${k}L`), key: await image(`KeyImage${c}`, `mania-key${k}`), down: await image(`KeyImage${c}D`, `mania-key${k}D`),
    };
  }));
  const high = (r: Raw): number => ((r.h / r.w) * heightScale) * unit;
  const h0 = raw[0]!.note[0] ? high(raw[0]!.note[0]) : 64, hitPosition = Math.min(480, Math.max(240, num("HitPosition", 402)));
  if (!raw.some((r) => r.note.length)) notes.push("This skin has no 4K arrow pictures of its own, so osu! uses its default ones. Add pictures under Arrows.");

  const L: Layout = {
    ...START, size, gap: gaps[0]!, recY: hitPosition - (h0 / unit) / 2, judgeY: num("ScorePosition", 300), comboY: num("ComboPosition", 111),
    judgeZoom: JUDGE_SHRINK / PX, speed: osu_speed(general.get("Name") ?? "") ?? START.speed, up: mania.get("UpsideDown") === "1",
  };
  // notes stand on HitPosition with their lower edge, so a picture of another height has another middle
  const stand = (r: Raw | undefined): Img | null => (r ? trim({ c: r.c, w: 64, h: high(r), x: 0, y: (h0 - high(r)) / 2 }) : null);
  // keys hang on the lower edge of the screen in their own height
  const key = (r: Raw | undefined): Img | null => { if (!r) return null; const h = r.h / PX; return trim({ c: r.c, w: 64, h: h * unit, x: 0, y: (480 - h / 2 - L.recY) * unit }); };
  const receptor = raw.map((r) => key(r.key[0])), pressed = raw.map((r) => key(r.down[0]));

  // a key picture about as big as an arrow is a receptor: then the space between it and HitPosition is early or late hitting
  const target = receptor.find((r) => r && r.w > 32 && r.h > 24 && r.h < 90);
  if (target && Math.abs(target.y) > 0.75) {
    const by = target.y;
    L.recY += by / unit; L.early = by / unit;
    for (const r of [...receptor, ...pressed]) if (r) r.y -= by;
  }
  const lightScale = async (keyName: string, fallback: string, widthKey: string): Promise<{ frames: (Img | null)[]; n: number }[]> => {
    const f = await image(keyName, fallback), w = list(widthKey, 0);
    return [0, 1, 2, 3].map((c) => {
      const k = version < 2.5 ? 1 : (w[c] || size) / 30;
      return { n: f.length, frames: f.map((r) => trim({ c: r.c, w: (r.w / PX) * k * unit, h: (r.h / PX) * k * unit, x: 0, y: (hitPosition - L.recY) * unit })) };
    });
  };
  const hit = await lightScale("LightingN", "lightingN", "LightingNWidth"), holding = await lightScale("LightingL", "lightingL", "LightingLWidth");
  const animated = (f: (Img | null)[]): ReturnType<typeof pic>[] => (f.some(Boolean) ? f.map(pic) : []);

  const style = mania.get("NoteBodyStyle"), prefix = fonts.get("ComboPrefix") || "score";
  const judge = await Promise.all(HITS.map(async (k, i) => (await image(k, HIT_FILES[i]!))[0]));
  const digits = await Promise.all([...Array(10).keys()].map(async (d) => (await load(`${prefix}-${d}`))[0]));
  if (digits[0]) L.comboSize = digits[0].h / PX;

  const combo = lazerCombo(files)?.item; // lazer's own layout wins over skin.ini
  if (combo) { L.comboX = combo.Position.x / PX; L.comboY = combo.Position.y / PX; L.comboSize *= combo.Scale.y; }

  const visible = async (keyName: string, fallback: string): Promise<boolean> => (await image(keyName, fallback)).some((r) => trim({ ...r, x: 0, y: 0 }));
  const lit = [1, 2, 3, 4].some((c) => (mania.get(`ColourLight${c}`)?.split(",")[3] ?? "255").trim() !== "0");
  if (lit && await visible("StageLight", "mania-stage-light")) left.push({ what: "Column light on key press", why: "Etterna noteskins have no such part. Give the pressed receptors a glow instead." });
  if ((await Promise.all([visible("StageLeft", "mania-stage-left"), visible("StageRight", "mania-stage-right"), visible("StageBottom", "mania-stage-bottom")])).some(Boolean))
    left.push({ what: "Stage borders", why: "In Etterna the theme draws what is around the notes, not the noteskin." });
  if (await visible("StageHint", "mania-stage-hint")) left.push({ what: "Judgement line picture (StageHint)", why: "Etterna has receptors only. It could be drawn into the receptor pictures." });
  if (raw.some((r) => r.note.length > 1)) left.push({ what: "Animated arrows", why: "The first picture is used." });
  left.push({ what: "Column background colours", why: `Closest in Etterna: Screen Filter in the player options, about ${round(parseFloat(mania.get("Colour1")?.split(",")[3] ?? "255") / 255, 1)}.` });
  if (files.paths().some((p) => /\.(wav|ogg|mp3)$/i.test(p))) left.push({ what: "Hit sounds", why: "Etterna's sounds belong to the theme (Sounds folder), not to a noteskin." });

  // very tall hold pictures have the end drawn in: the top is the end, the rest is body
  let bareEnds = false;
  const tall = raw.map((r) => {
    const b = r.body[0], t = r.tail[0];
    if (!b || (b.h / b.w) * 64 < 600 || (t && trim({ ...t, x: 0, y: 0 }))) return null;
    const k = b.c.width / 64, rows = Math.min(b.c.height, Math.round(256 * k)), [c, g] = canvas(b.c.width, rows);
    g.drawImage(b.c, 0, 0);
    const d = g.getImageData(0, 0, c.width, rows).data, line = c.width * 4;
    let top = rows - 1; // first row from which everything looks like the row below it
    while (top > 0 && !Array.prototype.some.call(d.subarray((top - 1) * line, top * line), (v: number, i: number) => Math.abs(v - d[top * line + i]!) > 6)) top--;
    if (top >= rows - 2) return null;
    bareEnds = true;
    const [one, h] = canvas(c.width, Math.max(1, Math.round(16 * k)));
    h.drawImage(c, 0, rows - 1, c.width, 1, 0, 0, one.width, one.height);
    const [end, e] = canvas(c.width, Math.max(1, top));
    e.drawImage(c, 0, 0);
    return { body: { c: one, w: 64, h: 16, x: 0, y: 0 }, tail: top ? trim({ c: end, w: 64, h: top / k, x: 0, y: top / k / 2 }) : null };
  });
  const name = general.get("Name") || fallbackName, author = general.get("Author") || "";
  const skin: Skin = {
    name, author, from: "osu",
    parts: {
      note: raw.map((r) => [pic(stand(r.note[0]))]), head: raw.map((r) => [pic(stand(r.head[0]))]),
      tail: raw.map((r, c) => { if (tall[c]) return [pic(tall[c].tail)]; const t = r.tail[0]; const i = t ? trim({ c: t.c, w: 64, h: high(t), x: 0, y: 0 }) : null; return [pic(i && flipY(i))]; }),
      body: raw.map((r, c) => { if (tall[c]) return [pic(tall[c].body)]; const b = r.body[0]; return [b && trim({ ...b, x: 0, y: 0 }) ? pic({ c: b.c, w: 64, h: (b.h / b.w) * 64, x: 0, y: 0 }) : null]; }),
      receptor: receptor.map((r) => [pic(r)]), pressed: pressed.map((r) => [pic(r)]),
      hit: hit.map((f) => animated(f.frames)), holding: holding.map((f) => animated(f.frames)),
    },
    delays: { hit: hit[0]!.frames.map(() => Math.max(1 / 60, 0.17 / hit[0]!.n)), holding: holding[0]!.frames.map(() => Math.max(1 / 60, 0.17 / holding[0]!.n)) },
    stretchBody: !bareEnds && (style === undefined ? version < 2.5 : style === "0"), bareEnds, osuSnap: [0, 0, 0, 0],
    judge: judge.map((r) => (r ? pic(trim({ c: r.c, w: r.w, h: r.h, x: 0, y: 0 })) : null)),
    digits: digits.every(Boolean) ? digits.map((r) => ({ c: r!.c, w: r!.w / PX, h: r!.h / PX, x: 0, y: 0 })) : null,
    layout: L, left, notes, source: { files, layout: { ...L }, name, author, noteH: h0 / 64, hitPosition },
  };
  return skin;
}
const HUD = "MainHUDComponents.json";
type Placed = { Type: string; Position: { x: number; y: number }; Scale: { x: number; y: number }; Anchor: number };
/** The mania combo in lazer's layout file, if it hangs from the top middle like osu! puts it. */
function lazerCombo(files: Files): { all: unknown; item: Placed } | null {
  try {
    const all = JSON.parse(files.text(HUD) ?? "null"), item = (all?.DrawableInfo?.mania as Placed[] | undefined)?.find((d) => /ManiaComboCounter/.test(d.Type));
    return item && item.Anchor === 17 ? { all, item } : null;
  } catch { return null; }
}
/** "(speed 32.5)" in the name of a skin. */
function osu_speed(name: string): number | null { const m = /speed\s*([\d.]+)/i.exec(name); return m ? (402 * parseFloat(m[1]!)) / 11.485 : null; }

/** Pictures of one osu! part, ready to save: [file name end, canvas]. */
export async function writeOsu(skin: Skin): Promise<Files> {
  const L = skin.layout, own = skin.from === "osu", out = own ? skin.source.files.under("") : new Files();
  const ini = new SkinIni(own ? out.text("skin.ini") ?? "" : ""), changed = changedParts(skin), old = skin.source.layout;
  const moved = L.size !== old.size || L.recY !== old.recY;
  const noteH = noteHeight(skin), H = noteH * 64, unit = 64 / L.size, dir = "4k-edit/", say: Record<string, string | number> = {};
  const save = async (name: string, c: HTMLCanvasElement, k: 1 | 2 = 2): Promise<string> => { out.set(`${dir}${name}${k === 2 ? "@2x" : ""}.png`, await png(c)); return dir + name; };
  const need = (...p: Part[]): boolean => !own || p.some((x) => changed.has(x));
  const [none] = canvas(4, 4);
  let blank = "";
  const empty = async (): Promise<string> => (blank ||= await save("blank", none, 1));
  const sharp = (img: Img | null): number => Math.min(4, Math.max(2, img ? density(img) : 2));
  const same = new Map<string, string>(); // columns often share a picture
  const each = async (part: string, col: number, img: Img | null, draw: (i: Img) => HTMLCanvasElement): Promise<string> => {
    if (!img) return empty();
    const c = draw(img), id = `${part} ${c.width} ${c.toDataURL()}`;
    if (!same.has(id)) same.set(id, await save(`${part}-${col + 1}`, c));
    return same.get(id)!;
  };

  for (let c = 0; c < 4; c++) {
    const snap = skin.osuSnap[c]!, stand = (i: Img) => cell(i, 64, H, sharp(i));
    // arrows and hold starts share a height, so both are written when one of them changes
    if (need("note", "head")) { say[`NoteImage${c}`] = await each("note", c, shown(skin, "note", c, snap), stand); say[`NoteImage${c}H`] = await each("head", c, shown(skin, "head", c, snap), stand); }
    if (need("tail") && !(own && skin.bareEnds && !changed.has("tail"))) say[`NoteImage${c}T`] = await each("tail", c, endFor(skin, c), (i) => cell(flipY(i), 64, Math.max(H, Math.ceil(reach(i)[1]) * 2), sharp(i)));
    if (need("body")) say[`NoteImage${c}L`] = await each("body", c, shown(skin, "body", c), (i) => cell({ ...i, x: 0, y: 0, c: own || plain(i.c) ? i.c : straight(i.c) }, 64, i.h, sharp(i)));
    if (need("receptor", "pressed") || moved) for (const [part, end] of [["receptor", ""], ["pressed", "D"]] as const) {
      const img = shown(skin, part, c) ?? (part === "pressed" ? shown(skin, "receptor", c) : null);
      say[`KeyImage${c}${end}`] = await each(part, c, img, (i) => {
        const top = L.recY + (i.y - i.h / 2) / unit, k = 2 * PX, [out2, g] = canvas(L.size * k, (480 - top) * k); // from the top of the picture to the lower edge of the screen
        g.drawImage(i.c, (L.size / 2 + (i.x - i.w / 2) / unit) * k, 0, (i.w / unit) * k, (i.h / unit) * k);
        return out2;
      });
    }
  }
  for (const [part, key, file] of [["hit", "LightingN", "hit"], ["holding", "LightingL", "holding"]] as const) if (need(part)) {
    const frames = skin.parts[part][0] ?? [], imgs = frames.map((_, f) => shown(skin, part, 0, f));
    if (!imgs.some(Boolean) || !sameFlash(skin, part)) { say[key] = await empty(); continue; }
    // osu! puts the middle of the flash on HitPosition, which is lower than the middle of the arrow
    const drop = (osuHit(L, noteH) - L.recY) * unit, k = (30 / 64) * PX; // units -> osu! pixels at this column width
    const put = imgs.map((i) => i && { ...i, y: i.y - drop }), W = Math.max(...put.map((i) => (i ? reach(i)[0] : 0))) * 2, T = Math.max(...put.map((i) => (i ? reach(i)[1] : 0))) * 2;
    for (let f = 0; f < put.length; f++) await save(put.length > 1 ? `${file}-${f}` : file, cell(put[f]!, W, T, k * 2));
    say[key] = dir + file; say[key + "Width"] = Array(4).fill(round(L.size, 2)).join(",");
  }
  if (!own || skin.judge.some((p) => p && (p.swapped || finish(p) !== p.img)) || L.judgeZoom !== old.judgeZoom || L.judgeX !== old.judgeX) {
    if (skin.judge.some(Boolean)) for (let i = 0; i < 6; i++) {
      const img = finish(skin.judge[i]);
      if (!img) { say[HITS[i]!] = await empty(); continue; }
      const k = (L.judgeZoom * PX) / JUDGE_SHRINK, x = img.x + L.judgeX / L.judgeZoom; // osu! has no sideways setting, so the picture gets empty space on one side
      const i2 = { ...img, x }, [w, h] = reach(i2);
      say[HITS[i]!] = await save(`judge-${i}`, cell(i2, w * 2, h * 2, k * 2));
    }
  }

  const set = (key: string, value: string | number, was: unknown, is: unknown): void => { if (!own || was !== is) say[key] = value; };
  const hitAt = round(osuHit(L, noteH), 1);
  set("ColumnWidth", Array(4).fill(round(L.size, 2)).join(","), old.size, L.size);
  set("ColumnSpacing", Array(3).fill(round(L.gap, 2)).join(","), old.gap, L.gap);
  if (!own || L.x !== old.x || L.size !== old.size || L.gap !== old.gap) say.ColumnStart = round(osu.ColumnStart.get(L));
  if (!own || Math.abs(hitAt - skin.source.hitPosition!) > 0.05) { say.HitPosition = hitAt; if (!own) say.LightPosition = hitAt; }
  set("ScorePosition", round(L.judgeY, 1), old.judgeY, L.judgeY);
  set("ComboPosition", round(L.comboY, 1), old.comboY, L.comboY);
  set("UpsideDown", L.up ? 1 : 0, old.up, L.up);
  if (!own) {
    Object.assign(say, { KeysUnderNotes: 1, JudgementLine: 0, BarlineHeight: 0, ColumnLineWidth: "0,0,0,0,0", NoteBodyStyle: 0, ColourLight1: "0,0,0,0", ColourLight2: "0,0,0,0", ColourLight3: "0,0,0,0", ColourLight4: "0,0,0,0" });
    for (let c = 1; c <= 4; c++) say[`Colour${c}`] = "0,0,0,255";
    for (const k of ["StageLeft", "StageRight", "StageBottom", "StageHint", "StageLight"]) say[k] = await empty();
    ini.lines = [];
    ini.set("General", undefined, { Name: skin.name, Author: skin.author, Version: "2.5" });
  } else if (skin.name !== skin.source.name || skin.author !== skin.source.author) ini.set("General", undefined, { Name: skin.name, Author: skin.author });
  if (changed.has("body") || !own) say.NoteBodyStyle = skin.stretchBody || !own ? 0 : say.NoteBodyStyle ?? ini.read("Mania", 4).get("NoteBodyStyle") ?? 2;
  const hud = own ? lazerCombo(out) : null;
  if (hud && (L.comboX !== old.comboX || L.comboY !== old.comboY || L.comboSize !== old.comboSize)) {
    const k = L.comboSize / old.comboSize;
    hud.item.Position = { x: L.comboX * PX, y: L.comboY * PX }; hud.item.Scale = { x: hud.item.Scale.x * k, y: hud.item.Scale.y * k };
    out.set(HUD, JSON.stringify(hud.all, null, 2));
  }
  if (Object.keys(say).length) ini.set("Mania", 4, say);
  out.set("skin.ini", ini.toString());
  return out;
}

/** osu! has one flash for all columns, so arrow shaped ones that point four ways can't be used. */
function sameFlash(skin: Skin, part: "hit" | "holding"): boolean {
  const look = [0, 1, 2, 3].map((c) => { const i = shown(skin, part, c); return i ? cell(i, 128, 128, 1).toDataURL() : ""; });
  return look.every((l) => l === look[0]);
}

/** osu! always draws the body up to the middle of the end. If the end must not lie on the body, it moves out by its own length. */
function endFor(skin: Skin, col: number): Img | null {
  const i = shown(skin, "tail", col);
  return i && skin.bareEnds ? { ...i, y: Math.min(i.y, -i.h / 2) } : i;
}

/** Things a finished osu! skin can't hold, given an Etterna one. */
export function osuLosses(skin: Skin): Skin["left"] {
  const out: Skin["left"] = [];
  const snaps = skin.parts.note.some((c) => c.length > 1);
  if (snaps) out.push({ what: "Snap colours", why: "osu! has one arrow picture per column. Pick which colour each column gets, below." });
  const body = shown(skin, "body", 0);
  if (skin.from === "etterna" && body && !plain(body.c)) out.push({ what: "Pattern on holds", why: "It becomes straight lines, because osu!lazer stretches the picture along the hold. Replace the picture under Hold body if you want a solid bar." });
  const flash = (["hit", "holding"] as const).filter((p) => !sameFlash(skin, p));
  if (flash.length) out.push({ what: flash.length > 1 ? "Hit and hold flashes" : flash[0] === "hit" ? "Hit flash" : "Hold flash", why: "osu! has one picture for all columns, and here every column has its own. Use one round picture for all columns to get it back." });
  const end = shown(skin, "tail", 0), longer = end && skin.bareEnds ? Math.max(0, end.y + end.h / 2) : 0;
  if (longer > 1) out.push({ what: "Exact hold ends", why: `osu! draws the body up to the middle of the end, so holds look ${round(((longer * skin.layout.size) / 64 / skin.layout.speed) * 1000)} ms longer than in Etterna. The timing is the same.` });
  const wide = (["note", "receptor", "pressed"] as const).filter((p) => skin.parts[p].some((_, c) => { const i = shown(skin, p, c, skin.osuSnap[c]); return i && reach(i)[0] > 32.6; }));
  if (wide.length) out.push({ what: "Edges wider than a column", why: "osu! cuts pictures at the column width. Make them smaller under Size if it shows." });
  return out;
}
