import { Files } from "./files.ts";
import { patchMetrics } from "./ini.ts";
import { type Img, Pictures, canvas, cell, density, finish, flipY, plain, png, reach, trim } from "./image.ts";
import { type Actor, NoteskinLua } from "./lua.ts";
import { START, etterna, round } from "./numbers.ts";
import { BUTTONS, JUDGES, PARTS, type Part, type Skin, changedParts, pic, shown } from "./skin.ts";

type Tex = { c: HTMLCanvasElement; cols: number; rows: number; w: number; h: number }; // w, h: one frame, in Etterna's pixels

/** Reads "1x8", "(doubleres)" and "(res 64x64)" out of a file name. */
export function hints(path: string): { cols: number; rows: number; half: boolean; res: [number, number] | null } {
  const name = path.split("/").pop()!, res = /\([^)]*res (\d+)x(\d+)[^)]*\)/i.exec(name), size = [...name.matchAll(/ (\d+)x(\d+)(?=[. (])/g)].at(-1);
  return { cols: size ? +size[1]! : 1, rows: size ? +size[2]! : 1, half: /\(doubleres\)/i.test(name), res: res ? [+res[1]!, +res[2]!] : null };
}
async function texture(pictures: Pictures, path: string): Promise<Tex> {
  const c = await pictures.get(path), h = hints(path), [w, t] = h.res ?? [c.width / (h.half ? 2 : 1), c.height / (h.half ? 2 : 1)];
  return { c, cols: h.cols, rows: h.rows, w: w / h.cols, h: t / h.rows };
}

/** Etterna pads pictures up to a power of two, and snap offsets are parts of that size. */
const padded = (n: number): number => 2 ** Math.ceil(Math.log2(n));

type Piece = { tex: Tex; frame: number; m: DOMMatrix; alpha: number; tint: string | null; add: boolean };
/** Flattens an actor and everything in it to one picture around the actor's middle. */
async function compose(actor: Actor | null, pictures: Pictures, frame = 0, offset: [number, number] = [0, 0]): Promise<Img | null> {
  const pieces: Piece[] = [];
  const walk = async (a: Actor, m0: DOMMatrix, alpha0: number): Promise<void> => {
    if (a.hidden || a.alpha <= 0) return;
    const m = m0.translate(a.x, a.y).rotate(a.rot).scale(a.zx, a.zy), alpha = alpha0 * Math.min(1, a.alpha);
    if (a.tex && !/_blank\.png$/i.test(a.tex)) {
      const tex = await texture(pictures, a.tex), f = a.frames?.length ? a.frames[frame % a.frames.length]!.f : 0;
      const ch = [a.r, a.g, a.b].map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255));
      pieces.push({ tex, frame: f, m, alpha, tint: ch.every((v) => v === 255) ? null : `rgb(${ch.join()})`, add: !!a.add });
    }
    for (const k of a.kids) await walk(k, m, alpha);
  };
  if (actor) await walk(actor, new DOMMatrix(), 1);
  if (!pieces.length) return null;
  let far = [1, 1], s = 1;
  for (const { tex, m } of pieces) {
    s = Math.max(s, tex.c.width / tex.cols / tex.w);
    for (const [x, y] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) { const p = m.transformPoint({ x: (x * tex.w) / 2, y: (y * tex.h) / 2 }); far = [Math.max(far[0]!, Math.abs(p.x)), Math.max(far[1]!, Math.abs(p.y))]; }
  }
  s = Math.min(4, s);
  const W = Math.min(1024, Math.ceil(far[0]!) * 2), H = Math.min(1024, Math.ceil(far[1]!) * 2), [c, g] = canvas(W * s, H * s);
  for (const { tex, frame: f, m, alpha, tint, add } of pieces) {
    const fw = tex.c.width / tex.cols, fh = tex.c.height / tex.rows, many = tex.cols * tex.rows > 1;
    // snap colours are other places in the same picture
    const sx = ((f % tex.cols) * fw + (many ? offset[0] * padded(tex.c.width) : 0)) % tex.c.width, sy = (Math.floor(f / tex.cols) * fh + (many ? offset[1] * padded(tex.c.height) : 0)) % tex.c.height;
    const [one, o] = canvas(fw, fh);
    o.drawImage(tex.c, Math.round(sx), Math.round(sy), fw, fh, 0, 0, fw, fh);
    if (tint) { const [keep, k] = canvas(fw, fh); k.drawImage(one, 0, 0); o.globalCompositeOperation = "multiply"; o.fillStyle = tint; o.fillRect(0, 0, fw, fh); o.globalCompositeOperation = "destination-in"; o.drawImage(keep, 0, 0); }
    g.setTransform(s * m.a, s * m.b, s * m.c, s * m.d, (W / 2 + m.e) * s, (H / 2 + m.f) * s);
    g.globalAlpha = alpha; g.globalCompositeOperation = add ? "lighter" : "source-over";
    g.drawImage(one, -tex.w / 2, -tex.h / 2, tex.w, tex.h);
  }
  return trim({ c, w: W, h: H, x: 0, y: 0 });
}
const longest = (a: Actor | null): Actor["frames"] => { let best = a?.frames ?? []; for (const k of a?.kids ?? []) { const f = longest(k)!; if (f.length > best.length) best = f; } return best; };

