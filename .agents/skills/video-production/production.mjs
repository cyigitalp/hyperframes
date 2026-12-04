#!/usr/bin/env node
// Production checkpoints for an autonomous HyperFrames video.
// No dependencies (Node 18+). Library exports below; CLI at the bottom.
//
// State lives in <project>/production/state.json. Every finished stage, scene
// and asset records the sha256 of its files, so a resumed session trusts what
// still matches, redoes only what changed or failed, and never pays twice for
// an asset. Paid calls go through `spend`, which refuses anything past the
// owner's budget for that provider. ElevenLabs (narration) is the default
// provider; Higgsfield is off until the owner authorises its use and budget,
// and is never a fallback. AI images listed in production/image-manifest.json
// (images.mjs) gate the scenes that use them, the assets stage and delivery.

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { sceneHash } from "../creative-qc/cqc.mjs";

export const STAGES = [
  "brief", // the approved idea, audience, length, credit budget
  "research", // facts with sources
  "script", // narration script, hook in the first 3 s
  "direction", // creative direction and scene plan (scenes.json)
  "narration", // ElevenLabs narration (narration.mjs) + word timings, before scene timing
  "assets", // every image, clip, model, cutout, sound the plan needs
  "scenes", // every scene composition built and checked
  "edit", // master timeline, transitions, music, SFX mix
  "render", // full MP4 render
  "qc", // check, snapshot review, sound check, final evaluation
  "deliver", // MP4, thumbnail, title, SEO description
];
export const SCENE_STATES = ["planned", "built", "ok", "failed"];
export const EXIT = {
  ok: 0,
  missing: 1,
  usage: 2,
  budget: 3,
  incomplete: 4,
  disabled: 5, // provider off: the owner has not authorised it
  approval: 6, // a voice needs the owner's approval
  provider: 7, // the provider refused or could not be reached
};
export const PROVIDERS = ["elevenlabs", "higgsfield"];
export const DEFAULT_PROVIDER = "elevenlabs";
export const HIGGSFIELD_USES = ["narration", "image", "video", "music", "sfx", "other"];

const now = () => new Date().toISOString();

export function sha256(file) {
  return createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

export function statePath(dir) {
  return path.join(dir, "production", "state.json");
}

const higgsfieldOff = () => ({ enabled: false, credits: 0, spent: 0, uses: [], authorisation: "" });

// v1 had one budget, in Higgsfield credits. v2 keeps one budget per provider;
// a migrated Higgsfield budget stays on record but off until re-authorised.
export function migrate(s) {
  if (s.version >= 2) return s;
  const old = s.budget ?? {};
  s.budget = {
    elevenlabs: { credits: 0, spent: 0 },
    higgsfield: {
      ...higgsfieldOff(),
      credits: Number(old.credits) || 0,
      spent: Number(old.spent) || 0,
      note: "v1 budget, off since v2: the owner must authorise Higgsfield again",
    },
    ledger: (old.ledger ?? []).map((e) => ({ provider: "higgsfield", ...e })),
  };
  s.channel ??= "";
  s.images ??= { received: {}, rejected: {} };
  s.version = 2;
  return s;
}

export function load(dir) {
  const p = statePath(dir);
  if (!fs.existsSync(p)) throw new Error(`no production at ${dir}; run init first`);
  return migrate(JSON.parse(fs.readFileSync(p, "utf8")));
}

export function save(dir, s) {
  const p = statePath(dir);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = `${p}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(s, null, 2)}\n`);
  fs.renameSync(tmp, p); // atomic: an interrupted write never corrupts state
}

// ---- telemetry (Phase 0, Production v2) -------------------------------------------
// Append-only production/events.jsonl: {ts, stage?, scene?, event, ms?, why?, ...}.
// Older code ignores the file; old projects simply have no history.
export const WAIT_REASONS = ["owner", "permission", "external", "render-queue"];

export function eventsPath(dir) {
  return path.join(dir, "production", "events.jsonl");
}

export function logEvent(dir, ev) {
  if (process.env.VP_TELEMETRY === "off") return null;
  const rec = { ts: now(), ...ev };
  for (const k of Object.keys(rec)) if (rec[k] === undefined || rec[k] === "") delete rec[k];
  fs.mkdirSync(path.dirname(eventsPath(dir)), { recursive: true });
  fs.appendFileSync(eventsPath(dir), `${JSON.stringify(rec)}\n`);
  return rec;
}

export function readEvents(dir) {
  const p = eventsPath(dir);
  if (!fs.existsSync(p)) return [];
  return fs
    .readFileSync(p, "utf8")
    .split("\n")
    .filter(Boolean)
    .flatMap((l) => {
      try {
        return [JSON.parse(l)];
      } catch {
        return []; // a torn last line from a killed process is skipped, not fatal
      }
    });
}

// Mark a stage as started (first start wins; a restart after reopen is logged).
export function start(dir, stage, note = "") {
  if (!STAGES.includes(stage)) throw new Error(`unknown stage: ${stage}`);
  const s = load(dir);
  const st = s.stages[stage];
  st.startedAt ??= now();
  save(dir, s);
  logEvent(dir, { stage, event: "stage-start", why: note });
  return st;
}

