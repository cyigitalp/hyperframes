#!/usr/bin/env node
// images.mjs: the external AI image workflow for video-production. No
// dependencies (Node 18+). Library exports below; CLI at the bottom.
//
// The owner generates AI imagery in ChatGPT. From the scene plan
// (production/scenes.json: an `images` map, AI layers that name an `image`)
// this writes one manifest (production/image-manifest.md for the owner,
// .json for the tools), then validates and ingests the images that come back,
// matches them to their scenes and reports which scenes can be built. Scenes
// waiting for an image cannot be marked ok, the assets stage cannot finish and
// delivery is refused until every image is in (production.mjs). A missing
// image is never replaced by a generic illustration.

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import * as P from "./production.mjs";

const now = () => new Date().toISOString();
const sha = (b) => createHash("sha256").update(b).digest("hex");
export const MANIFEST_JSON = "production/image-manifest.json";
export const MANIFEST_MD = "production/image-manifest.md";
export const ASSET_DIR = "assets/ai";
const ID = /^[A-Z][A-Z0-9-]{1,31}$/;
const FILE = /^[A-Za-z0-9][A-Za-z0-9._-]*\.(png|jpe?g|webp)$/i;
const DEFAULT_MIN_LONG_EDGE = 1536;
const MAX_BYTES = 50 * 1024 * 1024;

// ---- image headers (PNG, JPEG, WebP) -------------------------------------------

/** Type, size and alpha from the file header; null when it is not an image we take. */
export function sniff(buf) {
  if (buf.length > 33 && buf.readUInt32BE(0) === 0x89504e47 && buf.readUInt32BE(4) === 0x0d0a1a0a) {
    if (buf.toString("ascii", 12, 16) !== "IHDR") return null;
    let alpha = buf[25] === 4 || buf[25] === 6;
    for (let o = 8; o + 8 <= buf.length; ) {
      const len = buf.readUInt32BE(o);
      const type = buf.toString("ascii", o + 4, o + 8);
      if (type === "tRNS") alpha = true;
      if (type === "IDAT" || type === "IEND") break;
      o += 12 + len;
    }
    const complete = buf.subarray(-12).toString("ascii", 4, 8) === "IEND";
    return {
      type: "png",
      ext: "png",
      width: buf.readUInt32BE(16),
      height: buf.readUInt32BE(20),
      alpha,
      complete,
    };
  }
  if (buf.length > 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    const complete = buf.subarray(-64).includes(Buffer.from([0xff, 0xd9]));
    for (let o = 2; o + 9 < buf.length; ) {
      if (buf[o] !== 0xff) {
        o++;
        continue;
      }
      const m = buf[o + 1];
      if (m === 0xff) {
        o++;
        continue;
      }
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) {
        o += 2;
        continue;
      }
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc)
        return {
          type: "jpeg",
          ext: "jpg",
          height: buf.readUInt16BE(o + 5),
          width: buf.readUInt16BE(o + 7),
          alpha: false,
          complete,
        };
      o += 2 + buf.readUInt16BE(o + 2);
    }
    return null;
  }
  if (
    buf.length >= 30 &&
    buf.toString("ascii", 0, 4) === "RIFF" &&
    buf.toString("ascii", 8, 12) === "WEBP"
  ) {
    const chunk = buf.toString("ascii", 12, 16);
    const complete = buf.readUInt32LE(4) + 8 <= buf.length;
    if (chunk === "VP8X")
      return {
        type: "webp",
        ext: "webp",
        width: 1 + buf.readUIntLE(24, 3),
        height: 1 + buf.readUIntLE(27, 3),
        alpha: (buf[20] & 0x10) !== 0,
        complete,
      };
    if (chunk === "VP8L") {
      const b = buf.readUInt32LE(21);
      return {
        type: "webp",
        ext: "webp",
        width: 1 + (b & 0x3fff),
        height: 1 + ((b >>> 14) & 0x3fff),
        alpha: ((b >>> 28) & 1) === 1,
        complete,
      };
    }
    if (chunk === "VP8 ")
      return {
        type: "webp",
        ext: "webp",
        width: buf.readUInt16LE(26) & 0x3fff,
        height: buf.readUInt16LE(28) & 0x3fff,
        alpha: false,
        complete,
      };
  }
  return null;
}

