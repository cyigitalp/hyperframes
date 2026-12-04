#!/usr/bin/env node
// narration.mjs: direct ElevenLabs narration for video-production. No
// dependencies (Node 18+). Library exports below; CLI at the bottom.
//
// Authentication: the environment's network secret for api.elevenlabs.io
// (the egress proxy adds it) or ELEVENLABS_API_KEY. The key is never asked
// for, printed, logged, stored or put in a cache key.
//
// Voices are locked per project in production/voices.json: a channel preset
// (<slug>.json in the channel's own kit, found through VP_CHANNELS_DIR) or a
// voice the owner approved. A locked voice never changes without the owner's
// approval, and a new speaking role stays pending until the owner approves
// its voice. Every take is cached by the hash of
// text + voice + model + settings, so approved audio is never paid for twice.
// Higgsfield is not a path here and never a fallback.

import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import path from "node:path";
import { spawnSync } from "node:child_process";
import tls from "node:tls";
import { pathToFileURL } from "node:url";
import * as P from "./production.mjs";

export const DEFAULT_MODEL = "eleven_v4";
export const OUTPUT_FORMAT = "mp3_44100_128";
export { CHANNELS_DIR, channelDirs, loadChannel } from "./production.mjs";
const { loadChannel } = P;
const SETTING_KEYS = ["stability", "similarity_boost", "style", "use_speaker_boost", "speed"];
// model flag that must be true for a setting to be sent
const SETTING_FLAG = { style: "can_use_style", use_speaker_boost: "can_use_speaker_boost" };

const now = () => new Date().toISOString();
const hash = (x) => createHash("sha256").update(x).digest("hex");
const base = () =>
  (process.env.ELEVENLABS_BASE_URL || "https://api.elevenlabs.io").replace(/\/$/, "");

function redact(msg) {
  const k = process.env.ELEVENLABS_API_KEY;
  return k ? String(msg).split(k).join("<redacted>") : String(msg);
}

export class ProviderError extends Error {}

// ---- HTTP (CONNECT tunnel through HTTPS_PROXY, so the proxy can add the key) --

function proxyFor(u) {
  if (u.protocol !== "https:") return null;
  const p = process.env.HTTPS_PROXY || process.env.https_proxy;
  if (!p) return null;
  const host = u.hostname;
  const skip = (process.env.NO_PROXY || process.env.no_proxy || "")
    .split(",")
    .map((x) => x.trim().replace(/^\*?\./, ""))
    .filter(Boolean);
  if (skip.some((n) => n === "*" || host === n || host.endsWith(`.${n}`))) return null;
  return new URL(p);
}

