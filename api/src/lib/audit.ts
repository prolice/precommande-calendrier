import { randomUUID } from "node:crypto";
import { config } from "./config";
import { table, TABLES } from "./storage";

export type AuditAction =
  | "order.created"
  | "order.updated"
  | "order.cancelled"
  | "order.erased"
  | "order.link_resent"
  | "privacy.request"
  | "order.admin_updated"
  | "orders.price_announced"
  | "orders.purged"
  | "admin.login"
  | "admin.login_failed"
  | "admin.created"
  | "admin.updated"
  | "settings.updated";

/**
 * Journal d'activité. Ne contient JAMAIS de données personnelles de client :
 * seulement la référence de commande et l'acteur (« client » ou e-mail de l'admin).
 */
export async function audit(action: AuditAction, actor: string, ref?: string, detail?: string) {
  try {
    const t = await table(TABLES.audit);
    // RowKey décroissante pour lister les événements récents en premier.
    const rowKey = `${(9999999999999 - Date.now()).toString().padStart(13, "0")}-${randomUUID().slice(0, 8)}`;
    await t.createEntity({
      partitionKey: config.campaign,
      rowKey,
      action,
      actor,
      ref: ref ?? "",
      detail: detail ?? "",
      at: new Date().toISOString(),
    });
  } catch {
    // L'audit ne doit jamais faire échouer l'action principale.
  }
}
