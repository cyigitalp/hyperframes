#!/usr/bin/env node
// install.mjs: copy the archetype modules and the helper engines they drive
// into a video project, unmodified. A HyperFrames render folder must be
// self-contained (the renderer serves only the project), so helpers are
// copied, never edited: creative-qc's reuse-check accepts a copy that is
// byte-identical to a skill helper and flags one that is not.
//
//   node install.mjs <project>/lib/arc [--pip] [--check] [--only <name,...>]
//
// --pip also copies the demo character Pip (characters/pip.js); a channel
// passes its own rig spec instead. --check reports copies that drifted from
// the skills (exit 1) without writing. --only copies just the named
// archetypes (and any engine named, e.g. data-frame) with core.js, axes.js
// and the engines they need, so creative-qc's reuse-check finds no copy that
// nothing loads; index.js (which imports every archetype) is left out, so
// import the archetype's `build` and run it with core.js `inKit` or directly.
// gsap-frame.js is left out too when the project already has one next to the
// install folder or at its root (it is a global: one load serves both).

import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SKILLS = path.resolve(HERE, "..");
const REPO = path.resolve(SKILLS, "../..");

/** Engines each archetype needs beyond the base (camera-frame, gsap-frame). */
export const ENGINES = {
  "map-move": ["map-frame.js", "countries-110m.js"],
  "data-chart": ["data-frame.js"],
  "timeline-sweep": ["data-frame.js"],
  "scale-compare": ["data-frame.js"],
  "mascot-beat": ["rig-frame.js"],
};
export const BASE_ENGINES = ["camera-frame.js", "gsap-frame.js"];
const CORE = ["axes.js", "core.js"];

/** dest relative path -> source absolute path */
export function manifest({ pip = false, only } = {}) {
  const m = {
    "axes.js": path.join(HERE, "axes.js"),
    "core.js": path.join(HERE, "core.js"),
    "index.js": path.join(HERE, "index.js"),
    "camera-frame.js": path.join(SKILLS, "cinematography/camera-frame.js"),
    "rig-frame.js": path.join(SKILLS, "character-animation/rig-frame.js"),
    "data-frame.js": path.join(SKILLS, "data-animation/data-frame.js"),
    "map-frame.js": path.join(SKILLS, "map-animation/map-frame.js"),
    "gsap-frame.js": path.join(SKILLS, "gsap-hyperframes/gsap-frame.js"),
    "countries-110m.js": path.join(REPO, "vendor/natural-earth/countries-110m.js"),
  };
  if (pip) m["characters/pip.js"] = path.join(SKILLS, "character-animation/characters/pip.js");
  for (const f of fs.readdirSync(path.join(HERE, "archetypes")))
    if (f.endsWith(".js")) m[`archetypes/${f}`] = path.join(HERE, "archetypes", f);
  if (!only) return m;
  const names = []
    .concat(only)
    .flatMap((x) => String(x).split(","))
    .map((x) => x.trim());
  const keep = new Set([...CORE, ...BASE_ENGINES]);
  for (const n of names.filter(Boolean)) {
    if (m[`archetypes/${n}.js`]) {
      keep.add(`archetypes/${n}.js`);
      for (const e of ENGINES[n] ?? []) keep.add(e);
    } else if (m[n] || m[`${n}.js`]) keep.add(m[n] ? n : `${n}.js`);
    else if (n === "pip" && pip) keep.add("characters/pip.js");
    else throw new Error(`install --only: unknown archetype or engine "${n}"`);
  }
  if (pip) keep.add("characters/pip.js");
  return Object.fromEntries(Object.entries(m).filter(([rel]) => keep.has(rel)));
}

/** A gsap-frame.js the project already has (next to dest, or at the project root). */
function projectGsapFrame(dest) {
  for (const dir of [path.dirname(dest), path.dirname(path.dirname(dest))]) {
    const f = path.join(dir, "gsap-frame.js");
    if (fs.existsSync(f)) return f;
  }
  return null;
}

const sha = (f) => createHash("sha256").update(fs.readFileSync(f)).digest("hex");

export function install(dest, { check = false, pip = false, only } = {}) {
  const drift = [];
  const copied = [];
  const kept = [];
  const own = only ? projectGsapFrame(dest) : null;
  for (const [rel, src] of Object.entries(manifest({ pip, only }))) {
    if (!fs.existsSync(src)) continue;
    if (rel === "gsap-frame.js" && own) {
      kept.push(path.relative(dest, own));
      continue;
    }
    const out = path.join(dest, rel);
    if (fs.existsSync(out) && sha(out) !== sha(src)) drift.push(rel);
    if (check) continue;
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.copyFileSync(src, out);
    copied.push(rel);
  }
  return { copied, drift, kept };
}

export function main(argv) {
  const dest = argv.find((a, i) => !a.startsWith("--") && argv[i - 1] !== "--only");
  if (!dest) {
    console.log("usage: install.mjs <project>/lib/arc [--pip] [--check] [--only <name,...>]");
    return 2;
  }
  const check = argv.includes("--check");
  const oi = argv.indexOf("--only");
  const only = oi >= 0 ? argv[oi + 1] : undefined;
  if (oi >= 0 && (!only || only.startsWith("--"))) {
    console.log("install.mjs: --only needs a list, e.g. --only chapter-card,data-chart");
    return 2;
  }
  let r;
  try {
    r = install(path.resolve(dest), { check, pip: argv.includes("--pip"), only });
  } catch (e) {
    console.log(e.message);
    return 2;
  }
  for (const k of r.kept) console.log(`kept the project's gsap-frame.js (${k})`);
  for (const d of r.drift) console.log(`${check ? "drifted" : "replaced drifted copy"}: ${d}`);
  if (!check) console.log(`installed ${r.copied.length} files into ${dest}`);
  return check && r.drift.length ? 1 : 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href)
  process.exitCode = main(process.argv.slice(2));