// ---- channel profiles ----------------------------------------------------------
// The engine ships no channel's profile; each channel keeps <slug>.json in its
// own kit (see channels/README.md).
export const CHANNELS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "channels");
/**
 * Where channel profiles are looked up: the folders in VP_CHANNELS_DIR
 * (path-delimited; a channel's own kit keeps its profile there), then this
 * skill's channels/ (which ships no channel's profile).
 */
export function channelDirs(env = process.env) {
  return [
    ...String(env.VP_CHANNELS_DIR ?? "")
      .split(path.delimiter)
      .filter(Boolean),
    CHANNELS_DIR,
  ];
}

export function loadChannel(slug, channelsDir) {
  if (!/^[a-z0-9-]+$/.test(slug ?? "")) throw new Error(`channel slug: ${slug}`);
  const dirs = channelsDir ? [channelsDir] : channelDirs();
  for (const d of dirs) {
    const p = path.join(d, `${slug}.json`);
    if (fs.existsSync(p)) return JSON.parse(fs.readFileSync(p, "utf8"));
  }
  throw new Error(
    `no channel profile ${slug} in ${dirs.join(", ")}: set VP_CHANNELS_DIR to the channels/ folder of that channel's kit`,
  );
}

/** The `rules` of the project's channel profile ({} for a video with no channel). */
export function channelRules(dir) {
  const ch = load(dir).channel;
  if (!ch) return {};
  return loadChannel(ch).rules ?? {};
}

// `credits` is the owner's ElevenLabs budget (ElevenLabs credits, about one per
// character on eleven_v4). `channel` names the channel's profile (VP_CHANNELS_DIR).
export function init(dir, { title = "", credits = 0, channel = "" } = {}) {
  if (fs.existsSync(statePath(dir))) return load(dir); // resume, never reset
  const s = {
    version: 2,
    title,
    channel: typeof channel === "string" ? channel : "",
    created: now(),
    budget: {
      elevenlabs: { credits: Number(credits) || 0, spent: 0 },
      higgsfield: higgsfieldOff(),
      ledger: [],
    },
    stages: Object.fromEntries(STAGES.map((k) => [k, { status: "pending" }])),
    scenes: {},
    assets: {},
    images: { received: {}, rejected: {} },
  };
  save(dir, s);
  return s;
}

function record(dir, files) {
  const out = {};
  for (const f of files) {
    const abs = path.resolve(dir, f);
    if (!fs.existsSync(abs)) throw new Error(`missing output: ${f}`);
    out[path.relative(dir, abs)] = sha256(abs);
  }
  return out;
}

function changed(dir, outputs = {}) {
  return Object.entries(outputs)
    .filter(([f, h]) => !fs.existsSync(path.join(dir, f)) || sha256(path.join(dir, f)) !== h)
    .map(([f]) => f);
}

export function done(dir, stage, files = [], note = "") {
  if (!STAGES.includes(stage)) throw new Error(`unknown stage: ${stage}`);
  if (stage === "assets") {
    const im = imageStatus(dir);
    if (im.missing.length)
      throw new Error(
        `assets: AI images not supplied yet (${im.missing.join(", ")}); keep building what doesn't need them, never substitute a generic illustration`,
      );
  }
  if (stage === "deliver") {
    const gate = deliverCheck(dir);
    if (!gate.ok) throw new Error(`deliver gate: ${gate.problems.join("; ")}`);
  }
  const s = load(dir);
  const prev = s.stages[stage] ?? {};
  const at = now();
  s.stages[stage] = {
    ...prev,
    status: "done",
    at,
    outputs: record(dir, files),
    note,
    firstDoneAt: prev.firstDoneAt ?? at,
    lastDoneAt: at,
    reopenCount: prev.reopenCount ?? 0,
  };
  delete s.stages[stage].reopened;
  save(dir, s);
  const begun = prev.reopened ?? prev.startedAt;
  logEvent(dir, {
    stage,
    event: "stage-done",
    ms: begun ? Date.parse(at) - Date.parse(begun) : undefined,
  });
  return s;
}

// Targeted correction: reopen one stage; later stages stay done but are
// listed as "recheck" by status until they are confirmed or redone.
export function reopen(dir, stage, note = "") {
  if (!STAGES.includes(stage)) throw new Error(`unknown stage: ${stage}`);
  const s = load(dir);
  const prev = s.stages[stage];
  s.stages[stage] = {
    ...prev,
    status: "pending",
    reopened: now(),
    note,
    reopenCount: (prev.reopenCount ?? 0) + (prev.status === "done" ? 1 : 0),
  };
  save(dir, s);
  logEvent(dir, { stage, event: "stage-reopen", why: note });
  return s;
}

/**
 * Scene QC gate for `scene <id> ok` (creative-qc `cqc.mjs scene`): a passing
 * production/qc/scenes/<id>.json whose composition hash matches the scene as
 * it is now. Applies once the project has a master timeline (index.html);
 * VP_SCENE_QC=off restores the old rule. Returns the problem, or null.
 */
