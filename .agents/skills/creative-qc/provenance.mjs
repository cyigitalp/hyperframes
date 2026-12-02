#!/usr/bin/env node
// provenance.mjs: how much of a film is authentic, by dominant screen time.
//
// Every visual layer carries data-provenance = authentic | reconstruction |
// graphic | mascot (the innermost tagged ancestor owns an element). The film
// is sampled at 2 fps in a headless page with the HyperFrames runtime seeked
// to each time. At each sample a grid of points (48x27, one per 40 px) is hit-
// tested top to bottom: each painting element adds (transmittance x its
// cumulative opacity) of that point to its owner layer, and lets the rest
// through. That is each layer's bounding box clipped to the frame, times its
// opacity, minus what opaque layers above it cover. The layer with the largest
// visible area is dominant for that half second. A 2D canvas counts only
// where its pixels are painted (alpha); other boxes count whole. A visible element with no
// tagged ancestor fails the measurement, so nothing is silently counted.
//
//   node provenance.mjs measure <project> [--fps 2] [--range S,E] [--plan scenes.json] [--channel slug] [--json] [--url URL]
//   node provenance.mjs plan <scenes.json> [--channel deep-time-dispatch] [--json]
//
// Policy: `visualPolicy` in the channel preset (channels/<slug>.json, slug
// from production/state.json), e.g. {authenticTarget: 0.55, measure:
// "dominant-screen-time", exceptionCap: 0.20}. No visualPolicy = no gate.
// Exceptions: scenes in the plan with `provenanceException: "<scientific reason>"`.
// DTD_PROVENANCE=report measures and reports without gating.
//
// For the severity gate (cqc.mjs is not edited here):
//   import { gateInput } from ".../creative-qc/provenance.mjs";
//   findings.push(...gateInput(measured, policy).findings);

import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const VALUES = ["authentic", "reconstruction", "graphic", "mascot"];
export const DEFAULT_POLICY = {
  authenticTarget: 0.55,
  measure: "dominant-screen-time",
  exceptionCap: 0.2,
};
const round = (x, n = 3) => Math.round(x * 10 ** n) / 10 ** n;
const reportOnly = (env = process.env) =>
  String(env.DTD_PROVENANCE ?? "").toLowerCase() === "report";

// ---------- policy ----------
/** The channel's visualPolicy, or null (no gate). */
export function loadPolicy({
  project,
  channel,
  channelsDir = path.join(HERE, "..", "video-production", "channels"),
} = {}) {
  let slug = channel;
  if (!slug && project) {
    const st = path.join(project, "production", "state.json");
    if (fs.existsSync(st)) slug = JSON.parse(fs.readFileSync(st, "utf8")).channel;
  }
  if (!slug || !/^[a-z0-9-]+$/.test(slug)) return null;
  const f = path.join(channelsDir, `${slug}.json`);
  if (!fs.existsSync(f)) return null;
  return JSON.parse(fs.readFileSync(f, "utf8")).visualPolicy ?? null;
}

// ---------- plan projection ----------
const secondsOf = (s) =>
  Number.isFinite(s.seconds)
    ? s.seconds
    : Number.isFinite(s.end) && Number.isFinite(s.start ?? 0)
      ? s.end - (s.start ?? 0)
      : 0;

/** Planned provenance of a scene: `provenance` (one value or {value: seconds}) or the dominant planned layer. */
export function plannedShares(scene) {
  const p = scene.provenance;
  if (typeof p === "string") return { [p]: 1 };
  if (p && typeof p === "object") {
    const tot = Object.values(p).reduce((a, b) => a + Number(b), 0) || 1;
    return Object.fromEntries(Object.entries(p).map(([k, v]) => [k, Number(v) / tot]));
  }
  return {};
}

/**
 * Project the authentic share from a plan. Each scene declares `provenance`
 * (authentic | reconstruction | graphic | mascot, or {value: seconds}) and its
 * seconds (`seconds`, or start/end). Exceptions are scenes with
 * `provenanceException` (a written scientific reason, at least 20 characters).
 * Returns { ok, share, shareExcl, exceptionShare, errors, perScene }.
 */
