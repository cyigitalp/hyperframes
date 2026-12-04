#!/usr/bin/env node
// cqc.mjs: creative quality control on a RENDERED video. Node 18+ and ffmpeg,
// no other dependency. Measures what can be measured from the pixels and the
// sound, writes sheets for an evaluator to look at, caps scores the
// measurements contradict, gates delivery, and splices re-rendered scenes into
// the final cut without re-rendering the rest.
//
//   analyze VIDEO --out DIR [--scenes scenes.json] [--words words.json]
//           [--thumbnail png --thumb-text "Two Words" [--thumb-max-words N]] [--research research.md]
//           [--project DIR] [--fps 10] [--ranges 12-18,40-47]
//   scene PROJECT ID [--fps 10] [--source render|snapshot] [--video F] [--accept "reason"]
//   gate REVIEW.json [--eval EVAL.json] [--project DIR] [--min 3] [--hook-min 4]
//   splice BASE.mp4 SEG.mp4@SECONDS [SEG2.mp4@SECONDS ...] --out OUT.mp4
//   compare A.mp4 B.mp4 [--ranges 0-3,6-9]

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const EXIT = { ok: 0, fail: 1, usage: 2 };

// ---- thresholds (one place, documented in SKILL.md) -------------------------
export const T = {
  stillDiff: 0.0025, // mean |Δ| per sample below this = nothing moves
  stillScene: 0.5, // a scene still for more than this share of its length is "mostly static"
  texture: 0.55, // share of textured pixels that reads as photographic / painted media
  holdMin: 1.2, // s of stillness that counts as a static hold
  hookMotion: 0.004, // first visible change
  kenBurnsShare: 0.92, // share of motion explained by one camera transform
  kenBurnsMin: 2.5, // s of camera-only motion on a still that gets flagged
  spriteExplained: 0.915, // running median share of changed pixels one shift explains = rigid slide
  spriteMin: 0.8, // s
  similar: 0.93, // signature correlation that counts as the same composition
  beatWindow: 0.25, // s around a narration beat to find a visual event
  longShot: 12, // s
  slowPan: 0.02, // mean |Δ| under which a move unexplained by whole-pixel shifts gets a sub-pixel try
  proxyGuard: { still: 1.2, hold: 0.15, share: 0.03 }, // scene QC: margin for draft-render error
  quantFloor: 0.0015, // residual a perfect sub-pixel shift leaves (8-bit rounding, codec noise)
  ambientBlock: 0.02, // no 8x6 block changes more than this: nothing performs, a layer shimmers
  ambientSpread: 0.4, // share of blocks that change for an ambient-only layer
};

// ---- small utils ------------------------------------------------------------

function run(cmd, args, { input, maxBuffer = 1 << 30 } = {}) {
  const r = spawnSync(cmd, args, { input, maxBuffer, encoding: "buffer" });
  if (r.error) throw new Error(`${cmd}: ${r.error.message}`);
  return { code: r.status, stdout: r.stdout, stderr: r.stderr.toString() };
}

export function sha256(file) {
  return createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

export function probe(file) {
  const r = run("ffprobe", ["-v", "error", "-show_streams", "-show_format", "-of", "json", file]);
  if (r.code !== 0) throw new Error(`ffprobe ${file}: ${r.stderr}`);
  const j = JSON.parse(r.stdout.toString());
  const v = j.streams.find((s) => s.codec_type === "video");
  const a = j.streams.find((s) => s.codec_type === "audio");
  const [n, d] = (v?.avg_frame_rate ?? "0/1").split("/").map(Number);
  return {
    width: v?.width ?? 0,
    height: v?.height ?? 0,
    fps: d ? n / d : 0,
    duration: Number(j.format?.duration ?? v?.duration ?? 0),
    frames: Number(v?.nb_frames ?? 0),
    codec: v?.codec_name,
    audio: Boolean(a),
  };
}

/** Decode a video into raw frames: { w, h, n, data } (gray or rgb24). */
export function decode(file, { fps = 10, w = 96, h = 54, fmt = "gray", ss, t } = {}) {
  const r = run("ffmpeg", [
    "-v",
    "error",
    ...(ss != null ? ["-ss", String(ss)] : []),
    ...(t != null ? ["-t", String(t)] : []),
    "-i",
    file,
    "-vf",
    `${fps ? `fps=${fps},` : ""}scale=${w}:${h}:flags=area,format=${fmt}`,
    "-f",
    "rawvideo",
    "-",
  ]);
  if (r.code !== 0) throw new Error(`ffmpeg decode: ${r.stderr}`);
  const bpp = fmt === "rgb24" ? 3 : 1;
  const size = w * h * bpp;
  return { w, h, n: Math.floor(r.stdout.length / size), data: r.stdout, size, fps };
}

const frameAt = (v, i) => v.data.subarray(i * v.size, (i + 1) * v.size);

function meanAbsDiff(a, b) {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]);
  return s / a.length / 255;
}

/**
 * Best single camera transform (shift + uniform scale about the centre)
 * mapping frame b onto a: returns the residual mean |Δ| (0-1). Motion that a
 * transform explains is camera motion on a still; the rest is subject motion.
 */
export function globalResidual(a, b, w, h) {
  const cx = w / 2;
  const cy = h / 2;
  const m = 5;
  let best = Infinity;
  for (const s of [0.96, 0.98, 1, 1.02, 1.04])
    for (let dy = -3; dy <= 3; dy++)
      for (let dx = -4; dx <= 4; dx++) {
        let sum = 0;
        let n = 0;
        for (let y = m; y < h - m; y += 1) {
          const sy = Math.round(cy + (y - cy) / s - dy);
          if (sy < 0 || sy >= h) continue;
          for (let x = m; x < w - m; x += 1) {
            const sx = Math.round(cx + (x - cx) / s - dx);
            if (sx < 0 || sx >= w) continue;
            sum += Math.abs(a[y * w + x] - b[sy * w + sx]);
            n++;
          }
        }
        const r = sum / Math.max(1, n) / 255;
        if (r < best) best = r;
      }
  return best;
}

/**
 * Sub-pixel refinement of globalResidual for slow camera moves: a pan of
 * under ~1.5 px per sample on the measuring grid (a slow push across a soft
 * plate) falls between the integer shifts. Shift only, quarter-pixel steps,
 * bilinear; called only when the integer search leaves the move unexplained.
 */
export function globalResidualFine(a, b, w, h) {
  const m = 5;
  let best = Infinity;
  for (let dy = -1.5; dy <= 1.5; dy += 0.25)
    for (let dx = -1.5; dx <= 1.5; dx += 0.25) {
      const ix = Math.floor(-dx);
      const iy = Math.floor(-dy);
      const fx = -dx - ix;
      const fy = -dy - iy;
      let sum = 0;
      let n = 0;
      for (let y = m; y < h - m; y++) {
        const r0 = (y + iy) * w;
        const r1 = r0 + w;
        for (let x = m; x < w - m; x++) {
          const i = r0 + x + ix;
          const v =
            (b[i] * (1 - fx) + b[i + 1] * fx) * (1 - fy) +
            (b[r1 + x + ix] * (1 - fx) + b[r1 + x + ix + 1] * fx) * fy;
          sum += Math.abs(a[y * w + x] - v);
          n++;
        }
      }
      const r = sum / n / 255;
      if (r < best) best = r;
    }
  return best;
}

/**
 * Ambient-only change: many small changes spread over the frame (dust,
 * sparkle, drifting particles, animated grain) while nothing in it performs.
 * True when no 8x6 block of the grid changes by more than T.ambientBlock,
 * at least T.ambientSpread of the blocks change, and the change has no
 * common sign (a fade or a brightness ramp changes every block one way).
 */
export function ambientOnly(a, b, w, h) {
  const bw = 8;
  const bh = 6;
  const cols = Math.floor(w / bw);
  const rows = Math.floor(h / bh);
  const blk = new Float64Array(cols * rows);
  let abs = 0;
  let sgn = 0;
  for (let y = 0; y < rows * bh; y++)
    for (let x = 0; x < cols * bw; x++) {
      const d = a[y * w + x] - b[y * w + x];
      abs += Math.abs(d);
      sgn += d;
      blk[((y / bh) | 0) * cols + ((x / bw) | 0)] += Math.abs(d);
    }
  if (!abs) return false;
  let max = 0;
  let on = 0;
  for (const v of blk) {
    const mv = v / (bw * bh * 255);
    if (mv > max) max = mv;
    if (mv > 0.002) on++;
  }
  return max < T.ambientBlock && on / blk.length >= T.ambientSpread && Math.abs(sgn) / abs < 0.3;
}

/**
 * Rigid-sprite test: of the pixels that changed, the share one translation
 * (half-pixel steps, bilinear) explains, as arrival or departure of the picture. ~1 = a still picture sliding; a
 * performing character, whose parts move differently, is lower.
 */
export function spriteExplained(a, b, w, h, { tol = 16, thr = 18, range = 12 } = {}) {
  const changed = [];
  for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > thr) changed.push(i);
  const frac = changed.length / a.length;
  if (frac < 0.003 || frac > 0.5) return { frac, explained: 0, shift: [0, 0] };
  // a sprite slides over a background that stays put: the change is local.
  // Change spread over most of the frame is a camera move, not a sprite.
  let x0 = w;
  let y0 = h;
  let x1 = 0;
  let y1 = 0;
  for (const i of changed) {
    const x = i % w;
    const y = (i / w) | 0;
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  const area = ((x1 - x0 + 1) * (y1 - y0 + 1)) / (w * h);
  if (area > 0.45) return { frac, explained: 0, shift: [0, 0], area };
  const sample = (f, x, y) => {
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    if (x0 < 0 || y0 < 0 || x0 + 1 >= w || y0 + 1 >= h) return null;
    const fx = x - x0;
    const fy = y - y0;
    const i = y0 * w + x0;
    return (
      (f[i] * (1 - fx) + f[i + 1] * fx) * (1 - fy) + (f[i + w] * (1 - fx) + f[i + w + 1] * fx) * fy
    );
  };
  let best = 0;
  let bestS = [0, 0];
  for (let dy = -range / 2; dy <= range / 2; dy += 0.5)
    for (let dx = -range; dx <= range; dx += 0.5) {
      if (!dx && !dy) continue;
      let ok = 0;
      // a changed pixel is explained if it is where the picture arrived
      // (a(p) = b(p - s)) or where it left (b(p) = a(p + s))
      for (const i of changed) {
        const x = i % w;
        const y = (i / w) | 0;
        const now = sample(b, x - dx, y - dy);
        if (now != null && Math.abs(a[i] - now) <= tol) {
          ok++;
          continue;
        }
        const was = sample(a, x + dx, y + dy);
        if (was != null && Math.abs(b[i] - was) <= tol) ok++;
      }
      const e = ok / changed.length;
      if (e > best) {
        best = e;
        bestS = [dx, dy];
      }
    }
  return { frac, explained: best, shift: bestS };
}

/** Spans [t0, t1] where pred(i) holds for at least `min` seconds. */
export function spans(n, fps, pred, min) {
  const out = [];
  let s = -1;
  for (let i = 0; i <= n; i++) {
    const on = i < n && pred(i);
    if (on && s < 0) s = i;
    if (!on && s >= 0) {
      const t0 = s / fps;
      const t1 = i / fps;
      if (t1 - t0 >= min - 1e-9) out.push([+t0.toFixed(2), +t1.toFixed(2)]);
      s = -1;
    }
  }
  return out;
}

/** Share of pixels whose 3x3 neighbourhood varies: flat vector art is low, photos high. */
export function textureShare(f, w, h, thr = 5) {
  let n = 0;
  let on = 0;
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      let s = 0;
      let s2 = 0;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const v = f[(y + dy) * w + x + dx];
          s += v;
          s2 += v * v;
        }
      const sd = Math.sqrt(Math.max(0, s2 / 9 - (s / 9) ** 2));
      n++;
      if (sd > thr) on++;
    }
  return on / n;
}

function corr(a, b) {
  const n = a.length;
  let ma = 0;
  let mb = 0;
  for (let i = 0; i < n; i++) {
    ma += a[i];
    mb += b[i];
  }
  ma /= n;
  mb /= n;
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < n; i++) {
    num += (a[i] - ma) * (b[i] - mb);
    da += (a[i] - ma) ** 2;
    db += (b[i] - mb) ** 2;
  }
  return da && db ? num / Math.sqrt(da * db) : da === db ? 1 : 0;
}

function std(arr) {
  const m = arr.reduce((s, v) => s + v, 0) / arr.length;
  return Math.sqrt(arr.reduce((s, v) => s + (v - m) ** 2, 0) / arr.length);
}

export function readWords(file) {
  if (!file) return null;
  const j = JSON.parse(fs.readFileSync(file, "utf8"));
  const arr = Array.isArray(j) ? j : (j.words ?? []);
  return arr.map((w) =>
    Array.isArray(w)
      ? { word: w[0], start: w[1], end: w[2] }
      : { word: w.word ?? w.text, start: w.start, end: w.end },
  );
}

export function readScenes(file) {
  if (!file) return null;
  const j = JSON.parse(fs.readFileSync(file, "utf8"));
  const arr = Array.isArray(j) ? j : (j.scenes ?? []);
  return arr.filter((s) => Number.isFinite(s.start) && Number.isFinite(s.end));
}

function sceneAt(scenes, t) {
  return scenes?.find((s) => t >= s.start - 1e-6 && t < s.end)?.id ?? null;
}

// ---- audio ------------------------------------------------------------------

