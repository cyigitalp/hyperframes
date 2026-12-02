// index.mjs: footage sources in search order. Commons first, then the US
// federal public-domain collections, then Internet Archive (explicit PD/CC
// marks only), then the keyed stock libraries.
//
// Federal collections without a usable public footage search API (checked
// 2026-12): NOAA (Photo Library and Ocean Exploration video have no search API;
// find NOAA footage through Commons, where much of it is mirrored with its PD
// tag) and USGS (Multimedia Gallery has no API; ScienceBase searches data
// releases, not footage). Both stay manual: verify the item page says
// "public domain" and is not credited to a third party.
import { searchCommonsVideo } from "./commons.mjs";
import { searchNasaVideo } from "./nasa.mjs";
import { searchNps } from "./nps.mjs";
import { searchArchive } from "./archive.mjs";
import { searchPexels } from "./pexels.mjs";
import { searchPixabay } from "./pixabay.mjs";
import { byLicencePreference } from "./licence.mjs";

export const VIDEO_SOURCES = {
  commons: searchCommonsVideo,
  nasa: searchNasaVideo,
  nps: searchNps,
  archive: searchArchive,
  pexels: searchPexels,
  pixabay: searchPixabay,
};

/** Search footage; never throws: each source reports records, not configured, or an error. */
export async function searchVideo(q, { source = "all", limit = 8, minWidth = 0, ...opts } = {}) {
  const want = source === "all" ? Object.keys(VIDEO_SOURCES) : String(source).split(",");
  const results = [];
  for (const s of want) {
    const fn = VIDEO_SOURCES[s];
    if (!fn) {
      results.push({ source: s, configured: false, records: [], error: `unknown source ${s}` });
      continue;
    }
    try {
      results.push(await fn(q, { limit, ...opts }));
    } catch (e) {
      results.push({
        source: s,
        configured: true,
        records: [],
        error: e.cause?.message ? `${e.message}: ${e.cause.message}` : e.message,
        status: e.status ?? null,
      });
    }
  }
  const all = results.flatMap((r) => r.records);
  const candidates = byLicencePreference(
    all.filter((c) => c.commercialOk && (!minWidth || !c.width || c.width >= minWidth)),
  );
  return {
    query: q,
    media: "video",
    candidates,
    rejected: all
      .filter((c) => !c.commercialOk)
      .map((c) => ({ source: c.source, id: c.id, title: c.title, reason: c.reason })),
    sources: results.map(({ records, ...r }) => ({ ...r, count: records.length })),
  };
}