export function ratio(aspect) {
  const m = /^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/.exec(String(aspect ?? "").trim());
  return m && Number(m[2]) > 0 ? Number(m[1]) / Number(m[2]) : null;
}
const orientation = (r) => (r > 1.02 ? "landscape" : r < 0.98 ? "portrait" : "square");

/** Errors and warnings for an image against its manifest entry. */
export function validate(info, entry) {
  const errors = [];
  const warnings = [];
  if (!info) return { errors: ["not a PNG, JPEG or WebP image (convert it to PNG)"], warnings };
  if (!info.complete) errors.push(`${info.type} file is truncated: download it again`);
  const long = Math.max(info.width, info.height);
  const min = entry.minLongEdge ?? DEFAULT_MIN_LONG_EDGE;
  if (long < Math.min(min, 1024))
    errors.push(`${info.width}x${info.height} is too small (need ${min} px on the long edge)`);
  else if (long < min)
    warnings.push(
      `${info.width}x${info.height}: under the ${min} px asked for; camera moves will soften it`,
    );
  const want = ratio(entry.aspect);
  const got = info.width / info.height;
  if (want) {
    const off = got / want - 1;
    if (orientation(got) !== orientation(want))
      errors.push(
        `${orientation(got)} ${info.width}x${info.height}, but ${entry.aspect} ${orientation(want)} was asked for`,
      );
    else if (Math.abs(off) > 0.25)
      errors.push(`aspect ${got.toFixed(3)} is far from ${entry.aspect} (${want.toFixed(3)})`);
    else if (Math.abs(off) > 0.03)
      warnings.push(
        `aspect ${got.toFixed(3)} vs ${entry.aspect}: crop ${Math.round((off > 0 ? off / (1 + off) : -off) * 100)}% of the ${off > 0 ? "width" : "height"} to fit`,
      );
  }
  if (entry.transparent && !info.alpha)
    warnings.push("no transparency: cut the subject out with background-removal");
  return { errors, warnings };
}

// ---- manifest from the scene plan --------------------------------------------

const words = (t) =>
  new Set(
    String(t)
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length > 2),
  );
function jaccard(a, b) {
  const A = words(a);
  const B = words(b);
  let n = 0;
  for (const w of A) if (B.has(w)) n++;
  return n / (A.size + B.size - n || 1);
}
const slug = (t) =>
  String(t)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40);

function lookLine(look) {
  if (!look) return "";
  const parts = [];
  if (look.style) parts.push(look.style);
  if (look.palette?.length) parts.push(`palette ${look.palette.join(", ")}`);
  for (const k of ["texture", "light", "lens", "grade"]) if (look[k]) parts.push(`${k} ${look[k]}`);
  return parts.join("; ");
}

// ---- framing block (Phase 10, Production v2) -----------------------------------------
// Each image is asked for with the layout its scenes need: aspect, where the
// subject sits on a thirds grid, a clear area kept for annotations, camera
// height and the planned camera move. Explicit `framing` objects (on the image,
// the layer that uses it or the scene) are part of the spec; the move and
// height read from a scene's free-text `camera` only guide the prompt and never
// change the spec, so images already received for an older plan stay received.
// VP_TRACKS=serial leaves the framing block out (the old prompt, byte for byte).

const GRID = {
  "upper-left": "on the upper-left thirds intersection",
  "upper-right": "on the upper-right thirds intersection",
  "lower-left": "on the lower-left thirds intersection",
  "lower-right": "on the lower-right thirds intersection",
  left: "on the left third line, vertically centred",
  right: "on the right third line, vertically centred",
  center: "centred",
  top: "in the top third, horizontally centred",
  bottom: "in the bottom third, horizontally centred",
};
const AREA = {
  left: "the left third",
  right: "the right third",
  top: "the top third",
  bottom: "the bottom third",
  "upper-left": "the upper-left corner (top and left thirds)",
  "upper-right": "the upper-right corner (top and right thirds)",
  "lower-left": "the lower-left corner (bottom and left thirds)",
  "lower-right": "the lower-right corner (bottom and right thirds)",
  "left-half": "the left half",
  "right-half": "the right half",
};
const FRAMING_KEYS = ["subject", "clear", "height", "move"];
const key = (v) =>
  String(v ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, "-");
