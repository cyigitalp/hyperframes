import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { convert, convertFile, pngSize } from "./cutout.mjs";
import * as R from "./rig-frame.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PROBE = path.join(HERE, "characters/probe/pivots.json");

// a tiny fixture folder with one real 40x40 PNG taken from the Probe test dummy
function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cutout-"));
  const src = path.join(HERE, "characters/probe/parts/handL-open.png");
  const [w, h] = pngSize(src);
  fs.copyFileSync(src, path.join(dir, "a.png"));
  fs.copyFileSync(src, path.join(dir, "b.png"));
  const part = (name, extra = {}) => ({
    name,
    file: "a.png",
    bbox: [10, 10, w, h],
    pivot: [12, 12],
    parent: null,
    z: 1,
    ...extra,
  });
  return { dir, w, h, part };
}

test("converts the Probe slice output into a rig spec createRig accepts", () => {
  const { spec, errors, warnings } = convertFile(PROBE);
  assert.deepEqual(errors, []);
  assert.ok(
    warnings.some((w) => /antenna/.test(w)),
    "non-standard name is reported",
  );
  assert.equal(spec.parts.length, 24);
  assert.equal(spec.parts[0].id, "body", "automatic body group first");
  const torso = spec.parts.find((p) => p.id === "torso");
  assert.deepEqual(torso.pivot, [200, 392], "pivot mapped from sheet to canvas via place");
  assert.ok(torso.image.href.endsWith("parts/torso.png"));
  const mouth = spec.parts.find((p) => p.id === "mouth");
  assert.deepEqual(Object.keys(mouth.variants).sort(), [
    "frown",
    "laugh",
    "rest",
    "smile",
    "surprise",
    "think",
  ]);
  assert.equal(mouth.defaultVariant, "rest");
  assert.equal(spec.parts.find((p) => p.id === "hips").parent, "body");
  const rig = R.createRig(spec);
  const art = rig.parts.get("torso").art;
  assert.equal(art.fit, "none");
  assert.equal(typeof art.width, "number");
  assert.ok(rig.parts.get("mouth").variants.smile.href.endsWith("mouth-smile.png"));
  // the committed rig spec is the converter's output
  const committed = JSON.parse(
    fs.readFileSync(path.join(HERE, "characters/probe/probe.rig.json"), "utf8"),
  );
  assert.deepEqual(committed, JSON.parse(JSON.stringify(spec)));
});

test("href base rewrites image paths", () => {
  const { spec } = convertFile(PROBE, { hrefBase: "kit/probe/v1" });
  assert.equal(spec.parts.find((p) => p.id === "head").image.href, "kit/probe/v1/head.png");
});

test("missing files, wrong sizes and missing bboxes are errors", () => {
  const { dir, w, h, part } = fixture();
  const { errors } = convert(
    {
      ground: [0, 0],
      parts: [
        part("torso"),
        part("head", { file: "nope.png", parent: "torso" }),
        part("hips", { bbox: [0, 0, w + 3, h] }),
        part("mouth", { bbox: null, parent: "head" }),
      ],
    },
    { dir },
  );
  assert.ok(
    errors.some((e) => /missing file nope\.png/.test(e)),
    errors.join("\n"),
  );
  assert.ok(
    errors.some((e) => /hips.*is \d+x\d+ but its bbox/.test(e)),
    errors.join("\n"),
  );
  assert.ok(
    errors.some((e) => /mouth.*bbox/.test(e)),
    errors.join("\n"),
  );
});

test("unknown parents and cycles are errors; createRig refuses a cycle too", () => {
  const { dir, part } = fixture();
  const { spec, errors } = convert(
    {
      ground: [0, 0],
      parts: [
        part("torso", { parent: "pelvis" }),
        part("head", { parent: "handL" }),
        part("handL", { parent: "foreArmL" }),
        part("foreArmL", { parent: "head" }),
      ],
    },
    { dir },
  );
  assert.equal(spec, null);
  assert.ok(errors.some((e) => /torso: unknown parent pelvis/.test(e)));
  assert.equal(errors.filter((e) => /parent cycle/.test(e)).length, 1, errors.join("\n"));
  assert.throws(
    () =>
      R.createRig({
        size: [10, 10],
        parts: [
          { id: "a", parent: "b", pivot: [0, 0] },
          { id: "b", parent: "a", pivot: [0, 0] },
        ],
      }),
    /cycle/,
  );
});

test("pivots outside their part are errors, within the slack they pass", () => {
  const { dir, w, part } = fixture();
  const bad = convert(
    { ground: [0, 0], parts: [part("torso", { pivot: [10 + w + 20, 12] })] },
    { dir },
  );
  assert.ok(
    bad.errors.some((e) => /pivot .* outside the part/.test(e)),
    bad.errors.join("\n"),
  );
  const edge = convert(
    { ground: [0, 0], parts: [part("torso", { pivot: [10 + w + 3, 12] })] },
    { dir },
  );
  assert.deepEqual(edge.errors, []);
});

test("variants group under one part; duplicates are errors; place maps to canvas", () => {
  const { dir, part } = fixture();
  const ok = convert(
    {
      ground: [100, 200],
      parts: [
        part("eyeL", { variant: "open", place: [50, 60] }),
        part("eyeL", { variant: "closed", file: "b.png", place: [50, 60] }),
      ],
    },
    { dir },
  );
  assert.deepEqual(ok.errors, []);
  const eye = ok.spec.parts.find((p) => p.id === "eyeL");
  assert.deepEqual(eye.pivot, [52, 62]);
  assert.deepEqual(eye.variants.closed.box.slice(0, 2), [50, 60]);
  assert.equal(eye.defaultVariant, "open");
  assert.equal(eye.image, undefined);
  const dup = convert({ ground: [0, 0], parts: [part("torso"), part("torso")] }, { dir });
  assert.ok(dup.errors.some((e) => /duplicate part/.test(e)));
});
