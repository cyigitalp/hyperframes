// core.js: shared scene scaffolding for the archetype modules. It builds the
// layer stack, grade, annotations and transitions, and drives the camera with
// camera-frame.js; it has no motion engine of its own. Browser ES module:
// copy this folder plus camera-frame.js next to it (install.mjs does both)
// and load gsap + gsap-frame.js (classic scripts) before the scene's module.

import * as C from "./camera-frame.js";
import { resolveAxes, PACE } from "./axes.js";

export { C };

const W = 1920;
const H = 1080;
const SVGNS = "http://www.w3.org/2000/svg";

/** Channel-neutral defaults. A channel passes its own brand (see SKILL.md). */
export const NEUTRAL_BRAND = {
  colors: {
    bg: "#101418",
    ink: "#f4f1ea",
    paper: "#1c232b",
    accent: "#e0b04a",
    accent2: "#5fa8c9",
    muted: "#8a939c",
  },
  fonts: { display: "Georgia, serif", heading: "Arial, sans-serif", body: "Arial, sans-serif" },
};

/** Create an element with attributes and inline style, appended to parent. */
export function el(tag, parent, { css = {}, svg = false, ...attrs } = {}) {
  const doc = parent?.ownerDocument ?? document;
  const e = svg ? doc.createElementNS(SVGNS, tag) : doc.createElement(tag);
  for (const [k, v] of Object.entries(attrs))
    if (k === "text") e.textContent = v;
    else e.setAttribute(k, v);
  Object.assign(e.style, css);
  parent?.appendChild(e);
  return e;
}

/** Default z-index of an archetype stage (see setup). */
export const STAGE_Z = 40;

const GRADES = {
  neutral: { filter: "none", tint: null },
  warm: { filter: "sepia(0.12) saturate(1.08)", tint: "rgba(255,170,90,0.08)" },
  cool: { filter: "saturate(0.9) hue-rotate(-6deg)", tint: "rgba(70,120,190,0.10)" },
  dusk: { filter: "brightness(0.88) contrast(1.05)", tint: "rgba(60,30,90,0.14)" },
  archival: { filter: "grayscale(0.55) sepia(0.3) contrast(1.06)", tint: "rgba(120,100,70,0.10)" },
};

/** Where the subject and the text go for a layout value. */
export function layoutBox(layout) {
  switch (layout) {
    case "thirds-left":
      return { subject: { x: 1280, y: 540 }, text: { x: 140, y: 700, w: 760, align: "left" } };
    case "thirds-right":
      return { subject: { x: 640, y: 540 }, text: { x: 1100, y: 700, w: 680, align: "left" } };
    case "split":
      return { subject: { x: 480, y: 540 }, text: { x: 1040, y: 380, w: 760, align: "left" } };
    default:
      return { subject: { x: 960, y: 500 }, text: { x: 360, y: 860, w: 1200, align: "center" } };
  }
}

/**
 * Where a full-frame plate (photo, footage, painting) sits for a layout, so
 * layout changes the composition and not only the caption: centered shows the
 * whole plate, thirds crops into its right or left part, split puts it in a
 * left panel. Oversized so a camera move never shows an edge.
 */
export function plateBox(layout) {
  switch (layout) {
    case "thirds-left":
      return { x: -760, y: -240, w: 2820, h: 1586 };
    case "thirds-right":
      return { x: -140, y: -240, w: 2820, h: 1586 };
    case "split":
      return { x: -120, y: -70, w: 1240, h: 1220 };
    default:
      return { x: -190, y: -110, w: 2300, h: 1300 };
  }
}

/**
 * Set up one archetype scene: resolve axes, apply the brand as CSS variables,
 * and build stage > grade > planes. Returns the scene context the modules use.
 * ctx: { root, tl, duration, archetype, seed, axes, brand, start = 0,
 *        z = STAGE_Z, camera }
 * `z` is the stage's z-index: by default above planes that a kit stacks
 * with small positive z-indexes (1, 2, ...) on the same root, below its
 * labels and chips (50 and up). `camera` is the camera option (runCamera).
 */
