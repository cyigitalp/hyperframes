// pixabay.mjs: Pixabay videos (Pixabay content licence). Needs PIXABAY_API_KEY.
// Pixabay forbids hotlinking: footage.mjs downloads the file into the project.
import { getJson } from "./http.mjs";
import { classifyLicence } from "./licence.mjs";
import { record, notConfigured } from "./record.mjs";

export function fromPixabay(h) {
  const v = ["large", "medium", "small"].map((k) => h.videos?.[k]).find((x) => x?.url && x.width);
  return record({
    source: "pixabay",
    via: "Pixabay",
    id: h.id,
    title: h.tags || h.id,
    url: v?.url ?? null,
    page: h.pageURL,
    author: h.user,
    lic: classifyLicence("Pixabay content licence"),
    duration: h.duration,
    width: v?.width,
    height: v?.height,
  });
}

export async function searchPixabay(q, { limit = 8, env = process.env, ...opts } = {}) {
  const key = env.PIXABAY_API_KEY;
  if (!key)
    return notConfigured(
      "pixabay",
      "set PIXABAY_API_KEY (an environment secret) and allow pixabay.com",
    );
  const j = await getJson(
    `https://pixabay.com/api/videos/?key=${encodeURIComponent(key)}&q=${encodeURIComponent(q)}&per_page=${Math.max(3, limit)}&safesearch=true`,
    { ...opts, env },
  );
  return {
    source: "pixabay",
    configured: true,
    records: (j.hits ?? []).slice(0, limit).map(fromPixabay),
  };
}
