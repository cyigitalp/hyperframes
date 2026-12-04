import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as P from "./production.mjs";
import * as Q from "../creative-qc/cqc.mjs";

function project() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "prod-"));
  P.init(dir, { title: "Test", credits: 100 });
  return dir;
}
const write = (dir, f, text) => {
  fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
  fs.writeFileSync(path.join(dir, f), text);
};

test("init resumes instead of resetting", () => {
  const dir = project();
  write(dir, "production/brief.md", "idea");
  P.done(dir, "brief", ["production/brief.md"]);
  P.init(dir, { title: "Other", credits: 5 });
  const s = P.load(dir);
  assert.equal(s.title, "Test");
  assert.equal(s.stages.brief.status, "done");
});

test("status resumes at the first open stage and flags changed files", () => {
  const dir = project();
  write(dir, "production/brief.md", "idea");
  write(dir, "production/research.md", "facts");
  P.done(dir, "brief", ["production/brief.md"]);
  P.done(dir, "research", ["production/research.md"]);
  assert.equal(P.status(dir).next, "script");
  write(dir, "production/research.md", "edited facts");
  const st = P.status(dir);
  assert.equal(st.next, "research");
  assert.deepEqual(st.stages[1].changed, ["production/research.md"]);
});

test("reopen marks later done stages for recheck only", () => {
  const dir = project();
  for (const k of ["brief", "research", "script"]) {
    write(dir, `production/${k}.md`, k);
    P.done(dir, k, [`production/${k}.md`]);
  }
  P.reopen(dir, "research", "wrong date");
  const st = P.status(dir);
  assert.equal(st.next, "research");
  assert.equal(st.stages[2].status, "recheck");
});

test("done refuses missing outputs and unknown stages", () => {
  const dir = project();
  assert.throws(() => P.done(dir, "script", ["nope.md"]), /missing output/);
  assert.throws(() => P.done(dir, "nope"), /unknown stage/);
});

const throughNarration = (dir) => {
  for (const k of P.STAGES.slice(0, P.STAGES.indexOf("narration") + 1)) P.done(dir, k);
};

test("failed scenes are listed for repair with attempt counts", () => {
  const dir = project();
  throughNarration(dir);
  write(dir, "compositions/s1.html", "<a>");
  write(dir, "compositions/s2.html", "<b>");
  P.scene(dir, "s1", "ok", ["compositions/s1.html"]);
  P.scene(dir, "s2", "failed", [], "text overflow");
  P.scene(dir, "s2", "failed");
  const st = P.status(dir);
  assert.deepEqual(st.repair, ["s2"]);
  assert.equal(st.scenes[1].attempts, 2);
  assert.equal(st.scenes[1].note, "text overflow");
  write(dir, "compositions/s1.html", "<changed>");
  assert.deepEqual(P.status(dir).repair, ["s1", "s2"]);
});

test("a registered asset is reused until its file changes", () => {
  const dir = project();
  assert.equal(P.asset(dir, "hero").ok, false);
  write(dir, "assets/hero.png", "png");
  P.asset(dir, "hero", { path: "assets/hero.png", source: "higgsfield", credits: 4, job: "j1" });
  assert.equal(P.asset(dir, "hero").ok, true);
  write(dir, "assets/hero.png", "other");
  assert.equal(P.asset(dir, "hero").why, "file changed");
});

test("spend refuses past the budget unless approved", () => {
  const dir = project();
  assert.equal(P.spend(dir, 60, { what: "narration" }).ok, true);
  assert.equal(P.spend(dir, 50, { what: "video", record: false }).ok, false);
  assert.equal(P.spend(dir, 50, { what: "video" }).ok, false);
  assert.equal(P.load(dir).budget.elevenlabs.spent, 60);
  assert.equal(P.spend(dir, 50, { what: "video", approved: true }).left, -10);
  P.setBudget(dir, 200, "owner raised it");
  assert.equal(P.status(dir).budget.elevenlabs.left, 90);
  assert.equal(P.load(dir).budget.ledger[0].provider, "elevenlabs");
});

