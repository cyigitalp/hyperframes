import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { ARCHETYPES, AXES, resolveAxes, planAxes, allowed } from "./axes.js";
import { install, manifest, ENGINES } from "./install.mjs";
import { check as reuseCheck } from "../creative-qc/reuse-check.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));

test("ten archetypes, one module each, every axis value valid", () => {
  assert.equal(Object.keys(ARCHETYPES).length, 10);
  for (const [name, a] of Object.entries(ARCHETYPES)) {
    assert.ok(fs.existsSync(path.join(HERE, "archetypes", `${name}.js`)), name);
    for (const [axis, vals] of Object.entries(a.axes ?? {}))
      for (const v of vals) assert.ok(AXES[axis].includes(v), `${name}.${axis}=${v}`);
  }
});

test("seeded axes: deterministic per seed, different across seeds, declared values win", () => {
  const a = resolveAxes("map-move", { seed: "ep1:s3" });
  assert.deepEqual(resolveAxes("map-move", { seed: "ep1:s3" }), a);
  const looks = new Set(
    Array.from({ length: 12 }, (_, i) =>
      JSON.stringify(resolveAxes("photo-push", { seed: `ep1:s${i}` })),
    ),
  );
  assert.ok(looks.size >= 11, `only ${looks.size} distinct looks in 12 uses`);
  assert.equal(resolveAxes("data-chart", { seed: 1, axes: { camera: "drift" } }).camera, "drift");
  assert.throws(() => resolveAxes("data-chart", { axes: { camera: "orbit" } }), /not one of/);
  assert.throws(() => resolveAxes("nope"), /unknown archetype/);
  for (const v of Array.from({ length: 20 }, (_, i) => resolveAxes("cold-open", { seed: i })))
    assert.ok(allowed("cold-open", "camera").includes(v.camera) && v.transitionIn === "cut");
});

test("planAxes keeps adjacent uses of one archetype on different camera paths", () => {
  const scenes = Array.from({ length: 6 }, (_, i) => ({
    id: `s${i}`,
    archetype: "timeline-sweep",
  }));
  const r = planAxes(scenes, { seed: "ep" });
  for (let i = 1; i < 6; i++) assert.notEqual(r.get(`s${i}`).camera, r.get(`s${i - 1}`).camera);
  const combos = new Set([...r.values()].map((a) => `${a.camera}|${a.layout}`));
  assert.equal(combos.size, 6);
});

test("install copies modules and engines unmodified; reuse-check accepts them; --check finds drift", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arc-"));
  const dest = path.join(dir, "lib", "arc");
  const r = install(dest);
  assert.ok(r.copied.includes("camera-frame.js") && r.copied.includes("archetypes/map-move.js"));
  assert.equal(r.copied.length, Object.keys(manifest()).length);
  fs.writeFileSync(
    path.join(dir, "index.html"),
    '<script src="lib/arc/gsap-frame.js"></script><script src="lib/arc/data-frame.js"></script><script src="lib/arc/map-frame.js"></script><script src="lib/arc/countries-110m.js"></script><script type="module">import { scene } from "./lib/arc/index.js";</script>',
  );
  const rc = reuseCheck(dir, { mode: "error" });
  assert.equal(rc.p1, 0, JSON.stringify(rc.findings));
  fs.appendFileSync(path.join(dest, "camera-frame.js"), "\n// local tweak\n");
  assert.deepEqual(install(dest, { check: true }).drift, ["camera-frame.js"]);
  assert.ok(
    reuseCheck(dir, { mode: "error" }).findings.some((f) => f.kind === "helper:modified-copy"),
  );
});

