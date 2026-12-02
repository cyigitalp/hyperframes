// images.mjs: manifest from a scene plan, validation, ingestion and the
// scene/asset/deliver gates in production.mjs. Synthetic images, no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import * as P from "./production.mjs";
import * as I from "./images.mjs";

const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
/** A real, decodable PNG of one colour. */
function png(w, h, { alpha = false, seed = 0 } = {}) {
  const ch = alpha ? 4 : 3;
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = alpha ? 6 : 2;
  const row = Buffer.alloc(1 + w * ch, seed & 0xff);
  row[0] = 0;
  const raw = Buffer.concat(Array.from({ length: h }, () => row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
/** JPEG header bytes with an SOF0 frame (enough for sniffing). */
function jpeg(w, h) {
  const sof = Buffer.from([
    0xff,
    0xc0,
    0x00,
    0x11,
    0x08,
    h >> 8,
    h & 0xff,
    w >> 8,
    w & 0xff,
    0x03,
    1,
    0x22,
    0,
    2,
    0x11,
    1,
    3,
    0x11,
    1,
  ]);
  const app0 = Buffer.from([
    0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0,
  ]);
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    app0,
    sof,
    Buffer.alloc(32),
    Buffer.from([0xff, 0xd9]),
  ]);
}
function webpVp8x(w, h, alpha) {
  const b = Buffer.alloc(30);
  b.write("RIFF", 0, "ascii");
  b.writeUInt32LE(22, 4);
  b.write("WEBPVP8X", 8, "ascii");
  b.writeUInt32LE(10, 16);
  b[20] = alpha ? 0x10 : 0;
  b.writeUIntLE(w - 1, 24, 3);
  b.writeUIntLE(h - 1, 27, 3);
  return b;
}

const write = (dir, f, data) => {
  fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
  fs.writeFileSync(path.join(dir, f), data);
  return path.join(dir, f);
};

const PROMPT =
  "A Cambrian seafloor at dawn, soft green water, three trilobites crawling over rippled sand among sponges and algae, gentle caustic light from above";
function plan(extra = {}) {
  return {
    look: {
      palette: ["#0d2b2b", "#e8c872", "#f4efe6"],
      texture: "fine paper grain",
      light: "soft caustics",
    },
    images: {
      "IMG-01": {
        title: "Trilo character sheet",
        prompt:
          "Character sheet of Trilo, a friendly cartoon trilobite with big calcite compound eyes, front, side and three-quarter views on plain white",
        aspect: "3:2",
        composition: "three poses in a row, even spacing, full body, plain white background",
        character: "Trilo",
        accuracy: ["three-lobed body: axial lobe and two pleural lobes", "compound calcite eyes"],
      },
      "IMG-02": {
        title: "Cambrian seafloor",
        prompt: PROMPT,
        aspect: "16:9",
        composition:
          "wide establishing plate, horizon in the upper third, empty foreground for Trilo",
        accuracy: ["no fish or plants with flowers: Cambrian sea life only"],
        references: ["IMG-01"],
      },
      "IMG-03": {
        title: "Trilo cut-out waving",
        prompt:
          "Trilo the cartoon trilobite waving one leg, full body, three-quarter view, cheerful, clean edges for cut-out",
        aspect: "1:1",
        composition: "subject centred with margin on every side",
        character: "Trilo",
        transparent: true,
        references: ["IMG-01"],
        accuracy: ["same anatomy as the character sheet"],
      },
    },
    scenes: [
      {
        id: "s1_hook",
        start: 0,
        end: 3,
        evidence: "recreation",
        label: "Illustration",
        layers: [
          { kind: "plate", provenance: "ai", image: "IMG-02", use: "background, slow push-in" },
        ],
      },
      {
        id: "s2_fossil",
        start: 3,
        end: 8,
        evidence: "authentic",
        layers: [{ kind: "photo", provenance: "authentic", licence: "CC0" }],
      },
      {
        id: "s3_trilo",
        start: 8,
        end: 12,
        evidence: "recreation",
        label: "Illustration",
        layers: [
          { kind: "plate", provenance: "ai", image: "IMG-02", use: "reprise, tighter crop" },
          { kind: "character", provenance: "ai", image: "IMG-03", use: "rig parts" },
          { kind: "reference", provenance: "ai", image: "IMG-01", use: "model sheet for the rig" },
        ],
      },
    ],
    ...extra,
  };
}

function project(p = plan()) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "img-"));
  P.init(dir, { title: "Trilobites", credits: 2000, channel: "deep-time-dispatch" });
  write(dir, "production/scenes.json", JSON.stringify(p));
  return dir;
}