export function audioStats(file) {
  const r = run("ffmpeg", [
    "-hide_banner",
    "-nostats",
    "-i",
    file,
    "-af",
    "ebur128=peak=true,silencedetect=noise=-45dB:d=0.5",
    "-f",
    "null",
    "-",
  ]);
  const e = r.stderr;
  const sum = e.slice(e.lastIndexOf("Summary:"));
  const num = (re) => {
    const m = sum.match(re);
    return m ? Number(m[1]) : null;
  };
  const silences = [];
  const re = /silence_start: ([\d.]+)[\s\S]*?silence_end: ([\d.]+)/g;
  let m;
  while ((m = re.exec(e))) silences.push([Number(m[1]), Number(m[2])]);
  const trailing = /silence_start: ([\d.]+)(?![\s\S]*silence_end)/.exec(e);
  if (trailing) silences.push([Number(trailing[1]), null]);
  return {
    integratedLufs: num(/I:\s+(-?[\d.]+) LUFS/),
    lra: num(/LRA:\s+(-?[\d.]+) LU/),
    truePeak: num(/Peak:\s+(-?[\d.]+) dBFS/),
    silences,
  };
}

// ---- sheets -----------------------------------------------------------------

function grabFrames(video, times, dir, prefix, width = 480) {
  const files = [];
  times.forEach((t, i) => {
    const f = path.join(dir, `${prefix}-${String(i).padStart(3, "0")}.png`);
    const r = run("ffmpeg", [
      "-v",
      "error",
      "-y",
      "-ss",
      String(Math.max(0, t)),
      "-i",
      video,
      "-frames:v",
      "1",
      "-vf",
      `scale=${width}:-2`,
      f,
    ]);
    if (r.code === 0 && fs.existsSync(f)) files.push(f);
  });
  return files;
}

function tile(files, out, cols) {
  if (!files.length) return null;
  const rows = Math.ceil(files.length / cols);
  const list = path.join(path.dirname(out), `.${path.basename(out)}.txt`);
  // pad with the last frame so the grid is full
  const padded = [...files];
  while (padded.length < rows * cols) padded.push(files[files.length - 1]);
  fs.writeFileSync(list, padded.map((f) => `file '${path.resolve(f)}'`).join("\n"));
  const r = run("ffmpeg", [
    "-v",
    "error",
    "-y",
    "-f",
    "concat",
    "-safe",
    "0",
    "-i",
    list,
    "-vf",
    `tile=${cols}x${rows}:padding=6:color=white`,
    "-frames:v",
    "1",
    out,
  ]);
  fs.rmSync(list, { force: true });
  for (const f of files) fs.rmSync(f, { force: true });
  return r.code === 0 ? out : null;
}

// ---- shared motion measures (analyze and scene) ---------------------------------

/**
 * Per-sample motion on the 96x54 grey grid (still, camera-only) and the
 * 160x90 grid (rigid slide), sampled at `fps`. `ss`/`t` measure one window of
 * the file only (sample i is at ss + i / fps). `extra` decodes more grids of
 * the same samples (analyze's 16x9 colour signature). Every caller gets the
 * same numbers for the same frames: analyze, scene and analyze --ranges.
 */
export function measureMotion(video, fps, { ss, t, extra = [] } = {}) {
  const g = decode(video, { fps, w: 96, h: 54, ss, t });
  const s = decode(video, { fps, w: 160, h: 90, ss, t });
  const ex = extra.map((o) => decode(video, { fps, ss, t, ...o }));
  const n = Math.min(g.n, s.n, ...ex.map((x) => x.n));
  const diff = new Array(n).fill(0);
  const rigid = new Array(n).fill(0);
  const sprite = new Array(n).fill(0);
  const ambient = new Array(n).fill(false);
  for (let i = 1; i < n; i++) {
    const a = frameAt(g, i);
    const b = frameAt(g, i - 1);
    diff[i] = meanAbsDiff(a, b);
    if (diff[i] > T.stillDiff) {
      const res = globalResidual(a, b, g.w, g.h);
      rigid[i] = Math.max(0, Math.min(1, 1 - res / diff[i]));
      if (rigid[i] < T.kenBurnsShare && diff[i] < T.slowPan) {
        // interpolating 8-bit frames leaves ~0.4 grey level of residual on a perfect shift
        const fine = Math.max(0, globalResidualFine(a, b, g.w, g.h) - T.quantFloor);
        rigid[i] = Math.max(rigid[i], Math.min(1, 1 - fine / diff[i]));
      }
      if (rigid[i] < T.kenBurnsShare) {
        sprite[i] = spriteExplained(frameAt(s, i), frameAt(s, i - 1), s.w, s.h).explained;
        ambient[i] = sprite[i] < T.spriteExplained && ambientOnly(a, b, g.w, g.h);
      }
    }
  }
  diff[0] = diff[1] ?? 0;
  // running median over 5 samples: one lucky frame neither makes nor breaks a slide
  const spriteMed = sprite.map((_, i) => {
    const w = sprite.slice(Math.max(0, i - 2), i + 3).sort((a, b) => a - b);
    return w[w.length >> 1];
  });
  return { fps, n, g, s, extra: ex, diff, rigid, sprite, spriteMed, ambient };
}

/** Holds, camera-only and rigid-slide spans (s, from sample 0) with the T thresholds. */
export function motionSpans(
  m,
  { exempt = () => false, stillDiff = T.stillDiff, holdMin = T.holdMin } = {},
) {
  const { n, fps, diff, rigid, spriteMed, ambient } = m;
  return {
    holds: spans(n, fps, (i) => diff[i] < stillDiff, holdMin).filter(([t0, t1]) => !exempt(t0, t1)),
    kenBurns: spans(
      n,
      fps,
      (i) => diff[i] >= T.stillDiff && rigid[i] >= T.kenBurnsShare,
      T.kenBurnsMin,
    ),
    slides: spans(n, fps, (i) => spriteMed[i] >= T.spriteExplained, T.spriteMin),
    // still, or only an ambient layer moving: a hold the eye reads as one
    ambient: spans(n, fps, (i) => ambient[i] || diff[i] < stillDiff, holdMin)
      .filter(([t0, t1]) => !exempt(t0, t1))
      .filter(([t0, t1]) => {
        for (let i = Math.round(t0 * fps); i < Math.round(t1 * fps); i++)
          if (ambient[i]) return true;
        return false;
      }),
  };
}

/** A hold inside a scene marked hold:true in scenes.json is deliberate. */
export function holdExempt(scenes, t0, t1, step) {
  return (scenes ?? []).some((sc) => sc.hold && t0 >= sc.start - step && t1 <= sc.end + step);
}

// ---- whole-film measurement, full or by changed ranges ------------------------------

export const RANGE_MARGIN = 2; // s measured either side of a changed range

function detectCuts(video, ss, t) {
  const r = run("ffmpeg", [
    "-hide_banner",
    ...(ss != null ? ["-ss", String(ss), "-t", String(t)] : []),
    "-i",
    video,
    "-vf",
    "scale=320:-2,select='gt(scene,0.3)',showinfo",
    "-an",
    "-f",
    "null",
    "-",
  ]);
  return [...r.stderr.matchAll(/pts_time:([\d.]+)/g)].map(
    (x) => +(Number(x[1]) + (ss ?? 0)).toFixed(3),
  );
}

function medianSprite(sprite) {
  return sprite.map((_, i) => {
    const w = sprite.slice(Math.max(0, i - 2), i + 3).sort((a, b) => a - b);
    return w[w.length >> 1];
  });
}

/** Md5 of the audio packets: the same mix (cqc splice copies it) needs no new loudness pass. */
function audioMd5(video) {
  const r = run("ffmpeg", [
    "-v",
    "error",
    "-i",
    video,
    "-map",
    "0:a:0",
    "-c",
    "copy",
    "-f",
    "md5",
    "-",
  ]);
  return r.code === 0 ? r.stdout.toString().trim() : null;
}

const sigOf = (c, i) => Array.from(frameAt(c, i)).map((v) => v / 255);

function filmMeasures({
  fps,
  n,
  diff,
  rigid,
  sprite,
  ambient,
  cuts,
  firstStd,
  mids,
  mid,
  audioCache,
  from,
  changed,
  video,
}) {
  const spriteMed = medianSprite(sprite);
  return {
    fps,
    n,
    diff,
    rigid,
    sprite,
    spriteMed,
    ambient,
    cuts,
    firstStd,
    from,
    changed,
    mid: (i) => (mids[i] ??= mid(i)),
    audio(measure) {
      const md5 = audioMd5(video);
      if (audioCache && md5 && audioCache.md5 === md5) return audioCache.stats;
      this.audioMd5 = md5;
      return measure();
    },
    cache(audio, sha) {
      const r4 = (a) => a.map((v) => +v.toFixed(6));
      return {
        version: 1,
        videoSha256: sha,
        fps,
        n,
        diff: r4(diff),
        rigid: r4(rigid),
        sprite: r4(sprite),
        ambient: ambient.map((v) => (v ? 1 : 0)),
        cuts,
        firstStd,
        mids,
        audio: audio ? { md5: this.audioMd5 ?? audioCache?.md5 ?? null, stats: audio } : null,
      };
    },
  };
}

/** Every sample of the film (analyze). */
export function measureFilm(video, fps) {
  const m = measureMotion(video, fps, { extra: [{ w: 16, h: 9, fmt: "rgb24" }] });
  const [c] = m.extra;
  const n = Math.min(m.n, c.n);
  return filmMeasures({
    video,
    fps,
    n,
    diff: m.diff.slice(0, n),
    rigid: m.rigid.slice(0, n),
    sprite: m.sprite.slice(0, n),
    ambient: m.ambient.slice(0, n),
    cuts: detectCuts(video),
    firstStd: std(Array.from(frameAt(m.g, 0)).map((v) => v / 255)),
    mids: {},
    mid: (i) => ({ sig: sigOf(c, i), texture: textureShare(frameAt(m.s, i), m.s.w, m.s.h) }),
  });
}

/** Parse "3-9,20-26" (s) into sorted, merged [a, b] pairs. */
export function parseRanges(spec) {
  const rs = String(spec)
    .split(",")
    .map((x) => x.split("-").map(Number))
    .filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b) && b > a)
    .sort((x, y) => x[0] - y[0]);
  const out = [];
  for (const r of rs)
    if (out.length && r[0] <= out[out.length - 1][1])
      out[out.length - 1][1] = Math.max(out[out.length - 1][1], r[1]);
    else out.push([...r]);
  return out;
}

/**
 * analyze --ranges: decode only the changed ranges plus RANGE_MARGIN either
 * side and take every other sample, cut and unit frame from the previous
 * analyze of the same-length cut (motion.json in --out). Derived findings are
 * then computed over the whole film exactly as a full analyze does.
 */
export function remeasure(video, fps, out, spec) {
  const file = path.join(out, "motion.json");
  if (!fs.existsSync(file))
    throw new Error(`--ranges needs the previous analyze's ${file}: run a full analyze once`);
  const prev = JSON.parse(fs.readFileSync(file, "utf8"));
  const info = probe(video);
  const n = prev.n;
  if (prev.fps !== fps) throw new Error(`motion.json was measured at ${prev.fps} fps, not ${fps}`);
  if (Math.abs(Math.floor(info.duration * fps) - n) > 1)
    throw new Error(
      `the cut changed length (${info.duration} s): --ranges needs the same timeline; run a full analyze`,
    );
  const diff = [...prev.diff];
  const rigid = [...prev.rigid];
  const sprite = [...prev.sprite];
  const ambient = prev.ambient.map(Boolean);
  let cuts = [...prev.cuts];
  const mids = { ...prev.mids };
  const changed = parseRanges(spec);
  const dirty = [];
  let firstStd = prev.firstStd;
  for (const [a, b] of changed) {
    const i0 = Math.max(0, Math.floor((a - RANGE_MARGIN) * fps));
    const i1 = Math.min(n - 1, Math.ceil((b + RANGE_MARGIN) * fps));
    const from = Math.max(0, i0 - 1); // one sample before, for the first difference
    const ss = +(from / fps).toFixed(4);
    const m = measureMotion(video, fps, { ss, t: +((i1 - from + 1) / fps).toFixed(4) });
    for (let i = i0; i <= i1; i++) {
      const j = i - from;
      if (j >= m.n) break;
      if (i === 0) {
        diff[0] = m.diff[1] ?? 0;
        firstStd = std(Array.from(frameAt(m.g, 0)).map((v) => v / 255));
        continue;
      }
      if (j < 1) continue;
      diff[i] = m.diff[j];
      rigid[i] = m.rigid[j];
      sprite[i] = m.sprite[j];
      ambient[i] = m.ambient[j];
    }
    if (i0 <= 1) diff[0] = diff[1] ?? 0;
    const t0 = i0 / fps;
    const t1 = (i1 + 1) / fps;
    cuts = cuts
      .filter((t) => t < t0 || t >= t1)
      .concat(detectCuts(video, t0, t1 - t0).filter((t) => t > t0));
    for (const k of Object.keys(mids)) if (+k >= i0 && +k <= i1) delete mids[k];
    dirty.push([i0, i1]);
  }
  cuts.sort((x, y) => x - y);
  const one = (i) => ({ ss: +(i / fps).toFixed(4), t: +(1.5 / fps).toFixed(4) });
  return filmMeasures({
    video,
    fps,
    n,
    diff,
    rigid,
    sprite,
    ambient,
    cuts,
    firstStd,
    mids,
    mid: (i) => {
      const c = decode(video, { fps, w: 16, h: 9, fmt: "rgb24", ...one(i) });
      const s = decode(video, { fps, w: 160, h: 90, ...one(i) });
      return { sig: sigOf(c, 0), texture: textureShare(frameAt(s, 0), s.w, s.h) };
    },
    audioCache: prev.audio,
    from: prev.videoSha256,
    changed,
  });
}

