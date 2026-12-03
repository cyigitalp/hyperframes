import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as Q from "./cqc.mjs";
import * as F from "./fixtures/scene-fixtures.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));

const hasFfmpeg = spawnSync("ffmpeg", ["-version"]).status === 0;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cqc-"));
const ff = (args) =>
  assert.equal(spawnSync("ffmpeg", ["-v", "error", "-y", ...args]).status, 0, args.join(" "));

// 6 s at 30 fps over a still textured background: 0-2 s a still title, 2-4 s
// a still box slid rigidly across it, 4-6 s a moving patch that stretches
// and squashes every frame (what a performing character looks like to the test).
function makeFilm(file) {
  const bg = path.join(tmp, "bg.png");
  ff(["-f", "lavfi", "-i", "testsrc2=s=320x180", "-frames:v", "1", bg]);
  ff([
    "-loop",
    "1",
    "-framerate",
    "30",
    "-t",
    "6",
    "-i",
    bg,
    "-f",
    "lavfi",
    "-i",
    "color=white:s=50x50:r=30:d=6",
    "-f",
    "lavfi",
    "-i",
    "testsrc2=s=120x120:r=30:d=6",
    "-filter_complex",
    [
      "[0]drawbox=x=0:y=0:w=iw:h=ih:color=0x202020:t=fill:enable='lt(t,2)'[t]",
      "[t][1]overlay=x='20+(t-2)*60':y=60:enable='between(t,2,4)'[s]",
      "[2]scale=w='trunc(50+30*sin(t*7))':h='trunc(70-30*sin(t*5))':eval=frame[m]",
      "[s][m]overlay=x='40+(t-4)*40':y=40:enable='gte(t,4)'",
    ].join(";"),
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-r",
    "30",
    file,
  ]);
}

test("spans and texture helpers", () => {
  assert.deepEqual(
    Q.spans(10, 10, (i) => i >= 2 && i < 7, 0.4),
    [[0.2, 0.7]],
  );
  assert.deepEqual(
    Q.spans(10, 10, (i) => i === 3, 0.4),
    [],
  );
  const flat = new Uint8Array(100).fill(80);
  assert.equal(Q.textureShare(flat, 10, 10), 0);
});

test("rigid sprite test: a sliding still is explained, a deforming shape is not", () => {
  const w = 64;
  const h = 36;
  // a non-periodic texture: a periodic one lets any period-sized shift match
  const noise = Array.from(
    { length: w * h },
    (_, i) => (((Math.sin(i * 12.9898) * 43758.5453) % 1) + 1) % 1,
  );
  const bg = (x, y) => 40 + Math.round(noise[y * w + x] * 120);
  // a textured sprite; `limb` moves its top and bottom halves apart, as a
  // rigged character's parts do
  const frame = (ox, limb = 0) => {
    const f = new Uint8Array(w * h);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const o = y >= 16 ? ox + limb : ox - limb;
        const inBox = x >= o && x < o + 10 && y >= 10 && y < 22;
        f[y * w + x] = inBox ? 200 + (((x - o) * 5 + y * 3) % 50) : bg(x, y);
      }
    return f;
  };
  assert.ok(Q.spriteExplained(frame(12), frame(10), w, h).explained > 0.95);
  assert.ok(Q.spriteExplained(frame(12, 3), frame(10), w, h).explained < Q.T.spriteExplained);
});