export function setup(ctx) {
  const brand = {
    colors: { ...NEUTRAL_BRAND.colors, ...(ctx.brand?.colors ?? {}) },
    fonts: { ...NEUTRAL_BRAND.fonts, ...(ctx.brand?.fonts ?? {}) },
  };
  const axes = resolveAxes(ctx.archetype, { seed: ctx.seed ?? ctx.root.id, axes: ctx.axes });
  const root = ctx.root;
  for (const [k, v] of Object.entries(brand.colors)) root.style.setProperty(`--arc-${k}`, v);
  for (const [k, v] of Object.entries(brand.fonts)) root.style.setProperty(`--arc-font-${k}`, v);
  const stage = el("div", root, {
    css: {
      position: "absolute",
      inset: "0",
      overflow: "hidden",
      background: brand.colors.bg,
      zIndex: String(ctx.z ?? STAGE_Z),
    },
  });
  const g = GRADES[axes.grade] ?? GRADES.neutral;
  const graded = el("div", stage, { css: { position: "absolute", inset: "0", filter: g.filter } });
  const overlay = el("div", stage, { css: { position: "absolute", inset: "0" } });
  if (g.tint)
    el("div", stage, {
      css: { position: "absolute", inset: "0", background: g.tint, mixBlendMode: "multiply" },
    });
  el("div", stage, {
    css: {
      position: "absolute",
      inset: "0",
      background: "radial-gradient(ellipse at 50% 50%, rgba(0,0,0,0) 55%, rgba(0,0,0,0.38) 100%)",
    },
  });
  const pace = PACE[axes.pacing] ?? 1;
  const s = {
    ...ctx,
    start: ctx.start ?? 0,
    brand,
    axes,
    pace,
    stage,
    graded,
    overlay,
    layers: [],
    parts: {},
    cameraOpt: ctx.camera,
    box: layoutBox(axes.layout),
  };
  // a scene's stage shows only inside its own time range: kit projects
  // stack every scene's root on one page, with no clip to hide them
  if (ctx.duration != null && ctx.hideOutside !== false) {
    if (s.start > 0) {
      s.tl.set(stage, { visibility: "hidden" }, 0);
      s.tl.set(stage, { visibility: "visible" }, s.start);
    }
    s.tl.set(stage, { visibility: "hidden" }, s.start + ctx.duration);
  }
  transitions(s);
  return s;
}

/** A full-stage plane at a camera depth (1000 = subject plane). */
export function plane(s, depth, { fixed = false, parent } = {}) {
  const e = el("div", parent ?? (fixed ? s.overlay : s.graded), {
    "data-layout-allow-overflow": "",
    css: { position: "absolute", left: "0", top: "0", width: `${W}px`, height: `${H}px` },
  });
  if (!fixed) s.layers.push({ el: e, depth });
  return e;
}

/** Text in a brand role: display (titles), heading (labels), body (captions). */
export function text(parent, str, { role = "heading", size = 48, color, weight, css = {} } = {}) {
  const w = weight ?? (role === "body" ? 500 : 700);
  return el("div", parent, {
    text: str,
    css: {
      position: "absolute",
      fontFamily: `var(--arc-font-${role})`,
      fontSize: `${size}px`,
      fontWeight: String(w),
      color: color ?? "var(--arc-ink)",
      lineHeight: "1.12",
      ...css,
    },
  });
}

/**
 * The cruise camera moves at amount 1, as [from, to] camera states: the
 * old magnitudes (push 160 px of dolly, pull 200, drift 90 px of truck with
 * 40 of dolly, orbit 240 px of arc with 2.4 degrees of roll), the rack
 * dollies like a push while it pulls focus. Lateral travel is centred, so a
 * long move needs half the plate margin a one-way move would.
 */
const MOVES = {
  push: (a) => [{ z: 0 }, { z: 160 * a }],
  pull: (a) => [{ z: 200 * a }, { z: 0 }],
  drift: (a) => [
    { x: -45 * a, z: 0 },
    { x: 45 * a, z: 40 * a },
  ],
  orbit: (a) => [
    { x: -120 * a, roll: -1.2 * a, z: 60 },
    { x: 120 * a, roll: 1.2 * a, z: 60 + 50 * a },
  ],
  rack: (a) => [{ z: 0 }, { z: 160 * a }],
};
/** Travel: a slow centred truck added to a move, `travel` = drift amounts (45 px each way per unit). */
const TRAVEL = (b) => [{ x: -45 * b }, { x: 45 * b }];

/**
 * Calibration (SKILL.md, "Camera calibration"): the smallest amount per
 * second of cruise that creative-qc reads as motion on a still plate (no
 * hold, no ambient-only hold, not mostly static, draft guard band
 * included), measured on a soft painted plate (E01 IMG-06) at depth 1400.
 * The default is that rate times MARGIN. A push, pull or rack stops at
 * SIGNATURE_MAX (a push, not a zoom) and makes up the rest with lateral
 * travel at the drift rate (the two add in quadrature).
 */
export const CAMERA_RATE = {
  push: 0.342,
  pull: 0.274,
  drift: 0.411,
  orbit: 0.171,
  rack: 0.342,
  map: 0.7,
};
export const SIGNATURE_MAX = { push: 2, pull: 2, rack: 2, drift: 10, orbit: 4, map: 16 };
export const CAMERA_MARGIN = 1.25;
/**
 * Gain on the default move by plate kind (camera option `plate`): a busy
 * aerial or a soft upscale hides motion, so the same move reads as a hold
 * (measured on the E01 re-test: such plates needed about twice the move).
 */
