// mascot-beat: a short reaction beat for a rigged character: the cause
// appears, a still beat, the reaction (look, expression, take or gesture),
// a settle and natural blinks. The default reactions do not speak; a channel
// whose character is silent passes `silent: true`, and a talk preset in
// `actions` is then refused. Engines: rig-frame.js (createRig, presets, mountRig),
// camera-frame.js for the framing move.
import * as R from "../rig-frame.js";
import { setup, plane, el, media, annotate, runCamera } from "../core.js";

const REACTIONS = {
  surprised: (t, dir) => [
    { preset: "look", start: t, dx: dir * 0.8, dy: -0.1 },
    { preset: "expression", start: t + 0.12, emotion: "surprised" },
    { preset: "take", start: t + 0.12, kind: "double-take", dir },
  ],
  curious: (t, dir) => [
    { preset: "look", start: t, dx: dir * 0.7 },
    { preset: "expression", start: t + 0.2, emotion: "happy", intensity: 0.6 },
    { preset: "gesture", start: t + 0.5, type: "point", side: dir > 0 ? "R" : "L" },
  ],
  worried: (t, dir) => [
    { preset: "look", start: t, dx: dir * 0.6, dy: 0.2 },
    { preset: "expression", start: t + 0.15, emotion: "worried" },
    { preset: "take", start: t + 0.4, kind: "deflate", dir },
  ],
  smug: (t, dir) => [
    { preset: "look", start: t, dx: -dir * 0.5 },
    { preset: "expression", start: t + 0.1, emotion: "smug" },
    { preset: "gesture", start: t + 0.35, type: "present", side: dir > 0 ? "R" : "L" },
  ],
  delighted: (t, dir) => [
    { preset: "expression", start: t + 0.08, emotion: "happy" },
    { preset: "hop", start: t + 0.2 },
    { preset: "gesture", start: t + 0.9, type: "fist-pump", side: dir > 0 ? "R" : "L" },
  ],
};
export const REACTION_NAMES = Object.keys(REACTIONS);

/**
 * p: { character: rig spec (e.g. pip() or a channel rig), reaction, at (cause
 *      time, s), cause: { src, label, x, y, w, h }, actions (override list for
 *      R.perform), scale, bg, camera (see runCamera) }
 * s.parts: { bg, cause, rig, view, svg, rigLayer, annotations }
 */
export function build(ctx, p) {
  const s = setup({ ...ctx, archetype: "mascot-beat" });
  const P = s.parts;
  const at = p.at ?? 0.6;
  const causeLeft = s.axes.layout === "thirds-right" || s.axes.layout === "split";
  const dir = causeLeft ? -1 : 1;
  if (p.bg) {
    P.bg = media(plane(s, 1600), p.bg, {
      x: -260,
      y: -150,
      w: 2440,
      h: 1380,
      css: { opacity: "0.6" },
    });
    s.cover = [{ x: -260, y: -150, w: 2440, h: 1380, depth: 1600 }];
  }
  if (p.cause) {
    const cz = { w: 520, h: 520, ...p.cause };
    cz.x = p.cause.x ?? (causeLeft ? 200 : 1260);
    cz.y = p.cause.y ?? 300;
    const ce = media(plane(s, 1000), cz.src, { ...cz, css: { objectFit: "contain" } });
    P.cause = ce;
    s.tl.fromTo(
      ce,
      { opacity: 0, y: -40 },
      { opacity: 1, y: 0, duration: 0.35, ease: "back.out" },
      s.start + at - 0.35,
    );
    if (cz.label) annotate(s, { ...cz, at: at + 1.2 });
  }
  P.rigLayer = plane(s, 1000);
  s.anchor = P.rigLayer;
  const svg = el("svg", P.rigLayer, {
    svg: true,
    width: 1920,
    height: 1080,
    viewBox: "0 0 1920 1080",
    css: { position: "absolute", inset: "0", overflow: "visible" },
  });
  const x = p.x ?? (causeLeft ? 1300 : 600);
  const rig = R.createRig(p.character, { place: { x, y: 1000, scale: p.scale ?? 1 } });
  const acts =
    p.actions ??
    (REACTIONS[p.reaction ?? "surprised"] ?? REACTIONS.surprised)(at + 0.12 * s.pace, dir);
  if (p.silent && acts.some((a) => a.preset === "talk"))
    throw new Error("mascot-beat: this character is silent (silent: true), no talk preset");
  R.perform(rig, [{ preset: "blink", start: 0, end: s.duration, seed: 7 }, ...acts]);
  const view = R.mountRig(svg, rig, { idPrefix: `${s.root.id || "m"}-rig` });
  HFGsapFrame.addRenderTrack(s.tl, (t) => view.apply(t), { start: s.start, duration: s.duration });
  Object.assign(P, { rig, view, svg });
  runCamera(s, {}, p.camera);
  return s;
}
