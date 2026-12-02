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
 * p: { src, video, subject: { src, x, y, w, h }, foreground: src,
 *      target: { x, y, w, h, label, at }, title, sub, credit }
 */
export function build(ctx, p) {
  const s = setup({ ...ctx, archetype: "photo-push" });
  // the layout axis frames the plate (whole, cropped left or right, or a panel)
  media(plane(s, 1400), p.src, { ...plateBox(s.axes.layout), video: p.video });
  if (p.subject)
    media(plane(s, 1000), p.subject.src, { ...p.subject, css: { objectFit: "contain" } });
  if (p.foreground) media(plane(s, 620), p.foreground, { x: -120, y: -60, w: 2160, h: 1200 });
  if (p.target) annotate(s, { ...p.target, at: p.target.at ?? 1.2 });
  if (p.title) caption(s, p.title, { at: 0.5, sub: p.sub });
  if (p.credit) sourceLine(s, p.credit);
  runCamera(s, { focus: [620, 1400] });
  return s;
}
