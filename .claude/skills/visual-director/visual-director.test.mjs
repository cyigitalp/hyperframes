import { test } from "node:test";
import assert from "node:assert/strict";
import { check, licenceOk, layersOf } from "./plan-check.mjs";
import { fromOpenverse, fromCommons, fromNasa } from "./photo-search.mjs";

const photo = {
  kind: "photo",
  provenance: "authentic",
  source: "find",
  licence: "CC0",
  subject: "espresso",
  motion: "steam",
};
const scene = (id, start, end, extra = {}) => ({
  id,
  start,
  end,
  evidence: "illustrative",
  camera: { move: "push-in", motivation: "beat" },
  layers: [photo],
  components: ["camera-frame:push"],
  archetype: "photo-push",
  ...extra,
});

test("licences: commercial-safe pass, NC/ND/editorial fail", () => {
  for (const l of [
    "CC0",
    "cc-by-4.0",
    "CC BY-SA 4.0",
    "pdm",
    "Public domain",
    "NASA (public domain)",
    "Poly Haven CC0",
    "own",
  ])
    assert.ok(licenceOk(l), l);
  for (const l of [
    "CC BY-NC 4.0",
    "cc-by-nd",
    "CC BY-NC-SA",
    "editorial only",
    "All rights reserved",
    "",
    undefined,
  ])
    assert.ok(!licenceOk(l), String(l));
});

test("a strong plan passes without errors", () => {
  const plan = {
    look: { palette: "warm" },
    scenes: [
      scene("s1", 0, 4, {
        hook: "steam swerves at Pip",
        gag: "steam to the face",
        archetype: "custom: hero hook, built for this film",
      }),
      scene("s2", 4, 8, { evidence: "authentic", treatment: "photo", archetype: "specimen" }),
      scene("s3", 8, 12, {
        evidence: "recreation",
        label: "AI recreation",
        layers: [
          {
            kind: "image",
            provenance: "ai",
            subject: "factory",
            real: true,
            label: "AI recreation",
          },
        ],
      }),
      scene("s4", 12, 16, {
        character: { actions: ["walk", "talk", "blink"] },
        components: ["rig-frame:pip", "camera-frame:push"],
        archetype: "mascot-beat",
      }),
    ],
  };
  const r = check(plan);
  assert.deepEqual(r.errors, []);
  assert.equal(r.stats.provenance.authentic, 3);
});

test("the bottled-air failures are errors or warnings", () => {
  const built = { kind: "graphic", provenance: "built" };
  const plan = [
    { id: "a", start: 0.5, end: 3, treatment: "title", layers: [built] },
    { id: "b", start: 3, end: 6, evidence: "authentic", layers: [built], camera: "push-in" },
    {
      id: "c",
      start: 6,
      end: 9,
      evidence: "recreation",
      layers: [{ provenance: "ai", real: true, person: true, subject: "CEO" }],
      motion: true,
    },
    {
      id: "d",
      start: 9,
      end: 12,
      layers: [{ provenance: "authentic", licence: "CC BY-NC 4.0", subject: "bottle" }],
      motion: true,
    },
    { id: "e", start: 12, end: 40, layers: [built], character: { actions: ["slide"] } },
  ];
  const { errors, warnings, ok } = check(plan);
  const has = (list, re) => list.some((e) => re.test(e));
  assert.equal(ok, false);
  assert.ok(has(errors, /^a: the film starts at 0.5/));
  assert.ok(has(errors, /^a: opens on a title/));
  assert.ok(has(errors, /^a: nothing moves/));
  assert.ok(has(errors, /^b: shows a real event.*no authentic layer/));
  assert.ok(has(errors, /^c: a recreation must say so/));
  assert.ok(has(errors, /^c: CEO: never generate the likeness/));
  assert.ok(has(errors, /^d: bottle: licence "CC BY-NC 4.0"/));
  assert.ok(has(errors, /^e: the character only moves as a whole picture/));
  assert.ok(has(warnings, /^film: 0 gag/));
  assert.ok(has(warnings, /^film: no art direction/));
  const slides = Array.from({ length: 4 }, (_, i) => ({
    id: `g${i}`,
    start: i * 3,
    end: i * 3 + 3,
    layers: [built],
    motion: true,
  }));
  assert.ok(check(slides).warnings.some((w) => /4 of 4 scenes are code-built/.test(w)));
});