const firstSentence = (t) => {
  const s = String(t ?? "")
    .trim()
    .split(/(?<=[.;])\s/)[0]
    .replace(/[.;]$/, "");
  return s.length > 160 ? `${s.slice(0, 157)}...` : s;
};
export const tracksSerial = () => process.env.VP_TRACKS === "serial";

/** Move and height a scene's or layer's `camera` (string or object) implies. */
function cameraHints(camera) {
  if (!camera) return {};
  if (typeof camera === "string") return { move: firstSentence(camera) };
  return {
    move: camera.move ?? camera.motion ?? camera.type ?? "",
    height: camera.height ?? "",
  };
}

/** Resolve the framing for one image from its definition and its uses. */
export function resolveFraming(d, uses) {
  const explicit = {};
  const take = (f) => {
    if (!f || typeof f !== "object") return;
    for (const k of FRAMING_KEYS) if (f[k] && !explicit[k]) explicit[k] = String(f[k]);
  };
  take(d.framing);
  for (const u of uses) take(u.layerFraming);
  for (const u of uses) take(u.sceneFraming);
  const moves = [];
  let height = explicit.height ?? "";
  for (const u of uses) {
    const h = cameraHints(u.layerCamera ?? u.sceneCamera);
    const m = explicit.move ? "" : h.move;
    if (m && !moves.some((x) => x.move === m)) moves.push({ scene: u.scene, move: m });
    if (!height && h.height) height = String(h.height);
  }
  const f = { ...explicit };
  if (height) f.height = height;
  if (!explicit.move && moves.length)
    f.move =
      moves.length === 1 ? moves[0].move : moves.map((x) => `${x.scene}: ${x.move}`).join("; ");
  return { framing: Object.keys(f).length ? f : null, explicit };
}

export function framingLines(e) {
  const f = e.framing;
  if (!f) return [];
  const r = ratio(e.aspect);
  const L = [
    `- Aspect: ${e.aspect} ${orientation(r)}${e.transparent ? ", subject only" : ", full frame, nothing important at the edges"}`,
  ];
  if (f.subject) L.push(`- Subject: ${GRID[key(f.subject)] ?? f.subject} (rule of thirds)`);
  if (f.clear)
    L.push(
      `- Keep clear: ${AREA[key(f.clear)] ?? f.clear}, plain and low in detail, for on-screen labels and annotations`,
    );
  if (f.height) L.push(`- Camera height: ${f.height}`);
  if (f.move)
    L.push(
      `- Planned camera move: ${f.move}; leave enough margin around the subject that the move never crops it`,
    );
  return L;
}

function framingWarnings(id, f) {
  const w = [];
  if (!f) return w;
  if (f.subject && !GRID[key(f.subject)] && !/third|centre|center/i.test(f.subject))
    w.push(
      `${id}: framing subject "${f.subject}" is not on the thirds grid (${Object.keys(GRID).join(", ")})`,
    );
  const s = key(f.subject);
  const c = key(f.clear);
  if (s && c && (s === c || s.includes(c) || (c.endsWith("-half") && s.includes(c.slice(0, -5)))))
    w.push(`${id}: the clear area (${f.clear}) is where the subject sits (${f.subject})`);
  return w;
}

/** The complete prompt the owner pastes into ChatGPT for one image. */
export function fullPrompt(e, look) {
  const lines = [e.prompt.trim(), "", `Composition: ${e.composition.trim()}`];
  const r = ratio(e.aspect);
  lines.push(
    `Format: ${e.aspect} ${orientation(r)} image, at least ${e.minLongEdge} px on the long edge${e.transparent ? ", transparent background (PNG with alpha), subject only" : ""}.`,
  );
  const fl = framingLines(e);
  if (fl.length) lines.push("Framing for the planned layout:", ...fl);
  const style = e.style ?? lookLine(look);
  if (style) lines.push(`Style: ${style}.`);
  if (e.accuracy.length) lines.push(`Accuracy requirements: ${e.accuracy.join("; ")}.`);
  const imgRefs = e.references.filter((x) => ID.test(x));
  const fileRefs = e.references.filter((x) => !ID.test(x));
  if (e.character && imgRefs.length)
    lines.push(
      `Character: ${e.character}, identical to the attached reference image${imgRefs.length > 1 ? "s" : ""} (${imgRefs.join(", ")}): same proportions, colours and markings.`,
    );
  else if (e.character) lines.push(`Character: ${e.character}.`);
  else if (imgRefs.length)
    lines.push(
      `Match the attached reference image${imgRefs.length > 1 ? "s" : ""} (${imgRefs.join(", ")}).`,
    );
  if (fileRefs.length)
    lines.push(
      `Use the attached reference photo${fileRefs.length > 1 ? "s" : ""} (${fileRefs.map((f) => path.basename(f)).join(", ")}) for accurate shapes and details.`,
    );
  lines.push(
    e.text
      ? `Text in the image: exactly "${e.text}", nothing else. No logos, watermarks or signatures.`
      : "No text, letters, numbers, logos, watermarks or signatures anywhere in the image.",
  );
  return lines.join("\n");
}