export const PLATE_GAIN = { clean: 1, busy: 1.8, soft: 1.8 };

/** Ramp (s) at each end of a cruise move: eased in and out, linear between. */
export const cameraRamp = (dur) => Math.min(1.2, Math.max(0.4, 0.12 * dur));

/** Effective length of a cruise move: distance / cruise speed. */
const cruiseSpan = (dur, a, b) => dur - (a + b) * (1 - 2 / Math.PI);

/**
 * Default camera for a move over `duration` seconds: { amount, travel },
 * the calibrated rate times the cruise length times CAMERA_MARGIN, so a
 * long scene moves as visibly as a short one. A move past its
 * SIGNATURE_MAX keeps that much and adds lateral travel for the rest.
 * runCamera then scales the plan down if a plate would show its edge.
 */
export function cameraPlan(move, duration, { rampIn, rampOut, plate } = {}) {
  if (!CAMERA_RATE[move]) return { amount: 0, travel: 0 };
  const a = rampIn ?? cameraRamp(duration);
  const b = rampOut ?? cameraRamp(duration);
  const span = cruiseSpan(duration, a, b) * (PLATE_GAIN[plate] ?? 1);
  const need = CAMERA_RATE[move] * CAMERA_MARGIN * span;
  const amount = Math.min(SIGNATURE_MAX[move], need);
  // what the signature leaves, as lateral travel: the two add in quadrature
  // (measured: push 2 + travel 1.35 at 8 s does not register, push 2.5 does)
  const travel =
    need > amount && MOVES[move] && move !== "drift" && move !== "orbit"
      ? CAMERA_RATE.drift * CAMERA_MARGIN * span * Math.sqrt(1 - (amount / need) ** 2)
      : 0;
  return { amount: +amount.toFixed(3), travel: +travel.toFixed(3) };
}

/** The default amount alone (see cameraPlan). */
export function cameraAmount(move, duration, opts) {
  return cameraPlan(move, duration, opts).amount;
}

/**
 * A cruise between two camera states over [t0, t1]: a sine ramp in, a
 * constant-speed middle and a sine ramp out, joined with no change of speed.
 * Unlike an inOut ease over the whole scene it has no long slow ends, so the
 * move registers for the whole scene. rampIn 0 starts at speed (cold open).
 */
export function cruiseKeys(t0, t1, from, to, { rampIn, rampOut } = {}) {
  const T = t1 - t0;
  let a = Math.max(0, rampIn ?? cameraRamp(T));
  let b = Math.max(0, rampOut ?? cameraRamp(T));
  if (a + b > T * 0.8) {
    const k = (T * 0.8) / (a + b);
    a *= k;
    b *= k;
  }
  const v = 1 / cruiseSpan(T, a, b);
  const at = (p) =>
    Object.fromEntries(
      Object.keys(to).map((k) => [k, (from[k] ?? 0) + (to[k] - (from[k] ?? 0)) * p]),
    );
  const keys = [{ t: t0, ...from }];
  if (a > 0) keys.push({ t: t0 + a, ...at((2 * v * a) / Math.PI), ease: "sine.in" });
  if (b > 0) keys.push({ t: t1 - b, ...at(1 - (2 * v * b) / Math.PI), ease: "none" });
  keys.push({ t: t1, ...to, ease: b > 0 ? "sine.out" : "none" });
  return keys;
}

/**
 * Add keys (a rack focus, a punch-in) to a move without stopping it: each
 * added key takes the move's values at its time for the properties it does
 * not set, so the move carries on through it.
 */
export function mergeKeys(base, extra) {
  const track = C.cameraTrack(base);
  const props = new Set(
    base.flatMap((k) => Object.keys(k)).filter((k) => C.CAMERA_KEYS.includes(k)),
  );
  const fill = (k) => {
    const at = track(k.t);
    const o = {};
    for (const key of props) if (k[key] === undefined) o[key] = at[key];
    return { ...o, ...k, ease: k.ease ?? "none" };
  };
  return C.sequence(base, extra.map(fill));
}

/**
 * Camera keys for a camera axis value over [t0, t1], built from
 * camera-frame.js shots. `focus` = [near, far] depths for a rack.
 * profile "cruise" (default) moves at a constant speed between short eased
 * ends; "eased" is the old shape (one inOut ease over the whole span).
 */
