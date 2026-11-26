// The ground at one place through calendar time: three small charts, east,
// north and up, each on its own axis (the three differ by a factor of ten),
// with the clock's date marked on all of them.
//
// One series a chart, so colour says nothing here but "this is the curve":
// the numbers are in ink, and the pointer reads a date and its value. A press
// or a drag on a chart sets the clock.

import { fmt } from "./payload";
import { monthOf } from "./timeline";

const NS = "http://www.w3.org/2000/svg";
const W = 250, H = 170, M = { l: 42, r: 12, t: 24, b: 28 };
const NAMES = ["east", "north", "up"];
const LINE = "#2a78d6";

function el<K extends keyof SVGElementTagNameMap>(
  tag: K, attrs: Record<string, string | number> = {}): SVGElementTagNameMap[K] {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
}

/** The next round number at or beyond `v`. */
function nice(v: number): number {
  if (!(v > 0)) return 0;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  for (const m of [1, 1.5, 2, 3, 4, 5, 6, 8, 10]) {
    if (m * p >= v * 0.999) return Number((m * p).toPrecision(2));
  }
  return 10 * p;
}

interface Chart {
  svg: SVGSVGElement;
  path: SVGPathElement;
  zero: SVGLineElement;
  hair: SVGLineElement;
  dot: SVGCircleElement;
  ghost: SVGLineElement;
  value: SVGTextElement;
  ticks: SVGGElement;
  lo: number; hi: number;
}

export class PlaceChart {
  /** Called with a fractional row when the visitor presses on a chart. */
  onPick: (pos: number) => void = () => {};
  private charts: Chart[] = [];
  private years: number[] = [];
  private series: Float32Array = new Float32Array(0);      // [row][east, north, up]
  private unit = "";
  private pos = 0;
  private tip: HTMLElement;

