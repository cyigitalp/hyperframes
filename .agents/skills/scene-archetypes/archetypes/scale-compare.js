// scale-compare: two to four things drawn at their true relative size on one
// baseline (a person, a bus, a dinosaur), the camera pulling out to the
// biggest, with exact counted sizes. Engines: data-frame.js (scaleLinear,
// countValue, formatNumber) for the sizes, camera-frame.js for the pull.
import { setup, plane, el, media, text, caption, runCamera, sourceLine } from "../core.js";

/**
 * p: { items: [{ label, size (same unit for all), src (cut-out), aspect (w/h) }],
 *      unit ("m"), decimals, title, sub, source }
 */
export function build(ctx, p) {
  const s = setup({ ...ctx, archetype: "scale-compare" });
  const D = HFDataFrame;
  const c = s.brand.colors;
  const items = p.items;
  const biggest = Math.max(...items.map((i) => i.size));
  const base = 900;
  const H = D.scaleLinear([0, biggest], [0, 600]);
  const lay = plane(s, 1000);
  el("div", lay, {
    css: {
      position: "absolute",
      left: "-400px",
      width: "2720px",
      top: `${base}px`,
      height: "3px",
      background: c.muted,
    },
  });
  const gap = 1640 / items.length;
  items.forEach((it, i) => {
    const h = Math.max(4, H(it.size));
    const w = h * (it.aspect ?? 0.5);
    const cx = 140 + gap * (i + 0.5);
    const box = { x: cx - w / 2, y: base - h, w, h };
    const fig = it.src
      ? media(lay, it.src, { ...box, css: { objectFit: "contain", objectPosition: "50% 100%" } })
      : el("div", lay, {
          css: {
            position: "absolute",
            left: `${box.x}px`,
            top: `${box.y}px`,
            width: `${w}px`,
            height: `${h}px`,
            background: i === items.length - 1 ? c.accent : c.accent2,
            borderRadius: "6px",
          },
        });
    fig.style.transformOrigin = "50% 100%";
    const when = s.start + 0.3 + i * 0.55 * s.pace;
    s.tl.fromTo(
      fig,
      { scaleY: 0 },
      { scaleY: 1, duration: 0.55 * s.pace, ease: "power3.out" },
      when,
    );
    const lab = text(lay, it.label, {
      role: "heading",
      size: 32,
      css: { left: `${cx - 160}px`, width: "320px", textAlign: "center", top: `${base + 16}px` },
    });
    const val = text(lay, "", {
      role: "body",
      size: 28,
      color: "var(--arc-muted)",
      css: { left: `${cx - 160}px`, width: "320px", textAlign: "center", top: `${base + 58}px` },
    });
    const o = { p: 0 };
    s.tl.fromTo(
      o,
      { p: 0 },
      {
        p: 1,
        duration: 0.55 * s.pace,
        ease: "power3.out",
        onUpdate: () =>
          (val.textContent = `${D.formatNumber(D.countValue(0, it.size, o.p, p.decimals ?? 1), { decimals: p.decimals ?? 1 })} ${p.unit ?? ""}`),
      },
      when,
    );
    s.tl.fromTo([lab, val], { opacity: 0 }, { opacity: 1, duration: 0.3 }, when);
  });
  if (p.title)
    caption(s, p.title, {
      at: 0.2,
      size: 48,
      sub: p.sub,
      box: { x: 140, y: 80, w: 1640, align: "left" },
    });
  if (p.source) sourceLine(s, p.source);
  runCamera(s, { amount: 0.8 });
  return s;
}
