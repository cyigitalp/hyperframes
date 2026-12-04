// archive.mjs: Internet Archive movies. Items count only with an explicit
// PD/CC mark in their licenseurl field; everything else is rejected.
import { getJson } from "./http.mjs";
import { classifyArchive } from "./licence.mjs";
import { record } from "./record.mjs";

export function archiveSearchUrl(q, limit = 8) {
  const query = `(${q}) AND mediatype:movies AND licenseurl:*`;
  const fl = ["identifier", "title", "creator", "licenseurl"].map((f) => `&fl[]=${f}`).join("");
  return `https://archive.org/advancedsearch.php?q=${encodeURIComponent(query)}${fl}&rows=${limit}&output=json`;
}

const secs = (len) => {
  if (len == null) return null;
  const s = String(len);
  if (!s.includes(":")) return Number(s);
  return s.split(":").reduce((a, p) => a * 60 + Number(p), 0);
};

/** Best playable file from /metadata/<id>: prefer original h.264/MPEG4, then the largest derivative. */
export function bestArchiveFile(meta) {
  const vids = (meta?.files ?? []).filter((f) => /\.(mp4|webm|ogv|mov|mpeg|mpg)$/i.test(f.name));
  const score = (f) =>
    (f.source === "original" ? 1e9 : 0) +
    (/mp4/i.test(f.name) ? 1e8 : 0) +
    Number(f.width ?? 0) * Number(f.height ?? 0);
  return vids.sort((a, b) => score(b) - score(a))[0] ?? null;
}

export function fromArchive(doc, meta = null) {
  const f = meta ? bestArchiveFile(meta) : null;
  const id = doc.identifier;
  return record({
    source: "archive",
    via: "Internet Archive",
    id,
    title: Array.isArray(doc.title) ? doc.title[0] : doc.title,
    url: f
      ? `https://archive.org/download/${encodeURIComponent(id)}/${encodeURIComponent(f.name)}`
      : null,
    page: `https://archive.org/details/${encodeURIComponent(id)}`,
    author: Array.isArray(doc.creator) ? doc.creator.join(", ") : doc.creator,
    lic: classifyArchive(Array.isArray(doc.licenseurl) ? doc.licenseurl[0] : doc.licenseurl),
    duration: f ? secs(f.length) : null,
    width: f?.width,
    height: f?.height,
    needsDetails: !f,
  });
}

/** details: fetch /metadata/<id> for the first N cleared items (duration, resolution, file URL). */
export async function searchArchive(q, { limit = 8, details = 3, ...opts } = {}) {
  const j = await getJson(archiveSearchUrl(q, limit), opts);
  const docs = j.response?.docs ?? [];
  const out = [];
  let fetched = 0;
  for (const d of docs) {
    let r = fromArchive(d);
    if (r.commercialOk && fetched < details) {
      fetched++;
      try {
        r = fromArchive(
          d,
          await getJson(`https://archive.org/metadata/${encodeURIComponent(d.identifier)}`, opts),
        );
      } catch {
        /* keep the record without details */
      }
    }
    out.push(r);
  }
  return { source: "archive", configured: true, records: out };
}
