// scale-compare: two to four things drawn at their true relative size on one
// baseline (a person, a bus, a dinosaur), the camera moving over them, with
// exact counted sizes. A standing thing is compared by height; a lying one
// (orient "length", e.g. an animal seen from the side) by length, with a
// bracket along it. Engines: data-frame.js (scaleLinear, countValue,
// formatNumber) for the sizes, camera-frame.js for the move.
import { setup, plane, el, media, text, caption, runCamera, sourceLine } from "../core.js";

/**
 * p: { items: [{ label, size (same unit for all), src (cut-out), aspect,
 *        orient: "height" (default) | "length", at (s, when it grows in),
 *        decimals, prefix ("~"), suffix (default " " + unit), text (a fixed
 *        value label instead of the count) }],
 *      unit ("m"), decimals, title, sub, source, labelSize (default 40),
 *      camera (see runCamera) }
 * aspect: width / height of a standing item; height / length of a lying one.
 * layout axis: centered spreads the items over the frame with the title on
 * top; split keeps them in the left 60% and puts the title at the right.
 * Value labels show the item's own number from the first frame they are
 * visible: the count runs while the item grows, and never shows 0 after.
 * s.parts: { layer, baseline, items: [{ figure, label, value, bracket }], title, source }
 */
export function build(ctx, p) {
  const s = setup({ ...ctx, archetype: "scale-compare" });
  const D = HFDataFrame;
  const c = s.brand.colors;
  const items = p.items;
  const biggest = Math.max(...items.map((i) => i.size));
  const split = s.axes.layout === "split";
  const base = 860;
  const area = split ? { x: 100, w: 1060 } : { x: 140, w: 1640 };
  const H = D.scaleLinear([0, biggest], [0, split ? 520 : 560]);
  const lay = plane(s, 1000);
  const P = s.parts;
  Object.assign(P, { layer: lay, items: [] });
  P.baseline = el("div", lay, {
    css: {
      position: "absolute",
      left: "-400px",
      width: "2720px",
      top: `${base}px`,
      height: "3px",
      background: c.muted,
    },
  });
  const gap = area.w / items.length;
  const tall = split ? 520 : 560;
  s.keep = [
    {
      x: area.x - 40,
      y: base - tall - 90,
      w: area.w + 80,
      h: tall + 90 + 40 + (p.labelSize ?? 40) * 2.3,
    },
  ];
  const labelSize = p.labelSize ?? 40;
  items.forEach((it, i) => {
    const lying = it.orient === "length";
    const len = Math.max(4, H(it.size));
    const [w, h] = lying ? [len, len * (it.aspect ?? 0.4)] : [len * (it.aspect ?? 0.5), len];
    const cx = area.x + gap * (i + 0.5);
    const box = { x: cx - w / 2, y: base - h, w, h };
    const fig = it.src
      ? media(lay, it.src, {
          ...box,
          css: { objectFit: "contain", objectPosition: lying ? "50% 100%" : "50% 100%" },
        })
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
    fig.style.transformOrigin = lying ? "0% 100%" : "50% 100%";
    const when = s.start + (it.at ?? 0.3 + i * 0.55 * s.pace);
    const grow = 0.55 * s.pace;
    s.tl.fromTo(
      fig,
      lying ? { scaleX: 0 } : { scaleY: 0 },
      { ...(lying ? { scaleX: 1 } : { scaleY: 1 }), duration: grow, ease: "power3.out" },
      when,
    );
    const lab = text(lay, it.label, {
      role: "heading",
      size: labelSize,
      css: {
        left: `${cx - 220}px`,
        width: "440px",
        textAlign: "center",
        top: `${base + 16}px`,
        opacity: "0",
      },
    });
    const dec = it.decimals ?? p.decimals ?? 1;
    const fmt = (v) =>
      `${it.prefix ?? ""}${D.formatNumber(v, { decimals: dec })}${it.suffix ?? (p.unit ? ` ${p.unit}` : "")}`;
    // the final value from the start: a killed or skipped count never leaves 0
    const val = text(lay, it.text ?? fmt(it.size), {
      role: "display",
      size: Math.round(labelSize * 0.9),
      color: "var(--arc-ink)",
      css: {
        left: `${cx - 220}px`,
        width: "440px",
        textAlign: "center",
        top: `${base + 24 + labelSize * 1.15}px`,
        opacity: "0",
        fontVariantNumeric: "tabular-nums",
      },
    });
    let bracket = null;
    if (lying) {
      // a length bracket along the subject, its value on it
      const by = box.y - 26;
      bracket = el("svg", lay, {
        svg: true,
        width: 1920,
        height: 1080,
        viewBox: "0 0 1920 1080",
        css: { position: "absolute", left: "0", top: "0", overflow: "visible", opacity: "0" },
      });
      el("path", bracket, {
        svg: true,
        d: `M${box.x} ${by + 16} L${box.x} ${by} L${box.x + w} ${by} L${box.x + w} ${by + 16}`,
        fill: "none",
        stroke: c.accent,
        "stroke-width": "5",
        "stroke-linecap": "round",
      });
      val.style.top = `${by - labelSize * 1.2}px`;
      val.style.color = "var(--arc-accent)";
      s.tl.fromTo(bracket, { opacity: 0 }, { opacity: 1, duration: 0.3 }, when + grow * 0.6);
    }
    if (it.text == null) {
      const o = { p: 0 };
      s.tl.fromTo(
        o,
        { p: 0 },
        {
          p: 1,
          duration: grow,
          ease: "power3.out",
          immediateRender: false,
          onUpdate: () => (val.textContent = fmt(D.countValue(0, it.size, o.p, dec))),
          onComplete: () => (val.textContent = fmt(it.size)),
        },
        when,
      );
    }
    s.tl.fromTo([lab, val], { opacity: 0 }, { opacity: 1, duration: 0.3 }, when);
    P.items.push({ figure: fig, label: lab, value: val, bracket });
  });
  if (p.title)
    P.title = caption(s, p.title, {
      at: 0.2,
      size: 48,
      sub: p.sub,
      box: split
        ? { x: 1240, y: 360, w: 600, align: "left" }
        : { x: 140, y: 80, w: 1640, align: "left" },
    });
  if (p.source) P.source = sourceLine(s, p.source);
  runCamera(s, {}, p.camera);
  return s;
}