export function cameraKeys(
  move,
  t0,
  t1,
  { amount = 1, travel = 0, focus = [600, 1000], profile = "cruise", rampIn, rampOut } = {},
) {
  const S = C.shots;
  if (profile === "cruise" && MOVES[move]) {
    const [from, to] = MOVES[move](amount);
    if (travel) {
      const [f, g] = TRAVEL(travel);
      from.x = (from.x ?? 0) + f.x;
      to.x = (to.x ?? 0) + g.x;
    }
    const keys = cruiseKeys(t0, t1, from, to, { rampIn, rampOut });
    if (move !== "rack") return keys;
    // the focus pull lands inside the constant-speed middle, where the move
    // is linear; it is laid down in steps so its ease shapes the focus only,
    // never the move (an eased segment would stop the camera for a moment)
    // The far plane softens only in the 0.6 s before the pull, at aperture
    // 3: a plate blurred for long reads as a hold in creative-qc (measured:
    // aperture 6 from the start of the scene left a 1.4 s ambient-only run).
    const tr = t0 + (t1 - t0) * 0.35;
    const ease = C.easeFn("power2.inOut");
    keys[0] = { ...keys[0], focus: focus[0], aperture: 0 };
    const pull = [
      { t: Math.max(t0, tr - 0.6), focus: focus[0], aperture: 0 },
      ...Array.from({ length: 9 }, (_, i) => ({
        t: tr + (0.8 * i) / 8,
        focus: focus[0] + (focus[1] - focus[0]) * ease(i / 8),
        aperture: 3,
      })),
    ];
    return mergeKeys(keys, pull);
  }
  switch (move) {
    case "push":
      return S.pushIn({ t0, t1, z: 160 * amount });
    case "pull":
      return [
        { t: t0, z: 200 * amount },
        { t: t1, z: 0, ease: "power2.inOut" },
      ];
    case "drift":
      return S.track({ t0, t1, x: 90 * amount, z: 40 * amount });
    case "orbit":
      return [
        { t: t0, x: -120 * amount, roll: -1.2 * amount, z: 60 },
        { t: t1, x: 120 * amount, roll: 1.2 * amount, z: 110, ease: "sine.inOut" },
      ];
    case "rack":
      return C.sequence(
        [{ t: t0, z: 40 }],
        S.rackFocus({
          t: t0 + (t1 - t0) * 0.35,
          dur: 0.8,
          from: focus[0],
          to: focus[1],
          aperture: 6,
        }),
        [{ t: t1, z: 90, ease: "sine.inOut" }],
      );
    default:
      return S.lock({ t0, t1 });
  }
}

/**
 * The scene's camera options: the archetype's defaults, then ctx.camera,
 * then the scene's `camera` parameter. A camera option is
 * { move, amount, keys, focus, profile, rampIn, rampOut }, a move name, or
 * false (locked off).
 */
export function cameraOptions(...list) {
  const o = {};
  for (const c of list) {
    if (c == null) continue;
    if (c === false) Object.assign(o, { move: "lock" });
    else if (typeof c === "string") o.move = c;
    else Object.assign(o, c);
  }
  return o;
}

/**
 * Drive all planes with the scene's camera for its whole duration: `keys`
 * (the scene's own camera-frame keys), or `move` (default: the camera axis)
 * at `amount` and `travel` (default: cameraPlan for the scene's duration,
 * scaled down until every plate in s.cover still covers the frame and every
 * box in s.keep stays inside it; a plate first gets up to 200 px of
 * dolly-in for room, s.cam.dz). The third argument is the scene's
 * `camera` parameter and wins over the archetype's defaults; calling it
 * again replaces the move (one camera track per scene). Records
 * { move, amount, travel, keys, track, fit } on s.cam.
 */
export function runCamera(s, opts = {}, over) {
  const o = cameraOptions(opts, s.cameraOpt, over);
  const move = o.move ?? s.axes.camera;
  let dz = 0;
  const make = (amount, travel) =>
    cameraKeys(move, 0, s.duration, {
      amount,
      travel,
      focus: o.focus,
      profile: o.profile,
      rampIn: o.rampIn,
      rampOut: o.rampOut,
    }).map((k) => (dz && k.z != null ? { ...k, z: k.z + dz } : k));
  let amount = null;
  let travel = null;
  let fit = 1;
  let keys = o.keys;
  if (!keys) {
    const plan = cameraPlan(move, s.duration, o);
    amount = o.amount ?? plan.amount;
    travel = o.travel ?? (o.amount != null ? 0 : plan.travel);
    if (o.amount == null && o.travel == null) {
      // room first: dolly in a little (up to 200 px, a 1.17x crop of a plate
      // at 1400) so a long move fits whole; scale the move down only past that
      let best = { fit: -1, dz: 0 };
      for (const z of [0, 50, 100, 150, 200]) {
        dz = z;
        const f = cameraFit(s, (k) => make(amount * k, travel * k));
        if (f > best.fit + 1e-3) best = { fit: f, dz: z };
        if (f >= 1) break;
      }
      ({ fit, dz } = best);
      amount = +(amount * fit).toFixed(3);
      travel = +(travel * fit).toFixed(3);
      // what the fit took away comes back as lateral travel where that still
      // fits, so a scene whose kept boxes stop the push does not hold
      if (fit < 0.95 && MOVES[move] && move !== "orbit") {
        const span = cruiseSpan(
          s.duration,
          o.rampIn ?? cameraRamp(s.duration),
          o.rampOut ?? cameraRamp(s.duration),
        );
        const lost =
          CAMERA_RATE.drift * CAMERA_MARGIN * span * (PLATE_GAIN[o.plate] ?? 1) * (1 - fit);
        const k = cameraFit(s, (u) => make(amount, travel + lost * u));
        travel = +(travel + lost * k).toFixed(3);
      }
    }
    keys = make(amount, travel);
  }
  const cam = C.cameraTrack(keys);
  driveCamera(s, cam, { move: o.keys ? "keys" : move, amount, travel, keys, fit, dz });
  return cam;
}

