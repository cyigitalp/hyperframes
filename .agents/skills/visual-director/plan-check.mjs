#!/usr/bin/env node
// plan-check.mjs: lint a scene plan (production/scenes.json) for the creative
// failures that a render cannot fix later: a title-card hook, real-world claims
// shown only with made-up graphics, unlabeled AI recreations of real things,
// unlicensed media, static slides, unmotivated camera moves, rigid "character
// animation", repetition and a missing art direction. No dependencies.
//
//   node plan-check.mjs <scenes.json> [--direction direction.md] [--channel slug] [--json]
// Exit 0 = no errors (warnings allowed), 1 = errors, 2 = usage.
//
// Reuse (DTD v2 Phase 5): each scene declares `components` (rig-frame:pip,
// data-frame:bar, block:data-chart, ...) or `custom: <reason>`. Archetypes
// (Phase 7): each scene names an `archetype` (+ `axes`) from the
// scene-archetypes skill or `custom: <reason>`; no archetype over 25% of
// runtime, no two adjacent scenes with the same archetype and camera path.
// DTD_REUSE_CHECK=warn|off and DTD_ARCHETYPE_CHECK=warn|off turn either into
// warnings or skip it, so plans written before these fields still validate.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { projectPlan, loadPolicy } from "../creative-qc/provenance.mjs";
import { ARCHETYPES, planAxes } from "../scene-archetypes/axes.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));

export const EVIDENCE = ["authentic", "recreation", "illustrative", "data"];
export const PROVENANCE = ["authentic", "ai", "built"];
// Licences cleared for a commercial YouTube video (credit what asks for it).
const OK_LICENCES = [
  /^cc0/,
  /^pdm/,
  /^public[- ]domain/,
  /^pd\b/,
  /^cc[- ]by(?![- ]?nc)(?![- ]?nd)(-sa)?\b/,
  /^unsplash/,
  /^pexels/,
  /^pixabay/,
  /^nasa/,
  /^us[- ]gov/,
  /^poly ?haven/,
  /^own/,
  /^generated/,
  /^mit\b/,
  /^apache/,
  /^ofl/,
];
const BAD_LICENCE =
  /\b(nc|nd|non[- ]?commercial|no[- ]?deriv|editorial[- ]only|all rights reserved)\b/i;
const STILL_ACTIONS = new Set(["move", "slide", "translate", "pan", "fade", "scale"]);

export function licenceOk(l) {
  const s = String(l ?? "")
    .trim()
    .toLowerCase();
  if (!s || BAD_LICENCE.test(s)) return false;
  return OK_LICENCES.some((re) => re.test(s));
}

/** Layers of a scene, from `layers` or inferred from a legacy `assets` list. */
export function layersOf(scene) {
  if (Array.isArray(scene.layers)) return scene.layers;
  return (scene.assets ?? []).map((a) => ({
    kind: a.kind ?? "asset",
    source: a.source,
    provenance:
      a.provenance ??
      (a.source === "generate" ? "ai" : a.source === "find" ? "authentic" : "built"),
    licence: a.licence,
    subject: a.key,
    legacy: true,
  }));
}

const moveOf = (cam) => (typeof cam === "string" ? cam : (cam?.move ?? ""));

/** Engines a scene can declare as `<kind>:<detail>` (detail free, e.g. rig-frame:pip). */
export const COMPONENT_KINDS = [
  "rig-frame",
  "data-frame",
  "map-frame",
  "camera-frame",
  "gsap-frame",
  "cutout-frame",
  "sfx-frame",
  "pixelfx-frame",
  "polyhaven",
  "archetype",
  "block",
  "component",
  "kit",
];
let registryNames = null;
function registry() {
  if (registryNames) return registryNames;
  try {
    const cat = JSON.parse(fs.readFileSync(path.join(HERE, "registry-catalog.json"), "utf8"));
    registryNames = new Set(cat.items.map((i) => `${i.kind}:${i.name}`));
  } catch {
    registryNames = new Set();
  }
  return registryNames;
}

/** The reason of a `custom` declaration ("custom: why" or { custom: "why" }), else null. */
export function customReason(v) {
  if (v && typeof v === "object" && !Array.isArray(v) && "custom" in v)
    return String(v.custom ?? "").trim();
  const m = /^custom\s*(?::\s*(.*))?$/is.exec(String(v ?? "").trim());
  return m ? (m[1] ?? "").trim() : null;
}

