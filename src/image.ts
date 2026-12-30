import type { Files } from "./files.ts";

/** A picture with its size and place. Units: a column is 64 wide. x, y: its middle, from the middle of the receptor. */
export type Img = { c: HTMLCanvasElement; w: number; h: number; x: number; y: number };
/** Changes to a picture; the picture itself stays as it was. */
export type Edit = { hue: number; sat: number; light: number; paint: string | null; scale: number; turn: number; flip: boolean; alpha: number };
export const NO_EDIT: Edit = { hue: 0, sat: 100, light: 100, paint: null, scale: 100, turn: 0, flip: false, alpha: 100 };
export type Pic = { img: Img; edit: Edit; swapped?: boolean };

export const isEdited = (p: Pic | null): boolean => !!p && (!!p.swapped || (Object.keys(NO_EDIT) as (keyof Edit)[]).some((k) => p.edit[k] !== NO_EDIT[k]));

export function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h));
  const g = c.getContext("2d", { willReadFrequently: true })!;
  g.imageSmoothingQuality = "high";
  return [c, g];
}

const TYPES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", bmp: "image/bmp", gif: "image/gif" };
export async function decode(data: Uint8Array, name: string): Promise<HTMLCanvasElement> {
  const type = TYPES[name.split(".").pop()!.toLowerCase()] ?? "image/png";
  let bitmap: ImageBitmap;
  try { bitmap = await createImageBitmap(new Blob([data as BlobPart], { type })); }
  catch { throw new Error(`${name.split("/").pop()} is not a picture this browser can read`); }
  const [c, g] = canvas(bitmap.width, bitmap.height);
  g.drawImage(bitmap, 0, 0);
  bitmap.close();
  return c;
}
/** Decodes each file once. */
export class Pictures {
  private done = new Map<string, Promise<HTMLCanvasElement>>();
  private files: Files;
  constructor(files: Files) { this.files = files; }
  get(path: string): Promise<HTMLCanvasElement> {
    let p = this.done.get(path);
    if (!p) this.done.set(path, (p = decode(this.files.get(path)!, path)));
    return p;
  }
}

/** Cuts off empty edges; null if there is nothing to see. */
export function trim(img: Img): Img | null {
  const { width: W, height: H } = img.c, d = img.c.getContext("2d")!.getImageData(0, 0, W, H).data;
  let x0 = W, x1 = -1, y0 = H, y1 = -1;
  for (let y = 0, i = 3; y < H; y++) for (let x = 0; x < W; x++, i += 4) if (d[i]! > 2) {
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  if (x1 < 0) return null;
  const w = x1 - x0 + 1, h = y1 - y0 + 1, kx = img.w / W, ky = img.h / H;
  const [c, g] = canvas(w, h);
  g.drawImage(img.c, -x0, -y0);
  return { c, w: w * kx, h: h * ky, x: img.x + (x0 + w / 2 - W / 2) * kx, y: img.y + (y0 + h / 2 - H / 2) * ky };
}

export const flipY = (img: Img): Img => {
  const [c, g] = canvas(img.c.width, img.c.height);
  g.scale(1, -1); g.drawImage(img.c, 0, -img.c.height);
  return { ...img, c, y: -img.y };
};

/** Pixels per unit worth keeping. */
export const density = (img: Img): number => img.c.width / img.w;
/** How far the picture reaches from the middle, sideways and up or down. */
export const reach = (img: Img): [number, number] => [Math.abs(img.x) + img.w / 2, Math.abs(img.y) + img.h / 2];

/** Draws pictures into one of a fixed size around the same middle. */
export function cell(img: Img | null, w: number, h: number, s: number): HTMLCanvasElement {
  const [c, g] = canvas(w * s, h * s);
  if (img) g.drawImage(img.c, (w / 2 + img.x - img.w / 2) * s, (h / 2 + img.y - img.h / 2) * s, img.w * s, img.h * s);
  return c;
}

/** Is every row the same? Then stretching and repeating look alike. */
export function plain(c: HTMLCanvasElement): boolean {
  const { width: W, height: H } = c, d = c.getContext("2d")!.getImageData(0, 0, W, H).data, row = W * 4;
  for (let i = row; i < d.length; i++) if (Math.abs(d[i]! - d[i % row]!) > 6 && d[i | 3]! > 6) return false;
  return H > 0;
}

/** Gives every row the same colours, so a pattern becomes straight lines that can be stretched. */
export function straight(c: HTMLCanvasElement): HTMLCanvasElement {
  const { width: W, height: H } = c, d = c.getContext("2d")!.getImageData(0, 0, W, H).data, [out, g] = canvas(W, 16), row = g.createImageData(W, 16);
  for (let x = 0; x < W; x++) {
    let r = 0, gr = 0, b = 0, sum = 0, a = 0;
    for (let y = 0; y < H; y++) { const i = (y * W + x) * 4, w = d[i + 3]!; r += d[i]! * w; gr += d[i + 1]! * w; b += d[i + 2]! * w; sum += w; a = Math.max(a, w); }
    for (let y = 0; y < 16 && sum; y++) row.data.set([r / sum, gr / sum, b / sum, a], (y * W + x) * 4);
  }
  g.putImageData(row, 0, 0);
  return out;
}

function toHsl(r: number, g: number, b: number): [number, number, number] {
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
  if (!d) return [0, 0, l];
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, l > 0.5 ? d / (2 - max - min) : d / (max + min), l];
}
function toRgb(h: number, s: number, l: number): [number, number, number] {
  const a = s * Math.min(l, 1 - l), f = (n: number): number => { const k = (n + h / 30) % 12; return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)); };
  return [f(0), f(8), f(4)];
}
const hex = (s: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16) / 255) as [number, number, number];

