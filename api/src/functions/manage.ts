import { app } from "@azure/functions";
import { z } from "zod";
import {
  clearSessionCookie,
  getAdmin,
  listAdmins,
  requireAdmin,
  saveAdmin,
  sessionCookie,
  toAdminPublic,
  ADMIN_PK,
  type AdminEntity,
} from "../lib/admins";
import { audit } from "../lib/audit";
import { config } from "../lib/config";
import { DUMMY_PASSWORD_HASH, hashPassword, verifyPassword } from "../lib/crypto";
import { clientIp, handle, HttpError, json, readJson } from "../lib/http";
import { clientMails } from "../lib/mail/templates";
import {
  eraseOrder,
  getOrder,
  listOrders,
  saveOrder,
  toAdminView,
  tokenOf,
  toMailOrder,
  totalActiveCalendars,
  trySend,
} from "../lib/orders";
import { rateLimit } from "../lib/rateLimit";
import { getSettings, ordersOpen, saveSettings, todayInBrussels } from "../lib/settings";
import { table, TABLES } from "../lib/storage";
import {
  adminOrderPatchSchema,
  changePasswordSchema,
  createAdminSchema,
  loginSchema,
  patchAdminSchema,
  settingsSchema,
} from "../lib/validation";

const MAX_FAILED_LOGINS = 5;
const LOCK_MINUTES = 15;

// ---------------------------------------------------------------- authentification

app.http("manageLogin", {
  route: "manage/login",
  methods: ["POST"],
  authLevel: "anonymous",
  handler: handle(async (req) => {
    await rateLimit("login-ip", clientIp(req), 20, 900);
    const { email, password } = await readJson(req, loginSchema);
    const generic = new HttpError(401, "Adresse e-mail ou mot de passe incorrect, ou compte temporairement bloqué.");

    const admin = await getAdmin(email);
    // Vérification exécutée même si le compte n'existe pas (temps de réponse constant).
    const ok = await verifyPassword(password, admin?.passwordHash ?? DUMMY_PASSWORD_HASH);
    if (!admin || !admin.active) throw generic;
    if (admin.lockedUntil && admin.lockedUntil > new Date().toISOString()) throw generic;

    if (!ok) {
      admin.failedLogins = (admin.failedLogins ?? 0) + 1;
      if (admin.failedLogins >= MAX_FAILED_LOGINS) {
        admin.lockedUntil = new Date(Date.now() + LOCK_MINUTES * 60_000).toISOString();
        admin.failedLogins = 0;
      }
      await saveAdmin(admin);
      await audit("admin.login_failed", admin.rowKey);
      throw generic;
    }

    admin.failedLogins = 0;
    admin.lockedUntil = "";
    admin.lastLoginAt = new Date().toISOString();
    await saveAdmin(admin);
    await audit("admin.login", admin.rowKey);
    return json({ ok: true, admin: toAdminPublic(admin) }, 200, { "Set-Cookie": sessionCookie(admin) });
  }),
});

app.http("manageLogout", {
  route: "manage/logout",
  methods: ["POST"],
  authLevel: "anonymous",
  handler: handle(async () => json({ ok: true }, 200, { "Set-Cookie": clearSessionCookie() })),
});

app.http("manageMe", {
  route: "manage/me",
  methods: ["GET"],
  authLevel: "anonymous",
  handler: handle(async (req) => json({ admin: toAdminPublic(await requireAdmin(req)) })),
});

app.http("managePassword", {
  route: "manage/password",
  methods: ["POST"],
  authLevel: "anonymous",
  handler: handle(async (req) => {
    const admin = await requireAdmin(req);
    const { currentPassword, newPassword } = await readJson(req, changePasswordSchema);
    if (!(await verifyPassword(currentPassword, admin.passwordHash))) {
      throw new HttpError(400, "Mot de passe actuel incorrect.");
    }
    admin.passwordHash = await hashPassword(newPassword);
    admin.sessionVersion = (admin.sessionVersion ?? 0) + 1; // déconnecte les autres sessions
    await saveAdmin(admin);
    await audit("admin.updated", admin.rowKey, undefined, "password");
    return json({ ok: true }, 200, { "Set-Cookie": sessionCookie(admin) });
  }),
});

// ---------------------------------------------------------------- commandes

app.http("manageOrders", {
  route: "manage/orders",
  methods: ["GET"],
  authLevel: "anonymous",
  handler: handle(async (req) => {
    await requireAdmin(req);
    const orders = await listOrders();
    const settings = await getSettings();
    const active = orders.filter((o) => o.status !== "cancelled");
    return json({
      orders: orders.map(toAdminView),
      stats: {
        orders: active.length,
        calendars: totalActiveCalendars(orders),
        collected: orders.filter((o) => o.status === "collected").reduce((n, o) => n + o.quantity, 0),
        cancelled: orders.filter((o) => o.status === "cancelled").length,
      },
      open: ordersOpen(settings),
      purgeDue: !!settings.purgeAfter && todayInBrussels() >= settings.purgeAfter,
    });
  }),
});

