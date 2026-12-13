import type { InvocationContext } from "@azure/functions";
import { config } from "./config";
import { decryptToken, encryptToken, generateRef, generateToken, hashToken } from "./crypto";
import { HttpError } from "./http";
import { listNotifiedAdmins } from "./admins";
import type { Mail } from "./mail/sender";
import { mailer } from "./mail/sender";
import type { MailOrder } from "./mail/templates";
import type { Settings } from "./settings";
import { odata, table, TABLES } from "./storage";
import type { CreateOrderInput, UpdateOrderInput } from "./validation";

export type OrderStatus = "confirmed" | "collected" | "cancelled";

export interface OrderEntity {
  partitionKey: string;
  rowKey: string; // = ref
  firstName: string;
  lastName: string;
  email: string;
  phone?: string;
  quantity: number;
  comment?: string;
  status: OrderStatus;
  tokenHash: string;
  tokenEnc: string;
  consentAt: string;
  createdAt: string;
  updatedAt: string;
  cancelledAt?: string;
  collectedAt?: string;
  adminNote?: string;
  anonymized?: boolean;
  etag?: string;
}

export function toMailOrder(e: OrderEntity): MailOrder {
  return {
    ref: e.rowKey,
    firstName: e.firstName,
    lastName: e.lastName,
    email: e.email,
    phone: e.phone || undefined,
    quantity: e.quantity,
    comment: e.comment || undefined,
  };
}

/** Vue renvoyée au client via son lien personnel. */
export function toClientView(e: OrderEntity) {
  return {
    ref: e.rowKey,
    firstName: e.firstName,
    lastName: e.lastName,
    email: e.email,
    phone: e.phone ?? "",
    quantity: e.quantity,
    comment: e.comment ?? "",
    status: e.status,
    createdAt: e.createdAt,
    updatedAt: e.updatedAt,
  };
}

/** Vue complète pour l'administration (sans jeton). */
export function toAdminView(e: OrderEntity) {
  return {
    ...toClientView(e),
    adminNote: e.adminNote ?? "",
    cancelledAt: e.cancelledAt ?? null,
    collectedAt: e.collectedAt ?? null,
    anonymized: !!e.anonymized,
  };
}

export function tokenOf(e: OrderEntity): string {
  return decryptToken(e.tokenEnc, config.appSecret);
}

export async function createOrder(input: CreateOrderInput): Promise<{ order: OrderEntity; token: string }> {
  const t = await table(TABLES.orders);
  const token = generateToken();
  const now = new Date().toISOString();
  for (let attempt = 0; attempt < 5; attempt++) {
    const order: OrderEntity = {
      partitionKey: config.campaign,
      rowKey: generateRef(),
      firstName: input.firstName,
      lastName: input.lastName,
      email: input.email,
      phone: input.phone ?? "",
      quantity: input.quantity,
      comment: input.comment ?? "",
      status: "confirmed",
      tokenHash: hashToken(token),
      tokenEnc: encryptToken(token, config.appSecret),
      consentAt: now,
      createdAt: now,
      updatedAt: now,
    };
    try {
      await t.createEntity(order);
      return { order, token };
    } catch (e: any) {
      if (e?.statusCode !== 409) throw e; // collision de référence : on réessaie
    }
  }
  throw new Error("Impossible de générer une référence unique");
}

export async function findByToken(token: string | null | undefined): Promise<OrderEntity> {
  if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) throw new HttpError(404, "Lien invalide ou expiré.", "not_found");
  const t = await table(TABLES.orders);
  const filter = `PartitionKey eq ${odata(config.campaign)} and tokenHash eq ${odata(hashToken(token))}`;
  for await (const e of t.listEntities<OrderEntity>({ queryOptions: { filter } })) {
    if (!e.anonymized) return e as OrderEntity;
  }
  throw new HttpError(404, "Lien invalide ou expiré.", "not_found");
}