test("sniff reads PNG, JPEG and WebP headers and refuses anything else", () => {
  assert.deepEqual(I.sniff(png(40, 20)), {
    type: "png",
    ext: "png",
    width: 40,
    height: 20,
    alpha: false,
    complete: true,
  });
  assert.equal(I.sniff(png(8, 8, { alpha: true })).alpha, true);
  assert.equal(I.sniff(png(8, 8).subarray(0, 60)).complete, false);
  assert.deepEqual(I.sniff(jpeg(1536, 1024)), {
    type: "jpeg",
    ext: "jpg",
    width: 1536,
    height: 1024,
    alpha: false,
    complete: true,
  });
  assert.deepEqual(I.sniff(webpVp8x(1920, 1080, true)), {
    type: "webp",
    ext: "webp",
    width: 1920,
    height: 1080,
    alpha: true,
    complete: true,
  });
  assert.equal(I.sniff(Buffer.from("<html>not an image</html>")), null);
});

test("validate: orientation, size, aspect crop and transparency", () => {
  const e = { aspect: "16:9", minLongEdge: 1536 };
  assert.deepEqual(I.validate(I.sniff(png(1920, 1080)), e), { errors: [], warnings: [] });
  assert.match(I.validate(I.sniff(png(1080, 1920)), e).errors[0], /portrait/);
  assert.match(I.validate(I.sniff(png(800, 450)), e).errors[0], /too small/);
  assert.match(I.validate(I.sniff(png(1536, 1024)), e).warnings[0], /crop 16% of the height/);
  assert.match(
    I.validate(I.sniff(png(1024, 1024)), { aspect: "1:1", transparent: true }).warnings.join(),
    /background-removal/,
  );
  assert.match(I.validate(null, e).errors[0], /not a PNG/);
});

