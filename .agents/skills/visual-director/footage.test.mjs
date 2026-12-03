import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { classifyLicence, classifyArchive } from "./sources/licence.mjs";
import { politeFetch, retryAfterSeconds, userAgent } from "./sources/http.mjs";
import { searchCommonsVideo, fromCommonsVideo } from "./sources/commons.mjs";
import { searchArchive } from "./sources/archive.mjs";
import { searchPexels } from "./sources/pexels.mjs";
import { searchPixabay } from "./sources/pixabay.mjs";
import { searchNasaVideo, pickNasaFile } from "./sources/nasa.mjs";
import { searchNps } from "./sources/nps.mjs";
import { searchVideo } from "./sources/index.mjs";
import * as F from "./footage.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const fx = (n) => JSON.parse(fs.readFileSync(path.join(HERE, "sources", "fixtures", n), "utf8"));
const res = (body, status = 200, headers = {}) => ({
  ok: status >= 200 && status < 300,
  status,
  headers: { get: (k) => headers[k.toLowerCase()] ?? null },
  json: async () => body,
  arrayBuffer: async () => (Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body))),
});
/** fetch stub: routes by URL substring to fixture bodies, records calls. */
const stub = (routes) => {
  const calls = [];
  const f = async (url, init) => {
    calls.push({ url, init });
    for (const [k, v] of Object.entries(routes))
      if (url.includes(k)) return typeof v === "function" ? v(url) : res(v);
    return res({}, 404);
  };
  f.calls = calls;
  return f;
};
const noSleep = async () => {};
const ENV = { DTD_COMMONS_CONTACT: "" };

test("licence set: PD, CC0, CC BY, CC BY-SA, Pexels, Pixabay pass; NC, ND, unlabelled fail", () => {
  const pass = {
    "Public domain": "PD",
    PDM: "PD",
    "NASA (public domain)": "PD",
    "US government work (public domain)": "PD",
    CC0: "CC0",
    "CC BY 4.0": "CC BY",
    "cc-by-2.0": "CC BY",
    "CC BY-SA 4.0": "CC BY-SA",
    "CC BY-SA 3.0 de": "CC BY-SA",
    "Pexels licence": "Pexels",
    "Pixabay content licence": "Pixabay",
  };
  for (const [l, id] of Object.entries(pass)) {
    const c = classifyLicence(l);
    assert.ok(c.ok, `${l}: ${c.reason}`);
    assert.equal(c.id, id, l);
  }
  for (const l of [
    "CC BY-NC 4.0",
    "CC BY-ND 4.0",
    "CC BY-NC-SA 3.0",
    "cc-by-nc-nd",
    "All rights reserved",
    "Editorial use only",
    "",
    undefined,
    "GFDL",
    "Attribution",
  ])
    assert.equal(classifyLicence(l).ok, false, String(l));
  // licence URL alone (Commons LicenseUrl, IA licenseurl)
  assert.equal(
    classifyLicence("", { url: "https://creativecommons.org/licenses/by-sa/3.0/" }).name,
    "CC BY-SA 3.0",
  );
  assert.equal(
    classifyLicence("", { url: "https://creativecommons.org/licenses/by-nc/4.0/" }).ok,
    false,
  );
  // obligations
  const sa = classifyLicence("CC BY-SA 4.0").obligations;
  assert.deepEqual([sa.attribution, sa.licenceLink, sa.shareAlike], [true, true, true]);
  assert.match(sa.notes.join(" "), /same licence/);
  const by = classifyLicence("CC BY 4.0");
  assert.equal(by.obligations.shareAlike, false);
  assert.equal(by.url, "https://creativecommons.org/licenses/by/4.0/");
  assert.equal(classifyLicence("CC0").obligations.attribution, false);
  // Internet Archive only with an explicit PD/CC mark
  assert.ok(classifyArchive("http://creativecommons.org/publicdomain/mark/1.0/").ok);
  assert.equal(classifyArchive("").ok, false);
  assert.equal(classifyArchive("http://www.example.org/terms").ok, false);
  assert.equal(classifyArchive("https://creativecommons.org/licenses/by-nd/4.0/").ok, false);
});

