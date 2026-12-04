#!/usr/bin/env node
// registry-catalog.mjs: catalogue the HyperFrames registry (blocks and components)
// once, tagging each item with the documentary scene types it could serve, so a
// plan looks the answer up instead of re-reading 450 registry items per episode.
//
//   node registry-catalog.mjs [--registry <dir>] [--out <dir>] [--check]
//
// Writes registry-catalog.json (every item) and registry-catalog.md (one table
// row per scene type) next to this file. --check exits 1 when the committed
// catalogue is stale (an item added, removed or retagged upstream).
// The tagging is rule based: edit SCENE_TYPES below and re-run to refresh.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));

// Items whose tags say they are product UI, social or code are off-topic for a
// documentary unless a rule names them explicitly.
const OFF_TOPIC =
  /\b(social|mock-ui|ad-template|developer|code-animation|chat|instagram|tiktok|reddit|twitter|spotify|slack|notification|iphone|macos|ios26|app|cursor|captions|caption-style|product-demo|ui-props|vertical)\b/;

/** Scene types a documentary plan uses; `names` always match, `re` matches name and tags. */
export const SCENE_TYPES = [
  {
    id: "map",
    label: "Map / palaeogeography move",
    re: /\b(map|geography|choropleth|flight|globe)\b/,
  },
  {
    id: "timeline",
    label: "Timeline sweep",
    re: /\b(timeline|chronolog|departure-board|path)\b/,
    names: ["split-flap-board", "hw-path-text", "offset-path-traveler", "pan-stations"],
    skip: ["beat-timeline"],
  },
  {
    id: "data-chart",
    label: "Data chart build",
    re: /\b(chart|graph|data-viz|statistics|leaderboard|ranking)\b/,
    names: ["count-up", "decline-chart", "chart-story", "animated-bar-chart", "mk-usage-arc"],
  },
  {
    id: "counter",
    label: "Number / counter beat",
    re: /\b(count-up|counter|stat|numeral|number)\b/,
    names: ["split-flap-board", "number-wheel", "slot-machine-roll", "number-pop-in"],
  },
  {
    id: "title-card",
    label: "Title / part / chapter card",
    re: /\b(title-card|titlecard|headline|title)\b/,
    names: ["canopy-part-title", "weight-wave", "split-flap-board", "logo-outro"],
  },
  {
    id: "lower-third",
    label: "Lower third / name or source chip",
    re: /\blower-third\b/,
    names: ["yt-lower-third", "state-chip-rail"],
  },
  {
    id: "transition",
    label: "Transition in / out",
    re: /\b(transition|wipe|transition-primitive|match-cut)\b/,
  },
  {
    id: "photo-push",
    label: "Photo / footage push with annotation",
    re: /\b(photo|footage|media-treatment-overlay|cinemagraph|freeze-frame|parallax|push-in|pull-back|rack|focus)\b/,
    names: ["hw-frame", "mk-placeholder-grid", "camera-dolly-zoom", "yt-camera-move", "vignette"],
  },
  {
    id: "annotation",
    label: "Annotation (arrows, circles, labels, highlights)",
    re: /\b(annotation|annotate|callout|highlight|underline|circle-pointer|arrow|box-label)\b/,
    names: ["hw-text-cloud", "hw-pipeline", "north-korea-locked-down", "mk-specs-list"],
  },
  {
    id: "specimen",
    label: "Specimen / fossil inspection",
    re: /\b(turntable|exploded-view|rack-focus|focus-rack|dolly-zoom|inspect)\b/,
    names: ["product-turntable", "rack-focus", "camera-dolly-zoom", "glass-hero", "spotlight-card"],
  },
  {
    id: "scale-comparison",
    label: "Scale comparison",
    re: /\b(compare|comparison|before-after|scale)\b/,
    names: ["mk-progress-stat", "comparison-split", "before-after-wipe", "parallax-unzoom"],
    skip: ["transitions-scale"],
  },
  {
    id: "reconstruction-reveal",
    label: "Reconstruction reveal with evidence badge",
    re: /\b(reveal|dissolve|assemble|resolve)\b/,
    names: ["exploded-stack", "cinemagraph", "badge-pop", "grade-split-reveal"],
  },
  {
    id: "diagram",
    label: "Process / cause-and-effect diagram",
    re: /\b(diagram|flowchart|pipeline)\b/,
  },
  {
    id: "atmosphere",
    label: "Atmosphere: sky, space, weather, light, grain",
    re: /\b(starfield|stars|snow|weather|night-sky|space|galaxy|nebula|aurora|godrays|light-leak|grain|fog|clouds|dust)\b/,
    names: ["lens-flare", "fractal-noise", "halftone-field", "organic-light-leak-overlay"],
  },
  {
    id: "mascot",
    label: "Mascot / character beat",
    re: /\b(character|mascot|walk-cycle|puppet)\b/,
  },
  {
    id: "cold-open",
    label: "Cold-open hook (impact, freeze, flash)",
    re: /\b(impact|slam|sting|freeze-frame|flash|beat-driven)\b/,
    names: ["camera-dolly-zoom", "beat-freeze-cut", "camera-shake"],
  },
];