export function sceneQcProblem(dir, id) {
  if (process.env.VP_SCENE_QC === "off" || !fs.existsSync(path.join(dir, "index.html")))
    return null;
  const f = path.join(dir, "production", "qc", "scenes", `${id}.json`);
  const run = `run cqc.mjs scene ${dir} ${id}`;
  let hash;
  try {
    hash = sceneHash(dir, id);
  } catch (e) {
    return `scene ${id}: ${e.message}`;
  }
  if (!fs.existsSync(f))
    return `scene ${id} has no scene QC (production/qc/scenes/${id}.json): ${run}`;
  const q = JSON.parse(fs.readFileSync(f, "utf8"));
  if (q.hash !== hash) return `scene ${id} changed since its scene QC: ${run} again`;
  if (q.framing?.skipped || q.framing?.ran === false)
    return `scene ${id}: scene QC ran without the framing check: ${run}`;
  if (!q.pass) {
    const open = (q.findings ?? []).filter((x) => x.status === "open").map((x) => x.problem);
    return `scene ${id} failed scene QC: ${open.slice(0, 3).join("; ")}`;
  }
  return null;
}

export function scene(dir, id, state, files = [], note = "") {
  if (!SCENE_STATES.includes(state)) throw new Error(`scene state: ${SCENE_STATES.join("|")}`);
  trackGate(dir, id, state, files); // Phase 10: images, footage, placeholders
  if (state === "ok") {
    const s0 = load(dir);
    if (s0.stages.narration.status !== "done")
      throw new Error(`scene ${id}: narration first; scene timing comes from its word timings`);
    const im = imageStatus(dir);
    const waits = im.waiting[id];
    if (waits?.length)
      throw new Error(
        `scene ${id} waits for AI images ${waits.join(", ")}: ingest them (images.mjs) before marking it ok`,
      );
    const qc = sceneQcProblem(dir, id);
    if (qc) throw new Error(qc);
  }
  const s = load(dir);
  const prev = s.scenes[id] ?? { attempts: 0 };
  s.scenes[id] = {
    status: state,
    attempts: prev.attempts + (state === "failed" ? 1 : 0),
    at: now(),
    outputs: files.length ? record(dir, files) : (prev.outputs ?? {}),
    note: note || prev.note || "",
  };
  if (prev.status === "failed" && state === "ok") s.scenes[id].repaired = (prev.repaired ?? 0) + 1;
  else if (prev.repaired) s.scenes[id].repaired = prev.repaired;
  save(dir, s);
  logEvent(dir, {
    stage: "scenes",
    scene: id,
    event: state === "ok" && prev.status === "failed" ? "scene-repaired" : `scene-${state}`,
    why: note,
  });
  return s.scenes[id];
}

// Register an asset (with path) or ask whether it is already usable (without).
// A registered asset whose file still matches is never regenerated.
export function asset(dir, key, meta) {
  const s = load(dir);
  if (!meta?.path) {
    const a = s.assets[key];
    if (!a) return { ok: false, why: "not registered" };
    const abs = path.join(dir, a.path);
    if (!fs.existsSync(abs)) return { ok: false, why: "file missing", ...a };
    if (sha256(abs) !== a.sha256) return { ok: false, why: "file changed", ...a };
    return { ok: true, ...a };
  }
  const abs = path.resolve(dir, meta.path);
  if (!fs.existsSync(abs)) throw new Error(`missing asset file: ${meta.path}`);
  s.assets[key] = {
    path: path.relative(dir, abs),
    sha256: sha256(abs),
    source: meta.source ?? "",
    licence: meta.licence ?? "",
    credits: Number(meta.credits) || 0,
    job: meta.job ?? "",
    at: now(),
  };
  save(dir, s);
  return { ok: true, ...s.assets[key] };
}

// Check (and with record=true, book) a paid call. Refuses past the provider's
// budget unless the owner approved this exact spend. Higgsfield is refused
// outright while it is off or for a use the owner did not authorise; an
// approval of one spend never switches it on.
export function spend(
  dir,
  credits,
  { what = "", approved = false, record: book = true, provider = DEFAULT_PROVIDER, use = "" } = {},
) {
  if (!PROVIDERS.includes(provider)) throw new Error(`provider: ${PROVIDERS.join("|")}`);
  const s = load(dir);
  const c = Number(credits);
  if (!(c >= 0)) throw new Error("credits must be a number >= 0");
  const b = s.budget[provider];
  if (provider === "higgsfield") {
    if (!b.enabled)
      return {
        ok: false,
        disabled: true,
        provider,
        why: "Higgsfield is off: use it only after the owner authorises its use and budget (budget --provider higgsfield)",
      };
    if (b.uses.length && !b.uses.includes(use))
      return {
        ok: false,
        disabled: true,
        provider,
        why: `Higgsfield is authorised for ${b.uses.join(", ")}, not ${use || "an unnamed use"} (pass --use)`,
      };
  }
  const left = b.credits - b.spent;
  if (c > left && !approved) return { ok: false, provider, left, need: c };
  if (book) {
    b.spent += c;
    s.budget.ledger.push({ at: now(), provider, credits: c, what, approved: Boolean(approved) });
    save(dir, s);
  }
  return { ok: true, provider, left: b.credits - b.spent, need: c };
}

