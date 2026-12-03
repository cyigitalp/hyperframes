#!/usr/bin/env node
// reuse-check.mjs: lint a video project's scene sources for hand-written work
// that the repo already provides, and for helpers copied in a way that hides
// drift. It reports, it never edits.
//
//   node reuse-check.mjs <project> [--scenes production/scenes.json] [--json] [--out FILE]
//
// Flags (P1 = fix before delivery, unless the scene's `components` carries a
// `custom: <reason>`, which turns its findings into notes):
//   rig-frame   limb rotation, blinks, walk cycles, mouth tweens written by hand
//   data-frame  bar / axis / line builds and count-ups written by hand
//   map-frame   projection or great-circle maths written by hand
//   block       a hand-built lower third, title or part card, split-flap,
//               flowchart or ticker that a registry block provides
//   helper      a helper copied into the project and then modified, a copy that
//               is never loaded, or helper functions pasted into another file
// Notes only: a camera move tweened by hand on a wrapper (camera-frame.js).
//
// The copy rule: a HyperFrames render folder must be self-contained (the
// renderer serves only the project directory), so a helper copied byte for
// byte from a skill (or by scene-archetypes/install.mjs) is the expected way
// to use it and is not flagged. Only a copy that differs from every skill
// version, a copy that nothing loads, or helper logic duplicated under
// another name is flagged.
//
// DTD_REUSE_CHECK=warn turns every finding into a note; =off skips the check.
// Exit 0 = no P1 findings, 1 = P1 findings, 2 = usage.

import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SKILLS = path.resolve(HERE, "..");

/** Helper files a project may carry as unmodified copies: basename -> skill sources. */
export const HELPERS = {
  "rig-frame.js": ["character-animation/rig-frame.js"],
  "pip.js": ["character-animation/characters/pip.js"],
  "data-frame.js": ["data-animation/data-frame.js"],
  "map-frame.js": ["map-animation/map-frame.js"],
  "camera-frame.js": ["cinematography/camera-frame.js"],
  "gsap-frame.js": ["gsap-hyperframes/gsap-frame.js"],
  "pixelfx-frame.js": ["gsap-hyperframes/pixelfx-frame.js"],
  "sfx-frame.js": ["sound-effects/sfx-frame.js"],
  "cutout-frame.js": ["background-removal/cutout-frame.js"],
  "polyhaven-three.js": ["polyhaven-assets/polyhaven-three.js"],
  "countries-110m.js": ["../../vendor/natural-earth/countries-110m.js"],
};
// Function names too generic to fingerprint a helper.
const GENERIC = new Set(
  "clamp clamp01 lerp ease easeFn round roundTo progress local frames sequence curve seeded noise1 hash".split(
    " ",
  ),
);
const VENDOR = /(^|\/)(gsap|three|lottie|d3|pixi|matter)[\w.-]*\.js$|\.min\.js$|\.module\.js$/i;

const sha = (buf) => createHash("sha256").update(buf).digest("hex");
const exists = (f) => {
  try {
    return fs.statSync(f).isFile();
  } catch {
    return false;
  }
};

/** Known helper hashes and function fingerprints from the skills folder. */
export function helperIndex(skillsDir = SKILLS) {
  const shas = new Map(); // sha -> helper name
  const names = {}; // helper -> Set(function names)
  for (const [base, rels] of Object.entries(HELPERS))
    for (const rel of rels) {
      const f = path.resolve(skillsDir, rel);
      if (!exists(f)) continue;
      const src = fs.readFileSync(f);
      shas.set(sha(src), base);
      if (base === "countries-110m.js") continue;
      const fn = new Set(
        [...String(src).matchAll(/(?:^|\n)\s*(?:export\s+)?function\s+([A-Za-z_$][\w$]*)/g)]
          .map((m) => m[1])
          .filter((n) => n.length >= 5 && !GENERIC.has(n)),
      );
      names[base] = fn;
    }
  // older committed versions count as unmodified copies (helper-history.json):
  // a project made before a helper changed still holds the helper as shipped
  const old = new Map();
  try {
    const hist = JSON.parse(fs.readFileSync(path.join(HERE, "helper-history.json"), "utf8"));
    for (const [base, list] of Object.entries(hist.helpers ?? {}))
      for (const h of list) if (!shas.has(h)) old.set(h, base);
  } catch {}
  // the scene-archetypes modules are installed copies too (install.mjs)
  const arc = path.join(skillsDir, "scene-archetypes");
  if (fs.existsSync(arc))
    for (const f of walk(arc).filter((x) => x.endsWith(".js")))
      shas.set(sha(fs.readFileSync(f)), `scene-archetypes/${path.relative(arc, f)}`);
  return { shas, names, old };
}

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name.startsWith(".") || e.name === "renders") continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

