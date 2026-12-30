/**
 * Where things are on the screen, in units of a 480 high screen. Both games use that height.
 * recY and judgeY are for downscroll; upscroll is the mirror image.
 */
export type Layout = {
  size: number;      // width of a column
  gap: number;       // space between columns
  x: number;         // middle of the playfield, from the middle of the screen
  recY: number;      // middle of the receptors
  early: number;     // how far above the receptor an arrow is at the moment it should be hit
  judgeX: number; judgeY: number;
  judgeZoom: number; // drawn size of a judgement picture, 1 = one unit per pixel
  comboX: number; comboY: number; comboSize: number; // middle, and height of a digit
  speed: number;     // units per second
  up: boolean;
};

/** osu! draws its pictures on a 768 high screen. */
export const PX = 768 / 480;
/** osu! shrinks a judgement to 0.7 right after it pops up and it stays there. */
export const JUDGE_SHRINK = 0.7;
const SPREAD = 164;       // Til Death: receptors are this far from the middle of the screen at 100 %
const COMBO_DIGIT = 37;   // Til Death: height of a combo digit at zoom 1; the number is drawn 0.1 smaller than ComboZoom
const OSU_WIDTH = 480 * 16 / 9;

export const START: Layout = {
  size: 64, gap: 0, x: 0, recY: 240 + SPREAD, early: 0, judgeX: 0, judgeY: 200, judgeZoom: 0.44,
  comboX: 0, comboY: 111, comboSize: 16, speed: 1000, up: false,
};

type Num = { get(l: Layout): number; set(l: Layout, v: number): void };
/** noteH: height of an arrow picture compared to the column width. osu! hits when the arrow's lower edge is on HitPosition. */
export const osuHit = (l: Layout, noteH: number): number => l.recY + (noteH * l.size) / 2 - l.early;

export const osu = {
  ColumnWidth: { get: (l) => l.size, set: (l, v) => { l.size = v; } },
  ColumnSpacing: { get: (l) => l.gap, set: (l, v) => { l.gap = v; } },
  ColumnStart: { get: (l) => OSU_WIDTH / 2 + l.x - (4 * l.size + 3 * l.gap) / 2, set: (l, v) => { l.x = v - OSU_WIDTH / 2 + (4 * l.size + 3 * l.gap) / 2; } },
  ScorePosition: { get: (l) => l.judgeY, set: (l, v) => { l.judgeY = v; } },
  ComboPosition: { get: (l) => l.comboY, set: (l, v) => { l.comboY = v; } },
  ScrollSpeed: { get: (l) => (l.speed * 11.485) / 402, set: (l, v) => { l.speed = (402 * v) / 11.485; } },
} satisfies Record<string, Num>;

const flip = (l: Layout, y: number): number => (l.up ? 480 - y : y);
export const etterna = {
  ReceptorSize: { get: (l) => (l.size / 64) * 100, set: (l, v) => {
    const y = etterna.NotefieldY.get(l), c = etterna.CMod.get(l);
    l.size = (v / 100) * 64; etterna.NotefieldY.set(l, y); etterna.CMod.set(l, c); // Etterna scales these with the arrows
  } },
  NotefieldX: { get: (l) => l.x, set: (l, v) => { l.x = v; } },
  NotefieldY: { get: (l) => l.recY - 240 - (SPREAD * l.size) / 64, set: (l, v) => { l.recY = 240 + (SPREAD * l.size) / 64 + v; } },
  NotefieldSpacing: { get: (l) => l.gap, set: (l, v) => { l.gap = v; } },
  /** Seconds in Etterna's options; milliseconds here. Bigger = arrows later. */
  VisualDelay: { get: (l) => (l.early / l.speed) * 1000, set: (l, v) => { l.early = (v / 1000) * l.speed; } },
  JudgeX: { get: (l) => l.judgeX, set: (l, v) => { l.judgeX = v; } },
  JudgeY: { get: (l) => flip(l, l.judgeY) - 240, set: (l, v) => { l.judgeY = flip(l, v + 240); } },
  JudgeZoom: { get: (l) => l.judgeZoom, set: (l, v) => { l.judgeZoom = v; } },
  ComboX: { get: (l) => l.comboX, set: (l, v) => { l.comboX = v; } },
  // Etterna places the lower edge of the combo, osu! the middle
  ComboY: { get: (l) => flip(l, l.comboY) + l.comboSize / 2 - 240, set: (l, v) => { l.comboY = flip(l, v + 240 - l.comboSize / 2); } },
  ComboZoom: { get: (l) => l.comboSize / COMBO_DIGIT + 0.1, set: (l, v) => {
    const y = etterna.ComboY.get(l);
    l.comboSize = Math.max(1, (v - 0.1) * COMBO_DIGIT); etterna.ComboY.set(l, y);
  } },
  CMod: { get: (l) => (l.speed * 60) / l.size, set: (l, v) => { l.speed = (v / 60) * l.size; } },
} satisfies Record<string, Num>;

export const round = (v: number, digits = 0): number => { const k = 10 ** digits; return Math.round(v * k) / k + 0; };