test(
  "analyze measures holds, slides, cuts and caps; sheets are written",
  { skip: !hasFfmpeg },
  () => {
    const film = path.join(tmp, "film.mp4");
    makeFilm(film);
    const scenes = path.join(tmp, "scenes.json");
    fs.writeFileSync(
      scenes,
      JSON.stringify([
        { id: "title", start: 0, end: 2 },
        { id: "slide", start: 2, end: 4 },
        { id: "morph", start: 4, end: 6 },
      ]),
    );
    const { review } = Q.analyze(film, { out: path.join(tmp, "qc"), scenes });
    const kinds = review.findings.map((f) => `${f.kind}:${f.scene}`);
    assert.ok(kinds.includes("hook:title"), kinds.join(","));
    assert.ok(kinds.includes("rigid-slide:slide"), kinds.join(","));
    assert.ok(!kinds.includes("rigid-slide:morph"), kinds.join(","));
    assert.equal(review.caps.hook.cap, 2);
    assert.equal(review.caps.animation.cap, 2);
    assert.ok(review.unverified.sync && review.unverified.factual);
    assert.ok(fs.existsSync(path.join(tmp, "qc", review.sheets.contact)));
    assert.ok(fs.existsSync(path.join(tmp, "qc", review.sheets.hook)));
  },
);