/** Inline <script> bodies of an HTML file with their starting line numbers. */
export function scriptsOf(html) {
  const out = [];
  const re = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(html))) {
    if (/\bsrc\s*=/.test(m[1])) continue;
    const line = html.slice(0, m.index).split("\n").length;
    out.push({ code: m[2], line });
  }
  return out;
}

/** GSAP tween calls in a script: [{ target, vars, line }] (balanced-paren scan). */
export function tweensOf(code, baseLine = 1) {
  const out = [];
  const re = /\b(?:tl|timeline|gsap|[A-Za-z_$][\w$]*)\s*\.\s*(to|from|fromTo|set)\s*\(/g;
  let m;
  while ((m = re.exec(code))) {
    let depth = 1;
    let i = re.lastIndex;
    for (; i < code.length && depth; i++) {
      const c = code[i];
      if (c === "(") depth++;
      else if (c === ")") depth--;
    }
    const args = code.slice(re.lastIndex, i - 1);
    const comma = args.search(/,(?![^[]*\])/);
    out.push({
      target: (comma >= 0 ? args.slice(0, comma) : args).trim(),
      vars: comma >= 0 ? args.slice(comma + 1) : "",
      line: baseLine + code.slice(0, m.index).split("\n").length - 1,
      method: m[1],
    });
  }
  return out;
}

const RULES = [
  {
    id: "rig-frame:limb",
    helper: "rig-frame",
    test: (tw) =>
      /(arm|leg|limb|hand|foot|feet|knee|elbow|shoulder|hip|torso|neck|tail|wing)/i.test(
        tw.target,
      ) && /\brotat/i.test(tw.vars),
    min: 2,
    problem: "limb rotation tweened by hand",
    fix: "rig the character and use rig-frame presets (gesture, walk, look, reach, take)",
  },
  {
    id: "rig-frame:blink",
    helper: "rig-frame",
    test: (tw) =>
      /(eye|lid|blink|pupil)/i.test(tw.target) &&
      /(scaleY|scale|height|opacity|ry)\b/.test(tw.vars),
    min: 1,
    problem: "blink or eye tween written by hand",
    fix: "rig-frame blink() / look() (seeded natural blinks, eyes lead the head)",
  },
  {
    id: "rig-frame:walk",
    helper: "rig-frame",
    test: (tw) =>
      /(leg|foot|feet|step|walk|stride|stomp)/i.test(tw.target) &&
      /(repeat|yoyo|rotat)/.test(tw.vars),
    min: 1,
    problem: "walk cycle tweened by hand",
    fix: "rig-frame walk() / run() (contact-passing cycle, hip bob, arm swing)",
  },
  {
    id: "rig-frame:mouth",
    helper: "rig-frame",
    test: (tw) => /(mouth|lip|jaw)/i.test(tw.target),
    min: 1,
    problem: "mouth tweened by hand",
    fix: "rig-frame expression() (a silent character never lip-syncs)",
  },
  {
    id: "data-frame:bar",
    helper: "data-frame",
    test: (tw) =>
      /bar/i.test(tw.target) &&
      !/(sidebar|toolbar|navbar|crowbar)/i.test(tw.target) &&
      /\b(height|scaleY|width|scaleX)\b/.test(tw.vars),
    min: 2,
    problem: "bar chart build tweened by hand",
    fix: "data-frame.js (niceMax, scaleLinear, countValue) or block:data-chart with the channel style layer",
  },
  {
    id: "data-frame:line",
    helper: "data-frame",
    test: (tw) =>
      /(line|series|chart|graph|trend)/i.test(tw.target) &&
      /(strokeDashoffset|stroke-dashoffset|drawSVG)/.test(tw.vars),
    min: 1,
    problem: "chart line drawn on by hand",
    fix: "data-frame linePath() (exact head position for a riding label)",
  },
  {
    id: "data-frame:counter",
    helper: "data-frame",
    test: (tw) =>
      /onUpdate/.test(tw.vars) &&
      /textContent|innerText|innerHTML/.test(tw.vars) &&
      /(Math\.round|toFixed|toLocaleString|Math\.floor)/.test(tw.vars),
    min: 1,
    problem: "number count-up formatted by hand",
    fix: "data-frame countValue() + formatNumber() (exact end value, fixed rounding and locale)",
  },
];

const CODE_RULES = [
  {
    id: "data-frame:axis",
    helper: "data-frame",
    // a loop that draws gridlines or an axis on one line; tick loops that
    // only fade or place annotation marks are left to the window rule below
    re: /\b(?:gridlines?|grid-lines?|axis)\b[^\n]{0,80}\b(?:for\s*\(|forEach|createElementNS|<line)|(?:for\s*\(|forEach)[^\n]{0,120}(?:gridline|axis)/i,
    problem: "chart axis or ticks built by hand",
    fix: "data-frame niceMax() + ticks() + scaleLinear()",
  },
  {
    id: "data-frame:helpers",
    helper: "data-frame",
    re: /function\s+(niceMax|scaleLinear|countValue|linePath|formatNumber)\b/,
    problem: "data-frame function re-implemented",
    fix: "load data-frame.js (HFDataFrame) instead",
  },
  {
    id: "map-frame:projection",
    helper: "map-frame",
    re: /Math\.log\(\s*Math\.tan\(\s*Math\.PI\s*\/\s*4|function\s+(?:greatCircle|haversine|mercator|project(?:ion)?)\b/i,
    problem: "map projection or great-circle maths written by hand",
    fix: "map-frame.js (createProjection, greatCircle, flyTo)",
  },
];

/**
 * Frame-function charts (the E01 kit style: elements made once, drawn by
 * setAttribute in a per-frame function, no tweens to inspect). An axis is a
 * loop over values that makes a tick line and a value label for each one; a
 * chart line is a path string built point by point in a loop. Only a file
 * with a hand-built axis is checked for a hand-built line, so loops that draw
 * wings, waves or splines elsewhere are not flagged.
 */
const LOOP = /\bfor\s*\(|\.forEach\s*\(|\.map\s*\(/;
const MAKE_LINE = /(?:svgEl|createElementNS|el)\s*\([^)]*["']line["']|<line\b/;
const MAKE_TEXT = /(?:svgEl|createElementNS|el)\s*\([^)]*["']text["']|<text\b|\.textContent\s*=/;
export function frameChart(code) {
  const lines = code.split("\n");
  const out = [];
  let axisAt = -1;
  for (let i = 0; i < lines.length && axisAt < 0; i++) {
    if (!LOOP.test(lines[i])) continue;
    const win = lines.slice(i, i + 6).join("\n");
    if (MAKE_LINE.test(win) && MAKE_TEXT.test(win)) axisAt = i;
  }
  if (axisAt < 0) return out;
  out.push({
    id: "data-frame:axis",
    index: axisAt,
    problem: "chart axis built by hand (a tick line and a value label per value)",
    fix: "data-frame niceMax() + ticks() + scaleLinear(), or block:data-chart with the channel style layer",
  });
  for (let i = 0; i < lines.length; i++) {
    if (!LOOP.test(lines[i])) continue;
    const win = lines.slice(i, i + 3).join("\n");
    if (/\bd\s*\+=/.test(win) && /["'`]\s*L\s|\bL \$\{/.test(win)) {
      out.push({
        id: "data-frame:line",
        index: i,
        problem: "chart line path built point by point by hand",
        fix: "data-frame linePath() (exact head position for a riding label)",
      });
      break;
    }
  }
  return out;
}

const BLOCK_RULES = [
  {
    re: /\b(lower-?third|lowerthird|name-?chip)\b/i,
    block: "lt-* / yt-lower-third",
    what: "lower third",
  },
  {
    re: /\b(title-?card|part-?title|chapter-?card|chapter-?title)\b/i,
    block: "canopy-part-title / hw-title / yt-prism-title",
    what: "title or part card",
  },
  {
    re: /\b(split-?flap|solari|flip-?board)\b/i,
    block: "split-flap-board",
    what: "split-flap board",
  },
  { re: /\b(flow-?chart|decision-?tree)\b/i, block: "flowchart", what: "flowchart" },
  { re: /\b(news-?ticker|ticker-?tape)\b/i, block: "news-ticker", what: "ticker" },
];

const CAMERA_WRAPPER = /(world|camera|cam|stage|scene|wrap)\b/i;

/** Names of registry blocks and components (visual-director/registry-catalog.json). */
export function registryNames(skillsDir = SKILLS) {
  try {
    const cat = JSON.parse(
      fs.readFileSync(path.join(skillsDir, "visual-director", "registry-catalog.json"), "utf8"),
    );
    return new Set(cat.items.map((i) => i.name));
  } catch {
    return new Set();
  }
}

/** Read scenes.json (array or { scenes }) or []. */
function readScenes(file) {
  try {
    const j = JSON.parse(fs.readFileSync(file, "utf8"));
    return Array.isArray(j) ? j : (j.scenes ?? []);
  } catch {
    return [];
  }
}

/** The reason of a custom declaration in a scene's components, or null. */
export function customReasonOf(scene) {
  const list = scene?.components == null ? [] : [].concat(scene.components);
  for (const c of list) {
    if (c && typeof c === "object" && "custom" in c) return String(c.custom);
    const m = /^custom\s*:\s*(.+)$/is.exec(String(c));
    if (m) return m[1].trim();
  }
  return null;
}

/** E01-style scene modules: scenes/<id>.js builds composition <id>. */
function sceneOfFile(file) {
  const m = /^scenes\/([^/]+)\.m?js$/.exec(String(file).split(path.sep).join("/"));
  return m ? m[1] : null;
}

function sceneFor(scenes, compId) {
  return scenes.find((s) => s.id === compId || String(s.id).startsWith(`${compId}_`)) ?? null;
}

export function check(project, { scenesFile, mode, skillsDir = SKILLS } = {}) {
  const m = String(mode ?? process.env.DTD_REUSE_CHECK ?? "error").toLowerCase();
  const findings = [];
  const copies = [];
  if (m === "off") return { mode: m, findings, copies, p1: 0 };
  const scenes = readScenes(scenesFile ?? path.join(project, "production", "scenes.json"));
  const idx = helperIndex(skillsDir);
  const files = walk(project);
  const rel = (f) => path.relative(project, f);
  const htmls = files.filter((f) => f.endsWith(".html"));
  const jss = files.filter((f) => f.endsWith(".js") || f.endsWith(".mjs"));
  const allText = [...htmls, ...jss].map((f) => ({ f, text: fs.readFileSync(f, "utf8") }));

  const add = (f) => {
    const scene = f.scene ? sceneFor(scenes, f.scene) : null;
    const reason = customReasonOf(scene);
    const severity = m === "warn" || reason ? "note" : (f.severity ?? "P1");
    findings.push({
      id: `r${findings.length + 1}`,
      t: scene?.start ?? null,
      scene: scene?.id ?? f.scene ?? null,
      severity,
      source: "reuse-check",
      kind: f.kind,
      problem: f.problem + (reason ? ` (declared custom: ${reason})` : ""),
      fix: f.fix,
      file: f.file,
      line: f.line,
      status: "open",
    });
  };

  // 1. helper copies
  for (const f of jss) {
    const base = path.basename(f);
    const r = rel(f);
    if (VENDOR.test(r) && !HELPERS[base]) continue;
    const buf = fs.readFileSync(f);
    const known = idx.shas.get(sha(buf)) ?? idx.old?.get(sha(buf));
    const older = !idx.shas.has(sha(buf)) && Boolean(known);
    // loaded: a <script src>, a static import (`from "..."`), a side-effect
    // import (`import "../arc/data-frame.js";`, the way an ES module loads a
    // classic engine that sets a global) or a dynamic import(), quoted or in
    // a template literal
    const loaded = (name) =>
      allText.some(
        ({ f: g, text }) =>
          g !== f &&
          new RegExp(
            `(src\\s*=\\s*["'][^"']*|from\\s*["'][^"']*|\\bimport\\s*["'][^"']*|\\bimport\\(\\s*["'\`][^"'\`]*)${name.replace(/\./g, "\\.")}["'\`]`,
          ).test(text),
      );
    if (known) {
      const isLoaded = loaded(base);
      copies.push({
        file: r,
        helper: known,
        status: `${older ? "older unmodified copy" : "identical copy"}${isLoaded ? "" : ", never loaded"}`,
      });
      if (older && isLoaded)
        add({
          kind: "helper:older-copy",
          severity: "note",
          file: r,
          problem: `${base} is an unmodified older version of the skill's helper`,
          fix: "re-copy it from the skill when the scene is next touched (scene-archetypes/install.mjs)",
        });
      if (!isLoaded && HELPERS[base])
        add({
          kind: "helper:unused-copy",
          file: r,
          problem: `${base} is copied into the project but nothing loads it`,
          fix: `load it (<script src> or import) and drive the scene with it, or delete the copy`,
        });
      continue;
    }
    if (HELPERS[base]) {
      copies.push({ file: r, helper: base, status: "modified copy" });
      add({
        kind: "helper:modified-copy",
        file: r,
        problem: `${base} differs from the skill's ${HELPERS[base][0]}: a modified copy drifts from upstream fixes`,
        fix: "copy the skill file unmodified (scene-archetypes/install.mjs) and put scene logic in the scene; upstream a real fix to the skill",
      });
      continue;
    }
    // duplicated helper logic under another name
    const text = String(buf);
    const defined = new Set(
      [...text.matchAll(/(?:^|\n)\s*(?:export\s+)?function\s+([A-Za-z_$][\w$]*)/g)].map(
        (x) => x[1],
      ),
    );
    for (const [helper, names] of Object.entries(idx.names)) {
      const same = [...names].filter((n) => defined.has(n));
      if (same.length >= 3)
        add({
          kind: "helper:duplicated-logic",
          file: r,
          problem: `${r} re-defines ${same.length} ${helper} functions (${same.slice(0, 5).join(", ")})`,
          fix: `load ${helper} unmodified instead of a local copy of its logic`,
        });
    }
  }

  // 2. scene sources: tweens and code patterns. An installed registry block
  // (composition id = a registry name) is the reuse path: its own builders are
  // upstream code, not hand work.
  const registry = registryNames(skillsDir);
  const sources = [];
  for (const f of htmls) {
    const html = fs.readFileSync(f, "utf8");
    const compId = /data-composition-id="([^"]+)"/.exec(html)?.[1] ?? path.basename(f, ".html");
    if (rel(f).startsWith("compositions") && registry.has(compId)) {
      copies.push({
        file: rel(f),
        helper: `registry:${compId}`,
        status: "registry block (installed source)",
      });
      continue;
    }
    const scene = rel(f).startsWith("compositions") ? compId : null;
    for (const s of scriptsOf(html))
      sources.push({ file: rel(f), scene, code: s.code, line: s.line, html });
  }
  for (const f of jss) {
    const r = rel(f);
    // helper copies were judged above (identical, modified or unused); build
    // and audit scripts under tools/ are not part of the picture
    if (HELPERS[path.basename(f)] || /^(tools|production)\//.test(r.split(path.sep).join("/")))
      continue;
    const h = sha(fs.readFileSync(f));
    if (VENDOR.test(r) || idx.shas.has(h) || idx.old?.has(h)) continue;
    sources.push({ file: r, scene: null, code: fs.readFileSync(f, "utf8"), line: 1 });
  }
  for (const src of sources) {
    const tw = tweensOf(src.code, src.line);
    for (const rule of RULES) {
      const hits = tw.filter(rule.test);
      if (hits.length >= rule.min)
        add({
          kind: rule.id,
          scene: src.scene,
          file: src.file,
          line: hits[0].line,
          problem: `${rule.problem} (${hits.length}x, e.g. ${hits[0].target})`,
          fix: rule.fix,
        });
    }
    for (const rule of CODE_RULES) {
      const mm = rule.re.exec(src.code);
      if (mm)
        add({
          kind: rule.id,
          scene: src.scene,
          file: src.file,
          line: src.line + src.code.slice(0, mm.index).split("\n").length - 1,
          problem: rule.problem,
          fix: rule.fix,
        });
    }
    for (const c of frameChart(src.code))
      add({
        kind: c.id,
        scene: src.scene ?? sceneOfFile(src.file),
        file: src.file,
        line: src.line + c.index,
        problem: c.problem,
        fix: c.fix,
      });
    const cam = tw.filter(
      (t) =>
        CAMERA_WRAPPER.test(t.target) &&
        /\bscale\b/.test(t.vars) &&
        /duration:\s*(\d+(\.\d+)?)/.test(t.vars) &&
        Number(/duration:\s*(\d+(?:\.\d+)?)/.exec(t.vars)[1]) >= 1.5,
    );
    if (cam.length)
      add({
        kind: "camera-frame:by-hand",
        severity: "note",
        scene: src.scene,
        file: src.file,
        line: cam[0].line,
        problem: `camera push tweened on a wrapper (${cam[0].target})`,
        fix: "camera-frame.js gives depth and parallax for the same move",
      });
  }
  // 3. registry blocks rebuilt by hand (markup ids and classes)
  for (const f of htmls) {
    const html = fs.readFileSync(f, "utf8");
    if (
      /data-composition-src="[^"]*(?:lt-|lower-third|title|split-flap|flowchart|ticker)/.test(html)
    )
      continue;
    const compId = /data-composition-id="([^"]+)"/.exec(html)?.[1];
    if (compId && registry.has(compId)) continue;
    const attrs = [...html.matchAll(/\b(?:id|class)\s*=\s*"([^"]+)"/g)].map((x) => x[1]).join(" ");
    for (const b of BLOCK_RULES)
      if (b.re.test(attrs))
        add({
          kind: "block:hand-built",
          scene: rel(f).startsWith("compositions") ? compId : null,
          file: rel(f),
          problem: `hand-built ${b.what} (${b.re.exec(attrs)[0]})`,
          fix: `registry block ${b.block} with the channel style layer`,
        });
  }
  return { mode: m, findings, copies, p1: findings.filter((f) => f.severity === "P1").length };
}

export function main(argv) {
  const project = argv.find(
    (a) =>
      !a.startsWith("--") &&
      argv[argv.indexOf(a) - 1] !== "--scenes" &&
      argv[argv.indexOf(a) - 1] !== "--out",
  );
  if (!project || !fs.existsSync(project)) {
    console.log("usage: reuse-check.mjs <project> [--scenes scenes.json] [--json] [--out FILE]");
    return 2;
  }
  const si = argv.indexOf("--scenes");
  const oi = argv.indexOf("--out");
  const r = check(path.resolve(project), { scenesFile: si >= 0 ? argv[si + 1] : undefined });
  if (oi >= 0) fs.writeFileSync(argv[oi + 1], `${JSON.stringify(r, null, 2)}\n`);
  if (argv.includes("--json")) console.log(JSON.stringify(r, null, 2));
  else {
    for (const c of r.copies) console.log(`copy    ${c.file}: ${c.status} (${c.helper})`);
    for (const f of r.findings)
      console.log(
        `${f.severity.padEnd(7)} ${f.scene ?? "project"} ${f.file}${f.line ? `:${f.line}` : ""} [${f.kind}] ${f.problem} -> ${f.fix}`,
      );
    console.log(
      `reuse-check (${r.mode}): ${r.p1} P1, ${r.findings.length - r.p1} note(s), ${r.copies.length} helper copies`,
    );
  }
  return r.p1 ? 1 : 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href)
  process.exitCode = main(process.argv.slice(2));