// Set a provider's budget. For Higgsfield a budget above 0 switches it on and
// needs the owner's authorisation in their words (`note`); 0 switches it off.
export function setBudget(
  dir,
  credits,
  note = "",
  { provider = DEFAULT_PROVIDER, uses = [] } = {},
) {
  if (!PROVIDERS.includes(provider)) throw new Error(`provider: ${PROVIDERS.join("|")}`);
  const c = Number(credits);
  if (!(c >= 0)) throw new Error("credits must be a number >= 0");
  const s = load(dir);
  const b = s.budget[provider];
  b.credits = c;
  if (provider === "higgsfield") {
    const bad = uses.filter((u) => !HIGGSFIELD_USES.includes(u));
    if (bad.length) throw new Error(`higgsfield uses: ${HIGGSFIELD_USES.join("|")}`);
    if (c > 0 && !String(note).trim())
      throw new Error(
        "Higgsfield stays off without the owner's authorisation: pass --note with it",
      );
    b.enabled = c > 0;
    b.uses = c > 0 ? uses : [];
    b.authorisation = c > 0 ? String(note).trim() : "";
  }
  s.budget.ledger.push({
    at: now(),
    provider,
    credits: 0,
    what: `${provider} budget set to ${c}. ${note}`.trim(),
  });
  save(dir, s);
  return budgetOf(s);
}

function budgetOf(s) {
  const { elevenlabs: e, higgsfield: h } = s.budget;
  return {
    elevenlabs: { credits: e.credits, spent: e.spent, left: e.credits - e.spent },
    higgsfield: {
      enabled: h.enabled,
      uses: h.uses,
      credits: h.credits,
      spent: h.spent,
      left: h.credits - h.spent,
    },
  };
}

// AI images the owner generates outside (images.mjs writes the manifest and
// ingests what comes back). An image counts as received only while its file
// is unchanged and its spec still matches the manifest entry.
export function imageStatus(dir) {
  const p = path.join(dir, "production", "image-manifest.json");
  const empty = {
    manifest: false,
    requested: 0,
    received: [],
    missing: [],
    waiting: {},
    blocked: [],
  };
  if (!fs.existsSync(p)) return empty;
  const m = JSON.parse(fs.readFileSync(p, "utf8"));
  const s = load(dir);
  const received = [];
  const missing = [];
  for (const e of m.images ?? []) {
    const r = s.images.received[e.id];
    const ok = r && r.spec === e.spec && asset(dir, `img:${e.id}`).ok;
    (ok ? received : missing).push(e.id);
  }
  const waiting = {};
  for (const e of m.images ?? [])
    if (missing.includes(e.id))
      for (const u of e.usedIn ?? []) (waiting[u.scene] ??= []).push(e.id);
  return {
    manifest: true,
    requested: (m.images ?? []).length,
    received,
    missing,
    waiting,
    blocked: Object.keys(waiting),
  };
}

// ---- tracks (Phase 10, Production v2) ---------------------------------------------
// Independent work runs side by side: narration, images (the owner's ChatGPT
// session), footage, sound and scenes each carry a status in state.tracks.
// A scene is built per scene, not per episode: it cannot be marked `built` or
// `ok` while an AI image or footage item it uses is not ready, and never on a
// placeholder. Placeholder convention: a composition that carries a
// `data-placeholder` attribute, or references a file whose path contains
// "placeholder" (assets/placeholders/, rig_placeholders.png, ...), or is itself
// such a file. VP_TRACKS=serial restores the old order and rules (images gate
// `ok` only, no footage or placeholder checks).
export const TRACKS = ["narration", "images", "footage", "sound", "scenes"];
export const TRACK_STATES = ["pending", "running", "ready", "blocked"];
export const tracksSerial = () => process.env.VP_TRACKS === "serial";

function planScenes(dir) {
  const p = path.join(dir, "production", "scenes.json");
  if (!fs.existsSync(p)) return [];
  try {
    const plan = JSON.parse(fs.readFileSync(p, "utf8"));
    return Array.isArray(plan) ? plan : (plan.scenes ?? []);
  } catch {
    return [];
  }
}

/** Per scene in scenes.json: the AI images and footage items it uses. */
export function sceneNeeds(dir) {
  const out = {};
  planScenes(dir).forEach((sc, i) => {
    const id = sc.id ?? `scene${i + 1}`;
    const n = (out[id] = { images: [], footage: [] });
    for (const l of sc.layers ?? []) {
      if (l.image && l.provenance === "ai" && (!l.generator || l.generator === "chatgpt"))
        n.images.push(l.image);
      if (typeof l.footage === "string" && l.footage) n.footage.push(l.footage);
    }
    for (const a of sc.assets ?? []) if (a?.source === "footage" && a.key) n.footage.push(a.key);
    n.images = [...new Set(n.images)];
    n.footage = [...new Set(n.footage)];
  });
  return out;
}