test("Higgsfield is off by default and never switched on by an approval", () => {
  const dir = project();
  const off = P.spend(dir, 1, {
    what: "plate",
    provider: "higgsfield",
    use: "image",
    approved: true,
  });
  assert.equal(off.ok, false);
  assert.equal(off.disabled, true);
  assert.equal(P.status(dir).budget.higgsfield.enabled, false);
  assert.throws(() => P.setBudget(dir, 10, "", { provider: "higgsfield" }), /authorisation/);
  P.setBudget(dir, 10, "owner: use Higgsfield for one video clip, 10 credits", {
    provider: "higgsfield",
    uses: ["video"],
  });
  assert.equal(
    P.spend(dir, 2, { what: "plate", provider: "higgsfield", use: "image" }).disabled,
    true,
  );
  assert.equal(P.spend(dir, 4, { what: "clip", provider: "higgsfield", use: "video" }).ok, true);
  assert.equal(P.status(dir).budget.higgsfield.left, 6);
  assert.equal(P.status(dir).budget.elevenlabs.spent, 0);
  P.setBudget(dir, 0, "owner: done with Higgsfield", { provider: "higgsfield" });
  assert.equal(P.spend(dir, 1, { what: "clip", provider: "higgsfield", use: "video" }).ok, false);
  assert.equal(
    P.main(["spend", dir, "1", "--what", "x", "--provider", "higgsfield", "--check"]),
    P.EXIT.disabled,
  );
});

test("a v1 state migrates: its Higgsfield budget stays on record but off", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "prod-"));
  write(
    dir,
    "production/state.json",
    JSON.stringify({
      version: 1,
      title: "Old",
      budget: { credits: 8, spent: 4.5, ledger: [{ credits: 1.5, what: "narration" }] },
      stages: Object.fromEntries(P.STAGES.map((k) => [k, { status: "pending" }])),
      scenes: {},
      assets: {},
    }),
  );
  const b = P.status(dir).budget;
  assert.deepEqual(b.higgsfield, { enabled: false, uses: [], credits: 8, spent: 4.5, left: 3.5 });
  assert.equal(b.elevenlabs.credits, 0);
  assert.equal(P.load(dir).budget.ledger[0].provider, "higgsfield");
  assert.equal(P.spend(dir, 1, { what: "x", provider: "higgsfield" }).disabled, true);
});

test("a scene is final only after the narration it is timed to", () => {
  const dir = project();
  write(dir, "compositions/s1.html", "<a>");
  P.scene(dir, "s1", "built", ["compositions/s1.html"]);
  assert.throws(() => P.scene(dir, "s1", "ok"), /narration first/);
  throughNarration(dir);
  assert.equal(P.scene(dir, "s1", "ok").status, "ok");
});

test("init records the channel", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "prod-"));
  P.init(dir, { title: "Trilobites", credits: 2000, channel: "example-channel" });
  const st = P.status(dir);
  assert.equal(st.channel, "example-channel");
  assert.equal(st.budget.elevenlabs.credits, 2000);
});

test("deliver gate checks files, the channel's thumbnail word limit and open work", () => {
  process.env.VP_CHANNELS_DIR = path.join(
    path.dirname(new URL(import.meta.url).pathname),
    "fixtures",
    "channels",
  );
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "prod-"));
  P.init(dir, { title: "Test", credits: 100, channel: "example-channel" });
  const d = {
    video: "renders/final.mp4",
    thumbnail: "renders/thumb.png",
    title: "T",
    description: "D",
  };
  write(dir, "renders/final.mp4", "mp4");
  write(dir, "renders/thumb.png", "png");
  write(
    dir,
    "production/delivery.json",
    JSON.stringify({ ...d, thumbnailText: "Way Too Many Words" }),
  );
  const bad = P.deliverCheck(dir);
  assert.throws(() => P.done(dir, "deliver"), /deliver gate/);
  assert.equal(bad.ok, false);
  assert.ok(bad.problems.some((p) => p.includes("channel's 3-word limit")));
  // no channel: no word limit; an unknown channel profile is a problem, not a silent default
  const free = project();
  const st = JSON.parse(fs.readFileSync(path.join(free, "production", "state.json"), "utf8"));
  fs.writeFileSync(
    path.join(free, "production", "state.json"),
    JSON.stringify({ ...st, channel: "" }),
  );
  write(free, "renders/final.mp4", "mp4");
  write(free, "renders/thumb.png", "png");
  write(
    free,
    "production/delivery.json",
    JSON.stringify({ ...d, thumbnailText: "Way Too Many Words" }),
  );
  assert.ok(!P.deliverCheck(free).problems.some((p) => /word/.test(p)));
  fs.writeFileSync(
    path.join(free, "production", "state.json"),
    JSON.stringify({ ...st, channel: "nope" }),
  );
  assert.ok(P.deliverCheck(free).problems.some((p) => /no channel profile nope/.test(p)));
  write(dir, "production/delivery.json", JSON.stringify({ ...d, thumbnailText: "Gold Rush" }));
  for (const k of P.STAGES.slice(0, -1)) P.done(dir, k);
  assert.ok(P.deliverCheck(dir).problems.some((p) => p.startsWith("creative QC gate missing")));
  const sha = P.sha256(path.join(dir, "renders/final.mp4"));
  write(
    dir,
    "production/qc/gate.json",
    JSON.stringify({ pass: false, problems: ["hook 2 is under 4"], videoSha256: sha }),
  );
  assert.ok(P.deliverCheck(dir).problems.some((p) => p.includes("hook 2 is under 4")));
  write(
    dir,
    "production/qc/gate.json",
    JSON.stringify({ pass: true, problems: [], videoSha256: "old" }),
  );
  assert.ok(P.deliverCheck(dir).problems.some((p) => p.includes("different render")));
  write(
    dir,
    "production/qc/gate.json",
    JSON.stringify({ pass: true, problems: [], videoSha256: sha }),
  );
  assert.deepEqual(P.deliverCheck(dir), { ok: true, problems: [] });
  // severity gate: PASS-WITH-NOTES delivers, FAIL never does
  const verdict = (v) =>
    write(
      dir,
      "production/qc/gate.json",
      JSON.stringify({ pass: v !== "FAIL", verdict: v, problems: [], videoSha256: sha }),
    );
  verdict("FAIL");
  assert.equal(P.deliverCheck(dir).ok, false);
  verdict("PASS-WITH-NOTES");
  assert.deepEqual(P.deliverCheck(dir), { ok: true, problems: [] });
  P.done(dir, "deliver", ["production/delivery.json"]);
  assert.equal(P.status(dir).next, null);
});