// ---- analyze ----------------------------------------------------------------

export const DIMENSIONS = [
  ["hook", "Opening hook (first 1-3 s)"],
  ["story", "Storytelling and narrative progression"],
  ["visual-engagement", "Visual engagement and variety"],
  ["animation", "Animation quality and natural movement"],
  ["character", "Character expressiveness"],
  ["cinematography", "Cinematography"],
  ["humor", "Visual humor"],
  ["pacing", "Pacing and transitions"],
  ["sync", "Narration and visual synchronization"],
  ["audio-mix", "Music and sound-effect balance"],
  ["factual", "Factual accuracy"],
  ["thumbnail", "Thumbnail effectiveness"],
];
// Always inspectable from frames and sheets: never "unverified".
export const MUST_VERIFY = [
  "hook",
  "story",
  "visual-engagement",
  "animation",
  "cinematography",
  "pacing",
];

export function analyze(video, opts = {}) {
  const out = opts.out ?? path.join(path.dirname(video), "qc");
  fs.mkdirSync(out, { recursive: true });
  const info = probe(video);
  const fps = Number(opts.fps ?? 10);
  const scenes = readScenes(opts.scenes);
  const words = readWords(opts.words);

  // motion (shared with scene: one code path, one set of thresholds); with
  // --ranges only the changed ranges are decoded and the rest comes from the
  // previous analyze's motion.json
  const m = opts.ranges ? remeasure(video, fps, out, opts.ranges) : measureFilm(video, fps);
  const { n, diff, cuts } = m;

  const { holds, kenBurns, slides, ambient } = motionSpans(m, {
    exempt: (t0, t1) => holdExempt(scenes, t0, t1, 1 / fps),
  });

  // units: scenes if given, else shots between cuts
  const bounds = scenes
    ? scenes.map((sc) => ({ id: sc.id, start: sc.start, end: Math.min(sc.end, info.duration) }))
    : [0, ...cuts, info.duration]
        .reduce(
          (acc, t, i, arr) => (i ? [...acc, { id: `shot${i}`, start: arr[i - 1], end: t }] : acc),
          [],
        )
        .filter((u) => u.end - u.start > 0.05);
  const units = bounds.map((u) => {
    const i0 = Math.max(1, Math.floor(u.start * fps) + 1);
    const i1 = Math.min(n - 1, Math.ceil(u.end * fps) - 1);
    const idx = [];
    for (let i = i0; i <= i1; i++) idx.push(i);
    const mid = Math.min(n - 1, Math.floor(((u.start + u.end) / 2) * fps));
    const { sig, texture } = m.mid(mid);
    const lum = [];
    for (let k = 0; k < sig.length; k += 3)
      lum.push(0.299 * sig[k] + 0.587 * sig[k + 1] + 0.114 * sig[k + 2]);
    const share = (p) => (idx.length ? idx.filter(p).length / idx.length : 0);
    return {
      id: u.id,
      start: +u.start.toFixed(2),
      end: +u.end.toFixed(2),
      motion: +(idx.reduce((a, i) => a + diff[i], 0) / Math.max(1, idx.length)).toFixed(4),
      stillShare: +share((i) => diff[i] < T.stillDiff).toFixed(2),
      cameraOnlyShare: +share(
        (i) => diff[i] >= T.stillDiff && m.rigid[i] >= T.kenBurnsShare,
      ).toFixed(2),
      rigidSlideShare: +share((i) => m.spriteMed[i] >= T.spriteExplained).toFixed(2),
      texture: +texture.toFixed(2),
      signature: lum,
      color: [0, 1, 2].map(
        (ch) =>
          +(
            sig.filter((_, k) => k % 3 === ch).reduce((a, v) => a + v, 0) /
            (sig.length / 3)
          ).toFixed(3),
      ),
    };
  });
  const repeats = [];
  for (let i = 0; i < units.length; i++)
    for (let j = i + 1; j < units.length; j++) {
      const r = corr(units[i].signature, units[j].signature);
      const dc = Math.hypot(...units[i].color.map((v, k) => v - units[j].color[k]));
      if (r >= T.similar && dc < 0.08)
        repeats.push({ a: units[i].id, b: units[j].id, corr: +r.toFixed(3) });
    }
  const lumMeans = units.map((u) => u.color.reduce((a, v) => a + v, 0) / 3);
  const lumStd = units.length > 1 ? std(lumMeans) : 0;

  // hook
  const firstStd = m.firstStd;
  const firstMotion = (() => {
    for (let i = 1; i < n; i++) if (diff[i] > T.hookMotion) return +(i / fps).toFixed(2);
    return null;
  })();
  const hookIdx = diff.slice(1, Math.min(n, 3 * fps + 1));
  const audio = info.audio ? m.audio(() => audioStats(video)) : null;
  const speechOnset = audio
    ? audio.silences.length && audio.silences[0][0] <= 0.05
      ? audio.silences[0][1]
      : 0
    : null;
  const hook = {
    firstFrameFlat: firstStd < 0.04,
    firstFrameStd: +firstStd.toFixed(3),
    firstMotion,
    motionShare0to3: +(
      hookIdx.filter((d) => d >= T.stillDiff).length / Math.max(1, hookIdx.length)
    ).toFixed(2),
    cutsIn0to3: cuts.filter((t) => t < 3).length,
    soundOnset: speechOnset,
  };

  // sync
  let sync = null;
  if (words?.length) {
    const bounds2 = words.flatMap((w) => [w.start, w.end]);
    const nearestB = (t) => Math.min(...bounds2.map((b) => Math.abs(b - t)));
    const events = (t) => {
      const i0 = Math.max(1, Math.floor((t - T.beatWindow) * fps));
      const i1 = Math.min(n - 1, Math.ceil((t + T.beatWindow) * fps));
      const base = diff.slice(Math.max(1, i0 - 10), i0);
      const med = base.length ? [...base].sort((a, b) => a - b)[base.length >> 1] : 0;
      let ev = cuts.some((ct) => Math.abs(ct - t) <= T.beatWindow);
      for (let i = i0; i <= i1 && !ev; i++)
        if (diff[i] > Math.max(T.hookMotion, med * 2)) ev = true;
      return ev;
    };
    const beats = [];
    for (const sc of scenes ?? [])
      for (const b of sc.beats ?? []) {
        let t = b.t;
        if (t == null && b.word) {
          const norm = (x) =>
            String(x)
              .toLowerCase()
              .replace(/[^\p{L}\p{N}$%]+/gu, "");
          const hits = words.filter((w) => norm(w.word) === norm(b.word));
          t = hits[(b.n ?? 1) - 1]?.start;
        }
        if (t == null)
          beats.push({
            scene: sc.id,
            beat: b.word ?? b.what,
            t: null,
            event: false,
            note: "word not in timings",
          });
        else
          beats.push({ scene: sc.id, beat: b.word ?? b.what, t: +t.toFixed(2), event: events(t) });
      }
    sync = {
      cutsMidWord: cuts
        .filter((t) => words.some((w) => t > w.start + 0.08 && t < w.end - 0.08))
        .map((t) => +t.toFixed(2)),
      cutToWordBoundary: cuts.map((t) => +nearestB(t).toFixed(2)),
      beats,
      narrationStart: words[0].start,
      narrationEnd: words[words.length - 1].end,
      videoEnd: info.duration,
    };
  }

  // sound mix (stems and narration margin come from sound-effects when present)
  let mix = null;
  if (opts.project && fs.existsSync(path.join(opts.project, "sfx", "manifest.json"))) {
    const sfx = path.join(HERE, "..", "sound-effects", "sfx.sh");
    const r = run("bash", [sfx, "check", opts.project, "--render", video, "--json"]);
    try {
      mix = JSON.parse(r.stdout.toString());
    } catch {
      mix = { error: r.stderr.slice(-400) };
    }
  }

  // thumbnail
  let thumb = null;
  if (opts.thumbnail) {
    const ti = probe(opts.thumbnail);
    const words3 = String(opts.thumbText ?? "")
      .trim()
      .split(/\s+/)
      .filter(Boolean).length;
    const tg = decode(opts.thumbnail, { fps: 0, w: 64, h: 36 });
    const px = Array.from(frameAt(tg, 0)).sort((a, b) => a - b);
    const contrast = (px[Math.floor(px.length * 0.95)] - px[Math.floor(px.length * 0.05)]) / 255;
    run("ffmpeg", [
      "-v",
      "error",
      "-y",
      "-i",
      opts.thumbnail,
      "-vf",
      "scale=360:-2",
      path.join(out, "thumb-phone.png"),
    ]);
    thumb = {
      width: ti.width,
      height: ti.height,
      text: opts.thumbText ?? null,
      words: words3,
      // the channel's limit (its profile's rules.thumbnailMaxWords); none by default
      maxWords:
        opts.thumbMaxWords != null && Number.isInteger(Number(opts.thumbMaxWords))
          ? Number(opts.thumbMaxWords)
          : null,
      contrast: +contrast.toFixed(2),
    };
  }

  // sheets
  const contactTimes = units.flatMap((u) => [
    u.start + Math.min(0.25, (u.end - u.start) / 4),
    (u.start + u.end) / 2,
  ]);
  const sheets = {
    contact: tile(grabFrames(video, contactTimes, out, "c"), path.join(out, "contact.png"), 4),
    hook: tile(
      grabFrames(
        video,
        [0, 0.25, 0.5, 0.75, 1, 1.5, 2, 2.5, 3].filter((t) => t < info.duration),
        out,
        "h",
      ),
      path.join(out, "hook.png"),
      3,
    ),
    motion: [],
  };
  const flagged = [
    ...holds.map((x) => ["hold", x]),
    ...kenBurns.map((x) => ["camera-only", x]),
    ...slides.map((x) => ["rigid-slide", x]),
  ];
  flagged.forEach(([kind, [t0, t1]], k) => {
    const ts = [0, 1, 2, 3, 4, 5].map((j) => t0 + ((t1 - t0) * j) / 5 - (j === 5 ? 0.05 : 0));
    const f = tile(
      grabFrames(video, ts, out, `m${k}`, 320),
      path.join(out, `motion-${k}-${kind}.png`),
      6,
    );
    if (f) sheets.motion.push({ kind, span: [t0, t1], file: path.basename(f) });
  });
  for (const k of Object.keys(sheets))
    if (typeof sheets[k] === "string") sheets[k] = path.basename(sheets[k]);

  // findings the measurements already support (the evaluator confirms or rejects each)
  const findings = [];
  const add = (t, sev, problem, fix, kind, at = t) =>
    findings.push({
      id: `m${findings.length + 1}`,
      t,
      scene: at == null ? null : sceneAt(scenes, at),
      severity: sev,
      source: "measured",
      kind,
      problem,
      fix,
      status: "open",
    });
  if (hook.firstFrameFlat)
    add(
      0,
      "P0",
      "first frame is flat or empty",
      "open on the subject already in motion; no blank or title-only first frame",
      "hook",
    );
  if (hook.firstMotion == null || hook.firstMotion > 1)
    add(
      0,
      "P0",
      `nothing moves until ${hook.firstMotion ?? "the end"} s`,
      "start mid-action: the hook moves within the first second",
      "hook",
    );
  if (hook.soundOnset != null && hook.soundOnset > 1.5)
    add(
      0,
      "P1",
      `sound starts at ${hook.soundOnset} s`,
      "the first word or a sound lands before 1.5 s",
      "hook",
    );
  for (const [t0, t1] of holds)
    add(
      t0,
      t1 - t0 >= 2 ? "P1" : "P2",
      `static hold ${t0}-${t1} s (${(t1 - t0).toFixed(1)} s with nothing moving)`,
      "give the beat a motivated move, a reveal or a cut; mark a deliberate hold with hold:true in scenes.json",
      "static",
      (t0 + t1) / 2,
    );
  for (const [t0, t1] of ambient)
    add(
      t0,
      t1 - t0 >= 2 ? "P1" : "P2",
      `${t0}-${t1} s: only an ambient layer moves (particles, grain, sparkle); the picture under it holds`,
      "give the beat a performance, a reveal or a cut; an ambient layer is not motion",
      "ambient-hold",
      (t0 + t1) / 2,
    );
  for (const [t0, t1] of kenBurns)
    add(
      t0,
      "P2",
      `${t0}-${t1} s: only a camera move over a still picture`,
      "animate something inside the frame (a subject, an annotation, the environment) or cut sooner",
      "camera-only",
      (t0 + t1) / 2,
    );
  for (const [t0, t1] of slides)
    add(
      t0,
      "P1",
      `${t0}-${t1} s: an element slides as one rigid picture`,
      "replace the slide with a rig performance (character-animation) or a layered cut-out with independent parts",
      "rigid-slide",
      (t0 + t1) / 2,
    );
  for (const r of repeats)
    add(
      units.find((u) => u.id === r.b)?.start ?? null,
      "P2",
      `${r.b} repeats the composition of ${r.a} (corr ${r.corr})`,
      "change framing, scale or treatment of one of them",
      "repeat",
    );
  for (const u of units)
    if (u.stillShare > T.stillScene && !(scenes ?? []).find((sc) => sc.id === u.id)?.hold)
      add(
        u.start,
        "P1",
        `${u.id}: nothing moves for ${Math.round(u.stillShare * 100)}% of its ${(u.end - u.start).toFixed(1)} s`,
        "keep something performing through the scene (a subject, the camera, the environment); cut sooner",
        "static",
      );
  const textured = units.filter((u) => u.texture >= T.texture);
  if (info.duration > 20 && units.length >= 3 && textured.length === 0)
    add(
      null,
      "P2",
      "no scene shows photographic or textured media (texture proxy): every frame looks like flat graphics",
      "use authentic photos or footage where the story is about real things (visual-director)",
      "media",
    );
  const longest = units.reduce((m, u) => Math.max(m, u.end - u.start), 0);
  if (!scenes && longest > T.longShot)
    add(null, "P2", `longest shot ${longest.toFixed(1)} s`, "cut or move inside it", "pacing");
  for (const b of sync?.beats ?? [])
    if (!b.event && b.t != null)
      add(
        b.t,
        "P2",
        `beat "${b.beat}" at ${b.t} s has no visual event within ${T.beatWindow} s`,
        "land a cut, a move or a reveal on the word",
        "sync",
      );
  if (audio && audio.truePeak != null && audio.truePeak > -1)
    add(null, "P1", `true peak ${audio.truePeak} dBTP`, "limit to -1 dBTP", "audio");
  if (mix?.voice_margin_lu != null && mix.voice_margin_lu < 6)
    add(
      mix.voice_margin_at_s ?? null,
      "P1",
      `narration only ${mix.voice_margin_lu} LU over the bed`,
      "duck the music and effects under the voice",
      "audio",
    );
  if (thumb?.maxWords != null && thumb.words > thumb.maxWords)
    add(
      null,
      "P0",
      `thumbnail text has ${thumb.words} words`,
      `the channel allows ${thumb.maxWords} at most`,
      "thumbnail",
    );
  if (thumb && (thumb.width !== 1280 || thumb.height !== 720))
    add(null, "P1", `thumbnail is ${thumb.width}x${thumb.height}`, "1280x720", "thumbnail");

  // caps: the highest score the measurements allow. Rendering succeeding is not evidence.
  const total = info.duration || 1;
  const holdTime = holds.reduce((a, [t0, t1]) => a + t1 - t0, 0);
  const kbTime = kenBurns.reduce((a, [t0, t1]) => a + t1 - t0, 0);
  const slideTime = slides.reduce((a, [t0, t1]) => a + t1 - t0, 0);
  const caps = {};
  const cap = (dim, v, why) => {
    if (caps[dim] == null || v < caps[dim].cap) caps[dim] = { cap: v, why };
  };
  if (hook.firstFrameFlat || hook.firstMotion == null || hook.firstMotion > 1)
    cap("hook", 2, "nothing on screen moves in the first second");
  else if (hook.motionShare0to3 <= 0.6) cap("hook", 3, "40% or more of the first 3 s is still");
  if (hook.soundOnset != null && hook.soundOnset > 1.5)
    cap("hook", 3, "no sound in the first 1.5 s");
  if (holdTime / total > 0.15)
    cap(
      "visual-engagement",
      2,
      `${Math.round((100 * holdTime) / total)}% of the runtime is static`,
    );
  else if (holdTime / total > 0.05)
    cap(
      "visual-engagement",
      3,
      `${Math.round((100 * holdTime) / total)}% of the runtime is static`,
    );
  if (repeats.length > 2) cap("visual-engagement", 3, `${repeats.length} repeated compositions`);
  const stillAll = diff.slice(1).filter((d) => d < T.stillDiff).length / Math.max(1, n - 1);
  if (stillAll > 0.45)
    cap(
      "visual-engagement",
      2,
      `nothing moves in ${Math.round(stillAll * 100)}% of sampled frames`,
    );
  else if (stillAll > 0.3)
    cap(
      "visual-engagement",
      3,
      `nothing moves in ${Math.round(stillAll * 100)}% of sampled frames`,
    );
  if (slideTime > 0) cap("animation", 2, `rigid slides for ${slideTime.toFixed(1)} s`);
  if (slideTime > 0) cap("character", 2, "a character or object moves as one rigid picture");
  if (kbTime / total > 0.4)
    cap("cinematography", 3, `${Math.round((100 * kbTime) / total)}% is camera moves over stills`);
  if (kbTime / total > 0.4) cap("animation", 3, "most motion is camera-only over stills");
  if (holdTime / total > 0.25) cap("pacing", 2, "long static stretches");
  if (thumb?.maxWords != null && thumb.words > thumb.maxWords)
    cap("thumbnail", 0, `more than the channel's ${thumb.maxWords} words`);
  if (mix?.voice_margin_lu != null && mix.voice_margin_lu < 6)
    cap("audio-mix", 2, "bed too close to the narration");
  if (audio && audio.truePeak > -1) cap("audio-mix", 3, "true peak over -1 dBTP");

  const unverified = {};
  if (!words) unverified.sync = "no word timings given (--words)";
  if (!info.audio) unverified["audio-mix"] = "the render has no audio";
  else if (!mix)
    unverified["audio-mix"] =
      "no stems: loudness and peak measured, music/SFX balance not (needs sound-effects sfx/ in --project); the mix was not heard";
  if (!opts.research)
    unverified.factual =
      "no research.md given (--research): claims cannot be checked against sources";
  if (!opts.thumbnail) unverified.thumbnail = "no thumbnail given";

  const technical = {
    resolution: `${info.width}x${info.height}`,
    fps: +info.fps.toFixed(3),
    duration: +info.duration.toFixed(2),
    frames: info.frames,
    audio: info.audio,
    integratedLufs: audio?.integratedLufs ?? null,
    truePeakDbtp: audio?.truePeak ?? null,
    silences: audio?.silences ?? [],
    note: "Technical quality is reported separately and never raises a creative score.",
  };

  const review = {
    version: 1,
    video: path.resolve(video),
    videoSha256: sha256(video),
    generated: new Date().toISOString(),
    rubric: path.join(HERE, "rubric.md"),
    sheets,
    technical,
    measured: {
      fps,
      hook,
      stillShare: +stillAll.toFixed(2),
      holds,
      cameraOnly: kenBurns,
      rigidSlides: slides,
      ambientHolds: ambient,
      cuts,
      units: units.map(({ signature: _signature, ...u }) => u),
      repeats,
      lumStd: +lumStd.toFixed(3),
      sync,
      mix,
      thumbnail: thumb,
      research: opts.research ? path.resolve(opts.research) : null,
    },
    caps,
    unverified,
    dimensions: DIMENSIONS.map(([id, name]) => ({
      id,
      name,
      score: unverified[id] ? "unverified" : null,
      cap: caps[id]?.cap ?? 5,
      evidence: [],
      notes: unverified[id] ?? "",
    })),
    findings,
    evaluator: null,
  };
  if (m.changed)
    review.measured.ranges = { changed: m.changed, margin: RANGE_MARGIN, from: m.from };
  fs.writeFileSync(path.join(out, "review.json"), `${JSON.stringify(review, null, 2)}\n`);
  fs.writeFileSync(
    path.join(out, "motion.json"),
    JSON.stringify(m.cache(audio, review.videoSha256)),
  );
  return { out, review };
}