test("legacy asset lists are read as layers", () => {
  const l = layersOf({
    assets: [
      { key: "x", source: "generate" },
      { key: "y", source: "find", licence: "CC0" },
      { key: "z" },
    ],
  });
  assert.deepEqual(
    l.map((a) => a.provenance),
    ["ai", "authentic", "built"],
  );
  // a plan written before components / archetypes validates in warn mode (the rollback)
  assert.ok(
    check(
      {
        scenes: [{ id: "s", start: 0, end: 3, hold: true, assets: [{ key: "y", source: "find" }] }],
      },
      { reuse: "warn", archetypes: "warn" },
    ).ok,
  );
});

test("search results are normalised with licence and credit", () => {
  const ov = fromOpenverse({
    id: "1",
    title: "Cup",
    url: "u",
    foreign_landing_url: "l",
    creator: "Ann",
    license: "by",
    license_version: "4.0",
    attribution: "Cup by Ann, CC BY 4.0",
    width: 2000,
  });
  assert.equal(ov.licence, "CC BY 4.0");
  assert.ok(ov.commercialOk);
  assert.equal(
    fromOpenverse({ id: "2", license: "by-nc", license_version: "2.0" }).commercialOk,
    false,
  );
  assert.ok(fromOpenverse({ id: "3", license: "cc0" }).commercialOk);

  const page = (lic, nonFree = "false") => ({
    pageid: 7,
    title: "File:Bottle.jpg",
    imageinfo: [
      {
        url: "o",
        thumburl: "t",
        descriptionurl: "d",
        thumbwidth: 1920,
        extmetadata: {
          LicenseShortName: { value: lic },
          Artist: { value: "<a href='x'>Bo</a>" },
          NonFree: { value: nonFree },
        },
      },
    ],
  });
  const c = fromCommons(page("CC BY-SA 4.0"));
  assert.equal(c.creator, "Bo");
  assert.equal(c.url, "t");
  assert.ok(c.commercialOk);
  assert.match(c.credit, /Bottle\.jpg by Bo, CC BY-SA 4\.0, via Wikimedia Commons/);
  assert.equal(fromCommons(page("Public domain")).commercialOk, true);
  assert.equal(fromCommons(page("CC BY-NC-SA 3.0")).commercialOk, false);
  assert.equal(fromCommons(page("Fair use", "true")).commercialOk, false);

  const n = fromNasa({
    data: [
      { nasa_id: "as11-40-5903", title: "Aldrin on the Moon", photographer: "Neil Armstrong" },
    ],
  });
  assert.ok(n.commercialOk);
  assert.match(n.credit, /Credit: NASA\/Neil Armstrong/);
  assert.equal(fromNasa({ data: [{ nasa_id: "x", title: "NASA logo" }] }).commercialOk, false);
});

// Phase 9 tests look at the authentic share only; reuse and archetype rules have their own tests.
const phase9Only = { reuse: "off", archetypes: "off" };

test("Phase 9: plan-check refuses an E01-style plan under 55% and accepts a rebalanced one", () => {
  const sc = (id, start, end, provenance, extra = {}) => ({
    id,
    start,
    end,
    hold: true,
    evidence: "illustrative",
    provenance,
    ...extra,
  });
  const e01 = {
    channel: "deep-time-dispatch",
    scenes: [
      sc("s1", 0, 20, "reconstruction"),
      sc("s2", 20, 35, "mascot"),
      sc("s3", 35, 50, { authentic: 8, graphic: 7 }),
      sc("s4", 50, 80, "reconstruction"),
      sc("s5", 80, 90, "authentic"),
      sc("s6", 90, 120, "reconstruction"),
    ],
  };
  const bad = check(e01, phase9Only);
  assert.ok(
    bad.errors.some((e) => /^film: planned authentic share is 15%/.test(e)),
    bad.errors.join("\n"),
  );
  const good = check(
    {
      ...e01,
      scenes: [
        sc("s1", 0, 20, "authentic"),
        sc("s2", 20, 35, "mascot"),
        sc("s3", 35, 50, "authentic"),
        sc("s4", 50, 70, "reconstruction", {
          provenanceException: "Meganeura flight left no record; only a reconstruction can show it",
        }),
        sc("s5", 70, 100, "authentic"),
        sc("s6", 100, 120, "authentic"),
      ],
    },
    phase9Only,
  );
  assert.deepEqual(good.errors, []);
  assert.ok(good.stats.authentic.shareExcl >= 0.55);
  // no policy: the check is skipped (legacy plans unchanged); report mode: warnings only
  assert.equal(check({ scenes: e01.scenes }).stats.authentic, undefined);
  process.env.DTD_PROVENANCE = "report";
  try {
    const rep = check(e01, phase9Only);
    assert.ok(!rep.errors.some((e) => /authentic share/.test(e)));
    assert.ok(rep.warnings.some((w) => /authentic share/.test(w)));
  } finally {
    delete process.env.DTD_PROVENANCE;
  }
});

