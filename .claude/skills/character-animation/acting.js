// acting.js: named acting actions for any rig-frame rig (vector or cut-out)
// with the standard part names (body, hips, torso, head, eyeL/R, pupilL/R,
// lidL/R, browL/R, mouth, upperArm/foreArm/handL/R, thigh/shin/footL/R).
// Each action returns rig-frame clips with anticipation, overlap (parts
// arrive at different times), settle (damped overshoot) and secondary motion,
// so a scene calls an action and tunes timing instead of writing tweens.
//
// SILENT BY DESIGN: there is no talk, lip-sync or speaking-mouth cycle here.
// Mouths change only as expressions (rest, smile, laugh, surprise, frown,
// think), resolved against the variants the rig actually has.
//
//   import * as R from "./rig-frame.js";
//   import * as A from "./acting.js";
//   const rig = R.createRig(spec, { place: { x: 640, y: 680, scale: 0.6 } });
//   A.act(rig, [
//     { action: "enter", start: 0, from: "left" },
//     { action: "react-surprise", start: 2, dir: 1 },
//     { action: "idle-breath", start: 0, end: 12 },
//     { action: "eyes", start: 0, end: 12, seed: 3 },
//   ]);
//
// Common options: start (s), speed (1 = default timing, 1.5 = 50% faster),
// intensity (0..1.5), dir (+1 right, -1 left on screen), hold (s).

import { EASE, curve, seeded, blink as rigBlink, reach } from "./rig-frame.js";

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const TAU = Math.PI * 2;

/** Damped overshoot after an arrival at time 0: 0 before, decays to 0. */
export function settle(u, amp, freq = 2.6, damping = 0.32) {
  if (u <= 0) return 0;
  return amp * Math.exp(-damping * TAU * freq * u) * Math.sin(TAU * freq * u);
}

// expression mouth fallbacks (first variant the rig has wins)
const MOUTHS = {
  rest: ["rest", "neutral", "mbp"],
  smile: ["smile", "happy", "rest"],
  laugh: ["laugh", "open", "smile", "rest"],
  surprise: ["surprise", "round", "open", "rest"],
  frown: ["frown", "sad", "rest"],
  think: ["think", "smirk", "rest"],
  worried: ["worried", "wide", "frown", "rest"],
};
const EYES = {
  open: ["open"],
  wide: ["wide", "open"],
  closed: ["closed"],
  happy: ["happy", "open"],
};

/** Name of the variant `want` resolves to on a part role, or undefined. */
export function variantFor(rig, role, want, table = MOUTHS) {
  const id = rig.part(role);
  const vars = id && rig.parts.get(id).variants;
  if (!vars) return undefined;
  for (const n of table[want] ?? [want]) if (vars[n]) return n;
  return undefined;
}
const mouthV = (rig, want) => {
  const v = variantFor(rig, "mouth", want);
  return v ? { v } : {};
};
const eyeV = (rig, role, want) => {
  const v = variantFor(rig, role, want, EYES);
  return v ? { v } : {};
};
const hasEyeVariant = (rig, want) => variantFor(rig, "eyeL", want, EYES) === want;
const armSide = (s) => (s === "L" ? 1 : -1); // rotation sign that lifts that arm outward

// ---- eyes -------------------------------------------------------------------

function blinkCurve(times, tt, dur) {
  let c = 0;
  for (const b of times) {
    const p = (tt - b) / dur;
    if (p >= 0 && p <= 1)
      c = Math.max(c, p < 0.4 ? EASE.in(p / 0.4) : 1 - EASE.out((p - 0.4) / 0.6));
  }
  return c;
}

/** Blinks at given times on both kinds of eyes: lids (sy) and open/closed variants. */
export function blinkAt({ times = [], dur = 0.16 } = {}) {
  const ts = [...times].sort((a, b) => a - b);
  const start = ts.length ? ts[0] : 0;
  return {
    kind: "blink",
    start,
    end: ts.length ? ts[ts.length - 1] + dur : 0,
    fade: 0,
    priority: 3,
    times: ts,
    fn(_u, rig, tt) {
      const c = blinkCurve(ts, tt, dur);
      const out = { lidL: { sy: 1 + c * 60 }, lidR: { sy: 1 + c * 60 } };
      if (c > 0 && hasEyeVariant(rig, "closed")) {
        // image eyes: squeeze the open eye, then swap to the closed drawing
        for (const s of ["L", "R"]) {
          out[`eye${s}`] = c >= 0.6 ? { v: "closed" } : { sy: 1 - 0.45 * (c / 0.6) };
          if (c >= 0.6) out[`pupil${s}`] = { o: 0 };
        }
      }
      return out;
    },
  };
}

