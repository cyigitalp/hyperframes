// specimen: an object (fossil, bone, rock, tool) on a plinth of light, turned
// or racked by the camera, its details annotated one by one with an evidence
// badge. Engine: camera-frame.js.
import { setup, plane, media, el, annotate, badge, caption, runCamera } from "../core.js";

/**
 * p: { src (cut-out, transparent), size: [w, h], bg, badge, title, sub,
 *      details: [{ x, y, w, h, label, at }] (offsets from the specimen box) }
 */
export function build(ctx, p) {
  const s = setup({ ...ctx, archetype: "specimen" });
  const [w, h] = p.size ?? [900, 640];
  const c = s.box.subject;
  const x = c.x - w / 2;
  const y = c.y - h / 2;
  const back = plane(s, 1800);
  if (p.bg) media(back, p.bg, { x: -300, y: -170, w: 2520, h: 1420, css: { opacity: "0.45" } });
  el("div", back, {
    css: {
      position: "absolute",
      left: `${c.x - 700}px`,
      top: `${c.y - 420}px`,
      width: "1400px",
      height: "840px",
      background: "radial-gradient(ellipse, var(--arc-paper) 0%, rgba(0,0,0,0) 68%)",
    },
  });
  const obj = media(plane(s, 1000), p.src, { x, y, w, h, css: { objectFit: "contain" } });
  s.tl.fromTo(
    obj,
    { opacity: 0, scale: 0.94 },
    { opacity: 1, scale: 1, duration: 0.8 * s.pace, ease: "power2.out" },
    s.start + 0.1,
  );
  if (p.badge) badge(s, p.badge, { at: 0.4 });
  (p.details ?? []).forEach((d, i) =>
    annotate(s, { ...d, x: x + d.x, y: y + d.y, at: d.at ?? 1 + i * 1.1 * s.pace }),
  );
  if (p.title) caption(s, p.title, { at: 0.7, sub: p.sub, size: 46 });
  runCamera(s, { amount: 0.8, focus: [700, 1000] });
  return s;
}