const reusePlan = (over = {}) => ({
  look: { palette: "x" },
  scenes: [
    scene("a", 0, 4, { hook: "h", archetype: "cold-open", components: ["archetype:cold-open"] }),
    scene("b", 4, 8, { archetype: "map-move", components: ["map-frame:fly", "block:world-map"] }),
    scene("c", 8, 12, { archetype: "data-chart", components: ["data-frame:bar"] }),
    scene("d", 12, 16, {
      archetype: "custom: hero reveal, one-off staging",
      components: ["custom: a one-off reveal no block covers"],
    }),
    ...(over.extra ?? []),
  ],
});

test("reuse: undeclared components are errors, warnings under warn, skipped under off", () => {
  const plan = reusePlan();
  delete plan.scenes[2].components;
  const has = (l, re) => l.some((e) => re.test(e));
  assert.ok(has(check(plan).errors, /^c: no `components`/));
  const warn = check(plan, { reuse: "warn" });
  assert.ok(!has(warn.errors, /components/) && has(warn.warnings, /^c: no `components`/));
  assert.ok(!has(check(plan, { reuse: "off" }).warnings, /components/));
  process.env.DTD_REUSE_CHECK = "warn";
  try {
    assert.ok(!has(check(plan).errors, /components/));
  } finally {
    delete process.env.DTD_REUSE_CHECK;
  }
  assert.deepEqual(check(reusePlan()).errors, []);
});

test("reuse: custom needs a reason, blocks must exist, kinds are known", () => {
  const plan = reusePlan();
  plan.scenes[1].components = ["block:no-such-block"];
  plan.scenes[2].components = ["custom"];
  plan.scenes[3].components = ["hand-tweens"];
  const { errors } = check(plan);
  assert.ok(errors.some((e) => /^b: block "no-such-block" is not in the registry/.test(e)));
  assert.ok(errors.some((e) => /^c: custom without a reason/.test(e)));
  assert.ok(errors.some((e) => /^d: component "hand-tweens" is not one of/.test(e)));
  plan.scenes[2].components = { custom: "the chart is a hand-drawn gag" };
  assert.ok(!check(plan).errors.some((e) => /^c:/.test(e)));
});

test("archetypes: named or custom, 25% runtime cap, no adjacent same camera", () => {
  const plan = reusePlan();
  delete plan.scenes[1].archetype;
  assert.ok(check(plan).errors.some((e) => /^b: no `archetype`/.test(e)));
  assert.ok(check(plan, { archetypes: "warn" }).warnings.some((e) => /^b: no `archetype`/.test(e)));

  const over = reusePlan();
  over.scenes[1].archetype = "data-chart"; // b + c = 8 of 16 s
  const r = check(over);
  assert.ok(
    r.errors.some((e) =>
      /^film: archetype "data-chart" fills 50% of the runtime \(cap 25%\)/.test(e),
    ),
  );
  assert.equal(r.stats.archetypeTime["data-chart"], 8);

  const adj = reusePlan({
    extra: [
      scene("e", 16, 20, { archetype: "map-move", axes: { camera: "push" } }),
      scene("f", 20, 24, { archetype: "map-move", axes: { camera: "push" } }),
      scene("g", 24, 28, { archetype: "timeline-sweep" }),
      scene("h", 28, 32, { archetype: "chapter-card" }),
    ],
  });
  const ra = check(adj);
  assert.ok(
    ra.errors.some((e) => /^f: same archetype \(map-move\) and camera path \(push\)/.test(e)),
  );
  adj.scenes[4].motif = adj.scenes[5].motif = "the long flight";
  assert.ok(!check(adj).errors.some((e) => /^f: same archetype/.test(e)));
  // undeclared axes are seeded apart, so two adjacent uses do not clash
  delete adj.scenes[4].axes;
  delete adj.scenes[5].axes;
  delete adj.scenes[4].motif;
  delete adj.scenes[5].motif;
  const rs = check(adj);
  assert.ok(!rs.errors.some((e) => /same archetype/.test(e)));
  assert.notEqual(rs.stats.axes.e.camera, rs.stats.axes.f.camera);
});
