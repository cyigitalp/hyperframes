// data-chart: an exact bar or line build with counted value labels and a
// source line. Engine: data-frame.js (HFDataFrame: niceMax, ticks,
// scaleLinear, countValue, formatNumber, linePath); the camera axis drives
// a gentle move with camera-frame.js. For a richer chart, use the registry
// block data-chart (or its channel style layer) instead.
import { setup, plane, el, text, caption, runCamera, sourceLine } from "../core.js";

/**
 * Axis maximum and ticks that are exact at `decimals` (a label never reads
 * 13% for 12.5). The old pick (niceMax and four steps) when it is exact,
 * else the smallest nice step (1, 2, 2.5, 5 x 10^k, exact at `decimals`)
 * whose 3 to 6 steps reach `top`. A fixed `max` keeps that maximum and
 * splits it into 4, 5, 3, 6 or 2 exact steps (else nice steps under it).
 */
export function axisTicks(top, { decimals = 0, max, niceMax } = {}) {
  const q = 10 ** decimals;
  const exact = (v) => Math.abs(v * q - Math.round(v * q)) < 1e-6 * Math.max(1, v * q);
  const r = (v) => Math.round(v * q) / q;
  const span = (st, n) => Array.from({ length: n + 1 }, (_, i) => r(st * i));
  // nice steps exact at `decimals`, around the size of v
  const steps = (v) => {
    const out = [];
    const e0 = Math.floor(Math.log10(v)) - 2;
    for (let e = e0; e <= e0 + 3; e++)
      for (const m of [1, 2, 2.5, 5]) {
        const st = Number((m * 10 ** e).toPrecision(12));
        if (exact(st) && st * q > 1 - 1e-9) out.push(st);
      }
    return out;
  };
  if (max != null) {
    for (const n of [4, 5, 3, 6, 2]) if (exact(max / n)) return { max, ticks: span(max / n, n) };
    for (const st of steps(max / 4).reverse()) {
      const n = Math.floor(max / st + 1e-9);
      if (n >= 3 && n <= 6) return { max, ticks: span(st, n) };
    }
    return { max, ticks: [0, max] };
  }
  if (!(top > 0)) top = 1 / q;
  if (niceMax) {
    const m = niceMax(top);
    if (exact(m / 4)) return { max: m, ticks: span(m / 4, 4) };
  }
  let best = null;
  for (const st of steps(top)) {
    const n = Math.ceil(top / st - 1e-9);
    if (n < 3 || n > 6) continue;
    const m = r(st * n);
    if (
      !best ||
      m < best.max - 1e-9 ||
      (Math.abs(m - best.max) < 1e-9 && Math.abs(n - 4.5) < Math.abs(best.n - 4.5))
    )
      best = { max: m, n, st };
  }
  if (!best) return { max: r(top), ticks: [0, r(top)] };
  return { max: best.max, ticks: span(best.st, best.n) };
}

/**
 * p: { kind: "bar" | "line", data: [{ label, value, at }], unit, decimals,
 *      format: data-frame formatNumber opts, title, sub, source, highlight (label),
 *      prefix ("~"), suffix (default unit): around each value label (ticks
 *        keep the unit only),
 *      max: fixed axis maximum (else picked from the data),
 *      band: { from, to, label, at } a shaded value range (e.g. today's level),
 *      camera (see runCamera) }
 * A datum's `at` (s) is when its bar starts to grow (or when the line
 * reaches that point), so the build follows the narration; without any
 * `at` the bars build together as before.
 * s.parts: { layer, svg, ticks: [{ value, line, label }], bars, values,
 *            labels, band, line, head, tag, title, source }
 */