/**
 * Where a stage point lands under a camera for a plane at `depth`
 * (camera-frame applyLayers: translate, rotate, scale about the centre).
 */
function toScreen(cam, depth, [px, py]) {
  const p = C.project({ depth }, cam);
  const r = (p.rotate * Math.PI) / 180;
  const dx = (px - W / 2) * p.scale;
  const dy = (py - H / 2) * p.scale;
  return [
    W / 2 + p.x + dx * Math.cos(r) - dy * Math.sin(r),
    H / 2 + p.y + dx * Math.sin(r) + dy * Math.cos(r),
  ];
}

/**
 * True when, all through `keys`, every s.cover plate { x, y, w, h, depth }
 * covers the frame and every s.keep box stays inside it.
 */
export function cameraFits(s, keys) {
  const track = C.cameraTrack(keys);
  const inside = (q, [a, b, c]) => {
    const cross = (u, v, w) => (v[0] - u[0]) * (w[1] - u[1]) - (v[1] - u[1]) * (w[0] - u[0]);
    return cross(a, b, q) >= -1e-6 && cross(b, c, q) >= -1e-6;
  };
  const covered = (cam, b) => {
    const c = [
      [b.x, b.y],
      [b.x + b.w, b.y],
      [b.x + b.w, b.y + b.h],
      [b.x, b.y + b.h],
    ].map((pt) => toScreen(cam, b.depth, pt));
    return [
      [0, 0],
      [W, 0],
      [W, H],
      [0, H],
    ].every((q) => inside(q, [c[0], c[1], c[2]]) && inside(q, [c[2], c[3], c[0]]));
  };
  const kept = (cam, b) =>
    [
      [b.x, b.y],
      [b.x + b.w, b.y],
      [b.x + b.w, b.y + b.h],
      [b.x, b.y + b.h],
    ].every((pt) => {
      const [x, y] = toScreen(cam, b.depth ?? 1000, pt);
      return x >= 0 && y >= 0 && x <= W && y <= H;
    });
  // a plate that does not cover the frame at rest (a split panel) or a box
  // already outside it is not a constraint the camera can keep
  const covers = (s.cover ?? []).filter((b) => covered(C.REST, b));
  const keeps = (s.keep ?? []).filter((b) => kept(C.REST, b));
  if (!covers.length && !keeps.length) return true;
  for (let t = 0; t <= s.duration + 1e-9; t += Math.min(0.1, s.duration / 20)) {
    const cam = track(t);
    if (!covers.every((b) => covered(cam, b)) || !keeps.every((b) => kept(cam, b))) return false;
  }
  return true;
}

/** Largest share (0-1) of a planned move that still fits (cameraFits). */
export function cameraFit(s, keysFor) {
  if (cameraFits(s, keysFor(1))) return 1;
  if (!cameraFits(s, keysFor(0))) return 0;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 12; i++) {
    const m = (lo + hi) / 2;
    if (cameraFits(s, keysFor(m))) lo = m;
    else hi = m;
  }
  return lo;
}

/**
 * Point the scene's one camera render track at `track` (t -> camera). The
 * render track is added once; a later call (a second runCamera, a scene
 * replacing the archetype's move) swaps the track instead of stacking a
 * second one that fights the first.
 */
export function driveCamera(s, track, info = {}) {
  const first = !s.cam?.driven;
  s.cam = { ...info, track, driven: true };
  if (first)
    HFGsapFrame.addRenderTrack(
      s.tl,
      (t) => C.applyLayers(s.layers, s.cam.track(t), { width: W, height: H }),
      { start: s.start, duration: s.duration },
    );
  return s.cam;
}

