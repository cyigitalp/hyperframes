import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  phash,
  hamming,
  sceneSimilarity,
  compare,
  sampleTimes,
  clampScenes,
  analyze,
  scenesFromProject,
} from "./similar.mjs";

const frame = (fn) => Uint8Array.from({ length: 1024 }, (_, i) => fn(i % 32, Math.floor(i / 32)));
const gradient = frame((x) => x * 8);
const texture = frame((x, y) => 120 + 60 * Math.sin(x / 3) + 40 * Math.cos(y / 5) + ((x * y) % 17));
const circle = frame((x, y) => ((x - 16) ** 2 + (y - 16) ** 2 < 80 ? 240 : 10));

test("pHash: identical frames match, a brightness shift barely moves it, different structure does", () => {
  assert.equal(hamming(phash(texture), phash(texture)), 0);
  const brighter = texture.map((v) => Math.min(255, v + 20));
  assert.ok(hamming(phash(texture), phash(brighter)) <= 2);
  assert.ok(hamming(phash(texture), phash(circle)) > 16);
  assert.ok(hamming(phash(gradient), phash(circle)) > 16);
});

test("scene pairs over the threshold are P1, unless both declare the same motif", () => {
  const scenes = [
    { id: "a", start: 0, end: 4 },
    { id: "b", start: 4, end: 8 },
    { id: "c", start: 8, end: 12 },
  ];
  const hashes = new Map([
    ["a", [phash(texture), phash(circle)]],
    ["b", [phash(gradient)]],
    ["c", [phash(circle), phash(texture)]],
  ]);
  assert.equal(sceneSimilarity(hashes.get("a"), hashes.get("c")), 1);
  const r = compare(scenes, hashes);
  assert.equal(r.findings.length, 1);
  assert.equal(r.findings[0].severity, "P1");
  assert.equal(r.findings[0].scene, "c");
  assert.equal(r.findings[0].kind, "similar");
  assert.equal(r.pairs[0].a, "a");
  scenes[0].motif = scenes[2].motif = "the returning jar";
  const m = compare(scenes, hashes);
  assert.equal(m.findings[0].severity, "P2");
  assert.equal(m.findings[0].status, "accepted");
  assert.equal(
    compare(
      scenes.map(({ motif: _motif, ...s }) => s),
      hashes,
      { mode: "warn" },
    ).findings[0].severity,
    "P2",
  );
});

test("samples skip the scene edges", () => {
  assert.deepEqual(sampleTimes(0, 10, 3), [1.2, 5, 8.8]);
  assert.deepEqual(sampleTimes(2, 4, 1), [3]);
});

test(
  "end to end on an ffmpeg test film: a repeated shot is flagged, different shots are not",
  { skip: spawnSync("ffmpeg", ["-version"]).status !== 0 },
  () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "similar-"));
    const film = path.join(dir, "film.mp4");
    const src = (s) => ["-f", "lavfi", "-t", "2", "-i", s];
    const r = spawnSync("ffmpeg", [
      "-v",
      "error",
      "-y",
      ...src("testsrc2=size=320x180:rate=10"),
      ...src("mandelbrot=size=320x180:rate=10"),
      ...src("testsrc2=size=320x180:rate=10"),
      "-filter_complex",
      "[0:v][1:v][2:v]concat=n=3:v=1:a=0",
      film,
    ]);
    assert.equal(r.status, 0, String(r.stderr));
    fs.writeFileSync(
      path.join(dir, "index.html"),
      ["a", "b", "c"]
        .map(
          (id, i) =>
            `<div data-composition-id="${id}" data-composition-src="compositions/${id}.html" data-start="${i * 2}" data-duration="2"></div>`,
        )
        .join("\n"),
    );
    const scenes = scenesFromProject(dir);
    assert.equal(scenes.length, 3);
    const out = analyze(film, scenes, { per: 3, mode: "error" });
    const flagged = out.findings.map((f) => `${f.scene}`);
    assert.deepEqual(flagged, ["c"]);
    assert.ok(out.pairs.find((p) => p.a === "a" && p.b === "b").similarity < 0.93);
  },
);

test("scenes past the end of the video are cut to it or dropped", () => {
  const scenes = [
    { id: "a", start: 0, end: 10 },
    { id: "b", start: 10, end: 25 },
    { id: "c", start: 25, end: 30 },
  ];
  const r = clampScenes(scenes, 20);
  assert.deepEqual(
    r.map((s) => [s.id, s.end]),
    [
      ["a", 10],
      ["b", 19.9],
    ],
  );
  assert.equal(scenes[1].end, 25); // the caller's list is not changed
  assert.equal(clampScenes(scenes, Infinity).length, 3);
});
