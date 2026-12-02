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
 * ctx: { root, tl, duration, archetype, seed, axes, brand, start = 0 }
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
    css: { position: "absolute", inset: "0", overflow: "hidden", background: brand.colors.bg },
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
    box: layoutBox(axes.layout),
  };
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
 * Camera keys for a camera axis value over [t0, t1], built from
 * camera-frame.js shots. `focus` = [near, far] depths for a rack.
 */
export function cameraKeys(move, t0, t1, { amount = 1, focus = [600, 1000] } = {}) {
  const S = C.shots;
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

/** Drive all planes with the scene's camera axis (or `keys`) for its whole duration. */
export function runCamera(s, { keys, amount, focus } = {}) {
  const cam = C.cameraTrack(keys ?? cameraKeys(s.axes.camera, 0, s.duration, { amount, focus }));
  HFGsapFrame.addRenderTrack(
    s.tl,
    (t) => C.applyLayers(s.layers, cam(t), { width: W, height: H }),
    { start: s.start, duration: s.duration },
  );
  return cam;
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
 * Annotate a target box { x, y, w, h } (stage px) with the annotation axis:
 * callout (leader line + label), bracket (corner marks), underline, chip.
 * Annotations sit on the fixed overlay, so the camera does not scale them.
 */
export function annotate(s, { x, y, w = 0, h = 0, label, at = 1, style }) {
  const kind = style ?? s.axes.annotation;
  if (kind === "none" || !label) return null;
  const c = s.brand.colors;
  const d = 0.5 * s.pace;
  const t = s.start + at;
  const svg = el("svg", s.overlay, {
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
  const tag = (tx, ty, anchor = "left") => {
    const lab = text(s.overlay, label, {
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
    return lab;
  };
  if (kind === "callout") {
    const right = x + w / 2 < W / 2;
    const ex = right ? x + w + 220 : x - 220;
    const ey = Math.max(120, y - 90);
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

/** An image or video plane element filling a box, `cover`. */
export function media(parent, src, { x = 0, y = 0, w = W, h = H, video = false, css = {} } = {}) {
  return el(video ? "video" : "img", parent, {
    src,
    ...(video ? { muted: "", playsinline: "" } : { alt: "" }),
    css: {
      position: "absolute",
      left: `${x}px`,
      top: `${y}px`,
      width: `${w}px`,
      height: `${h}px`,
      objectFit: "cover",
      ...css,
    },
  });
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

/** Source or credit line, bottom right, at the 28 px reading floor. */
export function sourceLine(s, str) {
  return text(s.overlay, str, {
    role: "body",
    size: 28,
    color: "var(--arc-muted)",
    css: { right: "48px", bottom: "32px" },
  });
}
