import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ARCHETYPES, AXES, resolveAxes, planAxes, allowed } from "./axes.js";
import { install, manifest } from "./install.mjs";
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
  // silent mascot: no talk preset
  assert.doesNotMatch(src("archetypes/mascot-beat.js"), /preset: "talk"/);
});