test(
  "gate rejects inflated, unevidenced and unverified-but-inspectable scores",
  { skip: !hasFfmpeg },
  () => {
    const file = path.join(tmp, "qc", "review.json");
    const ev = path.join(tmp, "eval.json");
    const all = (score) =>
      Object.fromEntries(
        [
          "hook",
          "story",
          "visual-engagement",
          "animation",
          "character",
          "cinematography",
          "humor",
          "pacing",
        ].map((d) => [
          d,
          {
            score,
            evidence: [
              { t: 1, note: "x" },
              { t: 2, note: "y" },
            ],
          },
        ]),
      );
    fs.writeFileSync(ev, JSON.stringify({ evaluator: "test", dimensions: all(5) }));
    const r = Q.gate(file, { evalFile: ev });
    assert.equal(r.pass, false);
    assert.ok(r.problems.some((p) => p.startsWith("hook: 5 is over the measured cap 2")));
    assert.ok(r.problems.some((p) => /finding m\d+ \(P0/.test(p)));
    fs.writeFileSync(
      ev,
      JSON.stringify({
        evaluator: "test",
        dimensions: { ...all(2), story: { score: "unverified", notes: "lazy" } },
      }),
    );
    const r2 = Q.gate(file, { evalFile: ev });
    assert.ok(r2.problems.includes("story can always be inspected from the frames: score it"));
    assert.ok(r2.repair.includes("title") && r2.repair.includes("slide"));
    assert.ok(!r2.repair.includes("morph"));
  },
);

test("splice replaces one scene and keeps the others", { skip: !hasFfmpeg }, () => {
  const film = path.join(tmp, "film.mp4");
  const seg = path.join(tmp, "seg.mp4");
  ff([
    "-f",
    "lavfi",
    "-i",
    "color=red:s=320x180:r=30:d=2",
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    seg,
  ]);
  const out = path.join(tmp, "spliced.mp4");
  const r = Q.splice(film, [{ file: seg, at: 2 }], out);
  assert.equal(r.frames, 180);
  const cmp = Q.compare(film, out, "0-2,2-4,4-6");
  assert.ok(cmp[0].minPsnr > 40 && cmp[2].minPsnr > 40, JSON.stringify(cmp));
  assert.ok(cmp[1].meanPsnr < 20);
  assert.throws(() => Q.splice(film, [{ file: seg, at: 5 }], out), /past the end/);
});

test("mergeEval matches findings by kind and scene", () => {
  const rv = {
    dimensions: [{ id: "hook", score: null }],
    findings: [{ id: "m1", kind: "static", scene: "a", status: "open" }],
  };
  const m = Q.mergeEval(rv, {
    evaluator: "e",
    dimensions: { hook: { score: 3 } },
    findings: [{ match: { kind: "static", scene: "a" }, status: "accepted", reason: "deliberate" }],
    add: [{ t: 1, severity: "P1", problem: "p" }],
  });
  assert.equal(m.dimensions[0].score, 3);
  assert.equal(m.findings[0].status, "accepted");
  assert.equal(m.findings[1].source, "evaluator");
  assert.equal(rv.findings[0].status, "open");
});

test("mergeEval is idempotent: a second gate with the same eval adds nothing", () => {
  const rv = { dimensions: [{ id: "hook", score: null }], findings: [] };
  const ev = { evaluator: "e", add: [{ t: 624, scene: "s47", severity: "P1", problem: "drift" }] };
  const once = Q.mergeEval(rv, ev);
  const twice = Q.mergeEval(once, ev);
  assert.equal(once.findings.length, 1);
  assert.equal(twice.findings.length, 1);
});

// ---- scene QC (Phase 2) ---------------------------------------------------------

const fxDir = fs.mkdtempSync(path.join(os.tmpdir(), "cqc-scene-"));
function fixtureProject() {
  const proj = path.join(fxDir, "proj");
  fs.mkdirSync(path.join(proj, "compositions"), { recursive: true });
  fs.mkdirSync(path.join(proj, "production"), { recursive: true });
  fs.writeFileSync(path.join(proj, "index.html"), F.fixtureIndexHtml());
  for (const id of ["a", F.SCENE.id, "b"])
    fs.writeFileSync(path.join(proj, "compositions", `${id}.html`), `<template>${id}</template>`);
  return proj;
}

test("scenes are found by id, composition id or scenes.json id; the hash tracks file and timing", () => {
  const proj = fixtureProject();
  assert.deepEqual(
    [Q.locateScene(proj, "fx").start, Q.locateScene(proj, "fx").end],
    [F.SCENE.start, F.SCENE.end],
  );
  fs.writeFileSync(
    path.join(proj, "production", "scenes.json"),
    JSON.stringify([{ id: "fx_long_name", start: F.SCENE.start, end: F.SCENE.end }]),
  );
  assert.equal(Q.locateScene(proj, "fx_long_name").clip.comp, "fx");
  assert.throws(() => Q.locateScene(proj, "nope"), /not on the master timeline/);
  const h = Q.sceneHash(proj, "fx");
  fs.appendFileSync(path.join(proj, "compositions", "fx.html"), " ");
  assert.notEqual(Q.sceneHash(proj, "fx"), h);
  fs.rmSync(path.join(proj, "production", "scenes.json"));
});

test("scene QC refuses a window whose neighbours are not mounted (gen --only renders black)", () => {
  const proj = fixtureProject();
  const loc = Q.locateScene(proj, "fx");
  Q.assertNeighbours(proj, loc, loc.start - 1.25, loc.end + 1.25);
  const only = F.fixtureIndexHtml().replace(/^<div id="(a|b)".*\n/gm, "");
  fs.writeFileSync(path.join(proj, "index.html"), only);
  const l2 = Q.locateScene(proj, "fx");
  assert.throws(
    () => Q.assertNeighbours(proj, l2, l2.start - 1.25, l2.end + 1.25),
    /no scene in .* and .*neighbouring scenes/,
  );
  Q.assertNeighbours(proj, l2, l2.start, l2.end); // no padding, nothing to cover
  process.env.DTD_SCENE_NEIGHBOURS = "off";
  Q.assertNeighbours(proj, l2, l2.start - 1.25, l2.end + 1.25);
  delete process.env.DTD_SCENE_NEIGHBOURS;
  fs.writeFileSync(path.join(proj, "index.html"), F.fixtureIndexHtml());
});

test("chapter starts: a named chapter opens where the name changes, timed from the master timeline", () => {
  const proj = fixtureProject();
  // E01-style plan: every scene carries its chapter name, plan starts are stale
  fs.writeFileSync(
    path.join(proj, "production", "scenes.json"),
    JSON.stringify([
      { id: "a", chapter: "1 Dawn", start: 0 },
      { id: "fx", chapter: "1 Dawn", start: 1.5 },
      { id: "b", chapter: "2 Noon", start: 4.4 },
    ]),
  );
  assert.deepEqual(Q.chapterStarts(undefined, proj), [0, F.SCENE.end]);
  // boolean markers keep working
  fs.writeFileSync(
    path.join(proj, "production", "scenes.json"),
    JSON.stringify([
      { id: "a", start: 0 },
      { id: "fx", chapter: true, start: 1.5 },
      { id: "b", start: 4.4 },
    ]),
  );
  assert.deepEqual(Q.chapterStarts(undefined, proj), [F.SCENE.start]);
  assert.deepEqual(Q.chapterStarts("0,95", proj), [0, 95]);
  // hold exemptions sit where the scene plays, not at its stale plan start
  fs.writeFileSync(
    path.join(proj, "production", "scenes.json"),
    JSON.stringify([{ id: "fx", start: 9, end: 12, hold: true }]),
  );
  const tp = Q.timedPlan(proj);
  assert.deepEqual([tp[0].start, tp[0].end, tp[0].hold], [F.SCENE.start, F.SCENE.end, true]);
  fs.rmSync(path.join(proj, "production", "scenes.json"));
});

for (const fx of F.SCENE_FIXTURES)
  test(`scene fixture "${fx.kind}" gives its expected verdict`, { skip: !hasFfmpeg }, () => {
    const proj = fixtureProject();
    const film = F.makeSceneFixture(fx.kind, path.join(fxDir, `${fx.kind}.mp4`));
    const r = Q.sceneQc(proj, F.SCENE.id, { video: film, framing: false });
    const kinds = [...new Set(r.findings.map((f) => f.kind))];
    assert.equal(r.pass, fx.expect.pass, JSON.stringify(r.findings));
    for (const k of fx.expect.kinds) assert.ok(kinds.includes(k), `${k} not in ${kinds}`);
    const file = path.join(proj, "production", "qc", "scenes", `${F.SCENE.id}.json`);
    assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).hash, Q.sceneHash(proj, F.SCENE.id));
    assert.ok(fs.existsSync(path.join(proj, "production", "qc", "scenes", `${F.SCENE.id}.png`)));
  });

