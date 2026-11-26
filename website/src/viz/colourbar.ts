// A colour bar under a scene: the map as a strip, its two ends in numbers and
// what it measures between them. A scale that is not linear gives its own
// marks instead, each a fraction along the strip and its number, with what it
// measures on a line below. It is rebuilt when what it says changes, not on
// every frame of the clock.

import { cssGradient } from "./colormaps";
import { fmt } from "./payload";
import type { Scale } from "./scene";

const drawn = new WeakMap<HTMLElement, string>();

export function bar(host: HTMLElement, s: Scale, label: string,
                    marks: [number, string][] | null = null) {
  const sig = `${s.map}|${s.lo}|${s.hi}|${label}|${marks?.join(";") ?? ""}`;
  if (drawn.get(host) === sig) return;
  drawn.set(host, sig);
  host.textContent = "";
  const strip = document.createElement("div");
  strip.className = "strip";
  strip.style.background = cssGradient(s.map);
  if (marks) {
    const row = document.createElement("div");
    row.className = "marks";
    for (const [f, text] of marks) {
      const m = document.createElement("span");
      m.style.left = `${(100 * f).toFixed(3)}%`;
      m.textContent = text;
      if (f <= 0) m.className = "first";
      if (f >= 1) m.className = "last";
      row.append(m);
    }
    const what = document.createElement("div");
    what.className = "what";
    what.textContent = label;
    host.append(strip, row, what);
    return;
  }
  const ends = document.createElement("div");
  ends.className = "ends";
  for (const [text, cls] of [[fmt(s.lo), ""], [label, "mid"], [fmt(s.hi), ""]]) {
    const e = document.createElement("span");
    e.textContent = text;
    if (cls) e.className = cls;
    ends.append(e);
  }
  host.append(strip, ends);
}