test("licence preference: PD and CC0, then CC BY, then Pexels/Pixabay, CC BY-SA last", async () => {
  const { byLicencePreference, licenceRank } = await import("./sources/licence.mjs");
  const order = byLicencePreference([
    { id: "sa", licence: "CC BY-SA 4.0" },
    { id: "px", licence: "Pexels" },
    { id: "by", licence: "CC BY 4.0" },
    { id: "pd", licence: "Public domain" },
    { id: "cc0", licence: "CC0" },
  ]).map((c) => c.id);
  assert.deepEqual(order, ["pd", "cc0", "by", "px", "sa"]);
  assert.equal(licenceRank("CC BY-NC 4.0"), 9);
});

test("User-Agent is descriptive, has no e-mail in code, contact from DTD_COMMONS_CONTACT", () => {
  const ua = userAgent({});
  assert.match(ua, /^hyperframes-visual-director\/\d/);
  assert.doesNotMatch(ua, /@/);
  assert.match(ua, /DTD_COMMONS_CONTACT/);
  assert.match(
    userAgent({ DTD_COMMONS_CONTACT: "https://example.org/contact" }),
    /contact: https:\/\/example\.org\/contact/,
  );
});

test("a Commons 429 backs off (Retry-After, then exponential) and retries, not a crash", async () => {
  let n = 0;
  const waits = [];
  const f = async () =>
    ++n <= 2 ? res("", 429, n === 1 ? { "retry-after": "7" } : {}) : res(fx("commons-video.json"));
  const r = await searchCommonsVideo("dragonfly", {
    fetchImpl: f,
    sleep: async (ms) => waits.push(ms),
    env: ENV,
  });
  assert.equal(n, 3);
  assert.deepEqual(waits, [7000, 2000]); // Retry-After 7 s, then base*2^1
  assert.equal(r.records.length, 3);
  // persistent 429: a clean error result from searchVideo, never a throw
  const always = async () => res("", 429, { "retry-after": "1" });
  const v = await searchVideo("x", {
    source: "commons",
    fetchImpl: always,
    sleep: noSleep,
    env: ENV,
  });
  assert.equal(v.candidates.length, 0);
  assert.match(v.sources[0].error, /HTTP 429/);
  assert.equal(
    retryAfterSeconds("Wed, 02 Dec 2026 03:31:00 GMT", Date.parse("Wed, 02 Dec 2026 03:30:30 GMT")),
    30,
  );
  // network error then success
  let m = 0;
  const flaky = async () => {
    if (++m === 1) throw new Error("ECONNRESET");
    return res({ ok: 1 });
  };
  assert.equal(
    (await politeFetch("https://x.org", { fetchImpl: flaky, sleep: noSleep })).status,
    200,
  );
});

test("Commons video search asks for a 640 px poster and records it", async () => {
  const { commonsVideoUrl } = await import("./sources/commons.mjs");
  assert.match(commonsVideoUrl("dragonfly"), /iiurlwidth=640/);
  const r = fromCommonsVideo({
    pageid: 1,
    title: "File:x.webm",
    imageinfo: [{ url: "u", thumburl: "https://upload.wikimedia.org/x.webm.jpg", extmetadata: {} }],
  });
  assert.equal(r.poster, "https://upload.wikimedia.org/x.webm.jpg");
});

test("Commons video: licence, author, duration, resolution; NC rejected", async () => {
  const f = stub({ "commons.wikimedia.org": fx("commons-video.json") });
  const r = await searchVideo("dragonfly", {
    source: "commons",
    fetchImpl: f,
    sleep: noSleep,
    env: ENV,
  });
  assert.match(f.calls[0].url, /gsrsearch=filetype%3Avideo%20dragonfly/);
  assert.match(f.calls[0].init.headers["User-Agent"], /hyperframes-visual-director/);
  assert.equal(r.candidates.length, 2);
  const [b, a] = r.candidates; // licence preference: the CC0 clip ranks above the CC BY-SA one
  assert.equal(a.licence, "CC BY-SA 4.0");
  assert.equal(a.author, "Example Naturalist");
  assert.equal(a.duration, 21.4);
  assert.equal(a.resolution, "1920x1080");
  assert.match(a.page, /^https:\/\/commons\.wikimedia\.org\/wiki\/File:/);
  assert.ok(a.obligations.shareAlike);
  assert.equal(b.licenceId, "CC0");
  assert.equal(r.rejected.length, 1);
  assert.match(r.rejected[0].reason, /non-commercial/);
  const nf = fromCommonsVideo({
    pageid: 1,
    title: "File:x.webm",
    imageinfo: [
      { extmetadata: { LicenseShortName: { value: "CC BY 4.0" }, NonFree: { value: "true" } } },
    ],
  });
  assert.equal(nf.commercialOk, false);
});