function tunnel(proxy, host, port) {
  return new Promise((resolve, reject) => {
    const headers = { host: `${host}:${port}` };
    if (proxy.username)
      headers["proxy-authorization"] = `Basic ${Buffer.from(
        `${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`,
      ).toString("base64")}`;
    const req = http.request({
      host: proxy.hostname,
      port: proxy.port || 80,
      method: "CONNECT",
      path: `${host}:${port}`,
      headers,
    });
    req.once("connect", (res, socket) => {
      if (res.statusCode === 200) resolve(socket);
      else {
        socket.destroy();
        reject(new ProviderError(`proxy refused ${host} (${res.statusCode})`));
      }
    });
    req.once("error", reject);
    req.end();
  });
}

export async function request(method, pathname, { json, query } = {}) {
  const u = new URL(base() + pathname);
  for (const [k, v] of Object.entries(query ?? {})) if (v != null) u.searchParams.set(k, v);
  const headers = { accept: "application/json" };
  const key = process.env.ELEVENLABS_API_KEY;
  if (key) headers["xi-api-key"] = key;
  const body = json ? Buffer.from(JSON.stringify(json)) : null;
  if (body) {
    headers["content-type"] = "application/json";
    headers["content-length"] = body.length;
  }
  const port = Number(u.port) || (u.protocol === "https:" ? 443 : 80);
  const opts = { method, hostname: u.hostname, port, path: u.pathname + u.search, headers };
  const proxy = proxyFor(u);
  let raw;
  if (proxy) {
    // an agent whose only connection is the TLS session inside the tunnel
    // (a request-level createConnection is ignored once an agent is involved)
    raw = await tunnel(proxy, u.hostname, port);
    raw.on("error", () => {});
    const sock = tls.connect({ socket: raw, servername: u.hostname, ALPNProtocols: ["http/1.1"] });
    const agent = new https.Agent({ keepAlive: false });
    agent.createConnection = () => sock;
    opts.agent = agent;
  }
  const mod = u.protocol === "https:" ? https : http;
  const res = await new Promise((resolve, reject) => {
    const req = mod.request(opts, (r) => {
      const chunks = [];
      r.on("data", (c) => chunks.push(c));
      r.on("end", () =>
        resolve({ status: r.statusCode, headers: r.headers, body: Buffer.concat(chunks) }),
      );
    });
    req.setTimeout(300_000, () => req.destroy(new ProviderError("ElevenLabs timed out")));
    req.on("error", reject);
    if (body) req.write(body);
    req.end();
  })
    .catch((e) => {
      throw new ProviderError(redact(`ElevenLabs unreachable: ${e.message}`));
    })
    .finally(() => raw?.destroy());
  if (res.status >= 400) {
    let detail = res.body.toString("utf8").slice(0, 300);
    try {
      const d = JSON.parse(detail);
      detail = d.detail?.message ?? d.detail?.status ?? d.message ?? detail;
    } catch {}
    const auth =
      res.status === 401 || res.status === 403 || /workspace_not_found|api.key/i.test(detail)
        ? " (credentials: configure the api.elevenlabs.io network secret or ELEVENLABS_API_KEY in the environment; never paste a key in chat)"
        : "";
    throw new ProviderError(
      redact(`ElevenLabs ${method} ${u.pathname} ${res.status}: ${detail}${auth}`),
    );
  }
  return res;
}

const getJson = async (p, query) =>
  JSON.parse((await request("GET", p, { query })).body.toString());

// ---- free lookups -------------------------------------------------------------

export async function listModels() {
  return getJson("/v1/models");
}

/** The model's entry and which of `settings` it supports (free call). */
export function modelSupport(models, modelId, settings = {}) {
  const m = models.find((x) => x.model_id === modelId);
  if (!m) return { available: false, model: modelId, send: {}, dropped: [] };
  const send = {};
  const dropped = [];
  for (const [k, v] of Object.entries(settings)) {
    if (!SETTING_KEYS.includes(k)) continue;
    const flag = SETTING_FLAG[k];
    if (flag && m[flag] === false) dropped.push(k);
    else send[k] = v;
  }
  return {
    available: m.can_do_text_to_speech !== false,
    model: modelId,
    name: m.name,
    multiplier:
      (m.model_rates?.character_cost_multiplier ?? 1) *
      (m.model_rates?.cost_discount_multiplier ?? 1),
    maxChars: m.maximum_text_length_per_request ?? null,
    send,
    dropped,
  };
}

export async function searchVoices(search = "") {
  const d = await getJson("/v2/voices", { search: search || undefined, page_size: 30 });
  return (d.voices ?? []).map((v) => ({
    voiceId: v.voice_id,
    name: v.name,
    category: v.category,
    models: v.high_quality_base_model_ids ?? [],
    preview: v.preview_url ?? "",
    labels: v.labels ?? {},
  }));
}

// ---- voice locks ----------------------------------------------------------------

export const voicesPath = (dir) => path.join(dir, "production", "voices.json");

export function loadVoices(dir) {
  const p = voicesPath(dir);
  return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, "utf8")) : { version: 1, voices: {} };
}

function saveVoices(dir, v) {
  const p = voicesPath(dir);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(`${p}.tmp`, `${JSON.stringify(v, null, 2)}\n`);
  fs.renameSync(`${p}.tmp`, p);
}

const identity = (v) =>
  JSON.stringify({ voiceId: v.voiceId, model: v.model, settings: sortKeys(v.settings ?? {}) });
