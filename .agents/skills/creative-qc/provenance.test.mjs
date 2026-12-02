import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import crypto from "node:crypto";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import {
  HARNESS,
  summarize,
  gateInput,
  projectPlan,
  exceptionRanges,
  loadPolicy,
} from "./provenance.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
let pw = null;
for (const base of [HERE + "/", "/opt/node-tools/node_modules/"])
  try {
    pw ??= createRequire(base + "x.js")("playwright");
  } catch {
    /* not here */
  }
const chrome = (() => {
  const root = "/opt/pw-browsers";
  if (!fs.existsSync(root)) return undefined;
  const d = fs.readdirSync(root).find((x) => x.startsWith("chromium_headless_shell-"));
  return d
    ? path.join(root, d, "chrome-headless-shell-linux64", "chrome-headless-shell")
    : undefined;
})();

// a 1x1 photo-like data URL, scaled to fill its box
const PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const page = (
  body,
) => `<!doctype html><html><head><style>html,body{margin:0;width:1920px;height:1080px;overflow:hidden;background:#000}
#root{position:relative;width:1920px;height:1080px;background:#123}.abs{position:absolute}</style></head>
<body><div id="root" data-composition-id="main">${body}</div></body></html>`;

async function sampleHtml(html) {
  const browser = await pw.chromium.launch({ executablePath: chrome });
  try {
    const p = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
    await p.setContent(html);
    await p.evaluate(HARNESS);
    return await p.evaluate(() => window.__prov.sample(48, 27));
  } finally {
    await browser.close();
  }
}
const share = (s) => summarize([{ t: 0, ...s }], { env: {} });

test(
  "synthetic: a full-frame photo with a 10% label reads 100% authentic",
  { skip: !pw },
  async () => {
    const s = await sampleHtml(
      page(`<img class="abs" data-provenance="authentic" src="${PNG}" style="left:0;top:0;width:1920px;height:1080px">
      <div class="abs" data-provenance="graphic" style="left:80px;top:720px;width:640px;height:324px;background:#fff8ea">Living today</div>`),
    );
    const r = share(s);
    assert.equal(r.share, 1);
    assert.deepEqual(r.untagged, []);
    const label = s.layers.find((l) => l.prov === "graphic" && l.sel !== "(stage)");
    assert.ok(Math.abs(label.area - 0.1) < 0.02, `label area ${label.area}`);
  },
);

test(
  "synthetic: a 50/50 split reads by the larger visible layer, occlusion and opacity count",
  { skip: !pw },
  async () => {
    // photo 55% of width, reconstruction 45%: authentic dominates
    let r = share(
      await sampleHtml(
        page(`<img class="abs" data-provenance="authentic" src="${PNG}" style="left:0;top:0;width:1056px;height:1080px">
        <img class="abs" data-provenance="reconstruction" src="${PNG}" style="left:1056px;top:0;width:864px;height:1080px">`),
      ),
    );
    assert.equal(r.timeline[0].dominant, "authentic");
    // full-frame photo under a 60%-wide opaque reconstruction: the reconstruction is larger visible
    r = share(
      await sampleHtml(
        page(`<img class="abs" data-provenance="authentic" src="${PNG}" style="left:0;top:0;width:1920px;height:1080px">
        <img class="abs" data-provenance="reconstruction" src="${PNG}" style="left:0;top:0;width:1152px;height:1080px">`),
      ),
    );
    assert.equal(r.timeline[0].dominant, "reconstruction");
    // the same reconstruction at 30% opacity lets the photo through: authentic dominates
    r = share(
      await sampleHtml(
        page(`<img class="abs" data-provenance="authentic" src="${PNG}" style="left:0;top:0;width:1920px;height:1080px">
        <img class="abs" data-provenance="reconstruction" src="${PNG}" style="left:0;top:0;width:1152px;height:1080px;opacity:.3">`),
      ),
    );
    assert.equal(r.timeline[0].dominant, "authentic");
  },
);