/** Transition in / out on the scene stage, from the transition axes. */
export function transitions(s) {
  const d = 0.45 * s.pace;
  const tIn = s.start;
  const tOut = s.start + s.duration - d;
  const from = {
    fade: { opacity: 0 },
    push: { x: 140, opacity: 0 },
    wipe: { clipPath: "inset(0 100% 0 0)" },
    blur: { filter: "blur(18px)", opacity: 0 },
  };
  const to = {
    fade: { opacity: 0 },
    push: { x: -140, opacity: 0 },
    wipe: { clipPath: "inset(0 0 0 100%)" },
    blur: { filter: "blur(18px)", opacity: 0 },
  };
  const rest = { opacity: 1, x: 0, clipPath: "inset(0 0% 0 0%)", filter: "blur(0px)" };
  const i = s.axes.transitionIn;
  const o = s.axes.transitionOut;
  if (from[i])
    s.tl.fromTo(s.stage, from[i], { ...pick(rest, from[i]), duration: d, ease: "power2.out" }, tIn);
  if (to[o])
    s.tl.fromTo(s.stage, pick(rest, to[o]), { ...to[o], duration: d, ease: "power2.in" }, tOut);
}

const pick = (src, keysOf) => Object.fromEntries(Object.keys(keysOf).map((k) => [k, src[k]]));

/**
 * The element an annotation or overlay attaches to: `plane` is a plane
 * element (e.g. s.parts.plateLayer), a depth (a new camera plane there), or
 * true (the archetype's subject plane, s.anchor, else a new plane at 1000).
 * Anything else: the fixed overlay.
 */
export function attachTo(s, where) {
  if (where == null || where === false) return s.overlay;
  if (typeof where === "number") return plane(s, where);
  if (where === true) return s.anchor ?? (s.anchor = plane(s, 1000));
  return where;
}

/**
 * Annotate a target box { x, y, w, h } (stage px) with the annotation axis:
 * callout (leader line + label), bracket (corner marks), underline, chip.
 * By default annotations sit on the fixed overlay, so the camera does not
 * scale them; `plane` (see attachTo) puts them on a camera plane instead, so
 * they stay on their target while the camera moves (x, y are then where the
 * target is with the camera at rest). Returns the svg; s.parts.annotations
 * gets { svg, label } for each.
 */
export function annotate(s, { x, y, w = 0, h = 0, label, at = 1, style, plane: where }) {
  const kind = style ?? s.axes.annotation;
  if (kind === "none" || !label) return null;
  const c = s.brand.colors;
  const d = 0.5 * s.pace;
  const t = s.start + at;
  const host = attachTo(s, where);
  const svg = el("svg", host, {
    svg: true,
    width: W,
    height: H,
    viewBox: `0 0 ${W} ${H}`,
    css: { position: "absolute", left: "0", top: "0", overflow: "visible" },
  });
  const stroke = (dAttr) =>
    el("path", svg, {
      svg: true,
      d: dAttr,
      fill: "none",
      stroke: c.accent,
      "stroke-width": "5",
      "stroke-linecap": "round",
      pathLength: "1",
      "stroke-dasharray": "1",
      "stroke-dashoffset": "1",
    });
  const draw = (p, when) =>
    s.tl.to(p, { attr: { "stroke-dashoffset": 0 }, duration: d, ease: "power2.inOut" }, when);
  let labEl = null;
  const tag = (tx, ty, anchor = "left") => {
    const lab = text(host, label, {
      role: "heading",
      size: 34,
      color: c.ink,
      css: {
        left: `${tx}px`,
        top: `${ty}px`,
        padding: "8px 18px",
        background: c.paper,
        borderLeft: `6px solid ${c.accent}`,
        whiteSpace: "nowrap",
        transform: anchor === "right" ? "translateX(-100%)" : "none",
        opacity: "0",
      },
    });
    s.tl.fromTo(
      lab,
      { opacity: 0, y: 14 },
      { opacity: 1, y: 0, duration: d * 0.7, ease: "power3.out" },
      t + d * 0.6,
    );
    labEl = lab;
    return lab;
  };
  if (kind === "callout") {
    // the label (estimated at ~19 px a character at size 34) stays 48 px
    // inside the frame: the leader shortens, or turns to the other side
    const lw = 19 * String(label).length + 48;
    let right = x + w / 2 < W / 2;
    if (right && x + w + 60 + lw > W - 48) right = false;
    else if (!right && x - 60 - lw < 48) right = true;
    const ex = right
      ? Math.max(x + w + 40, Math.min(x + w + 220, W - 48 - lw - 12))
      : Math.min(x - 40, Math.max(x - 220, 48 + lw + 12));
    const ey = Math.min(H - 120, Math.max(120, y - 90));
    draw(stroke(`M${x + w / 2} ${y + h / 2} L${right ? x + w : x} ${y} L${ex} ${ey}`), t);
    tag(right ? ex + 12 : ex - 12, ey - 26, right ? "left" : "right");
  } else if (kind === "bracket") {
    const k = 46;
    const corners = [
      `M${x} ${y + k} L${x} ${y} L${x + k} ${y}`,
      `M${x + w - k} ${y} L${x + w} ${y} L${x + w} ${y + k}`,
      `M${x + w} ${y + h - k} L${x + w} ${y + h} L${x + w - k} ${y + h}`,
      `M${x + k} ${y + h} L${x} ${y + h} L${x} ${y + h - k}`,
    ];
    corners.forEach((p, i) => draw(stroke(p), t + i * 0.06 * s.pace));
    tag(x, y + h + 18);
  } else if (kind === "underline") {
    const lab = tag(x, y);
    lab.style.background = "transparent";
    lab.style.borderLeft = "none";
    draw(
      stroke(`M${x + 18} ${y + 62} L${x + 18 + Math.max(w, 24 * label.length)} ${y + 62}`),
      t + d,
    );
  } else {
    const lab = tag(x, y);
    lab.style.borderRadius = "999px";
    lab.style.borderLeft = "none";
    lab.style.border = `3px solid ${c.accent}`;
  }
  (s.parts.annotations ??= []).push({ svg, label: labEl });
  return svg;
}