const specOf = (e) =>
  sha(
    JSON.stringify({
      prompt: e.prompt,
      aspect: e.aspect,
      minLongEdge: e.minLongEdge,
      composition: e.composition,
      accuracy: e.accuracy,
      references: e.references,
      character: e.character ?? "",
      transparent: Boolean(e.transparent),
      text: e.text ?? "",
      style: e.style ?? "",
      ...(e.framingSpec ? { framing: e.framingSpec } : {}),
    }),
  ).slice(0, 16);

/** Build and check the manifest from a scene plan. Pure: no files written. */
export function buildManifest(plan, { dir = ".", title = "" } = {}) {
  const scenes = Array.isArray(plan) ? plan : (plan.scenes ?? []);
  const defs = Array.isArray(plan) ? {} : (plan.images ?? {});
  const look = Array.isArray(plan) ? null : plan.look;
  const errors = [];
  const warnings = [];
  const used = {};
  const shots = {}; // Phase 10: camera and framing per use, for the framing block
  scenes.forEach((sc, i) => {
    const sid = sc.id ?? `scene${i + 1}`;
    for (const l of sc.layers ?? []) {
      if (l.provenance !== "ai") continue;
      if (l.generator && l.generator !== "chatgpt") continue; // e.g. an owner-authorised Higgsfield layer
      if (!l.image) {
        errors.push(
          `${sid}: AI layer "${l.subject ?? l.kind ?? "layer"}" names no \`image\` from \`images\` (the ChatGPT manifest)`,
        );
        continue;
      }
      if (!defs[l.image]) {
        errors.push(`${sid}: image ${l.image} is not defined in \`images\``);
        continue;
      }
      (used[l.image] ??= []).push({
        scene: sid,
        kind: l.kind ?? "",
        use: l.use ?? l.motion ?? "",
        evidence: sc.evidence ?? "",
        real: Boolean(l.real),
      });
      (shots[l.image] ??= []).push({
        scene: sid,
        layerFraming: l.framing,
        sceneFraming: sc.framing,
        layerCamera: l.camera,
        sceneCamera: sc.camera,
      });
    }
  });
  const images = [];
  const files = new Map();
  for (const [id, d] of Object.entries(defs)) {
    const E = (m) => errors.push(`${id}: ${m}`);
    if (!ID.test(id)) E("id must be capitals, digits and dashes (e.g. IMG-01)");
    const e = {
      id,
      title: d.title ?? id,
      file: d.file ?? `${id}_${slug(d.title ?? "image")}.png`,
      prompt: String(d.prompt ?? ""),
      aspect: String(d.aspect ?? ""),
      minLongEdge: Number(d.minLongEdge) || DEFAULT_MIN_LONG_EDGE,
      composition: String(d.composition ?? ""),
      accuracy: Array.isArray(d.accuracy)
        ? d.accuracy.map(String)
        : d.accuracy
          ? [String(d.accuracy)]
          : [],
      references: Array.isArray(d.references) ? d.references.map(String) : [],
      character: d.character ?? "",
      transparent: Boolean(d.transparent),
      text: d.text ?? "",
      style: d.style,
      notes: d.notes ?? "",
      usedIn: used[id] ?? [],
    };
    if (!tracksSerial()) {
      const fr = resolveFraming(d, shots[id] ?? []);
      if (fr.framing) e.framing = fr.framing;
      if (Object.keys(fr.explicit).length) e.framingSpec = fr.explicit;
      warnings.push(...framingWarnings(id, fr.framing));
    }
    if (!FILE.test(e.file)) E(`file "${e.file}" must be a plain .png, .jpg or .webp name`);
    if (files.has(e.file.toLowerCase()))
      E(`file name ${e.file} is also used by ${files.get(e.file.toLowerCase())}`);
    files.set(e.file.toLowerCase(), id);
    if (words(e.prompt).size < 12)
      E("prompt is too thin: describe subject, setting, action, light and mood");
    if (!ratio(e.aspect)) E(`aspect "${e.aspect}" must look like 16:9`);
    if (!e.composition.trim())
      E("composition missing: framing, subject placement, empty space for type or cut-outs");
    if (!e.usedIn.length) E("no scene uses it: drop it rather than ask for it");
    const needsFacts = e.usedIn.some(
      (u) => u.real || u.evidence === "recreation" || u.evidence === "authentic",
    );
    if (needsFacts && !e.accuracy.length)
      E(
        "shows a real thing or a recreation: list its scientific/historical accuracy requirements (`accuracy`)",
      );
    for (const r of e.references) {
      if (ID.test(r)) {
        if (r === id) E("references itself");
        else if (!defs[r]) E(`reference ${r} is not in \`images\``);
      } else if (!fs.existsSync(path.join(dir, r)))
        E(`reference file ${r} does not exist in the project`);
    }
    if (e.usedIn.length > 1 && !e.notes)
      warnings.push(
        `${id}: reused in ${e.usedIn.map((u) => u.scene).join(", ")}: vary crop, grade or camera per use`,
      );
    images.push(e);
  }
  // redundancy
  for (let i = 0; i < images.length; i++)
    for (let j = i + 1; j < images.length; j++) {
      const a = images[i];
      const b = images[j];
      const sim = jaccard(a.prompt, b.prompt);
      if (a.prompt.trim().toLowerCase() === b.prompt.trim().toLowerCase())
        errors.push(`${b.id}: same prompt as ${a.id}: reuse ${a.id} instead`);
      else if (sim >= 0.8 && a.aspect === b.aspect && !b.notes)
        warnings.push(
          `${b.id}: ${Math.round(sim * 100)}% like ${a.id}: reuse ${a.id} (crop, grade, camera) unless the story needs a new image`,
        );
    }
  // order: references first, then by first use
  const firstUse = (e) => {
    const k = scenes.findIndex((s) => e.usedIn.some((u) => u.scene === s.id));
    return k < 0 ? 1e9 : k;
  };
  const order = [];
  const state = {};
  const visit = (e, trail = []) => {
    if (state[e.id] === 2) return;
    if (state[e.id] === 1) {
      errors.push(`references loop: ${[...trail, e.id].join(" -> ")}`);
      return;
    }
    state[e.id] = 1;
    for (const r of e.references) {
      const dep = images.find((x) => x.id === r);
      if (dep) visit(dep, [...trail, e.id]);
    }
    state[e.id] = 2;
    order.push(e);
  };
  for (const e of [...images].sort((a, b) => firstUse(a) - firstUse(b) || a.id.localeCompare(b.id)))
    visit(e);
  for (const e of order) {
    e.fullPrompt = errors.length ? "" : fullPrompt(e, look);
    e.spec = specOf(e);
    delete e.framingSpec;
  }
  return {
    ok: errors.length === 0,
    errors,
    warnings,
    manifest: { version: 1, title, look: look ?? null, images: order },
  };
}