/**
 * Eye life for a whole shot: seeded natural blinks (rig-frame's timing,
 * ~every 2-5 s, sometimes a double) plus small saccades: the pupils jump a
 * little (60 ms) and hold, so the eyes never freeze. `at` forces blinks
 * (e.g. on a cut or right before a big turn).
 */
export function eyes({ start = 0, end = 10, seed = 1, at = [], darts = true, rate = 0.3 } = {}) {
  const times = rigBlink({ start, end, seed, at, rate }).times;
  const clips = [{ ...blinkAt({ times }), start, end: end + 0.2 }];
  if (darts) {
    const rnd = seeded(seed * 7919 + 1);
    const jumps = [];
    let t = start + 0.6 + rnd() * 0.8;
    while (t < end) {
      jumps.push([t, (rnd() * 2 - 1) * 0.3, (rnd() * 2 - 1) * 0.18]);
      t += 0.9 + rnd() * 1.8;
    }
    clips.push({
      kind: "saccade",
      start,
      end,
      fade: 0.1,
      fn(_u, rig, tt) {
        let x = 0;
        let y = 0;
        for (const [jt, jx, jy] of jumps) {
          if (tt < jt) break;
          const p = EASE.out(clamp((tt - jt) / 0.06, 0, 1));
          x = x + (jx - x) * p;
          y = y + (jy - y) * p;
        }
        const R = rig.ranges.pupil;
        return { pupilL: { x: x * R, y: y * R }, pupilR: { x: x * R, y: y * R } };
      },
    });
  }
  return clips;
}

// ---- expressions (silent) ----------------------------------------------------

export const EXPRESSIONS = {
  neutral: { mouth: "rest" },
  happy: { mouth: "smile", browL: { y: -5 }, browR: { y: -5 }, head: { r: -2 } },
  laugh: {
    mouth: "laugh",
    eyes: "happy",
    browL: { y: -8 },
    browR: { y: -8 },
    head: { r: -3, y: -3 },
  },
  surprise: {
    mouth: "surprise",
    eyes: "wide",
    browL: { y: -14 },
    browR: { y: -14 },
    pupilL: { s: 0.8 },
    pupilR: { s: 0.8 },
  },
  thinking: { mouth: "think", browL: { y: -9, r: -5 }, browR: { y: 2 }, head: { r: 4 } },
  worried: { mouth: "worried", browL: { r: 10, y: -5 }, browR: { r: -10, y: -5 } },
  sad: { mouth: "frown", browL: { r: 12 }, browR: { r: -12 }, head: { y: 6, r: 3 } },
};

/** Face expression held until `end` or the next one (channel "expression"). */
export function emote({
  start = 0,
  emotion = "neutral",
  end = Infinity,
  fade = 0.2,
  intensity = 1,
} = {}) {
  const e = EXPRESSIONS[emotion];
  if (!e)
    throw new Error(`unknown emotion ${emotion} (have ${Object.keys(EXPRESSIONS).join(", ")})`);
  return {
    kind: "expression",
    channel: "expression",
    start,
    end,
    fade,
    priority: 1,
    fn(_u, rig) {
      const out = {};
      for (const [k, ch] of Object.entries(e)) {
        if (k === "mouth") out.mouth = mouthV(rig, ch);
        else if (k === "eyes") {
          out.eyeL = eyeV(rig, "eyeL", ch);
          out.eyeR = eyeV(rig, "eyeR", ch);
        } else {
          out[k] = {};
          for (const [c, v] of Object.entries(ch))
            out[k][c] =
              c === "s" || c === "sx" || c === "sy" ? 1 + (v - 1) * intensity : v * intensity;
        }
      }
      return out;
    },
  };
}

// ---- locomotion: enter and exit ---------------------------------------------