test("CLI exit codes", () => {
  const dir = project();
  assert.equal(P.main(["spend", dir, "500", "--what", "x", "--check"]), P.EXIT.budget);
  assert.equal(P.main(["asset", dir, "none"]), P.EXIT.missing);
  assert.equal(P.main(["deliver", dir]), P.EXIT.incomplete);
});

// ---- Phase 0 telemetry ------------------------------------------------------

test("telemetry: stage start/done/reopen append events and keep history", () => {
  const dir = project();
  write(dir, "production/brief.md", "idea");
  P.start(dir, "brief");
  P.done(dir, "brief", ["production/brief.md"]);
  const first = P.load(dir).stages.brief;
  assert.ok(first.startedAt && first.firstDoneAt && first.lastDoneAt);
  assert.equal(first.reopenCount, 0);
  P.reopen(dir, "brief", "new angle");
  P.reopen(dir, "brief", "again before redo"); // reopening an open stage does not count twice
  P.done(dir, "brief", ["production/brief.md"]);
  const s = P.load(dir).stages.brief;
  assert.equal(s.reopenCount, 1);
  assert.equal(s.firstDoneAt, first.firstDoneAt);
  assert.ok(s.lastDoneAt >= first.lastDoneAt);
  const ev = P.readEvents(dir).map((e) => e.event);
  assert.deepEqual(ev, ["stage-start", "stage-done", "stage-reopen", "stage-reopen", "stage-done"]);
  assert.ok(P.readEvents(dir)[1].ms >= 0);
});

test("telemetry: scene repairs, waits and renders feed the time report", () => {
  const dir = project();
  throughNarration(dir);
  P.scene(dir, "s1", "built");
  P.scene(dir, "s1", "failed", [], "hold 2.1 s");
  P.scene(dir, "s1", "ok");
  P.logEvent(dir, { event: "wait-start", why: "owner" });
  P.logEvent(dir, { event: "wait-end", why: "owner", ms: 60000 });
  P.logEvent(dir, { event: "render-end", ms: 90000, frames: 1185, fps: 13.2 });
  const t = P.timeReport(dir);
  assert.equal(t.scenes.repaired, 1);
  assert.equal(t.scenes.failedAttempts, 1);
  assert.equal(t.waits.owner, 60000);
  assert.deepEqual(t.renders, { count: 1, ms: 90000, frames: 1185 });
  assert.ok(P.readEvents(dir).some((e) => e.event === "scene-repaired" && e.scene === "s1"));
});

test("telemetry: a torn last line is skipped, an old state without history still works", () => {
  const dir = project();
  fs.appendFileSync(P.eventsPath(dir), '{"ts":"x","event":"ok"}\n{"ts":"y","ev');
  assert.equal(P.readEvents(dir).length, 1);
  // an E01-style state: done stages with only `at`
  const s = P.load(dir);
  s.stages.brief = { status: "done", at: "2026-11-01T00:00:00.000Z", outputs: {}, note: "" };
  P.save(dir, s);
  const t = P.timeReport(dir);
  assert.equal(t.stages[0].firstDoneAt, "2026-11-01T00:00:00.000Z");
  assert.equal(P.status(dir).next, "research");
});