export function renderMarkdown(m, { only } = {}) {
  const list = only ? m.images.filter((e) => only.includes(e.id)) : m.images;
  const L = [];
  L.push(`# Image production manifest${m.title ? `: ${m.title}` : ""}`, "");
  L.push(
    `${list.length} image${list.length === 1 ? "" : "s"} to generate in ChatGPT${only ? " (still needed)" : ""}. Make each one in its own request, in this order, so reference images exist before the images that use them. Paste the prompt block as it is and attach the references listed. Download each result as PNG and send them back; keeping the file name below helps but is not required.`,
    "",
  );
  const look = lookLine(m.look);
  if (look) L.push(`Art direction for every image: ${look}.`, "");
  L.push(
    "| # | ID | File | Aspect | Min long edge | Used in |",
    "| - | -- | ---- | ------ | ------------- | ------- |",
  );
  list.forEach((e, i) =>
    L.push(
      `| ${i + 1} | ${e.id} | ${e.file} | ${e.aspect}${e.transparent ? " (transparent)" : ""} | ${e.minLongEdge} px | ${e.usedIn.map((u) => u.scene).join(", ")} |`,
    ),
  );
  list.forEach((e, i) => {
    L.push("", `## ${i + 1}. ${e.id}: ${e.title}`, "");
    L.push(`- File: ${e.file}`);
    L.push(
      `- Aspect ratio: ${e.aspect} ${orientation(ratio(e.aspect))}, at least ${e.minLongEdge} px on the long edge`,
    );
    L.push(`- Background: ${e.transparent ? "transparent PNG, subject only" : "full frame"}`);
    L.push(
      `- Used in: ${e.usedIn.map((u) => `${u.scene}${u.use ? ` (${u.kind ? `${u.kind}, ` : ""}${u.use})` : u.kind ? ` (${u.kind})` : ""}`).join("; ")}`,
    );
    if (e.character) L.push(`- Character: ${e.character}`);
    if (e.references.length)
      L.push(
        `- Attach: ${e.references.map((r) => (ID.test(r) ? `${r} (generated earlier in this list)` : path.basename(r))).join(", ")}`,
      );
    L.push(`- Composition: ${e.composition}`);
    const fl = framingLines(e);
    if (fl.length) L.push("- Framing:", ...fl.map((x) => `  ${x}`));
    if (e.accuracy.length) {
      L.push("- Accuracy requirements:");
      for (const a of e.accuracy) L.push(`  - ${a}`);
    }
    if (e.rejected?.length)
      L.push(`- Previous image rejected: ${e.rejected[e.rejected.length - 1].why}`);
    L.push("", "Prompt:", "", "```text", e.fullPrompt, "```");
  });
  return `${L.join("\n")}\n`;
}

