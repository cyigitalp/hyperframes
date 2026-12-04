// cold-open: the hook. Frame 0 is already moving on the subject; a punch-in
// and impact on the hook word, then the hook line slams in. Usually the hero
// moment of an episode: use this only when a custom open is not warranted.
// Engine: camera-frame.js (shots, impact).
import {
  setup,
  plane,
  media,
  text,
  cameraKeys,
  cameraPlan,
  cameraFit,
  cameraOptions,
  mergeKeys,
  driveCamera,
  C,
  plateBox,
} from "../core.js";

/**
 * p: { src (a path, or an authored <video> element: footage), hook (text), punch (s), subject: { src, x, y, w, h },
 *      camera (see runCamera; the move starts at speed, rampIn 0) }
 * s.parts: { plate, plateLayer, subject, subjectLayer, hook }
 */
export function build(ctx, p) {
  const s = setup({ ...ctx, archetype: "cold-open" });
  const P = s.parts;
  P.plateLayer = plane(s, 1300);
  P.plate = media(P.plateLayer, p.src, { ...plateBox(s.axes.layout), video: p.video });
  s.cover = [{ ...plateBox(s.axes.layout), depth: 1300 }];
  if (p.subject) {
    P.subjectLayer = plane(s, 950);
    P.subject = media(P.subjectLayer, p.subject.src, {
      ...p.subject,
      css: { objectFit: "contain" },
    });
  }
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
  P.hook = line;
  s.tl.fromTo(
    line,
    { opacity: 0, scale: 1.25 },
    { opacity: 1, scale: 1, duration: 0.22, ease: "back.out" },
    s.start + punch + 0.08,
  );
  const o = cameraOptions({ rampIn: 0 }, s.cameraOpt, p.camera);
  const move = o.move ?? s.axes.camera;
  const plan = cameraPlan(move, s.duration, { rampIn: 0 });
  const amount = o.keys ? null : (o.amount ?? Math.max(1.2, plan.amount));
  const travel = o.keys ? null : (o.travel ?? (o.amount != null ? 0 : plan.travel));
  const make = (k) =>
    mergeKeys(
      cameraKeys(move, 0, s.duration, {
        amount: amount * k,
        travel: travel * k,
        focus: o.focus,
        profile: o.profile,
        rampIn: o.rampIn,
        rampOut: o.rampOut,
      }),
      C.shots.punchIn({ t: punch, amount: 0.12 }),
    );
  const fit = o.keys || o.amount != null ? 1 : cameraFit(s, make);
  const keys = o.keys ?? make(fit);
  const base = C.cameraTrack(keys);
  driveCamera(s, (t) => C.addCam(base(t), C.impact(t, punch, { amp: 10 })), {
    move: o.keys ? "keys" : move,
    amount: amount == null ? null : +(amount * fit).toFixed(3),
    travel: travel == null ? null : +(travel * fit).toFixed(3),
    keys,
    fit,
  });
  return s;
}