function recolour(c: HTMLCanvasElement, e: Edit): HTMLCanvasElement {
  if (!e.hue && e.sat === 100 && e.light === 100 && !e.paint) return c;
  const [out, g] = canvas(c.width, c.height);
  g.drawImage(c, 0, 0);
  const data = g.getImageData(0, 0, c.width, c.height), d = data.data, paint = e.paint ? toHsl(...hex(e.paint)) : null;
  for (let i = 0; i < d.length; i += 4) {
    if (!d[i + 3]) continue;
    let [h, s, l] = toHsl(d[i]! / 255, d[i + 1]! / 255, d[i + 2]! / 255);
    // paint keeps black, white and the shading, and gives everything between the chosen colour
    if (paint) { const mid = l < 0.5 ? l * 2 * paint[2] : paint[2] + (l - 0.5) * 2 * (1 - paint[2]); h = paint[0]; s = paint[1]; l = mid; }
    h = (h + e.hue + 360) % 360; s = Math.min(1, (s * e.sat) / 100); l = Math.min(1, (l * e.light) / 100);
    const [r, gr, b] = toRgb(h, s, l);
    d[i] = r * 255; d[i + 1] = gr * 255; d[i + 2] = b * 255;
  }
  g.putImageData(data, 0, 0);
  return out;
}

const cache = new WeakMap<Pic, { key: string; img: Img | null }>();
/** The picture with its changes. */
export function finish(p: Pic | null | undefined): Img | null {
  if (!p) return null;
  const key = JSON.stringify(p.edit), old = cache.get(p);
  if (old?.key === key) return old.img;
  const { img, edit: e } = p;
  let out: Img | null = img;
  if (e.alpha <= 0 || e.scale <= 0) out = null;
  else if (key !== JSON.stringify(NO_EDIT)) {
    let c = recolour(img.c, e), w = img.w, h = img.h;
    if (e.turn || e.flip || e.alpha !== 100) {
      const side = e.turn % 180 !== 0;
      const [t, g] = canvas(side ? c.height : c.width, side ? c.width : c.height);
      g.globalAlpha = e.alpha / 100;
      g.translate(t.width / 2, t.height / 2); if (e.flip) g.scale(-1, 1); g.rotate((e.turn * Math.PI) / 180);
      g.drawImage(c, -c.width / 2, -c.height / 2);
      c = t; if (side) [w, h] = [h, w];
    }
    const k = e.scale / 100;
    out = { c, w: w * k, h: h * k, x: img.x, y: img.y };
  }
  cache.set(p, { key, img: out });
  return out;
}

export async function png(c: HTMLCanvasElement): Promise<Uint8Array> {
  const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, "image/png"));
  if (!blob) throw new Error("The browser could not write a picture");
  return new Uint8Array(await blob.arrayBuffer());
}