test("--accept clears a deliberate held beat, never a slide", { skip: !hasFfmpeg }, () => {
  const proj = fixtureProject();
  const frozen = F.makeSceneFixture("frozen", path.join(fxDir, "frozen-acc.mp4"));
  const r = Q.sceneQc(proj, "fx", { video: frozen, framing: false, accept: "beat of silence" });
  assert.equal(r.pass, true);
  assert.ok(r.findings.every((f) => f.status === "accepted" && f.reason === "beat of silence"));
  const slide = F.makeSceneFixture("rigid-slide", path.join(fxDir, "slide-acc.mp4"));
  assert.equal(Q.sceneQc(proj, "fx", { video: slide, framing: false, accept: "x" }).pass, false);
});

test("a hold straddling the cut is caught from the scene window", { skip: !hasFfmpeg }, () => {
  // the neighbour freezes from 0.5 s, the scene freezes until 1.9 s: each side alone is short
  const proj = fixtureProject();
  const film = path.join(fxDir, "straddle.mp4");
  ff([
    "-f",
    "lavfi",
    "-i",
    "testsrc2=s=480x270:r=30:d=6.4",
    "-filter_complex",
    "[0]split[a][b];[a][b]freezeframes=first=15:last=57:replace=15",
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    film,
  ]);
  const r = Q.sceneQc(proj, "fx", { video: film, framing: false });
  const hold = r.findings.find((f) => f.kind === "hold");
  assert.ok(hold && hold.boundary, JSON.stringify(r.findings));
});

test(
  "card drifting off frame fails the framing check (CQC_BROWSER=1: needs npx hyperframes and a browser)",
  { skip: process.env.CQC_BROWSER !== "1" },
  () => {
    const proj = path.join(fxDir, "card-drift");
    fs.cpSync(path.join(HERE, "fixtures", "card-drift"), proj, { recursive: true });
    const gsap =
      process.env.CQC_GSAP ??
      createRequire(path.join(HERE, "..", "..", "..", "package.json")).resolve(
        "gsap/dist/gsap.min.js",
      );
    fs.copyFileSync(gsap, path.join(proj, "gsap.min.js"));
    const fr = Q.framingCheck(proj, 0, 4);
    assert.ok(fr.ran, fr.error);
    assert.ok(
      fr.findings.some((f) => f.defect && f.selector === "#s1-card"),
      JSON.stringify(fr.findings),
    );
  },
);