/** Errors for one scene's `components` list (empty when it is well declared). */
export function componentProblems(sc) {
  const c = sc.components;
  if (c == null || (Array.isArray(c) && !c.length))
    return [
      "no `components`: declare what it reuses (rig-frame:pip, data-frame:bar, block:data-chart, archetype:map-move...) or `custom: <reason>`",
    ];
  const list = Array.isArray(c) ? c : [c];
  const out = [];
  for (const entry of list) {
    const reason = customReason(entry);
    if (reason !== null) {
      if (reason.split(/\s+/).filter(Boolean).length < 3)
        out.push(
          `custom without a reason: say in one line why no registry block or skill helper fits`,
        );
      continue;
    }
    const [kind, name] = String(entry).split(":");
    if (!COMPONENT_KINDS.includes(kind))
      out.push(
        `component "${entry}" is not one of ${COMPONENT_KINDS.join(", ")} (or custom: <reason>)`,
      );
    else if (
      (kind === "block" || kind === "component") &&
      registry().size &&
      !registry().has(`${kind}:${name}`)
    )
      out.push(
        `${kind} "${name}" is not in the registry catalogue (visual-director/registry-catalog.md)`,
      );
    else if (kind === "archetype" && !ARCHETYPES[name])
      out.push(`archetype "${name}" is not one of ${Object.keys(ARCHETYPES).join(", ")}`);
  }
  return out;
}

const modeOf = (v, env) => {
  const m = String(v ?? process.env[env] ?? "error").toLowerCase();
  return ["error", "warn", "off"].includes(m) ? m : "error";
};

