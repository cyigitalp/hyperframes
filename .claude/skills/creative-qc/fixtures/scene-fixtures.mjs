// Synthetic scene fixtures for `cqc scene`, generated on demand (no binaries
// in git). Each is a 5.2 s, 30 fps, 480x270 film: a performing neighbour
// 0-1.2 s, the scene under test 1.2-4 s, a performing neighbour 4-5.2 s.
// `expect` is the verdict the scene measures and the gate's severity rules
// (rubric.md) must give: the scene sits in the hook, so a hold or a slide is
// P1; a 2.7 s camera-only move is P2, a note.
import { spawnSync } from "node:child_process";

export const W = 480;
export const H = 270;
export const FPS = 30;
export const DUR = 5.2;
export const SCENE = { id: "fx", start: 1.2, end: 4 };

export const SCENE_FIXTURES = [
  { kind: "frozen", expect: { pass: false, kinds: ["hold"] } },
  { kind: "rigid-slide", expect: { pass: false, kinds: ["rigid-slide"] } },
  { kind: "slow-pan-blur", expect: { pass: true, kinds: ["camera-only"] } },
  { kind: "particles", expect: { pass: false, kinds: ["ambient-hold"] } },
];

// deterministic PRNG (mulberry32)
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// a textured still plate (value noise, `soft` = blur radius in cells)
function plate(seed, cell, w = W, h = H) {
  const r = rng(seed);
  const gw = Math.ceil(w / cell) + 2;
  const gh = Math.ceil(h / cell) + 2;
  const g = Array.from({ length: gw * gh }, () => r());
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const fx = x / cell;
      const fy = y / cell;
      const x0 = Math.floor(fx);
      const y0 = Math.floor(fy);
      const tx = fx - x0;
      const ty = fy - y0;
      const sx = tx * tx * (3 - 2 * tx);
      const sy = ty * ty * (3 - 2 * ty);
      const v =
        (g[y0 * gw + x0] * (1 - sx) + g[y0 * gw + x0 + 1] * sx) * (1 - sy) +
        (g[(y0 + 1) * gw + x0] * (1 - sx) + g[(y0 + 1) * gw + x0 + 1] * sx) * sy;
      out[y * w + x] = 40 + Math.round(v * 170);
    }
  return out;
}

const STILL = plate(7, 6);
const BLUR_W = W + 400;
const BLUR = plate(11, 70, BLUR_W, H);
const SPRITE = plate(3, 3, 80, 80);
const DOTS = (() => {
  const r = rng(5);
  return Array.from({ length: 160 }, () => ({
    x: r() * W,
    y: r() * H,
    vx: (r() - 0.5) * 30,
    vy: 10 + r() * 25,
  }));
})();

// two blobs that grow, shrink and cross: subject motion, never rigid
function perform(f, t) {
  f.set(STILL);
  for (const [k, cx, cy] of [
    [0, 120 + 200 * Math.sin(t * 1.7), 135 + 60 * Math.cos(t * 2.3)],
    [1, 360 - 180 * Math.sin(t * 1.3), 120 + 70 * Math.sin(t * 2.9)],
  ]) {
    const rx = 30 + 18 * Math.sin(t * (5 + k));
    const ry = 40 - 15 * Math.cos(t * (4 + k));
    for (let y = Math.max(0, Math.floor(cy - ry)); y < Math.min(H, cy + ry); y++)
      for (let x = Math.max(0, Math.floor(cx - rx)); x < Math.min(W, cx + rx); x++)
        if (((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 < 1) f[y * W + x] = 230 - k * 60;
  }
}

function sceneFrame(kind, f, t) {
  const u = t - SCENE.start;
  if (kind === "frozen") f.set(STILL);
  else if (kind === "rigid-slide") {
    f.set(STILL);
    const ox = Math.round(20 + u * 90);
    for (let y = 0; y < 80; y++)
      for (let x = 0; x < 80; x++)
        if (ox + x < W) f[(95 + y) * W + ox + x] = Math.min(255, SPRITE[y * 80 + x] + 60);
  } else if (kind === "slow-pan-blur") {
    // a slow push across a soft, out-of-focus plate (25 px/s at 480 wide)
    const ox = u * 25;
    const x0 = Math.floor(ox);
    const fx = ox - x0;
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++)
        f[y * W + x] = Math.round(
          BLUR[y * BLUR_W + x + x0] * (1 - fx) + BLUR[y * BLUR_W + x + x0 + 1] * fx,
        );
  } else if (kind === "particles") {
    // a still plate under a frame-wide drifting dust layer: nothing performs
    f.set(STILL);
    for (const d of DOTS) {
      const x = Math.round((((d.x + d.vx * u) % W) + W) % W);
      const y = Math.round((d.y + d.vy * u) % H);
      for (let dy = 0; dy < 2; dy++)
        for (let dx = 0; dx < 2; dx++) if (x + dx < W && y + dy < H) f[(y + dy) * W + x + dx] = 250;
    }
  }
}

/** Write the fixture film for `kind` to `file` (H.264, a few hundred KB). */
export function makeSceneFixture(kind, file) {
  const n = Math.round(DUR * FPS);
  const buf = Buffer.alloc(W * H * n);
  const f = new Uint8Array(W * H);
  for (let i = 0; i < n; i++) {
    const t = i / FPS;
    if (t >= SCENE.start - 1e-9 && t < SCENE.end - 1e-9) sceneFrame(kind, f, t);
    else perform(f, t);
    buf.set(f, i * W * H);
  }
  const r = spawnSync(
    "ffmpeg",
    [
      "-v",
      "error",
      "-y",
      "-f",
      "rawvideo",
      "-pix_fmt",
      "gray",
      "-s",
      `${W}x${H}`,
      "-r",
      String(FPS),
      "-i",
      "-",
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-crf",
      "16",
      "-pix_fmt",
      "yuv420p",
      file,
    ],
    { input: buf, maxBuffer: 1 << 26 },
  );
  if (r.status !== 0) throw new Error(`fixture ${kind}: ${r.stderr}`);
  return file;
}

/** The master timeline a fixture film stands for: index.html with one scene. */
// the master timeline claims a 10-minute film (the fixture video covers only
// the start), so the film's 2% P2 budget is a real film's, not 2% of DUR
export const FILM = 600;
export function fixtureIndexHtml() {
  const clip = (id, s, e) =>
    `<div id="${id}" data-composition-id="${id}" data-composition-src="compositions/${id}.html" data-start="${s}" data-duration="${+(e - s).toFixed(2)}" data-track-index="1"></div>`;
  return `<!doctype html>
<html><body>
<div id="root" data-composition-id="main" data-width="${W}" data-height="${H}" data-duration="${FILM}">
${clip("a", 0, SCENE.start)}
${clip(SCENE.id, SCENE.start, SCENE.end)}
${clip("b", SCENE.end, FILM)}
</div>
</body></html>
`;
}
