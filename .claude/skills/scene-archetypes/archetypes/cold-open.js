// cold-open: the hook. Frame 0 is already moving on the subject; a punch-in
// and impact on the hook word, then the hook line slams in. Usually the hero
// moment of an episode: use this only when a custom open is not warranted.
// Engine: camera-frame.js (shots, impact).
import { setup, plane, media, text, cameraKeys, C, plateBox } from "../core.js";

/** p: { src, video, hook (text), punch (s), subject: { src, x, y, w, h } } */
export function build(ctx, p) {
  const s = setup({ ...ctx, archetype: "cold-open" });
  media(plane(s, 1300), p.src, { ...plateBox(s.axes.layout), video: p.video });
  if (p.subject)
    media(plane(s, 950), p.subject.src, { ...p.subject, css: { objectFit: "contain" } });
  const punch = p.punch ?? Math.min(1.2, s.duration * 0.4);
  const line = text(s.overlay, p.hook, {
    role: "display",
    size: 92,
    css: {
      left: "120px",
      right: "120px",
      bottom: "150px",
      textAlign: "center",
      textShadow: "0 4px 24px rgba(0,0,0,0.6)",
      opacity: "0",
    },
  });
  s.tl.fromTo(
    line,
    { opacity: 0, scale: 1.25 },
    { opacity: 1, scale: 1, duration: 0.22, ease: "back.out" },
    s.start + punch + 0.08,
  );
  const keys = C.sequence(
    cameraKeys(s.axes.camera, 0, s.duration, { amount: 1.2 }),
    C.shots.punchIn({ t: punch, amount: 0.12 }),
  );
  const base = C.cameraTrack(keys);
  HFGsapFrame.addRenderTrack(
    s.tl,
    (t) =>
      C.applyLayers(s.layers, C.addCam(base(t), C.impact(t, punch, { amp: 10 })), {
        width: 1920,
        height: 1080,
      }),
    { start: s.start, duration: s.duration },
  );
  return s;
}