// ---- scene: pre-render scene QC ----------------------------------------------------

export const SCENE_PAD = 1.2; // s either side of a scene edge: holds that straddle a cut
// layout-audit codes of `hyperframes check` that mean text or a card leaves the
// frame. outside_safe_zone (title-safe margins) is reported as a note: chips
// and captions sit near the edge by design; leaving the canvas is the defect.
export const FRAMING_CODES = new Set([
  "canvas_overflow",
  "canvas_content_at_edge",
  "panel_out_of_canvas",
  "frame_out_of_frame",
  "motion_off_frame",
  "outside_safe_zone",
  "clipped_text",
  "text_box_overflow",
  "container_overflow",
  "escaped_container",
]);
// kinds a deliberate held beat may be accepted for (--accept); never framing or slides
export const ACCEPTABLE = new Set(["hold", "ambient-hold", "static"]);

const attr = (tag, name) => tag?.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1];

/** Clips on the master timeline (index.html) with numeric data-start/data-duration. */
export function masterTimeline(project) {
  const file = path.join(project, "index.html");
  if (!fs.existsSync(file)) throw new Error(`${file} missing: scene QC reads scene ranges from it`);
  const tags = [...fs.readFileSync(file, "utf8").matchAll(/<[^>]+>/g)].map((m) => m[0]);
  const clips = tags
    .filter((t) => /\sdata-start="/.test(t) && /\sdata-duration="/.test(t))
    .map((t) => ({
      tag: t,
      id: attr(t, "id") ?? null,
      comp: attr(t, "data-composition-id") ?? null,
      src: attr(t, "data-composition-src") ?? null,
      start: Number(attr(t, "data-start")),
      duration: Number(attr(t, "data-duration")),
    }))
    .filter((c) => Number.isFinite(c.start) && Number.isFinite(c.duration));
  const root = tags.find((t) => /\sdata-composition-id="/.test(t) && !/\sdata-start="/.test(t));
  const end = clips.reduce((a, c) => Math.max(a, c.start + c.duration), 0);
  return { clips, duration: Number(attr(root, "data-duration")) || end };
}

/** A scene on the master timeline, by its id, its composition id or its scenes.json id. */
export function locateScene(project, id) {
  const tl = masterTimeline(project);
  const scenes = tl.clips.filter((c) => c.comp || c.src);
  let clip = scenes.find((c) => c.id === id || c.comp === id);
  if (!clip) {
    const sj = path.join(project, "production", "scenes.json");
    const plan = fs.existsSync(sj) ? (readScenes(sj) ?? []) : [];
    const p = plan.find((x) => x.id === id);
    if (p) clip = scenes.find((c) => Math.abs(c.start - p.start) < 0.05);
    clip ??= scenes.find((c) => [c.id, c.comp].some((k) => k && id.startsWith(`${k}_`)));
  }
  if (!clip)
    throw new Error(
      `scene ${id} is not on the master timeline: mount it in index.html (data-start, data-duration) so its range can be measured`,
    );
  return {
    id,
    clip,
    start: clip.start,
    end: +(clip.start + clip.duration).toFixed(3),
    total: tl.duration,
    src: clip.src,
  };
}

/**
 * scenes.json with each scene's start and end taken from the master timeline
 * (index.html) when the scene is mounted there. Plan starts go stale once the
 * narration is timed (E01's drifted by up to 12 s), and hold exemptions must
 * sit where the scene actually plays.
 */
export function timedPlan(project) {
  const sj = path.join(project, "production", "scenes.json");
  if (!fs.existsSync(sj)) return null;
  const j = JSON.parse(fs.readFileSync(sj, "utf8"));
  return (Array.isArray(j) ? j : (j.scenes ?? []))
    .map((x) => {
      try {
        const loc = locateScene(project, x.id);
        return { ...x, start: loc.start, end: loc.end };
      } catch {
        return x;
      }
    })
    .filter((s) => Number.isFinite(s.start) && Number.isFinite(s.end));
}

/** Composition hash: the scene's composition file plus its timing on index.html. */
export function sceneHash(project, id) {
  const loc = locateScene(project, id);
  const h = createHash("sha256").update(`${loc.start}|${loc.clip.duration}|`);
  const f = loc.src && path.join(project, loc.src);
  h.update(f && fs.existsSync(f) ? fs.readFileSync(f) : loc.clip.tag);
  return h.digest("hex");
}

function hfVersion(project) {
  if (process.env.HYPERFRAMES_VERSION) return process.env.HYPERFRAMES_VERSION;
  try {
    const pj = fs.readFileSync(path.join(project, "package.json"), "utf8");
    return pj.match(/hyperframes@(\d+\.\d+\.\d+)/)?.[1] ?? "0.9.97";
  } catch {
    return "0.9.97";
  }
}

function headlessShellEnv() {
  if (process.env.PRODUCER_HEADLESS_SHELL_PATH) return process.env;
  for (const root of [
    "/opt/pw-browsers",
    path.join(process.env.HOME ?? "", ".cache/ms-playwright"),
  ]) {
    try {
      for (const d of fs
        .readdirSync(root)
        .filter((x) => x.startsWith("chromium_headless_shell-"))) {
        const p = path.join(root, d, "chrome-headless-shell-linux64", "chrome-headless-shell");
        if (fs.existsSync(p)) return { ...process.env, PRODUCER_HEADLESS_SHELL_PATH: p };
      }
    } catch {}
  }
  return process.env;
}

/**
 * Frames for [w0, w1] of the project's master timeline as a video file whose
 * time 0 is w0. "render": a draft range render through render.sh --proxy
 * (measured fastest, see SKILL.md); "snapshot": hyperframes snapshot --at.
 */
