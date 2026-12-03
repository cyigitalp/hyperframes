// index.js: one entry point for every archetype module.
//   import { scene } from "./scene-archetypes/index.js";
//   scene("map-move", { root, tl, duration, seed, axes, brand }, params);
//   kitScene(S, "chapter-card", { axes, brand }, params);  // inside a kit build(S)
import { build as photoPush } from "./archetypes/photo-push.js";
import { build as specimen } from "./archetypes/specimen.js";
import { build as mapMove } from "./archetypes/map-move.js";
import { build as timelineSweep } from "./archetypes/timeline-sweep.js";
import { build as dataChart } from "./archetypes/data-chart.js";
import { build as scaleCompare } from "./archetypes/scale-compare.js";
import { build as reconstructionReveal } from "./archetypes/reconstruction-reveal.js";
import { build as mascotBeat } from "./archetypes/mascot-beat.js";
import { build as chapterCard } from "./archetypes/chapter-card.js";
import { build as coldOpen } from "./archetypes/cold-open.js";
import { inKit } from "./core.js";

export { ARCHETYPES, AXES, resolveAxes, planAxes } from "./axes.js";

export const BUILDERS = {
  "photo-push": photoPush,
  specimen,
  "map-move": mapMove,
  "timeline-sweep": timelineSweep,
  "data-chart": dataChart,
  "scale-compare": scaleCompare,
  "reconstruction-reveal": reconstructionReveal,
  "mascot-beat": mascotBeat,
  "chapter-card": chapterCard,
  "cold-open": coldOpen,
};

/** Build one archetype scene into ctx.root on ctx.tl. Returns the scene context. */
export function scene(name, ctx, params = {}) {
  const b = BUILDERS[name];
  if (!b) throw new Error(`unknown archetype "${name}" (have ${Object.keys(BUILDERS).join(", ")})`);
  return b(ctx, params);
}

/**
 * Build one archetype inside an E01-style kit scene (build(S)): see core.js
 * inKit (root on S.stage, timeline window.__timelines[S.id], images on S.loads).
 */
export function kitScene(S, name, ctx = {}, params = {}) {
  const b = BUILDERS[name];
  if (!b) throw new Error(`unknown archetype "${name}" (have ${Object.keys(BUILDERS).join(", ")})`);
  return inKit(S, b, { archetype: name, ...ctx }, params);
}
