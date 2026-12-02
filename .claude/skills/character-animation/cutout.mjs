#!/usr/bin/env node
// cutout.mjs: turn slice output (part images + a pivots JSON) into a rig spec
// that rig-frame.js createRig() accepts. Node 18+, no dependencies.
//
//   node cutout.mjs check   <pivots.json> [--slack 4]
//   node cutout.mjs convert <pivots.json> --out rig.json [--href-base parts/] [--slack 4]
//   (--out rig.js writes an ES module: `import spec from "./rig.js"`)
//
// pivots.json ("hf-cutout/1"; coordinates are pixels in the SHEET the parts
// were sliced from, so a slicer only has to write bbox and file):
//
//   {
//     "format": "hf-cutout/1",
//     "name": "probe", "version": "1.0.0",
//     "sheet": { "file": "sheet.png", "size": [2048, 2048] },   // optional, for reference
//     "canvas": [600, 900],      // rig canvas; default: sheet.size, else the union of the boxes
//     "ground": [300, 880],      // canvas point that stands on the stage floor
//     "pupilRange": 6,           // optional: px the pupils travel in look()
//     "parts": [
//       { "name": "torso", "file": "parts/torso.png", "bbox": [x, y, w, h],
//         "pivot": [x, y], "parent": "hips", "z": 3,
//         "place": [x, y] },     // optional: canvas spot of the bbox's top-left when
//                                //   the sheet lays parts out apart (a pose sheet);
//                                //   omitted = the sheet is already assembled
//       { "name": "mouth", "variant": "smile", "file": "parts/mouth-smile.png", ... }
//     ]
//   }
//
// `bbox` may also be { x, y, w, h }; `pivot` may be { x, y }. A part with no
// `file` is an invisible group (a joint), e.g. "body". Entries that share a
// name and carry `variant` become image variants of one part (expression
// mouths, open/closed eyes, hand shapes); the first entry (or the one with
// "default": true) gives pivot, parent and z. `rest` and `limits` pass
// through. Parts whose parent is null hang from an automatic "body" group at
// the ground point, so body-level presets (bob, squash, breath) have a joint.
//
// Checks: missing or unreadable files, PNG size different from its bbox,
// duplicate names, unknown parents, parent cycles, pivots outside their part
// (by more than --slack px), and non-standard names without a `roles` entry.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const FORMAT = "hf-cutout/1";

/** Standard part names: the acting presets and rig-frame presets drive these. */
export const STANDARD_PARTS = {
  body: "whole-body group at the ground point (bob, squash, breath)",
  hips: "pelvis; parent of torso and thighs",
  torso: "chest and belly; lean and breath",
  head: "pivot at the neck",
  eyeL: "eye white or whole eye; variants open/closed/wide (L = screen left)",
  eyeR: "eye; variants open/closed/wide",
  pupilL: "optional pupil inside eyeL",
  pupilR: "optional pupil inside eyeR",
  lidL: "optional lid scaled from its top edge (rest sy 0.02)",
  lidR: "optional lid",
  browL: "brow",
  browR: "brow",
  mouth: "expression mouths only (rest, smile, laugh, surprise, frown, think): no visemes",
  upperArmL: "pivot at the shoulder",
  foreArmL: "pivot at the elbow",
  handL: "pivot at the wrist; variants open/point/fist",
  upperArmR: "shoulder",
  foreArmR: "elbow",
  handR: "wrist",
  thighL: "pivot at the hip joint",
  shinL: "knee",
  footL: "ankle",
  thighR: "hip joint",
  shinR: "knee",
  footR: "ankle",
};

const xy = (v) => (Array.isArray(v) ? v.map(Number) : v ? [Number(v.x), Number(v.y)] : null);
const box = (v) =>
  Array.isArray(v)
    ? v.map(Number)
    : v
      ? [Number(v.x), Number(v.y), Number(v.w ?? v.width), Number(v.h ?? v.height)]
      : null;
const finite = (a, n) => Array.isArray(a) && a.length === n && a.every(Number.isFinite);

