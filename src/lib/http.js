const USER_AGENT = "Mozilla/5.0 (compatible; LFWTO-App/1.0; +https://www.lfwto.dz)";
const DEFAULT_TIMEOUT = 45_000;

/**
 * Après plusieurs pannes de suite, un site est considéré comme injoignable jusqu'à la fin de la
 * collecte : insister le surchargerait et bloquerait les autres sources.
 */
const MAX_CONSECUTIVE_FAILURES = 4;
const consecutiveFailures = new Map();

class HttpError extends Error {
  constructor(status, url) {
    super(`HTTP ${status} sur ${url}`);
    this.status = status;
  }
}

async function request(url, { tries = 3, timeout = DEFAULT_TIMEOUT, userAgent = USER_AGENT, read }) {
  const { host } = new URL(url);
  let lastError;

  for (let attempt = 1; attempt <= tries; attempt += 1) {
    if ((consecutiveFailures.get(host) ?? 0) >= MAX_CONSECUTIVE_FAILURES) {
      throw new Error(`${host} injoignable, requete abandonnee`);
    }

    try {
      const response = await fetch(url, {
        headers: { "user-agent": userAgent, "accept-language": "fr-FR,fr;q=0.9" },
        signal: AbortSignal.timeout(timeout),
      });
      if (!response.ok) throw new HttpError(response.status, url);

      const body = await read(response);
      consecutiveFailures.set(host, 0);
      return body;
    } catch (error) {
      lastError = error;
      // Une page absente est une réponse : le site fonctionne et insister ne changera rien.
      if (error.status >= 400 && error.status < 500 && error.status !== 429) break;
      if (attempt < tries) await new Promise((resolve) => setTimeout(resolve, 800 * attempt));
      else consecutiveFailures.set(host, (consecutiveFailures.get(host) ?? 0) + 1);
    }
  }

  const reason = lastError?.cause?.code ?? lastError?.message ?? String(lastError);
  throw Object.assign(new Error(`Echec de ${url}: ${reason}`), { status: lastError?.status });
}

export async function fetchText(url, options = {}) {
  return request(url, { ...options, read: (response) => response.text() });
}

export async function fetchBuffer(url, options = {}) {
  return request(url, {
    timeout: 120_000,
    ...options,
    read: async (response) => Buffer.from(await response.arrayBuffer()),
  });
}

export async function fetchJson(url, options = {}) {
  const text = await fetchText(url, options);
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`Reponse JSON invalide pour ${url}`);
  }
}

/** Code HTTP d'une adresse, sans considérer un refus comme une panne. */
export async function fetchStatus(url, { timeout = 20_000 } = {}) {
  const response = await fetch(url, {
    headers: { "user-agent": USER_AGENT },
    signal: AbortSignal.timeout(timeout),
  });
  await response.body?.cancel();
  return response.status;
}

export async function mapLimit(items, limit, worker) {
  const results = new Array(items.length);
  let cursor = 0;

  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await worker(items[index], index);
    }
  });

  await Promise.all(runners);
  return results;
}
