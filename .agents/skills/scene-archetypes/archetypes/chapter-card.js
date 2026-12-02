// chapter-card: a part or chapter card (kicker, title, subtitle) over an
// optional plate, in the brand's display face. Hero openers may stay custom.
// Engine: camera-frame.js for the plate drift.
import { setup, plane, media, text, el, runCamera } from "../core.js";

/** p: { kicker ("Part II"), title, subtitle, bg, bgOpacity } */
export function build(ctx, p) {
  const s = setup({ ...ctx, archetype: "chapter-card" });
  if (p.bg)
    media(plane(s, 1500), p.bg, {
      x: -220,
      y: -120,
      w: 2360,
      h: 1320,
      css: { opacity: String(p.bgOpacity ?? 0.5) },
    });
  const left = s.axes.layout === "thirds-left";
  const wrap = el("div", s.overlay, {
    css: {
      position: "absolute",
      left: left ? "160px" : "260px",
      width: left ? "1100px" : "1400px",
      top: "330px",
      textAlign: left ? "left" : "center",
    },
  });
  const rel = { position: "relative" };
  const k = text(wrap, p.kicker ?? "", {
    role: "heading",
    size: 34,
    color: "var(--arc-accent)",
    css: { ...rel, letterSpacing: "0.32em", textTransform: "uppercase" },
  });
  const t = text(wrap, p.title, {
    role: "display",
    size: 118,
    weight: 700,
    css: { ...rel, marginTop: "22px" },
  });
  const rule = el("div", wrap, {
    css: {
      ...rel,
      height: "4px",
      width: "360px",
      margin: left ? "34px 0 0 0" : "34px auto 0",
      background: "var(--arc-accent)",
      transformOrigin: left ? "0 50%" : "50% 50%",
    },
  });
  const sub = p.subtitle
    ? text(wrap, p.subtitle, {
        role: "body",
        size: 40,
        color: "var(--arc-ink)",
        css: { ...rel, marginTop: "26px" },
      })
    : null;
  const t0 = s.start + 0.35;
  const d = 0.7 * s.pace;
  s.tl.fromTo(
    k,
    { opacity: 0, letterSpacing: "0.6em" },
    { opacity: 1, letterSpacing: "0.32em", duration: d, ease: "power3.out" },
    t0,
  );
  s.tl.fromTo(
    t,
    { opacity: 0, y: 30, filter: "blur(8px)" },
    { opacity: 1, y: 0, filter: "blur(0px)", duration: d * 1.2, ease: "power3.out" },
    t0 + 0.2 * s.pace,
  );
  if (s.axes.annotation !== "none")
    s.tl.fromTo(
      rule,
      { scaleX: 0 },
      { scaleX: 1, duration: d, ease: "power2.inOut" },
      t0 + 0.6 * s.pace,
    );
  else rule.style.display = "none";
  if (sub)
    s.tl.fromTo(
      sub,
      { opacity: 0, y: 16 },
      { opacity: 1, y: 0, duration: d, ease: "power2.out" },
      t0 + 0.9 * s.pace,
    );
  runCamera(s, { amount: 0.6 });
  return s;
}