// Front-view stepping: alternate knee lifts in step with the distance covered,
// arms counter-swing, body bobs. `sp` is normalised speed 0..1.
function stepping(phase, sp, dir, k) {
  const a = Math.sin(phase);
  const liftL = Math.max(0, a) * sp;
  const liftR = Math.max(0, -a) * sp;
  return {
    thighL: { y: -16 * liftL * k, r: dir * 8 * liftL * k },
    shinL: { r: -dir * 14 * liftL * k },
    footL: { r: dir * 10 * liftL * k },
    thighR: { y: -16 * liftR * k, r: dir * 8 * liftR * k },
    shinR: { r: -dir * 14 * liftR * k },
    footR: { r: dir * 10 * liftR * k },
    bob: -7 * Math.abs(Math.cos(phase)) * sp * k,
    swing: a * sp * k,
  };
}

/**
 * Enter: the character is off stage (at -dir * distance) until `start`, steps
 * in already moving, decelerates, the upper body carries on past the stop
 * (overlap) and settles; arms trail and swing through; the eyes look where
 * it goes, then come to camera and the head follows. Ends on the rig's place.
 * `flip: true` mirrors the rig to face the travel direction while it walks
 * (only for symmetric designs; a front-view cut-out usually stays false).
 */
export function enter({
  start = 0,
  from = "left",
  distance = 520,
  dur = 1.3,
  stride = 95,
  speed = 1,
  intensity = 1,
  flip = false,
} = {}) {
  const dir = from === "right" ? -1 : 1;
  const D = dur / speed;
  const k = intensity;
  const prog = (u) => EASE.out(clamp(u / D, 0, 1)); // already moving, brakes to a stop
  const vel = (u) => (u < D ? 2 * (1 - u / D) : 0); // normalised d(prog)/d(u/D)
  return [
    {
      kind: "offstage",
      start: -1e4,
      end: start,
      fade: 0,
      travel: (u) => (u < 1e4 + start - 1e-9 ? { x: -dir * distance } : { x: 0 }),
    },
    {
      kind: "enter",
      start,
      end: start + D + 1.0,
      fade: 0.05,
      travel: (u) => ({
        x: -dir * distance * (1 - prog(u)),
        ...(flip ? { facing: u < D ? dir : 1 } : {}),
      }),
      fn(u) {
        const sp = clamp(vel(u) / 2, 0, 1);
        const phase = (Math.PI * distance * prog(u)) / stride;
        const { bob, swing, ...legs } = stepping(phase, sp, dir, k);
        const tStop = u - D;
        // lean into the motion, then the upper body pitches on past the stop
        const lean = dir * (3 * sp + settle(tStop, 7, 1.8, 0.3)) * k;
        const headLag = dir * (-2 * sp + settle(tStop - 0.07, -5, 1.8, 0.3)) * k;
        const armTrail = settle(tStop - 0.1, 14, 1.6, 0.28) * k;
        const squashAt = settle(tStop, 0.05, 2.2, 0.4) * k;
        const lookAway = curve(u, [
          [0, 1],
          [D - 0.05, 1],
          [D + 0.2, 0, "out3"],
        ]);
        const R = 7;
        const sq = Math.max(0, squashAt);
        return {
          ...legs,
          body: { y: bob + 60 * sq, sy: 1 - sq },
          torso: { r: lean },
          head: { r: headLag + dir * 2 * lookAway * k, x: dir * 3 * lookAway },
          upperArmL: { r: 14 * swing - dir * 6 * sp * k + armTrail * dir },
          upperArmR: { r: -14 * swing - dir * 6 * sp * k + armTrail * dir },
          foreArmL: {
            r: 8 * Math.max(0, swing) * k + settle(tStop - 0.16, 10, 1.6, 0.3) * dir * k,
          },
          foreArmR: {
            r: -8 * Math.max(0, -swing) * k + settle(tStop - 0.16, 10, 1.6, 0.3) * dir * k,
          },
          pupilL: { x: dir * R * 0.7 * lookAway },
          pupilR: { x: dir * R * 0.7 * lookAway },
        };
      },
    },
    blinkAt({ times: [start + D + 0.12] }),
  ];
}

/**
 * Exit: eyes look off first, a small counter-move (anticipation: weight back,
 * dip), then the character accelerates away stepping, the head lagging. It
 * stays off stage at dir * distance afterwards.
 */
