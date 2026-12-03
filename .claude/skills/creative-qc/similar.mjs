#!/usr/bin/env node
// similar.mjs: find scenes of one episode that look alike, from perceptual
// hashes of sampled frames. Node 18+ and ffmpeg. A cqc-compatible check: its
// findings use cqc.mjs's finding shape and can be merged into a cqc REVIEW.json.
//
//   node similar.mjs VIDEO --scenes scenes.json [--project DIR] [--per 5]
//                    [--threshold 0.93] [--json] [--out FILE] [--into REVIEW.json]
//
// Scenes come from scenes.json ({ id, start, end, motif }) or, with --project
// and no --scenes, from the top-level clips of the project's index.html.
// Each scene is sampled at `per` interior times (its first and last 12% are
// skipped, so a crossfade does not count); each sample gets a 64-bit DCT
// perceptual hash (pHash) of its 32x32 luminance. The similarity of two
// scenes is the mean, over both directions, of each sample's best match in the
// other scene (1 - Hamming distance / 64). A pair at or above the threshold
// (0.93) is a P1 finding unless both scenes declare the same `motif`.
// DTD_SIMILAR_CHECK=off skips it; =warn reports P2 instead of P1.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

export const THRESHOLD = 0.93;
const N = 32;

/** 1-D DCT-II basis for N points (cached). */
const COS = Array.from({ length: 8 }, (_, u) =>
  Array.from({ length: N }, (_, x) => Math.cos(((2 * x + 1) * u * Math.PI) / (2 * N))),
);

/** 64-bit pHash (as an array of 0/1) of a 32x32 gray frame (Uint8Array, row-major). */
export function phash(gray) {
  // separable DCT, low 8x8 frequencies only
  const rows = Array.from({ length: N }, (_, y) =>
    COS.map((c) => {
      let s = 0;
      for (let x = 0; x < N; x++) s += gray[y * N + x] * c[x];
      return s;
    }),
  );
  const coef = [];
  for (let v = 0; v < 8; v++)
    for (let u = 0; u < 8; u++) {
      let s = 0;
      for (let y = 0; y < N; y++) s += rows[y][u] * COS[v][y];
      coef.push(s);
    }
  const ac = coef.slice(1); // drop DC: overall brightness is not structure
  const sorted = [...ac].sort((a, b) => a - b);
  const med = (sorted[31] + sorted[32]) / 2;
  return [0, ...ac.map((c) => (c > med ? 1 : 0))];
}

export function hamming(a, b) {
  let d = 0;
  for (let i = 1; i < a.length; i++) d += a[i] !== b[i] ? 1 : 0;
  return d;
}

/** Similarity of two scenes' hash lists, 0..1. */
export function sceneSimilarity(A, B) {
  const best = (xs, ys) =>
    xs.reduce((acc, x) => acc + Math.max(...ys.map((y) => 1 - hamming(x, y) / 63)), 0) / xs.length;
  return (best(A, B) + best(B, A)) / 2;
}

/** One gray 32x32 frame at time t (seconds). */
export function grabGray(video, t) {
  const r = spawnSync(
    "ffmpeg",
    [
      "-v",
      "error",
      "-ss",
      String(t),
      "-i",
      video,
      "-frames:v",
      "1",
      "-vf",
      `scale=${N}:${N}:flags=area,format=gray`,
      "-f",
      "rawvideo",
      "-",
    ],
    { maxBuffer: 1 << 20 },
  );
  if (r.status !== 0 || r.stdout.length < N * N)
    throw new Error(`ffmpeg frame at ${t}s: ${r.stderr}`);
  return new Uint8Array(r.stdout.subarray(0, N * N));
}

/** The video's length in seconds, or Infinity when ffprobe cannot tell. */
export function videoDuration(video) {
  const r = spawnSync(
    "ffprobe",
    ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", video],
    { encoding: "utf8" },
  );
  const d = Number.parseFloat(r.stdout);
  return r.status === 0 && Number.isFinite(d) && d > 0 ? d : Infinity;
}

/** Scenes cut to [0, duration - 0.1]; a scene with under 0.2 s inside is dropped. */
export function clampScenes(scenes, duration) {
  const last = duration - 0.1;
  return scenes
    .map((s) => (s.end > last ? { ...s, end: last } : s))
    .filter((s) => s.end - s.start >= 0.2);
}

/** Interior sample times of [start, end]. */
export function sampleTimes(start, end, per = 5) {
  const pad = (end - start) * 0.12;
  const a = start + pad;
  const b = end - pad;
  if (per <= 1 || b <= a) return [(start + end) / 2];
  return Array.from({ length: per }, (_, i) => +(a + ((b - a) * i) / (per - 1)).toFixed(3));
}

/** Scenes from the top-level clips of a project's index.html. */
export function scenesFromProject(dir) {
  const html = fs.readFileSync(path.join(dir, "index.html"), "utf8");
  const out = [];
  for (const m of html.matchAll(/<div\b[^>]*data-composition-src="[^"]*"[^>]*>/g)) {
    const tag = m[0];
    const id = /data-composition-id="([^"]+)"/.exec(tag)?.[1];
    const s = Number(/data-start="([\d.]+)"/.exec(tag)?.[1]);
    const d = Number(/data-duration="([\d.]+)"/.exec(tag)?.[1]);
    if (id && Number.isFinite(s) && Number.isFinite(d)) out.push({ id, start: s, end: s + d });
  }
  return out;
}