export function sceneFrames(project, w0, w1, { source = "render", fps = 10, dir }) {
  fs.mkdirSync(dir, { recursive: true });
  // absolute: render.sh resolves a relative --out against another directory
  const out = path.resolve(dir, `frames-${source}.mp4`);
  if (source === "render") {
    const sh = path.join(HERE, "..", "video-production", "render.sh");
    const r = spawnSync(
      "bash",
      [
        sh,
        path.resolve(project),
        "--proxy",
        "--out",
        out,
        "--",
        "--start",
        String(w0),
        "--end",
        String(w1),
        "--fps",
        String(fps),
      ],
      { encoding: "utf8", maxBuffer: 1 << 26, env: process.env },
    );
    if (r.status !== 0 || !fs.existsSync(out))
      throw new Error(`proxy range render failed: ${(r.stderr || r.stdout).slice(-600)}`);
    return out;
  }
  if (source !== "snapshot") throw new Error(`--source render|snapshot, not ${source}`);
  const times = [];
  for (let t = w0; t < w1 - 1e-6; t += 1 / fps) times.push(+t.toFixed(3));
  const snap = path.join(dir, "snap");
  fs.rmSync(snap, { recursive: true, force: true });
  const r = spawnSync(
    "npx",
    [
      "--yes",
      `hyperframes@${hfVersion(project)}`,
      "snapshot",
      project,
      "--at",
      times.join(","),
      "--no-end",
      "-o",
      snap,
      "--json",
    ],
    { encoding: "utf8", maxBuffer: 1 << 26, env: headlessShellEnv() },
  );
  let frames;
  try {
    frames = JSON.parse(r.stdout.slice(r.stdout.indexOf("{"))).frames;
  } catch {
    throw new Error(`snapshot failed: ${(r.stderr || r.stdout).slice(-600)}`);
  }
  const list = path.join(snap, "list.txt");
  fs.writeFileSync(
    list,
    frames
      .sort((a, b) => a.time - b.time)
      .map((f) => `file '${path.resolve(f.path)}'\nduration ${1 / fps}`)
      .join("\n"),
  );
  const e = run("ffmpeg", [
    "-v",
    "error",
    "-y",
    "-f",
    "concat",
    "-safe",
    "0",
    "-i",
    list,
    "-vf",
    `fps=${fps},scale=960:-2`,
    "-c:v",
    "libx264",
    "-crf",
    "12",
    "-pix_fmt",
    "yuv420p",
    out,
  ]);
  if (e.code !== 0) throw new Error(`snapshot frames: ${e.stderr}`);
  fs.rmSync(snap, { recursive: true, force: true });
  return out;
}

/** Layout findings of `hyperframes check` over [S, E] that put text or cards out of frame. */
export function framingCheck(project, start, end) {
  const html = fs.readFileSync(path.join(project, "index.html"), "utf8");
  const cw = Number(html.match(/data-width="(\d+)"/)?.[1] ?? 1920);
  const ch = Number(html.match(/data-height="(\d+)"/)?.[1] ?? 1080);
  const samples = Math.max(6, Math.ceil((end - start) * 2));
  const r = spawnSync(
    "npx",
    [
      "--yes",
      `hyperframes@${hfVersion(project)}`,
      "check",
      project,
      "--range",
      `${start},${end}`,
      "--samples",
      String(samples),
      "--safe-zone",
      "standard",
      "--no-contrast",
      "--no-craft",
      "--no-cache",
      "--json",
    ],
    { encoding: "utf8", maxBuffer: 1 << 26, env: headlessShellEnv() },
  );
  let j;
  try {
    j = JSON.parse(r.stdout.slice(r.stdout.indexOf("{")));
  } catch {
    return { ran: false, error: (r.stderr || r.stdout).slice(-600), findings: [] };
  }
  // wholly outside the canvas is invisible (a card parked off frame before its entrance)
  const parked = (r) => r && (r.left >= cw || r.right <= 0 || r.top >= ch || r.bottom <= 0);
  const findings = (j.layout?.findings ?? [])
    .filter((f) => FRAMING_CODES.has(f.code) && !parked(f.rect))
    .map((f) => ({
      code: f.code,
      severity: f.severity,
      selector: f.selector,
      text: f.text ?? null,
      message: f.message,
      t: f.firstSeen ?? f.time,
      lastSeen: f.lastSeen ?? f.time,
      occurrences: f.occurrences ?? 1,
      // an entrance or exit passing the edge shows in one sample; a defect stays.
      // A clipped background plate (container_overflow without text) is not one.
      defect:
        f.code !== "outside_safe_zone" &&
        (f.code !== "container_overflow" || Boolean(f.text)) &&
        (f.severity === "error" || (f.occurrences ?? 1) >= 2),
    }));
  return { ran: true, samples, findings };
}

/**
 * Pre-render scene QC: the analyze measures (one code path, same T) on the
 * scene's range plus SCENE_PAD either side, and the framing check. Writes
 * production/qc/scenes/<id>.json keyed by the composition hash, and a
 * contact strip <id>.png.
 */
/**
 * The window's padding must render the neighbouring scenes: an index.html cut
 * down to the one scene (gen --only) renders black there, and the black reads
 * as a hold at the scene's edge. Refuses before any render.
 */
export function assertNeighbours(project, loc, w0, w1) {
  const clips = masterTimeline(project).clips.filter((c) => (c.comp || c.src) && c !== loc.clip);
  const covered = (a, b) =>
    b - a < 0.05 || clips.some((c) => c.start < b - 0.01 && c.start + c.duration > a + 0.01);
  const gaps = [
    [w0, loc.start],
    [loc.end, w1],
  ].filter(([a, b]) => !covered(a, b));
  if (gaps.length && String(process.env.VP_SCENE_NEIGHBOURS ?? "").toLowerCase() !== "off")
    throw new Error(
      `scene ${loc.id}: index.html has no scene in ${gaps.map(([a, b]) => `${a}-${b} s`).join(" and ")}, which the QC window renders (black frames read as a hold): mount the neighbouring scenes (regenerate the full index, not --only), or set VP_SCENE_NEIGHBOURS=off when the gap is designed`,
    );
}

export function sceneQc(project, id, opts = {}) {
  const t0 = Date.now();
  const fps = Number(opts.fps ?? 10);
  const loc = locateScene(project, id);
  const { start: S, end: E } = loc;
  // the window sits on analyze's sampling grid (k / fps from the film start),
  // so a scene samples the same instants the full-film measure does
  const w0 = +(Math.floor(Math.max(0, S - SCENE_PAD) * fps + 1e-6) / fps).toFixed(3);
  const w1 = +Math.min(
    loc.total || E + SCENE_PAD,
    Math.ceil((E + SCENE_PAD) * fps - 1e-6) / fps,
  ).toFixed(3);
  if (!opts.video) assertNeighbours(project, loc, w0, w1);
  const dir = opts.out ?? path.join(project, "production", "qc", "scenes");
  const work = path.join(dir, `.${id}`);
  fs.mkdirSync(work, { recursive: true });
  const hash = sceneHash(project, id);

  let clip;
  let range = {};
  const source = opts.video ? "video" : (opts.source ?? "render");
  if (opts.video) {
    clip = opts.video;
    range = { ss: w0, t: +(w1 - w0).toFixed(3) };
  } else clip = sceneFrames(project, w0, w1, { source, fps, dir: work });
  const tFrames = Date.now();

  const plan = timedPlan(project);
  const m = measureMotion(clip, fps, range);
  const shift = ([a, b]) => [+(a + w0).toFixed(2), +(b + w0).toFixed(2)];
  const sp = motionSpans(m, {
    exempt: (a, b) => holdExempt(plan, a + w0, b + w0, 1 / fps),
  });
  const inScene = ([a, b]) => b > S + 1e-6 && a < E - 1e-6;
  const measured = {
    holds: sp.holds.map(shift).filter(inScene),
    cameraOnly: sp.kenBurns.map(shift).filter(inScene),
    rigidSlides: sp.slides.map(shift).filter(inScene),
    ambientHolds: sp.ambient.map(shift).filter(inScene),
  };
  const idx = [];
  for (
    let i = Math.max(1, Math.round((S - w0) * fps) + 1);
    i < Math.min(m.n, Math.round((E - w0) * fps));
    i++
  )
    idx.push(i);
  measured.stillShare = +(
    idx.filter((i) => m.diff[i] < T.stillDiff).length / Math.max(1, idx.length)
  ).toFixed(2);
  // Guard band: frames from a draft range render differ from the final's by
  // up to ~15% of the still threshold at a hold's edge (measured on the bench
  // film), so a hold or still share just under a threshold here can be just
  // over it in the final. Those are reported as borderline and block too:
  // a scene must not pass here and fail there.
  const G = T.proxyGuard;
  const guard = motionSpans(m, {
    exempt: (a, b) => holdExempt(plan, a + w0, b + w0, 1 / fps),
    stillDiff: T.stillDiff * G.still,
    holdMin: T.holdMin - G.hold,
  });
  const near = (list, exact) =>
    list
      .map(shift)
      .filter(inScene)
      .filter(([a, b]) => !exact.some(([c, d]) => b > c && a < d));
  // frames from an existing render (--video) are the final's own: no guard
  measured.borderline = opts.video
    ? { holds: [], ambientHolds: [], stillShare: 0 }
    : {
        holds: near(guard.holds, measured.holds),
        ambientHolds: near(guard.ambient, measured.ambientHolds),
        stillShare: +(
          idx.filter((i) => m.diff[i] < T.stillDiff * G.still).length / Math.max(1, idx.length)
        ).toFixed(2),
      };
  const tMeasure = Date.now();

  const framing =
    opts.framing === false
      ? { ran: false, skipped: true, findings: [] }
      : framingCheck(project, S, E);
  const tFraming = Date.now();

  const findings = [];
  const add = (kind, span, problem, fix, extra = {}) =>
    findings.push({
      kind,
      t: span ? span[0] : null,
      span,
      boundary: span ? span[0] < S - 1e-6 || span[1] > E + 1e-6 : false,
      problem,
      fix,
      status: "open",
      ...extra,
    });
  const len = ([a, b]) => (b - a).toFixed(1);
  for (const x of measured.holds)
    add(
      "hold",
      x,
      `static hold ${x[0]}-${x[1]} s (${len(x)} s with nothing moving)`,
      "give the beat a motivated move, a reveal or a cut; mark a deliberate hold with --accept",
    );
  for (const x of measured.ambientHolds)
    add(
      "ambient-hold",
      x,
      `${x[0]}-${x[1]} s: only an ambient layer moves`,
      "give the beat a performance, a reveal or a cut; an ambient layer is not motion",
    );
  for (const x of measured.rigidSlides)
    add(
      "rigid-slide",
      x,
      `${x[0]}-${x[1]} s: an element slides as one rigid picture`,
      "perform it with a rig (character-animation) or a layered cut-out with independent parts",
    );
  for (const x of measured.cameraOnly)
    add(
      "camera-only",
      x,
      `${x[0]}-${x[1]} s: only a camera move over a still picture`,
      "animate something inside the frame or cut sooner",
    );
  const B = measured.borderline;
  for (const x of B.holds)
    add(
      "hold",
      x,
      `borderline hold ${x[0]}-${x[1]} s: within the draft render's error of a ${T.holdMin} s hold`,
      "make the beat clearly move (or cut sooner); accept it if the stillness is deliberate",
      { borderline: true },
    );
  for (const x of B.ambientHolds)
    add(
      "ambient-hold",
      x,
      `borderline ambient-only hold ${x[0]}-${x[1]} s`,
      "give the beat a performance, a reveal or a cut",
      { borderline: true },
    );
  const holdScene = plan?.find((p) => Math.abs(p.start - S) < 0.05)?.hold;
  if (measured.stillShare > T.stillScene && !holdScene)
    add(
      "static",
      [S, E],
      `nothing moves for ${Math.round(measured.stillShare * 100)}% of the scene`,
      "keep something performing through the scene; cut sooner",
    );
  else if (B.stillShare > T.stillScene - T.proxyGuard.share && !holdScene)
    add(
      "static",
      [S, E],
      `borderline: nothing moves for ${Math.round(B.stillShare * 100)}% of the scene within the draft render's error`,
      "keep something performing through the scene; cut sooner",
      { borderline: true },
    );
  for (const f of framing.findings)
    if (f.code === "outside_safe_zone" && (f.occurrences ?? 1) >= 2)
      add(
        "safe-zone",
        [f.t, f.lastSeen],
        f.message,
        "check it reads on a phone; move it inside title-safe if it does not",
        {
          selector: f.selector,
          note: true,
        },
      );
    else if (f.defect)
      add(
        f.code === "clipped_text" || f.code === "text_box_overflow" ? "clipped-text" : "off-frame",
        [f.t, f.lastSeen],
        `${f.code}: ${f.message}`,
        "keep text and cards inside the frame and safe area, or mark a deliberate bleed in the source (data-layout-allow-*)",
        { selector: f.selector, framing: true },
      );
  if (framing.ran === false && !framing.skipped)
    add(
      "framing-check",
      null,
      `the framing check did not run: ${framing.error}`,
      "fix the check run, then run scene again",
      { framing: true },
    );

  const accept = typeof opts.accept === "string" && opts.accept.trim() ? opts.accept.trim() : null;
  // the gate's severity rules (rubric.md): P0 and P1 block the scene, P2 is a note
  const graded = findings.filter((f) => !f.note);
  const { findings: levels } = classify(
    graded.map((f) => ({ ...f, scene: id })),
    {
      measured: {},
      chapters: chapterStarts(undefined, project),
      strict: process.env.VP_QC_GATE === "strict",
    },
  );
  graded.forEach((f, k) => Object.assign(f, { level: levels[k].level, why: levels[k].why }));
  for (const f of findings) {
    if (f.note) f.status = "note";
    else if (accept && ACCEPTABLE.has(f.kind) && f.level !== "P0")
      Object.assign(f, { status: "accepted", reason: accept });
  }
  // the film's P2 budget (2% of the runtime) is shared by every scene: the
  // P2 seconds already recorded by the other scenes' reports count, so a scene
  // cannot pass here and push the film over the cap at the final gate
  const inside = (f) => (f.span ? Math.max(0, Math.min(f.span[1], E) - Math.max(f.span[0], S)) : 0);
  const p2Seconds = +findings
    .filter((f) => f.status === "open" && f.level === "P2")
    .reduce((a, f) => a + inside(f), 0)
    .toFixed(2);
  const budget = loc.total ? +(SEV.cap * loc.total).toFixed(2) : null;
  let othersP2 = 0;
  if (budget != null && process.env.VP_QC_GATE !== "strict")
    for (const f of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
      if (!f.endsWith(".json") || f === `${id}.json`) continue;
      try {
        othersP2 += Number(JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")).p2Seconds) || 0;
      } catch {}
    }
  othersP2 = +othersP2.toFixed(2);
  const overBudget = budget != null && p2Seconds > 0 && othersP2 + p2Seconds > budget;
  if (overBudget)
    for (const f of findings)
      if (f.status === "open" && f.level === "P2")
        Object.assign(f, {
          level: "P1",
          why: `${f.why}; the film's P2 budget is used up (${othersP2} s in other scenes + ${p2Seconds} s here > ${budget} s, 2% of the runtime)`,
        });
  const blocking = findings.filter((f) => f.status === "open" && f.level !== "P2");
  let strip = null;
  const times = Array.from(
    { length: 8 },
    (_, k) => S + ((E - S) * (k + 0.5)) / 8 - (opts.video ? 0 : w0),
  );
  strip = tile(grabFrames(clip, times, work, "s", 240), path.join(dir, `${id}.png`), 8);
  const result = {
    version: 1,
    scene: id,
    composition: loc.src,
    hash,
    range: [S, E],
    window: [w0, w1],
    fps,
    source,
    measured,
    framing,
    findings,
    accept,
    p2Seconds: overBudget ? 0 : p2Seconds,
    p2Budget: budget == null ? null : { cap: budget, otherScenes: othersP2, here: p2Seconds },
    pass: blocking.length === 0,
    verdict: blocking.length
      ? "FAIL"
      : findings.some((f) => f.status === "note" || f.status === "open")
        ? "PASS-WITH-NOTES"
        : "PASS",
    strip: strip ? path.basename(strip) : null,
    ms: {
      frames: tFrames - t0,
      measure: tMeasure - tFrames,
      framing: tFraming - tMeasure,
      total: Date.now() - t0,
    },
    at: new Date().toISOString(),
  };
  fs.writeFileSync(path.join(dir, `${id}.json`), `${JSON.stringify(result, null, 2)}\n`);
  if (!opts.keep) fs.rmSync(work, { recursive: true, force: true });
  return result;
}

// ---- evaluation -----------------------------------------------------------------

/**
 * Merge an evaluator's file into the review template. The evaluator (Fable,
 * or this session when no Fable subagent exists) writes only judgements:
 * { evaluator, dimensions: { id: { score, evidence: [{ t | file, note }],
 * notes, scenes } }, findings: [{ id | match: { kind, scene }, status,
 * reason }], add: [{ t, scene, severity, problem, fix }] }.
 */
export function mergeEval(rv, ev) {
  const out = structuredClone(rv);
  out.evaluator = ev.evaluator ?? out.evaluator;
  for (const d of out.dimensions) {
    const e = ev.dimensions?.[d.id];
    if (!e) continue;
    for (const k of ["score", "evidence", "notes", "scenes"]) if (e[k] !== undefined) d[k] = e[k];
  }
  for (const f of ev.findings ?? []) {
    const hits = out.findings.filter((x) =>
      f.id ? x.id === f.id : Object.entries(f.match ?? {}).every(([k, v]) => x[k] === v),
    );
    for (const h of hits) Object.assign(h, { status: f.status, reason: f.reason ?? h.reason });
  }
  // gate writes the merged review back, so a second gate run with the same
  // eval must not add the evaluator's findings again
  const same = (x, a) =>
    x.source === "evaluator" && x.t === a.t && x.scene === a.scene && x.problem === a.problem;
  for (const a of ev.add ?? [])
    if (!out.findings.some((x) => same(x, a)))
      out.findings.push({
        id: `e${out.findings.length + 1}`,
        source: "evaluator",
        status: "open",
        ...a,
      });
  return out;
}

// ---- severity (rubric.md "Severity") ---------------------------------------------

// Fixed in code, never downgradable, never acceptable: these block delivery.
export const P0_KINDS = new Set([
  "clipped-text", // clipped or overflowing text
  "off-frame", // content off frame
  "factual", // a factual error
  "off-model", // an off-model mascot or character
  "black-frame", // black frames
  "frozen-frame", // the video freezes (repeated frames the composition did not ask for)
  "audio-dropout", // narration, music or effects drop out
  "format", // wrong resolution or frame rate
]);
// holds and slides: P1 anywhere in the hook or a chapter opening
export const HOLD_KINDS = new Set(["hold", "static", "ambient-hold", "rigid-slide"]);
export const SEV = {
  hook: 30, // s from the start that count double
  opening: 5, // s after a chapter start that count double
  long: 3, // any finding over this many seconds is P1
  short: 2, // weighted seconds under which a mid-chapter finding is P2
  cap: 0.02, // P2 findings may total this share of the runtime; above it all are P1
};

/**
 * The kind of an evaluator finding written without one, read from its text,
 * for the P0 kinds only (so a reviewer cannot downgrade clipped text or an
 * off-model character by leaving the kind out), plus a stated duration
 * ("holds one pose for about four seconds"). Conservative: no match, no kind.
 */
const WORDNUM = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
};
export function inferKind(problem = "") {
  const p = String(problem);
  if (/\boff[- ]model\b/i.test(p)) return "off-model";
  if (/\b(?:out of|off) (?:the )?frame\b|\bleaves the frame\b/i.test(p)) return "off-frame";
  if (
    /\b(?:clipped|cut off|truncated|cropped|run(?:s)? off (?:the )?(?:right |left |top |bottom )?edge|overflow(?:s|ing)?)\b/i.test(
      p,
    ) &&
    /\b(?:labels?|text|titles?|captions?|words?|letters?|reads)\b/i.test(p)
  )
    return "clipped-text";
  if (
    /\b(?:narration|narrator|voice-?over) says\b[^.]*\b(?:while|but|whereas)\b[^.]*\b(?:caption|label|on-screen|card|graphic)\b/i.test(
      p,
    ) ||
    /\bfactual(?:ly)? (?:error|wrong|incorrect)\b/i.test(p)
  )
    return "factual";
  return null;
}
export function statedSeconds(problem = "") {
  const n = "(\\d+(?:\\.\\d+)?|one|two|three|four|five|six|seven|eight|nine|ten)";
  const m =
    String(problem).match(new RegExp(`\\b${n}\\s*seconds?\\b`, "i")) ??
    String(problem).match(new RegExp(`\\bfor\\s+(?:about\\s+)?${n}\\s*s\\b`, "i"));
  if (!m) return null;
  const v = WORDNUM[m[1].toLowerCase()] ?? Number(m[1]);
  return v > 0 && v < 60 ? v : null;
}