export function exit({
  start = 0,
  dir = 1,
  distance = 560,
  dur = 1.2,
  stride = 95,
  speed = 1,
  intensity = 1,
  flip = false,
} = {}) {
  const A = 0.32 / speed; // look + anticipation
  const D = dur / speed;
  const k = intensity;
  const prog = (u) => EASE.in(clamp((u - A) / D, 0, 1));
  return [
    {
      kind: "exit",
      start,
      end: start + A + D,
      fade: 0.08,
      travel: (u) => ({
        x: dir * distance * prog(u),
        ...(flip && u > A ? { facing: dir } : {}),
      }),
      fn(u) {
        const x = clamp((u - A) / D, 0, 1);
        const sp = u > A ? clamp(2 * x, 0, 1) : 0;
        const phase = (Math.PI * distance * prog(u)) / stride;
        const { bob, swing, ...legs } = stepping(phase, sp, dir, k);
        const look = EASE.out3(clamp(u / 0.12, 0, 1));
        const anti = curve(u, [
          [0.06, 0],
          [A, 1, "out"],
          [A + 0.14, 0, "in"],
        ]);
        const R = 7;
        return {
          ...legs,
          pupilL: { x: dir * R * 0.8 * look },
          pupilR: { x: dir * R * 0.8 * look },
          head: { r: dir * (4 * look - 5 * sp) * k, x: dir * 4 * look },
          body: { y: bob + 8 * anti * k, sy: 1 - 0.04 * anti * k, x: -dir * 6 * anti * k },
          torso: { r: dir * (-3 * anti + 5 * sp) * k },
          upperArmL: { r: 16 * swing + dir * 8 * anti * k - dir * 8 * sp * k },
          upperArmR: { r: -16 * swing + dir * 8 * anti * k - dir * 8 * sp * k },
        };
      },
    },
    blinkAt({ times: [start + 0.02] }),
  ];
}

// ---- reactions and explaining ---------------------------------------------

/**
 * Surprise: a 3-frame dip (anticipation), a jolt up with stretch, brows and
 * eyes pop, arms flare with the forearms arriving late (overlap), the body
 * settles with a damped bounce, the eyes dart to the cause (`dir`), hold,
 * then the face relaxes into `after` (an expression name, default neutral).
 */
export function reactSurprise({
  start = 0,
  dir = 1,
  hold = 0.7,
  speed = 1,
  intensity = 1,
  after = "neutral",
} = {}) {
  const k = intensity;
  const sc = 1 / speed;
  const tUp = 0.1 * sc;
  const tPeak = 0.22 * sc;
  const tRel = tPeak + 0.25 + hold;
  const total = tRel + 0.5;
  return [
    {
      kind: "react-surprise",
      start,
      end: start + total,
      fade: 0.06,
      priority: 4,
      fn(u, rig) {
        const jolt = curve(u, [
          [0, 0],
          [tUp, -0.35, "out"],
          [tPeak, 1, "out3"],
          [tRel, 0.55, "inOut"],
          [total, 0, "inOut"],
        ]);
        const pop = curve(u, [
          [tUp, 0],
          [tPeak, 1, "back"],
          [tRel, 0.8],
          [total, 0, "inOut"],
        ]);
        const arms = curve(u - 0.04 * sc, [
          [tUp, 0],
          [tPeak + 0.04, 1, "back"],
          [tRel, 0.45, "inOut"],
          [total, 0, "inOut"],
        ]);
        const fore = curve(u - 0.1 * sc, [
          [tUp, 0],
          [tPeak + 0.06, 1, "back"],
          [tRel, 0.3, "inOut"],
          [total, 0, "inOut"],
        ]);
        const bounce = settle(u - tPeak, 1, 2.4, 0.3);
        const dart = curve(u, [
          [tPeak, 0],
          [tPeak + 0.08, 1, "out3"],
          [tRel, 1],
          [total, 0, "inOut"],
        ]);
        const R = rig.ranges.pupil;
        const wide = pop > 0.4 && u < tRel + 0.15;
        return {
          body: {
            y: (-14 * Math.max(0, jolt) + 10 * Math.max(0, -jolt) + 4 * bounce) * k,
            sy: 1 + (0.07 * Math.max(0, jolt) - 0.06 * Math.max(0, -jolt) - 0.02 * bounce) * k,
          },
          torso: { r: -dir * 4 * jolt * k },
          head: { r: -dir * 6 * jolt * k + dir * 2 * bounce, y: -6 * jolt * k },
          browL: { y: -15 * pop * k },
          browR: { y: -15 * pop * k },
          eyeL: { s: 1 + 0.12 * pop * k, ...(wide ? eyeV(rig, "eyeL", "wide") : {}) },
          eyeR: { s: 1 + 0.12 * pop * k, ...(wide ? eyeV(rig, "eyeR", "wide") : {}) },
          pupilL: { s: 1 - 0.2 * pop, x: dir * R * 0.8 * dart },
          pupilR: { s: 1 - 0.2 * pop, x: dir * R * 0.8 * dart },
          mouth: pop > 0.3 && u < tRel + 0.2 ? mouthV(rig, "surprise") : {},
          upperArmL: { r: 38 * arms * k },
          upperArmR: { r: -38 * arms * k },
          foreArmL: { r: 30 * fore * k },
          foreArmR: { r: -30 * fore * k },
          handL: { r: 15 * settle(u - tPeak - 0.12, 1, 2.6, 0.3) },
          handR: { r: -15 * settle(u - tPeak - 0.12, 1, 2.6, 0.3) },
        };
      },
    },
    emote({ start: start + tRel + 0.1, emotion: after, fade: 0.3 }),
  ];
}