export function check(plan, { direction = "", policy = null, reuse, archetypes } = {}) {
  const scenes = Array.isArray(plan) ? plan : (plan.scenes ?? []);
  const look = Array.isArray(plan) ? null : plan.look;
  const errors = [];
  const warnings = [];
  const E = (id, msg) => errors.push(`${id}: ${msg}`);
  const W = (id, msg) => warnings.push(`${id}: ${msg}`);
  if (!scenes.length) return { ok: false, errors: ["plan: no scenes"], warnings, stats: {} };

  // Hook
  const s0 = scenes[0];
  if ((s0.start ?? 0) > 0.05) E(s0.id, `the film starts at ${s0.start} s: the hook is frame 0`);
  if (
    s0.treatment === "title" ||
    (/title card|logo/i.test(s0.transitionIn ?? "") &&
      !/no title card/i.test(s0.transitionIn ?? ""))
  )
    E(s0.id, "opens on a title or logo card: open on the subject already in motion");
  if (!s0.hook && !/hook/i.test(s0.notes ?? ""))
    W(s0.id, "first scene has no `hook`: what grabs the viewer in the first 1-3 s?");

  const duration = Math.max(...scenes.map((s) => s.end ?? 0));
  const treatments = {};
  const prov = { authentic: 0, ai: 0, built: 0 };
  let builtOnly = 0;
  let gags = 0;

  scenes.forEach((sc, i) => {
    const id = sc.id ?? `scene${i + 1}`;
    const layers = layersOf(sc);
    if (!sc.evidence)
      W(
        id,
        "no `evidence` (authentic | recreation | illustrative | data): decide what the viewer is shown as true",
      );
    else if (!EVIDENCE.includes(sc.evidence))
      E(id, `evidence "${sc.evidence}" is not one of ${EVIDENCE.join(", ")}`);
    if (sc.treatment) treatments[sc.treatment] = (treatments[sc.treatment] ?? 0) + 1;

    const has = (p) => layers.some((l) => l.provenance === p);
    for (const l of layers) if (prov[l.provenance] != null) prov[l.provenance]++;
    if (layers.length && layers.every((l) => l.provenance === "built")) builtOnly++;

    if (sc.evidence === "authentic" && !has("authentic"))
      E(
        id,
        "shows a real event, place, person or product with no authentic layer (photo, footage, archive, document): find real evidence or mark the scene a recreation",
      );
    if (sc.evidence === "recreation" && !layers.some((l) => l.label) && !sc.label)
      E(id, 'a recreation must say so on screen (`label`, e.g. "AI recreation" or "Illustration")');

    for (const l of layers) {
      const what = l.subject ?? l.kind ?? "layer";
      if (l.provenance && !PROVENANCE.includes(l.provenance))
        E(id, `${what}: provenance "${l.provenance}" is not one of ${PROVENANCE.join(", ")}`);
      if (l.provenance === "ai" && l.real && l.person)
        E(id, `${what}: never generate the likeness of a real person`);
      if (l.provenance === "ai" && l.real && !l.label)
        E(id, `${what}: an AI image of a real ${l.kind ?? "thing"} needs an on-screen label`);
      if (l.source === "find" || l.provenance === "authentic") {
        if (!l.licence && !l.legacy) E(id, `${what}: found media needs a licence`);
        else if (l.licence && !licenceOk(l.licence))
          E(id, `${what}: licence "${l.licence}" is not cleared for commercial use`);
        else if (l.licence && /by/i.test(l.licence) && !l.credit)
          W(id, `${what}: ${l.licence} needs a credit line`);
      }
    }

    const move = moveOf(sc.camera);
    const camMoves = move && !/^(none|static|locked|lock)/i.test(move);
    const acts = sc.character?.actions ?? [];
    const layerMotion = layers.some((l) => l.motion) || Boolean(sc.motion);
    if (!camMoves && !acts.length && !layerMotion && !sc.hold)
      E(
        id,
        "nothing moves: give it a motivated camera move, a performance or animated layers (or `hold: true` with a reason)",
      );
    if (camMoves && typeof sc.camera === "object" && !sc.camera.motivation)
      W(
        id,
        `camera "${move}" has no motivation (a beat word, a reveal, a subject move): drop it or say why`,
      );
    if (sc.character) {
      const names = acts.map((a) => (typeof a === "string" ? a : a.preset));
      if (!names.length || names.every((n) => STILL_ACTIONS.has(n)))
        E(
          id,
          "the character only moves as a whole picture: perform with rig presets (walk, talk, gesture, look, expression, take, reach)",
        );
      else if (new Set(names).size < 2)
        W(id, "the character does one thing: layer a second action (blink, look, expression)");
    }
    if (sc.gag) gags++;
  });

  // Reuse: components or a custom reason (Phase 5)
  const reuseMode = modeOf(reuse, "DTD_REUSE_CHECK");
  if (reuseMode !== "off")
    scenes.forEach((sc, i) => {
      for (const msg of componentProblems(sc))
        (reuseMode === "warn" ? W : E)(sc.id ?? `scene${i + 1}`, msg);
    });

  // Archetypes: named or custom, the 25% cap, no adjacent repeat (Phase 7)
  const arcMode = modeOf(archetypes, "DTD_ARCHETYPE_CHECK");
  const archetypeTime = {};
  let resolvedAxes;
  if (arcMode !== "off") {
    const A = arcMode === "warn" ? W : E;
    const named = [];
    scenes.forEach((sc, i) => {
      const id = sc.id ?? `scene${i + 1}`;
      const a = sc.archetype;
      const reason = customReason(a);
      if (a == null || a === "")
        A(id, "no `archetype`: name one from scene-archetypes (with `axes`) or `custom: <reason>`");
      else if (reason !== null) {
        if (reason.split(/\s+/).filter(Boolean).length < 3)
          A(id, "custom archetype without a reason");
      } else if (!ARCHETYPES[a])
        A(id, `archetype "${a}" is not one of ${Object.keys(ARCHETYPES).join(", ")}`);
      else {
        named.push({ id, archetype: a, axes: sc.axes ?? {}, motif: sc.motif, i });
        archetypeTime[a] = (archetypeTime[a] ?? 0) + Math.max(0, (sc.end ?? 0) - (sc.start ?? 0));
      }
    });
    let resolved = new Map();
    try {
      resolved = planAxes(named, { seed: plan.seed ?? "episode" });
    } catch (e) {
      A("film", `archetype axes: ${e.message}`);
    }
    const total = duration - (scenes[0].start ?? 0);
    if (scenes.length >= 4 && total > 0)
      for (const [a, t] of Object.entries(archetypeTime))
        if (t / total > 0.25)
          A(
            "film",
            `archetype "${a}" fills ${Math.round((100 * t) / total)}% of the runtime (cap 25%): vary the shapes or make some scenes custom`,
          );
    for (let k = 1; k < named.length; k++) {
      const p = named[k - 1];
      const q = named[k];
      if (q.i !== p.i + 1 || p.archetype !== q.archetype) continue;
      const cp = resolved.get(p.id)?.camera ?? p.axes.camera;
      const cq = resolved.get(q.id)?.camera ?? q.axes.camera;
      if (cp && cp === cq && !(p.motif && p.motif === q.motif))
        A(
          q.id,
          `same archetype (${q.archetype}) and camera path (${cq}) as the scene before: change the camera axis or declare a shared \`motif\``,
        );
    }
    resolvedAxes = Object.fromEntries(named.map((n) => [n.id, resolved.get(n.id)]));
  }

  // Variety without quotas
  for (let i = 2; i < scenes.length; i++) {
    const k = (s) =>
      `${s.treatment ?? ""}|${typeof s.camera === "object" ? (s.camera.shot ?? "") : ""}`;
    if (
      scenes[i].treatment &&
      k(scenes[i]) === k(scenes[i - 1]) &&
      k(scenes[i]) === k(scenes[i - 2])
    )
      W(
        scenes[i].id,
        "third scene in a row with the same treatment and shot: vary scale, framing or medium",
      );
  }
  if (scenes.length >= 5)
    for (const [t, n] of Object.entries(treatments))
      if (n / scenes.length > 0.6)
        W(
          "film",
          `${Math.round((100 * n) / scenes.length)}% of scenes are "${t}": fine if the story needs it, otherwise mix media`,
        );
  if (scenes.length >= 4 && builtOnly / scenes.length > 0.7)
    W(
      "film",
      `${builtOnly} of ${scenes.length} scenes are code-built graphics only: add real photos, footage, 3D or characters where the story allows`,
    );
  const wantGags = Math.floor(duration / 30);
  if (wantGags > 0 && gags < wantGags)
    W(
      "film",
      `${gags} gag(s) in ${Math.round(duration)} s: aim for a joke or visual turn every 20-30 s (\`gag\`)`,
    );
  if (!look && !/^##\s*look/im.test(direction))
    W(
      "film",
      "no art direction: add `look` (palette, type, texture, light, lens) to the plan or a `## Look` section to direction.md",
    );

  // --- DTD Phase 9: planned authentic share (logic in creative-qc/provenance.mjs) ---
  // Runs when a visualPolicy applies (option, plan.visualPolicy, or the plan's channel preset).
  // DTD_PROVENANCE=report turns its errors into warnings; =off skips it.
  let authentic;
  const pol =
    policy ??
    (Array.isArray(plan)
      ? null
      : (plan.visualPolicy ?? (plan.channel ? loadPolicy({ channel: plan.channel }) : null)));
  const provMode = String(process.env.DTD_PROVENANCE ?? "").toLowerCase();
  if (pol && provMode !== "off") {
    authentic = projectPlan(scenes, pol);
    (provMode === "report" ? warnings : errors).push(...authentic.errors);
  }
  // --- end Phase 9 ---

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    stats: {
      scenes: scenes.length,
      duration,
      treatments,
      provenance: prov,
      gags,
      authentic,
      archetypeTime,
      axes: resolvedAxes,
    },
  };
}

