// nasa.mjs: NASA Image and Video Library, media_type=video. US federal work,
// public domain; NASA must not appear to endorse; logos and insignia rejected.
import { getJson } from "./http.mjs";
import { classifyLicence } from "./licence.mjs";
import { record } from "./record.mjs";

export function fromNasaVideo(it) {
  const d = it.data?.[0] ?? {};
  const id = d.nasa_id;
  const logo = /logo|insignia|meatball|worm/i.test(`${d.title} ${(d.keywords ?? []).join(" ")}`);
  return record({
    source: "nasa",
    via: "NASA Image and Video Library",
    id,
    title: d.title,
    url: `https://images-assets.nasa.gov/video/${encodeURIComponent(id)}/${encodeURIComponent(id)}~orig.mp4`,
    page: `https://images.nasa.gov/details/${encodeURIComponent(id)}`,
    author: [d.center ? `NASA ${d.center}` : "NASA", d.photographer ?? d.secondary_creator]
      .filter(Boolean)
      .join(" / "),
    lic: logo ? classifyLicence("") : classifyLicence("NASA (public domain)"),
    manifest: it.href ?? null,
  });
}

/** The exact file from the item's collection.json manifest (orig, then large, then any mp4). */
export function pickNasaFile(manifest) {
  const urls = (Array.isArray(manifest) ? manifest : []).map(String);
  return (
    urls.find((u) => /~orig\.mp4$/.test(u)) ??
    urls.find((u) => /~large\.mp4$/.test(u)) ??
    urls.find((u) => /\.mp4$/.test(u)) ??
    null
  );
}

export async function searchNasaVideo(q, { limit = 8, ...opts } = {}) {
  const j = await getJson(
    `https://images-api.nasa.gov/search?media_type=video&q=${encodeURIComponent(q)}`,
    opts,
  );
  return {
    source: "nasa",
    configured: true,
    records: (j.collection?.items ?? []).slice(0, limit).map(fromNasaVideo),
  };
}