function sortKeys(o) {
  return Object.fromEntries(
    Object.keys(o)
      .sort()
      .map((k) => [k, o[k]]),
  );
}

/**
 * Lock a voice for a role. From a channel preset it is approved (the owner
 * approved the preset); otherwise it stays pending until `approved` carries
 * the owner's words. A locked approved voice changes only with `approved`.
 */
export function lockVoice(
  dir,
  { role = "narrator", channel, voice, approved = "", channelsDir } = {},
) {
  if (!/^[a-z0-9_-]+$/i.test(role)) throw new Error(`role: ${role}`);
  let next;
  if (channel) {
    const c = loadChannel(channel, channelsDir);
    const pre = c.voices?.[role];
    if (!pre) throw new Error(`channel ${channel} has no ${role} voice`);
    next = {
      provider: pre.provider ?? "elevenlabs",
      name: pre.name,
      voiceId: pre.voiceId,
      model: pre.model ?? DEFAULT_MODEL,
      settings: pre.settings ?? {},
      channel,
      status: "approved",
      approval: {
        at: now(),
        note: `channel preset ${channel}: ${pre.approved?.note ?? ""}`.trim(),
      },
    };
  } else {
    if (!voice?.voiceId) throw new Error("voice: --channel or --voice-id");
    next = {
      provider: "elevenlabs",
      name: voice.name ?? "",
      voiceId: voice.voiceId,
      model: voice.model ?? DEFAULT_MODEL,
      settings: voice.settings ?? {},
      preview: voice.preview ?? "",
      status: approved ? "approved" : "pending",
      approval: approved ? { at: now(), note: approved } : null,
    };
  }
  if (next.provider !== "elevenlabs") throw new Error("narration.mjs speaks ElevenLabs only");
  const v = loadVoices(dir);
  const cur = v.voices[role];
  if (cur && identity(cur) === identity(next)) {
    if (cur.status === "approved" || next.status !== "approved")
      return { ok: true, changed: false, role, ...cur };
  } else if (cur?.status === "approved" && !approved)
    return {
      ok: false,
      needsApproval: true,
      role,
      why: `${role} is locked to ${cur.name} (${cur.voiceId}, ${cur.model}): changing it needs the owner's permission (--approved "their words")`,
    };
  if (approved && next.status === "approved" && channel) next.approval.note += ` | ${approved}`;
  v.voices[role] = {
    ...next,
    previous: cur ? { voiceId: cur.voiceId, model: cur.model } : undefined,
  };
  saveVoices(dir, v);
  return { ok: next.status === "approved", changed: true, role, ...v.voices[role] };
}

/** Problems that stop generation for a role (pending voice, preset drift). */
export function voiceProblems(dir, role, { channelsDir } = {}) {
  const v = loadVoices(dir).voices[role];
  if (!v) return [`${role}: no voice locked (narration.mjs voice --role ${role} ...)`];
  if (v.status !== "approved")
    return [
      `${role}: voice ${v.name || v.voiceId} awaits the owner's approval${v.preview ? ` (preview ${v.preview})` : ""}`,
    ];
  if (v.channel) {
    const pre = loadChannel(v.channel, channelsDir).voices?.[role];
    if (!pre || identity({ model: DEFAULT_MODEL, settings: {}, ...pre }) !== identity(v))
      return [
        `${role}: channel preset ${v.channel} changed since it was locked; the owner must confirm the narrator`,
      ];
  }
  return [];
}

// ---- script → segments --------------------------------------------------------