function readItems(dir, kind) {
  const base = path.join(dir, kind);
  if (!fs.existsSync(base)) return [];
  return fs
    .readdirSync(base, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => {
      const file = path.join(base, d.name, "registry-item.json");
      if (!fs.existsSync(file)) return null;
      const j = JSON.parse(fs.readFileSync(file, "utf8"));
      return {
        name: j.name ?? d.name,
        kind: kind === "blocks" ? "block" : "component",
        title: j.title ?? d.name,
        description: j.description ?? "",
        tags: j.tags ?? [],
        duration: j.duration ?? null,
        params: (j.params ?? []).map((p) => p.key),
        files: (j.files ?? []).map((f) => f.target ?? f.path),
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Documentary scene types one registry item could serve (may be empty). */
export function sceneTypesFor(item) {
  // Name and tags only: descriptions are prose and over-match ("scale", "reveal").
  const hay = `${item.name} ${item.tags.join(" ")}`.toLowerCase();
  const offTopic = OFF_TOPIC.test(item.tags.join(" ")) || OFF_TOPIC.test(item.name);
  const out = [];
  for (const t of SCENE_TYPES) {
    if (t.skip?.includes(item.name)) continue;
    if (t.names?.includes(item.name)) out.push(t.id);
    else if (!offTopic && t.re.test(hay)) out.push(t.id);
  }
  return out;
}

export function build(registryDir) {
  const items = [...readItems(registryDir, "blocks"), ...readItems(registryDir, "components")];
  for (const it of items) it.sceneTypes = sceneTypesFor(it);
  const count = (k) => items.filter((i) => i.kind === k).length;
  const byType = Object.fromEntries(
    SCENE_TYPES.map((t) => [
      t.id,
      items.filter((i) => i.sceneTypes.includes(t.id)).map((i) => i.name),
    ]),
  );
  return {
    source: "registry/ (blocks, components)",
    counts: {
      blocks: count("block"),
      components: count("component"),
      documentaryBlocks: items.filter((i) => i.kind === "block" && i.sceneTypes.length).length,
      documentaryComponents: items.filter((i) => i.kind === "component" && i.sceneTypes.length)
        .length,
    },
    sceneTypes: SCENE_TYPES.map((t) => ({ id: t.id, label: t.label })),
    byType,
    items,
  };
}

export function markdown(cat) {
  const kindOf = new Map(cat.items.map((i) => [i.name, i.kind]));
  const lines = [
    "# Registry catalogue (generated by registry-catalog.mjs; do not edit by hand)",
    "",
    `${cat.counts.blocks} blocks and ${cat.counts.components} components; ` +
      `${cat.counts.documentaryBlocks} blocks and ${cat.counts.documentaryComponents} components serve at least one documentary scene type. ` +
      "Install with `npx hyperframes add <name>`; full entries (description, tags, params) are in `registry-catalog.json`.",
    "",
    "| Scene type | Blocks | Components |",
    "| --- | --- | --- |",
  ];
  for (const t of cat.sceneTypes) {
    const names = cat.byType[t.id];
    const blocks = names.filter((n) => kindOf.get(n) === "block");
    const comps = names.filter((n) => kindOf.get(n) === "component");
    lines.push(`| ${t.label} | ${blocks.join(", ") || "none"} | ${comps.join(", ") || "none"} |`);
  }
  lines.push("");
  return lines.join("\n");
}

export function main(argv) {
  const ri = argv.indexOf("--registry");
  const oi = argv.indexOf("--out");
  const registry = ri >= 0 ? argv[ri + 1] : path.resolve(HERE, "../../../registry");
  const out = oi >= 0 ? argv[oi + 1] : HERE;
  if (!fs.existsSync(path.join(registry, "blocks"))) {
    console.log(`registry-catalog: no registry at ${registry} (pass --registry <dir>)`);
    return 2;
  }
  const cat = build(registry);
  const json = `${JSON.stringify(cat, null, 2)}\n`;
  const md = markdown(cat);
  const jf = path.join(out, "registry-catalog.json");
  const mf = path.join(out, "registry-catalog.md");
  if (argv.includes("--check")) {
    const stale =
      !fs.existsSync(jf) ||
      fs.readFileSync(jf, "utf8") !== json ||
      fs.readFileSync(mf, "utf8") !== md;
    console.log(
      stale
        ? "registry-catalog: stale, re-run registry-catalog.mjs"
        : "registry-catalog: up to date",
    );
    return stale ? 1 : 0;
  }
  fs.writeFileSync(jf, json);
  fs.writeFileSync(mf, md);
  console.log(
    `registry-catalog: ${cat.counts.blocks} blocks, ${cat.counts.components} components ` +
      `(${cat.counts.documentaryBlocks} + ${cat.counts.documentaryComponents} documentary) -> ${jf}`,
  );
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href)
  process.exitCode = main(process.argv.slice(2));