export function build(ctx, p) {
  const s = setup({ ...ctx, archetype: "data-chart" });
  const D = HFDataFrame;
  const c = s.brand.colors;
  const data = p.data;
  const dec = p.decimals ?? 0;
  const axis = axisTicks(Math.max(...data.map((d) => d.value)), {
    decimals: dec,
    max: p.max,
    niceMax: D.niceMax,
  });
  const max = axis.max;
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
  const P = s.parts;
  Object.assign(P, { layer: lay, svg, ticks: [], bars: [], values: [], labels: [] });
  // the camera keeps the tick labels, value labels and categories in frame
  s.keep = [{ x: left - 130, y: top - 60, w: right - left + 130, h: base + 52 - (top - 60) }];
  const num = (v) => D.formatNumber(v, { decimals: dec, ...(p.format ?? {}) });
  const fmt = (v) => `${p.prefix ?? ""}${num(v)}${p.suffix ?? p.unit ?? ""}`;
  const tickFmt = (v) => num(v) + (p.unit ?? "");
  if (p.band) {
    const b = p.band;
    const [lo, hi] = [Math.min(b.from, b.to), Math.max(b.from, b.to)];
    const g = el("g", svg, { svg: true, opacity: "0" });
    el("rect", g, {
      svg: true,
      x: left,
      width: right - left,
      y: Y(hi),
      height: Math.max(2, Y(lo) - Y(hi)),
      fill: c.accent2,
      "fill-opacity": "0.2",
    });
    const lab = b.label
      ? text(lay, b.label, {
          role: "body",
          size: 28,
          color: c.accent2,
          css: {
            left: `${right - 620}px`,
            width: "600px",
            textAlign: "right",
            top: `${Y(hi) - 40}px`,
            opacity: "0",
          },
        })
      : null;
    s.tl.fromTo(
      lab ? [g, lab] : [g],
      { opacity: 0 },
      { opacity: 1, duration: 0.5, ease: "power2.out" },
      s.start + (b.at ?? 0.2),
    );
    P.band = { rect: g, label: lab };
  }
  axis.ticks.forEach((v) => {
    const line = el("line", svg, {
      svg: true,
      x1: left,
      x2: right,
      y1: Y(v),
      y2: Y(v),
      stroke: c.muted,
      "stroke-opacity": v ? "0.35" : "0.9",
      "stroke-width": v ? "1.5" : "3",
    });
    const label = text(lay, tickFmt(v), {
      role: "body",
      size: 28,
      color: "var(--arc-muted)",
      css: { left: `${left - 150}px`, width: "130px", textAlign: "right", top: `${Y(v) - 16}px` },
    });
    P.ticks.push({ value: v, line, label });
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
      P.labels.push(
        text(lay, d.label, {
          role: "body",
          size: 28,
          css: {
            left: `${x - 20}px`,
            width: `${w + 40}px`,
            textAlign: "center",
            top: `${base + 16}px`,
          },
        }),
      );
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
    const show = (i, k) => {
      const v = D.countValue(0, data[i].value, k, dec);
      bars[i].setAttribute("y", Y(v));
      bars[i].setAttribute("height", base - Y(v));
      labels[i].textContent = fmt(v);
      labels[i].style.top = `${Y(v) - 48}px`;
    };
    if (data.some((d) => d.at != null))
      // one tween per bar, from its own `at`
      data.forEach((d, i) => {
        const o = { k: 0 };
        s.tl.fromTo(
          o,
          { k: 0 },
          {
            k: 1,
            duration: dur / 1.3,
            ease: "power2.out",
            onUpdate: () => show(i, o.k),
          },
          s.start + (d.at ?? 0.4 + ((i * 0.3) / data.length / 1.3) * dur),
        );
      });
    else
      s.tl.fromTo(
        proxy,
        { p: 0 },
        {
          p: 1,
          duration: dur,
          ease: "power2.out",
          onUpdate: () =>
            data.forEach((d, i) =>
              show(i, Math.min(1, Math.max(0, proxy.p * 1.3 - i * (0.3 / data.length)))),
            ),
        },
        build0,
      );
    Object.assign(P, { bars, values: labels });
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
      P.labels.push(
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
      ),
    );
    const tag = text(lay, "", {
      role: "heading",
      size: 36,
      css: { width: "220px", textAlign: "center" },
    });
    const draw = (prog) => {
      const r = D.linePath(pts, prog);
      line.setAttribute("d", r.d);
      head.setAttribute("cx", r.head[0]);
      head.setAttribute("cy", r.head[1]);
      tag.textContent = fmt(
        D.roundTo(
          D.valueAt(
            data.map((d) => d.value),
            r.index,
          ),
          dec,
        ),
      );
      tag.style.left = `${r.head[0] - 110}px`;
      tag.style.top = `${r.head[1] - 64}px`;
    };
    if (data.some((d) => d.at != null)) {
      // the head reaches point i at data[i].at; points without one are spaced evenly
      const n = data.length - 1;
      const seg = n ? (dur * 1.4) / n : 0;
      const when = [];
      data.forEach((d, i) => when.push(d.at ?? (i ? when[i - 1] + seg : build0 - s.start)));
      proxy.i = 0;
      draw(0);
      for (let i = 1; i <= n; i++)
        s.tl.fromTo(
          proxy,
          { i: i - 1 },
          {
            i,
            duration: Math.max(0.05, when[i] - when[i - 1]),
            ease: "sine.inOut",
            immediateRender: false,
            onUpdate: () => draw(proxy.i / n),
          },
          s.start + when[i - 1],
        );
    } else
      s.tl.fromTo(
        proxy,
        { p: 0 },
        {
          p: 1,
          duration: dur * 1.4,
          ease: "sine.inOut",
          onUpdate: () => draw(proxy.p),
        },
        build0,
      );
    Object.assign(P, { line, head, tag });
  }
  if (p.title)
    P.title = caption(s, p.title, {
      at: 0.1,
      size: 48,
      sub: p.sub,
      box: { x: left - 150, y: 80, w: right - left + 150, align: "left" },
    });
  if (p.source) P.source = sourceLine(s, p.source);
  runCamera(s, {}, p.camera);
  return s;
}
