// map-move: a map camera move (world to region, region to world, or a drift)
// with highlighted countries, optional palaeogeographic shapes, pins and a
// route. Engines: map-frame.js (HFMap: projection, camera, routes) with the
// Natural Earth data from countries-110m.js (HFNaturalEarth), gsap-frame.js.
// Present-day borders come from Natural Earth; palaeo shapes are data you
// pass in from a cited reconstruction, never drawn by eye.
import { setup, el, caption, annotate, sourceLine } from "../core.js";

const VIEW = { width: 1920, height: 1080 };

/**
 * p: { focus: ["CAN"] (ISO A3 ids framed and lit), highlight: [...ids],
 *      shapes: [{ rings: [[[lng, lat], ...]], label }], pins: [{ at: [lng, lat], label }],
 *      route: [[lng, lat], [lng, lat]], projection, title, sub, source }
 */
export function build(ctx, p) {
  const s = setup({ ...ctx, archetype: "map-move" });
  const M = HFMap;
  const c = s.brand.colors;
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
  const lit = new Set(p.highlight ?? p.focus ?? []);
  const paths = land.map((f) =>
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
    0.22,
  );
  const worldCam = { x: VIEW.width / 2, y: VIEW.height / 2, zoom: 1 };
  const mv = s.axes.camera;
  const flight =
    mv === "pull" ? M.flyTo(regionCam, worldCam, VIEW) : M.flyTo(worldCam, regionCam, VIEW);
  const drift = { ...regionCam, x: regionCam.x - 40 / regionCam.zoom };
  const pinEls = (p.pins ?? []).map((q) => {
    const pg = el("g", svg, { svg: true, opacity: "0" });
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
    return { pg, xy: proj.project(q.at) };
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
  const inOut = gsap.parseEase("power2.inOut");
  const out = gsap.parseEase("power3.out");
  const fly = [0.2, Math.min(2.6, s.duration * 0.5) * s.pace];
  const at = fly[0] + fly[1];
  HFGsapFrame.addRenderTrack(
    s.tl,
    (t) => {
      const cam =
        mv === "drift"
          ? M.flyTo(regionCam, drift, VIEW)(inOut(M.local(t, 0, s.duration)))
          : flight(inOut(M.local(t, fly[0], fly[1])));
      g.setAttribute("transform", M.cameraTransform(cam, VIEW));
      const k = out(M.local(t, mv === "pull" ? 0 : at - 0.2, 0.8));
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
        q.pg.setAttribute("transform", `translate(${xy[0]} ${xy[1]})`);
        q.pg.setAttribute("opacity", String(out(M.local(t, at + 0.3 + i * 0.25, 0.4))));
      });
      if (route) {
        const r = M.partialPath(
          arc.map((pt) => M.toScreen(cam, VIEW, pt)),
          inOut(M.local(t, at + 0.5, 1.4 * s.pace)),
        );
        route.setAttribute("d", r.d);
      }
    },
    { start: s.start, duration: s.duration },
  );
  (p.shapes ?? []).forEach((sh, i) => {
    if (!sh.label || !sh.box) return;
    annotate(s, { ...sh.box, label: sh.label, at: at + 0.6 + i * 0.4 });
  });
  if (p.title)
    caption(s, p.title, {
      at: 0.4,
      sub: p.sub,
      size: 50,
      box: { x: 120, y: 900, w: 1200, align: "left" },
    });
  sourceLine(s, p.source ?? "Map data: Natural Earth (public domain)");
  return s;
}
