import { randomBytes } from "node:crypto";
import type { InvocationContext } from "@azure/functions";
import { listNotifiedAdmins } from "./admins";
import { HttpError } from "./http";
import { adminMails, clientMails } from "./mail/templates";
import { mailer, ThrottledError, type Mail } from "./mail/sender";
import { getOrder, tokenOf, toMailOrder, type OrderEntity } from "./orders";
import { getSettings, type Settings } from "./settings";
import { isNotFound, odata, table, TABLES } from "./storage";

/**
 * File d'envoi des e-mails.
 *
 * Tous les e-mails passent par cette file : ils sont enregistrés, puis envoyés dès que possible.
 * Si Azure refuse pour cause de limite d'envoi (HTTP 429), l'envoi est suspendu puis repris
 * automatiquement ; les autres erreurs sont relancées avec un délai croissant.
 *
 * La file ne stocke ni le contenu ni le lien personnel : seulement le type d'e-mail et la référence.
 * L'e-mail est reconstruit au moment de l'envoi à partir de la commande.
 */

export type MailKind =
  | "client.created"
  | "client.updated"
  | "client.linkResent"
  | "client.cancelled"
  | "client.announcement"
  | "client.erased"
  | "admin.created"
  | "admin.updated"
  | "admin.cancelled"
  | "admin.erased"
  | "admin.privacy";

export interface QueueEntry {
  partitionKey: string;
  rowKey: string;
  kind: MailKind;
  to: string;
  ref: string;
  payload: string;
  /** 0 = e-mail lié à une action (prioritaire), 1 = envoi groupé. */
  priority: number;
  status: "pending" | "sending" | "sent" | "failed";
  attempts: number;
  nextAttemptAt: string;
  lockedUntil: string;
  lastError: string;
  batch: string;
  createdAt: string;
  sentAt: string;
  etag?: string;
}

export interface NewMail {
  kind: MailKind;
  to: string;
  ref: string;
  payload?: Record<string, unknown>;
  priority?: 0 | 1;
  batch?: string;
}

const PK = "mail";
const STATE_PK = "state";
const THROTTLE_RK = "throttle";
const MAX_ATTEMPTS = 8;
const LOCK_MS = 2 * 60_000;
/** Pause minimale entre deux envois, pour lisser le débit. */
const MIN_INTERVAL_MS = Number(process.env.MAIL_MIN_INTERVAL_MS) || 1000;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const nowIso = () => new Date().toISOString();

function rowKey(priority: number) {
  return `${priority}-${Date.now().toString().padStart(14, "0")}-${randomBytes(4).toString("hex")}`;
}

// ---------------------------------------------------------------- mise en file

export async function enqueue(mails: NewMail[]): Promise<string[]> {
  const t = await table(TABLES.mailQueue);
  const keys: string[] = [];
  for (const m of mails) {
    const entry: QueueEntry = {
      partitionKey: PK,
      rowKey: rowKey(m.priority ?? 0),
      kind: m.kind,
      to: m.to,
      ref: m.ref,
      payload: JSON.stringify(m.payload ?? {}),
      priority: m.priority ?? 0,
      status: "pending",
      attempts: 0,
      nextAttemptAt: nowIso(),
      lockedUntil: "",
      lastError: "",
      batch: m.batch ?? "",
      createdAt: nowIso(),
      sentAt: "",
    };
    await t.createEntity(entry);
    keys.push(entry.rowKey);
  }
  return keys;
}

/** Un e-mail par administrateur abonné aux notifications. */
export async function adminNotifications(kind: MailKind, ref: string, payload?: Record<string, unknown>): Promise<NewMail[]> {
  return (await listNotifiedAdmins()).map((a) => ({ kind, to: a.rowKey, ref, payload }));
}

/** Supprime les e-mails en attente d'une commande (après effacement), sauf ceux de type `keep`. */
export async function dropPendingForRef(ref: string, keep: MailKind[] = []) {
  const t = await table(TABLES.mailQueue);
  const filter = `PartitionKey eq '${PK}' and ref eq ${odata(ref)}`;
  for await (const e of t.listEntities<QueueEntry>({ queryOptions: { filter } })) {
    if (e.status === "sent" || keep.includes(e.kind)) continue;
    await t.deleteEntity(PK, e.rowKey!).catch(() => {});
  }
}

export async function clearQueue() {
  const t = await table(TABLES.mailQueue);
  for await (const e of t.listEntities({ queryOptions: { filter: `PartitionKey eq '${PK}'` } })) {
    await t.deleteEntity(PK, e.rowKey!).catch(() => {});
  }
}