/** Evidence badge (e.g. "Fossil photo", "Artist's reconstruction"): a labelled chip, top left. */
export function badge(s, label, { at = 0.3, kind = "evidence" } = {}) {
  const c = s.brand.colors;
  const b = text(s.overlay, label, {
    role: "body",
    size: 28,
    weight: 700,
    color: kind === "recreation" ? c.bg : c.ink,
    css: {
      left: "72px",
      top: "64px",
      padding: "8px 18px",
      letterSpacing: "0.08em",
      textTransform: "uppercase",
      background: kind === "recreation" ? c.accent : c.paper,
      border: `2px solid ${c.accent}`,
      borderRadius: "6px",
      opacity: "0",
    },
  });
  s.tl.fromTo(
    b,
    { opacity: 0, x: -20 },
    { opacity: 1, x: 0, duration: 0.35, ease: "power2.out" },
    s.start + at,
  );
  return b;
}

/**
 * An image or video plane element filling a box, `cover`. `src` is an image
 * path, or an element already in the page (footage: a `<video>` written in
 * the composition HTML), which is moved into `parent` and fitted to the box.
 * HyperFrames frames a `<video>` only when its tag is in the composition
 * HTML: one made by a script renders blank, so `video: true` with a path
 * throws instead of rendering an empty plate.
 */
export function media(parent, src, { x = 0, y = 0, w = W, h = H, video = false, css = {} } = {}) {
  const box = {
    position: "absolute",
    left: `${x}px`,
    top: `${y}px`,
    width: `${w}px`,
    height: `${h}px`,
    objectFit: "cover",
    ...css,
  };
  if (src && typeof src === "object" && src.nodeType === 1) {
    parent.appendChild(src);
    Object.assign(src.style, box);
    return src;
  }
  if (video)
    throw new Error(
      `media: a <video> made by a script renders blank (${src}). Write the <video> tag in the ` +
        "composition HTML (a kit scene: scenes/<id>.media.html) and pass the element as src",
    );
  return el("img", parent, { src, alt: "", css: box });
}

/** Caption line in the layout's text box (title or a fact), revealed at `at`. */
export function caption(s, str, { at = 0.6, size = 54, role = "heading", sub, box } = {}) {
  const b = { ...s.box.text, ...(box ?? {}) };
  const wrap = el("div", s.overlay, {
    css: {
      position: "absolute",
      left: `${b.x}px`,
      top: `${b.y}px`,
      width: `${b.w}px`,
      textAlign: b.align,
    },
  });
  const main = text(wrap, str, { role, size, css: { position: "relative" } });
  const parts = [main];
  if (sub)
    parts.push(
      text(wrap, sub, {
        role: "body",
        size: Math.round(size * 0.55),
        color: "var(--arc-muted)",
        css: { position: "relative", marginTop: "12px" },
      }),
    );
  s.tl.fromTo(
    parts,
    { opacity: 0, y: 24 },
    { opacity: 1, y: 0, duration: 0.6 * s.pace, stagger: 0.18 * s.pace, ease: "power3.out" },
    s.start + at,
  );
  return wrap;
}

/**
 * Source or credit line, bottom right, at the 28 px reading floor, at most
 * 900 px wide (it wraps rather than run under a caption). Shown for the
 * whole scene, or from `start` to `end` (s from the scene start) for a
 * credit that changes mid-scene: lines with consecutive ranges swap in
 * place, lines shown at the same time stack upwards instead of overlapping.
 */
