// http.mjs: the one polite HTTP client every footage/photo source uses.
// A descriptive User-Agent (no personal address in code: the owner sets a
// contact with DTD_COMMONS_CONTACT, e.g. a channel mailbox or URL), and
// exponential backoff that honours Retry-After on 429 and 503.

export const CLIENT = "hyperframes-visual-director/1.1";
export const PROJECT_URL = "https://github.com/cyigitalp/hyperframes";

/** User-Agent per the Wikimedia policy: client/version (project URL; contact). */
export function userAgent(env = process.env) {
  const contact = String(env.DTD_COMMONS_CONTACT ?? "").trim();
  return `${CLIENT} (${PROJECT_URL}; contact: ${contact || "unset, see DTD_COMMONS_CONTACT"}) node-fetch`;
}

/** Seconds to wait from a Retry-After header (delta seconds or an HTTP date), else null. */
export function retryAfterSeconds(value, now = Date.now()) {
  if (value == null || value === "") return null;
  const n = Number(value);
  if (Number.isFinite(n)) return Math.max(0, n);
  const t = Date.parse(value);
  return Number.isFinite(t) ? Math.max(0, (t - now) / 1000) : null;
}

const sleepReal = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * fetch with retries on 429/503 and network errors. Waits Retry-After when the
 * server sends one (capped at maxWait), else base * 2^attempt seconds.
 * Returns the final Response (ok or not); throws only when every try failed at
 * the network level. `log` receives one line per retry.
 */
export async function politeFetch(
  url,
  {
    headers = {},
    retries = 4,
    base = 1,
    maxWait = 60,
    fetchImpl = globalThis.fetch,
    sleep = sleepReal,
    log = () => {},
    env = process.env,
  } = {},
) {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    let res;
    try {
      res = await fetchImpl(url, { headers: { "User-Agent": userAgent(env), ...headers } });
    } catch (e) {
      lastErr = e;
      if (attempt === retries) break;
      const wait = Math.min(maxWait, base * 2 ** attempt);
      log(`${hostOf(url)}: ${e.message}; retry ${attempt + 1}/${retries} in ${wait}s`);
      await sleep(wait * 1000);
      continue;
    }
    if ((res.status === 429 || res.status === 503) && attempt < retries) {
      const ra = retryAfterSeconds(res.headers?.get?.("retry-after"));
      const wait = Math.min(maxWait, ra ?? base * 2 ** attempt);
      log(`${hostOf(url)}: HTTP ${res.status}; retry ${attempt + 1}/${retries} in ${wait}s`);
      await sleep(wait * 1000);
      continue;
    }
    return res;
  }
  throw lastErr ?? new Error(`${hostOf(url)}: no response`);
}

export async function getJson(url, opts = {}) {
  const res = await politeFetch(url, {
    ...opts,
    headers: { Accept: "application/json", ...(opts.headers ?? {}) },
  });
  if (!res.ok) {
    const e = new Error(`${hostOf(url)}: HTTP ${res.status}`);
    e.status = res.status;
    throw e;
  }
  return res.json();
}

function hostOf(url) {
  try {
    return new URL(url).host;
  } catch {
    return String(url);
  }
}