test(
  "synthetic: a transparent 2D canvas overlay hides only what it paints",
  { skip: !pw },
  async () => {
    const r = share(
      await sampleHtml(
        page(`<img class="abs" data-provenance="authentic" src="${PNG}" style="left:0;top:0;width:1920px;height:1080px">
        <canvas id="fx" class="abs" data-provenance="graphic" width="1920" height="1080" style="left:0;top:0"></canvas>
        <script>const c=document.getElementById("fx").getContext("2d");c.fillStyle="#fff";c.fillRect(0,0,400,400);</script>`),
      ),
    );
    assert.equal(r.timeline[0].dominant, "authentic");
  },
);

test("synthetic: an untagged visible layer fails", { skip: !pw }, async () => {
  const s = await sampleHtml(
    page(`<img class="abs" data-provenance="authentic" src="${PNG}" style="left:0;top:0;width:1920px;height:1080px">
      <div id="sneaky" class="abs" style="left:0;top:0;width:400px;height:300px;background:red"></div>
      <div class="abs" style="left:900px;top:0;width:400px;height:300px;opacity:0;background:red"></div>`),
  );
  const r = share(s);
  assert.deepEqual(
    r.untagged.map((u) => u.sel),
    ["#sneaky"],
  );
  const g = gateInput(r, { authenticTarget: 0.55, exceptionCap: 0.2 }, { env: {} });
  assert.equal(g.ok, false);
  assert.match(g.findings[0].problem, /without data-provenance.*#sneaky/);
});

test("summary: overall and excluding exceptions; gate severities; report mode", () => {
  const S = (t, prov) => ({ t, layers: [{ sel: "#x", prov, area: 1 }], untagged: [] });
  const samples = [...Array(10)].map((_, i) =>
    S(i / 2, i < 5 ? "authentic" : i < 7 ? "reconstruction" : "graphic"),
  );
  // 50% overall; exception over [4, 5) (2 samples, 20%) -> 5/8 = 62.5% excluding
  const r = summarize(samples, {
    exceptions: [[4, 5, "no record of the behaviour survives"]],
    env: {},
  });
  assert.equal(r.share, 0.5);
  assert.equal(r.shareExcl, 0.625);
  assert.equal(r.exceptionShare, 0.2);
  assert.equal(gateInput(r, { authenticTarget: 0.55, exceptionCap: 0.2 }, { env: {} }).ok, true);
  const noExc = summarize(samples, { env: {} });
  const g = gateInput(noExc, { authenticTarget: 0.55, exceptionCap: 0.2 }, { env: {} });
  assert.equal(g.ok, false);
  assert.equal(g.findings[0].severity, "P1");
  const over = summarize(samples, {
    exceptions: [[3, 5, "no record of the behaviour survives"]],
    env: {},
  });
  const go = gateInput(over, { authenticTarget: 0.55, exceptionCap: 0.2 }, { env: {} });
  assert.ok(go.findings.some((f) => f.severity === "P1" && f.ownerSignoff));
  const rep = gateInput(
    noExc,
    { authenticTarget: 0.55, exceptionCap: 0.2 },
    { env: { DTD_PROVENANCE: "report" } },
  );
  assert.equal(rep.ok, true);
  assert.equal(rep.gated, false);
  assert.ok(rep.findings.every((f) => f.severity === "P2"));
  assert.equal(gateInput(noExc, null).gated, false); // no visualPolicy: no gate
});

const e01Style = [
  // an E01-style plan: mostly reconstructions and the mascot, a few stills (~18%)
  { id: "s1", start: 0, end: 20, provenance: "reconstruction" },
  { id: "s2", start: 20, end: 35, provenance: "mascot" },
  { id: "s3", start: 35, end: 50, provenance: { authentic: 8, graphic: 7 } },
  { id: "s4", start: 50, end: 80, provenance: "reconstruction" },
  { id: "s5", start: 80, end: 90, provenance: "authentic" },
  { id: "s6", start: 90, end: 100, provenance: "graphic" },
  { id: "s7", start: 100, end: 115, provenance: "reconstruction" },
  { id: "s8", start: 115, end: 120, provenance: "authentic" },
];

test("plan: refuses an E01-style plan, accepts one rebalanced with footage and fossils", () => {
  const pol = { authenticTarget: 0.55, exceptionCap: 0.2 };
  const bad = projectPlan(e01Style, pol);
  assert.equal(bad.ok, false);
  assert.ok(Math.abs(bad.share - 0.19) < 0.01, String(bad.share));
  assert.match(bad.errors.join("\n"), /no exceptions are listed/);
  const good = projectPlan(
    [
      { id: "s1", start: 0, end: 20, provenance: { authentic: 14, reconstruction: 6 } }, // living dragonfly footage
      { id: "s2", start: 20, end: 35, provenance: "mascot" },
      { id: "s3", start: 35, end: 50, provenance: "authentic" }, // fossil photography
      {
        id: "s4",
        start: 50,
        end: 70,
        provenance: "reconstruction",
        provenanceException:
          "Meganeura flight behaviour left no record; only a reconstruction can show it",
      },
      { id: "s5", start: 70, end: 90, provenance: "authentic" }, // horsetail footage
      { id: "s6", start: 90, end: 100, provenance: "graphic" },
      { id: "s7", start: 100, end: 120, provenance: "authentic" }, // fossil site
    ],
    pol,
  );
  assert.deepEqual(good.errors, []);
  assert.ok(good.shareExcl >= 0.55);
  // an exception without a reason, and exceptions over the cap
  const r = projectPlan(
    [
      { id: "a", seconds: 10, provenance: "reconstruction", provenanceException: "x" },
      { id: "b", seconds: 10, provenance: "authentic" },
    ],
    pol,
  );
  assert.match(r.errors.join("\n"), /scientific reason/);
  const cap = projectPlan(
    [
      {
        id: "a",
        seconds: 30,
        provenance: "reconstruction",
        provenanceException: "no authentic imagery can show this behaviour",
      },
      { id: "b", seconds: 70, provenance: "authentic" },
    ],
    pol,
  );
  assert.match(cap.errors.join("\n"), /over the 20% cap/);
  assert.deepEqual(
    exceptionRanges([
      { start: 1, end: 2, provenanceException: "r" },
      { start: 2, end: 3 },
    ]),
    [[1, 2, "r"]],
  );
});

// Phase 9 guard: the preset edit adds visualPolicy only; the voice block and every
// pre-existing key stay byte-identical (hashes of the pre-edit file, 2026-12-02).
test("channel preset: voice block and pre-existing keys unchanged, visualPolicy added", () => {
  const f = path.join(HERE, "..", "video-production", "channels", "deep-time-dispatch.json");
  const j = JSON.parse(fs.readFileSync(f, "utf8"));
  const h = (v) => crypto.createHash("sha256").update(JSON.stringify(v)).digest("hex");
  const EXPECTED = JSON.parse(
    fs.readFileSync(path.join(HERE, "fixtures", "preset-hashes.json"), "utf8"),
  );
  for (const [k, hash] of Object.entries(EXPECTED.keys))
    assert.equal(h(j[k]), hash, `key ${k} changed`);
  const raw = fs.readFileSync(f, "utf8");
  const voices = raw.slice(raw.indexOf('  "voices": {'), raw.indexOf('  "notes": ['));
  assert.equal(crypto.createHash("sha256").update(voices).digest("hex"), EXPECTED.voicesBytes);
  assert.deepEqual(j.visualPolicy, {
    authenticTarget: 0.55,
    measure: "dominant-screen-time",
    exceptionCap: 0.2,
  });
  assert.deepEqual(loadPolicy({ channel: "deep-time-dispatch" }), j.visualPolicy);
});
