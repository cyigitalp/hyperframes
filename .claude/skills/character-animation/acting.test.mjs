import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as R from "./rig-frame.js";
import * as A from "./acting.js";
import { pip } from "./characters/pip.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const probe = () =>
  JSON.parse(fs.readFileSync(path.join(HERE, "characters/probe/probe.rig.json"), "utf8"));

const SCRIPT = [
  { action: "enter", start: 0.2, from: "left" },
  { action: "react-surprise", start: 2, dir: 1 },
  { action: "point-and-explain", start: 3.8, dir: 1 },
  { action: "scale-compare", start: 6.5 },
  { action: "thinking", start: 9 },
  { action: "exit", start: 11.6, dir: 1 },
  { action: "idle-breath", start: 0, end: 13 },
  { action: "eyes", start: 0, end: 13, seed: 5 },
];
const perform = (spec) =>
  A.act(R.createRig(spec, { place: { x: 400, y: 680, scale: 0.6 } }), SCRIPT).follow(
    "antenna",
    "head",
  );
const EXPRESSION_MOUTHS = new Set(["rest", "smile", "laugh", "surprise", "frown", "think"]);

test("acting is a pure function of time on a cut-out rig", () => {
  const times = [0, 0.5, 1.3, 2.15, 4.4, 7.1, 9.9, 12.2];
  const a = times.map((t) => JSON.stringify(perform(probe()).matrices(t)));
  const b = [...times]
    .reverse()
    .map((t) => JSON.stringify(perform(probe()).matrices(t)))
    .reverse();
  assert.deepEqual(a, b);
});

test("enter: off stage before start, stepping in with independent parts, on its mark after", () => {
  const rig = perform(probe());
  assert.equal(rig.travel(0).x, -520, "waits off stage");
  assert.ok(rig.travel(0.7).x < -50 && rig.travel(0.7).x > -520, "moving in");
  assert.ok(Math.abs(rig.travel(1.8).x) < 1e-6, "lands on its place");
  const moving = (t) =>
    Object.entries(rig.pose(t))
      .filter(([, c]) => Math.abs(c.r) > 0.8 || Math.abs(c.y) > 0.8)
      .map(([id]) => id);
  const mid = [...new Set([0.5, 0.65, 0.8].flatMap(moving))];
  for (const id of ["torso", "upperArmL", "upperArmR"]) assert.ok(mid.includes(id), id);
  assert.ok(
    mid.some((id) => id.startsWith("thigh")),
    `a leg steps: ${mid.join(",")}`,
  );
  // overlap: the upper body keeps going after the travel stops, then settles
  assert.ok(Math.abs(rig.pose(1.62).torso.r) > 1, "torso carries on past the stop");
  assert.ok(Math.abs(rig.pose(2.0).torso.r) < Math.abs(rig.pose(1.62).torso.r));
});

test("exit leaves and stays off stage", () => {
  const rig = perform(probe());
  assert.ok(Math.abs(rig.travel(11.7).x) < 1, "anticipation before moving");
  assert.ok(Math.abs(rig.travel(14).x - 560) < 1e-6);
});

test("react-surprise anticipates (dip) before the jolt and pops the face", () => {
  const rig = perform(probe());
  const dip = rig.pose(2.1).body.y;
  const up = rig.pose(2.24).body.y;
  assert.ok(dip > 0, `dip ${dip}`);
  assert.ok(up < -5, `jolt ${up}`);
  const p = rig.pose(2.3);
  assert.equal(p.mouth.v, "surprise");
  assert.equal(p.eyeL.v, "wide");
  assert.ok(p.browL.y < -8);
  // overlap: forearm lags the upper arm on the way out
  const f = (t) => rig.pose(t);
  const upFrac = (t) => f(t).upperArmL.r / 38;
  const foFrac = (t) => f(t).foreArmL.r / 30;
  assert.ok(upFrac(2.2) > foFrac(2.2), "forearm arrives late");
});

test("point-and-explain points with the arm on the target side and the point hand", () => {
  const rig = perform(probe());
  const p = rig.pose(4.9);
  assert.ok(p.upperArmR.r < -70, `arm up ${p.upperArmR.r}`);
  assert.equal(p.handR.v, "point");
  assert.ok(rig.pose(3.9).upperArmR.r > 0, "anticipation: the arm pulls back first");
});

test("scale-compare spreads then squeezes the hands", () => {
  const rig = perform(probe());
  const wide = rig.pose(7.2).upperArmL.r;
  const narrow = rig.pose(8.1).upperArmL.r;
  assert.ok(wide > narrow + 25, `${wide} vs ${narrow}`);
});