test("Internet Archive: explicit PD/CC mark only, details give duration and file", async () => {
  const f = stub({
    "advancedsearch.php": fx("archive-search.json"),
    "/metadata/dragonfly_pond_1958": fx("archive-metadata.json"),
  });
  const r = await searchArchive("dragonfly", { fetchImpl: f, sleep: noSleep, env: ENV });
  const [pd, nd, none] = r.records;
  assert.ok(pd.commercialOk);
  assert.equal(pd.licenceId, "PD");
  assert.equal(pd.duration, 632); // 00:10:32 of the original
  assert.equal(pd.resolution, "720x480");
  assert.equal(pd.url, "https://archive.org/download/dragonfly_pond_1958/dragonfly_pond_1958.mpeg");
  assert.equal(nd.commercialOk, false);
  assert.equal(none.commercialOk, false);
  assert.equal(f.calls.filter((c) => c.url.includes("/metadata/")).length, 1); // details only for cleared items
});

test("Pexels and Pixabay: keyed, 'not configured' without a key, records with a key", async () => {
  const p0 = await searchPexels("dragonfly", { env: {} });
  assert.equal(p0.configured, false);
  assert.match(p0.note, /PEXELS_API_KEY/);
  const v0 = await searchVideo("x", { source: "pexels,pixabay,nps", env: {} });
  assert.deepEqual(
    v0.sources.map((s) => s.configured),
    [false, false, false],
  );

  const f = stub({
    "api.pexels.com": fx("pexels-videos.json"),
    "pixabay.com/api": fx("pixabay-videos.json"),
  });
  const p = await searchPexels("dragonfly", {
    env: { PEXELS_API_KEY: "k1" },
    fetchImpl: f,
    sleep: noSleep,
  });
  assert.equal(f.calls[0].init.headers.Authorization, "k1");
  const pr = p.records[0];
  assert.equal(pr.licence, "Pexels");
  assert.equal(pr.resolution, "1920x1080"); // the largest file that fits 1080p
  assert.equal(pr.author, "Example Filmer");
  assert.equal(pr.duration, 14);
  const x = await searchPixabay("horsetail", {
    env: { PIXABAY_API_KEY: "k2" },
    fetchImpl: f,
    sleep: noSleep,
  });
  const xr = x.records[0];
  assert.equal(xr.licence, "Pixabay");
  assert.equal(xr.page, "https://pixabay.com/videos/id-125/");
  assert.equal(xr.resolution, "1920x1080");
  assert.equal(xr.obligations.attribution, false);
});

test("NASA video: public domain, logos rejected, manifest picks the original file", async () => {
  const f = stub({ "images-api.nasa.gov": fx("nasa-video.json") });
  const r = await searchNasaVideo("fern", { fetchImpl: f, sleep: noSleep, env: ENV });
  assert.equal(r.records[0].licenceId, "PD");
  assert.match(r.records[0].author, /NASA KSC/);
  assert.equal(r.records[1].commercialOk, false);
  assert.match(pickNasaFile(fx("nasa-manifest.json")), /~orig\.mp4$/);
});

test("NPS: NPS-credited items are PD, third-party credits rejected", async () => {
  const f = stub({ "developer.nps.gov": fx("nps-videos.json") });
  const r = await searchNps("fossil", { env: { NPS_API_KEY: "k" }, fetchImpl: f, sleep: noSleep });
  assert.equal(f.calls[0].init.headers["X-Api-Key"], "k");
  assert.ok(r.records[0].commercialOk);
  assert.equal(r.records[0].duration, 64);
  assert.equal(r.records[0].resolution, "1920x1080");
  assert.equal(r.records[1].commercialOk, false);
});

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "footage-"));
const ffmpegOk = spawnSync("ffmpeg", ["-version"]).status === 0;