// ---------------------------------------------------------------- construction de l'e-mail

async function findOrder(ref: string): Promise<OrderEntity | null> {
  try {
    const o = await getOrder(ref);
    return o.anonymized ? null : o;
  } catch (e) {
    if (e instanceof HttpError && e.status === 404) return null;
    throw e;
  }
}

async function build(e: QueueEntry, s: Settings): Promise<Mail | null> {
  const p = JSON.parse(e.payload || "{}");
  if (e.kind === "client.erased") return clientMails.erased({ email: e.to, firstName: p.firstName ?? "", ref: e.ref });
  if (e.kind === "admin.erased") return adminMails.erased(e.to, e.ref, s);
  if (e.kind === "admin.privacy") return adminMails.privacy(e.to, e.ref, { name: p.name ?? "", email: p.email ?? "", message: p.message ?? "" }, s);

  const order = await findOrder(e.ref);
  if (!order) return null; // commande effacée entre-temps : e-mail sans objet
  const mo = toMailOrder(order);
  switch (e.kind) {
    case "client.created":
      return clientMails.created(mo, s, tokenOf(order));
    case "client.updated":
      return clientMails.updated(mo, s, tokenOf(order));
    case "client.linkResent":
      return clientMails.linkResent(mo, s, tokenOf(order));
    case "client.cancelled":
      return clientMails.cancelled(mo, s, tokenOf(order));
    case "client.announcement":
      // Un message groupé ne concerne que les commandes encore actives.
      if (order.status !== "confirmed") return null;
      return clientMails.announcement(mo, s, tokenOf(order), p.subject, p.message);
    case "admin.created":
      return adminMails.created(e.to, mo, s, p.total ?? mo.quantity);
    case "admin.updated":
      return adminMails.updated(e.to, mo, s, p.previousQuantity ?? mo.quantity);
    case "admin.cancelled":
      return adminMails.cancelled(e.to, mo, s);
  }
  return null;
}

// ---------------------------------------------------------------- traitement

async function pausedUntil(): Promise<string | null> {
  const t = await table(TABLES.mailQueue);
  try {
    const e = await t.getEntity<{ until: string }>(STATE_PK, THROTTLE_RK);
    return e.until > nowIso() ? e.until : null;
  } catch (err) {
    if (isNotFound(err)) return null;
    throw err;
  }
}

async function pause(seconds: number) {
  const t = await table(TABLES.mailQueue);
  const until = new Date(Date.now() + seconds * 1000).toISOString();
  await t.upsertEntity({ partitionKey: STATE_PK, rowKey: THROTTLE_RK, until }, "Replace");
  return until;
}

function backoffMinutes(attempts: number) {
  return Math.min(60, 2 ** Math.max(0, attempts - 1)); // 1, 2, 4, 8, … 60 min
}

export interface ProcessResult {
  sent: string[];
  failed: number;
  throttledUntil: string | null;
}

/**
 * Envoie les e-mails dus, dans la limite de `budgetMs`.
 * Peut être appelé en parallèle sans double envoi (verrou optimiste par e-mail).
 */
