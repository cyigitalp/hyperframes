// axes.js: the archetype list and their variation axes, with seeded defaults.
// Pure ES module (no DOM, clock or randomness): plan-check.mjs reads it in
// Node and the archetype modules read it in the browser, so a plan and its
// render resolve the same axis values.

export const AXES = {
  camera: ["push", "drift", "orbit", "rack", "pull", "lock"],
  layout: ["thirds-left", "thirds-right", "centered", "split"],
  grade: ["neutral", "warm", "cool", "dusk", "archival"],
  annotation: ["callout", "bracket", "underline", "chip", "none"],
  transitionIn: ["cut", "fade", "push", "wipe", "blur"],
  transitionOut: ["cut", "fade", "push", "wipe", "blur"],
  pacing: ["calm", "standard", "brisk"],
};

/**
 * The archetypes. `axes` narrows an axis to the values that suit the shape
 * (first value = most typical); an axis left out takes every value in AXES.
 * `helpers` names the existing engines the module drives, never re-implements.
 */
export const ARCHETYPES = {
  "photo-push": {
    label: "Photo or footage push with annotation",
    helpers: ["camera-frame"],
    axes: {
      camera: ["push", "drift", "pull", "rack"],
      annotation: ["callout", "bracket", "chip", "underline", "none"],
    },
  },
  specimen: {
    label: "Specimen or fossil inspection",
    helpers: ["camera-frame"],
    axes: {
      camera: ["orbit", "rack", "push", "drift"],
      layout: ["centered", "thirds-left", "thirds-right"],
    },
  },
  "map-move": {
    label: "Map or palaeogeography move",
    helpers: ["map-frame", "gsap-frame"],
    axes: { camera: ["push", "pull", "drift"], annotation: ["callout", "chip", "none"] },
  },
  "timeline-sweep": {
    label: "Timeline sweep",
    helpers: ["data-frame", "camera-frame"],
    axes: { camera: ["drift", "push", "lock"], layout: ["centered", "thirds-left", "split"] },
  },
  "data-chart": {
    label: "Data chart build",
    helpers: ["data-frame", "gsap-frame"],
    axes: {
      camera: ["lock", "push", "drift"],
      layout: ["centered", "thirds-left", "thirds-right"],
    },
  },
  "scale-compare": {
    label: "Scale comparison",
    helpers: ["camera-frame", "data-frame"],
    axes: { camera: ["pull", "drift", "lock"], layout: ["split", "centered"] },
  },
  "reconstruction-reveal": {
    label: "Reconstruction reveal with evidence badge",
    helpers: ["camera-frame"],
    axes: {
      camera: ["push", "pull", "rack", "drift"],
      layout: ["centered", "thirds-left", "thirds-right"],
    },
  },
  "mascot-beat": {
    label: "Mascot reaction beat",
    helpers: ["rig-frame", "camera-frame"],
    axes: { camera: ["lock", "push", "drift"], annotation: ["none", "chip"] },
  },
  "chapter-card": {
    label: "Chapter or part card",
    helpers: ["camera-frame"],
    axes: {
      camera: ["drift", "push", "lock"],
      layout: ["centered", "thirds-left"],
      annotation: ["underline", "none"],
    },
  },
  "cold-open": {
    label: "Cold-open hook",
    helpers: ["camera-frame"],
    axes: {
      camera: ["push", "pull", "rack"],
      layout: ["centered", "thirds-left", "thirds-right"],
      transitionIn: ["cut"],
      pacing: ["brisk", "standard"],
    },
  },
};

/** Values allowed for one axis of one archetype. */
export function allowed(archetype, axis) {
  return ARCHETYPES[archetype]?.axes?.[axis] ?? AXES[axis];
}

/** FNV-1a 32-bit hash of a string: the seed for one scene's axes. */
export function hash(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** mulberry32: the same seeded PRNG as gsap-frame.js seededRandom. */
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Resolve every axis for one use of an archetype. Declared values win (and
 * must be allowed); the rest are seeded from `seed` (any string or number,
 * usually "<episode>:<scene id>"), so each scene gets its own look.
 */
export function resolveAxes(archetype, { seed = archetype, axes = {} } = {}) {
  if (!ARCHETYPES[archetype]) throw new Error(`unknown archetype "${archetype}"`);
  const r = rng(hash(`${archetype}|${seed}`));
  const out = {};
  for (const axis of Object.keys(AXES)) {
    const vals = allowed(archetype, axis);
    const pick = vals[Math.floor(r() * vals.length)];
    if (axes[axis] != null) {
      if (!vals.includes(axes[axis]))
        throw new Error(`${archetype}: ${axis} "${axes[axis]}" is not one of ${vals.join(", ")}`);
      out[axis] = axes[axis];
    } else out[axis] = pick;
  }
  return out;
}

/**
 * Resolve axes for a whole plan, scene by scene. Seeded values are nudged so
 * no undeclared repeat of an archetype copies an earlier use's camera and
 * layout, and no two adjacent uses share a camera path. Declared values are
 * never changed (plan-check reports those clashes instead).
 * scenes: [{ id, archetype, axes }] -> Map(id -> axes)
 */
export function planAxes(scenes, { seed = "episode" } = {}) {
  const out = new Map();
  const seen = [];
  let prev = null;
  for (const s of scenes) {
    if (!s.archetype || !ARCHETYPES[s.archetype]) {
      prev = null;
      continue;
    }
    const declared = s.axes ?? {};
    const a = resolveAxes(s.archetype, { seed: `${seed}:${s.id}`, axes: declared });
    const cams = allowed(s.archetype, "camera");
    const lays = allowed(s.archetype, "layout");
    const clash = () =>
      (prev && prev.archetype === s.archetype && prev.axes.camera === a.camera) ||
      seen.some(
        (u) =>
          u.archetype === s.archetype && u.axes.camera === a.camera && u.axes.layout === a.layout,
      );
    for (let i = 0; i < cams.length * lays.length && clash(); i++) {
      if (declared.camera == null) a.camera = cams[(cams.indexOf(a.camera) + 1) % cams.length];
      if (clash() && declared.layout == null && i % cams.length === cams.length - 1)
        a.layout = lays[(lays.indexOf(a.layout) + 1) % lays.length];
      if (declared.camera != null && declared.layout != null) break;
    }
    out.set(s.id, a);
    prev = { archetype: s.archetype, axes: a };
    seen.push(prev);
  }
  return out;
}

/** Duration multiplier for entrances and builds at a pacing. */
export const PACE = { calm: 1.3, standard: 1, brisk: 0.7 };
