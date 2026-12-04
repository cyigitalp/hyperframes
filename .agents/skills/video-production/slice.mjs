#!/usr/bin/env node
// slice.mjs: a light copy of a HyperFrames project for rendering one stretch of
// the master timeline (Production v2 Phase 1).
//
//   node slice.mjs make <project> <dest> <start> <end>   hardlinked copy whose index.html keeps
//                                                        only the compositions overlapping
//                                                        [start - 0.5, end + 0.5] and no audio
//   node slice.mjs audio <project>                       prints the src of the master's single
//                                                        full-length audio element, or nothing
//
// Why: the master page loads every scene composition. On E01 (48 scenes) the
// browser held 4-5.5 GB, so HyperFrames capped every render to one capture
// worker whatever --workers said. A slice holds 1-3 scenes, stays near 2 GB and
// keeps all requested workers: the six benchmark scenes rendered in 952 s
// instead of 2,063 s, frames matching the original within run-to-run noise.
// Slices are video only: the caller muxes the master mix afterwards.
// The source project is never written: dest gets hard links, and its
// index.html is a new file.
import fs from "node:fs";
import path from "node:path";

const MARGIN = 0.5;

function attr(tag, name) {
  const m = tag.match(new RegExp(`\\b${name}="([^"]*)"`));
  return m ? m[1] : null;
}

/** The master index.html with only the compositions overlapping [s, e] and no audio. */
export function sliceHtml(html, s, e) {
  const kept = [];
  const out = html
    .replace(
      /^[ \t]*<div\b[^>]*\bdata-composition-src="[^"]*"[^>]*>\s*<\/div>[ \t]*\r?\n?/gm,
      (tag) => {
        const a = Number(attr(tag, "data-start"));
        const d = Number(attr(tag, "data-duration"));
        if (!Number.isFinite(a) || !Number.isFinite(d)) return tag; // untimed: keep
        if (a < e + MARGIN && a + d > s - MARGIN) {
          kept.push(attr(tag, "id") ?? attr(tag, "data-composition-id"));
          return tag;
        }
        return "";
      },
    )
    .replace(/^[ \t]*<audio\b[^>]*>(?:\s*<\/audio>)?[ \t]*\r?\n?/gm, "");
  return { html: out, kept };
}

/** The single audio element spanning the whole master timeline, or null. */
export function masterAudio(html) {
  const root = html.match(/<div\b[^>]*\bdata-composition-id="[^"]*"[^>]*>/)?.[0];
  const total = Number(root && attr(root, "data-duration"));
  const audios = [...html.matchAll(/<audio\b[^>]*>/g)].map((m) => m[0]);
  if (audios.length !== 1 || !Number.isFinite(total)) return null;
  const a = audios[0];
  const start = Number(attr(a, "data-start") ?? 0);
  const dur = Number(attr(a, "data-duration") ?? total);
  const vol = Number(attr(a, "data-volume") ?? 1);
  if (start !== 0 || Math.abs(dur - total) > 0.05 || vol !== 1) return null;
  return attr(a, "src");
}

function linkTree(src, dst, skip) {
  fs.mkdirSync(dst, { recursive: true });
  for (const ent of fs.readdirSync(src, { withFileTypes: true })) {
    if (skip.has(ent.name)) continue;
    const a = path.join(src, ent.name);
    const b = path.join(dst, ent.name);
    if (ent.isDirectory()) linkTree(a, b, new Set());
    else if (ent.isSymbolicLink()) fs.symlinkSync(fs.readlinkSync(a), b);
    else {
      try {
        fs.linkSync(a, b);
      } catch {
        fs.copyFileSync(a, b);
      }
    }
  }
}

export function makeSlice(project, dest, s, e) {
  const html = fs.readFileSync(path.join(project, "index.html"), "utf8");
  fs.rmSync(dest, { recursive: true, force: true });
  linkTree(project, dest, new Set(["renders", "index.html", "node_modules", ".git"]));
  const nm = path.join(project, "node_modules");
  if (fs.existsSync(nm)) fs.symlinkSync(nm, path.join(dest, "node_modules"));
  const r = sliceHtml(html, s, e);
  fs.writeFileSync(path.join(dest, "index.html"), r.html);
  return r.kept;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [cmd, project, ...rest] = process.argv.slice(2);
  if (cmd === "make" && rest.length === 3) {
    console.log(
      makeSlice(
        path.resolve(project),
        path.resolve(rest[0]),
        Number(rest[1]),
        Number(rest[2]),
      ).join(","),
    );
  } else if (cmd === "audio" && project) {
    const src = masterAudio(fs.readFileSync(path.join(project, "index.html"), "utf8"));
    if (src) console.log(src);
  } else {
    console.error(
      "usage: slice.mjs make <project> <dest> <start> <end> | slice.mjs audio <project>",
    );
    process.exit(2);
  }
}