test("manifest: one entry per image, references first, complete prompts, reuse counted once", () => {
  const r = I.buildManifest(plan(), { title: "Trilobites" });
  assert.deepEqual(r.errors, []);
  const ids = r.manifest.images.map((e) => e.id);
  assert.deepEqual(ids, ["IMG-01", "IMG-02", "IMG-03"]);
  const plate = r.manifest.images[1];
  assert.equal(plate.file, "IMG-02_cambrian-seafloor.png");
  assert.deepEqual(
    plate.usedIn.map((u) => u.scene),
    ["s1_hook", "s3_trilo"],
  );
  assert.match(plate.fullPrompt, /Composition: wide establishing plate/);
  assert.match(plate.fullPrompt, /Format: 16:9 landscape image, at least 1536 px/);
  assert.match(plate.fullPrompt, /Accuracy requirements: no fish/);
  assert.match(plate.fullPrompt, /Match the attached reference image \(IMG-01\)/);
  assert.match(plate.fullPrompt, /palette #0d2b2b/);
  assert.match(plate.fullPrompt, /No text, letters/);
  assert.match(r.manifest.images[2].fullPrompt, /transparent background/);
  assert.match(
    r.manifest.images[2].fullPrompt,
    /Character: Trilo, identical to the attached reference image \(IMG-01\)/,
  );
  assert.ok(r.warnings.some((w) => w.startsWith("IMG-02: reused in s1_hook, s3_trilo")));
  const md = I.renderMarkdown(r.manifest);
  assert.match(md, /^# Image production manifest: Trilobites/);
  assert.match(
    md,
    /\| 2 \| IMG-02 \| IMG-02_cambrian-seafloor.png \| 16:9 \| 1536 px \| s1_hook, s3_trilo \|/,
  );
  assert.match(md, /```text\nA Cambrian seafloor/);
});

test("manifest refuses redundant, unused, thin, unlabeled or inaccurate requests", () => {
  const p = plan();
  p.images["IMG-04"] = { ...p.images["IMG-02"], title: "copy" };
  p.scenes[0].layers.push({ kind: "plate", provenance: "ai", image: "IMG-04" });
  p.images["IMG-05"] = {
    title: "unused",
    prompt: PROMPT.replace("dawn", "dusk"),
    aspect: "16:9",
    composition: "x",
  };
  p.images["IMG-06"] = { title: "thin", prompt: "a rock", aspect: "wide", composition: "" };
  p.scenes[1].layers.push({ kind: "plate", provenance: "ai", image: "IMG-06" });
  p.scenes[1].layers.push({ kind: "plate", provenance: "ai", subject: "mystery" });
  p.scenes[1].layers.push({ kind: "plate", provenance: "ai", image: "IMG-99" });
  p.images["IMG-01"].references = ["IMG-03"];
  const r = I.buildManifest(p);
  const has = (re) =>
    assert.ok(
      r.errors.some((e) => re.test(e)),
      `expected ${re} in ${r.errors.join(" | ")}`,
    );
  assert.equal(r.ok, false);
  has(/IMG-04: same prompt as IMG-02/);
  has(/IMG-05: no scene uses it/);
  has(/IMG-06: prompt is too thin/);
  has(/IMG-06: aspect "wide"/);
  has(/IMG-06: composition missing/);
  has(/IMG-06: shows a real thing or a recreation/);
  has(/s2_fossil: AI layer "mystery" names no `image`/);
  has(/image IMG-99 is not defined/);
  has(/references loop/);
  const hf = plan();
  hf.scenes[1].layers.push({ kind: "clip", provenance: "ai", generator: "higgsfield" });
  assert.equal(
    I.buildManifest(hf).ok,
    true,
    "an owner-authorised Higgsfield layer is not a ChatGPT request",
  );
});

test("ingest validates, matches and unblocks scenes; production gates wait for images", () => {
  const dir = project();
  const m = I.writeManifest(dir);
  assert.equal(m.ok, true);
  assert.ok(fs.existsSync(path.join(dir, "production/image-manifest.md")));
  assert.deepEqual(P.imageStatus(dir).missing, ["IMG-01", "IMG-02", "IMG-03"]);
  for (const k of P.STAGES.slice(0, P.STAGES.indexOf("narration") + 1)) P.done(dir, k);
  assert.throws(
    () => P.done(dir, "assets"),
    /AI images not supplied yet \(IMG-01, IMG-02, IMG-03\)/,
  );
  write(dir, "compositions/s2.html", "<s2>");
  assert.equal(
    P.scene(dir, "s2_fossil", "ok", ["compositions/s2.html"]).status,
    "ok",
    "independent scenes go ahead",
  );
  write(dir, "compositions/s1.html", "<s1>");
  // Phase 10: a scene waiting for an image cannot even be marked built ...
  assert.throws(
    () => P.scene(dir, "s1_hook", "built", ["compositions/s1.html"]),
    /waits for AI images IMG-02/,
  );
  // ... DTD_TRACKS=serial restores the old rule (built allowed, ok refused)
  process.env.DTD_TRACKS = "serial";
  try {
    P.scene(dir, "s1_hook", "built", ["compositions/s1.html"]);
  } finally {
    delete process.env.DTD_TRACKS;
  }
  assert.throws(() => P.scene(dir, "s1_hook", "ok"), /waits for AI images IMG-02/);

  const inbox = path.join(dir, "inbox");
  // names keep the id, an upload without a name, a wrong orientation and a non-image
  write(inbox, "IMG-01_trilo-character-sheet.png", png(1536, 1024, { seed: 1 }));
  write(inbox, "chatgpt-upload-7f3a", png(1920, 1080, { seed: 2 }));
  write(inbox, "IMG-03 waving.png", png(1024, 1536, { alpha: true, seed: 3 }));
  write(inbox, "notes.txt", "hello");
  const r = I.ingest(dir, [inbox]);
  const by = Object.fromEntries(r.results.map((x) => [path.basename(x.file), x]));
  assert.equal(by["IMG-01_trilo-character-sheet.png"].status, "ingested");
  assert.equal(
    by["IMG-01_trilo-character-sheet.png"].path,
    "assets/ai/IMG-01_trilo-character-sheet.png",
  );
  assert.equal(by["chatgpt-upload-7f3a"].status, "unmatched");
  assert.deepEqual(by["chatgpt-upload-7f3a"].candidates, ["IMG-02"]);
  assert.equal(by["IMG-03 waving.png"].status, "error");
  assert.match(by["IMG-03 waving.png"].errors[0], /portrait 1024x1536, but 1:1 square/);
  assert.equal(by["notes.txt"].status, "unmatched");
  assert.equal(r.ok, false);
  assert.deepEqual(r.missing, ["IMG-02", "IMG-03"]);

  const r2 = I.ingest(
    dir,
    [path.join(inbox, "chatgpt-upload-7f3a"), write(inbox, "x.webp", webpVp8x(1536, 1536, true))],
    {
      as: ["IMG-02", "IMG-03"],
    },
  );
  assert.equal(r2.ok, true);
  assert.deepEqual(r2.missing, []);
  assert.deepEqual(r2.unblocked.sort(), ["s1_hook", "s3_trilo"]);
  assert.equal(r2.results[0].path, "assets/ai/IMG-02_cambrian-seafloor.png");
  assert.equal(r2.results[1].path, "assets/ai/IMG-03_trilo-cut-out-waving.webp");
  assert.equal(P.asset(dir, "img:IMG-02").licence, "generated (owner's ChatGPT)");
  assert.equal(P.scene(dir, "s1_hook", "ok").status, "ok");
  P.done(dir, "assets");

  // idempotent, duplicates refused, swaps need --replace
  assert.equal(
    I.ingest(dir, [path.join(inbox, "chatgpt-upload-7f3a")], { as: ["IMG-02"] }).results[0].status,
    "already",
  );
  assert.match(
    I.ingest(dir, [path.join(inbox, "chatgpt-upload-7f3a")], {
      as: ["IMG-01"],
    }).results[0].errors.join(),
    /same file as IMG-02/,
  );
  const better = write(inbox, "IMG-02 v2.png", png(2400, 1350, { seed: 9 }));
  assert.match(I.ingest(dir, [better]).results[0].errors[0], /--replace/);
  assert.equal(I.ingest(dir, [better], { replace: true }).results[0].status, "replaced");

  // a wrong image is rejected and asked for again, with the reason
  const st = I.reject(dir, "IMG-03", "legs on the wrong side; needs 3 lobes");
  assert.deepEqual(st.missing, ["IMG-03"]);
  assert.ok(fs.readdirSync(path.join(dir, "assets/ai/rejected")).length === 1);
  const again = I.writeManifest(dir, { onlyMissing: true });
  assert.deepEqual(again.missing, ["IMG-03"]);
  const md = fs.readFileSync(path.join(dir, "production/image-manifest-missing.md"), "utf8");
  assert.match(
    md,
    /^# Image production manifest: Trilobites\n\n1 image to generate in ChatGPT \(still needed\)/,
  );
  assert.match(md, /Previous image rejected: legs on the wrong side/);
  assert.ok(!md.includes("IMG-02_cambrian"));

  // a changed spec makes the old image stale; delivery lists what is missing
  const p = plan();
  p.images["IMG-01"].prompt += ", with a tiny scarf";
  write(dir, "production/scenes.json", JSON.stringify(p));
  I.writeManifest(dir);
  assert.deepEqual(P.imageStatus(dir).missing, ["IMG-01", "IMG-03"]);
  write(
    dir,
    "production/delivery.json",
    JSON.stringify({ video: "renders/final.mp4", thumbnail: "t.png" }),
  );
  assert.ok(P.deliverCheck(dir).problems.includes("AI images missing: IMG-01, IMG-03"));
  assert.equal(I.main(["status", dir]), P.EXIT.incomplete);
});

test("a plan without AI images needs no manifest and gates nothing", () => {
  const p = plan();
  p.images = {};
  p.scenes = [p.scenes[1]];
  const dir = project(p);
  const r = I.writeManifest(dir);
  assert.equal(r.ok, true);
  assert.equal(r.requested, 0);
  assert.deepEqual(P.imageStatus(dir).missing, []);
});

// ---- Phase 10: framing block, compatibility, early manifest and tracks ----------

const withSerial = (fn) => {
  process.env.DTD_TRACKS = "serial";
  try {
    return fn();
  } finally {
    delete process.env.DTD_TRACKS;
  }
};

test("framing block: from scenes.json camera and framing fields, on a thirds grid", () => {
  const p = plan();
  p.images["IMG-02"].framing = {
    subject: "lower-left",
    clear: "right",
    height: "low, near the sand",
  };
  p.scenes[0].camera = "Slow push-in 1.00 to 1.06 toward the trilobites. Then hold.";
  p.scenes[2].camera = { move: "lateral track left to right with parallax", height: "eye level" };
  const r = I.buildManifest(p, { title: "Trilobites" });
  assert.deepEqual(r.errors, []);
  const plate = r.manifest.images.find((e) => e.id === "IMG-02");
  assert.deepEqual(plate.framing, {
    subject: "lower-left",
    clear: "right",
    height: "low, near the sand",
    move: "s1_hook: Slow push-in 1.00 to 1.06 toward the trilobites; s3_trilo: lateral track left to right with parallax",
  });
  assert.match(
    plate.fullPrompt,
    /Framing for the planned layout:\n- Aspect: 16:9 landscape, full frame/,
  );
  assert.match(
    plate.fullPrompt,
    /- Subject: on the lower-left thirds intersection \(rule of thirds\)/,
  );
  assert.match(plate.fullPrompt, /- Keep clear: the right third, plain and low in detail/);
  assert.match(plate.fullPrompt, /- Camera height: low, near the sand/);
  assert.match(plate.fullPrompt, /- Planned camera move: s1_hook: Slow push-in .*never crops it/);
  const md = I.renderMarkdown(r.manifest);
  assert.match(md, /- Composition: wide establishing plate.*\n- Framing:\n {2}- Aspect: 16:9/);
  // a clear area on top of the subject is flagged
  p.images["IMG-02"].framing.clear = "lower-left";
  assert.ok(
    I.buildManifest(p).warnings.some((w) =>
      /IMG-02: the clear area \(lower-left\) is where/.test(w),
    ),
  );
});

test("framing: old plans keep prompts and specs; camera text never changes a spec", () => {
  const base = I.buildManifest(plan());
  const old = withSerial(() => I.buildManifest(plan()));
  assert.deepEqual(base.manifest, old.manifest, "no framing fields: manifest identical to serial");
  const cam = plan();
  cam.scenes[0].camera = "slow push-in";
  const withCam = I.buildManifest(cam);
  const spec = (r) => Object.fromEntries(r.manifest.images.map((e) => [e.id, e.spec]));
  assert.deepEqual(spec(withCam), spec(base), "a scene camera only guides the prompt");
  assert.match(withCam.manifest.images[1].fullPrompt, /Planned camera move: slow push-in/);
  assert.deepEqual(
    withSerial(() => I.buildManifest(cam)).manifest.images.map((e) => e.fullPrompt),
    old.manifest.images.map((e) => e.fullPrompt),
    "DTD_TRACKS=serial: the old prompt text byte for byte",
  );
  const fr = plan();
  fr.images["IMG-02"].framing = { clear: "top" };
  assert.notEqual(spec(I.buildManifest(fr))["IMG-02"], spec(base)["IMG-02"]);
});

test("old manifest compatibility: a pre-Phase-10 manifest ingests, and a rewrite keeps images", () => {
  const dir = project();
  withSerial(() => I.writeManifest(dir)); // what the old code wrote
  const oldJson = fs.readFileSync(path.join(dir, I.MANIFEST_JSON), "utf8");
  assert.ok(!oldJson.includes("framing"));
  const inbox = path.join(dir, "inbox");
  write(inbox, "IMG-02.png", png(1920, 1080, { seed: 4 }));
  const r = I.ingest(dir, [inbox]);
  assert.equal(r.results[0].status, "ingested");
  // the plan gains cameras; the new manifest keeps IMG-02 received
  const p = plan();
  p.scenes[0].camera = "slow push-in toward the trilobites";
  write(dir, "production/scenes.json", JSON.stringify(p));
  const m = I.writeManifest(dir);
  assert.equal(m.ok, true);
  assert.deepEqual(m.received, ["IMG-02"]);
  assert.match(
    fs.readFileSync(path.join(dir, I.MANIFEST_MD), "utf8"),
    /Planned camera move: slow push-in/,
  );
});

test("bridge round trip is unchanged: manifest -> owner -> ingest, same results either mode", () => {
  const run = () => {
    const dir = project();
    const m = I.writeManifest(dir);
    const inbox = path.join(dir, "inbox");
    write(inbox, "chatgpt-upload-1", png(1920, 1080, { seed: 7 }));
    const r = I.ingest(dir, [inbox], { as: ["IMG-02"] });
    const strip = (x) => JSON.parse(JSON.stringify(x).replaceAll(dir, "<dir>"));
    return {
      md: fs.readFileSync(path.join(dir, I.MANIFEST_MD), "utf8"),
      summary: strip({ ...m, manifest: undefined }),
      ingest: strip(r),
      stored: fs.readdirSync(path.join(dir, I.ASSET_DIR)),
    };
  };
  const now = run();
  const old = withSerial(run);
  assert.deepEqual(now, old);
  assert.equal(now.ingest.results[0].status, "ingested");
  assert.deepEqual(now.ingest.unblocked, ["s1_hook"]);
});

const BENCH = "/home/user/bench/ba/production/scenes.json";
/** The bottled-air plan (8 scenes) with its two generated plates as ChatGPT manifest images. */
function benchPlan() {
  const scenes = JSON.parse(fs.readFileSync(BENCH, "utf8"));
  const desc = (k) => scenes.flatMap((s) => s.assets).find((a) => a.key === k).desc;
  const add = (id, img) =>
    scenes.find((s) => s.id === id).layers?.push({ kind: "plate", provenance: "ai", image: img }) ??
    (scenes.find((s) => s.id === id).layers = [{ kind: "plate", provenance: "ai", image: img }]);
  add("s4_serious_can", "IMG-01");
  add("s8_free_breath", "IMG-01");
  add("s6_british_jars", "IMG-02");
  return {
    images: {
      "IMG-01": {
        title: "Rockies plate",
        prompt: desc("plate_rockies"),
        aspect: "16:9",
        composition: "lake and peaks in the lower half, sky above",
        framing: { subject: "bottom", clear: "top" },
      },
      "IMG-02": {
        title: "British countryside plate",
        prompt: desc("plate_british"),
        aspect: "16:9",
        composition: "character on the left, open sky to the right",
        framing: { subject: "left", clear: "right" },
      },
    },
    scenes,
  };
}

/**
 * The new order on a plan: plan locked -> manifest + request in the same turn ->
 * narration, sound and image-free scenes while images are out -> image scenes.
 */
function dryRun(p, imageFiles) {
  const dir = project(p);
  for (const k of ["brief", "research", "script", "direction"]) P.done(dir, k);
  const m = I.writeManifest(dir); // the request goes to the coordinator in this turn
  assert.equal(m.ok, true, m.errors?.join("; "));
  P.logEvent(dir, { event: "wait-start", why: "owner", note: "image manifest sent" });
  P.setTrack(dir, "narration", "running");
  P.done(dir, "narration");
  P.setTrack(dir, "narration", "ready");
  P.setTrack(dir, "sound", "running", "score, SFX pass, ambience bed on locked narration timing");
  P.setTrack(dir, "scenes", "running");
  const mid = P.tracksView(dir);
  const sids = (Array.isArray(p) ? p : p.scenes).map((s) => s.id);
  const imageScenes = sids.filter((id) => !mid.buildable.includes(id));
  for (const id of mid.buildable) {
    write(dir, `compositions/${id}.html`, `<div id="${id}"></div>`);
    P.scene(dir, id, "built", [`compositions/${id}.html`]);
  }
  for (const id of imageScenes) {
    write(dir, `compositions/${id}.html`, `<div id="${id}"></div>`);
    assert.throws(
      () => P.scene(dir, id, "built", [`compositions/${id}.html`]),
      /waits for AI images/,
    );
  }
  const inbox = path.join(dir, "inbox");
  for (const [id, buf] of Object.entries(imageFiles)) write(inbox, `${id}.png`, buf);
  P.logEvent(dir, { event: "wait-end", why: "owner" });
  const r = I.ingest(dir, [inbox]);
  assert.equal(r.ok, true);
  for (const id of imageScenes) P.scene(dir, id, "built", [`compositions/${id}.html`]);
  const ev = P.readEvents(dir);
  const firstBuild = ev.findIndex((e) => e.event === "scene-built");
  const request = ev.findIndex((e) => e.event === "track-running" && e.track === "images");
  return { dir, mid, ev, firstBuild, request, imageScenes, end: P.tracksView(dir) };
}

test("dry run, bench plan (bottled air): manifest before any build, tracks concurrent", (t) => {
  if (!fs.existsSync(BENCH)) return t.skip("bench project not on this machine");
  const p = benchPlan();
  const man = I.buildManifest(p);
  assert.deepEqual(man.errors, []);
  const british = man.manifest.images.find((e) => e.id === "IMG-02");
  assert.match(british.fullPrompt, /Subject: on the left third line/);
  assert.match(british.fullPrompt, /Keep clear: the right third/);
  assert.match(
    british.fullPrompt,
    /Planned camera move: Arrive from a whip, then one slow push-in/,
  );
  const d = dryRun(p, {
    "IMG-01": png(1920, 1080, { seed: 11 }),
    "IMG-02": png(1920, 1080, { seed: 12 }),
  });
  assert.ok(d.request >= 0 && d.request < d.firstBuild, "image request before the first build");
  assert.deepEqual(d.imageScenes, ["s4_serious_can", "s6_british_jars", "s8_free_breath"]);
  assert.equal(d.mid.buildable.length, 5, "5 of 8 scenes need no image and go ahead");
  assert.deepEqual(d.mid.running, ["images", "sound", "scenes"]);
  assert.ok(d.end.peakConcurrent >= 3, `peak ${d.end.peakConcurrent}`);
  assert.equal(d.end.tracks.images.status, "ready");
  assert.deepEqual(d.end.waiting, {});
});

test("dry run, synthetic plan: narration, images and sound run at once; chart scene first", () => {
  const p = plan();
  p.scenes.push({ id: "s4_chart", start: 12, end: 16, layers: [{ kind: "chart" }] });
  const d = dryRun(p, {
    "IMG-01": png(1536, 1024, { seed: 21 }),
    "IMG-02": png(1920, 1080, { seed: 22 }),
    "IMG-03": png(1536, 1536, { alpha: true, seed: 23 }),
  });
  assert.ok(d.request < d.firstBuild);
  assert.deepEqual(d.mid.buildable, ["s2_fossil", "s4_chart"]);
  assert.deepEqual(d.mid.waiting, {
    s1_hook: ["IMG-02"],
    s3_trilo: ["IMG-02", "IMG-03", "IMG-01"],
  });
  // narration was running while images were out (before it was marked ready)
  const at = (track, status) =>
    d.ev.findIndex((e) => e.track === track && e.event === `track-${status}`);
  assert.ok(at("images", "running") < at("narration", "running"));
  assert.ok(at("narration", "running") < at("narration", "ready"));
  assert.ok(at("sound", "running") < at("images", "ready"), "sound starts before images are in");
  assert.ok(d.end.peakConcurrent >= 2);
});