export async function processQueue(ctx: InvocationContext, budgetMs = 15_000): Promise<ProcessResult> {
  const result: ProcessResult = { sent: [], failed: 0, throttledUntil: await pausedUntil() };
  if (result.throttledUntil) return result;

  const deadline = Date.now() + budgetMs;
  const t = await table(TABLES.mailQueue);
  const now = nowIso();
  const filter =
    `PartitionKey eq '${PK}' and ((status eq 'pending' and nextAttemptAt le ${odata(now)}) or ` +
    `(status eq 'sending' and lockedUntil le ${odata(now)}))`;

  const due: QueueEntry[] = [];
  for await (const e of t.listEntities<QueueEntry>({ queryOptions: { filter } })) {
    due.push(e as QueueEntry);
    if (due.length >= 100) break;
  }
  due.sort((a, b) => a.rowKey.localeCompare(b.rowKey)); // priorité, puis ancienneté

  const settings = await getSettings();
  for (const entry of due) {
    if (Date.now() > deadline) break;

    // Verrou : si un autre traitement a pris cet e-mail entre-temps, on passe.
    let e: QueueEntry;
    try {
      const { etag, ...rest } = entry;
      const locked = { ...rest, status: "sending" as const, lockedUntil: new Date(Date.now() + LOCK_MS).toISOString() };
      const res = await t.updateEntity(locked, "Replace", { etag });
      e = { ...locked, etag: res.etag };
    } catch (err: any) {
      if (err?.statusCode === 412 || err?.statusCode === 404) continue;
      throw err;
    }

    const save = async (patch: Partial<QueueEntry>) => {
      const { etag, ...rest } = e;
      await t.updateEntity({ ...rest, ...patch }, "Replace", { etag });
    };

    try {
      const mail = await build(e, settings);
      if (!mail) {
        await t.deleteEntity(PK, e.rowKey);
        continue;
      }
      await mailer().send(mail);
      // Une fois envoyé, on ne garde aucune donnée personnelle (pour les statistiques uniquement).
      await save({ status: "sent", sentAt: nowIso(), to: "", payload: "{}", lockedUntil: "", lastError: "" });
      result.sent.push(e.rowKey);
      if (Date.now() + MIN_INTERVAL_MS < deadline) await sleep(MIN_INTERVAL_MS);
    } catch (err) {
      if (err instanceof ThrottledError) {
        // Limite atteinte : on remet l'e-mail en attente (sans compter d'échec) et on suspend tout.
        const until = await pause(err.retryAfterSeconds);
        await save({ status: "pending", nextAttemptAt: until, lockedUntil: "" });
        result.throttledUntil = until;
        ctx.warn(`Limite d'envoi atteinte, reprise à ${until}`);
        break;
      }
      const attempts = e.attempts + 1;
      const message = ((err as Error)?.message ?? "Erreur inconnue").slice(0, 300);
      ctx.error(`Échec d'envoi (${e.kind} ${e.ref}, essai ${attempts}): ${message}`);
      if (attempts >= MAX_ATTEMPTS) {
        await save({ status: "failed", attempts, lastError: message, lockedUntil: "" });
        result.failed++;
      } else {
        const next = new Date(Date.now() + backoffMinutes(attempts) * 60_000).toISOString();
        await save({ status: "pending", attempts, nextAttemptAt: next, lastError: message, lockedUntil: "" });
      }
    }
  }
  return result;
}

/** Met en file puis tente un envoi immédiat. Renvoie true si le premier e-mail est parti. */
export async function sendNow(ctx: InvocationContext, mails: NewMail[], budgetMs = 8_000): Promise<boolean> {
  if (!mails.length) return true;
  const keys = await enqueue(mails);
  try {
    const r = await processQueue(ctx, budgetMs);
    return r.sent.includes(keys[0]);
  } catch (e) {
    // L'e-mail reste en file et sera envoyé plus tard.
    ctx.error(`Traitement de la file reporté: ${(e as Error).message}`);
    return false;
  }
}

// ---------------------------------------------------------------- suivi (admin)

export async function queueStatus() {
  const t = await table(TABLES.mailQueue);
  const counts = { pending: 0, failed: 0, sent: 0 };
  const failures: { id: string; kind: MailKind; to: string; ref: string; attempts: number; lastError: string; createdAt: string }[] = [];
  const batches = new Map<string, { batch: string; total: number; sent: number; pending: number; failed: number }>();
  let nextAttemptAt: string | null = null;

  for await (const e of t.listEntities<QueueEntry>({ queryOptions: { filter: `PartitionKey eq '${PK}'` } })) {
    const status = e.status === "sending" ? "pending" : e.status;
    counts[status]++;
    if (status === "pending" && (!nextAttemptAt || e.nextAttemptAt < nextAttemptAt)) nextAttemptAt = e.nextAttemptAt;
    if (status === "failed") {
      failures.push({ id: e.rowKey!, kind: e.kind, to: e.to, ref: e.ref, attempts: e.attempts, lastError: e.lastError, createdAt: e.createdAt });
    }
    if (e.batch) {
      const b = batches.get(e.batch) ?? { batch: e.batch, total: 0, sent: 0, pending: 0, failed: 0 };
      b.total++;
      b[status]++;
      batches.set(e.batch, b);
    }
  }
  return {
    ...counts,
    nextAttemptAt,
    pausedUntil: await pausedUntil(),
    failures,
    batches: [...batches.values()].sort((a, b) => b.batch.localeCompare(a.batch)),
  };
}

/** Remet les e-mails en échec dans la file (tous, ou un seul). */
export async function retryFailed(id?: string): Promise<number> {
  const t = await table(TABLES.mailQueue);
  let n = 0;
  const filter = `PartitionKey eq '${PK}' and status eq 'failed'` + (id ? ` and RowKey eq ${odata(id)}` : "");
  for await (const e of t.listEntities<QueueEntry>({ queryOptions: { filter } })) {
    const { etag, ...rest } = e as QueueEntry;
    await t.updateEntity({ ...rest, status: "pending", attempts: 0, nextAttemptAt: nowIso(), lastError: "" }, "Replace", { etag });
    n++;
  }
  return n;
}
