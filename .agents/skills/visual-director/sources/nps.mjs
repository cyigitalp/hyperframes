// nps.mjs: US National Park Service multimedia videos (developer.nps.gov, needs
// a free NPS_API_KEY). NPS-made media are US federal works (public domain);
// items credited to anyone else carry unknown rights and are rejected.
import { getJson } from "./http.mjs";
import { classifyLicence } from "./licence.mjs";
import { record, notConfigured } from "./record.mjs";

export function fromNps(v) {
  const credit = String(v.credit ?? "").trim();
  const federal =
    /^(NPS|National Park Service|U\.?S\.? National Park Service)\b/i.test(credit) &&
    !/©|copyright/i.test(credit);
  const best = (v.versions ?? [])
    .filter((x) => x.url && /mp4/i.test(x.fileType ?? x.url))
    .sort(
      (a, b) =>
        (b.widthPixels ?? 0) * (b.heightPixels ?? 0) - (a.widthPixels ?? 0) * (a.heightPixels ?? 0),
    )[0];
  return record({
    source: "nps",
    via: "US National Park Service",
    id: v.id,
    title: v.title,
    url: best?.url ?? null,
    page: v.permalinkUrl ?? v.url ?? null,
    author: credit || "unknown",
    lic: federal ? classifyLicence("US government work (public domain)") : classifyLicence(""),
    duration: v.durationMs ? v.durationMs / 1000 : null,
    width: best?.widthPixels,
    height: best?.heightPixels,
  });
}

export async function searchNps(q, { limit = 8, env = process.env, ...opts } = {}) {
  const key = env.NPS_API_KEY;
  if (!key)
    return notConfigured(
      "nps",
      "set NPS_API_KEY (free, developer.nps.gov) and allow developer.nps.gov",
    );
  const j = await getJson(
    `https://developer.nps.gov/api/v1/multimedia/videos?q=${encodeURIComponent(q)}&limit=${limit}`,
    { ...opts, env, headers: { "X-Api-Key": key } },
  );
  return { source: "nps", configured: true, records: (j.data ?? []).map(fromNps) };
}
