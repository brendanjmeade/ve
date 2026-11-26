// The Japan page: one model of a real place, moved through calendar time.
//
// What arrives is what the other models' sheets arrive as -- nodes,
// triangles, orthonormal modes, and tables with one row per time -- with
// four differences. The colour scale is logarithmic unless the visitor
// asks otherwise: one earthquake's relaxation is a hundred times any
// other's, and on a linear scale it is all there is to see. So the modes
// are held to the scale's FLOOR, not to its top, and each quantity has its
// own. A row is a calendar date. A table belongs to a
// rheology, because this model was solved on a grid of mantle moduli and
// the rheology was chosen afterwards: changing it here fetches another
// table and no other array. And the earthquakes' own displacements are a
// second set of modes with one row an earthquake: they are steps, so the
// page adds the rows of those that have happened and never interpolates
// across one.
//
// Nothing is displaced: the sheets are where the model has them, to scale,
// and the motion is in the colour.

import type { LineSegments, Material } from "three";
import { bar } from "./colourbar";
import { combine, fmt, Payload, type ArrayRef, type Quantity } from "./payload";
import { PlaceChart } from "./places";
import { SheetScene, type Scale, type Sheet } from "./scene";
import { Clock, Timeline } from "./timeline";

interface ModesRef extends ArrayRef { components: number; modes: number; }

interface SheetDoc {
  label: string;
  nodes: number;
  triangles: number;
  elements: number;
  mesh: { nodes: ArrayRef; triangles: ArrayRef };
  /** The modes of each tabulated quantity. */
  fields: Record<string, ModesRef>;
  co: ModesRef & { rows: ArrayRef };
}

interface QuantityDoc {
  key: string; label: string; unit: string;
  /** The limits of a linear colour scale, by scalar. */
  range: Record<string, number>;
  /** A logarithmic one runs from `floor` to `top[scalar]`, a power of ten. */
  floor: number;
  top: Record<string, number>;
}

interface BodyDoc {
  key: string; label: string; tau_M: number; tau_K: number; kelvin: number;
  rows: ArrayRef;
}

interface EventDoc {
  date: string; year: number; mag: number; place: string; depth: number;
  source: string; region: string; segments: [number, number];
}

interface JapanDoc {
  label: string;
  source: { run: string; mbem_git: string | null };
  numbers: Record<string, any>;
  box: { lo: [number, number, number]; hi: [number, number, number] };
  view_depth: number;
  axis: Quantity;
  quantities: QuantityDoc[];
  bodies: BodyDoc[];
  sheets: Record<string, SheetDoc>;
  /** Where a sheet's table of a quantity starts in a rheology's rows. */
  layout: Record<string, Record<string, number>>;
  sites: {
    names: string[]; xy: [number, number][]; at: Record<string, number>;
    steps: number[][][];          // [earthquake][place][east, north, up]
  };
  events: EventDoc[];
  outlines: ArrayRef & { segments: number };
  coast: ArrayRef & { segments: number };
}

interface Held {
  name: string;
  doc: SheetDoc;
  sheet: Sheet;
  rim: LineSegments | null;
  fields: Map<string, Float32Array>;
  at: Float32Array;
  co?: { modes: Float32Array; rows: Float32Array; at: Float32Array };
}

/** A number on a colour bar: whole, with its thousands apart. */
function plain(v: number): string {
  return Number(v.toPrecision(2)).toLocaleString("en-US").replace("-", "−");
}

const SCALARS: { key: "x" | "y" | "z" | "mag"; label: string; signed: boolean }[] = [
  { key: "z", label: "up", signed: true },
  { key: "x", label: "east", signed: true },
  { key: "y", label: "north", signed: true },
  { key: "mag", label: "size", signed: false },
];

const PINK = 0xb5367a, INK = 0x222222, GREY = 0x777777, EDGE = 0x999999;