app.http("manageOrder", {
  route: "manage/orders/{ref}",
  methods: ["PATCH", "DELETE"],
  authLevel: "anonymous",
  handler: handle(async (req) => {
    const admin = await requireAdmin(req);
    const order = await getOrder(req.params.ref);
    if (order.anonymized) throw new HttpError(409, "Cette commande est anonymisée.");

    if (req.method === "DELETE") {
      // Effacement demandé par le client par un autre canal (téléphone, accueil...).
      const result = await eraseOrder(order);
      await audit("order.erased", admin.rowKey, order.rowKey, `${result} (admin)`);
      return json({ ok: true, result });
    }

    const patch = await readJson(req, adminOrderPatchSchema);
    const changes: string[] = [];
    if (patch.status && patch.status !== order.status) {
      changes.push(`status=${order.status}->${patch.status}`);
      order.status = patch.status;
      const now = new Date().toISOString();
      if (patch.status === "collected") order.collectedAt = now;
      if (patch.status === "cancelled") order.cancelledAt = now;
      if (patch.status === "confirmed") {
        order.collectedAt = "";
        order.cancelledAt = "";
      }
    }
    if (patch.quantity !== undefined && patch.quantity !== order.quantity) {
      changes.push(`qty=${order.quantity}->${patch.quantity}`);
      order.quantity = patch.quantity;
    }
    if (patch.adminNote !== undefined) {
      if (patch.adminNote !== (order.adminNote ?? "")) changes.push("note");
      order.adminNote = patch.adminNote;
    }
    const saved = await saveOrder(order);
    await audit("order.admin_updated", admin.rowKey, saved.rowKey, changes.join(", "));
    return json({ ok: true, order: toAdminView(saved) });
  }),
});