/**
 * Point and explain (silent): eyes find the target first, the arm pulls back
 * (anticipation) and strikes out with an overshoot, the forearm and hand
 * arriving late; while holding, each `beats` time gives a small hand chop, a
 * nod and a brow lift, and the eyes glance from the target to the camera and
 * back (explaining to the viewer). The arm returns with a small follow-through.
 * `dir` is where the thing is; `side` defaults to the arm on that side.
 */
export function pointAndExplain({
  start = 0,
  dir = 1,
  side,
  hold = 1.6,
  beats,
  height = 0,
  speed = 1,
  intensity = 1,
} = {}) {
  const sd = side ?? (dir > 0 ? "R" : "L");
  const s = armSide(sd);
  const k = intensity;
  const sc = 1 / speed;
  const tAnt = 0.16 * sc;
  const tHit = 0.34 * sc;
  const tBack = tHit + hold;
  const total = tBack + 0.45 * sc;
  const bts = (beats ?? [0.35, 0.85, 1.35].filter((b) => b < hold - 0.2)).map((b) => tHit + b);
  const angle = 84 + height * 30; // >0 points higher
  return {
    kind: "point-and-explain",
    start,
    end: start + total,
    priority: 2, // its mouth and hand shapes beat a held expression
    fade: 0.06,
    fn(u, rig) {
      const arm = curve(u, [
        [0, 0],
        [tAnt, -0.16, "out"],
        [tHit, 1, "back"],
        [tBack, 1],
        [total, 0, "inOut"],
      ]);
      const fore = curve(u - 0.05 * sc, [
        [0, 0],
        [tAnt, 0.25, "out"],
        [tHit + 0.05, 0, "back"],
        [tBack, 0],
        [total - 0.1, 0.2, "inOut"],
        [total, 0, "inOut"],
      ]);
      const follow = settle(u - total + 0.05, -6, 2.2, 0.35);
      let chop = 0;
      for (const b of bts) chop += Math.max(0, Math.sin(Math.PI * clamp((u - b) / 0.22, 0, 1)));
      const engage = curve(u, [
        [0, 0],
        [tHit, 1, "out3"],
        [tBack, 1],
        [total, 0, "inOut"],
      ]);
      // eyes: target, then camera at mid-hold, then target again
      const mid = tHit + hold * 0.5;
      const eyeT = curve(u, [
        [0, 0],
        [0.1 * sc, 1, "out3"],
        [mid - 0.06, 1],
        [mid, 0.1, "out3"],
        [mid + 0.4, 0.1],
        [mid + 0.46, 1, "out3"],
        [tBack + 0.1, 1],
        [total, 0, "inOut"],
      ]);
      const R = rig.ranges.pupil;
      const hand =
        engage > 0.5 ? (variantFor(rig, `hand${sd}`, "point", { point: ["point"] }) ?? null) : null;
      return {
        [`upperArm${sd}`]: { r: s * (angle * arm + follow) * k },
        [`foreArm${sd}`]: { r: s * (-40 * fore + 6 * chop) * k },
        [`hand${sd}`]: { r: s * (-8 * fore + 8 * chop) * k, ...(hand ? { v: hand } : {}) },
        torso: { r: dir * (2.5 * engage - 1.5 * Math.max(0, -arm)) * k },
        body: { x: dir * 6 * engage * k },
        head: { r: dir * 5 * eyeT * k + 2.5 * chop, y: 3 * chop, x: dir * 3 * eyeT },
        browL: { y: -6 * chop * k },
        browR: { y: -6 * chop * k },
        pupilL: { x: dir * R * 0.8 * eyeT },
        pupilR: { x: dir * R * 0.8 * eyeT },
        mouth: engage > 0.3 ? mouthV(rig, "smile") : {},
      };
    },
  };
}