  constructor(private root: HTMLElement) {
    root.textContent = "";
    const wrap = document.createElement("div");
    wrap.className = "charts";
    this.tip = document.createElement("div");
    this.tip.className = "tip";
    this.tip.hidden = true;
    root.append(wrap, this.tip);
    for (let c = 0; c < 3; c++) {
      const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, role: "img" });
      const frame = el("rect", {
        x: M.l, y: M.t, width: W - M.l - M.r, height: H - M.t - M.b,
        fill: "none", stroke: "#222", "stroke-width": 0.8,
      });
      const zero = el("line", { stroke: "#bbb", "stroke-width": 0.8 });
      const path = el("path", {
        fill: "none", stroke: LINE, "stroke-width": 2, "stroke-linejoin": "round",
      });
      const ghost = el("line", { stroke: "#bbb", "stroke-width": 1, visibility: "hidden" });
      const hair = el("line", { stroke: "#222", "stroke-width": 1 });
      const dot = el("circle", { r: 4, fill: LINE, stroke: "#fff", "stroke-width": 2 });
      const name = el("text", { x: M.l, y: M.t - 8, class: "lab" });
      name.textContent = NAMES[c];
      const value = el("text", { x: W - M.r, y: M.t - 8, class: "lab", "text-anchor": "end" });
      const ticks = el("g");
      svg.append(zero, frame, ticks, path, ghost, hair, dot, name, value);
      wrap.append(svg);
      const chart: Chart = { svg, path, zero, hair, dot, ghost, value, ticks, lo: 0, hi: 1 };
      this.charts.push(chart);
      const at = (e: PointerEvent) => {
        const box = svg.getBoundingClientRect();
        const x = (e.clientX - box.left) / box.width * W;
        const f = Math.min(Math.max((x - M.l) / (W - M.l - M.r), 0), 1);
        return f * (this.years.length - 1);
      };
      svg.addEventListener("pointerdown", (e) => {
        svg.setPointerCapture(e.pointerId);
        this.onPick(at(e));
      });
      svg.addEventListener("pointermove", (e) => {
        if (!this.years.length) return;
        const pos = at(e);
        if (e.buttons) this.onPick(pos);
        this.hover(c, pos, e);
      });
      svg.addEventListener("pointerleave", () => this.hover(-1, 0, null));
    }
  }

  private x(pos: number): number {
    return M.l + pos / Math.max(this.years.length - 1, 1) * (W - M.l - M.r);
  }

  private y(ch: Chart, v: number): number {
    return M.t + (ch.hi - v) / (ch.hi - ch.lo) * (H - M.t - M.b);
  }

  private at(pos: number, c: number): number {
    const last = this.years.length - 1;
    const p = Math.min(Math.max(pos, 0), last);
    const i = Math.min(Math.floor(p), Math.max(last - 1, 0)), f = p - i;
    const a = this.series[3 * i + c], b = this.series[3 * Math.min(i + 1, last) + c];
    return a + f * (b - a);
  }

  private year(pos: number): number {
    const last = this.years.length - 1;
    const p = Math.min(Math.max(pos, 0), last);
    const i = Math.min(Math.floor(p), Math.max(last - 1, 0));
    return this.years[i] + (p - i) * (this.years[Math.min(i + 1, last)] - this.years[i]);
  }

  /** The calendar years of the rows, once. */
  setAxis(years: number[]) { this.years = years; }

  /** A place's series, `[row][east, north, up]`, and what it is measured in. */
  show(series: Float32Array, unit: string, describe: string) {
    this.series = series; this.unit = unit;
    const n = this.years.length;
    this.charts.forEach((ch, c) => {
      let lo = 0, hi = 0;
      for (let i = 0; i < n; i++) {
        const v = series[3 * i + c];
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
      // a side a fiftieth of the other is not given an axis of its own
      if (-lo < 0.02 * hi) lo = 0;
      if (hi < -0.02 * lo) hi = 0;
      ch.lo = -nice(-lo); ch.hi = nice(hi);
      if (ch.lo === 0 && ch.hi === 0) ch.hi = 1;
      let d = "";
      for (let i = 0; i < n; i++) {
        d += `${i ? "L" : "M"}${this.x(i).toFixed(1)},${this.y(ch, series[3 * i + c]).toFixed(1)}`;
      }
      ch.path.setAttribute("d", d);
      const y0 = this.y(ch, 0);
      for (const [k, v] of [["x1", M.l], ["x2", W - M.r], ["y1", y0], ["y2", y0]] as const) {
        ch.zero.setAttribute(k, String(v));
      }
      ch.svg.setAttribute("aria-label",
        `${NAMES[c]}, ${describe}: from ${fmt(ch.lo)} to ${fmt(ch.hi)} ${unit}`);
      ch.ticks.textContent = "";
      for (const v of new Set([ch.lo, 0, ch.hi])) {
        const t = el("text", {
          x: M.l - 6, y: this.y(ch, v) + 3.5, "text-anchor": "end", class: "tick",
        });
        t.textContent = fmt(v);
        ch.ticks.append(t);
      }
      const y1 = this.years[n - 1];
      for (let yr = Math.ceil(this.years[0] / 10) * 10; yr <= y1; yr += 10) {
        const f = (yr - this.years[0]) / (y1 - this.years[0]);
        const xx = M.l + f * (W - M.l - M.r);
        ch.ticks.append(el("line", {
          x1: xx, x2: xx, y1: H - M.b, y2: H - M.b + 4, stroke: "#222", "stroke-width": 0.8,
        }));
        const t = el("text", { x: xx, y: H - M.b + 16, "text-anchor": "middle", class: "tick" });
        t.textContent = String(yr);
        ch.ticks.append(t);
      }
    });
    this.setTime(this.pos);
  }

  /** Mark the clock's fractional row on every chart. */
  setTime(pos: number) {
    this.pos = pos;
    if (!this.series.length) return;
    const x = this.x(pos);
    this.charts.forEach((ch, c) => {
      const v = this.at(pos, c);
      for (const [k, val] of [["x1", x], ["x2", x], ["y1", M.t], ["y2", H - M.b]] as const) {
        ch.hair.setAttribute(k, String(val));
      }
      ch.dot.setAttribute("cx", String(x));
      ch.dot.setAttribute("cy", String(this.y(ch, v)));
      ch.value.textContent = `${fmt(v)} ${this.unit}`;
    });
  }

  private hover(c: number, pos: number, e: PointerEvent | null) {
    this.charts.forEach((ch) => ch.ghost.setAttribute("visibility", "hidden"));
    if (c < 0 || !e || !this.series.length) { this.tip.hidden = true; return; }
    const x = this.x(pos);
    for (const ch of this.charts) {
      for (const [k, val] of [["x1", x], ["x2", x], ["y1", M.t], ["y2", H - M.b]] as const) {
        ch.ghost.setAttribute(k, String(val));
      }
      ch.ghost.setAttribute("visibility", "visible");
    }
    this.tip.textContent = "";
    const head = document.createElement("div");
    head.className = "head";
    head.textContent = monthOf(this.year(pos));
    this.tip.append(head);
    NAMES.forEach((name, k) => {
      const row = document.createElement("div");
      row.className = "row";
      const b = document.createElement("b");
      b.textContent = fmt(this.at(pos, k));
      const s = document.createElement("span");
      s.textContent = `${this.unit} ${name}`;
      row.append(b, s);
      this.tip.append(row);
    });
    const box = this.root.getBoundingClientRect();
    this.tip.hidden = false;
    const left = Math.min(e.clientX - box.left + 14, box.width - this.tip.offsetWidth - 4);
    this.tip.style.left = `${Math.max(left, 0)}px`;
    this.tip.style.top = `${e.clientY - box.top + 14}px`;
  }
}
