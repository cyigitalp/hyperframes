// commons.mjs: Wikimedia Commons video (filetype:video). The licence is read
// from each file's extmetadata; NonFree files and unlicensed files are rejected.
import { getJson } from "./http.mjs";
import { classifyLicence } from "./licence.mjs";
import { record, strip } from "./record.mjs";

export function commonsVideoUrl(q, limit = 8) {
  return `https://commons.wikimedia.org/w/api.php?action=query&format=json&generator=search&gsrnamespace=6&gsrlimit=${limit}&gsrsearch=${encodeURIComponent(`filetype:video ${q}`)}&prop=imageinfo&iiprop=url|size|mime|extmetadata&iiurlwidth=640`;
}

export function fromCommonsVideo(p) {
  const ii = p.imageinfo?.[0] ?? {};
  const m = ii.extmetadata ?? {};
  const nonFree = String(m.NonFree?.value ?? "").toLowerCase() === "true";
  const lic = nonFree
    ? classifyLicence("non-free (fair use)")
    : classifyLicence(strip(m.LicenseShortName?.value), { url: strip(m.LicenseUrl?.value) });
  return record({
    source: "commons",
    via: "Wikimedia Commons",
    id: p.pageid,
    title: (p.title ?? "").replace(/^File:/, ""),
    url: ii.url,
    page: ii.descriptionurl,
    author: m.Artist?.value,
    lic,
    duration: ii.duration,
    width: ii.width,
    height: ii.height,
    mime: ii.mime ?? null,
    // a still Commons renders from the clip: judge the subject before downloading it
    poster: ii.thumburl ?? null,
  });
}

export async function searchCommonsVideo(q, { limit = 8, ...opts } = {}) {
  const j = await getJson(commonsVideoUrl(q, limit), opts);
  const pages = Object.values(j.query?.pages ?? {}).sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
  return { source: "commons", configured: true, records: pages.map(fromCommonsVideo) };
}