/**
 * Compare every pair of scenes. hashes: Map(id -> [hash]) (from frames, or
 * given directly in tests). Returns { pairs, findings }.
 */
export function compare(scenes, hashes, { threshold = THRESHOLD, mode = "error" } = {}) {
  const pairs = [];
  const findings = [];
  for (let i = 0; i < scenes.length; i++)
    for (let j = i + 1; j < scenes.length; j++) {
      const a = scenes[i];
      const b = scenes[j];
      const sim = +sceneSimilarity(hashes.get(a.id), hashes.get(b.id)).toFixed(3);
      pairs.push({ a: a.id, b: b.id, similarity: sim });
      if (sim < threshold) continue;
      const motif = a.motif && a.motif === b.motif ? a.motif : null;
      findings.push({
        id: `sim${findings.length + 1}`,
        t: b.start,
        scene: b.id,
        severity: motif ? "P2" : mode === "warn" ? "P2" : "P1",
        source: "measured",
        kind: "similar",
        problem: `${b.id} looks like ${a.id} (similarity ${sim} >= ${threshold})${motif ? `, declared motif "${motif}"` : ""}`,
        fix: motif
          ? "accepted as a motif; keep it if the repeat is the point"
          : "vary the archetype axes (camera path, layout, grade, annotation) or the shot scale, or declare the repeat as a `motif` in scenes.json",
        status: motif ? "accepted" : "open",
        ...(motif ? { reason: `declared motif "${motif}"` } : {}),
      });
    }
  pairs.sort((x, y) => y.similarity - x.similarity);
  return { pairs, findings };
}

export function analyze(video, scenes, { per = 5, threshold = THRESHOLD, mode } = {}) {
  const m = String(mode ?? process.env.DTD_SIMILAR_CHECK ?? "error").toLowerCase();
  if (m === "off") return { mode: m, pairs: [], findings: [] };
  // A scene list can run past the picture (a trimmed delivery, a plan's
  // planned end): sample only what the video holds.
  const dur = videoDuration(video);
  const inside = clampScenes(scenes, dur);
  const hashes = new Map();
  for (const s of inside)
    hashes.set(
      s.id,
      sampleTimes(s.start, s.end, per).map((t) => phash(grabGray(video, t))),
    );
  const skipped = scenes.filter((s) => !inside.some((x) => x.id === s.id)).map((s) => s.id);
  return {
    mode: m,
    threshold,
    per,
    ...(skipped.length ? { skipped } : {}),
    ...compare(inside, hashes, { threshold, mode: m }),
  };
}

export function main(argv) {
  const opt = (k) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : undefined);
  const video = argv[0];
  if (!video || video.startsWith("--") || !fs.existsSync(video)) {
    console.log(
      "usage: similar.mjs VIDEO --scenes scenes.json | --project DIR [--per 5] [--threshold 0.93] [--json] [--out FILE] [--into REVIEW.json]",
    );
    return 2;
  }
  let scenes = [];
  if (opt("--scenes")) {
    const j = JSON.parse(fs.readFileSync(opt("--scenes"), "utf8"));
    scenes = (Array.isArray(j) ? j : j.scenes).filter((s) => s.end > s.start);
  } else if (opt("--project")) scenes = scenesFromProject(opt("--project"));
  if (scenes.length < 2) {
    console.log("similar: need at least two scenes (--scenes or --project)");
    return 2;
  }
  const r = analyze(video, scenes, {
    per: Number(opt("--per") ?? 5),
    threshold: Number(opt("--threshold") ?? THRESHOLD),
  });
  if (opt("--out")) fs.writeFileSync(opt("--out"), `${JSON.stringify(r, null, 2)}\n`);
  if (opt("--into")) {
    const review = JSON.parse(fs.readFileSync(opt("--into"), "utf8"));
    review.findings = [
      ...(review.findings ?? []).filter((f) => f.kind !== "similar"),
      ...r.findings,
    ];
    review.similar = { threshold: r.threshold, pairs: r.pairs.slice(0, 10) };
    fs.writeFileSync(opt("--into"), `${JSON.stringify(review, null, 2)}\n`);
  }
  if (argv.includes("--json")) console.log(JSON.stringify(r, null, 2));
  else {
    for (const p of r.pairs.slice(0, 5)) console.log(`pair    ${p.a} ~ ${p.b}: ${p.similarity}`);
    for (const f of r.findings) console.log(`${f.severity}      ${f.problem}`);
    console.log(
      `similar (${r.mode}): ${r.findings.filter((f) => f.severity === "P1").length} P1 of ${r.pairs.length} pairs`,
    );
  }
  return r.findings.some((f) => f.severity === "P1") ? 1 : 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href)
  process.exitCode = main(process.argv.slice(2));
