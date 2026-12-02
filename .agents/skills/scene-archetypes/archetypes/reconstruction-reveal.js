// reconstruction-reveal: the evidence first (fossil, trace, document) with
// its badge, then the reconstruction revealed over it and labelled as one.
// The label is required: a recreation always says so on screen.
// Engine: camera-frame.js.
import { setup, plane, media, badge, caption, runCamera, annotate, plateBox } from "../core.js";

/**
 * p: { evidence, reconstruction, evidenceLabel, reconLabel, at (reveal s),
 *      target: { x, y, w, h, label }, title, sub }
 */
export function build(ctx, p) {
  if (!p.reconLabel)
    throw new Error(
      'reconstruction-reveal: reconLabel is required (e.g. "Artist\'s reconstruction")',
    );
  const s = setup({ ...ctx, archetype: "reconstruction-reveal" });
  const at = p.at ?? s.duration * 0.45;
  const box = plateBox(s.axes.layout);
  const ev = media(plane(s, 1100), p.evidence, box);
  const rec = media(plane(s, 1000), p.reconstruction, {
    ...box,
    css: { clipPath: "inset(0 100% 0 0)" },
  });
  const evBadge = badge(s, p.evidenceLabel ?? "Evidence", { at: 0.3 });
  if (p.target) annotate(s, { ...p.target, at: 0.9 });
  const d = 1.1 * s.pace;
  const t = s.start + at;
  if (s.axes.transitionIn === "blur" || s.axes.grade === "archival")
    s.tl.fromTo(
      rec,
      { clipPath: "inset(0 0% 0 0)", opacity: 0 },
      { opacity: 1, duration: d, ease: "sine.inOut" },
      t,
    );
  else
    s.tl.fromTo(
      rec,
      { clipPath: "inset(0 100% 0 0)" },
      { clipPath: "inset(0 0% 0 0)", duration: d, ease: "power2.inOut" },
      t,
    );
  s.tl.to(ev, { opacity: 0.0, duration: d, ease: "none" }, t + d * 0.5);
  s.tl.to(evBadge, { opacity: 0, duration: 0.3 }, t + d * 0.5);
  badge(s, p.reconLabel, { at: at + d * 0.6, kind: "recreation" });
  if (p.title) caption(s, p.title, { at: at + d, sub: p.sub });
  runCamera(s, { focus: [1000, 1100] });
  return s;
}