test("transcode arguments: 1080p30 H.264, GOP 15, all-intra for short clips", () => {
  const a = F.transcodeArgs("in.webm", "out.mp4", { from: 2, to: 12 });
  const at = (k) => a[a.indexOf(k) + 1];
  assert.equal(at("-g"), "15");
  assert.equal(at("-c:v"), "libx264");
  assert.match(at("-vf"), /1920:1080.*fps=30.*yuv420p/);
  assert.ok(a.includes("-an"));
  assert.equal(
    F.transcodeArgs("i", "o", { from: 0, to: 3 })[
      F.transcodeArgs("i", "o", { from: 0, to: 3 }).indexOf("-g") + 1
    ],
    "1",
  );
  assert.match(at("-ss") + at("-to"), /^212$/);
});

test(
  "get -> trim -> ledger -> credits -> delivery check (real ffmpeg)",
  { skip: !ffmpegOk },
  async () => {
    const project = tmp();
    const src = path.join(project, "src.mp4");
    spawnSync("ffmpeg", [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "testsrc2=size=640x360:rate=25:duration=6",
      "-pix_fmt",
      "yuv420p",
      src,
    ]);
    const bytes = fs.readFileSync(src);
    const cands = (
      await searchVideo("dragonfly", {
        source: "commons",
        fetchImpl: stub({ "commons.wikimedia.org": fx("commons-video.json") }),
        sleep: noSleep,
        env: ENV,
      })
    ).candidates.filter((c) => c.licenceId === "CC BY-SA"); // exercise the share-alike path
    await assert.rejects(
      F.get([{ ...cands[0], commercialOk: false, licence: "CC BY-NC 4.0" }], 0, {
        project,
        key: "x",
      }),
      /non-commercial|not cleared/,
    );
    const got = await F.get(cands, 0, {
      project,
      key: "dragonfly",
      fetchImpl: async () => res(bytes),
      now: "2026-12-02",
    });
    assert.match(got.sha256, /^[0-9a-f]{64}$/);
    const t = F.trim(project, "dragonfly", { from: 2, to: 4, handles: 0.5 });
    assert.equal(t.mediaStart, 0.5);
    assert.equal(t.gop, "all-intra"); // 3 s used range with handles
    const p = F.probe(path.join(project, t.file));
    assert.deepEqual([p.width, p.height, Math.round(p.fps)], [1920, 1080, 30]);
    assert.ok(Math.abs(p.duration - 3) < 0.1);
    const L = F.readLedger(project);
    const row = L.items[0];
    assert.equal(row.retrieved, "2026-12-02");
    assert.equal(row.licence, "CC BY-SA 4.0");
    assert.ok(row.obligations.shareAlike);
    assert.equal(row.files.length, 2);
    assert.throws(
      () =>
        F.ledger(project, {
          key: "y",
          page: "p",
          author: "a",
          licence: "CC BY-ND 4.0",
          files: [{ path: "a", sha256: "0".repeat(64) }],
        }),
      /non-commercial|no-derivatives/,
    );

    const c = F.credits(project);
    assert.match(
      c.description,
      /Anax imperator.*Example Naturalist, CC BY-SA 4\.0 \(https:\/\/creativecommons\.org\/licenses\/by-sa\/4\.0\).*via Wikimedia Commons/,
    );
    assert.match(c.description, /shared under CC BY-SA 4\.0/);
    F.credits(project); // idempotent section
    assert.equal(
      fs.readFileSync(path.join(project, "CREDITS.md"), "utf8").match(/footage-credits:start/g)
        .length,
      1,
    );

    // delivery check: used clip with a row passes; an unledgered photo fails P0; a changed file fails
    fs.mkdirSync(path.join(project, "compositions"));
    fs.writeFileSync(
      path.join(project, "index.html"),
      `<video class="clip" data-provenance="authentic" src="assets/footage/dragonfly.mp4" muted></video>`,
    );
    // owner policy: a used CC BY-SA clip blocks until its share-alike handling is recorded
    const sa = F.checkLedger(project);
    assert.equal(sa.ok, false);
    assert.match(sa.findings[0].problem, /CC BY-SA 4\.0.*share-alike/);
    assert.throws(() => F.shareAlike(project, "dragonfly", " "), /--how/);
    F.shareAlike(
      project,
      "dragonfly",
      "credited with licence link and change note; trimmed clip offered under CC BY-SA 4.0",
    );
    assert.equal(F.checkLedger(project).ok, true);
    fs.mkdirSync(path.join(project, "assets", "photos"), { recursive: true });
    fs.writeFileSync(path.join(project, "assets", "photos", "fossil.jpg"), "x");
    fs.writeFileSync(
      path.join(project, "compositions", "s2.html"),
      `<div style="background-image:url('../assets/photos/fossil.jpg')"></div><img data-provenance="authentic" src="assets/specimen.png">`,
    );
    const bad = F.checkLedger(project);
    assert.equal(bad.ok, false);
    assert.deepEqual(bad.missing.sort(), ["assets/photos/fossil.jpg", "assets/specimen.png"]);
    assert.ok(bad.findings.every((f) => f.severity === "P0"));
    assert.equal(F.checkLedger(project, { env: { DTD_LEDGER_CHECK: "off" } }).ok, true);
    fs.rmSync(path.join(project, "compositions", "s2.html"));
    // kit-style scene scripts load photos by path literal: those count too,
    // and a cut-out made from a recorded item is recorded with derive
    fs.mkdirSync(path.join(project, "scenes"));
    fs.writeFileSync(path.join(project, "assets", "footage", "dragonfly_cut.png"), "cut");
    fs.writeFileSync(
      path.join(project, "scenes", "s19.js"),
      `S.img("assets/footage/dragonfly_cut.png", st); const t = \`assets/photos/\${name}.jpg\`;`,
    );
    assert.deepEqual(F.checkLedger(project).missing, ["assets/footage/dragonfly_cut.png"]);
    assert.throws(
      () => F.derive(project, "dragonfly", "assets/footage/dragonfly_cut.png", ""),
      /--changes/,
    );
    F.derive(project, "dragonfly", "assets/footage/dragonfly_cut.png", "cut out from a frame");
    assert.equal(F.checkLedger(project).ok, true);
    const drow = F.readLedger(project).items[0];
    assert.equal(drow.changes, "trimmed and re-encoded; cut out from a frame");
    assert.ok(drow.files.some((f) => f.role === "source")); // a later trim still cuts from the source
    assert.match(
      F.creditLines(F.readLedger(project)).required[0],
      /Changes: trimmed and re-encoded; cut out/,
    );
    fs.appendFileSync(path.join(project, "assets", "footage", "dragonfly.mp4"), "tamper");
    assert.deepEqual(F.checkLedger(project).changed, ["assets/footage/dragonfly.mp4"]);
  },
);