/** Seconds a finding covers: its span, or the measured span it was made from. */
export function findingSpan(f, measured = {}) {
  if (Array.isArray(f.span) && f.span.length === 2) return f.span;
  if (Number.isFinite(f.duration) && Number.isFinite(f.t)) return [f.t, f.t + f.duration];
  const list = {
    static: measured.holds,
    hold: measured.holds,
    "ambient-hold": measured.ambientHolds,
    "camera-only": measured.cameraOnly,
    "rigid-slide": measured.rigidSlides,
  }[f.kind];
  const hit = (list ?? []).find(([t0]) => Math.abs(t0 - f.t) < 1e-6);
  if (hit) return hit;
  // a mostly-static unit: the still share of the unit
  const u =
    f.kind === "static" && (measured.units ?? []).find((x) => x.id === f.scene && x.start === f.t);
  if (u) return [u.start, u.start + u.stillShare * (u.end - u.start)];
  return null;
}

/**
 * Severity from evidence: duration, share of frame area (`area`, 0-1),
 * salience (`salience: "background"`), position (the hook and chapter
 * openings count double) and accumulation (repeats of one kind in one scene).
 * Returns the findings with `level` (P0, P1, P2), `seconds`, `weight` and
 * `why`, plus the P2 cap result. `strict` makes every open finding P1 or P0.
 */
export function classify(
  findings,
  { measured = {}, duration = 0, chapters = [], strict = false } = {},
) {
  const seen = new Map();
  const out = findings.map((f0) => {
    // a finding without a kind (usually the evaluator's): P0 kinds and a
    // stated duration are read from its text, so they cannot be skipped
    const kindRead = f0.kind ? null : inferKind(f0.problem);
    const said = f0.span || Number.isFinite(f0.duration) ? null : statedSeconds(f0.problem);
    const f = {
      ...f0,
      ...(kindRead ? { kind: kindRead } : {}),
      ...(said != null && Number.isFinite(f0.t) ? { duration: said } : {}),
    };
    const span = findingSpan(f, measured);
    const d = span ? +(span[1] - span[0]).toFixed(2) : null;
    const t = span ? span[0] : f.t;
    // accumulation counts repeats of one measured kind; evaluator findings
    // without a kind are separate issues, not repeats of each other
    const key = f.kind ? `${f.kind}|${f.scene ?? ""}` : null;
    const k = key ? (seen.get(key) ?? 0) + 1 : 1;
    if (key) seen.set(key, k);
    const hook = Number.isFinite(t) && t < SEV.hook;
    const opening = Number.isFinite(t) && chapters.some((c) => t >= c && t < c + SEV.opening);
    // camera-only still moves (the camera), so it weighs half a dead hold
    const salience = f.salience === "background" || f.kind === "camera-only" ? 0.5 : 1;
    const area = Number.isFinite(f.area) ? 0.5 + 0.5 * Math.min(1, f.area / 0.25) : 1;
    const acc = 1 + 0.5 * (k - 1);
    const weight =
      d != null ? +(d * salience * area * acc * (hook || opening ? 2 : 1)).toFixed(2) : null;
    const why = [];
    let level;
    if (P0_KINDS.has(f.kind) || f.severity === "P0") {
      level = "P0";
      why.push(
        P0_KINDS.has(f.kind)
          ? `${f.kind} is always P0${kindRead ? " (read from the finding's text)" : ""}`
          : "measured P0",
      );
    } else if (strict) {
      level = "P1";
      why.push("VP_QC_GATE=strict");
    } else if (HOLD_KINDS.has(f.kind) && (hook || opening)) {
      level = "P1";
      why.push(hook ? `in the first ${SEV.hook} s` : "in a chapter opening");
    } else if (d != null && d > SEV.long) {
      level = "P1";
      why.push(`${d} s is over ${SEV.long} s`);
    } else if (k >= 3) {
      level = "P1";
      why.push(`${k} ${f.kind} findings in ${f.scene ?? "the film"}`);
    } else if (d != null && weight / (hook || opening ? 2 : 1) >= SEV.short) {
      level = "P1";
      why.push(`${weight} weighted s is not short`);
    } else if (d == null) {
      level = f.severity === "P2" ? "P2" : "P1";
      why.push("no duration: keeps its severity");
    } else {
      level = "P2";
      why.push(`short (${d} s) mid-chapter`);
    }
    return { ...f, level, seconds: d, weight, why: why.join("; ") };
  });
  const open = (f) => f.status === "open";
  const p2 = out.filter((f) => f.level === "P2" && open(f));
  const p2Seconds = +p2.reduce((a, f) => a + (f.seconds ?? 0), 0).toFixed(2);
  const cap = duration ? +(SEV.cap * duration).toFixed(2) : null;
  const overCap = cap != null && p2Seconds > cap;
  if (overCap)
    for (const f of p2) {
      f.level = "P1";
      f.why += `; P2 total ${p2Seconds} s is over the ${cap} s cap (${SEV.cap * 100}% of runtime)`;
    }
  return { findings: out, p2Seconds, cap, overCap };
}

// ---- project checks folded into the gate (Production v2) ---------------------------

/**
 * Findings from the project-level checks that live in their own tools:
 * footage.mjs checkLedger (P0: a used photo or clip without a licence row),
 * reuse-check.mjs (P1: hand-built work a helper or block already provides)
 * and similar.mjs (P1: near-repeat scenes). Each keeps its own switch
 * (VP_LEDGER_CHECK, VP_REUSE_CHECK, VP_SIMILAR_CHECK); VP_QC_GATE=legacy
 * skips all three.
 */
export async function projectFindings(project, video, { env = process.env } = {}) {
  if (String(env.VP_QC_GATE ?? "") === "legacy") return { findings: [], checks: {} };
  const imp = (rel) => import(pathToFileURL(path.join(HERE, rel)).href);
  const out = [];
  const checks = {};
  const tag = (src, list) =>
    list
      .filter((f) => f.severity !== "note")
      .map((f, i) => ({ status: "open", ...f, id: `${src}${i + 1}`, source: f.source ?? src }));
  const L = await imp("../visual-director/footage.mjs");
  const led = L.checkLedger(project, { env });
  checks.ledger = {
    checked: led.checked,
    missing: led.missing.length,
    changed: led.changed.length,
  };
  if (led.gated) out.push(...tag("ledger", led.findings));
  const R = await imp("reuse-check.mjs");
  const ru = R.check(project);
  checks.reuse = { mode: ru.mode, p1: ru.p1 };
  out.push(...tag("reuse", ru.findings));
  const S = await imp("similar.mjs");
  const scenes = fs.existsSync(path.join(project, "index.html"))
    ? S.scenesFromProject(project)
    : [];
  const planFile = path.join(project, "production", "scenes.json");
  if (fs.existsSync(planFile)) {
    const pj = JSON.parse(fs.readFileSync(planFile, "utf8"));
    const motif = new Map((Array.isArray(pj) ? pj : (pj.scenes ?? [])).map((x) => [x.id, x.motif]));
    for (const x of scenes) if (motif.get(x.id)) x.motif = motif.get(x.id);
  }
  if (video && fs.existsSync(video) && scenes.length > 1) {
    const si = S.analyze(video, scenes);
    checks.similar = { mode: si.mode, closest: si.pairs?.[0] ?? null };
    out.push(...tag("sim", si.findings));
  }
  return { findings: out, checks };
}