export function projectPlan(scenes, policy = DEFAULT_POLICY) {
  const list = Array.isArray(scenes) ? scenes : (scenes?.scenes ?? []);
  const pol = { ...DEFAULT_POLICY, ...(policy ?? {}) };
  const errors = [];
  const tot = { authentic: 0, reconstruction: 0, graphic: 0, mascot: 0 };
  let runtime = 0;
  let exc = 0;
  let excAuth = 0;
  const perScene = [];
  list.forEach((s, i) => {
    const id = s.id ?? `scene${i + 1}`;
    const sec = secondsOf(s);
    runtime += sec;
    const sh = plannedShares(s);
    if (!Object.keys(sh).length)
      errors.push(
        `${id}: no planned provenance (authentic | reconstruction | graphic | mascot) and seconds`,
      );
    for (const k of Object.keys(sh))
      if (!VALUES.includes(k))
        errors.push(`${id}: provenance "${k}" is not one of ${VALUES.join(", ")}`);
    for (const [k, v] of Object.entries(sh)) if (tot[k] != null) tot[k] += v * sec;
    const reason = s.provenanceException;
    if (reason != null) {
      if (String(reason).trim().length < 20)
        errors.push(
          `${id}: provenanceException needs a written scientific reason (why no authentic imagery can show this)`,
        );
      else {
        exc += sec;
        excAuth += (sh.authentic ?? 0) * sec;
      }
    }
    perScene.push({ id, seconds: round(sec, 2), provenance: sh, exception: reason ?? null });
  });
  const share = runtime ? tot.authentic / runtime : 0;
  const rest = runtime - exc;
  const shareExcl = rest > 0 ? (tot.authentic - excAuth) / rest : 0;
  const exceptionShare = runtime ? exc / runtime : 0;
  const findings = [];
  if (exceptionShare > pol.exceptionCap + 1e-9)
    findings.push(
      `film: exceptions cover ${pct(exceptionShare)} of runtime, over the ${pct(pol.exceptionCap)} cap: needs the owner's sign-off`,
    );
  const meets =
    share >= pol.authenticTarget - 1e-9 || (exc > 0 && shareExcl >= pol.authenticTarget - 1e-9);
  if (!meets)
    findings.push(
      exc > 0
        ? `film: planned authentic share is ${pct(share)} (${pct(shareExcl)} excluding exceptions), under the ${pct(pol.authenticTarget)} target: plan more footage, fossil, specimen, site or living-relative imagery`
        : `film: planned authentic share is ${pct(share)}, under the ${pct(pol.authenticTarget)} target, and no exceptions are listed: plan more authentic imagery or list exceptions with a scientific reason`,
    );
  return {
    ok: errors.length === 0 && findings.length === 0,
    share: round(share),
    shareExcl: round(shareExcl),
    exceptionShare: round(exceptionShare),
    runtime: round(runtime, 2),
    seconds: Object.fromEntries(Object.entries(tot).map(([k, v]) => [k, round(v, 2)])),
    errors: [...errors, ...findings],
    perScene,
    policy: pol,
  };
}
const pct = (x) => `${Math.round(x * 1000) / 10}%`;