/** Segments from lines.json ([{id, role, text, seed}]) or a script .md/.txt (one narrator segment). */
export function segments(file) {
  const raw = fs.readFileSync(file, "utf8");
  if (/\.json$/i.test(file)) {
    const arr = JSON.parse(raw);
    const list = Array.isArray(arr) ? arr : (arr.lines ?? []);
    const seen = new Set();
    return list.map((l, i) => {
      const id = String(l.id ?? `l${String(i + 1).padStart(2, "0")}`);
      if (seen.has(id)) throw new Error(`duplicate line id ${id}`);
      seen.add(id);
      if (!String(l.text ?? "").trim()) throw new Error(`line ${id} has no text`);
      return { id, role: l.role ?? "narrator", text: String(l.text).trim(), seed: l.seed };
    });
  }
  const text = raw
    .split(/\r?\n/)
    .filter((l) => !/^\s*(#|<!--|>)/.test(l))
    .map((l) => l.replace(/^\s*(\d+[.)]|[-*•])\s+/, "").trim())
    .filter(Boolean)
    .join(" ");
  if (!text) throw new Error(`no narration text in ${file}`);
  return [{ id: "narration", role: "narrator", text }];
}

export function cacheKey({ voiceId, model, send, text, seed, format = OUTPUT_FORMAT }) {
  return hash(
    JSON.stringify({
      provider: "elevenlabs",
      voiceId,
      model,
      settings: sortKeys(send),
      format,
      seed: seed ?? null,
      text,
    }),
  );
}

/** Words with start/end seconds from ElevenLabs character alignment. */
export function wordsFromAlignment(al, offset = 0) {
  const chars = al?.characters ?? [];
  const st = al?.character_start_times_seconds ?? [];
  const en = al?.character_end_times_seconds ?? [];
  const out = [];
  let w = "";
  let t0 = 0;
  let t1 = 0;
  const r = (x) => Math.round((x + offset) * 1000) / 1000;
  chars.forEach((c, i) => {
    if (/\s/.test(c)) {
      if (w) out.push([w, r(t0), r(t1)]);
      w = "";
      return;
    }
    if (!w) t0 = st[i] ?? t1;
    w += c;
    t1 = en[i] ?? t1;
  });
  if (w) out.push([w, r(t0), r(t1)]);
  return out;
}

function duration(file, fallback) {
  const r = spawnSync(
    "ffprobe",
    ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file],
    {
      encoding: "utf8",
    },
  );
  const d = Number.parseFloat(r.stdout);
  return r.status === 0 && Number.isFinite(d) ? d : fallback;
}

// ---- plan (free) and generate (paid) --------------------------------------------

/** What generation would do: cached takes, new takes, credits, blockers. Free. */
export async function plan(dir, file, { models, channelsDir } = {}) {
  const segs = segments(file);
  const voices = loadVoices(dir).voices;
  const ms = models ?? (await listModels());
  const out = [];
  for (const sg of segs) {
    const problems = voiceProblems(dir, sg.role, { channelsDir });
    const v = voices[sg.role];
    let row = { ...sg, chars: sg.text.length, problems };
    if (v) {
      const sup = modelSupport(ms, v.model, v.settings);
      if (!sup.available)
        problems.push(
          `${sg.role}: model ${v.model} is not available to this account; no other model is picked without the owner`,
        );
      if (sup.maxChars && sg.text.length > sup.maxChars)
        problems.push(
          `${sg.id}: ${sg.text.length} characters is over ${v.model}'s ${sup.maxChars}; split it in lines.json`,
        );
      const key = cacheKey({
        voiceId: v.voiceId,
        model: v.model,
        send: sup.send,
        text: sg.text,
        seed: sg.seed,
      });
      // A paid take whose file was edited after purchase (trimmed, normalised)
      // is still the take: reuse it rather than buy it again.
      const take = P.asset(dir, `voice:${key.slice(0, 24)}`);
      const al = P.asset(dir, `voice:${key.slice(0, 24)}:align`);
      const usable = (a) => a.ok || a.why === "file changed";
      const cached = usable(take) && usable(al);
      row = {
        ...row,
        ...(cached && !(take.ok && al.ok) ? { edited: true } : {}),
        voice: { name: v.name, voiceId: v.voiceId, model: v.model },
        send: sup.send,
        dropped: sup.dropped,
        key,
        cached,
        credits: cached ? 0 : Math.ceil(sg.text.length * (sup.multiplier ?? 1)),
      };
    }
    out.push(row);
  }
  return {
    segments: out,
    credits: out.reduce((a, s) => a + (s.credits ?? 0), 0),
    cached: out.filter((s) => s.cached).length,
    problems: out.flatMap((s) => s.problems),
  };
}

