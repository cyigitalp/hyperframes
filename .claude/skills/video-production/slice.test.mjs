import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { sliceHtml, masterAudio, makeSlice } from "./slice.mjs";

const scene = (id, s, d) =>
  `  <div id="${id}" data-composition-id="${id}" data-composition-src="compositions/${id}.html" data-start="${s}" data-duration="${d}" data-track-index="1"></div>\n`;
const page = (audio) =>
  `<html><body>\n<div id="root" data-composition-id="main" data-start="0" data-duration="30" data-width="1920" data-height="1080">\n` +
  scene("s01", 0, 10) +
  scene("s02", 10, 10) +
  scene("s03", 20, 10) +
  audio +
  `</div>\n</body></html>\n`;
const MIX = `  <audio id="mix" src="assets/audio/mix.m4a" data-start="0" data-duration="30" data-track-index="0" data-volume="1"></audio>\n`;

test("a slice keeps only the scenes near the range, and no audio", () => {
  const r = sliceHtml(page(MIX), 12, 18);
  assert.deepEqual(r.kept, ["s02"]);
  assert.ok(!r.html.includes("<audio"));
  assert.ok(r.html.includes('data-composition-id="main"'));
  assert.deepEqual(sliceHtml(page(MIX), 10, 20).kept, ["s01", "s02", "s03"]); // neighbours within 0.5 s
});

test("master audio: one full-length mix only", () => {
  assert.equal(masterAudio(page(MIX)), "assets/audio/mix.m4a");
  assert.equal(masterAudio(page("")), null);
  assert.equal(masterAudio(page(MIX + MIX.replace('id="mix"', 'id="sfx"'))), null);
  assert.equal(masterAudio(page(MIX.replace('data-volume="1"', 'data-volume="0.5"'))), null);
});

test("makeSlice hard-links the project and never writes the source index.html", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "slice-"));
  const src = path.join(dir, "ep");
  fs.mkdirSync(path.join(src, "assets"), { recursive: true });
  fs.mkdirSync(path.join(src, "renders"));
  fs.writeFileSync(path.join(src, "index.html"), page(MIX));
  fs.writeFileSync(path.join(src, "assets", "a.png"), "x");
  fs.writeFileSync(path.join(src, "renders", "final.mp4"), "x");
  const dst = path.join(dir, "sl");
  assert.deepEqual(makeSlice(src, dst, 0, 5), ["s01"]);
  assert.equal(fs.readFileSync(path.join(src, "index.html"), "utf8"), page(MIX));
  assert.equal(fs.statSync(path.join(src, "index.html")).nlink, 1);
  assert.equal(
    fs.statSync(path.join(dst, "assets", "a.png")).ino,
    fs.statSync(path.join(src, "assets", "a.png")).ino,
  );
  assert.ok(!fs.existsSync(path.join(dst, "renders")));
  fs.rmSync(dir, { recursive: true, force: true });
});