// ---------- measurement (in page) ----------
// Runs inside the page: window.__prov.sample(cols, rows) -> per-layer visible area.
export const HARNESS = String.raw`(() => {
  if (window.__prov) return;
  const st = document.createElement("style");
  st.textContent = "*{pointer-events:auto !important}";
  document.head.appendChild(st);
  const SHAPES = new Set(["path","rect","circle","ellipse","polygon","polyline","line","text","tspan","use","image","textPath","foreignObject"]);
  const selOf = (el) => {
    if (el.id) return "#" + el.id;
    const parts = [];
    let n = el;
    for (let d = 0; n && n.nodeType === 1 && d < 4; d++) {
      if (n.id) { parts.unshift("#" + n.id); break; }
      const kids = n.parentElement ? [...n.parentElement.children] : [n];
      parts.unshift(n.tagName.toLowerCase() + ":nth-child(" + (kids.indexOf(n) + 1) + ")");
      n = n.parentElement;
    }
    return parts.join(" > ");
  };
  const alphaOf = (c) => { const m = String(c).match(/rgba?\(([^)]+)\)/); if (!m) return c === "transparent" ? 0 : 1; const p = m[1].split(/[ ,\/]+/).filter(Boolean); return p.length > 3 ? parseFloat(p[3]) : 1; };
  window.__prov = {
    sample(cols, rows) {
      const W = innerWidth, H = innerHeight;
      const opC = new Map(), paintC = new Map(), textC = new Map(), stageC = new Map();
      const cumOp = (el) => {
        if (!el || el.nodeType !== 1) return 1;
        if (opC.has(el)) return opC.get(el);
        const cs = getComputedStyle(el);
        let v = cs.display === "none" ? 0 : parseFloat(cs.opacity || "1") * cumOp(el.parentElement);
        opC.set(el, v);
        return v;
      };
      const isStage = (el) => {
        if (stageC.has(el)) return stageC.get(el);
        // the film's and each scene's root fill: the stage ground, counted as graphic
        const v = el.hasAttribute("data-composition-id") || (!!el.parentElement && el.parentElement.hasAttribute("data-composition-id") && !el.id && !el.className && !el.hasAttribute("data-start"));
        stageC.set(el, v);
        return v;
      };
      const ownPaint = (el) => {
        if (paintC.has(el)) return paintC.get(el);
        const cs = getComputedStyle(el);
        let p = 0, text = false;
        if (cs.visibility === "hidden") p = 0;
        else if (el instanceof SVGElement && el.tagName.toLowerCase() !== "svg") {
          p = SHAPES.has(el.tagName) && (cs.fill !== "none" || cs.stroke !== "none") ? 1 : 0;
        } else {
          const tag = el.tagName;
          if (tag === "IMG" || tag === "VIDEO" || tag === "CANVAS" || tag === "IFRAME" || tag === "PICTURE") p = 1;
          else {
            if (cs.backgroundImage && cs.backgroundImage !== "none") p = 1;
            else p = alphaOf(cs.backgroundColor);
            for (const n of el.childNodes) if (n.nodeType === 3 && n.textContent.trim()) { text = true; break; }
          }
        }
        const v = { p, text };
        paintC.set(el, v);
        return v;
      };
      const inText = (el, x, y) => {
        let rects = textC.get(el);
        if (!rects) {
          rects = [];
          for (const n of el.childNodes) if (n.nodeType === 3 && n.textContent.trim()) { const r = document.createRange(); r.selectNodeContents(n); rects.push(...r.getClientRects()); }
          textC.set(el, rects);
        }
        return rects.some((r) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom);
      };
      // a 2D canvas paints only where its pixels do (a transparent particle overlay
      // must not hide the plate under it); WebGL canvases count as opaque boxes
      const canvC = new Map();
      const canvasAlpha = (el, x, y) => {
        let c = canvC.get(el);
        if (c === undefined) {
          c = null;
          try {
            const ctx = el.getContext("2d");
            if (ctx) c = { d: ctx.getImageData(0, 0, el.width, el.height).data, r: el.getBoundingClientRect(), w: el.width, h: el.height };
          } catch (e) { c = null; }
          canvC.set(el, c);
        }
        if (!c || !c.r.width || !c.r.height) return 1;
        const px = Math.floor((x - c.r.left) / c.r.width * c.w), py = Math.floor((y - c.r.top) / c.r.height * c.h);
        if (px < 0 || py < 0 || px >= c.w || py >= c.h) return 0;
        return c.d[(py * c.w + px) * 4 + 3] / 255;
      };
      const layers = new Map();
      const untagged = new Map();
      const add = (map, key, info, v) => { const o = map.get(key) || { ...info, area: 0 }; o.area += v; map.set(key, o); };
      const cell = 1 / (cols * rows);
      for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
        const x = (i + 0.5) * W / cols, y = (j + 0.5) * H / rows;
        let T = 1;
        for (const el of document.elementsFromPoint(x, y)) {
          if (T < 0.005) break;
          if (el === document.documentElement || el === document.body) continue;
          const pp = ownPaint(el);
          let a = pp.p;
          if (pp.text && a < 1 && inText(el, x, y)) a = 1;
          if (el.tagName === "CANVAS") a = canvasAlpha(el, x, y);
          a *= cumOp(el);
          if (a <= 0.001) continue;
          const owner = el.closest("[data-provenance]");
          const c = T * Math.min(1, a) * cell;
          if (owner) add(layers, owner, { sel: selOf(owner), prov: owner.getAttribute("data-provenance") }, c);
          else if (isStage(el)) add(layers, "stage", { sel: "(stage)", prov: "graphic" }, c);
          else add(untagged, el, { sel: selOf(el), prov: null }, c);
          T *= 1 - Math.min(1, a);
        }
        if (T > 0.005) add(layers, "stage", { sel: "(stage)", prov: "graphic" }, T * cell);
      }
      return { layers: [...layers.values()], untagged: [...untagged.values()].filter((u) => u.area > 0.0005) };
    },
  };
})()`;