export function sourceLine(s, str, { start, end } = {}) {
  const t0 = start ?? 0;
  const t1 = end ?? Infinity;
  const placed = (s.sourceSlots ??= []);
  // lines (estimated at ~14 px a character) already on screen in this range
  const lift = placed
    .filter((o) => o.t0 < t1 - 1e-6 && t0 < o.t1 - 1e-6)
    .reduce((a, o) => a + o.h, 0);
  const lines = Math.max(1, Math.ceil((String(str).length * 14) / 900));
  placed.push({ t0, t1, h: lines * 34 + 6 });
  const line = text(s.overlay, str, {
    role: "body",
    size: 28,
    color: "var(--arc-muted)",
    css: {
      right: "48px",
      bottom: `${32 + lift}px`,
      maxWidth: "900px",
      textAlign: "right",
      // readable on a bright plate: a soft dark halo, no box
      textShadow: "0 1px 2px rgba(0,0,0,0.9), 0 0 14px rgba(0,0,0,0.65)",
    },
  });
  const fade = 0.3;
  if (start != null) {
    line.style.opacity = "0";
    s.tl.fromTo(
      line,
      { opacity: 0 },
      { opacity: 1, duration: fade, ease: "none" },
      s.start + start,
    );
  }
  if (end != null)
    s.tl.fromTo(
      line,
      { opacity: 1 },
      { opacity: 0, duration: fade, ease: "none", immediateRender: false },
      s.start + Math.max(start ?? 0, end - fade),
    );
  (s.parts.sources ??= []).push(line);
  return line;
}

/**
 * Wait for the scene's images and videos (kit projects: push them on the
 * kit's ready list, S.loads, so the first frame waits for them).
 */
export function mediaReady(root, loads = []) {
  for (const m of root.querySelectorAll("img, video")) {
    const isImg = m.tagName === "IMG";
    // authored footage (a timed <video>) is framed by HyperFrames itself
    if (!isImg && m.hasAttribute("data-start")) continue;
    if (isImg && m.complete && m.naturalWidth) {
      loads.push(m.decode ? m.decode().catch(() => {}) : Promise.resolve());
      continue;
    }
    loads.push(
      new Promise((res) => {
        const done = () => res(isImg && m.decode ? m.decode().catch(() => {}) : undefined);
        m.addEventListener(isImg ? "load" : "loadeddata", done, { once: true });
        m.addEventListener("error", () => res(), { once: true });
      }),
    );
  }
  return loads;
}

/**
 * Run an archetype `build` inside an kit-style scene, whose scenes are
 * `build(S)` frame functions (kit.js: S.id, S.stage, S.dur, S.loads):
 * the archetype gets a full-frame root on S.stage at z-index `z` (default
 * STAGE_Z: above the kit's planes, below its titles and chips), the scene's
 * timeline window.__timelines[S.id], duration S.dur - start, seed S.id, and
 * its images go on S.loads so the kit's ready check waits for them.
 * ctx takes every setup option (axes, brand, camera, start, duration, seed,
 * z, tl, root). Returns the scene context.
 */
export function inKit(S, build, ctx = {}, params = {}) {
  const tl = ctx.tl ?? globalThis.__timelines?.[S.id];
  if (!tl) throw new Error(`inKit: no timeline at window.__timelines["${S.id}"]`);
  const start = ctx.start ?? 0;
  const root =
    ctx.root ??
    el("div", S.stage, {
      "data-layout-allow-overflow": "",
      css: {
        position: "absolute",
        left: "0",
        top: "0",
        width: `${W}px`,
        height: `${H}px`,
        zIndex: String(ctx.z ?? STAGE_Z),
      },
    });
  let s;
  try {
    s = build(
      { seed: S.id, ...ctx, root, tl, start, duration: ctx.duration ?? S.dur - start },
      params,
    );
  } catch (e) {
    // a kit's mount() catches build errors and renders on: show the error on
    // the frame so a half-built scene cannot pass for a finished one
    failCard(root, `${ctx.archetype ?? "archetype"} (${S.id}): ${e.message}`);
    throw e;
  }
  if (Array.isArray(S.loads)) mediaReady(root, S.loads);
  return s;
}

/** A full-frame error card: a build error is visible in every frame and contact sheet. */
export function failCard(root, message) {
  root.textContent = "";
  return el("div", root, {
    "data-arc-error": "",
    text: `ARCHETYPE ERROR: ${message}`,
    css: {
      position: "absolute",
      inset: "0",
      zIndex: "999",
      padding: "120px",
      background: "#5a0000",
      color: "#fff",
      fontFamily: "monospace",
      fontSize: "40px",
      lineHeight: "1.3",
    },
  });
}