/** files: everything that was opened, plus Etterna's own common, default and DivideByZero for skins built on them. */
export async function readEtterna(opened: Files, dir: string, base: Files, fallbackName: string): Promise<Skin> {
  const files = base.under("");
  for (const p of opened.paths()) files.set(`opened/${p}`, opened.get(p)!);
  const here = dir ? `opened/${dir}` : "opened", folders = new Set(files.paths().map((p) => p.slice(0, p.lastIndexOf("/"))));
  const dirOf = (name: string): string | null => {
    const n = name.toLowerCase(), all = [...folders].filter((d) => d.toLowerCase().endsWith(`/${n}`));
    if (n === "common") return "NoteSkins/common/common";
    return all.find((d) => d.startsWith("opened/") && !/noteskins\/(?!dance)/i.test(d)) ?? all.find((d) => /\/dance\//i.test(d)) ?? null;
  };
  const lua = new NoteskinLua(files, here, dirOf), pictures = new Pictures(files), notes: string[] = [], failed: string[] = [];
  if (lua.missing) notes.push(`This noteskin is built on "${lua.missing}", which wasn't in what you opened. Open the whole NoteSkins folder to get everything.`);
  const get = (button: string, element: string, only = false, commands: string[] = []): Actor | null => {
    try { return lua.element(button, element, only, commands); }
    catch (e) { failed.push(`${element}: ${(e as Error).message.replace(/^.*\/(?=[^/]+:\d+:)/, "")}`); return null; }
  };
  const snaps = async (button: string, element: string, metric: string): Promise<(Img | null)[]> => {
    const a = get(button, element), dx = lua.number(`${metric}NoteColorTextureCoordSpacingX`), dy = lua.number(`${metric}NoteColorTextureCoordSpacingY`);
    if (!dx && !dy) return [await compose(a, pictures)];
    const count = lua.number(`${metric}NoteColorCount`, 8) || 8;
    return Promise.all([...Array(8).keys()].map((i) => compose(a, pictures, 0, [dx * Math.min(i, count - 1), dy * Math.min(i, count - 1)])));
  };
  const stop = lua.number("StopDrawingHoldBodyOffsetFromTail"), delays: Skin["delays"] = {};
  const animated = async (part: Part, button: string, a: Actor | null): Promise<(Img | null)[]> => {
    const frames = longest(a)!, n = Math.min(16, Math.max(1, frames.length));
    delays[part] ??= n > 1 ? frames.slice(0, n).map((f) => f.d) : [1];
    const out = await Promise.all([...Array(n).keys()].map((f) => compose(a, pictures, f)));
    return out.some(Boolean) ? out : [];
  };
  const parts = Object.fromEntries(PARTS.map((p) => [p, [] as Skin["parts"]["note"]])) as Skin["parts"];
  const stretch = lua.metric("NoteDisplay", "UseStretchHolds") === "1";
  for (const b of BUTTONS) {
    parts.note.push((await snaps(b, "Tap Note", "TapNote")).map(pic));
    parts.head.push((await snaps(b, "Hold Head Inactive", "HoldHead")).map(pic));
    const body = get(b, "Hold Body Active", true), cap = get(b, "Hold Bottomcap Active", true);
    let img: Img | null = null;
    if (body?.tex && !/_blank/i.test(body.tex)) { const t = await texture(pictures, body.tex), fw = t.c.width / t.cols, fh = t.c.height / t.rows, [c, g] = canvas(fw, fh); g.drawImage(t.c, 0, 0); if (trim({ c, w: 1, h: 1, x: 0, y: 0 })) img = { c, w: t.w, h: t.h, x: 0, y: 0 }; }
    parts.body.push([pic(img && flipY(img))]);
    // the cap hangs from where the body stops; downscroll turns both over
    let end: Img | null = null;
    if (cap?.tex && !/_blank/i.test(cap.tex)) { const t = await texture(pictures, cap.tex), [c, g] = canvas(t.c.width / t.cols, t.c.height / t.rows); g.drawImage(t.c, 0, 0); end = trim({ c, w: t.w, h: t.h, x: 0, y: stop + t.h / 2 }); }
    parts.tail.push([pic(end && flipY(end))]);
    parts.receptor.push((await animated("receptor", b, get(b, "Receptor"))).map(pic));
    parts.pressed.push([pic(await compose(get(b, "Receptor", false, ["Press"]), pictures))]);
    const flash = get(b, "Tap Explosion Bright"), bright = await animated("hit", b, flash);
    parts.hit.push((bright.length ? bright : await animated("hit", b, get(b, "Tap Explosion Dim"))).map(pic));
    parts.holding.push((await animated("holding", b, get(b, "Hold Explosion"))).map(pic));
  }
  if (!parts.note.some((c) => c.some(Boolean))) throw new Error(failed[0] ? `This noteskin could not be read. ${failed[0]}` : "This noteskin has no arrows for 4K (dance). Only 4K works here for now.");
  if (failed.length) notes.push(`Parts that could not be read: ${[...new Set(failed)].join("; ")}`);

  const left: Skin["left"] = [
    { what: "Mines, rolls, lifts and fakes", why: "osu!mania has no such notes." },
    { what: "Combo font", why: "It belongs to the Etterna theme. osu! uses its own digits; put combo-0.png to combo-9.png in the skin to change them." },
    { what: "Receptor movement and beat pulse", why: "osu! has two still pictures: key up and key down." },
  ];
  const name = dir.split("/").pop() || fallbackName;
  const layout = { ...START };
  etterna.CMod.set(layout, 1000);
  return {
    name, author: "", from: "etterna", parts, delays, stretchBody: stretch, bareEnds: true, osuSnap: [0, 0, 0, 0], judge: await readJudgements(opened, base), digits: null, layout, left, notes,
    source: { files: opened.under(dir), layout: { ...layout }, name, author: "" },
  };
}

/** A judgement sheet: six rows, and maybe a second column for late hits. */
export async function sheet(c: HTMLCanvasElement, name: string): Promise<Skin["judge"]> {
  const h = hints(name), rows = h.rows > 1 ? h.rows : 6, k = h.half ? 2 : 1, fw = c.width / h.cols, fh = c.height / rows;
  if (rows < 6) throw new Error("A judgement picture needs six rows, like \"name 1x6.png\"");
  return JUDGES.map((_, i) => { const [one, g] = canvas(fw, fh); g.drawImage(c, 0, -i * fh); return pic(trim({ c: one, w: fw / k, h: fh / k, x: 0, y: 0 })); });
}
async function readJudgements(opened: Files, base: Files): Promise<Skin["judge"]> {
  const mine = opened.paths().filter((p) => /(^|\/)judge?ments\/[^/]+ \dx6[^/]*\.png$/i.test(p)); // one that came along; with more there is no telling which is used
  const [files, path] = mine.length === 1 ? [opened, mine[0]!] : [base, base.list("Assets/Judgments")[0]![1]];
  return sheet(await new Pictures(files).get(path), path);
}

const lua = (s: string): string => JSON.stringify(s);
/** Which of our parts draws which of Etterna's elements. */
const ELEMENTS: Record<Part, string[]> = {
  note: ["Tap Note", "Tap Fake", "Tap Lift"], head: ["Hold Head Active", "Hold Head Inactive", "Roll Head Active", "Roll Head Inactive"],
  body: ["Hold Body Active", "Hold Body Inactive", "Roll Body Active", "Roll Body Inactive"], tail: ["Hold Bottomcap Active", "Hold Bottomcap Inactive", "Roll Bottomcap Active", "Roll Bottomcap Inactive"],
  receptor: ["Receptor"], pressed: ["Receptor"], hit: ["Tap Explosion Bright", "Tap Explosion Dim"], holding: ["Hold Explosion", "Roll Explosion"],
};
const TOPS = ["Hold Topcap Active", "Hold Topcap Inactive", "Roll Topcap Active", "Roll Topcap Inactive", "Hold Tail Active", "Hold Tail Inactive", "Roll Tail Active", "Roll Tail Inactive"];
const safe = (name: string): string => name.replace(/[^\p{L}\p{N} _.-]+/gu, " ").replace(/\s+/g, " ").trim().replace(/^\.+|\.+$/g, "") || "skin";

/** The noteskin's folder, and the judgement picture next to it, laid out like Etterna's own folder. */
export async function writeEtterna(skin: Skin): Promise<Files> {
  const own = skin.from === "etterna", edited = own ? changedParts(skin) : new Set<Part>(PARTS), name = safe(skin.name), out = new Files(), dir = `NoteSkins/dance/${name}/`;
  if (edited.has("receptor") || edited.has("pressed")) { edited.add("receptor"); edited.add("pressed"); }
  if (edited.has("body") || edited.has("tail")) { edited.add("body"); edited.add("tail"); }
  if (own) for (const p of skin.source.files.paths()) out.set(dir + p, skin.source.files.get(p)!);
  const drawn: Record<string, Record<string, string>> = {}, noteDisplay: Record<string, string | number> = {};

  // the noteskin asks for the whole name, so pictures left over from an earlier save are never mixed up with these
  const keep = async (part: string, button: string, size: string, c: HTMLCanvasElement): Promise<void> => {
    const file = `_edit ${part} ${button} ${size}`;
    out.set(`${dir}${file}.png`, await png(c));
    (drawn[part] ??= {})[button] = file;
  };
  const save = async (part: string, button: string, imgs: (Img | null)[]): Promise<void> => {
    if (!imgs.some(Boolean)) return;
    let x = 1, y = 1, s = 2;
    for (const i of imgs) if (i) { const r = reach(i); x = Math.max(x, r[0]); y = Math.max(y, r[1]); s = Math.max(s, density(i)); }
    const W = Math.ceil(x) * 2, H = Math.ceil(y) * 2, n = imgs.length;
    s = Math.min(4, s, 2048 / (H * n), 2048 / W); // Etterna's default limit for a picture is 2048
    // eight snaps are 256 pixels each, so that the padded size is exact and every column has the same offset
    const fw = Math.max(1, Math.round(W * s)), fh = n === 8 ? 256 : Math.max(1, Math.round(H * s)), [c, g] = canvas(fw, fh * n);
    imgs.forEach((i, f) => { if (i) g.drawImage(cell(i, W, H, Math.max(fw / W, fh / H)), 0, f * fh, fw, fh); });
    await keep(part, button, `1x${n} (res ${W}x${H * n})`, c);
  };

  let stop = 0;
  if (edited.has("tail")) { // the body stops where the end picture starts, on the same place in every column
    const ends = BUTTONS.map((_, c) => shown(skin, "tail", c));
    stop = -Math.ceil(Math.max(0, ...ends.map((e) => (e ? e.y + e.h / 2 : 0))));
  }
  for (let c = 0; c < 4; c++) {
    const b = BUTTONS[c]!, all = (part: Part): (Img | null)[] => (skin.parts[part][c] ?? []).map((_, f) => shown(skin, part, c, f));
    if (edited.has("note")) await save("note", b, all("note"));
    if (edited.has("head")) await save("head", b, all("head"));
    if (edited.has("body")) {
      const body = shown(skin, "body", c), end = shown(skin, "tail", c);
      if (body) {
        const up = flipY(body), s = Math.min(4, Math.max(2, density(up)), 2048 / up.h), [t, g] = canvas(up.w * s, up.h * s);
        g.drawImage(up.c, 0, 0, t.width, t.height);
        await keep("body", b, `1x1 (res ${round(up.w)}x${Math.max(1, round(up.h))})`, t);
      }
      // Etterna draws the end below the body, so the last bit of body goes into the end's picture
      const W = Math.ceil(Math.max(32, end ? reach(end)[0] : 0)) * 2, below = end ? Math.max(0, -(end.y - end.h / 2)) : 0, H = Math.max(2, Math.ceil(-stop + below)), s = 4, [t, g] = canvas(W * s, H * s);
      if (body && !skin.bareEnds && stop < 0) g.drawImage(flipY(body).c, (W / 2 - body.w / 2) * s, 0, body.w * s, -stop * s);
      if (end) { const e = flipY(end); g.drawImage(e.c, (W / 2 + e.x - e.w / 2) * s, (e.y - e.h / 2 - stop) * s, e.w * s, e.h * s); }
      await keep("tail", b, `1x1 (res ${W}x${H})`, t);
    }
    if (edited.has("receptor")) { await save("receptor", b, all("receptor")); const down = shown(skin, "pressed", c); if (down) await save("pressed", b, [down]); }
    if (edited.has("hit")) await save("hit", b, all("hit"));
    if (edited.has("holding")) await save("holding", b, all("holding"));
  }

  const spacing = (part: Part, ...of: string[]): void => { if (edited.has(part)) for (const o of of) { noteDisplay[`${o}NoteColorTextureCoordSpacingX`] = 0; noteDisplay[`${o}NoteColorTextureCoordSpacingY`] = (skin.parts[part][0]?.length ?? 1) > 1 ? 0.125 : 0; noteDisplay[`${o}AnimationIsVivid`] = 0; } };
  spacing("note", "TapNote", "TapFake", "TapLift"); spacing("head", "HoldHead", "RollHead");
  if (edited.has("tail")) Object.assign(noteDisplay, { StartDrawingHoldBodyOffsetFromHead: 0, StopDrawingHoldBodyOffsetFromTail: stop, FlipHoldBodyWhenReverse: 1, FlipHeadAndTailWhenReverse: 1, TopHoldAnchorWhenReverse: 1, UseStretchHolds: skin.stretchBody && !(shown(skin, "body", 0) && plain(shown(skin, "body", 0)!.c)) ? 1 : 0 });

  // key pictures that hang down to the edge of the screen turn over with the scroll direction, like in osu!
  const hangs = !own && Math.abs(shown(skin, "receptor", 0)?.y ?? 0) > 4;
  if (edited.size) {
    const table = (part: string): string => `{${BUTTONS.filter((b) => drawn[part]?.[b] !== undefined).map((b) => `${b} = ${lua(drawn[part]![b]!)}`).join(", ")}}`;
    const frames = (part: Part): string => { const n = skin.parts[part][0]?.length ?? 0, d = skin.delays[part] ?? []; return `{${[...Array(n).keys()].map((i) => `{Frame = ${i}, Delay = ${round(d[i] ?? 0.1, 4)}}`).join(", ")}}`; };
    const orig = own ? skin.source.files.text("NoteSkin.lua") : undefined;
    out.set(`${dir}NoteSkin.lua`, `-- Written by VSRG Skin Editor. Pictures that start with "_edit" are drawn from here.
${orig !== undefined ? `-- The noteskin's own code comes first and still draws every part that was not edited.
local base = (function(...)
${orig}
end)(...)` : "local base = ..."}

local parts = {
${[...edited].filter((p) => p !== "pressed").flatMap((p) => ELEMENTS[p].map((e) => `	[${lua(e)}] = ${lua(p)},`)).join("\n")}
${edited.has("tail") ? TOPS.map((e) => `	[${lua(e)}] = "none",`).join("\n") : ""}
}
local drawn = {
${[...new Set([...edited, ...Object.keys(drawn)])].map((p) => `	${p} = ${table(p)},`).join("\n")}
}
local frames = {receptor = ${frames("receptor")}, hit = ${frames("hit")}, holding = ${frames("holding")}}

local function picture(part, button)
	return NOTESKIN:GetPath("", drawn[part][button])
end

local ret = {}
for k, v in pairs(base or {}) do
	ret[k] = v
end

function ret.Load()
	local button, part = Var "Button", parts[Var "Element"]
	if not part then
		return base.Load()
	end
	if not (drawn[part] and drawn[part][button]) then
		if Var "SpriteOnly" then
			return LoadActor(NOTESKIN:GetPath("", "_blank"))
		end
		return Def.Actor {}
	end
	if part == "receptor" then
		local down = drawn.pressed[button] ~= nil
		return Def.ActorFrame {
			Def.Sprite {
				Texture = picture("receptor", button),
				Frames = frames.receptor,
				InitCommand = function(self) self:effectclock("beat") end,
				PressCommand = function(self) self:visible(not down) end,
				LiftCommand = function(self) self:visible(true) end
			},
			down and Def.Sprite {
				Texture = picture("pressed", button),
				InitCommand = function(self) self:visible(false) end,
				PressCommand = function(self) self:visible(true) end,
				LiftCommand = function(self) self:visible(false) end
			} or Def.Actor {}${hangs ? `,
			ReverseOffCommand = function(self) self:zoomy(-1) end,
			ReverseOnCommand = function(self) self:zoomy(1) end` : ""}
		}
	end
	if part == "hit" or part == "holding" then
		return Def.Sprite {
			Texture = picture(part, button),
			Frames = frames[part]${own ? "" : `,
			OnCommand = function(self) self:blend("BlendMode_Add") end`}
		}
	end
	return Def.Sprite {Texture = picture(part, button), Frame0000 = 0, Delay0000 = 1}
end

return ret
`);
    let metrics = own ? skin.source.files.text("metrics.ini") ?? "" : "[Global]\nFallbackNoteSkin=common\n";
    metrics = patchMetrics(metrics, "NoteDisplay", noteDisplay);
    if (!own) {
      const flash = "finishtweening;diffuse,1,1,1,1;zoom,1;linear,0.2;diffusealpha,0";
      for (const s of ["GhostArrowDim", "GhostArrowBright"]) metrics = patchMetrics(metrics, s, Object.fromEntries(["W1", "W2", "W3", "W4", "W5", "Held"].map((w) => [`${w}Command`, flash])));
    }
    out.set(`${dir}metrics.ini`, metrics);
  }

  if (skin.judge.some(Boolean) && (!own || skin.judge.some((p) => p && (p.swapped || finish(p) !== p.img)))) {
    const imgs = skin.judge.map((p) => finish(p)), W = Math.ceil(Math.max(...imgs.map((i) => (i ? reach(i)[0] : 0)))) * 2, H = Math.ceil(Math.max(...imgs.map((i) => (i ? reach(i)[1] : 0)))) * 2;
    const [c, g] = canvas(W * 2, H * 12);
    imgs.forEach((i, f) => { if (i) g.drawImage(cell(i, W, H, 2), 0, f * H * 2); });
    out.set(`Assets/Judgments/${name} 1x6 (Doubleres).png`, await png(c));
  }
  return out;
}

export function etternaLosses(skin: Skin): Skin["left"] {
  const out: Skin["left"] = [];
  if (skin.parts.note.every((c) => c.length < 2)) out.push({ what: "Snap colours", why: "An osu! skin has none, so every snap looks the same. Use Make snap colours under Arrows to add them." });
  if (skin.digits) out.push({ what: "Combo digits", why: "The combo font belongs to the Etterna theme. Its size and place are in the numbers." });
  out.push({ what: "Mines and rolls", why: "osu! has none. Mines look like Etterna's common ones and rolls like the holds." });
  return out;
}