/**
 * Scale compare (silent): hands open wide to show something big, hold while
 * the eyes check each hand, then squeeze together to show something small,
 * leaning in with raised brows. `order: "shrink"` (big -> small, default) or
 * "grow". `wide`, `narrow` in 0..1 set the spreads.
 */
export function scaleCompare({
  start = 0,
  order = "shrink",
  hold = 0.6,
  wide = 1,
  narrow = 0.15,
  speed = 1,
  intensity = 1,
} = {}) {
  const k = intensity;
  const sc = 1 / speed;
  const [a, b] = order === "grow" ? [narrow, wide] : [wide, narrow];
  const t1 = 0.4 * sc;
  const t2 = t1 + hold;
  const t3 = t2 + 0.45 * sc;
  const t4 = t3 + hold;
  const total = t4 + 0.5 * sc;
  return {
    kind: "scale-compare",
    start,
    end: start + total,
    priority: 2, // its mouth and hand shapes beat a held expression
    fade: 0.06,
    fn(u, rig) {
      const on = curve(u, [
        [0, 0],
        [t1, 1, "out3"],
        [t4, 1],
        [total, 0, "inOut"],
      ]);
      const spread = curve(u, [
        [0, 0.35],
        [0.12 * sc, 0.25, "out"],
        [t1, a, "back"],
        [t2, a],
        [t3, b, "back"],
        [t4, b],
      ]);
      const lagSpread = curve(u - 0.06 * sc, [
        [0, 0.35],
        [0.12 * sc, 0.25, "out"],
        [t1, a, "back"],
        [t2, a],
        [t3, b, "back"],
        [t4, b],
      ]);
      // arms: elbows out, forearms raised; spread 1 = hands far apart
      const up = (sp) => 18 + 52 * sp;
      const fo = (sp) => -150 + 120 * sp;
      const small = 1 - spread;
      const glance = u < t2 ? Math.sin(clamp((u - t1) / hold, 0, 1) * Math.PI * 2) : 0; // L then R
      const R = rig.ranges.pupil;
      return {
        upperArmL: { r: up(spread) * on * k },
        upperArmR: { r: -up(spread) * on * k },
        foreArmL: { r: fo(lagSpread) * on * k },
        foreArmR: { r: -fo(lagSpread) * on * k },
        handL: { r: -20 * on * small },
        handR: { r: 20 * on * small },
        torso: { r: 0, y: 4 * small * on, sy: 1 - 0.02 * small * on },
        head: { y: 6 * small * on + settle(u - t3, 3, 2.4, 0.35), r: 3 * glance },
        browL: { y: -10 * small * on * k },
        browR: { y: -10 * small * on * k },
        pupilL: { x: -R * 0.7 * glance, y: R * 0.5 * small * on },
        pupilR: { x: -R * 0.7 * glance, y: R * 0.5 * small * on },
        eyeL: small * on > 0.6 ? eyeV(rig, "eyeL", "wide") : {},
        eyeR: small * on > 0.6 ? eyeV(rig, "eyeR", "wide") : {},
        mouth: on > 0.3 ? mouthV(rig, small > 0.6 ? "surprise" : "smile") : {},
      };
    },
  };
}