/** Reduce one sample's layers to its dominant layer and per-class areas. */
export function classifySample(s) {
  const byClass = {};
  let dom = null;
  for (const l of s.layers) {
    byClass[l.prov] = (byClass[l.prov] ?? 0) + l.area;
    if (!dom || l.area > dom.area) dom = l;
  }
  const bad = (s.layers ?? []).filter((l) => !VALUES.includes(l.prov));
  return {
    dominant: dom?.prov ?? "graphic",
    layer: dom?.sel ?? null,
    area: dom ? round(dom.area) : 0,
    byClass,
    invalid: bad.map((l) => `${l.sel}: "${l.prov}"`),
  };
}

/** Summarise samples [{t, layers, untagged}] with exception ranges [[s,e,reason]]. */
export function summarize(
  samples,
  { exceptions = [], policy = DEFAULT_POLICY, env = process.env } = {},
) {
  const pol = { ...DEFAULT_POLICY, ...(policy ?? {}) };
  const inExc = (t) => exceptions.some(([a, b]) => t >= a && t < b);
  const count = { all: 0, auth: 0, excl: 0, exclAuth: 0, exc: 0 };
  const byDominant = {};
  const untagged = new Map();
  const invalid = new Set();
  const timeline = [];
  for (const s of samples) {
    const c = classifySample(s);
    for (const i of c.invalid) invalid.add(i);
    for (const u of s.untagged ?? []) {
      const o = untagged.get(u.sel) ?? { sel: u.sel, first: s.t, maxArea: 0 };
      o.maxArea = Math.max(o.maxArea, round(u.area));
      untagged.set(u.sel, o);
    }
    const auth = c.dominant === "authentic";
    count.all++;
    if (auth) count.auth++;
    if (inExc(s.t)) count.exc++;
    else {
      count.excl++;
      if (auth) count.exclAuth++;
    }
    byDominant[c.dominant] = (byDominant[c.dominant] ?? 0) + 1;
    timeline.push({ t: s.t, dominant: c.dominant, layer: c.layer, area: c.area });
  }
  const share = count.all ? count.auth / count.all : 0;
  const shareExcl = count.excl ? count.exclAuth / count.excl : 0;
  const exceptionShare = count.all ? count.exc / count.all : 0;
  return {
    samples: count.all,
    share: round(share),
    shareExcl: round(shareExcl),
    exceptionShare: round(exceptionShare),
    byDominant: Object.fromEntries(
      Object.entries(byDominant).map(([k, v]) => [k, round(v / count.all)]),
    ),
    untagged: [...untagged.values()],
    invalid: [...invalid],
    exceptions,
    timeline,
    policy: pol,
    gated: !reportOnly(env),
  };
}

/** Findings for the severity gate (shape of cqc.mjs findings). */
export function gateInput(m, policy = m?.policy ?? DEFAULT_POLICY, { env = process.env } = {}) {
  if (!m || !policy) return { ok: true, gated: false, findings: [] };
  const pol = { ...DEFAULT_POLICY, ...policy };
  const f = [];
  const add = (severity, problem, fix, extra = {}) =>
    f.push({
      id: `prov${f.length + 1}`,
      t: null,
      scene: null,
      severity,
      source: "measured",
      kind: "provenance",
      problem,
      fix,
      status: "open",
      ...extra,
    });
  if (m.untagged?.length)
    add(
      "P1",
      `${m.untagged.length} visible layer(s) without data-provenance (${m.untagged
        .slice(0, 4)
        .map((u) => u.sel)
        .join(", ")})`,
      "tag every visual layer authentic | reconstruction | graphic | mascot",
    );
  if (m.invalid?.length)
    add(
      "P1",
      `invalid data-provenance values: ${m.invalid.slice(0, 4).join(", ")}`,
      `use one of ${VALUES.join(", ")}`,
    );
  const hasExc = (m.exceptions ?? []).length > 0;
  if (m.exceptionShare > pol.exceptionCap + 1e-9)
    add(
      "P1",
      `exceptions cover ${pct(m.exceptionShare)} of runtime, over the ${pct(pol.exceptionCap)} cap`,
      "the owner signs off in the thread, or plan authentic imagery for some exception scenes",
      { ownerSignoff: true },
    );
  const share = hasExc ? m.shareExcl : m.share;
  if (share < pol.authenticTarget - 1e-9)
    add(
      "P1",
      `authentic by dominant screen time: ${pct(m.share)} overall, ${pct(m.shareExcl)} excluding exceptions; target ${pct(pol.authenticTarget)}`,
      "replace reconstruction or graphic stretches with relevant footage, fossils, specimens, sites or living relatives (never unrelated footage)",
    );
  const gated = !reportOnly(env);
  return {
    ok: !gated || f.length === 0,
    gated,
    findings: gated ? f : f.map((x) => ({ ...x, severity: "P2", note: "DTD_PROVENANCE=report" })),
  };
}