/**
 * Generate every segment whose voice is approved: cached takes are reused for
 * free, new takes are checked against the ElevenLabs budget first and booked
 * after. Writes the take files, production/words.json, production/narration.json
 * and assets/narration.mp3 once every segment exists.
 */
export async function generate(
  dir,
  file,
  { gap = 0.35, outDir = "assets/voice", channelsDir } = {},
) {
  const pl = await plan(dir, file, { channelsDir });
  const st = P.status(dir);
  const newCredits = pl.segments
    .filter((s) => !s.problems.length && !s.cached)
    .reduce((a, s) => a + s.credits, 0);
  const check = P.spend(dir, newCredits, {
    what: "narration check",
    record: false,
    provider: "elevenlabs",
  });
  if (!check.ok)
    return { ok: false, budget: true, need: newCredits, left: st.budget.elevenlabs.left, plan: pl };
  fs.mkdirSync(path.join(dir, outDir), { recursive: true });
  const takes = [];
  for (const sg of pl.segments) {
    if (sg.problems.length) {
      takes.push({ id: sg.id, role: sg.role, pending: sg.problems });
      continue;
    }
    const k = sg.key.slice(0, 24);
    const mp3 = path.join(outDir, `${sg.id}-${k.slice(0, 12)}.mp3`);
    const align = path.join(outDir, `${sg.id}-${k.slice(0, 12)}.json`);
    if (!sg.cached) {
      const body = { text: sg.text, model_id: sg.voice.model, voice_settings: sg.send };
      if (sg.seed != null) body.seed = sg.seed;
      const res = await request(
        "POST",
        `/v1/text-to-speech/${encodeURIComponent(sg.voice.voiceId)}/with-timestamps`,
        {
          json: body,
          query: { output_format: OUTPUT_FORMAT },
        },
      );
      const d = JSON.parse(res.body.toString());
      if (!d.audio_base64) throw new ProviderError(`ElevenLabs returned no audio for ${sg.id}`);
      fs.writeFileSync(path.join(dir, mp3), Buffer.from(d.audio_base64, "base64"));
      fs.writeFileSync(
        path.join(dir, align),
        `${JSON.stringify(d.alignment ?? d.normalized_alignment ?? {})}\n`,
      );
      const billed = Number(res.headers["character-cost"]);
      const credits = Number.isFinite(billed) ? billed : sg.credits;
      P.spend(dir, credits, {
        what: `narration ${sg.id} ${sg.voice.name} ${sg.voice.model}`,
        provider: "elevenlabs",
        approved: true,
      });
      const meta = {
        source: `elevenlabs ${sg.voice.model} ${sg.voice.name} (${sg.voice.voiceId})`,
        licence: "generated (ElevenLabs, owner's plan)",
        credits,
        job: String(res.headers["request-id"] ?? res.headers["history-item-id"] ?? ""),
      };
      P.asset(dir, `voice:${k}`, { path: mp3, ...meta });
      P.asset(dir, `voice:${k}:align`, { path: align, ...meta, credits: 0 });
    }
    const reg = P.asset(dir, `voice:${k}`);
    const al = JSON.parse(
      fs.readFileSync(path.join(dir, P.asset(dir, `voice:${k}:align`).path), "utf8"),
    );
    const wordsLocal = wordsFromAlignment(al);
    const end = wordsLocal.length ? wordsLocal[wordsLocal.length - 1][2] : 0;
    takes.push({
      id: sg.id,
      role: sg.role,
      voice: sg.voice,
      settings: sg.send,
      dropped: sg.dropped,
      file: reg.path,
      align: P.asset(dir, `voice:${k}:align`).path,
      key: sg.key,
      cached: sg.cached,
      credits: sg.cached ? 0 : reg.credits,
      duration: duration(path.join(dir, reg.path), end + 0.1),
      words: wordsLocal,
    });
  }
  const pending = takes.filter((t) => t.pending);
  const track = {
    provider: "elevenlabs",
    format: OUTPUT_FORMAT,
    gap,
    at: now(),
    complete: !pending.length,
    segments: [],
  };
  let t = 0;
  const words = [];
  for (const tk of takes) {
    if (tk.pending) {
      track.segments.push({ id: tk.id, role: tk.role, pending: tk.pending });
      continue;
    }
    const { words: w, ...rest } = tk;
    track.segments.push({
      ...rest,
      start: Math.round(t * 1000) / 1000,
      end: Math.round((t + tk.duration) * 1000) / 1000,
    });
    for (const [x, a, b] of w)
      words.push([x, Math.round((a + t) * 1000) / 1000, Math.round((b + t) * 1000) / 1000]);
    t += tk.duration + gap;
  }
  track.duration = Math.round(Math.max(0, t - gap) * 1000) / 1000;
  if (track.complete) {
    track.file = writeTrack(dir, track);
    fs.writeFileSync(path.join(dir, "production", "words.json"), `${JSON.stringify(words)}\n`);
  }
  fs.writeFileSync(
    path.join(dir, "production", "narration.json"),
    `${JSON.stringify(track, null, 2)}\n`,
  );
  return {
    ok: track.complete,
    approval: pending.length > 0,
    pending: pending.map((p) => ({ id: p.id, role: p.role, why: p.pending })),
    new: takes.filter((x) => !x.pending && !x.cached).map((x) => x.id),
    cached: takes.filter((x) => x.cached).map((x) => x.id),
    credits: takes.reduce((a, x) => a + (x.credits ?? 0), 0),
    dropped: [...new Set(takes.flatMap((x) => x.dropped ?? []))],
    duration: track.duration,
    file: track.file,
  };
}