/**
 * Thinking: weight shifts, the hand comes up to the chin (two-bone IK), the
 * head tilts, the eyes drift up and to the side, one brow lifts, a finger
 * taps twice during the hold, then everything settles back.
 */
export function thinking({
  start = 0,
  side = "R",
  hold = 1.4,
  speed = 1,
  intensity = 1,
  taps = 2,
} = {}) {
  const k = intensity;
  const sc = 1 / speed;
  const s = armSide(side);
  const tUp = 0.5 * sc;
  const tDown = tUp + hold;
  const total = tDown + 0.45 * sc;
  const thinkReach = new WeakMap(); // one IK clip per rig, built on first use
  const clip = {
    kind: "thinking",
    start,
    end: start + total,
    priority: 2, // its mouth and hand shapes beat a held expression
    fade: 0.1,
    fn(u, rig) {
      const on = curve(u, [
        [0, 0],
        [tUp, 1, "inOut"],
        [tDown, 1],
        [total, 0, "inOut"],
      ]);
      const eyesUp = curve(u - 0.1 * sc, [
        [0, 0],
        [tUp, 1, "out3"],
        [tDown - 0.1, 1],
        [total, 0, "inOut"],
      ]);
      let tap = 0;
      for (let i = 0; i < taps; i++) {
        const t0 = tUp + 0.3 + i * 0.32;
        tap += Math.max(0, Math.sin(Math.PI * clamp((u - t0) / 0.16, 0, 1)));
      }
      const R = rig.ranges.pupil;
      // mid-hold the gaze searches across to the other side, the head following
      const tS = tUp + 0.3 + taps * 0.32;
      const search = curve(u, [
        [tS, 0],
        [tS + 0.3, 1, "inOut"],
      ]);
      const gx = -s * R * (0.6 - 1.1 * search) * eyesUp;
      return {
        body: { x: s * 5 * on * k },
        torso: { r: s * 2 * on * k },
        head: {
          r:
            s * (6 - 4 * search) * on * k +
            settle(u - tUp, 1.5, 2, 0.3) +
            settle(u - tS - 0.3, 1.2, 2, 0.3),
          y: 2 * on,
        },
        [`hand${side}`]: { r: s * 10 * tap },
        pupilL: { x: gx, y: -R * 0.6 * eyesUp },
        pupilR: { x: gx, y: -R * 0.6 * eyesUp },
        browL: { y: -8 * on * k },
        browR: { y: 1 * on },
        mouth: on > 0.4 ? mouthV(rig, "think") : {},
      };
    },
    post(u, rig, pose, w, t) {
      const hid = rig.part("head");
      if (!hid) return;
      let r = thinkReach.get(rig);
      if (!r) {
        const hp = rig.parts.get(hid).pivot;
        const sh = rig.parts.get(rig.part(`upperArm${side}`) ?? "")?.pivot ?? hp;
        // chin: a little above the neck joint, toward the hand's side
        const target = [hp[0] + (sh[0] - hp[0]) * 0.18, hp[1] - 14];
        r = reach({ start, target, side, dur: tUp, hold, back: total - tDown });
        thinkReach.set(rig, r);
      }
      r.post(u, rig, pose, w, t);
    },
  };
  return clip;
}

/**
 * Idle breath: a slow, small chest rise (torso sy), shoulders and head
 * following a beat later, and a very slow weight shift. Keep it subtle: it is
 * for a character holding the frame between actions, not a substitute for
 * acting. amount 1 = ~1% chest scale.
 */
export function idleBreath({ start = 0, end = 10, period = 3.6, amount = 1, seed = 1 } = {}) {
  const ph = seeded(seed)() * TAU;
  return {
    kind: "idle-breath",
    start,
    end,
    fade: 0.4,
    fn(u) {
      const b = Math.sin((TAU * u) / period + ph);
      const lag = Math.sin((TAU * (u - 0.25)) / period + ph);
      const sway = Math.sin((TAU * u) / (period * 2.3) + ph * 0.5);
      const a = amount;
      return {
        torso: { sy: 1 + 0.011 * a * b, r: 0.4 * a * sway },
        head: { y: -1.4 * a * lag, r: -0.5 * a * sway },
        upperArmL: { r: 0.8 * a * lag },
        upperArmR: { r: -0.8 * a * lag },
        body: { x: 1.5 * a * sway },
      };
    },
  };
}