test("modules drive the existing engines and re-implement none of them", () => {
  const src = (f) => fs.readFileSync(path.join(HERE, f), "utf8");
  assert.match(src("core.js"), /import \* as C from "\.\/camera-frame\.js"/);
  const uses = {
    "map-move": /HFMap/,
    "data-chart": /HFDataFrame/,
    "timeline-sweep": /HFDataFrame/,
    "scale-compare": /HFDataFrame/,
    "mascot-beat": /R\.createRig/,
  };
  for (const [name, re] of Object.entries(uses))
    assert.match(src(`archetypes/${name}.js`), re, name);
  // no engine maths of their own: no projection, easing table, PRNG or rig solver here
  for (const f of [
    "core.js",
    ...fs.readdirSync(path.join(HERE, "archetypes")).map((x) => `archetypes/${x}`),
  ])
    assert.doesNotMatch(
      src(f),
      /Math\.log\(Math\.tan|function (createRig|solveTwoBone|cameraTrack|niceMax|greatCircle|flyTo)\b/,
      f,
    );
  // the default reactions do not speak
  assert.doesNotMatch(src("archetypes/mascot-beat.js"), /preset: "talk"/);
});

// ---- browser-side behaviour, in happy-dom with the installed copies ----------------

const tmpInstall = (opts = {}) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arc-dom-"));
  install(path.join(dir, "arc"), { pip: true, ...opts });
  return path.join(dir, "arc");
};
const ARC = tmpInstall();
const mod = (rel) => import(pathToFileURL(path.join(ARC, rel)).href);
let domReady = null;
/** happy-dom window + gsap + the classic engines on globalThis, once. */
function dom() {
  domReady ??= (async () => {
    const { Window } = await import("happy-dom");
    const win = new Window({ width: 1920, height: 1080 });
    globalThis.window = win;
    globalThis.document = win.document;
    globalThis.getComputedStyle = win.getComputedStyle.bind(win);
    const { gsap } = await import("gsap");
    globalThis.gsap = gsap;
    for (const f of ["gsap-frame.js", "data-frame.js", "map-frame.js", "countries-110m.js"])
      await mod(f);
    window.__timelines = {};
    return { win, gsap };
  })();
  return domReady;
}
async function build(name, params = {}, ctx = {}) {
  const { gsap } = await dom();
  const { scene } = await mod("index.js");
  const root = document.createElement("div");
  document.body.appendChild(root);
  const tl = gsap.timeline({ paused: true });
  const s = scene(name, { root, tl, duration: 8, seed: `t:${name}`, ...ctx }, params);
  return { s, tl, root };
}
// what the renderer does each frame: totalTime with events (tl.seek suppresses onUpdate)
const seek = (tl, t) => tl.totalTime(t, false);
const PARAMS = {
  "photo-push": {
    src: "p.jpg",
    target: { x: 600, y: 400, w: 200, h: 120, label: "detail" },
    title: "T",
    credit: "c",
  },
  specimen: {
    src: "s.png",
    bg: "b.jpg",
    badge: "Fossil",
    details: [{ x: 10, y: 10, w: 50, h: 50, label: "d" }],
  },
  "map-move": { focus: ["CAN"], pins: [{ at: [-115.57, 51.18], label: "Banff" }], title: "T" },
  "timeline-sweep": { range: [541, 0], unit: "Ma", events: [{ at: 300, label: "e" }], title: "T" },
  "data-chart": {
    data: [
      { label: "a", value: 30 },
      { label: "b", value: 20 },
    ],
    unit: "%",
    title: "T",
    source: "s",
  },
  "scale-compare": {
    items: [
      { label: "a", size: 1.8 },
      { label: "b", size: 12 },
    ],
    unit: "m",
    title: "T",
    source: "s",
  },
  "reconstruction-reveal": {
    evidence: "e.jpg",
    reconstruction: "r.jpg",
    reconLabel: "Reconstruction",
    title: "T",
  },
  "mascot-beat": {},
  "chapter-card": { kicker: "Part I", title: "T", subtitle: "S", bg: "b.jpg" },
  "cold-open": { src: "c.jpg", hook: "H" },
};
const PARTS = {
  "photo-push": ["plate", "plateLayer", "annotations", "title", "sources"],
  specimen: ["subjectPlane", "object", "box", "bg", "badge", "annotations"],
  "map-move": ["svg", "group", "countries", "pins", "title", "source"],
  "timeline-sweep": ["layer", "axis", "fill", "events", "ends", "title", "X", "timeOf"],
  "data-chart": ["layer", "svg", "ticks", "bars", "values", "labels", "title", "source"],
  "scale-compare": ["layer", "baseline", "items", "title", "source"],
  "reconstruction-reveal": ["evidence", "reconstruction", "evidenceBadge", "reconBadge", "title"],
  "mascot-beat": ["rig", "view", "svg", "rigLayer"],
  "chapter-card": ["wrap", "kicker", "title", "rule", "subtitle", "plate", "plateLayer", "scrim"],
  "cold-open": ["plate", "plateLayer", "hook"],
};