// ---- Phase 3: streaming splice and analyze --ranges --------------------------------

// encoder settings of a hyperframes render (no B-frames), keyframe every 2 s
const ENGINE = [
  "-c:v",
  "libx264",
  "-preset",
  "ultrafast",
  "-crf",
  "16",
  "-bf",
  "0",
  "-x264-params",
  "aq-mode=3:colorprim=bt709:transfer=bt709:colormatrix=bt709:keyint=60",
  "-pix_fmt",
  "yuv420p",
];

test(
  "splice stream-copies untouched frames of a hyperframes-style render",
  { skip: !hasFfmpeg },
  () => {
    const base = path.join(tmp, "hf-base.mp4");
    const seg = path.join(tmp, "hf-seg.mp4");
    const out = path.join(tmp, "hf-out.mp4");
    ff([
      "-f",
      "lavfi",
      "-i",
      "testsrc2=s=320x180:r=30:d=10",
      "-f",
      "lavfi",
      "-i",
      "sine=d=10",
      ...ENGINE,
      "-c:a",
      "aac",
      base,
    ]);
    ff(["-f", "lavfi", "-i", "testsrc2=s=320x180:r=30:d=2", "-vf", "hue=h=120", ...ENGINE, seg]);
    const r = Q.splice(base, [{ file: seg, at: 4.5 }], out);
    assert.equal(r.method, "copy");
    assert.equal(r.frames, 300);
    // frames after the segment up to the next keyframe (6.5-8 s) are re-encoded
    assert.equal(r.reencodedFrames, 45);
    const cmp = Q.compare(base, out, "0-4.5,6.5-8,8-10");
    assert.ok(cmp[0].identical && cmp[2].identical, JSON.stringify(cmp));
    assert.ok(!cmp[1].identical && cmp[1].minPsnr > 40, JSON.stringify(cmp));
    assert.ok(Q.probe(out).audio);
    // the rollback paths give the same frame count
    for (const mode of ["reencode", "legacy"]) {
      const o = path.join(tmp, `hf-${mode}.mp4`);
      const x = Q.splice(base, [{ file: seg, at: 4.5 }], o, { mode });
      assert.equal(x.frames, 300);
      assert.equal(x.method, mode === "reencode" ? "overlay" : "legacy");
      const c = Q.compare(base, o, "0-4.5,6.5-10");
      assert.ok(c[0].minPsnr > 40 && c[1].minPsnr > 40, JSON.stringify(c));
    }
  },
);

test(
  "analyze --ranges after a splice gives the findings of a full analyze",
  { skip: !hasFfmpeg },
  () => {
    // 16 s: moving pattern, a 3 s still card at 9-12 s spliced in
    const base = path.join(tmp, "rg-base.mp4");
    const seg = path.join(tmp, "rg-seg.mp4");
    const cut = path.join(tmp, "rg-cut.mp4");
    ff(["-f", "lavfi", "-i", "testsrc2=s=320x180:r=30:d=16", ...ENGINE, base]);
    ff(["-f", "lavfi", "-i", "color=0x334455:s=320x180:r=30:d=3", ...ENGINE, seg]);
    const scenes = path.join(tmp, "rg-scenes.json");
    fs.writeFileSync(
      scenes,
      JSON.stringify([
        { id: "a", start: 0, end: 9 },
        { id: "b", start: 9, end: 16 },
      ]),
    );
    const prev = path.join(tmp, "rg-qc");
    Q.analyze(base, { out: prev, scenes });
    Q.splice(base, [{ file: seg, at: 9 }], cut);
    const full = Q.analyze(cut, { out: path.join(tmp, "rg-full"), scenes }).review;
    const part = Q.analyze(cut, { out: prev, scenes, ranges: "9-12" }).review;
    const strip = (rv) => {
      const { ranges: _r, ...m } = rv.measured;
      return { m, findings: rv.findings, caps: rv.caps };
    };
    assert.deepEqual(strip(part), strip(full));
    assert.deepEqual(part.measured.ranges.changed, [[9, 12]]);
    assert.ok(
      full.measured.holds.some(([t0]) => t0 >= 9 && t0 < 9.5),
      JSON.stringify(full.measured.holds),
    );
  },
);