/** The rim of a sheet: the edges that belong to one triangle only. */
function rim(nodes: Float32Array, tris: Uint32Array): number[] {
  const seen = new Map<number, number>(), n = nodes.length / 3;
  for (let t = 0; t < tris.length; t += 3) {
    for (let k = 0; k < 3; k++) {
      const a = tris[t + k], b = tris[t + (k + 1) % 3];
      const key = Math.min(a, b) * n + Math.max(a, b);
      seen.set(key, (seen.get(key) ?? 0) + 1);
    }
  }
  const out: number[] = [];
  for (const [key, count] of seen) {
    if (count !== 1) continue;
    const a = Math.floor(key / n), b = key % n;
    out.push(nodes[3 * a], nodes[3 * a + 1], nodes[3 * a + 2],
             nodes[3 * b], nodes[3 * b + 1], nodes[3 * b + 2]);
  }
  return out;
}

/** A circle on the free surface, as line segments. */
function ring(x: number, y: number, r: number, n = 28): number[] {
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = 2 * Math.PI * i / n, b = 2 * Math.PI * (i + 1) / n;
    out.push(x + r * Math.cos(a), y + r * Math.sin(a), 0,
             x + r * Math.cos(b), y + r * Math.sin(b), 0);
  }
  return out;
}

export async function startJapan(root: HTMLElement, baseUrl: string) {
  const q = <T extends HTMLElement>(s: string) => root.querySelector<T>(s)!;
  const status = q<HTMLElement>("[data-status]");
  const latest = q<HTMLElement>("[data-latest]");
  const payload = new Payload(baseUrl);
  let doc: JapanDoc;
  try {
    doc = await payload.doc<JapanDoc>("japan.json");
  } catch (e) {
    status.textContent = `Could not load the data: ${e}`;
    return;
  }

  const scene = new SheetScene(q<HTMLElement>("[data-canvas]"));
  scene.start();
  const clock = new Clock(24, 2);
  for (const host of root.querySelectorAll<HTMLElement>("[data-timeline]")) {
    new Timeline(host, clock);
  }
  const chart = new PlaceChart(q<HTMLElement>("[data-places]"));
  chart.setAxis(doc.axis.at);
  chart.onPick = (pos) => { clock.pause(); clock.set(pos); };

  const choice = { quantity: doc.quantities[0].key, scalar: "z", body: doc.bodies[0].key,
                   scale: "log", place: Math.max(doc.sites.names.indexOf("Sendai"), 0) };
  const rowsOf = new Map<string, Float32Array>();
  const nRows = doc.axis.at.length;
  const held: Held[] = [];
  const shown: Record<string, boolean> = {};
  let elements = false, outlines = true;

  // --- the scene ----------------------------------------------------------
  const names = Object.keys(doc.sheets);
  const [coast, ruptures, rows0, ...parts] = await Promise.all([
    payload.f32(doc.coast), payload.f32(doc.outlines), payload.f32(doc.bodies[0].rows),
    ...names.map(async (name) => {
      const sh = doc.sheets[name];
      const [nodes, tris, modes] = await Promise.all([
        payload.f32(sh.mesh.nodes), payload.u32(sh.mesh.triangles),
        payload.f32(sh.fields[choice.quantity]),
      ]);
      return { name, sh, nodes, tris, modes };
    }),
  ]);
  rowsOf.set(choice.body, rows0);
  for (const { name, sh, nodes, tris, modes } of parts) {
    const sheet = scene.add(name, nodes.slice(), tris.slice());
    // the coast lies on the free surface, which steps back for it; a sheet
    // at depth is mostly one colour, and is read by its shading and its rim
    if (name === "top") sheet.setUnder(true);
    else sheet.setShade(0.5);
    held.push({ name, doc: sh, sheet, rim: null, fields: new Map([[choice.quantity, modes]]),
                at: new Float32Array(3 * sh.nodes) });
    shown[name] = true;
  }
  scene.frame(doc.box.lo, doc.box.hi, doc.view_depth);
  for (const h of held) {
    if (h.name === "top") continue;        // its rim is the frame's own
    const part = parts.find((p) => p.name === h.name)!;
    h.rim = scene.addSegments(rim(part.nodes, part.tris), EDGE);
  }
  scene.addSegments(coast, INK);
  const lines: { year: number; line: LineSegments }[] = [];
  for (const ev of doc.events) {
    const [a, b] = ev.segments;
    if (b <= a) continue;                 // outside the picture, or below it
    const line = scene.addSegments(ruptures.subarray(6 * a, 6 * b), PINK);
    // a rupture is under the ground, and is drawn through whatever is over
    // it: where the earthquakes were is the point of the outline
    (line.material as Material).depthTest = false;
    line.renderOrder = 1;
    lines.push({ year: ev.year, line });
  }
  const rings = doc.sites.xy.map(([x, y]) => scene.addSegments(ring(x, y, 12), GREY));
  const picked = scene.addSegments(ring(0, 0, 22), INK);
  // from the south-east and above: the trench in front, the slab going down
  // under the islands behind it
  scene.place(-0.95, 0.62);

  function visible() {
    for (const h of held) {
      h.sheet.setVisible(shown[h.name], elements);
      if (h.rim) h.rim.visible = shown[h.name];
    }
    scene.render();
  }

  // --- controls -----------------------------------------------------------
  const select = (name: string, opts: [string, string][], value: string,
                  onChange: (v: string) => void | Promise<void>) => {
    const s = document.createElement("select");
    for (const [v, label] of opts) {
      const o = document.createElement("option");
      o.value = v; o.textContent = label; o.selected = v === value;
      s.append(o);
    }
    s.addEventListener("change", () => { void onChange(s.value); });
    q<HTMLElement>(`[data-ctl="${name}"]`).append(s);
    return s;
  };
  const busy = async (work: () => Promise<void>) => {
    status.textContent = "loading…";
    try { await work(); status.textContent = provenance(); }
    catch (e) { status.textContent = `failed: ${e}`; }
  };

  select("quantity", doc.quantities.map((x) => [x.key, x.label]), choice.quantity,
         (v) => busy(async () => {
           if (v === "total") await needSteps();
           await needField(v === "total" ? "post" : v);
           choice.quantity = v;
           series(); draw();
         }));
  select("scalar", SCALARS.map((s) => [s.key, s.label]), choice.scalar,
         (v) => { choice.scalar = v; draw(); });
  select("scale", [["log", "logarithmic"], ["linear", "linear"]], choice.scale,
         (v) => { choice.scale = v; draw(); });
  select("body", doc.bodies.map((b) => [b.key, b.label]), choice.body,
         (v) => busy(async () => {
           const body = doc.bodies.find((b) => b.key === v)!;
           if (!rowsOf.has(v)) rowsOf.set(v, await payload.f32(body.rows));
           choice.body = v;
           series(); draw();
         }));
  select("place", doc.sites.names.map((n, i) => [String(i), n]), String(choice.place),
         (v) => { choice.place = Number(v); series(); draw(); });

  const boxes = q<HTMLElement>("[data-sheets]");
  for (const h of held) {
    const label = document.createElement("label");
    const box = document.createElement("input");
    box.type = "checkbox"; box.checked = true;
    box.addEventListener("change", () => { shown[h.name] = box.checked; visible(); });
    const text = document.createElement("span");
    text.textContent = h.doc.label;
    label.append(box, text);
    boxes.append(label);
  }
  const elemIn = q<HTMLInputElement>("[data-elements]");
  elemIn.addEventListener("change", () => { elements = elemIn.checked; visible(); });
  const rupIn = q<HTMLInputElement>("[data-ruptures]");
  rupIn.addEventListener("change", () => { outlines = rupIn.checked; draw(); });

  /** A quantity's modes, fetched when it is first chosen. */
  async function needField(key: string) {
    await Promise.all(held.map(async (h) => {
      if (!h.fields.has(key)) h.fields.set(key, await payload.f32(h.doc.fields[key]));
    }));
  }

  /** The earthquakes' own steps: megabytes nobody may ask for, fetched when
   *  the quantity that needs them is first chosen. */
  async function needSteps() {
    await Promise.all(held.map(async (h) => {
      if (h.co) return;
      const [modes, rows] = await Promise.all([
        payload.f32(h.doc.co), payload.f32(h.doc.co.rows),
      ]);
      h.co = { modes, rows, at: new Float32Array(3 * h.doc.nodes) };
    }));
  }

  // --- one date -----------------------------------------------------------
  const quantity = () => doc.quantities.find((x) => x.key === choice.quantity)!;
  const table = () => (choice.quantity === "total" ? "post" : choice.quantity);
  const yearAt = (pos: number) => {
    const i = Math.min(Math.floor(pos), nRows - 2), f = pos - i;
    return doc.axis.at[i] + f * (doc.axis.at[i + 1] - doc.axis.at[i]);
  };

  const signed = () => SCALARS.find((s) => s.key === choice.scalar)!.signed;

  /** The colour scale, and for a logarithmic one how a value gets onto it.
   *  A signed value keeps its sign and its size goes to the fraction of the
   *  way, in decades, from the floor to the top; below the floor it is 0,
   *  the middle of the map. So what reaches the sheet is in -1..1 (or 0..1)
   *  and the shader's scale stays linear. */
  function scale(): { scale: Scale; onto: ((v: number) => number) | null;
                      marks: [number, string][] | null } {
    const qn = quantity(), two = signed();
    if (choice.scale !== "log") {
      const hi = qn.range[choice.scalar] || 1;
      return { onto: null, marks: null,
               scale: two ? { lo: -hi, hi, log: false, map: "rdbu_r" }
                          : { lo: 0, hi, log: false, map: "viridis" } };
    }
    const floor = qn.floor, top = qn.top[choice.scalar];
    const decades = Math.round(Math.log10(top / floor));
    const onto = (v: number) => {
      const a = Math.abs(v);
      if (a <= floor) return 0;
      return Math.sign(v) * Math.min(Math.log10(a / floor) / decades, 1);
    };
    // every decade ticked; named where there is room for it
    const marks: [number, string][] = [];
    const every = decades > 3 ? 2 : 1;
    for (let k = two ? -decades : 0; k <= decades; k++) {
      const size = floor * 10 ** Math.abs(k);
      const named = (decades - Math.abs(k)) % every === 0;
      const text = !named ? "" : k === 0 && two ? `±${plain(size)}`
        : plain(k < 0 ? -size : size);
      marks.push([two ? 0.5 + 0.5 * k / decades : k / decades, text]);
    }
    return { onto, marks,
             scale: two ? { lo: -1, hi: 1, log: false, map: "rdbu_r" }
                        : { lo: 0, hi: 1, log: false, map: "viridis" } };
  }

  function draw() {
    const pos = Math.min(Math.max(clock.pos, 0), nRows - 1);
    const i = Math.min(Math.floor(pos), nRows - 2), f = pos - i;
    const year = yearAt(pos);
    const rows = rowsOf.get(choice.body)!;
    const total = choice.quantity === "total";
    const { scale: s, onto, marks } = scale();
    const comp = { x: 0, y: 1, z: 2 }[choice.scalar as "x" | "y" | "z"];
    for (const h of held) {
      const modes = h.fields.get(table());
      if (!modes) continue;                // still on its way
      const r = h.doc.fields[table()].modes, o = doc.layout[h.name][table()] + i * r;
      const row = new Float64Array(r);
      for (let k = 0; k < r; k++) row[k] = rows[o + k] + f * (rows[o + r + k] - rows[o + k]);
      const a = combine(modes, row, h.at);
      if (total && h.co) {
        const rc = h.doc.co.modes, step = new Float64Array(rc);
        doc.events.forEach((ev, e) => {
          if (ev.year > year) return;
          for (let k = 0; k < rc; k++) step[k] += h.co!.rows[e * rc + k];
        });
        const b = combine(h.co.modes, step, h.co.at);
        for (let k = 0; k < a.length; k++) a[k] += b[k];
      }
      const value = h.sheet.value;
      if (comp === undefined) {
        for (let n = 0, j = 0; n < value.length; n++, j += 3) {
          value[n] = Math.hypot(a[j], a[j + 1], a[j + 2]);
        }
      } else {
        for (let n = 0, j = comp; n < value.length; n++, j += 3) value[n] = a[j];
      }
      if (onto) for (let n = 0; n < value.length; n++) value[n] = onto(value[n]);
      h.sheet.setScale(s);
      h.sheet.touch();
    }
    let last: EventDoc | null = null, count = 0;
    for (const ev of doc.events) if (ev.year <= year) { last = ev; count++; }
    for (const l of lines) l.line.visible = outlines && l.year <= year;
    rings.forEach((r, k) => { r.visible = k !== choice.place; });
    const [px, py] = doc.sites.xy[choice.place];
    picked.position.set(px, py, 0);
    scene.render();

    const def = SCALARS.find((x) => x.key === choice.scalar)!;
    const qn = quantity();
    bar(q<HTMLElement>("[data-bar]"), s,
        `${def.label}: ${qn.label} (${qn.unit})` + (marks ? ", logarithmic" : ""), marks);
    latest.textContent = last
      ? `${count} of ${doc.events.length} earthquakes so far; the latest ${last.date}, ` +
        `M ${last.mag.toFixed(1)}, ${last.place}.`
      : `None of the ${doc.events.length} earthquakes has happened yet.`;
    chart.setTime(pos);
  }

  /** The chosen place's series under the chosen quantity and rheology. */
  function series() {
    const rows = rowsOf.get(choice.body)!, n = doc.sites.names.length;
    const o = doc.sites.at[table()], out = new Float32Array(3 * nRows);
    for (let i = 0; i < nRows; i++) {
      for (let c = 0; c < 3; c++) out[3 * i + c] = rows[o + (i * n + choice.place) * 3 + c];
    }
    if (choice.quantity === "total") {
      doc.events.forEach((ev, e) => {
        const step = doc.sites.steps[e][choice.place];
        for (let i = 0; i < nRows; i++) {
          if (doc.axis.at[i] < ev.year) continue;
          for (let c = 0; c < 3; c++) out[3 * i + c] += step[c];
        }
      });
    }
    const qn = quantity();
    chart.show(out, qn.unit, `${qn.label} at ${doc.sites.names[choice.place]}`);
  }

  function provenance(): string {
    const src = doc.source;
    return `${doc.label}: run ${src.run}` + (src.mbem_git ? `, mbem ${src.mbem_git}` : "");
  }

  // --- what the model is, in its own numbers ------------------------------
  const about = document.querySelector<HTMLElement>("[data-facts]");
  if (about) {
    const n = doc.numbers, int = (v: number) => Math.round(v).toLocaleString("en-US");
    const p = n.params, bx = n.box;
    const list = document.createElement("ul");
    for (const line of [
      `${n.events} earthquakes of magnitude 7 and above from the USGS catalogue: ` +
      `${n.finite_fault} as USGS finite-fault models, subfault by subfault, and ` +
      `${n.events - n.finite_fault} as a rectangle of uniform slip from the moment tensor.`,
      `${int(n.unknowns)} unknowns on ${int(n.elements)} boundary elements, from ` +
      `${fmt(p.h0)} km across, and no element anywhere else.`,
      `A plate ${fmt(p.H_c)} km thick; the Pacific slab ${fmt(p.T)} km thick down to ` +
      `${fmt(p.D_tip)} km; the Philippine Sea slab ${fmt(p.T_phs)} km thick where its ` +
      `top is shallower than ${fmt(p.D_n)} km.`,
      `${n.states} elastic solves, one per mantle shear modulus from the unrelaxed one ` +
      `down to ${fmt(n.ratios[n.ratios.length - 1], 2)} of it. A rheology's states are ` +
      `read off that grid, so each choice of mantle here is a table and not a run.`,
      `A box ${int(bx.x[1] - bx.x[0])} by ${int(bx.y[1] - bx.y[0])} km and ` +
      `${int(p.Z_b)} km deep, whose walls carry each earthquake's field in a plate ` +
      `over a half-space. The picture is its middle, down to ${fmt(doc.view_depth)} km.`,
    ]) {
      const li = document.createElement("li");
      li.textContent = line;
      list.append(li);
    }
    about.textContent = "";
    about.append(list);
  }

  clock.on(() => draw());
  visible();
  series();
  // open on the last date, where there is the most to see
  clock.setAxis(doc.axis, nRows - 1);
  status.textContent = provenance();
  return { scene, clock };
}