/** Exception ranges [start, end, reason] from a plan's scenes. */
export function exceptionRanges(plan) {
  const list = Array.isArray(plan) ? plan : (plan?.scenes ?? []);
  return list
    .filter((s) => s.provenanceException && Number.isFinite(s.end))
    .map((s) => [s.start ?? 0, s.end, s.provenanceException]);
}

// ---------- measurement (driver) ----------
function loadPlaywright() {
  const tries = [process.cwd() + "/", HERE + "/", "/opt/node-tools/node_modules/"];
  for (const t of tries) {
    try {
      return createRequire(t.endsWith("node_modules/") ? t + "x.js" : t + "x.js")("playwright");
    } catch {
      /* next */
    }
  }
  throw new Error("playwright is not installed (npm i -g playwright, or set NODE_PATH)");
}

function chromePath() {
  if (process.env.PRODUCER_HEADLESS_SHELL_PATH) return process.env.PRODUCER_HEADLESS_SHELL_PATH;
  for (const root of [
    "/opt/pw-browsers",
    path.join(process.env.HOME ?? "", ".cache", "ms-playwright"),
  ]) {
    if (!fs.existsSync(root)) continue;
    for (const d of fs
      .readdirSync(root)
      .filter((x) => x.startsWith("chromium_headless_shell-"))
      .sort()
      .reverse()) {
      const p = path.join(root, d, "chrome-headless-shell-linux64", "chrome-headless-shell");
      if (fs.existsSync(p)) return p;
    }
  }
  return undefined;
}

async function previewServer(project) {
  const port = 5600 + Math.floor(Math.random() * 300);
  const ver = process.env.HYPERFRAMES_VERSION ?? "0.9.97";
  const env = { ...process.env };
  delete env.HYPERFRAME_RUNTIME_URL;
  const child = spawn(
    "npx",
    ["--yes", `hyperframes@${ver}`, "preview", "--foreground", "--no-open", "--port", String(port)],
    { cwd: project, env, stdio: "ignore", detached: true },
  );
  const stop = () => {
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch {
      /* gone */
    }
  };
  const base = `http://localhost:${port}`;
  for (let i = 0; i < 240; i++) {
    try {
      const r = await fetch(`${base}/api/projects`);
      if (r.ok) {
        const j = await r.json();
        const id = j?.projects?.[0]?.id;
        if (id) return { url: `${base}/api/projects/${id}/preview`, stop };
      }
    } catch {
      /* not up yet */
    }
    if (child.exitCode != null) break;
    await new Promise((r) => setTimeout(r, 500));
  }
  stop();
  throw new Error("preview server never became ready");
}

/**
 * Sample a project (or a running preview URL) at `fps` and return raw samples.
 * The bundled preview page (/api/projects/<id>/preview) inlines every scene.
 */
export async function sampleProject(
  project,
  { fps = 2, range = null, url = null, cols = 48, rows = 27 } = {},
) {
  const { chromium } = loadPlaywright();
  const srv = url ? { url, stop: () => {} } : await previewServer(project);
  const browser = await chromium.launch({ executablePath: chromePath() });
  try {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
    await page.goto(srv.url);
    await page.waitForFunction(
      () => window.__playerReady && window.__renderReady && window.__player,
      null,
      { timeout: 90000 },
    );
    await page.evaluate(() => document.fonts.ready.then(() => true));
    await page.evaluate(HARNESS);
    const duration =
      (await page.evaluate(
        () =>
          Number(document.querySelector("[data-composition-id]")?.getAttribute("data-duration")) ||
          window.__player.getDuration?.() ||
          0,
      )) || 0;
    const [a, b] = range ?? [0, duration];
    const samples = [];
    for (let t = a; t < b - 1e-6; t += 1 / fps) {
      const tt = round(t, 3);
      const s = await page.evaluate(
        async ([t, c, r]) => {
          window.__player.pause();
          await window.__player.seek(t);
          void document.body.offsetHeight;
          return window.__prov.sample(c, r);
        },
        [tt, cols, rows],
      );
      samples.push({
        t: tt,
        layers: s.layers.map((l) => ({ ...l, area: round(l.area, 4) })),
        untagged: s.untagged,
      });
    }
    return { duration, samples };
  } finally {
    await browser.close();
    srv.stop();
  }
}