export function main(argv) {
  const file = argv.find(
    (a, i) => !a.startsWith("--") && argv[i - 1] !== "--channel" && argv[i - 1] !== "--direction",
  );
  if (!file) {
    console.log(
      "usage: plan-check.mjs <scenes.json> [--direction direction.md] [--channel slug] [--json]",
    );
    return 2;
  }
  const di = argv.indexOf("--direction");
  const direction =
    di >= 0 && fs.existsSync(argv[di + 1]) ? fs.readFileSync(argv[di + 1], "utf8") : "";
  const ci = argv.indexOf("--channel"); // Phase 9: the channel's visualPolicy
  const policy = ci >= 0 ? loadPolicy({ channel: argv[ci + 1] }) : null;
  const r = check(JSON.parse(fs.readFileSync(file, "utf8")), { direction, policy });
  if (argv.includes("--json")) console.log(JSON.stringify(r, null, 2));
  else {
    for (const e of r.errors) console.log(`error   ${e}`);
    for (const w of r.warnings) console.log(`warning ${w}`);
    console.log(
      `${r.errors.length} error(s), ${r.warnings.length} warning(s); provenance ${JSON.stringify(r.stats.provenance ?? {})}`,
    );
  }
  return r.ok ? 0 : 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href)
  process.exitCode = main(process.argv.slice(2));
