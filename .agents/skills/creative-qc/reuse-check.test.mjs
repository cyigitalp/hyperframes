import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { check, tweensOf, customReasonOf } from "./reuse-check.mjs";

const SKILLS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const RIG = fs.readFileSync(path.join(SKILLS, "character-animation/rig-frame.js"), "utf8");
const DATA = fs.readFileSync(path.join(SKILLS, "data-animation/data-frame.js"), "utf8");

function project(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "reuse-"));
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  }
  return dir;
}
const comp = (id, script, body = "") =>
  `<template><div id="root" data-composition-id="${id}">${body}</div><script>(function(){ const tl = gsap.timeline({ paused: true });\n${script}\nwindow.__timelines["${id}"] = tl; })();</script></template>`;

// An E01-shaped project: lib/rig-frame.js copied and never imported, a local
// rig2d.js that re-implements it, a hand-rolled chart scene (s22), a
// hand-built part card (s04) and hand-tweened character acting (s10).
const E01_LIKE = {
  "index.html": '<script src="lib/gsap.min.js"></script><script src="rig2d.js"></script>',
  "lib/gsap.min.js": "/* vendor */",
  "lib/rig-frame.js": RIG,
  "rig2d.js":
    "function createRig(spec){}\nfunction mountRig(svg, rig){}\nfunction solveTwoBone(a,b,c,d){}\nfunction blink(o){}\nfunction gesture(o){}\n",
  "compositions/s22.html": comp(
    "s22",
    `const max = 400; for (let i = 0; i <= 4; i++) { const tick = document.createElementNS(ns, "line"); axis.appendChild(tick); }
tl.fromTo("#s22-bar1", { height: 0 }, { height: 320, duration: 0.6 }, 0.4);
tl.fromTo("#s22-bar2", { height: 0 }, { height: 180, duration: 0.6 }, 0.5);
tl.fromTo("#s22-bar3", { scaleY: 0 }, { scaleY: 1, duration: 0.6 }, 0.6);
tl.fromTo("#s22-line", { strokeDashoffset: 900 }, { strokeDashoffset: 0, duration: 1.2 }, 1.0);
const c = { v: 0 };
tl.to(c, { v: 541, duration: 1, onUpdate: () => { num.textContent = Math.round(c.v) + " Ma"; } }, 1.2);`,
  ),
  "compositions/s04.html": comp(
    "s04",
    `tl.from("#s04-title", { opacity: 0, y: 30, duration: 0.8 }, 0.2);`,
    '<div id="s04-part" class="part-title"><h1 id="s04-title">Part II</h1></div>',
  ),
  "compositions/s10.html": comp(
    "s10",
    `tl.to("#disp-armR", { rotation: -40, duration: 0.3 }, 0.5);
tl.to("#disp-forearmR", { rotation: 25, duration: 0.3 }, 0.55);
tl.to("#disp-lidL", { scaleY: 0.1, duration: 0.06, yoyo: true, repeat: 1 }, 1.2);
tl.to("#disp-legL", { rotation: 20, duration: 0.25, yoyo: true, repeat: 7 }, 0);
tl.fromTo("#s10-world", { scale: 1 }, { scale: 1.06, duration: 4 }, 0);`,
  ),
  "production/scenes.json": JSON.stringify([
    { id: "s04_part_card", start: 10, end: 14 },
    { id: "s10_dispatcher", start: 20, end: 26 },
    { id: "s22", start: 60, end: 70 },
  ]),
};

test("tween scan reads targets, vars and lines across multi-line calls", () => {
  const tw = tweensOf(
    'tl.to("#a", {\n  rotation: 5,\n  duration: 1 }, 0);\ngsap.fromTo(el, { x: 0 }, { x: 1 });',
    10,
  );
  assert.equal(tw.length, 2);
  assert.equal(tw[0].target, '"#a"');
  assert.match(tw[0].vars, /rotation: 5/);
  assert.equal(tw[1].line, 13);
});

test("E01-shaped fixture: copied rig-frame, its duplicate, hand chart, part card, hand acting", () => {
  const dir = project(E01_LIKE);
  const r = check(dir, { mode: "error" });
  const kinds = (scene) =>
    r.findings.filter((f) => scene === undefined || f.scene === scene).map((f) => f.kind);
  const p1 = r.findings.filter((f) => f.severity === "P1");
  // the copied rig-frame is identical but never loaded, and rig2d.js re-implements it
  assert.ok(
    r.findings.some((f) => f.kind === "helper:unused-copy" && f.file === "lib/rig-frame.js"),
  );
  assert.ok(
    r.findings.some(
      (f) =>
        f.kind === "helper:duplicated-logic" &&
        f.file === "rig2d.js" &&
        /rig-frame/.test(f.problem),
    ),
  );
  // s22's hand-rolled chart builders
  for (const k of ["data-frame:bar", "data-frame:axis", "data-frame:line", "data-frame:counter"])
    assert.ok(kinds("s22").includes(k), k);
  // s04's part card and s10's acting
  assert.ok(kinds("s04_part_card").includes("block:hand-built"));
  for (const k of ["rig-frame:limb", "rig-frame:blink", "rig-frame:walk"])
    assert.ok(kinds("s10_dispatcher").includes(k), k);
  assert.ok(r.findings.some((f) => f.kind === "camera-frame:by-hand" && f.severity === "note"));
  assert.ok(p1.length >= 10);
  // never edits: every file is unchanged
  for (const [rel, text] of Object.entries(E01_LIKE))
    assert.equal(fs.readFileSync(path.join(dir, rel), "utf8"), text);
});

