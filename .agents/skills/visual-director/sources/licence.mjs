// licence.mjs: the footage licence allow-list, in code. The channel is
// monetised, so only these pass: public domain (incl. PD mark and US federal
// works), CC0, CC BY, CC BY-SA, the Pexels licence and the Pixabay content
// licence. NC, ND, "all rights reserved", editorial-only and anything without
// an explicit licence are rejected. Each accepted item carries its obligations
// (attribution, licence link, share-alike) so the ledger can record them.

import { licenceOk } from "../plan-check.mjs";

const CC_URL = {
  "CC BY": (v) => `https://creativecommons.org/licenses/by/${v || "4.0"}/`,
  "CC BY-SA": (v) => `https://creativecommons.org/licenses/by-sa/${v || "4.0"}/`,
  CC0: () => "https://creativecommons.org/publicdomain/zero/1.0/",
  PD: () => "https://creativecommons.org/publicdomain/mark/1.0/",
};
export const PEXELS_URL = "https://www.pexels.com/license/";
export const PIXABAY_URL = "https://pixabay.com/service/license-summary/";
export const ALLOWED = ["PD", "CC0", "CC BY", "CC BY-SA", "Pexels", "Pixabay"];

// Default licence preference: public domain, CC0 and CC BY first; CC BY-SA only
// when every attribution and share-alike obligation can be met (the delivery
// check blocks a used CC BY-SA item until its ledger row records how).
const RANK = { PD: 0, CC0: 0, "CC BY": 1, Pexels: 2, Pixabay: 2, "CC BY-SA": 3 };

/** Lower is preferred; unknown or rejected licences sort last. */
export function licenceRank(text, { url = "" } = {}) {
  const c = classifyLicence(text, { url });
  return c.ok ? RANK[c.id] : 9;
}

/** Stable sort of search candidates by licence preference (relevance order kept within a rank). */
export function byLicencePreference(cands) {
  return cands
    .map((c, i) => ({ c, i, r: licenceRank(c.licence, { url: c.licenceUrl ?? "" }) }))
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .map((x) => x.c);
}

const BAD =
  /(\bnc\b|-nc\b|\bnd\b|-nd\b|non[- ]?commercial|no[- ]?deriv|editorial|all rights reserved|fair use|\/by-nc|\/by-nd)/i;

/** Map a licence string and/or licence URL to an allow-listed id, or null. */
function idOf(s) {
  const t = s
    .toLowerCase()
    .replace(/[_\s]+/g, " ")
    .trim();
  if (!t) return null;
  if (/creativecommons\.org\/publicdomain\/zero|^cc0|\bcc0\b|cc zero/.test(t)) return ["CC0"];
  if (
    /creativecommons\.org\/publicdomain\/mark|^pdm\b|public[- ]domain|^pd\b|^pd-|^us[- ]gov|^nasa|^noaa|^usgs|^nps\b/.test(
      t,
    )
  )
    return ["PD"];
  let m = t.match(/creativecommons\.org\/licenses\/by-sa\/(\d(?:\.\d)?)/);
  if (m) return ["CC BY-SA", m[1]];
  m = t.match(/creativecommons\.org\/licenses\/by\/(\d(?:\.\d)?)/);
  if (m) return ["CC BY", m[1]];
  m = t.match(/^(?:cc[- ])?by[- ]sa(?:[- ](\d(?:\.\d)?))?/);
  if (m && /^cc|^by/.test(t)) return ["CC BY-SA", m[1]];
  m = t.match(/^(?:cc[- ])?by(?:[- ](\d(?:\.\d)?))?(?:[- ]|$)/);
  if (m && /^cc[- ]by|^by\b/.test(t)) return ["CC BY", m[1]];
  if (/^pexels|pexels\.com\/licen[cs]e/.test(t)) return ["Pexels"];
  if (/^pixabay|pixabay\.com\/service\/(license|terms)/.test(t)) return ["Pixabay"];
  return null;
}

/**
 * classifyLicence("CC BY-SA 4.0") -> { ok, id, version, name, url, obligations, reason }.
 * `url` may carry the licence URL (Commons LicenseUrl, Internet Archive licenseurl).
 * Rejected items return ok: false with a reason; never guess a licence.
 */
export function classifyLicence(text, { url = "" } = {}) {
  const raw = `${text ?? ""}`.trim();
  const both = `${raw} ${url ?? ""}`.trim();
  if (!both) return reject("no licence stated");
  if (BAD.test(both))
    return reject(`licence "${both}" is non-commercial, no-derivatives or not free`);
  const hit = idOf(raw) ?? idOf(url ?? "");
  if (!hit) return reject(`licence "${both}" is not on the allow-list (${ALLOWED.join(", ")})`);
  const [id, version = ""] = hit;
  const name = version ? `${id} ${version}` : id === "PD" ? "Public domain" : id;
  const link =
    id === "Pexels"
      ? PEXELS_URL
      : id === "Pixabay"
        ? PIXABAY_URL
        : ((/^https?:/.test(url ?? "") && !/pexels|pixabay/.test(url) ? url : null) ??
          CC_URL[id](version));
  // plan-check stays the shared definition of "commercially usable" for plans
  if (!licenceOk(name) && !licenceOk(id))
    return reject(`licence "${name}" fails plan-check's licence rule`);
  return {
    ok: true,
    id,
    version,
    name,
    url: link,
    obligations: obligationsOf(id, link),
    reason: "",
  };
}

function reject(reason) {
  return { ok: false, id: null, version: "", name: "", url: "", obligations: null, reason };
}

/** What using the item obliges the channel to do. */
export function obligationsOf(id, link = "") {
  const o = { attribution: false, licenceLink: false, shareAlike: false, notes: [] };
  if (id === "CC BY" || id === "CC BY-SA") {
    o.attribution = true;
    o.licenceLink = true;
    o.notes.push(
      `Credit title, author, source and licence (${link}) in the description and CREDITS.md; say if the clip was changed (trimmed, graded, annotated).`,
    );
  }
  if (id === "CC BY-SA") {
    o.shareAlike = true;
    o.notes.push(
      "Share-alike: the adapted clip (trimmed, graded, annotated) is shared under the same licence where required; say so next to its credit. Whether the whole video is an adaptation is the owner's call.",
    );
  }
  if (id === "PD")
    o.notes.push(
      "Public domain: no credit required, credited as good practice. US agency material must not imply endorsement; people shown keep publicity rights.",
    );
  if (id === "CC0") o.notes.push("CC0: no credit required, credited as good practice.");
  if (id === "Pexels")
    o.notes.push(
      "Pexels licence: no credit required; do not sell unaltered copies; do not show identifiable people in a bad light or imply endorsement.",
    );
  if (id === "Pixabay")
    o.notes.push(
      "Pixabay content licence: no credit required; do not sell or redistribute unaltered copies; no use that implies endorsement by people or brands shown.",
    );
  return o;
}

/** Internet Archive counts only with an explicit PD/CC mark (its licenseurl field). */
export function classifyArchive(licenseurl) {
  if (!licenseurl) return reject("Internet Archive item has no explicit licence mark");
  if (!/creativecommons\.org\//i.test(licenseurl))
    return reject(`Internet Archive licence "${licenseurl}" is not an explicit PD/CC mark`);
  return classifyLicence("", { url: licenseurl });
}