// Phase 10: the images track follows the manifest (running while any image is
// missing, ready when all are in). State only: what the bridge returns is unchanged.
function imagesTrack(dir, st) {
  if (tracksSerial() || !st.requested) return;
  if (st.missing.length)
    P.setTrack(dir, "images", "running", `waiting for ${st.missing.length} of ${st.requested}`);
  else P.setTrack(dir, "images", "ready");
}

/** Write the manifest files (unchanged entries keep their received images). */
export function writeManifest(dir, { onlyMissing = false } = {}) {
  const plan = JSON.parse(fs.readFileSync(path.join(dir, "production", "scenes.json"), "utf8"));
  const s = P.load(dir);
  const r = buildManifest(plan, { dir, title: s.title });
  if (!r.ok) return r;
  for (const e of r.manifest.images)
    if (s.images.rejected[e.id]) e.rejected = s.images.rejected[e.id];
  const pj = path.join(dir, MANIFEST_JSON);
  const json = `${JSON.stringify(r.manifest, null, 2)}\n`;
  if (!fs.existsSync(pj) || fs.readFileSync(pj, "utf8") !== json) fs.writeFileSync(pj, json);
  const st = P.imageStatus(dir);
  const mdPath = onlyMissing ? "production/image-manifest-missing.md" : MANIFEST_MD;
  fs.writeFileSync(
    path.join(dir, mdPath),
    renderMarkdown(r.manifest, onlyMissing ? { only: st.missing } : {}),
  );
  imagesTrack(dir, st); // Phase 10
  const refs = [
    ...new Set(r.manifest.images.flatMap((e) => e.references.filter((x) => !ID.test(x)))),
  ];
  return {
    ...r,
    files: { json: MANIFEST_JSON, md: mdPath, attach: refs },
    requested: r.manifest.images.length,
    missing: st.missing,
    received: st.received,
  };
}

// ---- ingest --------------------------------------------------------------------

function readManifest(dir) {
  const p = path.join(dir, MANIFEST_JSON);
  if (!fs.existsSync(p)) throw new Error("no image manifest: run images.mjs manifest first");
  return JSON.parse(fs.readFileSync(p, "utf8"));
}