/** Width and height from a PNG header, or null for other files. */
export function pngSize(file) {
  const fd = fs.openSync(file, "r");
  try {
    const b = Buffer.alloc(24);
    fs.readSync(fd, b, 0, 24, 0);
    if (b.readUInt32BE(0) !== 0x89504e47) return null;
    return [b.readUInt32BE(16), b.readUInt32BE(20)];
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Validate a manifest and build the rig spec. Returns { spec, errors, warnings };
 * spec is null when there are errors. opts: { dir (where files resolve),
 * hrefBase (prefix for <image href>), slack (px a pivot may sit outside its
 * box), checkFiles (default true) }.
 */
export function convert(manifest, { dir = ".", hrefBase, slack = 4, checkFiles = true } = {}) {
  const errors = [];
  const warnings = [];
  if (manifest.format && manifest.format !== FORMAT)
    warnings.push(`format ${manifest.format}, expected ${FORMAT}`);
  if (!Array.isArray(manifest.parts) || !manifest.parts.length)
    return { spec: null, errors: ["parts: empty or missing"], warnings };

  // group entries by name: base part + variants
  const byName = new Map();
  const seenVariant = new Set();
  for (const [i, e] of manifest.parts.entries()) {
    const where = `parts[${i}]${e?.name ? ` (${e.name}${e.variant ? `:${e.variant}` : ""})` : ""}`;
    if (!e || typeof e.name !== "string" || !e.name) {
      errors.push(`${where}: name required`);
      continue;
    }
    const key = `${e.name}\u0000${e.variant ?? ""}`;
    if (seenVariant.has(key)) errors.push(`${where}: duplicate ${e.variant ? "variant" : "part"}`);
    seenVariant.add(key);
    const b = box(e.bbox);
    if (e.file != null) {
      if (!finite(b, 4) || b[2] <= 0 || b[3] <= 0)
        errors.push(`${where}: bbox [x, y, w, h] required`);
      const f = path.resolve(dir, e.file);
      if (checkFiles) {
        if (!fs.existsSync(f)) errors.push(`${where}: missing file ${e.file}`);
        else if (finite(b, 4)) {
          const sz = pngSize(f);
          if (sz && (sz[0] !== Math.round(b[2]) || sz[1] !== Math.round(b[3])))
            errors.push(`${where}: ${e.file} is ${sz[0]}x${sz[1]} but its bbox is ${b[2]}x${b[3]}`);
        }
      }
    } else if (e.variant) errors.push(`${where}: a variant needs a file`);
    const list = byName.get(e.name) ?? [];
    list.push({ ...e, where, b });
    byName.set(e.name, list);
  }

  // canvas mapping: sheet coords -> canvas coords per entry (place offset)
  const shift = (e) => {
    const pl = xy(e.place);
    return pl && finite(e.b, 4) ? [pl[0] - e.b[0], pl[1] - e.b[1]] : [0, 0];
  };

  const parts = [];
  for (const [name, list] of byName) {
    const base = list.find((e) => e.default) ?? list.find((e) => !e.variant) ?? list[0];
    const [dx, dy] = shift(base);
    const pv = xy(base.pivot);
    if (!finite(pv, 2)) {
      errors.push(`${base.where}: pivot [x, y] required`);
      continue;
    }
    for (const e of list) {
      if (e.variant && e.pivot && e !== base) {
        const p2 = xy(e.pivot);
        const [ex, ey] = shift(e);
        if (finite(p2, 2) && Math.hypot(p2[0] + ex - pv[0] - dx, p2[1] + ey - pv[1] - dy) > 0.5)
          warnings.push(`${e.where}: variant pivot differs from ${name}'s; the base pivot is used`);
      }
      if (e.parent !== undefined && e !== base && e.parent !== base.parent)
        warnings.push(`${e.where}: variant parent ignored (${name} hangs from ${base.parent})`);
    }
    // pivot inside the part (the base image, else the union of its variant boxes)
    const boxes = list.filter((e) => e.file != null && finite(e.b, 4));
    if (boxes.length) {
      const inside = boxes.some(
        (e) =>
          pv[0] >= e.b[0] - slack &&
          pv[0] <= e.b[0] + e.b[2] + slack &&
          pv[1] >= e.b[1] - slack &&
          pv[1] <= e.b[1] + e.b[3] + slack,
      );
      if (!inside)
        errors.push(
          `${base.where}: pivot [${pv}] lies outside the part (bbox [${base.b ?? boxes[0].b}], slack ${slack} px)`,
        );
    }
    const href = (f) =>
      hrefBase != null ? path.posix.join(hrefBase, path.basename(f)) : f.split(path.sep).join("/");
    const img = (e) => {
      const [sx, sy] = shift(e);
      return { href: href(e.file), box: [e.b[0] + sx, e.b[1] + sy, e.b[2], e.b[3]] };
    };
    const part = {
      id: name,
      parent: base.parent ?? null,
      pivot: [pv[0] + dx, pv[1] + dy],
      z: Number(base.z ?? 0),
    };
    const plain = list.filter((e) => !e.variant && e.file != null && finite(e.b, 4));
    if (plain.length) part.image = img(plain[0]);
    const vars = list.filter((e) => e.variant && e.file != null && finite(e.b, 4));
    if (vars.length) {
      part.variants = Object.fromEntries(vars.map((e) => [e.variant, img(e)]));
      part.defaultVariant = base.defaultVariant ?? (vars.find((e) => e.default) ?? vars[0]).variant;
    }
    if (base.rest) part.rest = base.rest;
    if (base.limits) part.limits = base.limits;
    parts.push(part);
  }

  // hierarchy: automatic body group, unknown parents, cycles
  const ids = new Set(parts.map((p) => p.id));
  if (!finite(xy(manifest.ground), 2)) errors.push("ground [x, y] required");
  const ground = xy(manifest.ground) ?? [0, 0];
  if (!ids.has("body")) {
    for (const p of parts) if (p.parent == null) p.parent = "body";
    parts.unshift({ id: "body", parent: null, pivot: ground, z: 0 });
    ids.add("body");
  }
  for (const p of parts)
    if (p.parent != null && !ids.has(p.parent))
      errors.push(`part ${p.id}: unknown parent ${p.parent}`);
  const parentOf = new Map(parts.map((p) => [p.id, p.parent]));
  const reported = new Set();
  for (const p of parts) {
    const chain = [p.id];
    let cur = parentOf.get(p.id);
    while (cur != null && ids.has(cur)) {
      if (chain.includes(cur)) {
        const cyc = chain.slice(chain.indexOf(cur));
        const k = [...cyc].sort().join(",");
        if (!reported.has(k)) errors.push(`parent cycle: ${[...cyc, cur].join(" -> ")}`);
        reported.add(k);
        break;
      }
      chain.push(cur);
      cur = parentOf.get(cur);
    }
  }
  const roles = { ...(manifest.roles ?? {}) };
  const mapped = new Set(Object.values(roles));
  for (const p of parts)
    if (!STANDARD_PARTS[p.id] && !mapped.has(p.id) && p.id !== "root")
      warnings.push(
        `part ${p.id}: not a standard name; presets will not drive it (map it in roles, or drive it with rig.follow)`,
      );

  // canvas size
  let size = xy(manifest.canvas) ?? xy(manifest.sheet?.size);
  if (!finite(size, 2)) {
    let w = 0;
    let h = 0;
    for (const p of parts)
      for (const im of [p.image, ...Object.values(p.variants ?? {})].filter(Boolean)) {
        w = Math.max(w, im.box[0] + im.box[2]);
        h = Math.max(h, im.box[1] + im.box[3]);
      }
    size = [w, h];
  }
  if (errors.length) return { spec: null, errors, warnings };
  const spec = {
    name: manifest.name ?? "cutout",
    version: manifest.version ?? "0.0.0",
    format: FORMAT,
    size,
    ground,
    ...(manifest.pupilRange != null ? { ranges: { pupil: Number(manifest.pupilRange) } } : {}),
    roles,
    parts,
  };
  return { spec, errors, warnings };
}

/** Read a pivots.json file and convert it (files resolve next to it). */
export function convertFile(file, opts = {}) {
  const manifest = JSON.parse(fs.readFileSync(file, "utf8"));
  return convert(manifest, { dir: path.dirname(path.resolve(file)), ...opts });
}

function main(argv) {
  const [cmd, file, ...rest] = argv;
  const opt = (k) => {
    const i = rest.indexOf(k);
    return i >= 0 ? rest[i + 1] : undefined;
  };
  if (!["check", "convert"].includes(cmd) || !file) {
    console.error(
      "usage: cutout.mjs check <pivots.json> [--slack 4]\n" +
        "       cutout.mjs convert <pivots.json> --out rig.json [--href-base parts/] [--slack 4]",
    );
    return 2;
  }
  const slack = opt("--slack") != null ? Number(opt("--slack")) : 4;
  const { spec, errors, warnings } = convertFile(file, { slack, hrefBase: opt("--href-base") });
  for (const w of warnings) console.error(`warning: ${w}`);
  for (const e of errors) console.error(`error: ${e}`);
  if (!spec) return 1;
  const n = spec.parts.length;
  const v = spec.parts.reduce((a, p) => a + Object.keys(p.variants ?? {}).length, 0);
  if (cmd === "convert") {
    const out = opt("--out");
    const json = JSON.stringify(spec, null, 2);
    // rig.js = an ES module (import it from a composition, no fetch at render time)
    const text = out?.endsWith(".js")
      ? `// generated by cutout.mjs from ${path.basename(file)}\nexport default ${json};\n`
      : json + "\n";
    if (out) fs.writeFileSync(out, text);
    else process.stdout.write(text);
  }
  console.error(`${spec.name} ${spec.version}: ${n} parts, ${v} variants, ok`);
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]))
  process.exitCode = main(process.argv.slice(2));