test("every archetype returns named element handles (s.parts) and takes a camera option", async () => {
  const { pip } = await mod("characters/pip.js");
  PARAMS["mascot-beat"].character = pip();
  for (const name of Object.keys(ARCHETYPES)) {
    const { s } = await build(name, PARAMS[name]);
    for (const k of PARTS[name]) assert.ok(s.parts[k] != null, `${name}: parts.${k}`);
    assert.ok(s.cam, `${name}: s.cam`);
    const keys = [
      { t: 0, x: 0 },
      { t: 8, x: 33, ease: "none" },
    ];
    if (name !== "map-move") {
      const k = await build(name, { ...PARAMS[name], camera: { keys } });
      assert.equal(k.s.cam.keys, keys, `${name}: camera.keys used as given`);
    }
    const src = fs.readFileSync(path.join(HERE, "archetypes", `${name}.js`), "utf8");
    assert.match(src, /camera/, `${name} documents camera`);
  }
});

test("mascot-beat: a talk preset plays unless the channel's character is silent", async () => {
  const { pip } = await mod("characters/pip.js");
  const actions = [{ preset: "talk", start: 1, end: 2.5, words: [["hello", 1, 1.6]] }];
  const { s } = await build("mascot-beat", { ...PARAMS["mascot-beat"], character: pip(), actions });
  assert.ok(s.parts.rig);
  await assert.rejects(
    build("mascot-beat", { ...PARAMS["mascot-beat"], character: pip(), actions, silent: true }),
    /silent/,
  );
});

test("camera: the default move is duration-aware, a cruise with eased ends, and never shows a plate edge", async () => {
  const K = await mod("core.js");
  const C = await mod("camera-frame.js");
  for (const move of ["push", "pull", "drift", "orbit", "rack"]) {
    const p8 = K.cameraPlan(move, 8);
    const p15 = K.cameraPlan(move, 15);
    // a longer scene moves further, so it moves as fast
    assert.ok(p15.amount + p15.travel > p8.amount + p8.travel, move);
    for (const dur of [4, 8, 15]) {
      const plan = K.cameraPlan(move, dur);
      const keys = K.cameraKeys(move, 0, dur, plan);
      const track = C.cameraTrack(keys);
      // speed is continuous (no jolt where a ramp meets the cruise) ...
      const ramp = K.cameraRamp(dur);
      const sp = (t) => {
        const v = C.velocityAt(track, t);
        return Math.hypot(v.x, v.z, v.roll * 50);
      };
      const peak = sp(dur / 2);
      assert.ok(Math.abs(sp(ramp - 0.01) - sp(ramp + 0.01)) / peak < 0.05, `${move} ${dur}s ramp`);
      // ... constant through the middle, and slow only for the short ramps,
      // never for creative-qc's 1.2 s hold
      assert.ok(Math.abs(sp(dur * 0.3) - sp(dur * 0.7)) / peak < 0.05, `${move} ${dur}s cruise`);
      let slow = 0;
      for (let t = 0; t <= dur / 2; t += 0.01) if (sp(t) < peak / K.CAMERA_MARGIN) slow += 0.01;
      assert.ok(slow < 1.05, `${move} ${dur}s: ${slow.toFixed(2)} s below the calibrated speed`);
    }
  }
  // the old shape (one inOut ease over the scene) is slow for much longer on a long scene
  const old = C.cameraTrack(K.cameraKeys("push", 0, 15, { amount: 1, profile: "eased" }));
  let slowOld = 0;
  for (let t = 0; t <= 7.5; t += 0.01)
    if (C.velocityAt(old, t).z < C.velocityAt(old, 7.5).z / K.CAMERA_MARGIN) slowOld += 0.01;
  assert.ok(slowOld > 2.5, `eased push: ${slowOld.toFixed(2)} s slow`);
  // plates cover the frame through the default move, for every layout and length
  for (const layout of ["centered", "thirds-left", "thirds-right"])
    for (const move of ["push", "pull", "drift", "orbit", "rack"])
      for (const duration of [3, 8, 15, 25]) {
        const s = { duration, cover: [{ ...K.plateBox(layout), depth: 1400 }] };
        const plan = K.cameraPlan(move, duration);
        const fit = K.cameraFit(s, (k) =>
          K.cameraKeys(move, 0, duration, { amount: plan.amount * k, travel: plan.travel * k }),
        );
        const keys = K.cameraKeys(move, 0, duration, {
          amount: plan.amount * fit,
          travel: plan.travel * fit,
        });
        assert.ok(K.cameraFits(s, keys), `${layout} ${move} ${duration}s`);
      }
  // an explicit move that would show the edge is reported by cameraFits
  const s = { duration: 8, cover: [{ ...K.plateBox("centered"), depth: 1400 }] };
  assert.equal(
    K.cameraFits(s, K.cameraKeys("drift", 0, 8, { amount: 12, profile: "eased" })),
    false,
  );
});

