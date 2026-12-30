import { type Img, canvas, finish } from "./image.ts";
import type { Layout } from "./numbers.ts";
import { type Part, type Skin, JUDGES, shown } from "./skin.ts";

type Note = { beat: number; col: number; len: number; snap: number };
const BEATS = 16, BPM = 140;
/** A short loop with every snap, a jump and holds. */
const CHART: Note[] = (() => {
  const out: Note[] = [], add = (beat: number, cols: string, len = 0): void => { for (const c of cols) out.push({ beat, col: +c, len, snap: snapOf(beat) }); };
  "0213021320310213".split("").forEach((c, i) => add(i / 4, c));
  add(4, "03"); add(4.5, "1"); add(5, "2"); add(5 + 1 / 3, "1"); add(5 + 2 / 3, "0"); add(6, "3", 1.5); add(6.5, "1"); add(7, "0"); add(7.5, "2");
  add(8, "12"); add(8.5, "03"); add(9, "12"); add(9.5, "03"); [0, 1, 2, 3, 4, 5].forEach((i) => add(10 + i / 6, "012321"[i]!)); add(11, "0"); add(11.5, "3");
  add(12, "0", 2); add(12.5, "2"); add(12.75, "3"); add(13, "1"); add(13.5, "2"); add(13.625, "3"); add(13.75, "2"); add(13.875, "1"); add(14, "13"); add(14.5, "2", 1); add(15, "0"); add(15.5, "1");
  return out;
})();
function snapOf(beat: number): number { return [1, 2, 3, 4, 6, 8, 12].findIndex((d) => Math.abs(beat * d - Math.round(beat * d)) < 1e-4) ?? 7; }

export type Grab = "receptor" | "judge" | "combo";

/** Draws the skin on a 480 high screen, moving. */
export class Preview {
  skin: Skin | null = null;
  playing = true;
  asOsu = false; // one arrow picture per column
  private g: CanvasRenderingContext2D;
  private el: HTMLCanvasElement;
  private beat = 0; private last = 0; private asked = 0; private scale = 1; private width = 0;
  private size = new Map<Grab, [number, number, number, number]>();

  constructor(el: HTMLCanvasElement, onDrag: (what: Grab, dx: number, dy: number, done: boolean) => void) {
    this.el = el; this.g = el.getContext("2d")!;
    new ResizeObserver(() => { this.fit(); this.draw(); }).observe(el);
    let held: { what: Grab; x: number; y: number } | null = null;
    const where = (e: PointerEvent): [number, number] => { const r = el.getBoundingClientRect(), k = 480 / r.height; return [(e.clientX - r.left) * k - this.width / 2, (e.clientY - r.top) * k]; };
    el.addEventListener("pointerdown", (e) => { const [x, y] = where(e), what = this.over(x, y); if (what) { held = { what, x, y }; el.setPointerCapture(e.pointerId); } });
    el.addEventListener("pointermove", (e) => {
      const [x, y] = where(e);
      if (!held) { el.style.cursor = this.over(x, y) ? "grab" : ""; return; }
      el.style.cursor = "grabbing";
      onDrag(held.what, x - held.x, (y - held.y) * (this.skin?.layout.up ? -1 : 1), false);
      held.x = x; held.y = y;
    });
    const drop = (): void => { if (held) onDrag(held.what, 0, 0, true); held = null; el.style.cursor = ""; };
    el.addEventListener("pointerup", drop); el.addEventListener("pointercancel", drop);
    document.addEventListener("visibilitychange", () => this.wake());
  }
  private over(x: number, y: number): Grab | null {
    for (const [what, [cx, cy, w, h]] of this.size) if (Math.abs(x - cx) < w / 2 && Math.abs(y - cy) < h / 2) return what;
    return null;
  }
  private fit(): void {
    const r = this.el.getBoundingClientRect(), dpr = Math.min(devicePixelRatio || 1, 1440 / Math.max(1, r.height)); // enough for sharp arrows, not a full 4K canvas
    this.el.width = Math.max(1, Math.round(r.width * dpr)); this.el.height = Math.max(1, Math.round(r.height * dpr));
    this.scale = this.el.height / 480; this.width = this.el.width / this.scale;
  }
  set(skin: Skin): void { this.skin = skin; if (this.playing) this.wake(); else this.draw(); }
  play(on: boolean): void { this.playing = on; this.wake(); }
  private wake(): void {
    cancelAnimationFrame(this.asked);
    if (!this.playing || document.hidden) return;
    this.last = performance.now();
    const step = (now: number): void => { this.beat = (this.beat + (Math.min(100, now - this.last) / 60000) * BPM) % BEATS; this.last = now; this.draw(); this.asked = requestAnimationFrame(step); };
    this.asked = requestAnimationFrame(step);
  }
  /** For tests and still pictures. */
  still(beat: number): void { this.playing = false; cancelAnimationFrame(this.asked); this.beat = beat; this.draw(); }