const PH_PATH = /["'`(]\s*([^"'`()\s]*placeholder[^"'`()\s]*)/gi;
const TEXT = /\.(html?|js|mjs|css|svg|json)$/i;

/** Placeholder references in the given project files (see the convention above). */
export function placeholderRefs(dir, files) {
  const hits = [];
  for (const f of files) {
    if (/placeholder/i.test(path.basename(f))) hits.push(`${f} is a placeholder file`);
    const abs = path.resolve(dir, f);
    if (!TEXT.test(f) || !fs.existsSync(abs)) continue;
    const t = fs.readFileSync(abs, "utf8");
    if (/\sdata-placeholder\b/i.test(t)) hits.push(`${f} has a data-placeholder element`);
    for (const m of t.matchAll(PH_PATH))
      if (/[/.]/.test(m[1])) hits.push(`${f} references ${m[1]}`);
  }
  return [...new Set(hits)];
}

/** Refuses `built`/`ok` for a scene whose images or footage are not ready, or on placeholders. */
export function trackGate(dir, id, state, files = []) {
  if (tracksSerial() || (state !== "built" && state !== "ok")) return;
  const need = sceneNeeds(dir)[id] ?? { images: [], footage: [] };
  const problems = [];
  if (state === "built" && need.images.length) {
    const im = imageStatus(dir);
    const notReady = im.manifest
      ? need.images.filter((x) => !im.received.includes(x))
      : need.images;
    if (notReady.length)
      problems.push(
        im.manifest
          ? `waits for AI images ${notReady.join(", ")}: build image-free scenes meanwhile, ingest them (images.mjs) first`
          : `uses AI images ${notReady.join(", ")} but no image manifest exists: run images.mjs manifest and send it now`,
      );
  }
  const noFootage = need.footage.filter((k) => !asset(dir, k).ok);
  if (noFootage.length)
    problems.push(`waits for footage ${noFootage.join(", ")}: register it (asset --path) first`);
  const prev = load(dir).scenes[id]?.outputs ?? {};
  const ph = placeholderRefs(dir, files.length ? files : Object.keys(prev));
  if (ph.length)
    problems.push(`built on placeholders (${ph.join("; ")}): wait for the real asset instead`);
  if (problems.length) {
    logEvent(dir, { stage: "scenes", scene: id, event: "scene-refused", why: problems.join("; ") });
    throw new Error(`scene ${id} cannot be ${state}: ${problems.join("; ")}`);
  }
}

/** Set a track's status; `blocked` needs a reason. Logs track-<status>. */
export function setTrack(dir, name, status, why = "") {
  if (!TRACKS.includes(name)) throw new Error(`track: ${TRACKS.join("|")}`);
  if (!TRACK_STATES.includes(status)) throw new Error(`track status: ${TRACK_STATES.join("|")}`);
  if (status === "blocked" && !String(why).trim())
    throw new Error("a blocked track needs --why (what it waits for)");
  const s = load(dir);
  s.tracks ??= {};
  const prev = s.tracks[name];
  if (prev && prev.status === status && (prev.why ?? "") === String(why)) return prev;
  const at = now();
  s.tracks[name] = {
    status,
    why: String(why),
    at,
    startedAt: prev?.startedAt ?? (status === "running" ? at : undefined),
    readyAt: status === "ready" ? at : prev?.readyAt,
  };
  save(dir, s);
  logEvent(dir, { event: `track-${status}`, track: name, why });
  return s.tracks[name];
}

/** The track view: stored status per track, plus what the scenes wait for. */
export function tracksView(dir) {
  const s = load(dir);
  const stored = s.tracks ?? {};
  const tracks = Object.fromEntries(
    TRACKS.map((k) => [k, { status: "pending", why: "", ...(stored[k] ?? {}) }]),
  );
  const im = imageStatus(dir);
  const needs = sceneNeeds(dir);
  const waiting = {};
  for (const [id, n] of Object.entries(needs)) {
    const w = [
      ...(im.manifest ? n.images.filter((x) => !im.received.includes(x)) : n.images),
      ...n.footage.filter((k) => !asset(dir, k).ok),
    ];
    if (w.length) waiting[id] = w;
  }
  const open = Object.keys(needs).filter((id) => !["built", "ok"].includes(s.scenes[id]?.status));
  // peak number of tracks running at once, replayed from the events
  const live = new Set();
  let peak = 0;
  for (const e of readEvents(dir)) {
    if (!e.track || !e.event?.startsWith("track-")) continue;
    if (e.event === "track-running") live.add(e.track);
    else live.delete(e.track);
    peak = Math.max(peak, live.size);
  }
  return {
    serial: tracksSerial(),
    // false for a project made before tracks existed (state has none)
    stored: Object.keys(stored).length > 0,
    tracks,
    running: TRACKS.filter((k) => tracks[k].status === "running"),
    peakConcurrent: peak,
    images: { requested: im.requested, received: im.received.length, manifest: im.manifest },
    buildable: open.filter((id) => !waiting[id]),
    waiting,
  };
}

// Where to resume: the first stage that is not done or whose files changed.
export function status(dir) {
  const s = load(dir);
  const stages = STAGES.map((k) => {
    const st = s.stages[k];
    const diff = st.status === "done" ? changed(dir, st.outputs) : [];
    return { stage: k, status: diff.length ? "stale" : st.status, changed: diff };
  });
  const firstOpen = stages.findIndex((x) => x.status !== "done");
  for (const x of stages.slice(firstOpen + 1))
    if (firstOpen >= 0 && x.status === "done") x.status = "recheck";
  const scenes = Object.entries(s.scenes).map(([id, sc]) => {
    const diff = sc.status === "ok" ? changed(dir, sc.outputs) : [];
    return { id, status: diff.length ? "stale" : sc.status, attempts: sc.attempts, note: sc.note };
  });
  return {
    title: s.title,
    channel: s.channel,
    next: firstOpen >= 0 ? stages[firstOpen].stage : null,
    stages,
    scenes,
    repair: scenes.filter((x) => x.status !== "ok").map((x) => x.id),
    assets: Object.keys(s.assets).length,
    images: imageStatus(dir),
    tracks: tracksView(dir),
    budget: budgetOf(s),
  };
}

const fmt = (ms) => {
  if (typeof ms !== "number" || !(ms >= 0)) return "-";
  const m = Math.round(ms / 60000);
  return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`;
};

