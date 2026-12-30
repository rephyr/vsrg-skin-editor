import type { Files } from "./files.ts";
import { type Pic, type Img, NO_EDIT, finish, reach } from "./image.ts";
import type { Layout } from "./numbers.ts";

export const PARTS = ["note", "head", "body", "tail", "receptor", "pressed", "hit", "holding"] as const;
export type Part = (typeof PARTS)[number];
export const PART_NAMES: Record<Part, string> = {
  note: "Arrows", head: "Hold start", body: "Hold body", tail: "Hold end", receptor: "Receptors", pressed: "Receptors, key down", hit: "Hit flash", holding: "Hold flash",
};
export const BUTTONS = ["Left", "Down", "Up", "Right"] as const;
/** Etterna's order of snap colours. */
export const SNAPS = ["4th", "8th", "12th", "16th", "24th", "32nd", "48th", "64th"] as const;
export const JUDGES = ["Marvelous", "Perfect", "Great", "Good", "Bad", "Miss"] as const;

/** One 4K skin, whichever game it came from. Pictures are for downscroll. */
export type Skin = {
  name: string; author: string; from: "osu" | "etterna";
  /** part -> column -> frame. Arrows and hold starts have one frame, or one for each snap. */
  parts: Record<Part, (Pic | null)[][]>;
  delays: Partial<Record<Part, number[]>>;
  stretchBody: boolean;
  /** The body stops where the end picture starts. Otherwise it runs on to the middle of the end, like in osu!. */
  bareEnds: boolean;
  /** Which snap osu! gets, for each column. */
  osuSnap: number[];
  judge: (Pic | null)[]; digits: (Img | null)[] | null;
  layout: Layout;
  /** Things in the opened skin that this program does not carry over. */
  left: { what: string; why: string }[];
  notes: string[];
  source: {
    files: Files; layout: Layout; name: string; author: string;
    /** osu!: heights of the arrow pictures compared to the column width. */ noteH?: number; hitPosition?: number;
  };
};

export const pic = (img: Img | null): Pic | null => img && { img, edit: { ...NO_EDIT } };
export const at = (skin: Skin, part: Part, col: number, frame: number): Pic | null => {
  const f = skin.parts[part][col] ?? [];
  return f.length ? f[frame % f.length] ?? null : null;
};
export const shown = (skin: Skin, part: Part, col: number, frame = 0): Img | null => finish(at(skin, part, col, frame));

/** Parts that differ from the file that was opened. */
export function changedParts(skin: Skin): Set<Part> {
  const out = new Set<Part>();
  for (const part of PARTS) for (const col of skin.parts[part]) for (const p of col)
    if (p && (p.swapped || JSON.stringify(p.edit) !== JSON.stringify(NO_EDIT))) out.add(part);
  return out;
}

/** Height that all arrow pictures get in an osu! skin, compared to the column width. */
export function noteHeight(skin: Skin): number {
  const edited = changedParts(skin);
  if (skin.from === "osu" && skin.source.noteH && !edited.has("note") && !edited.has("head")) return skin.source.noteH;
  let far = 0;
  for (const part of ["note", "head"] as const) skin.parts[part].forEach((col, c) => col.forEach((_, f) => { const img = shown(skin, part, c, f); if (img) far = Math.max(far, reach(img)[1]); }));
  return Math.max(2, Math.ceil(far) * 2) / 64 || 1;
}