// One take → copied; several → joined with gaps by ffmpeg (re-encoded once).
function writeTrack(dir, track) {
  const out = "assets/narration.mp3";
  const segs = track.segments;
  const abs = path.join(dir, out);
  if (segs.length === 1) {
    fs.copyFileSync(path.join(dir, segs[0].file), abs);
    return out;
  }
  const args = ["-y", "-v", "error"];
  for (const s of segs) args.push("-i", path.join(dir, s.file));
  const parts = segs.map(
    (s, i) =>
      `[${i}:a]atrim=0:${s.duration},apad=pad_dur=${i < segs.length - 1 ? track.gap : 0}[a${i}]`,
  );
  const filter = `${parts.join(";")};${segs.map((_, i) => `[a${i}]`).join("")}concat=n=${segs.length}:v=0:a=1[out]`;
  args.push("-filter_complex", filter, "-map", "[out]", "-c:a", "libmp3lame", "-b:a", "192k", abs);
  const r = spawnSync("ffmpeg", args, { encoding: "utf8" });
  if (r.status !== 0) {
    track.warning =
      "ffmpeg missing or failed: place the takes from narration.json as separate audio clips";
    return null;
  }
  return out;
}

// ---- CLI ----------------------------------------------------------------------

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

const USAGE = `narration.mjs <command> ...   (ElevenLabs direct; auth from the environment)
  models [--model eleven_v4] [--settings '{"style":0}']   free: model available? which settings it takes
  voices [--search NAME]                                   free: voices in the owner's library
  voice <project> --channel SLUG [--role narrator]         lock a channel preset voice (approved)
  voice <project> --role R --voice-id ID --name N [--model M] [--stability S --similarity S
        --style S --speaker-boost true|false] [--approved "owner's words"]
                                                           lock a voice; pending until approved
  voices-status <project>                                  locked voices and what blocks them
  estimate <project> <script.md|lines.json>                free: cached takes, new credits, blockers
  generate <project> <script.md|lines.json> [--gap 0.35]   paid: new takes only, then words.json
exit: 0 ok, 1 not found, 2 usage, 3 over budget, 6 voice approval needed, 7 ElevenLabs error`;

const num = (x) => (x === undefined || x === true ? undefined : Number(x));

