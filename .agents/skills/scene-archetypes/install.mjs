#!/usr/bin/env node
// install.mjs: copy the archetype modules and the helper engines they drive
// into a video project, unmodified. A HyperFrames render folder must be
// self-contained (the renderer serves only the project), so helpers are
// copied, never edited: creative-qc's reuse-check accepts a copy that is
// byte-identical to a skill helper and flags one that is not.
//
//   node install.mjs <project>/lib/arc [--pip] [--check]
//
// --pip also copies the demo character Pip (characters/pip.js); a channel
// passes its own rig spec instead. --check reports copies that drifted from
// the skills (exit 1) without writing.

import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SKILLS = path.resolve(HERE, "..");
const REPO = path.resolve(SKILLS, "../..");

/** dest relative path -> source absolute path */
export function manifest({ pip = false } = {}) {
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
  return m;
}

const sha = (f) => createHash("sha256").update(fs.readFileSync(f)).digest("hex");

export function install(dest, { check = false, pip = false } = {}) {
  const drift = [];
  const copied = [];
  for (const [rel, src] of Object.entries(manifest({ pip }))) {
    if (!fs.existsSync(src)) continue;
    const out = path.join(dest, rel);
    if (fs.existsSync(out) && sha(out) !== sha(src)) drift.push(rel);
    if (check) continue;
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.copyFileSync(src, out);
    copied.push(rel);
  }
  return { copied, drift };
}

export function main(argv) {
  const dest = argv.find((a) => !a.startsWith("--"));
  if (!dest) {
    console.log("usage: install.mjs <project>/lib/arc [--pip] [--check]");
    return 2;
  }
  const check = argv.includes("--check");
  const r = install(path.resolve(dest), { check, pip: argv.includes("--pip") });
  for (const d of r.drift) console.log(`${check ? "drifted" : "replaced drifted copy"}: ${d}`);
  if (!check) console.log(`installed ${r.copied.length} files into ${dest}`);
  return check && r.drift.length ? 1 : 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href)
  process.exitCode = main(process.argv.slice(2));