test("crop: a source region before the 1080p fit; framing warnings for non-16:9 and upscales", () => {
  const a = F.transcodeArgs("in.webm", "out.mp4", { from: 1, to: 3, crop: "1000:562:0:260" });
  assert.match(a[a.indexOf("-vf") + 1], /^crop=1000:562:0:260,scale=1920:1080/);
  assert.throws(() => F.transcodeArgs("i", "o", { crop: "1000x562" }), /W:H:X:Y/);
  assert.deepEqual(F.framingWarnings({ width: 1920, height: 1080 }), []);
  assert.match(F.framingWarnings({ width: 1440, height: 1080 })[0], /not 16:9: cover cuts 25%/);
  assert.match(
    F.framingWarnings({ width: 1440, height: 1080 }, { fit: "contain" })[0],
    /black bars/,
  );
  assert.match(
    F.framingWarnings({ width: 1920, height: 1080 }, { crop: "1000:562:0:260" })[0],
    /enlarged 1\.92x/,
  );
  const L = {
    items: [{ key: "k", kind: "footage", author: "a", licence: "CC BY 4.0", page: "p" }],
  };
  assert.match(F.creditLines(L).required[0], /Changes: trimmed and re-encoded\./);
  L.items[0].changes = "trimmed, re-encoded and graded";
  assert.match(F.creditLines(L).required[0], /Changes: trimmed, re-encoded and graded\./);
});