test("telemetry: VP_TELEMETRY=off writes nothing; CLI wait validates its reason", () => {
  const dir = project();
  process.env.VP_TELEMETRY = "off";
  P.start(dir, "brief");
  delete process.env.VP_TELEMETRY;
  assert.equal(P.readEvents(dir).length, 0);
  const log = console.log;
  console.log = () => {};
  try {
    assert.equal(P.main(["wait", dir, "start", "--why", "lunch"]), P.EXIT.usage);
    assert.equal(P.main(["wait", dir, "start", "--why", "owner"]), P.EXIT.ok);
    assert.equal(P.main(["time", dir, "--json"]), P.EXIT.ok);
  } finally {
    console.log = log;
  }
  assert.equal(P.readEvents(dir)[0].event, "wait-start");
});

// ---- Phase 10: tracks, per-scene readiness, no placeholders ----------------

test("tracks: set and show, blocked needs a reason, telemetry, status and CLI", () => {
  const dir = project();
  const v0 = P.tracksView(dir);
  assert.deepEqual(Object.keys(v0.tracks), P.TRACKS);
  assert.ok(P.TRACKS.every((k) => v0.tracks[k].status === "pending"));
  P.setTrack(dir, "narration", "running");
  P.setTrack(dir, "images", "running", "manifest sent");
  P.setTrack(dir, "narration", "running"); // unchanged: no new event
  assert.throws(() => P.setTrack(dir, "sound", "blocked"), /needs --why/);
  assert.throws(() => P.setTrack(dir, "music", "running"), /track:/);
  assert.throws(() => P.setTrack(dir, "sound", "done"), /track status:/);
  P.setTrack(dir, "sound", "blocked", "narration timing not locked");
  const st = P.status(dir);
  assert.deepEqual(st.tracks.running, ["narration", "images"]);
  assert.equal(st.tracks.tracks.sound.why, "narration timing not locked");
  assert.equal(st.tracks.peakConcurrent, 2);
  const ev = P.readEvents(dir).filter((e) => e.track);
  assert.deepEqual(
    ev.map((e) => `${e.track}:${e.event}`),
    ["narration:track-running", "images:track-running", "sound:track-blocked"],
  );
  assert.equal(P.main(["track", dir, "footage", "ready"]), P.EXIT.ok);
  assert.equal(P.load(dir).tracks.footage.status, "ready");
  assert.equal(P.main(["tracks", dir]), P.EXIT.ok);
});

test("placeholders: a scene built on one is refused; VP_TRACKS=serial restores the old rule", () => {
  const dir = project();
  const bad = {
    "compositions/a.html": '<div class="clip" data-placeholder="IMG-04"></div>',
    "compositions/b.html": '<img src="assets/placeholders/plate.png">',
    "compositions/c.html":
      "<div style=\"background:url('assets/rig_placeholders/arm.png')\"></div>",
    "compositions/d.html": '<script>const p = "assets/ai/IMG-02_placeholder.webp";</script>',
    "compositions/placeholder_s5.html": "<div></div>",
  };
  for (const [f, t] of Object.entries(bad)) {
    write(dir, f, t);
    assert.throws(() => P.scene(dir, "s1", "built", [f]), /built on placeholders/, f);
  }
  // an input's placeholder= text attribute is not an asset reference
  write(
    dir,
    "compositions/ok.html",
    '<input placeholder="type here"><img src="assets/ai/IMG-02.png">',
  );
  assert.equal(P.scene(dir, "s1", "built", ["compositions/ok.html"]).status, "built");
  assert.ok(P.readEvents(dir).some((e) => e.event === "scene-refused" && e.scene === "s1"));
  // ok re-checks the recorded outputs: a placeholder edited in later is caught
  write(dir, "compositions/ok.html", '<img src="assets/placeholders/plate.png">');
  for (const k of P.STAGES.slice(0, P.STAGES.indexOf("narration") + 1)) P.done(dir, k);
  assert.throws(() => P.scene(dir, "s1", "ok"), /built on placeholders/);
  process.env.VP_TRACKS = "serial";
  try {
    assert.equal(P.scene(dir, "s2", "built", ["compositions/b.html"]).status, "built");
  } finally {
    delete process.env.VP_TRACKS;
  }
});