export async function measure(
  project,
  { fps = 2, range = null, url = null, plan = null, policy, channel, env = process.env } = {},
) {
  const t0 = Date.now();
  const planFile = plan ?? path.join(project, "production", "scenes.json");
  const exceptions = fs.existsSync(planFile)
    ? exceptionRanges(JSON.parse(fs.readFileSync(planFile, "utf8")))
    : [];
  const pol = policy === undefined ? loadPolicy({ project, channel }) : policy;
  const raw = await sampleProject(project, { fps, range, url });
  const sum = summarize(raw.samples, { exceptions, policy: pol ?? DEFAULT_POLICY, env });
  return {
    project,
    fps,
    duration: raw.duration,
    ms: Date.now() - t0,
    policySource: pol ? "channel" : "default (no channel visualPolicy: not gated)",
    ...sum,
    gate: pol ? gateInput(sum, pol, { env }) : { ok: true, gated: false, findings: [] },
  };
}

// ---------- CLI ----------
export async function main(argv) {
  const [cmd, target, ...rest] = argv;
  const flag = (k, d) => {
    const i = rest.indexOf(`--${k}`);
    return i >= 0 ? rest[i + 1] : d;
  };
  const json = rest.includes("--json");
  if (cmd === "plan" && target) {
    const plan = JSON.parse(fs.readFileSync(target, "utf8"));
    const pol = loadPolicy({ channel: flag("channel") }) ?? DEFAULT_POLICY;
    const r = projectPlan(plan, pol);
    if (json) console.log(JSON.stringify(r, null, 2));
    else {
      for (const e of r.errors) console.log(`error   ${e}`);
      console.log(
        `planned authentic ${pct(r.share)} (${pct(r.shareExcl)} excluding exceptions, exceptions ${pct(r.exceptionShare)})`,
      );
    }
    return r.ok || reportOnly() ? 0 : 1;
  }
  if (cmd === "measure" && target) {
    const range = flag("range") ? flag("range").split(",").map(Number) : null;
    const r = await measure(target, {
      fps: Number(flag("fps", 2)),
      range,
      url: flag("url", null),
      plan: flag("plan", null),
      channel: flag("channel"),
    });
    if (flag("out")) {
      fs.mkdirSync(path.dirname(flag("out")), { recursive: true });
      fs.writeFileSync(flag("out"), `${JSON.stringify(r, null, 2)}\n`);
    }
    if (json) console.log(JSON.stringify(r, null, 2));
    else {
      console.log(
        `authentic by dominant screen time: ${pct(r.share)} overall, ${pct(r.shareExcl)} excluding exceptions (${r.samples} samples at ${r.fps} fps, ${(r.ms / 1000).toFixed(1)} s)`,
      );
      console.log(`dominant: ${JSON.stringify(r.byDominant)}`);
      for (const u of r.untagged)
        console.log(`untagged ${u.sel} (first at ${u.first} s, up to ${pct(u.maxArea)} of frame)`);
      for (const f of r.gate.findings) console.log(`${f.severity} ${f.problem}`);
    }
    return r.untagged.length && !reportOnly() ? 1 : r.gate.ok ? 0 : 1;
  }
  console.log(
    fs
      .readFileSync(fileURLToPath(import.meta.url), "utf8")
      .split("\n")
      .slice(13, 17)
      .map((l) => l.replace(/^\/\/ ?/, ""))
      .join("\n"),
  );
  return 2;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href)
  main(process.argv.slice(2)).then(
    (c) => (process.exitCode = c),
    (e) => {
      console.error(`provenance: ${e.message}`);
      process.exitCode = 1;
    },
  );
