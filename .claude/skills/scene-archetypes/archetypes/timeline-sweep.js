// timeline-sweep: a time axis (years or millions of years) swept by a marker
// that lights each event as it passes. Engines: data-frame.js (HFDataFrame:
// scaleLinear, formatNumber) for exact positions and labels, camera-frame.js
// for the move along the axis.
import { setup, plane, el, text, caption, runCamera } from "../core.js";

/**
 * p: { range: [from, to] (e.g. [541, 0] Ma, older first), unit ("Ma"),
 *      events: [{ at (value), label, major, t (s: when it lights, e.g. on its
 *        narration word), side: "above" | "below" }],
 *      side: "alternate" (default) | "above" | "below" (all events),
 *      ends: false hides the range end labels, faint: true mutes the event
 *      labels (the value is the primary type either way), valueSize (44),
 *      title, sub, decimals, years (true: calendar years, no thousands
 *      separator), camera (see runCamera) }
 * The sweep passes each event at its `t`: between timed events it runs at
 * a constant pace, so the marker follows the narration.
 * s.parts: { layer, axis, fill, events: [{ tick, label, value, x, t, above }],
 *            ends, title, X (value -> stage x), y (axis y), timeOf (value -> s) }
 * Hooks: put a bracket, an image or a period band on s.parts.layer at
 * X(value) and y; reveal it at timeOf(value).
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
  const P = s.parts;
  s.keep = [{ x: x0 - 100, y: y - 200, w: x1 - x0 + 200, h: 400 }];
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
  const span = p.range[1] - p.range[0];
  const frac = (v) => (v - p.range[0]) / span;
  // knots (time, fraction of the axis): the sweep's ends plus every timed event
  let knots = [
    [sweep[0], 0],
    ...(p.events ?? []).filter((e) => e.t != null).map((e) => [e.t, frac(e.at)]),
    [sweep[0] + sweep[1], 1],
  ].sort((a, b) => a[1] - b[1]);
  knots = knots.filter((k, i) => i === 0 || k[0] > knots[i - 1][0]);
  const timeOf = (v) => {
    const f = frac(v);
    for (let i = 1; i < knots.length; i++)
      if (f <= knots[i][1] || i === knots.length - 1) {
        const [ta, fa] = knots[i - 1];
        const [tb, fb] = knots[i];
        return ta + ((tb - ta) * (f - fa)) / (fb - fa || 1);
      }
    return knots[0][0];
  };
  s.tl.fromTo(
    axis,
    { scaleX: 0 },
    { scaleX: 1, duration: 0.5 * s.pace, ease: "power2.out" },
    s.start,
  );
  for (let i = 1; i < knots.length; i++)
    s.tl.fromTo(
      fill,
      { scaleX: knots[i - 1][1] },
      {
        scaleX: knots[i][1],
        duration: knots[i][0] - knots[i - 1][0],
        ease: "none",
        immediateRender: i === 1,
      },
      s.start + knots[i - 1][0],
    );
  const vSize = p.valueSize ?? 44;
  const events = (p.events ?? []).map((e, i) => {
    const x = X(e.at);
    const when = s.start + (e.t ?? timeOf(e.at));
    const side = e.side ?? (p.side === "above" || p.side === "below" ? p.side : null);
    const up = side ? side === "above" : i % 2 === 0;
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
    // the value is the primary type, next to the tick; the label beyond it
    const lSize = e.major ? 34 : 30;
    const valTop = up ? y - 78 - vSize * 1.12 : y + 78;
    const labTop = up ? valTop - lSize * 1.12 - 6 : valTop + vSize * 1.12 + 6;
    const val = text(lay, fmt(e.at), {
      role: "display",
      size: vSize,
      color: e.major ? "var(--arc-accent)" : "var(--arc-ink)",
      css: {
        left: `${x - 200}px`,
        width: "400px",
        textAlign: "center",
        top: `${valTop}px`,
        whiteSpace: "nowrap",
        fontVariantNumeric: "tabular-nums",
      },
    });
    const lab = text(lay, e.label, {
      role: e.major ? "heading" : "body",
      size: lSize,
      color: p.faint ? "var(--arc-muted)" : "var(--arc-ink)",
      css: {
        left: `${x - 300}px`,
        width: "600px",
        textAlign: "center",
        whiteSpace: "nowrap",
        top: `${labTop}px`,
      },
    });
    s.tl.fromTo(tick, { scaleY: 0 }, { scaleY: 1, duration: 0.25, ease: "power2.out" }, when);
    s.tl.fromTo(
      [val, lab],
      { opacity: 0, y: up ? 12 : -12 },
      { opacity: 1, y: 0, duration: 0.35, stagger: 0.06, ease: "power3.out" },
      when + 0.05,
    );
    return { tick, label: lab, value: val, x, t: when - s.start, above: up };
  });
  const ends =
    p.ends === false
      ? []
      : p.range.map((v, i) =>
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
  if (ends.length) s.tl.fromTo(ends, { opacity: 0 }, { opacity: 1, duration: 0.4 }, s.start + 0.3);
  Object.assign(P, { layer: lay, axis, fill, events, ends, X, y, timeOf });
  if (p.title)
    P.title = caption(s, p.title, {
      at: 0.2,
      sub: p.sub,
      size: 50,
      box: { x: 160, y: 110, w: 1600, align: "left" },
    });
  runCamera(s, {}, p.camera);
  return s;
}