// ---- Phase 4: severity gate ---------------------------------------------------------

const GATE = JSON.parse(fs.readFileSync(path.join(HERE, "fixtures", "gate-cases.json"), "utf8"));

function gateCase(c, mode) {
  const clip = path.join(tmp, "gate-clip.mp4");
  if (!fs.existsSync(clip)) ff(["-f", "lavfi", "-i", "testsrc2=s=64x36:r=10:d=1", clip]);
  const rv = structuredClone(GATE.base);
  rv.video = clip;
  rv.videoSha256 = Q.sha256(clip);
  rv.findings = c.findings;
  if (c.caps) rv.caps = c.caps;
  for (const [id, score] of Object.entries(c.scores ?? {}))
    rv.dimensions.find((d) => d.id === id).score = score;
  const file = path.join(tmp, "gate-review.json");
  fs.writeFileSync(file, JSON.stringify(rv));
  return Q.gate(file, { chapters: c.chapters ?? [], mode });
}

test("classify: evaluator findings without a kind do not accumulate", () => {
  const notes = [1, 2, 3, 4].map((i) => ({ t: 40 + i, scene: "s9", problem: `note ${i}` }));
  const r = Q.classify(notes, { duration: 120 });
  assert.ok(
    r.findings.every((f) => !/findings in/.test(f.why)),
    JSON.stringify(r.findings),
  );
  const kinds = [1, 2, 3].map((i) => ({ t: 40 + i, scene: "s9", kind: "static" }));
  const k = Q.classify(kinds, { duration: 120 });
  assert.match(k.findings[2].why, /3 static findings in s9/);
});

for (const c of GATE.cases)
  test(`gate: ${c.name}`, { skip: !hasFfmpeg }, () => {
    const r = gateCase(c);
    const e = c.expect;
    assert.equal(
      r.verdict,
      e.verdict,
      JSON.stringify({ problems: r.problems, p1: r.p1, p2: r.p2 }),
    );
    assert.equal(r.pass, e.verdict !== "FAIL");
    for (const k of ["p0", "p1", "p2"]) if (e[k] != null) assert.equal(r[k].length, e[k], k);
    if (e.overCap) assert.ok(r.p2OverCap && r.p1.every((f) => /cap/.test(f.why)));
    if (e.strict) assert.equal(gateCase(c, "strict").verdict, e.strict);
    if (e.legacy) assert.equal(gateCase(c, "legacy").verdict, e.legacy);
  });

test(
  "scene QC applies the same severity: DTD_QC_GATE=strict blocks a camera-only note",
  { skip: !hasFfmpeg },
  () => {
    const proj = fixtureProject();
    const film = F.makeSceneFixture("slow-pan-blur", path.join(fxDir, "pan-strict.mp4"));
    assert.equal(Q.sceneQc(proj, "fx", { video: film, framing: false }).verdict, "PASS-WITH-NOTES");
    process.env.DTD_QC_GATE = "strict";
    try {
      assert.equal(Q.sceneQc(proj, "fx", { video: film, framing: false }).verdict, "FAIL");
    } finally {
      delete process.env.DTD_QC_GATE;
    }
  },
);