export async function findActiveByEmail(email: string): Promise<OrderEntity[]> {
  const t = await table(TABLES.orders);
  const filter = `PartitionKey eq ${odata(config.campaign)} and email eq ${odata(email)}`;
  const out: OrderEntity[] = [];
  for await (const e of t.listEntities<OrderEntity>({ queryOptions: { filter } })) {
    if (!e.anonymized) out.push(e as OrderEntity);
  }
  return out;
}

export async function listOrders(): Promise<OrderEntity[]> {
  const t = await table(TABLES.orders);
  const out: OrderEntity[] = [];
  const filter = `PartitionKey eq ${odata(config.campaign)}`;
  for await (const e of t.listEntities<OrderEntity>({ queryOptions: { filter } })) out.push(e as OrderEntity);
  out.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return out;
}

export async function getOrder(ref: string): Promise<OrderEntity> {
  const t = await table(TABLES.orders);
  try {
    return (await t.getEntity<OrderEntity>(config.campaign, ref)) as OrderEntity;
  } catch (e: any) {
    if (e?.statusCode === 404) throw new HttpError(404, "Commande introuvable.");
    throw e;
  }
}

export async function saveOrder(e: OrderEntity): Promise<OrderEntity> {
  const t = await table(TABLES.orders);
  e.updatedAt = new Date().toISOString();
  const { etag, ...entity } = e;
  try {
    const res = await t.updateEntity(entity, "Replace", etag ? { etag } : undefined);
    return { ...e, etag: res.etag };
  } catch (err: any) {
    if (err?.statusCode === 412) {
      throw new HttpError(409, "La commande a été modifiée entre-temps. Rechargez la page et réessayez.");
    }
    throw err;
  }
}

export function totalActiveCalendars(orders: OrderEntity[]): number {
  return orders.filter((o) => o.status !== "cancelled").reduce((n, o) => n + o.quantity, 0);
}

export function assertEditable(order: OrderEntity, open: boolean) {
  if (order.status === "cancelled") throw new HttpError(409, "Cette précommande est annulée.");
  if (order.status === "collected") throw new HttpError(409, "Cette précommande a déjà été retirée.");
  if (!open) {
    throw new HttpError(409, "Les précommandes sont clôturées : la commande ne peut plus être modifiée en ligne. Contactez l'accueil.");
  }
}

export function applyUpdate(order: OrderEntity, input: UpdateOrderInput) {
  order.firstName = input.firstName;
  order.lastName = input.lastName;
  order.phone = input.phone ?? "";
  order.quantity = input.quantity;
  order.comment = input.comment ?? "";
}

/**
 * Droit à l'effacement.
 * - Commande non retirée : la ligne est supprimée.
 * - Commande déjà retirée (donc payée) : on garde une trace anonymisée (référence, quantité, dates)
 *   pour la cohérence de la caisse, sans aucune donnée personnelle.
 */
export async function eraseOrder(order: OrderEntity): Promise<"deleted" | "anonymized"> {
  const t = await table(TABLES.orders);
  if (order.status !== "collected") {
    await t.deleteEntity(order.partitionKey, order.rowKey);
    return "deleted";
  }
  const anon: OrderEntity = {
    ...order,
    firstName: "—",
    lastName: "—",
    email: "",
    phone: "",
    comment: "",
    adminNote: "",
    tokenHash: "",
    tokenEnc: "",
    anonymized: true,
  };
  await saveOrder({ ...anon, etag: undefined });
  return "anonymized";
}

// ---------------------------------------------------------------- envoi d'e-mails

/** Envoie un e-mail sans faire échouer l'action en cas de problème d'envoi. */
export async function trySend(ctx: InvocationContext, mail: Mail): Promise<boolean> {
  try {
    await mailer().send(mail);
    return true;
  } catch (e) {
    ctx.error(`Échec d'envoi d'e-mail: ${(e as Error).message}`);
    return false;
  }
}

export async function notifyAdmins(
  ctx: InvocationContext,
  build: (to: string, s: Settings) => Mail,
  settings: Settings,
) {
  const admins = await listNotifiedAdmins();
  await Promise.all(admins.map((a) => trySend(ctx, build(a.rowKey, settings))));
}
