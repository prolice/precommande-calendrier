import { HttpError } from "./http";
import { sha256 } from "./crypto";
import { isNotFound, table, TABLES } from "./storage";

/**
 * Limitation de débit à fenêtre fixe, stockée en Table Storage.
 * La clé est hashée : aucune IP ni adresse e-mail en clair n'est conservée.
 */
export async function rateLimit(bucket: string, key: string, limit: number, windowSeconds: number) {
  // RATE_LIMIT_MULTIPLIER permet d'assouplir les limites en local (toutes les requêtes ont la même IP).
  limit = limit * Math.max(1, Number(process.env.RATE_LIMIT_MULTIPLIER) || 1);
  const t = await table(TABLES.rateLimits);
  const windowStart = Math.floor(Date.now() / 1000 / windowSeconds) * windowSeconds;
  const rowKey = sha256(`${bucket}:${key}:${windowStart}`);
  let count = 0;
  let etag: string | undefined;
  try {
    const e = await t.getEntity<{ count: number }>(bucket, rowKey);
    count = e.count;
    etag = e.etag;
  } catch (e) {
    if (!isNotFound(e)) throw e;
  }
  if (count >= limit) {
    throw new HttpError(429, "Trop de tentatives. Merci de réessayer un peu plus tard.", "rate_limited");
  }
  const entity = { partitionKey: bucket, rowKey, count: count + 1, expiresAt: windowStart + windowSeconds };
  try {
    if (etag) await t.updateEntity(entity, "Replace", { etag });
    else await t.createEntity(entity);
  } catch (e: any) {
    // Conflit concurrent : on ignore, la limite reste approximative mais suffisante.
    if (e?.statusCode !== 409 && e?.statusCode !== 412) throw e;
  }
}
