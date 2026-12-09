const USER_AGENT = "Mozilla/5.0 (compatible; LFWTO-App/1.0; +https://www.lfwto.dz)";
const DEFAULT_TIMEOUT = 45_000;

export async function fetchText(
  url,
  { tries = 3, timeout = DEFAULT_TIMEOUT, userAgent = USER_AGENT } = {},
) {
  let lastError;

  for (let attempt = 1; attempt <= tries; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);

    try {
      const response = await fetch(url, {
        headers: {
          "user-agent": userAgent,
          "accept-language": "fr-FR,fr;q=0.9",
        },
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status} sur ${url}`);
      }

      return await response.text();
    } catch (error) {
      lastError = error;
      if (attempt < tries) {
        await new Promise((resolve) => setTimeout(resolve, 800 * attempt));
      }
    } finally {
      clearTimeout(timer);
    }
  }

  const reason = lastError instanceof Error ? lastError.message : String(lastError);
  throw new Error(`Echec de ${url} apres ${tries} tentatives: ${reason}`);
}

export async function fetchBuffer(url, { tries = 3, timeout = 120_000 } = {}) {
  let lastError;

  for (let attempt = 1; attempt <= tries; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);

    try {
      const response = await fetch(url, {
        headers: {
          "user-agent": USER_AGENT,
        },
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status} sur ${url}`);
      }

      return Buffer.from(await response.arrayBuffer());
    } catch (error) {
      lastError = error;
      if (attempt < tries) {
        await new Promise((resolve) => setTimeout(resolve, 800 * attempt));
      }
    } finally {
      clearTimeout(timer);
    }
  }

  const reason = lastError instanceof Error ? lastError.message : String(lastError);
  throw new Error(`Echec de ${url} apres ${tries} tentatives: ${reason}`);
}

export async function fetchJson(url, options = {}) {
  const text = await fetchText(url, options);

  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`Reponse JSON invalide pour ${url}`);
  }
}

export async function mapLimit(items, limit, worker) {
  const results = new Array(items.length);
  let cursor = 0;

  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const index = cursor;
      cursor += 1;
      if (index >= items.length) return;
      results[index] = await worker(items[index], index);
    }
  });

  await Promise.all(runners);
  return results;
}
