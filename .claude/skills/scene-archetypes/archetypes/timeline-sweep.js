// timeline-sweep: a time axis (years or millions of years) swept by a marker
// that lights each event as it passes. Engines: data-frame.js (HFDataFrame:
// scaleLinear, progress, formatNumber) for exact positions and labels,
// camera-frame.js for the drift along the axis.
import { setup, plane, el, text, caption, runCamera } from "../core.js";

/**
 * p: { range: [from, to] (e.g. [541, 0] Ma, older first), unit ("Ma"),
 *      events: [{ at (value), label, major }], title, sub, decimals,
 *      years (true: calendar years, no thousands separator) }
 */
export function build(ctx, p) {
  const s = setup({ ...ctx, archetype: "timeline-sweep" });
  const D = HFDataFrame;
  const c = s.brand.colors;
  // layout moves the axis, never under the title (top left)
  const [x0, x1] = s.axes.layout === "split" ? [420, 1500] : [160, 1760];
  const y = { "thirds-left": 700, split: 480 }[s.axes.layout] ?? 600;
  const X = D.scaleLinear(p.range, [x0, x1]);
  const lay = plane(s, 1000);
  const axis = el("div", lay, {
    css: {
      position: "absolute",
      left: `${x0}px`,
      top: `${y}px`,
      width: `${x1 - x0}px`,
      height: "4px",
      background: c.muted,
      transformOrigin: "0 50%",
    },
  });
  const fill = el("div", lay, {
    css: {
      position: "absolute",
      left: `${x0}px`,
      top: `${y - 1}px`,
      width: `${x1 - x0}px`,
      height: "6px",
      background: c.accent,
      transformOrigin: "0 50%",
      transform: "scaleX(0)",
    },
  });
  const num = (v) =>
    p.years ? String(D.roundTo(v, 0)) : D.formatNumber(v, { decimals: p.decimals ?? 0 });
  const fmt = (v) => `${num(v)}${p.unit ? ` ${p.unit}` : ""}`;
  const sweep = [0.5, Math.max(1.5, s.duration - 1.6) * s.pace];
  s.tl.fromTo(
    axis,
    { scaleX: 0 },
    { scaleX: 1, duration: 0.5 * s.pace, ease: "power2.out" },
    s.start,
  );
  s.tl.fromTo(
    fill,
    { scaleX: 0 },
    { scaleX: 1, duration: sweep[1], ease: "none" },
    s.start + sweep[0],
  );
  const span = p.range[1] - p.range[0];
  (p.events ?? []).forEach((e, i) => {
    const x = X(e.at);
    const when = s.start + sweep[0] + ((e.at - p.range[0]) / span) * sweep[1];
    const up = i % 2 === 0;
    const tick = el("div", lay, {
      css: {
        position: "absolute",
        left: `${x - 2}px`,
        top: `${up ? y - 70 : y + 8}px`,
        width: "4px",
        height: "62px",
        background: c.accent,
        transformOrigin: up ? "50% 100%" : "50% 0",
      },
    });
    const lab = text(lay, e.label, {
      role: e.major ? "heading" : "body",
      size: e.major ? 40 : 30,
      css: {
        left: `${x - 300}px`,
        width: "600px",
        textAlign: "center",
        whiteSpace: "nowrap",
        top: `${up ? y - 176 : y + 80}px`,
      },
    });
    const val = text(lay, fmt(e.at), {
      role: "body",
      size: 28,
      color: "var(--arc-muted)",
      css: {
        left: `${x - 120}px`,
        width: "240px",
        textAlign: "center",
        top: `${up ? y - 116 : y + 132}px`,
      },
    });
    s.tl.fromTo(tick, { scaleY: 0 }, { scaleY: 1, duration: 0.25, ease: "power2.out" }, when);
    s.tl.fromTo(
      [lab, val],
      { opacity: 0, y: up ? 12 : -12 },
      { opacity: 1, y: 0, duration: 0.35, stagger: 0.06, ease: "power3.out" },
      when + 0.05,
    );
  });
  const ends = p.range.map((v, i) =>
    text(lay, fmt(v), {
      role: "body",
      size: 28,
      color: "var(--arc-muted)",
      css: {
        left: `${(i ? x1 : x0) - 100}px`,
        width: "200px",
        textAlign: "center",
        top: `${y + 20}px`,
      },
    }),
  );
  s.tl.fromTo(ends, { opacity: 0 }, { opacity: 1, duration: 0.4 }, s.start + 0.3);
  if (p.title)
    caption(s, p.title, {
      at: 0.2,
      sub: p.sub,
      size: 50,
      box: { x: 160, y: 110, w: 1600, align: "left" },
    });
  runCamera(s, { amount: 0.5 });
  return s;
}
