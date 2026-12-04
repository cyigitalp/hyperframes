// photo-push: a photo or footage plate in depth, pushed by the camera axis,
// with one annotated detail and a credit line. Engine: camera-frame.js.
import {
  setup,
  plane,
  media,
  annotate,
  caption,
  runCamera,
  sourceLine,
  plateBox,
} from "../core.js";

/**
 * p: { src (a path, or footage: the <video> element written in the composition
 *        HTML, see core media()), subject: { src, x, y, w, h }, foreground: src,
 *      target: { x, y, w, h, label, at, plane }, title, sub, titleAt (s, default 0.5),
 *      credit: string | [{ text, start, end }] (credits that change mid-scene),
 *      camera (see runCamera) }
 * target.plane: true puts the annotation on the plate's plane (or the
 * subject's, when there is one), so it stays on its detail while the camera
 * moves; the default is the fixed overlay.
 * s.parts: { plate, plateLayer, subject, subjectLayer, foreground,
 *            foregroundLayer, annotations, title, sources }
 */
export function build(ctx, p) {
  const s = setup({ ...ctx, archetype: "photo-push" });
  const P = s.parts;
  // the layout axis frames the plate (whole, cropped left or right, or a panel)
  P.plateLayer = plane(s, 1400);
  P.plate = media(P.plateLayer, p.src, { ...plateBox(s.axes.layout), video: p.video });
  s.cover = [{ ...plateBox(s.axes.layout), depth: 1400 }];
  s.anchor = P.plateLayer;
  if (p.subject) {
    P.subjectLayer = plane(s, 1000);
    P.subject = media(P.subjectLayer, p.subject.src, {
      ...p.subject,
      css: { objectFit: "contain" },
    });
    s.anchor = P.subjectLayer;
  }
  if (p.foreground) {
    P.foregroundLayer = plane(s, 620);
    P.foreground = media(P.foregroundLayer, p.foreground, { x: -120, y: -60, w: 2160, h: 1200 });
  }
  if (p.target) annotate(s, { ...p.target, at: p.target.at ?? 1.2 });
  if (p.title) P.title = caption(s, p.title, { at: p.titleAt ?? 0.5, sub: p.sub });
  for (const c of typeof p.credit === "string" ? [{ text: p.credit }] : (p.credit ?? []))
    sourceLine(s, c.text, c);
  runCamera(s, { focus: [620, 1400] }, p.camera);
  return s;
}