test(
  "gate --project folds in the licence ledger, reuse and similarity checks",
  { skip: !hasFfmpeg },
  async () => {
    const proj = fs.mkdtempSync(path.join(os.tmpdir(), "cqc-proj-"));
    fs.mkdirSync(path.join(proj, "assets", "footage"), { recursive: true });
    fs.writeFileSync(path.join(proj, "assets", "footage", "clip.mp4"), "not really a clip");
    fs.writeFileSync(
      path.join(proj, "index.html"),
      '<div id="root" data-composition-id="root" data-start="0" data-duration="1"><video class="clip" src="assets/footage/clip.mp4" data-start="0" data-duration="1"></video></div>',
    );
    const pc = await Q.projectFindings(proj, null, { env: {} });
    const lic = pc.findings.filter((f) => f.kind === "licence");
    assert.equal(lic.length, 1, JSON.stringify(pc));
    assert.equal(lic[0].severity, "P0");
    assert.ok(pc.findings.every((f) => f.severity !== "note"));
    // a review that passes on its own fails once the unlicensed clip is folded in
    const pass = GATE.cases.find((c) => c.expect.verdict === "PASS");
    assert.ok(pass, "gate-cases.json has a PASS case");
    assert.equal(gateCase(pass).verdict, "PASS");
    const rvFile = path.join(tmp, "gate-review.json");
    const r = Q.gate(rvFile, { extra: pc.findings });
    assert.equal(r.verdict, "FAIL");
    assert.ok(r.p0.some((f) => f.kind === "licence"));
    // review.json itself is not rewritten with project findings
    assert.ok(
      !JSON.parse(fs.readFileSync(rvFile, "utf8")).findings.some((f) => f.kind === "licence"),
    );
    // legacy mode skips the project checks entirely
    assert.equal(
      (await Q.projectFindings(proj, null, { env: { DTD_QC_GATE: "legacy" } })).findings.length,
      0,
    );
  },
);

test("evaluator findings without a kind: P0 kinds and stated durations are read from the text", () => {
  assert.equal(
    Q.inferKind("the two line labels run off the right edge: 'oxygen (mod'"),
    "clipped-text",
  );
  assert.equal(Q.inferKind("the card drifts out of frame during the payoff"), "off-frame");
  assert.equal(Q.inferKind("the kneeling Dispatcher plate is off-model"), "off-model");
  assert.equal(
    Q.inferKind("Narration says 'two and a half meters' while the caption says '2.6 m'"),
    "factual",
  );
  assert.equal(Q.inferKind("end title contrast is low on pale fog"), null);
  assert.equal(Q.statedSeconds("holds one smiling pose for about four seconds"), 4);
  assert.equal(Q.statedSeconds("from about 616 s to the cut"), null);
  const r = Q.classify(
    [
      { t: 250, scene: "s22", severity: "P2", problem: "labels run off the right edge" },
      { t: 429, scene: "s36", severity: "P2", problem: "one pose for about four seconds" },
    ],
    { duration: 650 },
  );
  assert.deepEqual(
    r.findings.map((f) => f.level),
    ["P0", "P1"],
  );
});

test(
  "scene QC shares the film's P2 budget: notes elsewhere can use it up",
  { skip: !hasFfmpeg },
  () => {
    const proj = fixtureProject();
    const out = fs.mkdtempSync(path.join(os.tmpdir(), "cqc-budget-"));
    const film = F.makeSceneFixture("slow-pan-blur", path.join(fxDir, "pan-budget.mp4"));
    const alone = Q.sceneQc(proj, "fx", { video: film, framing: false, out });
    assert.equal(alone.verdict, "PASS-WITH-NOTES");
    assert.ok(alone.p2Seconds > 0 && alone.p2Budget.cap === 12);
    fs.writeFileSync(path.join(out, "other.json"), JSON.stringify({ p2Seconds: 11.9 }));
    const shared = Q.sceneQc(proj, "fx", { video: film, framing: false, out });
    assert.equal(shared.verdict, "FAIL");
    assert.match(shared.findings.find((f) => f.level === "P1").why, /P2 budget is used up/);
  },
);
