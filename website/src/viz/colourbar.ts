// A colour bar under a scene: the map as a strip, its two ends in numbers and
// what it measures between them. It is rebuilt when what it says changes, not
// on every frame of the clock.

import { cssGradient } from "./colormaps";
import { fmt } from "./payload";
import type { Scale } from "./scene";

const drawn = new WeakMap<HTMLElement, string>();

export function bar(host: HTMLElement, s: Scale, label: string) {
  const sig = `${s.map}|${s.lo}|${s.hi}|${label}`;
  if (drawn.get(host) === sig) return;
  drawn.set(host, sig);
  host.textContent = "";
  const strip = document.createElement("div");
  strip.className = "strip";
  strip.style.background = cssGradient(s.map);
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