// Per-stage timing from state + events: what the audit had to rebuild by hand.
// Active time per stage = sum of (start or reopen -> done) spans; waits are
// totalled per reason; renders by count, frames and time.
export function timeReport(dir) {
  const s = load(dir);
  const ev = readEvents(dir);
  const stages = STAGES.map((k) => {
    const st = s.stages[k] ?? {};
    const spans = ev.filter((e) => e.stage === k && e.event === "stage-done" && e.ms >= 0);
    const active = spans.reduce((a, e) => a + e.ms, 0);
    return {
      stage: k,
      status: st.status,
      startedAt: st.startedAt ?? null,
      firstDoneAt: st.firstDoneAt ?? (st.status === "done" ? (st.at ?? null) : null),
      lastDoneAt: st.lastDoneAt ?? (st.status === "done" ? (st.at ?? null) : null),
      reopenCount: st.reopenCount ?? 0,
      activeMs: spans.length ? active : null,
    };
  });
  const waits = {};
  const open = {};
  for (const e of ev) {
    if (e.event === "wait-start") open[e.why ?? "unknown"] = Date.parse(e.ts);
    if (e.event === "wait-end") {
      const r = e.why ?? "unknown";
      const ms = e.ms ?? (open[r] ? Date.parse(e.ts) - open[r] : 0);
      waits[r] = (waits[r] ?? 0) + ms;
      delete open[r];
    }
  }
  const renders = ev.filter((e) => e.event === "render-end");
  const scenes = Object.values(s.scenes ?? {});
  const first = ev[0]?.ts ?? s.created;
  const last = ev.at(-1)?.ts ?? null;
  return {
    title: s.title,
    elapsedMs: first && last ? Date.parse(last) - Date.parse(first) : null,
    stages,
    waits,
    openWaits: Object.keys(open),
    renders: {
      count: renders.length,
      ms: renders.reduce((a, e) => a + (e.ms ?? 0), 0),
      frames: renders.reduce((a, e) => a + (e.frames ?? 0), 0),
    },
    scenes: {
      total: scenes.length,
      ok: scenes.filter((x) => x.status === "ok").length,
      failedAttempts: scenes.reduce((a, x) => a + (x.attempts ?? 0), 0),
      repaired: scenes.reduce((a, x) => a + (x.repaired ?? 0), 0),
    },
    events: ev.length,
  };
}