// ---- pose library -------------------------------------------------------------

/**
 * A pose library is JSON a rig ships with (a channel character's lives in
 * its channel kit): named key poses from the pose sheet, as rig-frame channels per
 * standard part name, relative to the rest pose.
 *
 *   { "format": "hf-poses/1", "rig": "probe@1.0.0",
 *     "poses": {
 *       "point-right": { "upperArmR": { "r": -84 }, "handR": { "v": "point" },
 *                        "head": { "r": 5 }, "torso": { "r": 2 } },
 *       "shrug": { "upperArmL": { "r": 15, "y": -10 }, "foreArmL": { "r": 65 }, ... }
 *     } }
 *
 * Channels: r (deg), x, y (canvas px), s/sx/sy (scale), v (variant name, e.g.
 * a hand shape or an expression mouth; never a speech viseme).
 */
export const POSE_FORMAT = "hf-poses/1";

function depthOf(rig, id) {
  let d = 0;
  for (let p = rig.parts.get(id); p?.parent; p = rig.parts.get(p.parent)) d++;
  return d;
}

/**
 * Strike a key pose and hold it: a small anticipation away from the pose, an
 * overshooting arrival, a hold and a release. Children arrive `overlap` s per
 * joint later than their parents (shoulder, then elbow, then hand), which is
 * the overlapping action that keeps a pose change from reading as one rigid
 * swap. `pose` is a name in `library` (an hf-poses/1 object) or channels.
 */
export function strikePose({
  start = 0,
  pose,
  library,
  dur = 0.35,
  hold = 1,
  back = 0.4,
  anticipation = 0.12,
  overlap = 0.035,
  speed = 1,
  intensity = 1,
} = {}) {
  const target = typeof pose === "string" ? library?.poses?.[pose] : pose;
  if (!target) throw new Error(`unknown pose ${pose}`);
  const sc = 1 / speed;
  const A = anticipation * sc;
  const D = dur * sc;
  const B = back * sc;
  const total = A + D + hold + B;
  const depths = new WeakMap();
  return {
    kind: "pose",
    start,
    end: start + total + 0.3,
    fade: 0.05,
    priority: 2,
    fn(u, rig) {
      let dep = depths.get(rig);
      if (!dep) {
        dep = {};
        for (const role of Object.keys(target)) {
          const id = rig.part(role);
          if (id) dep[role] = depthOf(rig, id);
        }
        depths.set(rig, dep);
      }
      const base = Math.min(...Object.values(dep), 99);
      const out = {};
      for (const [role, ch] of Object.entries(target)) {
        if (dep[role] == null) continue;
        const lag = overlap * (dep[role] - base);
        const p = curve(u - lag, [
          [0, 0],
          [A, -0.12, "out"],
          [A + D, 1, "back"],
          [A + D + hold, 1],
          [total, 0, "inOut"],
        ]);
        const o = {};
        for (const [c, v] of Object.entries(ch)) {
          if (c === "v") {
            if (p > 0.5) o.v = v;
          } else if (c === "s" || c === "sx" || c === "sy") o[c] = 1 + (v - 1) * p * intensity;
          else o[c] = v * p * intensity;
        }
        out[role] = o;
      }
      return out;
    },
  };
}

/** All actions by name, for scenes.json `character.actions`. */
export const ACTIONS = {
  enter,
  exit,
  "react-surprise": reactSurprise,
  "point-and-explain": pointAndExplain,
  "scale-compare": scaleCompare,
  thinking,
  "idle-breath": idleBreath,
  eyes,
  emote,
  blink: blinkAt,
  pose: strikePose,
};

/**
 * Add a list of actions: [{ action: "enter", start: 0, from: "left" }, ...].
 * `talk` and any other speaking preset are refused: the acting library is
 * for silent characters.
 */
export function act(rig, actions) {
  for (const a of actions) {
    const { action, ...params } = a;
    if (action === "talk") throw new Error("acting.js is silent: no talk or lip-sync actions");
    const fn = ACTIONS[action];
    if (!fn) throw new Error(`unknown action ${action} (have ${Object.keys(ACTIONS).join(", ")})`);
    rig.add(fn(params));
  }
  return rig;
}
