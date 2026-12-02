// data-chart: an exact bar or line build with counted value labels and a
// source line. Engine: data-frame.js (HFDataFrame: niceMax, ticks,
// scaleLinear, countValue, formatNumber, linePath); the camera axis drives
// a gentle move with camera-frame.js. For a richer chart, use the registry
// block data-chart (or its channel style layer) instead.
import { setup, plane, el, text, caption, runCamera, sourceLine } from "../core.js";

/**
 * p: { kind: "bar" | "line", data: [{ label, value }], unit, decimals,
 *      format: data-frame formatNumber opts, title, sub, source, highlight (label) }
 */
export function build(ctx, p) {
  const s = setup({ ...ctx, archetype: "data-chart" });
  const D = HFDataFrame;
  const c = s.brand.colors;
  const data = p.data;
  const max = D.niceMax(Math.max(...data.map((d) => d.value)));
  const left = s.axes.layout === "thirds-right" ? 820 : 200;
  const right = s.axes.layout === "thirds-left" ? 1100 : 1720;
  const top = 260;
  const base = 860;
  const Y = D.scaleLinear([0, max], [base, top]);
  const lay = plane(s, 1000);
  const svg = el("svg", lay, {
    svg: true,
    width: 1920,
    height: 1080,
    viewBox: "0 0 1920 1080",
    css: { position: "absolute", inset: "0", overflow: "visible" },
  });
  const fmt = (v) =>
    D.formatNumber(v, { decimals: p.decimals ?? 0, ...(p.format ?? {}) }) + (p.unit ?? "");
  const tk = D.ticks(max, 4);
  tk.forEach((v) => {
    el("line", svg, {
      svg: true,
      x1: left,
      x2: right,
      y1: Y(v),
      y2: Y(v),
      stroke: c.muted,
      "stroke-opacity": v ? "0.35" : "0.9",
      "stroke-width": v ? "1.5" : "3",
    });
    text(lay, fmt(v), {
      role: "body",
      size: 28,
      color: "var(--arc-muted)",
      css: { left: `${left - 150}px`, width: "130px", textAlign: "right", top: `${Y(v) - 16}px` },
    });
  });
  const step = (right - left) / data.length;
  const build0 = s.start + 0.4;
  const dur = 1.4 * s.pace;
  const labels = [];
  const proxy = { p: 0 };
  if ((p.kind ?? "bar") === "bar") {
    const bars = data.map((d, i) => {
      const x = left + step * i + step * 0.18;
      const w = step * 0.64;
      const on = p.highlight == null || p.highlight === d.label;
      const r = el("rect", svg, {
        svg: true,
        x,
        width: w,
        y: base,
        height: 0,
        fill: on ? c.accent : c.muted,
      });
      text(lay, d.label, {
        role: "body",
        size: 28,
        css: {
          left: `${x - 20}px`,
          width: `${w + 40}px`,
          textAlign: "center",
          top: `${base + 16}px`,
        },
      });
      labels.push(
        text(lay, fmt(0), {
          role: "heading",
          size: 34,
          css: {
            left: `${x - 40}px`,
            width: `${w + 80}px`,
            textAlign: "center",
            top: `${base - 48}px`,
          },
        }),
      );
      return r;
    });
    s.tl.fromTo(
      proxy,
      { p: 0 },
      {
        p: 1,
        duration: dur,
        ease: "power2.out",
        onUpdate: () =>
          data.forEach((d, i) => {
            const k = Math.min(1, Math.max(0, proxy.p * 1.3 - i * (0.3 / data.length)));
            const v = D.countValue(0, d.value, k, p.decimals ?? 0);
            bars[i].setAttribute("y", Y(v));
            bars[i].setAttribute("height", base - Y(v));
            labels[i].textContent = fmt(v);
            labels[i].style.top = `${Y(v) - 48}px`;
          }),
      },
      build0,
    );
  } else {
    const pts = data.map((d, i) => [left + step * (i + 0.5), Y(d.value)]);
    const line = el("path", svg, {
      svg: true,
      fill: "none",
      stroke: c.accent,
      "stroke-width": "6",
      "stroke-linejoin": "round",
    });
    const head = el("circle", svg, { svg: true, r: "10", fill: c.accent });
    data.forEach((d, i) =>
      text(lay, d.label, {
        role: "body",
        size: 28,
        css: {
          left: `${pts[i][0] - 80}px`,
          width: "160px",
          textAlign: "center",
          top: `${base + 16}px`,
        },
      }),
    );
    const tag = text(lay, "", {
      role: "heading",
      size: 36,
      css: { width: "220px", textAlign: "center" },
    });
    s.tl.fromTo(
      proxy,
      { p: 0 },
      {
        p: 1,
        duration: dur * 1.4,
        ease: "sine.inOut",
        onUpdate: () => {
          const r = D.linePath(pts, proxy.p);
          line.setAttribute("d", r.d);
          head.setAttribute("cx", r.head[0]);
          head.setAttribute("cy", r.head[1]);
          tag.textContent = fmt(
            D.roundTo(
              D.valueAt(
                data.map((d) => d.value),
                r.index,
              ),
              p.decimals ?? 0,
            ),
          );
          tag.style.left = `${r.head[0] - 110}px`;
          tag.style.top = `${r.head[1] - 64}px`;
        },
      },
      build0,
    );
  }
  if (p.title)
    caption(s, p.title, {
      at: 0.1,
      size: 48,
      sub: p.sub,
      box: { x: left - 150, y: 80, w: right - left + 150, align: "left" },
    });
  if (p.source) sourceLine(s, p.source);
  runCamera(s, { amount: 0.4 });
  return s;
}