  draw(): void {
    const { g, skin } = this;
    if (!skin || !this.width) return;
    const L = skin.layout, k = L.size / 64, pitch = L.size + L.gap, mid = this.width / 2;
    const colX = (c: number): number => mid + L.x + (c - 1.5) * pitch, turn = (y: number): number => (L.up ? 480 - y : y);
    g.setTransform(this.scale, 0, 0, this.scale, 0, 0);
    g.fillStyle = "#07040a"; g.fillRect(0, 0, this.width, 480);
    g.imageSmoothingQuality = "high";
    const put = (i: Img | null, x: number, y: number, alpha = 1, add = false): void => {
      if (!i) return;
      g.globalAlpha = alpha; g.globalCompositeOperation = add ? "lighter" : "source-over";
      g.drawImage(i.c, x + (i.x - i.w / 2) * k, y + ((L.up ? -i.y : i.y) - i.h / 2) * k, i.w * k, i.h * k);
      g.globalAlpha = 1; g.globalCompositeOperation = "source-over";
    };
    const perBeat = (60 / BPM) * L.speed, secs = 60 / BPM, line = L.recY - L.early;
    const since = (beat: number): number => { const d = this.beat - beat; return ((d % BEATS) + BEATS) % BEATS; };
    const frame = (part: Part, c: number, t: number): Img | null => {
      const n = skin.parts[part][c]?.length ?? 0, d = skin.delays[part] ?? [], all = d.reduce((a, b) => a + b, 0) || 1;
      let i = 0, left = t % all;
      while (i < n - 1 && left >= (d[i] ?? 0.1)) left -= d[i++] ?? 0.1;
      return n ? shown(skin, part, c, i) : null;
    };

    for (let c = 0; c < 4; c++) {
      let hit = 99, held = false;
      for (const n of CHART) if (n.col === c) { const s = since(n.beat); if (n.len && s < n.len) held = true; else if (s < 4) hit = Math.min(hit, s * secs); }
      const y = turn(L.recY), down = held || hit < 0.07;
      put((down && shown(skin, "pressed", c)) || frame("receptor", c, this.beat), colX(c), y);
      if (held) put(frame("holding", c, this.beat * secs), colX(c), y, 1, skin.from === "osu");
      else if (hit < 0.17) put(frame("hit", c, hit), colX(c), y, Math.min(1, (0.2 - hit) * 8), skin.from === "osu");
    }
    const ahead = 480 / perBeat + 1;
    for (const n of CHART) {
      let to = -since(n.beat); // beats until it should be hit
      if (to < -n.len) to += BEATS;
      if (to > ahead || to < -n.len) continue;
      const x = colX(n.col), snap = this.asOsu ? skin.osuSnap[n.col]! : n.snap;
      if (n.len) {
        const y0 = line - Math.max(0, to) * perBeat, y1 = line - (to + n.len) * perBeat, body = shown(skin, "body", n.col), end = shown(skin, "tail", n.col);
        const stop = skin.bareEnds && end ? Math.min(y0, y1 + (end.y + end.h / 2) * k) : y1;
        if (body && y0 > stop) {
          const w = body.w * k, h = Math.max(1, body.h * k), left = x + (body.x - body.w / 2) * k;
          g.save(); g.beginPath(); g.rect(left, L.up ? 480 - y0 : stop, w, y0 - stop); g.clip();
          if (skin.stretchBody || body.h < 2) g.drawImage(body.c, left, L.up ? 480 - y0 : stop, w, y0 - stop);
          else for (let y = stop, i = 0; y < y0 && i < 400; y += h, i++) g.drawImage(body.c, left, L.up ? 480 - y - h : y, w, h);
          g.restore();
        }
        put(end, x, turn(y1));
        put(shown(skin, "head", n.col, snap), x, turn(y0));
      } else put(shown(skin, "note", n.col, snap), x, turn(line - to * perBeat));
    }

    this.size.clear();
    // judgement and combo
    const count = CHART.filter((n) => n.beat <= this.beat).length + 100, j = [0, 0, 1, 0, 0, 2, 0, 1][Math.floor(this.beat) % 8]!;
    const word = finish(skin.judge[j]), jx = mid + L.x + L.judgeX, jy = turn(L.judgeY), z = L.judgeZoom;
    if (word) g.drawImage(word.c, jx + (word.x - word.w / 2) * z, jy + (word.y - word.h / 2) * z, word.w * z, word.h * z);
    else { g.fillStyle = "#8f7c9a"; g.font = "14px 'Maple Mono Variable', monospace"; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(JUDGES[j]!, jx, jy); }
    this.size.set("judge", [L.x + L.judgeX, jy, Math.max(60, (word?.w ?? 0) * z), Math.max(16, (word?.h ?? 0) * z)]);
    const text = String(count), cx = mid + L.x + L.comboX, cy = turn(L.comboY), tall = L.comboSize;
    if (skin.digits) {
      const f = tall / skin.digits[0]!.h, all = [...text].map((d) => skin.digits![+d]!), w = all.reduce((a, d) => a + d.w * f, 0);
      let x = cx - w / 2;
      for (const d of all) { g.drawImage(d.c, x, cy - tall / 2, d.w * f, d.h * f); x += d.w * f; }
    } else { g.fillStyle = "#f4eaf6"; g.font = `600 ${tall * 1.35}px 'Maple Mono Variable', monospace`; g.textAlign = "center"; g.textBaseline = "alphabetic"; g.fillText(text, cx, cy + tall / 2); }
    this.size.set("combo", [L.x + L.comboX, cy, 60, Math.max(16, tall)]);
    this.size.set("receptor", [L.x, turn(L.recY), pitch * 4, L.size]);
  }
}

/** A small picture of one part, for the lists. */
export function thumb(img: Img | null, px: number): HTMLCanvasElement {
  const [c, g] = canvas(px, px);
  if (img) { const k = Math.min(px / 64, px / Math.max(img.w, 1), px / Math.max(img.h, 1)); g.drawImage(img.c, px / 2 - (img.w * k) / 2, px / 2 - (img.h * k) / 2, img.w * k, img.h * k); }
  return c;
}
