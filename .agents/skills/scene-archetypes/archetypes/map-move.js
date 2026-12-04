// map-move: a map camera move (world to region, region to world, or a drift)
// with highlighted countries, optional palaeogeographic shapes, pins and a
// route. Engines: map-frame.js (HFMap: projection, camera, routes) with the
// Natural Earth data from countries-110m.js (HFNaturalEarth), gsap-frame.js.
// Present-day borders come from Natural Earth; palaeo shapes are data you
// pass in from a cited reconstruction, never drawn by eye, and a palaeo map
// image can replace the land as a raster base.
import {
  setup,
  el,
  caption,
  annotate,
  sourceLine,
  cameraOptions,
  cameraAmount,
  cruiseKeys,
  C,
} from "../core.js";

const VIEW = { width: 1920, height: 1080 };

/**
 * p: { focus: ["CAN"] (ISO A3 ids framed and lit), highlight: [...ids],
 *      shapes: [{ rings: [[[lng, lat], ...]], label, box }],
 *      pins: [{ at: [lng, lat], label, t (s: when it lands) }],
 *      route: [[lng, lat], [lng, lat]], routeAt (s), projection, title, sub,
 *      titleAt, source,
 *      flight: { at (s, default 0.2), dur (s, default min(2.6, D / 2)) },
 *      land: false hides the Natural Earth land (it still sets the
 *        projection), base: { src, x, y, w, h, opacity } a raster (e.g. a
 *        palaeogeographic map) in the camera group, in the projected px of
 *        the whole-world view (default the full frame),
 *      pulse: true rings each pin with a slow pulse,
 *      camera: { move, amount } (see runCamera): after the flight the camera
 *        keeps creeping (a slow pan towards the pins and a slight zoom) so
 *        the map never holds; the default is calibrated and kept small
 *        enough that the pins stay in frame; amount 0 stops it }
 * s.parts: { svg, group, countries, shapes, pins: [{ group, ring }], route,
 *            base, title, source, regionCam, worldCam }
 */