// Seek test (acceptance, Phase 8): a numbered clip whose frame index is drawn as
// 10 black/white blocks, transcoded by footage.mjs, placed with a trim
// (data-media-start 1.5 s), snapshotted by HyperFrames at 20 random mid-frame
// times; every still must show the expected frame. Needs npx + Chrome, ~10 s:
// DTD_SEEK_TEST=1 node --test footage.test.mjs
test(
  "seek: 20 random HyperFrames snapshots show the expected frame",
  { skip: process.env.DTD_SEEK_TEST !== "1" },
  () => {
    const dir = tmp();
    const proj = path.join(dir, "proj");
    const run = (cmd, args, cwd = dir) => {
      const r = spawnSync(cmd, args, { cwd, encoding: "utf8", timeout: 600000 });
      assert.equal(r.status, 0, `${cmd} ${args.join(" ")}: ${r.stderr}`);
      return r;
    };
    run("ffmpeg", [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "color=c=gray:s=1280x720:r=30:d=12",
      "-vf",
      "geq=lum='if(lt(Y,360),255*mod(floor(N/pow(2,floor(X/128))),2),128)':cb=128:cr=128",
      "-c:v",
      "libx264",
      "-g",
      "300",
      "-bf",
      "3",
      "-pix_fmt",
      "yuv420p",
      "numbered.mp4",
    ]);
    F.transcode(
      path.join(dir, "numbered.mp4"),
      path.join(proj, "assets", "footage", "numbered.mp4"),
    );
    const gsap = path.join(
      HERE,
      "..",
      "..",
      "..",
      "registry",
      "blocks",
      "orbit-card",
      "assets",
      "gsap-3.14.2.min.js",
    );
    fs.mkdirSync(path.join(proj, "lib"), { recursive: true });
    fs.copyFileSync(gsap, path.join(proj, "lib", "gsap.min.js"));
    fs.writeFileSync(
      path.join(proj, "index.html"),
      `<!doctype html><html lang="en"><head><meta charset="UTF-8"><script src="lib/gsap.min.js"></script>
<style>html,body{margin:0;width:1920px;height:1080px;overflow:hidden;background:#000}#root{position:relative;width:1920px;height:1080px;background:#000}#clip{position:absolute;left:0;top:0;width:1920px;height:1080px;object-fit:contain}</style></head>
<body><div id="root" data-composition-id="main" data-start="0" data-duration="9" data-width="1920" data-height="1080">
<video id="clip" class="clip" data-provenance="authentic" src="assets/footage/numbered.mp4" data-start="0" data-duration="9" data-media-start="1.5" data-track-index="0" muted playsinline></video></div>
<script>window.__timelines=window.__timelines||{};window.__timelines["main"]=gsap.timeline({paused:true});</script></body></html>`,
    );
    let s = 12345;
    const rnd = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648;
    const ks = new Set();
    while (ks.size < 20) ks.add(Math.floor(rnd() * 269));
    const at = [...ks].map((k) => ({ k, t: +((k + 0.5) / 30).toFixed(4) }));
    run(
      "npx",
      [
        "--yes",
        `hyperframes@${process.env.HYPERFRAMES_VERSION ?? "0.9.97"}`,
        "snapshot",
        ".",
        "--at",
        at.map((p) => p.t).join(","),
        "--no-end",
        "--keep",
        "-o",
        path.join(dir, "snaps"),
      ],
      proj,
    );
    const bad = [];
    for (const { k, t } of at) {
      const png = path.join(dir, "snaps", `at-${+t.toFixed(3)}s.png`);
      const row = spawnSync("ffmpeg", [
        "-v",
        "error",
        "-i",
        png,
        "-vf",
        "scale=1920:1080,crop=1920:2:0:270,format=gray",
        "-f",
        "rawvideo",
        "-",
      ]).stdout;
      let n = 0;
      for (let b = 0; b < 10; b++) if (row[b * 192 + 96] > 128) n |= 1 << b;
      if (n !== k + 45) bad.push(`${t}s: expected frame ${k + 45}, got ${n}`);
    }
    assert.deepEqual(bad, []);
  },
);