/** The manifest id a file name points to, if exactly one. */
export function matchName(file, entries) {
  const base = path.basename(file).toLowerCase();
  const stem = base.replace(/\.[a-z0-9]+$/, "");
  const exact = entries.filter((e) => e.file.toLowerCase().replace(/\.[a-z0-9]+$/, "") === stem);
  if (exact.length === 1) return exact[0].id;
  const tok = entries.filter((e) =>
    new RegExp(`(^|[^a-z0-9])${e.id.toLowerCase()}([^a-z0-9]|$)`).test(base),
  );
  return tok.length === 1 ? tok[0].id : null;
}

export function expand(inputs) {
  const out = [];
  for (const f of inputs) {
    if (fs.statSync(f).isDirectory())
      for (const n of fs.readdirSync(f).sort()) {
        const p = path.join(f, n);
        if (!n.startsWith(".") && fs.statSync(p).isFile()) out.push(p);
      }
    else out.push(f);
  }
  return out;
}

/**
 * Validate and ingest supplied images. `as` maps files to ids in order;
 * otherwise ids come from file names. Unmatched files are reported with the
 * missing ids they could be (by aspect), never guessed.
 */
export function ingest(dir, inputs, { as = [], replace = false } = {}) {
  const m = readManifest(dir);
  const byId = Object.fromEntries(m.images.map((e) => [e.id, e]));
  const files = expand(inputs);
  if (as.length && as.length !== files.length)
    throw new Error(`--as names ${as.length} id(s) for ${files.length} file(s)`);
  const before = P.imageStatus(dir);
  const results = [];
  for (const [i, f] of files.entries()) {
    const id = as[i] ?? matchName(f, m.images);
    const r = { file: f, id };
    results.push(r);
    const size = fs.statSync(f).size;
    const buf = size <= MAX_BYTES ? fs.readFileSync(f) : null;
    const info = buf ? sniff(buf) : null;
    if (info)
      Object.assign(r, {
        type: info.type,
        width: info.width,
        height: info.height,
        alpha: info.alpha,
      });
    if (!id) {
      r.status = "unmatched";
      const missing = P.imageStatus(dir).missing;
      r.candidates = info ? missing.filter((x) => !validate(info, byId[x]).errors.length) : [];
      r.why = "name it with --as after looking at it";
      continue;
    }
    const e = byId[id];
    if (!e) {
      r.status = "error";
      r.errors = [`${id} is not in the manifest`];
      continue;
    }
    if (!buf) {
      r.status = "error";
      r.errors = [`file is over ${MAX_BYTES / 1048576} MB`];
      continue;
    }
    const v = validate(info, e);
    r.warnings = v.warnings;
    const digest = sha(buf);
    const s = P.load(dir);
    const prev = s.images.received[id];
    const dup = Object.entries(s.images.received).find(([k, x]) => k !== id && x.sha256 === digest);
    if (dup) v.errors.push(`same file as ${dup[0]}: each id needs its own image`);
    if (v.errors.length) {
      r.status = "error";
      r.errors = v.errors;
      continue;
    }
    if (prev && prev.sha256 === digest && prev.spec === e.spec && P.asset(dir, `img:${id}`).ok) {
      r.status = "already";
      r.path = prev.file;
      continue;
    }
    if (prev && prev.spec === e.spec && P.asset(dir, `img:${id}`).ok && !replace) {
      r.status = "error";
      r.errors = [`${id} was already supplied (${prev.from}); pass --replace to swap it`];
      continue;
    }
    const rel = path.join(ASSET_DIR, `${e.file.replace(/\.[a-z0-9]+$/i, "")}.${info.ext}`);
    fs.mkdirSync(path.join(dir, ASSET_DIR), { recursive: true });
    if (prev?.file && prev.file !== rel && fs.existsSync(path.join(dir, prev.file)))
      fs.rmSync(path.join(dir, prev.file));
    fs.writeFileSync(path.join(dir, rel), buf);
    P.asset(dir, `img:${id}`, {
      path: rel,
      source: "ChatGPT, generated and supplied by the owner",
      licence: "generated (owner's ChatGPT)",
      credits: 0,
      job: `spec:${e.spec}`,
    });
    const s2 = P.load(dir);
    s2.images.received[id] = {
      spec: e.spec,
      sha256: digest,
      file: rel,
      from: path.basename(f),
      type: info.type,
      width: info.width,
      height: info.height,
      warnings: v.warnings,
      at: now(),
    };
    P.save(dir, s2);
    Object.assign(r, {
      status: prev ? "replaced" : "ingested",
      path: rel,
      scenes: e.usedIn.map((u) => u.scene),
    });
  }
  const after = P.imageStatus(dir);
  imagesTrack(dir, after); // Phase 10
  return {
    ok: results.every((r) => r.status !== "error" && r.status !== "unmatched"),
    results,
    received: after.received.length,
    requested: after.requested,
    missing: after.missing,
    unblocked: before.blocked.filter((sc) => !after.blocked.includes(sc)),
    blocked: after.blocked,
  };
}