test("footage and images in scenes.json gate built and ok per scene", () => {
  const dir = project();
  write(
    dir,
    "production/scenes.json",
    JSON.stringify({
      images: {},
      scenes: [
        { id: "s1", layers: [{ kind: "clip", provenance: "authentic", footage: "ft:volcano" }] },
        { id: "s2", assets: [{ key: "ft:lava", source: "footage" }] },
        { id: "s3", layers: [{ kind: "plate", provenance: "ai", image: "IMG-01" }] },
        { id: "s4", layers: [{ kind: "chart" }] },
      ],
    }),
  );
  write(dir, "compositions/s.html", "<div></div>");
  const v = P.tracksView(dir);
  assert.deepEqual(v.buildable, ["s4"]);
  assert.deepEqual(v.waiting, { s1: ["ft:volcano"], s2: ["ft:lava"], s3: ["IMG-01"] });
  assert.throws(
    () => P.scene(dir, "s1", "built", ["compositions/s.html"]),
    /waits for footage ft:volcano/,
  );
  assert.throws(
    () => P.scene(dir, "s2", "built", ["compositions/s.html"]),
    /waits for footage ft:lava/,
  );
  assert.throws(
    () => P.scene(dir, "s3", "built", ["compositions/s.html"]),
    /no image manifest exists: run images.mjs manifest/,
  );
  write(dir, "assets/volcano.mp4", "mp4");
  P.asset(dir, "ft:volcano", { path: "assets/volcano.mp4", licence: "CC BY 4.0" });
  assert.equal(P.scene(dir, "s1", "built", ["compositions/s.html"]).status, "built");
  assert.equal(P.scene(dir, "s4", "built", ["compositions/s.html"]).status, "built");
  // a footage file that changes after the build blocks ok
  for (const k of P.STAGES.slice(0, P.STAGES.indexOf("narration") + 1)) P.done(dir, k);
  write(dir, "assets/volcano.mp4", "other");
  assert.throws(() => P.scene(dir, "s1", "ok"), /waits for footage ft:volcano/);
  process.env.VP_TRACKS = "serial";
  try {
    assert.equal(P.scene(dir, "s2", "built", ["compositions/s.html"]).status, "built");
    assert.equal(P.tracksView(dir).serial, true);
  } finally {
    delete process.env.VP_TRACKS;
  }
});

test("scene ok needs a passing, hash-matching scene QC once there is a master timeline", () => {
  const dir = project();
  throughNarration(dir);
  write(
    dir,
    "index.html",
    `<div id="root" data-composition-id="main" data-duration="8">
<div id="s1" data-composition-id="s1" data-composition-src="compositions/s1.html" data-start="0" data-duration="4"></div>
<div id="s2" data-composition-id="s2" data-composition-src="compositions/s2.html" data-start="4" data-duration="4"></div>
</div>`,
  );
  write(dir, "compositions/s1.html", "<template>one</template>");
  write(dir, "compositions/s2.html", "<template>two</template>");
  assert.throws(() => P.scene(dir, "s1", "ok"), /no scene QC/);
  const qc = (pass, extra = {}) =>
    write(
      dir,
      "production/qc/scenes/s1.json",
      JSON.stringify({
        hash: Q.sceneHash(dir, "s1"),
        pass,
        framing: { ran: true, findings: [] },
        findings: pass ? [] : [{ status: "open", problem: "static hold 1-3 s" }],
        ...extra,
      }),
    );
  qc(false);
  assert.throws(() => P.scene(dir, "s1", "ok"), /failed scene QC: static hold/);
  qc(true, { framing: { ran: false, skipped: true, findings: [] } });
  assert.throws(() => P.scene(dir, "s1", "ok"), /without the framing check/);
  qc(true);
  assert.equal(P.scene(dir, "s1", "ok").status, "ok");
  // editing the composition or its timing invalidates the QC
  write(dir, "compositions/s1.html", "<template>one, edited</template>");
  assert.throws(() => P.scene(dir, "s1", "ok"), /changed since its scene QC/);
  // a scene that is not on the master timeline cannot be measured
  assert.throws(() => P.scene(dir, "s9", "ok"), /not on the master timeline/);
  // rollback switch: the old rule
  process.env.VP_SCENE_QC = "off";
  try {
    assert.equal(P.scene(dir, "s1", "ok").status, "ok");
  } finally {
    delete process.env.VP_SCENE_QC;
  }
});

test("a project without tracks keeps the pre-v2 status output", () => {
  const dir = project();
  assert.equal(P.status(dir).tracks.stored, false);
  P.setTrack(dir, "narration", "running");
  assert.equal(P.status(dir).tracks.stored, true);
});

test("the engine ships no channel's profile: channels/ holds only its README", () => {
  const here = path.dirname(new URL(import.meta.url).pathname);
  assert.deepEqual(fs.readdirSync(path.join(here, "channels")), ["README.md"]);
});
