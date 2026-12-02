// pexels.mjs: Pexels videos (Pexels licence). Needs PEXELS_API_KEY.
import { getJson } from "./http.mjs";
import { classifyLicence } from "./licence.mjs";
import { record, notConfigured } from "./record.mjs";

export function bestPexelsFile(v) {
  const files = (v.video_files ?? []).filter((f) => /mp4/.test(f.file_type ?? "mp4") && f.link);
  const fit = files.filter((f) => (f.width ?? 0) <= 1920 && (f.height ?? 0) <= 1920);
  const pool = fit.length ? fit : files;
  return (
    pool.sort((a, b) => (b.width ?? 0) * (b.height ?? 0) - (a.width ?? 0) * (a.height ?? 0))[0] ??
    null
  );
}

export function fromPexels(v) {
  const f = bestPexelsFile(v);
  return record({
    source: "pexels",
    via: "Pexels",
    id: v.id,
    title: v.url?.split("/").filter(Boolean).pop()?.replace(/-\d+$/, "").replace(/-/g, " ") ?? v.id,
    url: f?.link ?? null,
    page: v.url,
    author: v.user?.name,
    lic: classifyLicence("Pexels licence"),
    duration: v.duration,
    width: f?.width ?? v.width,
    height: f?.height ?? v.height,
  });
}

export async function searchPexels(q, { limit = 8, env = process.env, ...opts } = {}) {
  const key = env.PEXELS_API_KEY;
  if (!key)
    return notConfigured(
      "pexels",
      "set PEXELS_API_KEY (an environment secret) and allow api.pexels.com",
    );
  const j = await getJson(
    `https://api.pexels.com/videos/search?query=${encodeURIComponent(q)}&per_page=${limit}`,
    { ...opts, env, headers: { Authorization: key } },
  );
  return { source: "pexels", configured: true, records: (j.videos ?? []).map(fromPexels) };
}