/** Take back a supplied image (wrong content, inaccurate): it is needed again. */
export function reject(dir, id, why) {
  if (!String(why ?? "").trim())
    throw new Error("reject needs --why (what is wrong, for the next prompt)");
  const s = P.load(dir);
  const prev = s.images.received[id];
  if (!prev) throw new Error(`${id} has not been supplied`);
  const from = path.join(dir, prev.file);
  if (fs.existsSync(from)) {
    const to = path.join(
      dir,
      ASSET_DIR,
      "rejected",
      `${path.basename(prev.file, path.extname(prev.file))}-${prev.sha256.slice(0, 8)}${path.extname(prev.file)}`,
    );
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.renameSync(from, to);
  }
  delete s.images.received[id];
  delete s.assets[`img:${id}`];
  (s.images.rejected[id] ??= []).push({ at: now(), why: String(why).trim(), sha256: prev.sha256 });
  P.save(dir, s);
  const st = P.imageStatus(dir);
  imagesTrack(dir, st); // Phase 10
  return st;
}

// ---- CLI -------------------------------------------------------------------------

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

const USAGE = `images.mjs <command> <project> ...   (AI images made by the owner in ChatGPT)
  manifest <project> [--missing]         write production/image-manifest.{md,json} from scenes.json
                                         (--missing: image-manifest-missing.md with what is still needed)
  ingest <project> <file|dir>... [--as ID[,ID...]] [--replace]
                                         validate, store under assets/ai/, match to scenes
  reject <project> <ID> --why "..."      take a supplied image back; it is needed again
  status <project> [--json]              received, missing and the scenes waiting for them
exit: 0 ok, 1 errors or unmatched files, 2 usage, 4 images still missing (status)`;

export function main(argv) {
  const [cmd, dir, ...rest] = argv;
  const { flags, pos } = parse(rest);
  const out = (o) => console.log(JSON.stringify(o, null, 2));
  if (!cmd || !dir) {
    console.log(USAGE);
    return cmd === "help" ? P.EXIT.ok : P.EXIT.usage;
  }
  switch (cmd) {
    case "manifest": {
      const r = writeManifest(dir, { onlyMissing: Boolean(flags.missing) });
      const { manifest, ...summary } = r;
      out({ ...summary, images: manifest?.images.map((e) => `${e.id} ${e.file} ${e.aspect}`) });
      return r.ok ? P.EXIT.ok : P.EXIT.missing;
    }
    case "ingest": {
      if (!pos.length) break;
      const r = ingest(dir, pos, {
        as:
          typeof flags.as === "string"
            ? flags.as
                .split(",")
                .map((x) => x.trim())
                .filter(Boolean)
            : [],
        replace: Boolean(flags.replace),
      });
      out(r);
      return r.ok ? P.EXIT.ok : P.EXIT.missing;
    }
    case "reject": {
      if (!pos[0]) break;
      out(reject(dir, pos[0], typeof flags.why === "string" ? flags.why : ""));
      return P.EXIT.ok;
    }
    case "status": {
      const st = P.imageStatus(dir);
      if (flags.json) out(st);
      else if (!st.manifest) console.log("no image manifest");
      else {
        console.log(`images: ${st.received.length}/${st.requested} received`);
        if (st.missing.length) console.log(`missing: ${st.missing.join(", ")}`);
        for (const [sc, ids] of Object.entries(st.waiting))
          console.log(`  ${sc} waits for ${ids.join(", ")}`);
      }
      return st.missing.length ? P.EXIT.incomplete : P.EXIT.ok;
    }
    default:
      break;
  }
  console.log(USAGE);
  return P.EXIT.usage;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (e) {
    console.error(`images: ${e.message}`);
    process.exitCode = P.EXIT.usage;
  }
}