export function words(text = "") {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

// Final gate on production/delivery.json before telling the owner it is done.
export function deliverCheck(dir) {
  const problems = [];
  const p = path.join(dir, "production", "delivery.json");
  if (!fs.existsSync(p)) return { ok: false, problems: ["production/delivery.json missing"] };
  const d = JSON.parse(fs.readFileSync(p, "utf8"));
  for (const k of ["video", "thumbnail"]) {
    const f = d[k] && path.join(dir, d[k]);
    if (!f || !fs.existsSync(f) || fs.statSync(f).size === 0)
      problems.push(`${k} file missing or empty`);
  }
  if (d.video && !/\.mp4$/i.test(d.video)) problems.push("video is not an .mp4");
  if (!d.title || d.title.length > 100) problems.push("title missing or over 100 characters");
  if (!d.description || d.description.length > 5000)
    problems.push("description missing or over 5000 characters");
  let rules = {};
  try {
    rules = channelRules(dir);
  } catch (e) {
    problems.push(e.message);
  }
  const maxWords = rules.thumbnailMaxWords;
  if (typeof d.thumbnailText !== "string")
    problems.push('thumbnailText missing (use "" for a thumbnail without text)');
  else if (Number.isInteger(maxWords) && words(d.thumbnailText) > maxWords)
    problems.push(`thumbnailText over the channel's ${maxWords}-word limit`);
  // creative QC (creative-qc/cqc.mjs gate --project) must have passed on this exact file
  const g = path.join(dir, "production", "qc", "gate.json");
  const video = d.video && path.join(dir, d.video);
  if (!fs.existsSync(g))
    problems.push(
      "creative QC gate missing: run cqc.mjs analyze, the evaluation, then gate --project",
    );
  else {
    const q = JSON.parse(fs.readFileSync(g, "utf8"));
    // PASS and PASS-WITH-NOTES deliver (P2 notes stay in gate.json); FAIL never does
    if (!q.pass || q.verdict === "FAIL")
      problems.push(`creative QC gate failed: ${(q.problems ?? []).slice(0, 3).join("; ")}`);
    else if (video && fs.existsSync(video) && q.videoSha256 !== sha256(video))
      problems.push("creative QC passed a different render: run it on the delivered video");
  }
  const st = status(dir);
  if (st.images.missing.length) problems.push(`AI images missing: ${st.images.missing.join(", ")}`);
  if (st.repair.length) problems.push(`scenes not ok: ${st.repair.join(", ")}`);
  for (const x of st.stages)
    if (x.stage !== "deliver" && x.status !== "done")
      problems.push(`stage ${x.stage} is ${x.status}`);
  return { ok: problems.length === 0, problems };
}

// ---- CLI -------------------------------------------------------------------

function parse(argv) {
  const flags = {};
  const pos = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const k = a.slice(2);
      const v = argv[i + 1];
      if (v === undefined || v.startsWith("--")) flags[k] = true;
      else flags[k] = argv[++i];
    } else pos.push(a);
  }
  return { flags, pos };
}

const USAGE = `production.mjs <command> <project> ...
  init <dir> [--title T] [--credits N] [--channel C]   create or resume (N = ElevenLabs credits)
  status <dir> [--json]                   resume point, stale files, scenes to repair, images, budgets
  done <dir> <stage> [files...] [--note]  mark a stage done, hashing its outputs
  reopen <dir> <stage> [--note]           reopen one stage for a targeted correction
  scene <dir> <id> <planned|built|ok|failed> [files...] [--note]
  asset <dir> <key>                       exit 0 if registered and unchanged, else 1
  asset <dir> <key> --path P [--source S --licence L --credits N --job J]
  spend <dir> <credits> --what W [--provider elevenlabs|higgsfield --use U] [--approved] [--check]
                                          exit 3 over budget, 5 provider off (Higgsfield by default)
  budget <dir> <credits> [--provider P] [--uses image,video,...] [--note "owner's words"]
                                          set a budget; Higgsfield > 0 switches it on, 0 off
  deliver <dir>                           final gate on production/delivery.json
  track <dir> <narration|images|footage|sound|scenes> <pending|running|ready|blocked> [--why W]
  tracks <dir> [--json]                   track statuses, scenes buildable now and what the rest wait for
  start <dir> <stage> [--note]            record that work on a stage began (telemetry)
  wait <dir> <start|end> --why owner|permission|external|render-queue [--note]
  event <dir> <name> [--stage S --scene ID --ms N --frames N --fps N --why W]
                                          append any event, e.g. render-start / render-end
  time <dir> [--json]                     per-stage timing table from state and events.jsonl
stages: ${STAGES.join(" ")}`;

function printTracks(v) {
  const t = TRACKS.map(
    (k) =>
      `${k} ${v.tracks[k].status}${v.tracks[k].status === "blocked" ? ` (${v.tracks[k].why})` : ""}`,
  );
  console.log(`tracks${v.serial ? " (serial)" : ""}: ${t.join(", ")}`);
  if (v.buildable.length) console.log(`  buildable now: ${v.buildable.join(", ")}`);
  for (const [id, w] of Object.entries(v.waiting)) console.log(`  ${id} waits for ${w.join(", ")}`);
}