test("an unmodified, loaded helper copy is the self-contained render folder rule: not flagged", () => {
  const dir = project({
    "index.html": '<script src="data-frame.js"></script>',
    "data-frame.js": DATA,
  });
  const r = check(dir, { mode: "error" });
  assert.deepEqual(r.findings, []);
  assert.equal(r.copies[0].status, "identical copy");
  // a modified copy is flagged
  fs.writeFileSync(path.join(dir, "data-frame.js"), DATA.replace("cubicOut", "cubicOutX"));
  const m = check(dir, { mode: "error" });
  assert.ok(m.findings.some((f) => f.kind === "helper:modified-copy" && f.severity === "P1"));
});

test("a custom reason turns a scene's findings into notes; warn mode turns all into notes; off skips", () => {
  const files = { ...E01_LIKE };
  files["production/scenes.json"] = JSON.stringify([
    {
      id: "s22",
      start: 60,
      end: 70,
      components: ["custom: hand-drawn chart is the gag, the bars wobble on purpose"],
    },
  ]);
  const dir = project(files);
  const r = check(dir, { mode: "error" });
  const s22 = r.findings.filter((f) => f.scene === "s22");
  assert.ok(s22.length >= 4 && s22.every((f) => f.severity === "note"));
  assert.match(s22[0].problem, /declared custom: hand-drawn chart/);
  assert.equal(check(dir, { mode: "warn" }).p1, 0);
  assert.equal(check(dir, { mode: "off" }).findings.length, 0);
  assert.equal(customReasonOf({ components: [{ custom: "why" }] }), "why");
});

test("an installed registry block is the reuse path, not hand work", () => {
  const dir = project({
    "index.html": '<div data-composition-src="compositions/data-chart.html"></div>',
    "compositions/data-chart.html": comp(
      "data-chart",
      `tl.fromTo("#bar1", { height: 0 }, { height: 3 }, 0); tl.fromTo("#bar2", { height: 0 }, { height: 3 }, 0);`,
    ),
  });
  const r = check(dir, { mode: "error" });
  assert.equal(r.p1, 0);
  assert.equal(r.copies[0].status, "registry block (installed source)");
});

// ---- E01's real shape: frame functions (kit.js style), no tweens ------------------

test("frame-function chart: axis loop with tick and label is flagged, a fading tick loop is not", () => {
  const chart = `const svg = svgEl("svg", {});
// axis
for (const a of [300, 250, 200, 150, 100, 50, 0]) {
  svgEl("line", { x1: ax(a), y1: 800, x2: ax(a), y2: 812 }, svg);
  const tx = svgEl("text", { x: ax(a), y: 842 }, svg);
  tx.textContent = String(a);
}
const line = (f, A) => {
  let d = "";
  for (let a = 300; a >= A; a -= 1) d += \`\${d ? " L " : "M "}\${ax(a)} \${f(a)}\`;
  return d;
};
S.add((t) => cI.setAttribute("d", line(yI, t)));`;
  const marks = `const ticks = [];
for (let i = 0; i < 9; i++) ticks.push(svgEl("line", { x1: i * 20, y1: 236 }, tickSvg));
S.add((t) => ticks.forEach((l, i) => l.setAttribute("opacity", 1)));
for (let k = 0; k < 40; k++) d += \` L \${k} \${wave(k)}\`;`;
  const dir = project({
    "index.html": "<div></div>",
    "scenes/s22_graph.js": chart,
    "scenes/s05_day.js": marks,
    "tools/sfx-plan.mjs": chart,
  });
  const kinds = check(dir).findings.map((f) => `${f.scene}:${f.kind}`);
  assert.ok(kinds.includes("s22_graph:data-frame:axis"), kinds.join());
  assert.ok(kinds.includes("s22_graph:data-frame:line"), kinds.join());
  assert.ok(!kinds.some((k) => k.startsWith("s05_day")), kinds.join());
  // build scripts under tools/ are not part of the picture
  assert.ok(!check(dir).findings.some((f) => f.file.startsWith("tools")));
});

test("helper history lists past versions; an edited helper is still a modified copy", () => {
  const hist = JSON.parse(
    fs.readFileSync(path.join(SKILLS, "creative-qc", "helper-history.json"), "utf8"),
  );
  assert.ok(hist.helpers["rig-frame.js"].length >= 1);
  const dir = project({ "index.html": "<div></div>", "lib/rig-frame.js": RIG + "\n// edited" });
  const r = check(dir);
  assert.equal(r.copies[0].status, "modified copy");
});

test("a helper loaded by a side-effect or dynamic import is loaded, not an unused copy", () => {
  const MAP = fs.readFileSync(path.join(SKILLS, "map-animation/map-frame.js"), "utf8");
  const dir = project({
    "index.html": "<div></div>",
    "lib/arc/data-frame.js": DATA,
    "lib/arc/map-frame.js": MAP,
    "lib/arc/rig-frame.js": RIG,
    // the way an ES module loads a classic engine that sets a global
    "scenes/s11.js": 'import "../lib/arc/data-frame.js";\nexport default function build(S) {}\n',
    "scenes/s07.js":
      "export default async function build(S) {\n  await import(`../lib/arc/map-frame.js`);\n}\n",
  });
  const r = check(dir, { mode: "error" });
  const unused = r.findings.filter((f) => f.kind === "helper:unused-copy").map((f) => f.file);
  assert.deepEqual(unused, ["lib/arc/rig-frame.js"]);
  const status = Object.fromEntries(r.copies.map((c) => [c.file, c.status]));
  assert.equal(status["lib/arc/data-frame.js"], "identical copy");
  assert.equal(status["lib/arc/map-frame.js"], "identical copy");
});