export function build(ctx, p) {
  const s = setup({ ...ctx, archetype: "map-move" });
  const M = HFMap;
  const c = s.brand.colors;
  const P = s.parts;
  const world = HFNaturalEarth["countries-110m"];
  const land = world.features.filter((f) => f.id !== "ATA");
  const proj = M.createProjection({
    type: p.projection ?? "equalEarth",
    ...VIEW,
    fit: land,
    padding: 40,
  });
  const svg = el("svg", s.graded, {
    svg: true,
    "data-layout-allow-overflow": "",
    width: 1920,
    height: 1080,
    viewBox: "0 0 1920 1080",
    css: { position: "absolute", inset: "0" },
  });
  el("rect", svg, { svg: true, x: -4000, y: -4000, width: 10000, height: 10000, fill: c.bg });
  const g = el("g", svg, { svg: true });
  if (p.base) {
    const b = { x: 0, y: 0, w: VIEW.width, h: VIEW.height, ...p.base };
    P.base = el("image", g, {
      svg: true,
      href: b.src,
      x: b.x,
      y: b.y,
      width: b.w,
      height: b.h,
      preserveAspectRatio: "none",
      opacity: String(b.opacity ?? 1),
    });
  }
  const lit = new Set(p.highlight ?? p.focus ?? []);
  const paths =
    p.land === false
      ? []
      : land.map((f) =>
          el("path", g, {
            svg: true,
            d: M.pathD(f, proj.project),
            fill: c.paper,
            stroke: c.muted,
            "stroke-width": "0.8",
            "vector-effect": "non-scaling-stroke",
            "data-id": f.id,
          }),
        );
  const shapes = (p.shapes ?? []).map((sh) =>
    el("path", g, {
      svg: true,
      d: M.pathD(
        { type: "Feature", geometry: { type: "Polygon", coordinates: sh.rings } },
        proj.project,
      ),
      fill: c.accent2,
      "fill-opacity": "0",
      stroke: c.accent2,
      "stroke-width": "2",
      "vector-effect": "non-scaling-stroke",
    }),
  );
  const focusFeatures = (p.focus ?? []).map((id) => M.findFeature(world, id));
  const extra = [...(p.pins ?? []).map((q) => q.at), ...(p.route ?? [])];
  const regionCam = M.cameraFor(
    M.bounds(
      [
        ...focusFeatures,
        { type: "MultiPoint", coordinates: extra.length ? extra : [[0, 0]] },
      ].filter(Boolean),
      proj.project,
    ),
    VIEW,
    p.regionPad ?? 0.22,
  );
  // regionZoom > 1 frames the region tighter (a country inside a continent)
  if (p.regionZoom) regionCam.zoom *= p.regionZoom;
  const worldCam = { x: VIEW.width / 2, y: VIEW.height / 2, zoom: 1 };
  const o = cameraOptions(s.cameraOpt, p.camera);
  const mv = o.move ?? s.axes.camera;
  const flight =
    mv === "pull" ? M.flyTo(regionCam, worldCam, VIEW) : M.flyTo(worldCam, regionCam, VIEW);
  const pinEls = (p.pins ?? []).map((q) => {
    const pg = el("g", svg, { svg: true, opacity: "0" });
    const ring = p.pulse
      ? el("circle", pg, { svg: true, r: "9", fill: "none", stroke: c.accent, "stroke-width": "3" })
      : null;
    el("circle", pg, { svg: true, r: "9", fill: c.accent, stroke: c.bg, "stroke-width": "3" });
    const lab = el("text", pg, {
      svg: true,
      x: "16",
      y: "-12",
      fill: c.ink,
      "font-size": "34",
      "font-weight": "700",
      "paint-order": "stroke",
      stroke: c.bg,
      "stroke-width": "6",
      text: q.label ?? "",
    });
    lab.style.fontFamily = "var(--arc-font-heading)";
    return { pg, ring, xy: proj.project(q.at) };
  });
  const arc = p.route ? M.greatCircle(p.route[0], p.route[1], 64).map(proj.project) : null;
  const route = arc
    ? el("path", svg, {
        svg: true,
        fill: "none",
        stroke: c.accent,
        "stroke-width": "5",
        "stroke-dasharray": "14 10",
      })
    : null;
  const out = gsap.parseEase("power3.out");
  const fly = [p.flight?.at ?? 0.2, p.flight?.dur ?? Math.min(2.6, s.duration * 0.5) * s.pace];
  // the flight cruises (short sine ramps, constant speed between) instead of
  // one inOut ease whose slow ends read as holds
  const flyU = C.cameraTrack(cruiseKeys(fly[0], fly[0] + fly[1], { x: 0 }, { x: 1 }));
  // a drift has no flight: the map is lit and pinned from the start
  const at = mv === "drift" ? fly[0] : fly[0] + fly[1];
  // after the flight (or over the whole scene for a drift) the camera keeps
  // creeping: a slow pan towards the pins (60 px per unit of amount) and a
  // zoom of 6% per unit, at a calibrated, duration-aware pace (SKILL.md)
  const c0 = mv === "drift" ? 0 : Math.min(at, s.duration - 0.5);
  // the creep starts at its own speed as the flight lands (no stop between)
  const creep = C.cameraTrack(
    cruiseKeys(c0, s.duration, { x: 0 }, { x: 1 }, { rampIn: mv === "drift" ? undefined : 0 }),
  );
  const end = mv === "pull" ? worldCam : regionCam;
  const marks = pinEls.map((q) => q.xy);
  const tgt = marks.length
    ? [0, 1].map((i) => marks.reduce((a, q) => a + q[i], 0) / marks.length)
    : arc
      ? arc[arc.length >> 1]
      : [end.x, end.y];
  const len = Math.hypot(tgt[0] - end.x, tgt[1] - end.y);
  const dir = len > 1 ? [(tgt[0] - end.x) / len, (tgt[1] - end.y) / len] : [1, 0];
  const settleBy = (a) => (cam, t) => {
    const u = creep(t).x;
    const d = ((60 * a) / cam.zoom) * u;
    return { x: cam.x + dir[0] * d, y: cam.y + dir[1] * d, zoom: cam.zoom * (1 + 0.06 * a * u) };
  };
  // the default creep stays small enough that the pins and the focus centre
  // stay in frame (80 px inside the edge) for the whole scene
  const keepIn = [...marks, [end.x, end.y]];
  const fits = (a) => {
    const f = settleBy(a);
    for (let i = 0; i <= 24; i++) {
      const t = c0 + ((s.duration - c0) * i) / 24;
      for (const q of keepIn) {
        const xy = M.toScreen(f(end, t), VIEW, q);
        if (xy[0] < 80 || xy[0] > VIEW.width - 80 || xy[1] < 80 || xy[1] > VIEW.height - 80)
          return false;
      }
    }
    return true;
  };
  let amount = o.amount ?? cameraAmount("map", s.duration - c0);
  if (o.amount == null && !fits(amount)) {
    let [lo, hi] = [0, amount];
    for (let i = 0; i < 12; i++) {
      const m = (lo + hi) / 2;
      if (fits(m)) lo = m;
      else hi = m;
    }
    amount = +lo.toFixed(3);
  }
  const settle = settleBy(amount);
  const camAt = (t) =>
    mv === "drift"
      ? settle(regionCam, t)
      : t < at
        ? flight(t < fly[0] ? 0 : flyU(t).x)
        : settle(end, t);
  const routeAt = p.routeAt ?? at + 0.5;
  HFGsapFrame.addRenderTrack(
    s.tl,
    (t) => {
      const cam = camAt(t);
      g.setAttribute("transform", M.cameraTransform(cam, VIEW));
      const k = out(M.local(t, mv === "pull" || mv === "drift" ? 0 : at - 0.2, 0.8));
      paths.forEach((el2) => {
        const on = lit.has(el2.getAttribute("data-id"));
        el2.setAttribute("fill", on ? M.mixColor(c.paper, c.accent, k) : c.paper);
        el2.setAttribute("fill-opacity", on ? "1" : String(1 - 0.35 * k));
      });
      shapes.forEach((sh) =>
        sh.setAttribute("fill-opacity", String(0.55 * out(M.local(t, at, 0.9)))),
      );
      pinEls.forEach((q, i) => {
        const xy = M.toScreen(cam, VIEW, q.xy);
        const t0 = p.pins[i].t ?? at + 0.3 + i * 0.25;
        q.pg.setAttribute("transform", `translate(${xy[0]} ${xy[1]})`);
        q.pg.setAttribute("opacity", String(out(M.local(t, t0, 0.4))));
        if (q.ring) {
          const ph = t > t0 ? ((t - t0) / 1.6) % 1 : 0;
          q.ring.setAttribute("r", String(9 + 30 * ph));
          q.ring.setAttribute("opacity", String(t > t0 ? 0.9 * (1 - ph) : 0));
        }
      });
      if (route) {
        const r = M.partialPath(
          arc.map((pt) => M.toScreen(cam, VIEW, pt)),
          inOut(M.local(t, routeAt, 1.4 * s.pace)),
        );
        route.setAttribute("d", r.d);
      }
    },
    { start: s.start, duration: s.duration },
  );
  s.cam = { move: mv, amount, track: camAt };
  (p.shapes ?? []).forEach((sh, i) => {
    if (!sh.label || !sh.box) return;
    annotate(s, { ...sh.box, label: sh.label, at: at + 0.6 + i * 0.4 });
  });
  if (p.title)
    P.title = caption(s, p.title, {
      at: p.titleAt ?? 0.4,
      sub: p.sub,
      size: 50,
      box: { x: 120, y: 900, w: 1200, align: "left" },
    });
  P.source = sourceLine(s, p.source ?? "Map data: Natural Earth (public domain)");
  Object.assign(P, {
    svg,
    group: g,
    countries: paths,
    shapes,
    pins: pinEls.map((q) => ({ group: q.pg, ring: q.ring })),
    route,
    regionCam,
    worldCam,
  });
  return s;
}