test("camera option: move, amount, keys, false; ctx.camera; a second runCamera replaces the first", async () => {
  const a = await build("photo-push", { src: "p.jpg", camera: { move: "drift", amount: 0.5 } });
  assert.deepEqual([a.s.cam.move, a.s.cam.amount, a.s.cam.travel], ["drift", 0.5, 0]);
  const b = await build("photo-push", { src: "p.jpg", camera: false });
  assert.equal(b.s.cam.move, "lock");
  const c = await build(
    "photo-push",
    { src: "p.jpg" },
    { camera: "pull", axes: { camera: "push" } },
  );
  assert.equal(c.s.cam.move, "pull");
  // the default reads the scene's duration
  const d8 = await build("photo-push", { src: "p.jpg" }, { axes: { camera: "drift" } });
  const d15 = await build(
    "photo-push",
    { src: "p.jpg" },
    { axes: { camera: "drift" }, duration: 15 },
  );
  assert.ok(d15.s.cam.amount > d8.s.cam.amount * 1.5);
  // one camera track: a replaced move wins, it does not fight the first
  const K = await mod("core.js");
  const { s, tl } = await build("photo-push", { src: "p.jpg" }, { axes: { camera: "push" } });
  const before = tl.getChildren(false, true, true).length;
  K.runCamera(s, {
    keys: [
      { t: 0, x: 0 },
      { t: 8, x: 400, ease: "none" },
    ],
  });
  assert.equal(tl.getChildren(false, true, true).length, before);
  seek(tl, 4);
  assert.match(s.parts.plateLayer.style.transform, /translate\(-1\d\d\.\d+px/);
});

test("setup: stage z-index above kit planes by default, configurable", async () => {
  const K = await mod("core.js");
  assert.equal(
    (await build("photo-push", { src: "p.jpg" })).s.stage.style.zIndex,
    String(K.STAGE_Z),
  );
  assert.ok(K.STAGE_Z > 20 && K.STAGE_Z < 50);
  assert.equal((await build("photo-push", { src: "p.jpg" }, { z: 7 })).s.stage.style.zIndex, "7");
});

test("kitScene / inKit: an archetype inside an E01 kit scene (build(S))", async () => {
  const { gsap } = await dom();
  const { kitScene } = await mod("index.js");
  const stage = document.createElement("div");
  const tl = gsap.timeline({ paused: true });
  window.__timelines.s04_title = tl;
  globalThis.__timelines = window.__timelines;
  const S = { id: "s04_title", stage, dur: 6.5, loads: [] };
  const s = kitScene(
    S,
    "chapter-card",
    { start: 0.5, axes: { camera: "drift" } },
    { title: "T", bg: "b.jpg" },
  );
  assert.equal(s.tl, tl);
  assert.equal(s.duration, 6);
  assert.equal(s.seed, "s04_title");
  const root = stage.firstChild;
  assert.equal(root.style.zIndex, "40");
  assert.equal(S.loads.length, 1, "the plate is on the kit's ready list");
  // a bad option is loud: an error card on the frame, and the error is thrown
  const S2 = { id: "s05", stage: document.createElement("div"), dur: 4, loads: [] };
  window.__timelines.s05 = tl;
  assert.throws(
    () => kitScene(S2, "reconstruction-reveal", {}, { evidence: "e.jpg" }),
    /reconLabel/,
  );
  assert.match(S2.stage.textContent, /ARCHETYPE ERROR: reconstruction-reveal \(s05\)/);
  // photo-push accepts annotation none
  assert.doesNotThrow(() =>
    kitScene(
      { ...S, stage: document.createElement("div") },
      "photo-push",
      { axes: { annotation: "none" } },
      { src: "p.jpg" },
    ),
  );
  // footage: the kit's scenes/<id>.media.html puts an authored <video> in the
  // stage; the archetype adopts that element as its plate (it moves with the
  // camera) and the kit's ready list does not wait on it
  const S3 = { id: "s06", stage: document.createElement("div"), dur: 6, loads: [] };
  window.__timelines.s06 = tl;
  S3.stage.innerHTML =
    '<video id="s06-foot" src="assets/footage/f.mp4" data-start="0" data-duration="6" muted playsinline></video>';
  const foot = S3.stage.querySelector("video");
  const v = kitScene(S3, "photo-push", {}, { src: foot });
  assert.equal(v.parts.plate, foot);
  assert.equal(foot.parentNode, v.parts.plateLayer);
  assert.equal(S3.stage.querySelectorAll("video").length, 1);
  assert.equal(S3.loads.length, 0);
  // a script-made <video> renders blank in HyperFrames: refused, loudly
  assert.throws(
    () =>
      kitScene(
        { ...S3, stage: document.createElement("div") },
        "photo-push",
        {},
        { src: "f.mp4", video: true },
      ),
    /renders blank/,
  );
});

test("chapter-card: per-element times, shadow, scrim, kicker below, counted subtitle", async () => {
  const { s, tl } = await build(
    "chapter-card",
    {
      kicker: "Part I",
      title: "The Late Carboniferous",
      subtitle: "{n} years ago",
      count: { to: 300e6, at: 3, dur: 1 },
      at: { kicker: 2, title: 1, subtitle: 2.8 },
      shadow: true,
      kickerBelow: true,
      bg: "b.jpg",
    },
    { axes: { annotation: "underline" } },
  );
  const P = s.parts;
  seek(tl, 1.5);
  assert.equal(Number(P.kicker.style.opacity), 0);
  assert.ok(Number(P.title.style.opacity) > 0);
  assert.equal(P.number.textContent, "0");
  seek(tl, 3.5);
  assert.ok(Number(P.kicker.style.opacity) > 0);
  assert.ok(/^[\d,]+$/.test(P.number.textContent) && P.number.textContent !== "300,000,000");
  seek(tl, 6);
  assert.equal(P.subtitle.textContent, "300,000,000 years ago");
  assert.match(P.wrap.style.textShadow, /rgba/);
  assert.equal(P.wrap.lastChild, P.kicker);
  assert.ok(P.scrim);
  // no plate: no scrim by default
  assert.equal((await build("chapter-card", { title: "T" })).s.parts.scrim, undefined);
});

test("data-chart: exact ticks at the requested decimals, per-bar times, prefix, fixed max, band", async () => {
  const { axisTicks } = await mod("archetypes/data-chart.js");
  const { niceMax } = globalThis.HFDataFrame ?? (await dom(), globalThis.HFDataFrame);
  const exactAt = (ticks, d) =>
    ticks.every((v) => Math.abs(v * 10 ** d - Math.round(v * 10 ** d)) < 1e-9);
  for (const [top, d] of [
    [30, 0],
    [30, 1],
    [0.7, 1],
    [12, 0],
    [541, 0],
    [3.2, 0],
    [17, 0],
    [88, 0],
  ]) {
    const r = axisTicks(top, { decimals: d, niceMax });
    assert.ok(r.max >= top && exactAt(r.ticks, d), `${top}@${d}: ${r.ticks}`);
    assert.ok(r.ticks.length >= 3 && r.ticks.at(-1) === r.max);
  }
  // the old pick stays where it was exact
  assert.deepEqual(axisTicks(200, { niceMax }).ticks, [0, 50, 100, 150, 200]);
  assert.deepEqual(axisTicks(35, { max: 40 }).ticks, [0, 10, 20, 30, 40]);
  const { s, tl } = await build("data-chart", {
    data: [
      { label: "Carboniferous", value: 30, at: 1 },
      { label: "Today", value: 21, at: 4 },
    ],
    unit: "%",
    prefix: "~",
    decimals: 0,
    band: { from: 19, to: 23, label: "today's range" },
  });
  const P = s.parts;
  assert.deepEqual(
    P.ticks.map((t) => t.label.textContent),
    P.ticks.map((t) => `${t.value}%`),
  );
  assert.ok(!P.ticks.some((t) => /\.|13%|38%/.test(t.label.textContent)));
  seek(tl, 3);
  assert.equal(P.values[0].textContent, "~30%");
  assert.equal(P.values[1].textContent, "~0%");
  seek(tl, 7);
  assert.equal(P.values[1].textContent, "~21%");
  assert.ok(P.band.rect && P.band.label);
  const f = await build("data-chart", { data: [{ label: "a", value: 30 }], max: 50, unit: "%" });
  assert.equal(f.s.parts.ticks.at(-1).label.textContent, "50%");
  // a line follows its points' times
  const l = await build("data-chart", {
    kind: "line",
    data: [
      { label: "a", value: 10, at: 1 },
      { label: "b", value: 20, at: 2 },
      { label: "c", value: 15, at: 6 },
    ],
  });
  seek(l.tl, 2);
  assert.equal(l.s.parts.tag.textContent, "20");
});

test("sourceLine: start/end swap credits in place; concurrent lines stack", async () => {
  const { s, tl } = await build("photo-push", {
    src: "p.jpg",
    credit: [
      { text: "Photo: A", start: 0, end: 4 },
      { text: "Photo: B", start: 4 },
    ],
  });
  const [a, b] = s.parts.sources;
  seek(tl, 2);
  assert.ok(Number(a.style.opacity) > 0.9 && Number(b.style.opacity) < 0.1);
  seek(tl, 6);
  assert.ok(Number(a.style.opacity) < 0.1 && Number(b.style.opacity) > 0.9);
  assert.equal(a.style.bottom, b.style.bottom, "consecutive credits share the slot");
  const K = await mod("core.js");
  const c = K.sourceLine(s, "Map: C");
  assert.notEqual(c.style.bottom, a.style.bottom, "a line shown at the same time stacks");
});

test("annotate on a camera plane stays on its target; specimen overlays ride the subject plane", async () => {
  const pp = await build(
    "photo-push",
    {
      src: "p.jpg",
      target: { x: 600, y: 400, w: 200, h: 120, label: "detail", plane: true },
    },
    { axes: { annotation: "callout" } },
  );
  const ann = pp.s.parts.annotations[0];
  assert.equal(ann.svg.parentNode, pp.s.parts.plateLayer);
  assert.equal(ann.label.parentNode, pp.s.parts.plateLayer);
  const sp = await build(
    "specimen",
    {
      src: "s.png",
      onSubject: true,
      details: [{ x: 10, y: 10, w: 50, h: 50, label: "d" }],
    },
    { axes: { annotation: "chip" } },
  );
  assert.equal(sp.s.parts.annotations[0].svg.parentNode, sp.s.parts.subjectPlane);
  assert.deepEqual(Object.keys(sp.s.parts.box), ["x", "y", "w", "h"]);
  // the default stays the fixed overlay
  const fixed = await build(
    "photo-push",
    { src: "p.jpg", target: { x: 1, y: 1, label: "x" } },
    { axes: { annotation: "chip" } },
  );
  assert.equal(fixed.s.parts.annotations[0].svg.parentNode, fixed.s.overlay);
});

test("reconstruction-reveal: reconstruction first, and a reconstruction that is an element", async () => {
  const rig = document.createElement("canvas");
  const { s, tl } = await build("reconstruction-reveal", {
    order: "reconstruction-first",
    reconstruction: rig,
    evidence: "fossil.jpg",
    reconLabel: "Reconstruction",
    evidenceLabel: "Fossil",
    at: 3,
  });
  const P = s.parts;
  assert.equal(P.reconstruction.firstChild, rig);
  assert.equal(P.reconBadge.textContent, "Reconstruction");
  seek(tl, 1);
  // the reconstruction is on screen first, labelled as one
  assert.ok(Number(P.reconBadge.style.opacity) > 0.9);
  assert.equal(Number(P.evidenceBadge.style.opacity || 0), 0);
  seek(tl, 7);
  assert.equal(Number(P.reconstruction.style.opacity), 0);
  assert.ok(Number(P.evidenceBadge.style.opacity) > 0.9);
  const fn = await build("reconstruction-reveal", {
    evidence: "e.jpg",
    reconstruction: (wrap) => wrap.appendChild(document.createElement("svg")),
    reconLabel: "R",
  });
  assert.equal(fn.s.parts.reconstruction.firstChild.tagName.toLowerCase(), "svg");
});

test("timeline-sweep: per-event times, one side, values as the primary type, hidden ends", async () => {
  const { s, tl } = await build("timeline-sweep", {
    range: [541, 0],
    unit: "Ma",
    side: "below",
    ends: false,
    faint: true,
    events: [
      { at: 359, label: "Carboniferous", t: 2 },
      { at: 299, label: "Permian", t: 5, side: "above" },
    ],
  });
  const [a, b] = s.parts.events;
  assert.deepEqual([a.above, b.above], [false, true]);
  assert.equal(s.parts.ends.length, 0);
  assert.equal(a.value.style.fontSize, "44px");
  assert.equal(a.label.style.color, "var(--arc-muted)");
  assert.equal(s.parts.timeOf(359), 2);
  seek(tl, 1.9);
  assert.equal(Number(a.value.style.opacity), 0);
  seek(tl, 2.6);
  assert.ok(Number(a.value.style.opacity) > 0.9);
  assert.equal(Number(b.value.style.opacity), 0);
  // the sweep reaches the event as it lights
  seek(tl, 5);
  assert.ok(Math.abs(gsap.getProperty(s.parts.fill, "scaleX") - 241 / 541) < 0.01);
});

test("scale-compare: per-item times and labels, a lying length with its bracket, values never 0", async () => {
  const { s, tl } = await build(
    "scale-compare",
    {
      unit: "m",
      items: [
        { label: "You", size: 1.7, at: 1, decimals: 1 },
        { label: "Arthropleura", size: 2.6, at: 3, orient: "length", prefix: "~", decimals: 1 },
        { label: "Pigeon", size: 0.7, at: 5, text: "64–72 cm" },
      ],
    },
    { axes: { layout: "split" } },
  );
  const [you, arth, pig] = s.parts.items;
  // the value is right from the first frame it shows, and stays right
  assert.equal(arth.value.textContent, "~2.6 m");
  seek(tl, 0.5);
  seek(tl, 7);
  assert.equal(you.value.textContent, "1.7 m");
  assert.equal(arth.value.textContent, "~2.6 m");
  assert.equal(pig.value.textContent, "64–72 cm");
  assert.ok(arth.bracket && !you.bracket);
  assert.equal(arth.figure.style.transformOrigin, "0% 100%");
  assert.ok(parseFloat(you.label.style.fontSize) >= 36);
  // killing the count does not leave a wrong number
  const k = await build("scale-compare", { unit: "m", items: [{ label: "a", size: 2 }] });
  k.tl.getChildren(false, true, false).forEach((t) => t.vars.onUpdate && t.kill());
  seek(k.tl, 5);
  assert.equal(k.s.parts.items[0].value.textContent, "2.0 m");
  // split keeps the title at the right
  assert.equal(s.parts.title, undefined);
});

test("map-move: flight and pin times, raster base without land, pulse, camera creep", async () => {
  const { s, tl } = await build("map-move", {
    focus: ["CAN"],
    pins: [{ at: [-115.57, 51.18], label: "Banff", t: 5 }],
    flight: { at: 1, dur: 2 },
    land: false,
    base: { src: "palaeo.png" },
    pulse: true,
  });
  const P = s.parts;
  assert.equal(P.countries.length, 0);
  assert.equal(P.base.getAttribute("href"), "palaeo.png");
  assert.ok(P.pins[0].ring);
  seek(tl, 4.5);
  assert.equal(Number(P.pins[0].group.getAttribute("opacity")), 0);
  seek(tl, 6);
  assert.ok(Number(P.pins[0].group.getAttribute("opacity")) > 0.5);
  // after the flight the camera keeps moving
  const z = (t) => s.cam.track(t).zoom;
  assert.ok(z(7) > z(4) * 1.02);
  // the creep starts where the flight ends (no jump)
  const c = (t) => s.cam.track(t);
  assert.ok(
    Math.abs(c(3.001).x - c(2.999).x) < 1 && Math.abs(c(3.001).zoom / c(2.999).zoom - 1) < 0.01,
  );
  // a long drift keeps its pin in frame
  for (const duration of [8, 15]) {
    const d = await build(
      "map-move",
      {
        focus: ["CAN"],
        pins: [{ at: [-115.57, 51.18], label: "Banff" }],
        camera: { move: "drift" },
      },
      { duration },
    );
    console.log(`map drift ${duration} s: creep amount ${d.s.cam.amount}`);
    assert.ok(d.s.cam.amount > 0);
    for (let t = 0; t <= duration; t += 0.5) {
      seek(d.tl, t);
      const [x, y] = d.s.parts.pins[0].group
        .getAttribute("transform")
        .match(/-?[\d.]+/g)
        .map(Number);
      assert.ok(x > 0 && x < 1920 && y > 0 && y < 1080, `pin in frame at ${t} s`);
    }
  }
  // a single pin with no focus frames a sane area
  const one = await build("map-move", { pins: [{ at: [10, 50], label: "x" }] });
  assert.ok(one.s.parts.regionCam.zoom < 20);
});

test("install --only copies just the named archetypes and the engines they need", () => {
  const m = manifest({ only: "chapter-card,data-chart" });
  assert.deepEqual(Object.keys(m).sort(), [
    "archetypes/chapter-card.js",
    "archetypes/data-chart.js",
    "axes.js",
    "camera-frame.js",
    "core.js",
    "data-frame.js",
    "gsap-frame.js",
  ]);
  assert.ok(manifest({ only: ["map-move"] })["countries-110m.js"]);
  assert.ok(manifest({ only: "chapter-card,data-frame" })["data-frame.js"]);
  assert.throws(() => manifest({ only: "nope" }), /unknown archetype or engine/);
  // the engine table matches what each module uses
  for (const name of Object.keys(ARCHETYPES)) {
    const src = fs.readFileSync(path.join(HERE, "archetypes", `${name}.js`), "utf8");
    const need = new Set(ENGINES[name] ?? []);
    assert.equal(/HFMap/.test(src), need.has("map-frame.js"), `${name} map-frame`);
    assert.equal(
      /HFDataFrame\b(?!.*only when)/.test(src) && name !== "chapter-card",
      need.has("data-frame.js"),
      `${name} data-frame`,
    );
    assert.equal(/rig-frame\.js/.test(src), need.has("rig-frame.js"), `${name} rig-frame`);
  }
  // a kit project: the project's own gsap-frame is kept, the classic engine
  // comes in by a side-effect import, and reuse-check finds nothing unloaded
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arc-only-"));
  fs.mkdirSync(path.join(dir, "lib"), { recursive: true });
  fs.copyFileSync(
    path.join(HERE, "../gsap-hyperframes/gsap-frame.js"),
    path.join(dir, "lib/gsap-frame.js"),
  );
  const r = install(path.join(dir, "lib", "arc"), { only: "data-chart" });
  assert.deepEqual(r.kept, ["../gsap-frame.js"]);
  assert.ok(!r.copied.includes("gsap-frame.js") && !r.copied.includes("map-frame.js"));
  fs.writeFileSync(path.join(dir, "index.html"), '<script src="lib/gsap-frame.js"></script>');
  fs.mkdirSync(path.join(dir, "scenes"));
  fs.writeFileSync(
    path.join(dir, "scenes", "s11.js"),
    'import "../lib/arc/data-frame.js";\nimport { inKit } from "../lib/arc/core.js";\nimport { build } from "../lib/arc/archetypes/data-chart.js";\nexport default (S) => inKit(S, build, {}, { data: [] });\n',
  );
  const rc = reuseCheck(dir, { mode: "error" });
  assert.equal(rc.p1, 0, JSON.stringify(rc.findings));
});

test("re-test E gaps: busy-plate gain, stage hidden outside its time range, callout in frame", async () => {
  const K = await mod("core.js");
  // a busy or soft plate gets 1.8x the default move
  const clean = K.cameraPlan("drift", 8);
  const busy = K.cameraPlan("drift", 8, { plate: "busy" });
  assert.ok(Math.abs(busy.amount / clean.amount - 1.8) < 0.01, `${busy.amount} vs ${clean.amount}`);
  // a scene at 10..18 s is hidden before and after, visible inside
  const { s, tl } = await build("photo-push", { src: "p.jpg" }, { start: 10 });
  seek(tl, 5);
  assert.equal(s.stage.style.visibility, "hidden");
  seek(tl, 14);
  assert.equal(s.stage.style.visibility, "visible");
  seek(tl, 18.5);
  assert.equal(s.stage.style.visibility, "hidden");
  // hideOutside: false keeps the old behaviour
  const old = await build("photo-push", { src: "p.jpg" }, { start: 10, hideOutside: false });
  seek(old.tl, 5);
  assert.notEqual(old.s.stage.style.visibility, "hidden");
  // a callout near the right edge keeps its label inside the frame
  const a = await build("photo-push", { src: "p.jpg" });
  K.annotate(a.s, {
    x: 1700,
    y: 400,
    w: 120,
    h: 80,
    label: "A long label for the edge",
    style: "callout",
  });
  const lab = a.s.parts.annotations.at(-1).label;
  const left = parseFloat(lab.style.left);
  const right = lab.style.transform.includes("-100%");
  const w = 19 * "A long label for the edge".length + 48;
  if (right) assert.ok(left - w >= 0, `label left edge ${left - w}`);
  else assert.ok(left + w <= 1920, `label right edge ${left + w}`);
});
