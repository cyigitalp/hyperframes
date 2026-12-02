// record.mjs: the common footage record every source adapter returns.
import { classifyLicence } from "./licence.mjs";

const strip = (html) =>
  String(html ?? "")
    .replace(/<[^>]+>/g, "")
    .replace(/\s+/g, " ")
    .trim();
export { strip };

/**
 * { media, source, id, title, url, page, author, licence, licenceId, licenceUrl,
 *   duration, width, height, resolution, obligations, commercialOk, reason, credit }
 * `lic` is a classifyLicence() result (or a licence string to classify).
 */
export function record({
  source,
  via,
  id,
  title,
  url,
  page,
  author,
  lic,
  duration,
  width,
  height,
  ...extra
}) {
  const L = typeof lic === "object" && lic && "ok" in lic ? lic : classifyLicence(lic);
  const w = Number(width) || null;
  const h = Number(height) || null;
  const d = Number(duration);
  const who = strip(author) || "unknown";
  const t = strip(title) || String(id);
  return {
    media: "video",
    source,
    id: String(id),
    title: t,
    url: url ?? null,
    page: page ?? null,
    author: who,
    licence: L.name || null,
    licenceId: L.id,
    licenceUrl: L.url || null,
    duration: Number.isFinite(d) && d > 0 ? Math.round(d * 100) / 100 : null,
    width: w,
    height: h,
    resolution: w && h ? `${w}x${h}` : null,
    obligations: L.obligations,
    commercialOk: L.ok,
    reason: L.reason,
    credit: L.ok
      ? `"${t}" by ${who}, ${L.name}${L.url ? ` (${L.url})` : ""}, via ${via ?? source}`
      : "",
    ...extra,
  };
}

/** The result of an adapter that cannot run: never a crash. */
export const notConfigured = (source, why) => ({
  source,
  configured: false,
  records: [],
  note: `${source} is not configured: ${why}`,
});