/** Neutralise les formules quand le CSV est ouvert dans Excel. */
function csvCell(v: unknown): string {
  let s = v == null ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

function brusselsDateTime(iso?: string): string {
  if (!iso) return "";
  return new Intl.DateTimeFormat("fr-BE", {
    timeZone: "Europe/Brussels",
    dateStyle: "short",
    timeStyle: "short",
  }).format(new Date(iso));
}

const STATUS_LABEL: Record<string, string> = {
  confirmed: "Confirmée",
  collected: "Retirée et payée",
  cancelled: "Annulée",
};

app.http("manageExport", {
  route: "manage/export",
  methods: ["GET"],
  authLevel: "anonymous",
  handler: handle(async (req) => {
    const admin = await requireAdmin(req);
    const settings = await getSettings();
    const orders = await listOrders();
    const header = ["Référence", "Nom", "Prénom", "E-mail", "Téléphone", "Calendriers", "Montant", "Statut", "Commentaire", "Note interne", "Créée le", "Retirée le"];
    const lines = [header.map(csvCell).join(";")];
    for (const o of orders) {
      lines.push(
        [
          o.rowKey,
          o.lastName,
          o.firstName,
          o.email,
          o.phone,
          o.quantity,
          settings.unitPrice != null ? (settings.unitPrice * o.quantity).toFixed(2).replace(".", ",") : "",
          STATUS_LABEL[o.status] ?? o.status,
          o.comment,
          o.adminNote,
          brusselsDateTime(o.createdAt),
          brusselsDateTime(o.collectedAt),
        ]
          .map(csvCell)
          .join(";"),
      );
    }
    await audit("order.admin_updated", admin.rowKey, undefined, "export csv");
    return {
      status: 200,
      // BOM UTF-8 + séparateur « ; » : ouverture directe dans Excel (configuration belge/française).
      body: "﻿" + lines.join("\r\n"),
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="precommandes-calendrier-${config.campaign}-${todayInBrussels()}.csv"`,
        "Cache-Control": "no-store",
      },
    };
  }),
});

// Message groupé aux clients (p.ex. prix définitif, calendrier disponible).
app.http("manageAnnounce", {
  route: "manage/announce",
  methods: ["POST"],
  authLevel: "anonymous",
  handler: handle(async (req, ctx) => {
    const admin = await requireAdmin(req);
    const { subject, message, testOnly } = await readJson(
      req,
      z.object({
        subject: z.string().trim().min(3).max(150),
        message: z.string().trim().min(3).max(3000),
        testOnly: z.boolean().default(false),
      }),
    );
    const settings = await getSettings();
    const targets = (await listOrders()).filter((o) => o.status === "confirmed" && !o.anonymized);

    if (testOnly) {
      // Aperçu envoyé à l'admin, avec les données de la première commande (ou un exemple).
      const sample = targets[0];
      const mo = sample
        ? { ...toMailOrder(sample), email: admin.rowKey }
        : { ref: "CAL-EXEMPLE", firstName: "Prénom", lastName: "Nom", email: admin.rowKey, quantity: 2 };
      const mail = clientMails.announcement(mo, settings, "exemple-de-lien-non-valide", `[TEST] ${subject}`, message);
      await trySend(ctx, mail);
      return json({ ok: true, sent: 1, targets: targets.length });
    }

    let sent = 0;
    for (const o of targets) {
      if (await trySend(ctx, clientMails.announcement(toMailOrder(o), settings, tokenOf(o), subject, message))) sent++;
    }
    await audit("orders.price_announced", admin.rowKey, undefined, `sent=${sent}/${targets.length}`);
    return json({ ok: true, sent, targets: targets.length });
  }),
});

// Purge de fin d'opération : suppression de toutes les données personnelles.
app.http("managePurge", {
  route: "manage/purge",
  methods: ["POST"],
  authLevel: "anonymous",
  handler: handle(async (req) => {
    const admin = await requireAdmin(req);
    await readJson(req, z.object({ confirm: z.literal("PURGER") }));
    let count = 0;
    for (const o of await listOrders()) {
      const t = await table(TABLES.orders);
      await t.deleteEntity(o.partitionKey, o.rowKey);
      count++;
    }
    await audit("orders.purged", admin.rowKey, undefined, `count=${count}`);
    return json({ ok: true, count });
  }),
});

// ---------------------------------------------------------------- paramètres

app.http("manageSettings", {
  route: "manage/settings",
  methods: ["GET", "PUT"],
  authLevel: "anonymous",
  handler: handle(async (req) => {
    const admin = await requireAdmin(req);
    if (req.method === "GET") return json({ settings: await getSettings() });
    const input = await readJson(req, settingsSchema);
    const saved = await saveSettings(input);
    await audit("settings.updated", admin.rowKey);
    return json({ ok: true, settings: saved });
  }),
});

// ---------------------------------------------------------------- administrateurs

app.http("manageUsers", {
  route: "manage/users",
  methods: ["GET", "POST"],
  authLevel: "anonymous",
  handler: handle(async (req) => {
    const admin = await requireAdmin(req);
    if (req.method === "GET") return json({ users: (await listAdmins()).map(toAdminPublic) });

    const input = await readJson(req, createAdminSchema);
    if (await getAdmin(input.email)) throw new HttpError(409, "Cet administrateur existe déjà.");
    const created: AdminEntity = {
      partitionKey: ADMIN_PK,
      rowKey: input.email,
      displayName: input.displayName,
      passwordHash: await hashPassword(input.password),
      notify: input.notify ?? true,
      active: true,
      failedLogins: 0,
      createdAt: new Date().toISOString(),
      sessionVersion: 0,
    };
    await saveAdmin(created);
    await audit("admin.created", admin.rowKey, undefined, input.email);
    return json({ ok: true, user: toAdminPublic(created) }, 201);
  }),
});

app.http("manageUser", {
  route: "manage/users/{email}",
  methods: ["PATCH"],
  authLevel: "anonymous",
  handler: handle(async (req) => {
    const admin = await requireAdmin(req);
    const target = await getAdmin(decodeURIComponent(req.params.email).toLowerCase());
    if (!target) throw new HttpError(404, "Administrateur introuvable.");
    const patch = await readJson(req, patchAdminSchema);

    if (patch.active === false) {
      if (target.rowKey === admin.rowKey) throw new HttpError(400, "Vous ne pouvez pas désactiver votre propre compte.");
      target.active = false;
      target.sessionVersion = (target.sessionVersion ?? 0) + 1;
    } else if (patch.active === true) {
      target.active = true;
      target.failedLogins = 0;
      target.lockedUntil = "";
    }
    if (patch.notify !== undefined) target.notify = patch.notify;
    if (patch.displayName) target.displayName = patch.displayName;
    if (patch.password) {
      target.passwordHash = await hashPassword(patch.password);
      target.sessionVersion = (target.sessionVersion ?? 0) + 1;
      target.failedLogins = 0;
      target.lockedUntil = "";
    }
    await saveAdmin(target);
    await audit("admin.updated", admin.rowKey, undefined, target.rowKey);
    return json({ ok: true, user: toAdminPublic(target) });
  }),
});

app.http("manageAudit", {
  route: "manage/audit",
  methods: ["GET"],
  authLevel: "anonymous",
  handler: handle(async (req) => {
    await requireAdmin(req);
    const t = await table(TABLES.audit);
    const items: unknown[] = [];
    for await (const e of t.listEntities<any>({ queryOptions: { filter: `PartitionKey eq '${config.campaign}'` } })) {
      items.push({ at: e.at, action: e.action, actor: e.actor, ref: e.ref, detail: e.detail });
      if (items.length >= 200) break;
    }
    return json({ items });
  }),
});