export function main(argv) {
  const [cmd, dir, ...rest] = argv;
  const { flags, pos } = parse(rest);
  const out = (o) => console.log(JSON.stringify(o, null, 2));
  if (!cmd || !dir || cmd === "help") {
    console.log(USAGE);
    return cmd ? EXIT.ok : EXIT.usage;
  }
  switch (cmd) {
    case "init":
      init(dir, { title: flags.title, credits: flags.credits, channel: flags.channel });
      out(status(dir));
      return EXIT.ok;
    case "status": {
      const st = status(dir);
      if (flags.json) out(st);
      else {
        console.log(`next: ${st.next ?? "nothing (delivered)"}`);
        for (const x of st.stages)
          console.log(
            `  ${x.stage.padEnd(10)} ${x.status}${x.changed.length ? ` (${x.changed.join(", ")})` : ""}`,
          );
        if (st.repair.length) console.log(`repair scenes: ${st.repair.join(", ")}`);
        const im = st.images;
        if (im.manifest)
          console.log(
            `images: ${im.received.length}/${im.requested} received${im.missing.length ? `; waiting for ${im.missing.join(", ")} (scenes ${im.blocked.join(", ")})` : ""}`,
          );
        // a pre-v2 project has no tracks: print status exactly as before
        if (st.tracks.stored) printTracks(st.tracks);
        const { elevenlabs: e, higgsfield: h } = st.budget;
        console.log(
          `assets: ${st.assets}  elevenlabs: ${e.spent}/${e.credits}  higgsfield: ${h.enabled ? `${h.spent}/${h.credits} (${h.uses.join(", ") || "any use"})` : "off"}`,
        );
      }
      return EXIT.ok;
    }
    case "done":
      done(dir, pos[0], pos.slice(1), flags.note === true ? "" : (flags.note ?? ""));
      return EXIT.ok;
    case "reopen":
      reopen(dir, pos[0], flags.note === true ? "" : (flags.note ?? ""));
      return EXIT.ok;
    case "scene":
      out(scene(dir, pos[0], pos[1], pos.slice(2), flags.note === true ? "" : (flags.note ?? "")));
      return EXIT.ok;
    case "asset": {
      const r = asset(dir, pos[0], typeof flags.path === "string" ? flags : null);
      out(r);
      return r.ok ? EXIT.ok : EXIT.missing;
    }
    case "spend": {
      const r = spend(dir, pos[0], {
        what: flags.what ?? "",
        approved: Boolean(flags.approved),
        record: !flags.check,
        provider: typeof flags.provider === "string" ? flags.provider : DEFAULT_PROVIDER,
        use: typeof flags.use === "string" ? flags.use : "",
      });
      out(r);
      return r.ok ? EXIT.ok : r.disabled ? EXIT.disabled : EXIT.budget;
    }
    case "budget":
      out(
        setBudget(dir, pos[0], flags.note === true ? "" : (flags.note ?? ""), {
          provider: typeof flags.provider === "string" ? flags.provider : DEFAULT_PROVIDER,
          uses: typeof flags.uses === "string" ? flags.uses.split(",").filter(Boolean) : [],
        }),
      );
      return EXIT.ok;
    case "start":
      start(dir, pos[0], flags.note === true ? "" : (flags.note ?? ""));
      return EXIT.ok;
    case "wait": {
      const which = pos[0];
      const why = typeof flags.why === "string" ? flags.why : "";
      if (!["start", "end"].includes(which) || !WAIT_REASONS.includes(why)) {
        console.log(USAGE);
        return EXIT.usage;
      }
      logEvent(dir, { event: `wait-${which}`, why, note: flags.note === true ? "" : flags.note });
      return EXIT.ok;
    }
    case "event": {
      if (!pos[0]) {
        console.log(USAGE);
        return EXIT.usage;
      }
      const num = (v) => (v === undefined || v === true ? undefined : Number(v));
      out(
        logEvent(dir, {
          event: pos[0],
          stage: typeof flags.stage === "string" ? flags.stage : undefined,
          scene: typeof flags.scene === "string" ? flags.scene : undefined,
          ms: num(flags.ms),
          frames: num(flags.frames),
          fps: num(flags.fps),
          why: typeof flags.why === "string" ? flags.why : undefined,
        }),
      );
      return EXIT.ok;
    }
    case "time": {
      const t = timeReport(dir);
      if (flags.json) out(t);
      else {
        console.log(`${t.title || dir}: ${fmt(t.elapsedMs)} logged, ${t.events} events`);
        console.log("  stage      status   active    reopens  first done            last done");
        for (const x of t.stages)
          console.log(
            `  ${x.stage.padEnd(10)} ${String(x.status).padEnd(8)} ${fmt(x.activeMs).padEnd(9)} ${String(x.reopenCount).padEnd(8)} ${x.firstDoneAt ?? "-"}  ${x.lastDoneAt ?? "-"}`,
          );
        const w = Object.entries(t.waits).map(([k, v]) => `${k} ${fmt(v)}`);
        console.log(
          `  waits: ${w.join(", ") || "none"}${t.openWaits.length ? ` (open: ${t.openWaits.join(", ")})` : ""}`,
        );
        console.log(
          `  renders: ${t.renders.count} (${fmt(t.renders.ms)}, ${t.renders.frames} frames)  scenes: ${t.scenes.ok}/${t.scenes.total} ok, ${t.scenes.failedAttempts} failed attempts, ${t.scenes.repaired} repaired`,
        );
      }
      return EXIT.ok;
    }
    case "track":
      out(setTrack(dir, pos[0], pos[1], typeof flags.why === "string" ? flags.why : ""));
      return EXIT.ok;
    case "tracks": {
      const v = tracksView(dir);
      if (flags.json) out(v);
      else printTracks(v);
      return EXIT.ok;
    }
    case "deliver": {
      const r = deliverCheck(dir);
      out(r);
      return r.ok ? EXIT.ok : EXIT.incomplete;
    }
    default:
      console.log(USAGE);
      return EXIT.usage;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (e) {
    console.error(`production: ${e.message}`);
    process.exitCode = EXIT.usage;
  }
}