// ---- gate -------------------------------------------------------------------

/**
 * Chapter starts (s): --chapters 0,95,210, else from scenes.json. A scene
 * opens a chapter when it has `chapter: true`, or when its `chapter` name
 * differs from the scene before it (plans that label every scene with its
 * chapter, like E01's). The time is the scene's position on the master
 * timeline when index.html mounts it, because plan starts go stale once the
 * narration is timed; the plan start is the fallback.
 */
export function chapterStarts(spec, project) {
  if (typeof spec === "string") return spec.split(",").map(Number).filter(Number.isFinite);
  const f = project && path.join(project, "production", "scenes.json");
  if (!f || !fs.existsSync(f)) return [];
  const j = JSON.parse(fs.readFileSync(f, "utf8"));
  const plan = Array.isArray(j) ? j : (j.scenes ?? []);
  const opens = [];
  let prev;
  for (const x of plan) {
    const c = x.chapter;
    if (c === true || (c != null && c !== false && c !== "" && c !== prev)) opens.push(x);
    if (c !== true) prev = c;
  }
  const starts = opens.map((x) => {
    try {
      return locateScene(project, x.id).start;
    } catch {
      return x.start;
    }
  });
  return [...new Set(starts.filter(Number.isFinite))].sort((a, b) => a - b);
}

export function gate(
  reviewFile,
  {
    min = 3,
    hookMin = 4,
    meanMin = 3.5,
    evalFile,
    chapters = [],
    mode = process.env.VP_QC_GATE,
    extra = [],
  } = {},
) {
  let rv = JSON.parse(fs.readFileSync(reviewFile, "utf8"));
  if (evalFile) {
    rv = mergeEval(rv, JSON.parse(fs.readFileSync(evalFile, "utf8")));
    fs.writeFileSync(reviewFile, `${JSON.stringify(rv, null, 2)}\n`);
  }
  // project-level checks (licence ledger, reuse, similarity):
  // gated with the review's own findings, never written into review.json
  if (extra.length) rv = { ...rv, findings: [...(rv.findings ?? []), ...extra] };
  const problems = [];
  if (!fs.existsSync(rv.video)) problems.push(`video missing: ${rv.video}`);
  else if (sha256(rv.video) !== rv.videoSha256)
    problems.push("the video changed since it was analyzed: run analyze again");
  if (!rv.evaluator) problems.push("no evaluator recorded (who looked at the frames)");
  const done = (f) =>
    f.status === "fixed" ||
    ((f.status === "accepted" || f.status === "false-positive") && Boolean(f.reason));
  const sev = classify(rv.findings ?? [], {
    measured: rv.measured,
    duration: rv.technical?.duration ?? 0,
    chapters,
    strict: mode === "strict",
  });
  // A rigid slide caps animation and character at 2 (analyze). Under the
  // severity gate that cap follows the slides' severity: when every rigid
  // slide is P2 (short, mid-chapter, inside the P2 budget) the cap is waived
  // and the slides stay as notes; one blocking slide keeps it.
  const slideBlocks = sev.findings.some(
    (f) => f.kind === "rigid-slide" && f.level !== "P2" && !done(f),
  );
  const capsWaived = [];
  const waived = (id) =>
    mode !== "legacy" &&
    mode !== "strict" &&
    !sev.overCap &&
    !slideBlocks &&
    /rigid/i.test(rv.caps?.[id]?.why ?? "");
  const scores = {};
  for (const d of rv.dimensions) {
    if (rv.caps?.[d.id] && waived(d.id)) capsWaived.push({ dim: d.id, ...rv.caps[d.id] });
    const capV = waived(d.id) ? 5 : (rv.caps?.[d.id]?.cap ?? 5);
    if (d.score === "unverified" || d.score === "n/a") {
      if (MUST_VERIFY.includes(d.id))
        problems.push(`${d.id} can always be inspected from the frames: score it`);
      if (!d.notes) problems.push(`${d.id} is ${d.score} without a reason`);
      scores[d.id] = d.score;
      continue;
    }
    if (!Number.isInteger(d.score) || d.score < 0 || d.score > 5) {
      problems.push(`${d.id}: score must be 0-5, "unverified" or "n/a"`);
      continue;
    }
    scores[d.id] = d.score;
    if (d.score > capV)
      problems.push(`${d.id}: ${d.score} is over the measured cap ${capV} (${rv.caps[d.id].why})`);
    const ev = (d.evidence ?? []).filter((e) => (Number.isFinite(e.t) || e.file) && e.note);
    if (ev.length < 1) problems.push(`${d.id}: a score needs evidence ({t or file, note})`);
    if (d.score >= 4 && ev.length < 2)
      problems.push(`${d.id}: ${d.score} needs two pieces of evidence with timestamps`);
    if (d.score < min) problems.push(`${d.id}: ${d.score} is under ${min}`);
  }
  if (Number.isInteger(scores.hook) && scores.hook < hookMin)
    problems.push(`hook ${scores.hook} is under ${hookMin}`);
  const nums = Object.values(scores).filter(Number.isInteger);
  const mean = nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : 0;
  if (mean < meanMin) problems.push(`mean ${mean.toFixed(2)} is under ${meanMin}`);
  if (mode === "legacy") {
    // the gate before severity levels: open P2 allowed, everything else blocks
    for (const f of rv.findings ?? []) {
      if (f.severity === "P2" && f.status === "open") continue;
      if (!done(f))
        problems.push(
          `finding ${f.id} (${f.severity}${f.t != null ? ` at ${f.t}s` : ""}) is ${f.status}: ${f.problem}`,
        );
      if (f.severity === "P0" && f.status === "accepted")
        problems.push(`finding ${f.id} is P0 and cannot be accepted`);
    }
  }
  const item = (f) => ({
    id: f.id,
    t: f.t ?? null,
    scene: f.scene ?? null,
    kind: f.kind ?? null,
    seconds: f.seconds,
    weight: f.weight,
    status: f.status,
    problem: f.problem,
    fix: f.fix ?? null,
    why: f.why,
  });
  const lists = { p0: [], p1: [], p2: [] };
  for (const f of sev.findings) {
    if (f.status === "fixed" || (f.status === "false-positive" && f.reason)) continue;
    lists[f.level.toLowerCase()].push(item(f));
    if (mode === "legacy") continue;
    if (f.level === "P0" && f.status === "accepted")
      problems.push(`finding ${f.id} is P0 (${f.why}) and cannot be accepted`);
    else if (f.level !== "P2" && !done(f))
      problems.push(
        `finding ${f.id} (${f.level}${f.t != null ? ` at ${f.t}s` : ""}, ${f.why}) is ${f.status}: ${f.problem}`,
      );
  }
  for (const d of rv.dimensions)
    if (Number.isInteger(d.score) && d.score < min)
      lists.p1.push({
        id: d.id,
        kind: "score",
        problem: `${d.id} scored ${d.score}`,
        why: `creative score under ${min}`,
      });
  const blocking = (f) =>
    f.status === "open" && (mode === "legacy" ? f.severity !== "P2" : f.level !== "P2");
  const repair = [
    ...new Set(
      sev.findings
        .filter((f) => blocking(f) && f.scene)
        .map((f) => f.scene)
        .concat(
          rv.dimensions.flatMap((d) =>
            Number.isInteger(d.score) && d.score < min ? (d.scenes ?? []) : [],
          ),
        ),
    ),
  ];
  const notes = sev.findings.some((f) => f.status === "open" && f.level === "P2");
  const verdict = problems.length ? "FAIL" : notes ? "PASS-WITH-NOTES" : "PASS";
  return {
    pass: verdict !== "FAIL",
    verdict,
    mode: mode === "strict" || mode === "legacy" ? mode : "severity",
    ...lists,
    p2Seconds: sev.p2Seconds,
    p2Cap: sev.cap,
    p2OverCap: sev.overCap,
    capsWaived,
    problems,
    repair,
    scores,
    mean: +mean.toFixed(2),
    video: rv.video,
    videoSha256: rv.videoSha256,
    at: new Date().toISOString(),
  };
}

// ---- splice and compare -------------------------------------------------------

function videoStream(file) {
  const r = run("ffprobe", [
    "-v",
    "error",
    "-select_streams",
    "v:0",
    "-show_entries",
    "stream=codec_name,has_b_frames,extradata",
    "-show_data",
    "-of",
    "json",
    file,
  ]);
  const st = JSON.parse(r.stdout.toString()).streams?.[0] ?? {};
  return {
    codec: st.codec_name,
    bframes: Number(st.has_b_frames ?? 1),
    extradata: st.extradata ?? "",
  };
}

/** Frame indices of the keyframes (decode order = display order without B-frames). */
export function keyframes(file) {
  const r = run("ffprobe", [
    "-v",
    "error",
    "-select_streams",
    "v:0",
    "-show_entries",
    "packet=pts_time,flags",
    "-of",
    "csv=p=0",
    file,
  ]);
  const out = [];
  r.stdout
    .toString()
    .trim()
    .split("\n")
    .forEach((l, i) => {
      const [t, flags] = l.split(",");
      if (flags?.includes("K")) out.push({ i, t: Number(t) });
    });
  return out;
}

// the x264 settings hyperframes renders with (engine chunkEncoder/streamingEncoder)
const ENGINE_X264 = (preset, crf) => [
  "-c:v",
  "libx264",
  "-preset",
  preset,
  "-crf",
  String(crf),
  "-bf",
  "0",
  "-x264-params",
  preset === "ultrafast"
    ? "aq-mode=3:colorprim=bt709:transfer=bt709:colormatrix=bt709"
    : "aq-mode=3:aq-strength=0.8:deblock=1,1:colorprim=bt709:transfer=bt709:colormatrix=bt709",
  "-pix_fmt",
  "yuv420p",
];

/**
 * Encoder arguments whose output has exactly the base's parameter sets, so
 * re-encoded frames can sit between stream-copied ones in one H.264 stream.
 * Tries the engine's presets at the base's CRF (from its x264 SEI); null if
 * none matches.
 */
function matchEncoder(base, fps, extradata, dir) {
  const head = fs
    .readFileSync(base)
    .subarray(0, 1 << 20)
    .toString("latin1");
  const crf = head.match(/x264 - core.{0,2000}?\scrf=([\d.]+)/s)?.[1];
  if (!crf) return null;
  const probeFile = path.join(dir, "probe.mp4");
  for (const preset of ["medium", "ultrafast", "fast", "veryfast", "faster", "slow"]) {
    const args = [...ENGINE_X264(preset, Number(crf)), "-r", String(fps)];
    const r = run("ffmpeg", [
      "-v",
      "error",
      "-y",
      "-i",
      base,
      "-frames:v",
      "2",
      "-an",
      ...args,
      probeFile,
    ]);
    if (r.code === 0 && videoStream(probeFile).extradata === extradata) return args;
  }
  return null;
}

/**
 * Replace scenes of BASE with re-rendered segments (each rendered with
 * `hyperframes render --start S --end E`): segments = [{ file, at }]. Audio is
 * taken from BASE unchanged, so the mix is untouched. Streaming, never one filter graph
 * that trims BASE many times (that buffers frames until memory runs out):
 *
 * - "copy" (when BASE and every segment are B-frame-free H.264 with the same
 *   parameter sets, as hyperframes renders are): untouched frames are
 *   stream-copied, so they stay bit-identical; only the frames between the end
 *   of a segment and BASE's next keyframe are re-encoded, with encoder
 *   settings proven to give the same parameter sets; then one concat, no
 *   re-encode.
 * - "overlay" (any other input): one decode of each input, each segment
 *   overlaid at its time (eof_action=pass), one encode at CRF 12.
 *
 * CQC_SPLICE=reencode forces "overlay"; CQC_SPLICE=legacy the old single
 * filter graph.
 */
export function splice(base, segments, out, { mode = process.env.CQC_SPLICE } = {}) {
  const b = probe(base);
  const fps = b.fps;
  const total = b.frames || Math.round(b.duration * fps);
  const segs = segments
    .map((sg) => {
      const s = probe(sg.file);
      if (b.width !== s.width || b.height !== s.height)
        throw new Error(`${sg.file}: size ${s.width}x${s.height}, base ${b.width}x${b.height}`);
      if (Math.abs(b.fps - s.fps) > 0.01)
        throw new Error(`${sg.file}: ${s.fps} fps, base ${b.fps}`);
      const f0 = Math.round(sg.at * fps);
      const n = s.frames || Math.round(s.duration * fps);
      return { file: sg.file, f0, f1: f0 + n, n };
    })
    .sort((x, y) => x.f0 - y.f0);
  segs.forEach((sg, k) => {
    if (sg.f1 > total) throw new Error(`${sg.file} runs past the end (${sg.f1} > ${total} frames)`);
    if (k && sg.f0 < segs[k - 1].f1) throw new Error(`${sg.file} overlaps ${segs[k - 1].file}`);
  });
  let method;
  let detail = {};
  if (mode === "legacy") {
    spliceGraph(base, b, segs, total, out);
    method = "legacy";
  } else {
    const work = fs.mkdtempSync(path.join(path.dirname(path.resolve(out)), ".splice-"));
    try {
      const copy = mode !== "reencode" && spliceCopy(base, b, segs, total, out, work);
      if (copy) {
        method = "copy";
        detail = copy;
      } else {
        spliceOverlay(base, b, segs, out);
        method = "overlay";
      }
    } finally {
      fs.rmSync(work, { recursive: true, force: true });
    }
  }
  const o = probe(out);
  if (o.frames && o.frames !== total)
    throw new Error(`splice wrote ${o.frames} frames, expected ${total}`);
  return {
    out,
    frames: o.frames,
    expected: total,
    method,
    ...detail,
    replaced: segs.map((sg) => ({
      file: sg.file,
      seconds: [+(sg.f0 / fps).toFixed(3), +(sg.f1 / fps).toFixed(3)],
    })),
  };
}

