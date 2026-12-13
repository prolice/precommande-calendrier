import type { HttpRequest } from "@azure/functions";
import { config } from "./config";
import { hmac, safeEqual } from "./crypto";
import { HttpError, parseCookies } from "./http";
import { isNotFound, table, TABLES } from "./storage";

export interface AdminEntity {
  partitionKey: "admin";
  rowKey: string; // e-mail normalisé
  displayName: string;
  passwordHash: string;
  notify: boolean;
  active: boolean;
  failedLogins: number;
  lockedUntil?: string;
  lastLoginAt?: string;
  createdAt: string;
  sessionVersion: number;
  etag?: string;
}

export const ADMIN_PK = "admin";
export const SESSION_COOKIE = "admin_session";
const SESSION_HOURS = 8;

export function toAdminPublic(a: AdminEntity) {
  return {
    email: a.rowKey,
    displayName: a.displayName,
    notify: a.notify,
    active: a.active,
    lastLoginAt: a.lastLoginAt ?? null,
    createdAt: a.createdAt,
  };
}

export async function getAdmin(email: string): Promise<AdminEntity | null> {
  const t = await table(TABLES.admins);
  try {
    return (await t.getEntity<AdminEntity>(ADMIN_PK, email)) as AdminEntity;
  } catch (e) {
    if (isNotFound(e)) return null;
    throw e;
  }
}

export async function listAdmins(): Promise<AdminEntity[]> {
  const t = await table(TABLES.admins);
  const out: AdminEntity[] = [];
  for await (const e of t.listEntities<AdminEntity>({ queryOptions: { filter: `PartitionKey eq '${ADMIN_PK}'` } })) {
    out.push(e as AdminEntity);
  }
  return out.sort((a, b) => a.rowKey.localeCompare(b.rowKey));
}

export async function listNotifiedAdmins() {
  return (await listAdmins()).filter((a) => a.active && a.notify);
}

export async function saveAdmin(a: AdminEntity) {
  const t = await table(TABLES.admins);
  const { etag, ...entity } = a;
  await t.upsertEntity(entity, "Replace");
}

// ---------------------------------------------------------------- sessions

interface SessionPayload {
  e: string; // e-mail admin
  v: number; // version de session (invalidation au changement de mot de passe / désactivation)
  x: number; // expiration (epoch secondes)
}

export function signSession(p: SessionPayload): string {
  const body = Buffer.from(JSON.stringify(p)).toString("base64url");
  return `${body}.${hmac(config.appSecret, body)}`;
}

export function verifySession(value: string | undefined): SessionPayload | null {
  if (!value) return null;
  const [body, sig] = value.split(".");
  if (!body || !sig || !safeEqual(sig, hmac(config.appSecret, body))) return null;
  try {
    const p = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as SessionPayload;
    if (typeof p.e !== "string" || typeof p.x !== "number" || p.x < Date.now() / 1000) return null;
    return p;
  } catch {
    return null;
  }
}

function secureFlag() {
  return config.publicBaseUrl.startsWith("https://") ? "; Secure" : "";
}

export function sessionCookie(a: AdminEntity): string {
  const value = signSession({ e: a.rowKey, v: a.sessionVersion ?? 0, x: Math.floor(Date.now() / 1000) + SESSION_HOURS * 3600 });
  return `${SESSION_COOKIE}=${value}; Path=/api/manage; HttpOnly; SameSite=Strict; Max-Age=${SESSION_HOURS * 3600}${secureFlag()}`;
}

export function clearSessionCookie(): string {
  return `${SESSION_COOKIE}=; Path=/api/manage; HttpOnly; SameSite=Strict; Max-Age=0${secureFlag()}`;
}

/**
 * Vérifie la session admin. Pour toute requête qui modifie des données, exige aussi l'en-tête
 * X-Requested-With (protection CSRF en complément du cookie SameSite=Strict).
 */
export async function requireAdmin(req: HttpRequest): Promise<AdminEntity> {
  const p = verifySession(parseCookies(req)[SESSION_COOKIE]);
  if (!p) throw new HttpError(401, "Session expirée. Veuillez vous reconnecter.", "unauthenticated");
  if (req.method !== "GET" && req.headers.get("x-requested-with") !== "fetch") {
    throw new HttpError(403, "Requête refusée.");
  }
  const a = await getAdmin(p.e);
  if (!a || !a.active || (a.sessionVersion ?? 0) !== p.v) {
    throw new HttpError(401, "Session expirée. Veuillez vous reconnecter.", "unauthenticated");
  }
  return a;
}