export async function main(argv) {
  const [cmd, ...rest] = argv;
  const { flags, pos } = parse(rest);
  const out = (o) => console.log(JSON.stringify(o, null, 2));
  const dir = pos[0];
  switch (cmd) {
    case "models": {
      const model = typeof flags.model === "string" ? flags.model : DEFAULT_MODEL;
      const settings =
        typeof flags.settings === "string"
          ? JSON.parse(flags.settings)
          : {
              stability: 0.5,
              similarity_boost: 0.8,
              style: 0,
              use_speaker_boost: true,
            };
      const sup = modelSupport(await listModels(), model, settings);
      out(sup);
      return sup.available ? P.EXIT.ok : P.EXIT.missing;
    }
    case "voices": {
      const v = await searchVoices(typeof flags.search === "string" ? flags.search : "");
      out(v);
      return v.length ? P.EXIT.ok : P.EXIT.missing;
    }
    case "voice": {
      if (!dir) break;
      const settings = Object.fromEntries(
        Object.entries({
          stability: num(flags.stability),
          similarity_boost: num(flags.similarity),
          style: num(flags.style),
          use_speaker_boost:
            flags["speaker-boost"] === undefined
              ? undefined
              : String(flags["speaker-boost"]) !== "false",
          speed: num(flags.speed),
        }).filter(([, x]) => x !== undefined),
      );
      const channel =
        typeof flags.channel === "string"
          ? flags.channel
          : flags["voice-id"]
            ? ""
            : P.load(dir).channel;
      const r = lockVoice(dir, {
        role: typeof flags.role === "string" ? flags.role : "narrator",
        channel: flags["voice-id"] ? "" : channel,
        voice: flags["voice-id"]
          ? {
              voiceId: flags["voice-id"],
              name: typeof flags.name === "string" ? flags.name : "",
              model: typeof flags.model === "string" ? flags.model : DEFAULT_MODEL,
              preview: typeof flags.preview === "string" ? flags.preview : "",
              settings,
            }
          : undefined,
        approved: typeof flags.approved === "string" ? flags.approved : "",
      });
      out(r);
      return r.ok ? P.EXIT.ok : P.EXIT.approval;
    }
    case "voices-status": {
      if (!dir) break;
      const v = loadVoices(dir).voices;
      const rows = Object.entries(v).map(([role, x]) => ({
        role,
        name: x.name,
        voiceId: x.voiceId,
        model: x.model,
        channel: x.channel ?? "",
        status: x.status,
        problems: voiceProblems(dir, role),
      }));
      out(rows);
      return rows.every((r) => !r.problems.length) ? P.EXIT.ok : P.EXIT.approval;
    }
    case "estimate": {
      if (!dir || !pos[1]) break;
      const pl = await plan(dir, pos[1]);
      const st = P.status(dir);
      out({
        credits: pl.credits,
        left: st.budget.elevenlabs.left,
        cached: pl.cached,
        segments: pl.segments.map(({ text: _text, key, ...s }) => ({
          ...s,
          key: key?.slice(0, 12),
        })),
        problems: pl.problems,
      });
      return pl.problems.length
        ? P.EXIT.approval
        : pl.credits > st.budget.elevenlabs.left
          ? P.EXIT.budget
          : P.EXIT.ok;
    }
    case "generate": {
      if (!dir || !pos[1]) break;
      const r = await generate(dir, pos[1], { gap: num(flags.gap) ?? 0.35 });
      if (r.plan) r.plan = { credits: r.plan.credits, problems: r.plan.problems };
      out(r);
      return r.ok ? P.EXIT.ok : r.budget ? P.EXIT.budget : P.EXIT.approval;
    }
    default:
      break;
  }
  console.log(USAGE);
  return cmd === "help" ? P.EXIT.ok : P.EXIT.usage;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (e) => {
      console.error(`narration: ${redact(e.message)}`);
      process.exitCode = e instanceof ProviderError ? P.EXIT.provider : P.EXIT.usage;
    },
  );
}