function spliceCopy(base, b, segs, total, out, work) {
  const bs = videoStream(base);
  if (bs.codec !== "h264" || bs.bframes !== 0 || !bs.extradata) return null;
  for (const sg of segs) {
    const ss = videoStream(sg.file);
    if (ss.codec !== "h264" || ss.bframes !== 0 || ss.extradata !== bs.extradata) return null;
  }
  const keys = keyframes(base);
  const keyAt = new Map(keys.map((k) => [k.i, k.t]));
  const enc = segs.some((sg) => sg.f1 < total && !keyAt.has(sg.f1))
    ? matchEncoder(base, b.fps, bs.extradata, work)
    : [];
  if (!enc) return null;
  const pieces = [];
  let reencoded = 0;
  let copied = 0;
  const piece = (args, frames) => {
    const f = path.join(work, `p${String(pieces.length).padStart(4, "0")}.mp4`);
    const r = run("ffmpeg", ["-v", "error", "-y", ...args, "-frames:v", String(frames), "-an", f]);
    if (r.code !== 0) throw new Error(`splice piece: ${r.stderr}`);
    pieces.push(f);
    return f;
  };
  const copyBase = (k, e) => {
    piece(["-ss", String(keyAt.get(k)), "-i", base, "-map", "0:v:0", "-c", "copy"], e - k);
    copied += e - k;
  };
  const untouched = (u0, u1) => {
    if (u1 <= u0) return;
    if (keyAt.has(u0)) return copyBase(u0, u1);
    const k = keys.find((x) => x.i > u0)?.i ?? total;
    const e = Math.min(k, u1);
    // frames after a replaced scene, up to BASE's next keyframe, referenced the old frames
    const f = piece(["-ss", (u0 / b.fps).toFixed(6), "-i", base, "-map", "0:v:0", ...enc], e - u0);
    if (videoStream(f).extradata !== bs.extradata)
      throw new Error("re-encoded frames changed the parameter sets");
    reencoded += e - u0;
    if (e < u1) copyBase(e, u1);
  };
  let cur = 0;
  for (const sg of segs) {
    untouched(cur, sg.f0);
    piece(["-i", sg.file, "-map", "0:v:0", "-c", "copy"], sg.n);
    cur = sg.f1;
  }
  untouched(cur, total);
  const list = path.join(work, "list.txt");
  fs.writeFileSync(list, pieces.map((f) => `file '${f}'`).join("\n"));
  const args = ["-v", "error", "-y", "-f", "concat", "-safe", "0", "-i", list];
  if (b.audio) args.push("-i", base, "-map", "0:v", "-map", "1:a", "-c", "copy");
  else args.push("-map", "0:v", "-c", "copy");
  args.push("-movflags", "+faststart", out);
  const r = run("ffmpeg", args);
  if (r.code !== 0) throw new Error(`splice concat: ${r.stderr}`);
  return { copiedFrames: copied, reencodedFrames: reencoded };
}

function spliceOverlay(base, b, segs, out) {
  const inputs = ["-i", base];
  const fc = [];
  let last = "0:v";
  segs.forEach((sg, k) => {
    inputs.push("-itsoffset", (sg.f0 / b.fps).toFixed(6), "-i", sg.file);
    fc.push(`[${last}][${k + 1}:v]overlay=eof_action=pass:repeatlast=0[o${k}]`);
    last = `o${k}`;
  });
  const args = ["-v", "error", "-y", ...inputs];
  if (fc.length) args.push("-filter_complex", fc.join(";"), "-map", `[${last}]`);
  else args.push("-map", "0:v");
  if (b.audio) args.push("-map", "0:a", "-c:a", "copy");
  args.push(
    "-c:v",
    "libx264",
    "-crf",
    "12",
    "-preset",
    "medium",
    "-pix_fmt",
    "yuv420p",
    "-r",
    String(b.fps),
    "-movflags",
    "+faststart",
    out,
  );
  const r = run("ffmpeg", args);
  if (r.code !== 0) throw new Error(`splice: ${r.stderr}`);
}

// the original single filter graph (CQC_SPLICE=legacy): trims BASE once per
// piece, which makes ffmpeg buffer frames; kept only as the rollback
function spliceGraph(base, b, segs, total, out) {
  const fps = b.fps;
  const parts = [];
  const fc = [];
  let cur = 0;
  segs.forEach((sg, k) => {
    if (sg.f0 > cur) {
      fc.push(`[0:v]trim=start_frame=${cur}:end_frame=${sg.f0},setpts=PTS-STARTPTS[k${k}]`);
      parts.push(`[k${k}]`);
    }
    fc.push(`[${k + 1}:v]trim=start_frame=0:end_frame=${sg.n},setpts=PTS-STARTPTS[s${k}]`);
    parts.push(`[s${k}]`);
    cur = sg.f1;
  });
  if (cur < total) {
    fc.push(`[0:v]trim=start_frame=${cur},setpts=PTS-STARTPTS[tail]`);
    parts.push("[tail]");
  }
  const filter = `${fc.join(";")};${parts.join("")}concat=n=${parts.length}:v=1:a=0[v]`;
  const args = [
    "-v",
    "error",
    "-y",
    "-i",
    base,
    ...segs.flatMap((sg) => ["-i", sg.file]),
    "-filter_complex",
    filter,
    "-map",
    "[v]",
  ];
  if (b.audio) args.push("-map", "0:a", "-c:a", "copy");
  args.push(
    "-c:v",
    "libx264",
    "-crf",
    "12",
    "-preset",
    "medium",
    "-pix_fmt",
    "yuv420p",
    "-r",
    String(fps),
    "-movflags",
    "+faststart",
    out,
  );
  const r = run("ffmpeg", args);
  if (r.code !== 0) throw new Error(`splice: ${r.stderr}`);
}

/** Per-frame PSNR of B against A, summarised over ranges ("0-3,6-9" in s). */
export function compare(a, b, ranges) {
  const fps = probe(a).fps;
  const r = run("ffmpeg", [
    "-v",
    "error",
    "-i",
    a,
    "-i",
    b,
    "-lavfi",
    "[0:v][1:v]psnr=stats_file=-",
    "-f",
    "null",
    "-",
  ]);
  const lines = r.stdout.toString().trim().split("\n").filter(Boolean);
  const psnr = lines.map((l) => {
    const m = l.match(/psnr_avg:(inf|[\d.]+)/);
    return m ? (m[1] === "inf" ? 99 : Number(m[1])) : 0;
  });
  const rs = (ranges ?? `0-${psnr.length / fps}`).split(",").map((x) => x.split("-").map(Number));
  return rs.map(([t0, t1]) => {
    const seg = psnr.slice(Math.round(t0 * fps), Math.round(t1 * fps));
    return {
      range: [t0, t1],
      frames: seg.length,
      minPsnr: seg.length ? +Math.min(...seg).toFixed(2) : null,
      meanPsnr: seg.length ? +(seg.reduce((x, y) => x + y, 0) / seg.length).toFixed(2) : null,
      // PSNR is infinite (99 here) only for identical frames
      identical: seg.length > 0 && Math.min(...seg) === 99,
    };
  });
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

const USAGE = `cqc.mjs <command>
  analyze VIDEO --out DIR [--scenes F] [--words F] [--thumbnail PNG --thumb-text T [--thumb-max-words N]] [--research F] [--project DIR] [--fps 10]
          [--ranges 12-18,40-47]   measure only these ranges (+2 s each side) over the previous analyze in DIR
  gate REVIEW.json [--eval EVAL.json] [--project DIR] [--chapters 0,95] [--min 3] [--hook-min 4]
                                                                  P0/P1/P2 and PASS, PASS-WITH-NOTES or FAIL (exit 1)
  scene PROJECT ID [--fps 10] [--source render|snapshot] [--video FILE] [--accept "reason"] [--no-framing]
                                                                  pre-render scene QC: exit 1 unless the scene passes
  splice BASE SEG@SECONDS [SEG@SECONDS ...] --out OUT              replace re-rendered scenes, keep the rest
  compare A B [--ranges 0-3,6-9]                                  per-range PSNR (unchanged frames stay high)`;

export async function main(argv) {
  const [cmd, ...rest] = argv;
  const { flags, pos } = parse(rest);
  const out = (o) => console.log(JSON.stringify(o, null, 2));
  switch (cmd) {
    case "analyze": {
      if (!pos[0]) break;
      const { out: dir, review } = analyze(pos[0], {
        out: flags.out,
        scenes: flags.scenes,
        words: flags.words,
        thumbnail: flags.thumbnail,
        thumbText: flags["thumb-text"],
        thumbMaxWords: flags["thumb-max-words"],
        research: flags.research,
        project: flags.project,
        fps: flags.fps,
        ranges: flags.ranges,
      });
      console.log(`review template: ${path.join(dir, "review.json")}`);
      console.log(
        `sheets: ${[review.sheets.contact, review.sheets.hook, ...review.sheets.motion.map((m) => m.file)].filter(Boolean).join(", ")}`,
      );
      console.log(`measured findings: ${review.findings.length}`);
      for (const f of review.findings)
        console.log(`  ${f.severity} ${f.t ?? "-"}s ${f.scene ?? ""} ${f.problem}`);
      console.log(
        `caps: ${
          Object.entries(review.caps)
            .map(([k, v]) => `${k}<=${v.cap}`)
            .join(", ") || "none"
        }`,
      );
      console.log(`unverified: ${Object.keys(review.unverified).join(", ") || "none"}`);
      return EXIT.ok;
    }
    case "gate": {
      if (!pos[0]) break;
      const pc = flags.project
        ? await projectFindings(flags.project, JSON.parse(fs.readFileSync(pos[0], "utf8")).video)
        : { findings: [], checks: {} };
      const r = gate(pos[0], {
        min: Number(flags.min ?? 3),
        hookMin: Number(flags["hook-min"] ?? 4),
        evalFile: flags.eval,
        chapters: chapterStarts(flags.chapters, flags.project),
        extra: pc.findings,
      });
      if (flags.project) r.projectChecks = pc.checks;
      if (flags.project) {
        // deliberate held beats accepted at scene QC, for the final reviewer
        const sd = path.join(flags.project, "production", "qc", "scenes");
        r.sceneAccepts = fs.existsSync(sd)
          ? fs
              .readdirSync(sd)
              .filter((f) => f.endsWith(".json"))
              .map((f) => JSON.parse(fs.readFileSync(path.join(sd, f), "utf8")))
              .filter((q) => q.accept)
              .map((q) => ({
                scene: q.scene,
                reason: q.accept,
                kinds: [
                  ...new Set(q.findings.filter((x) => x.status === "accepted").map((x) => x.kind)),
                ],
              }))
          : [];
        const dir = path.join(flags.project, "production", "qc");
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, "gate.json"), `${JSON.stringify(r, null, 2)}\n`);
        if (r.repair.length) {
          const P = await import(
            pathToFileURL(path.join(HERE, "..", "video-production", "production.mjs")).href
          );
          for (const id of r.repair) {
            try {
              P.scene(flags.project, id, "failed", [], "creative QC: see production/qc/gate.json");
            } catch (e) {
              console.error(`could not mark ${id}: ${e.message}`);
            }
          }
        }
      }
      out(r);
      return r.pass ? EXIT.ok : EXIT.fail;
    }
    case "scene": {
      if (!pos[1]) break;
      const r = sceneQc(pos[0], pos[1], {
        fps: flags.fps,
        source: flags.source,
        video: flags.video,
        accept: flags.accept,
        framing: !flags["no-framing"],
        keep: Boolean(flags.keep),
      });
      try {
        const P = await import(
          pathToFileURL(path.join(HERE, "..", "video-production", "production.mjs")).href
        );
        P.logEvent(pos[0], {
          stage: "scenes",
          scene: pos[1],
          event: "scene-qc",
          ms: r.ms.total,
          why: `${r.verdict} (${r.source})`,
        });
      } catch {}
      const { measured, framing, ...short } = r;
      out({ ...short, measured, framing: { ran: framing.ran, findings: framing.findings.length } });
      return r.pass ? EXIT.ok : EXIT.fail;
    }
    case "splice": {
      if (!pos[1] || !flags.out) break;
      const segs = pos.slice(1).map((x) => {
        const m = x.match(/^(.*)@([\d.]+)$/);
        if (!m) throw new Error(`segment "${x}" must be FILE@SECONDS`);
        return { file: m[1], at: Number(m[2]) };
      });
      out(splice(pos[0], segs, flags.out));
      return EXIT.ok;
    }
    case "compare": {
      if (!pos[1]) break;
      out(compare(pos[0], pos[1], flags.ranges));
      return EXIT.ok;
    }
  }
  console.log(USAGE);
  return EXIT.usage;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main(process.argv.slice(2))
    .then((c) => (process.exitCode = c))
    .catch((e) => {
      console.error(`cqc: ${e.message}`);
      process.exitCode = EXIT.usage;
    });
}
