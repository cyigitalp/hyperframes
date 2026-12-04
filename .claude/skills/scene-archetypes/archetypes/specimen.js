// specimen: an object (fossil, bone, rock, tool) on a plinth of light, turned
// or racked by the camera, its details annotated one by one with an evidence
// badge. Engine: camera-frame.js.
import { setup, plane, media, el, annotate, badge, caption, runCamera } from "../core.js";

/**
 * p: { src (cut-out, transparent), size: [w, h], bg, badge, title, sub,
 *      details: [{ x, y, w, h, label, at, plane }] (offsets from the specimen box),
 *      onSubject: true (every detail rides the subject plane), camera }
 * Overlays on the subject plane: s.parts.subjectPlane is the specimen's
 * camera plane (depth 1000) and s.parts.box its box { x, y, w, h } in stage
 * px at camera rest. Anything appended to the plane at box coordinates
 * (a scale bar, a ghost outline, a measurement bracket) moves with the
 * specimen; `annotate(s, { ..., plane: true })` attaches there too.
 * s.parts: { subjectPlane, object, box, back, bg, glow, badge, annotations, title }
 */
export function build(ctx, p) {
  const s = setup({ ...ctx, archetype: "specimen" });
  const P = s.parts;
  const [w, h] = p.size ?? [900, 640];
  const c = s.box.subject;
  const x = c.x - w / 2;
  const y = c.y - h / 2;
  const back = plane(s, 1800);
  P.back = back;
  if (p.bg) {
    P.bg = media(back, p.bg, { x: -300, y: -170, w: 2520, h: 1420, css: { opacity: "0.45" } });
    s.cover = [{ x: -300, y: -170, w: 2520, h: 1420, depth: 1800 }];
  }
  P.glow = el("div", back, {
    css: {
      position: "absolute",
      left: `${c.x - 700}px`,
      top: `${c.y - 420}px`,
      width: "1400px",
      height: "840px",
      background: "radial-gradient(ellipse, var(--arc-paper) 0%, rgba(0,0,0,0) 68%)",
    },
  });
  P.subjectPlane = plane(s, 1000);
  s.anchor = P.subjectPlane;
  P.box = { x, y, w, h };
  // the camera keeps the middle of the specimen in frame (its edges may crop on a push)
  s.keep = [{ x: x + w / 4, y: y + h / 4, w: w / 2, h: h / 2, depth: 1000 }];
  const obj = media(P.subjectPlane, p.src, { x, y, w, h, css: { objectFit: "contain" } });
  P.object = obj;
  s.tl.fromTo(
    obj,
    { opacity: 0, scale: 0.94 },
    { opacity: 1, scale: 1, duration: 0.8 * s.pace, ease: "power2.out" },
    s.start + 0.1,
  );
  if (p.badge) P.badge = badge(s, p.badge, { at: 0.4 });
  (p.details ?? []).forEach((d, i) =>
    annotate(s, {
      ...(p.onSubject ? { plane: true } : {}),
      ...d,
      x: x + d.x,
      y: y + d.y,
      at: d.at ?? 1 + i * 1.1 * s.pace,
    }),
  );
  if (p.title) P.title = caption(s, p.title, { at: 0.7, sub: p.sub, size: 46 });
  runCamera(s, { focus: [700, 1000] }, p.camera);
  return s;
}