test("thinking brings the hand to the chin", () => {
  const rig = perform(probe());
  const t = 10.2;
  const inv = R.M.inv(rig.rootMatrix(t));
  const wrist = R.M.apply(inv, rig.pointOn(t, "handR"));
  const neck = rig.parts.get("head").pivot;
  assert.ok(Math.hypot(wrist[0] - neck[0], wrist[1] - (neck[1] - 14)) < 25, wrist.join(","));
  assert.equal(rig.pose(t).mouth.v, "think");
});

test("silent: mouths only ever show expression shapes; talk is refused", () => {
  const rig = perform(probe());
  for (let t = 0; t < 13.5; t += 0.05) {
    const v = rig.pose(t).mouth.v;
    if (v != null) assert.ok(EXPRESSION_MOUTHS.has(v), `t=${t} mouth ${v}`);
  }
  assert.throws(() => A.act(rig, [{ action: "talk", words: [] }]), /silent/);
  assert.throws(() => A.act(rig, [{ action: "moonwalk" }]), /unknown action/);
});

test("blinks close image eyes (closed variant) and hide the pupils", () => {
  const rig = R.createRig(probe()).add(A.blinkAt({ times: [1] }));
  const p = rig.pose(1.06);
  assert.equal(p.eyeL.v, "closed");
  assert.equal(p.pupilR.o, 0);
  assert.equal(rig.pose(1.5).eyeL.v, null);
  const e = A.eyes({ start: 0, end: 20, seed: 2 });
  assert.ok(e[0].times.length >= 4, "natural blinks over 20 s");
});

test("idle breath stays subtle", () => {
  const rig = R.createRig(probe()).add(A.idleBreath({ start: 0, end: 10 }));
  for (let t = 0; t < 10; t += 0.1) {
    const p = rig.pose(t);
    assert.ok(Math.abs(p.torso.sy - 1) < 0.015);
    assert.ok(Math.abs(p.head.y) < 2 && Math.abs(p.body.x) < 2);
  }
});

test("timing and intensity overrides", () => {
  const slow = A.reactSurprise({ start: 0 });
  const fast = A.reactSurprise({ start: 0, speed: 2 });
  assert.ok(fast[0].end < slow[0].end);
  const r1 = R.createRig(probe()).add(A.pointAndExplain({ start: 0, intensity: 0.5 }));
  const r2 = R.createRig(probe()).add(A.pointAndExplain({ start: 0 }));
  assert.ok(Math.abs(r1.pose(1).upperArmR.r) < Math.abs(r2.pose(1).upperArmR.r));
});

test("the same actions perform on Pip (vector rig, lids and mouth fallbacks)", () => {
  const rig = perform(pip());
  assert.equal(rig.pose(2.3).mouth.v, "round", "surprise falls back to Pip's round mouth");
  assert.equal(rig.pose(10.2).mouth.v, "smirk", "think falls back to smirk");
  const blinkT = A.eyes({ start: 0, end: 13, seed: 5 })[0].times[0];
  assert.ok(rig.pose(blinkT + 0.06).lidL.sy > 0.8, "Pip blinks with lids");
  assert.ok(Math.abs(rig.travel(1.8).x) < 1e-6);
});

test("strikePose: library pose with anticipation, overshoot and joint-by-joint overlap", () => {
  const library = {
    format: A.POSE_FORMAT,
    poses: { wave: { upperArmL: { r: 120 }, foreArmL: { r: 30 }, handL: { r: 10, v: "point" } } },
  };
  const rig = R.createRig(probe()).add(A.strikePose({ start: 0, pose: "wave", library, hold: 1 }));
  assert.ok(rig.pose(0.1).upperArmL.r < 0, "anticipation moves the other way first");
  const t = 0.3;
  assert.ok(rig.pose(t).upperArmL.r / 120 > rig.pose(t).foreArmL.r / 30, "the elbow follows late");
  const held = rig.pose(1.2);
  assert.ok(Math.abs(held.upperArmL.r - 120) < 1e-6);
  assert.equal(held.handL.v, "point");
  assert.ok(Math.abs(rig.pose(3).upperArmL.r) < 1e-6, "released");
  assert.throws(() => A.strikePose({ pose: "nope", library }), /unknown pose/);
});

test("Probe's example pose library strikes every pose", () => {
  const library = JSON.parse(
    fs.readFileSync(path.join(HERE, "characters/probe/poses.json"), "utf8"),
  );
  assert.equal(library.format, A.POSE_FORMAT);
  for (const name of Object.keys(library.poses)) {
    const rig = R.createRig(probe()).add(A.strikePose({ start: 0, pose: name, library }));
    for (const [role, ch] of Object.entries(library.poses[name]))
      for (const [c, v] of Object.entries(ch))
        if (c === "v") assert.equal(rig.pose(1)[role].v, v, `${name} ${role}.v`);
        else if (c === "r")
          assert.ok(Math.abs(rig.pose(1)[role].r - v) < 1e-6, `${name} ${role}.r`);
  }
});
