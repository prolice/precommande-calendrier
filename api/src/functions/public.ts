import { app, type HttpRequest } from "@azure/functions";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { audit } from "../lib/audit";
import { safeEqual } from "../lib/crypto";
import { clientIp, handle, HttpError, json, readJson } from "../lib/http";
import { adminNotifications, dropPendingForRef, processQueue, sendNow } from "../lib/mailQueue";
import {
  applyUpdate,
  assertEditable,
  createOrder,
  eraseOrder,
  findActiveByEmail,
  findByToken,
  listOrders,
  saveOrder,
  toClientView,
  totalActiveCalendars,
} from "../lib/orders";
import { rateLimit } from "../lib/rateLimit";
import { getSettings, ordersOpen, publicSettings } from "../lib/settings";
import { createOrderSchema, privacyRequestSchema, resendLinkSchema, updateOrderSchema } from "../lib/validation";

const orderToken = (req: HttpRequest) => req.headers.get("x-order-token");

// GET /api/public/settings
app.http("publicSettings", {
  route: "public/settings",
  methods: ["GET"],
  authLevel: "anonymous",
  handler: handle(async () => json(publicSettings(await getSettings()))),
});

// POST /api/orders — nouvelle précommande
app.http("orderCreate", {
  route: "orders",
  methods: ["POST"],
  authLevel: "anonymous",
  handler: handle(async (req, ctx) => {
    await rateLimit("order-create", clientIp(req), 5, 3600);
    const input = await readJson(req, createOrderSchema);

    // Champ piège rempli : on simule un succès sans rien enregistrer.
    if (input.website) return json({ ok: true, ref: "CAL-000000", mailSent: true }, 201);

    const settings = await getSettings();
    if (!ordersOpen(settings)) throw new HttpError(409, "Les précommandes sont clôturées.", "closed");
    if (input.quantity > settings.maxQuantity) {
      throw new HttpError(400, `Maximum ${settings.maxQuantity} calendriers par commande.`);
    }

    const { order, token } = await createOrder(input);
    const ref = order.rowKey;
    await audit("order.created", "client", ref, `qty=${order.quantity}`);

    const total = totalActiveCalendars(await listOrders());
    const mailSent = await sendNow(ctx, [
      { kind: "client.created", to: order.email, ref },
      ...(await adminNotifications("admin.created", ref, { total })),
    ]);

    return json({ ok: true, ref, token, mailSent }, 201);
  }),
});

// POST /api/orders/resend-link — lien perdu
app.http("orderResendLink", {
  route: "orders/resend-link",
  methods: ["POST"],
  authLevel: "anonymous",
  handler: handle(async (req, ctx) => {
    await rateLimit("resend-ip", clientIp(req), 5, 3600);
    const input = await readJson(req, resendLinkSchema);
    const answer = json({
      ok: true,
      message: "Si une précommande existe pour cette adresse, un e-mail contenant le lien vient d'être envoyé.",
    });
    if (input.website) return answer;
    await rateLimit("resend-email", input.email, 3, 3600);

    const orders = await findActiveByEmail(input.email);
    await sendNow(ctx, orders.map((o) => ({ kind: "client.linkResent" as const, to: o.email, ref: o.rowKey })));
    for (const o of orders) await audit("order.link_resent", "client", o.rowKey);
    // Réponse identique que l'adresse soit connue ou non.
    return answer;
  }),
});

// POST /api/privacy-request — demande « vie privée », transmise aux administrateurs (qui la transfèrent au DPO)
app.http("privacyRequest", {
  route: "privacy-request",
  methods: ["POST"],
  authLevel: "anonymous",
  handler: handle(async (req, ctx) => {
    await rateLimit("privacy-ip", clientIp(req), 3, 3600);
    const input = await readJson(req, privacyRequestSchema);
    const answer = json({ ok: true, message: "Votre demande a bien été transmise. Nous vous répondrons par e-mail." });
    if (input.website) return answer;
    await rateLimit("privacy-email", input.email, 3, 86400);
    const ref = `VP-${randomBytes(3).toString("hex").toUpperCase()}`;
    const mails = await adminNotifications("admin.privacy", ref, { name: input.name, email: input.email, message: input.message });
    if (!mails.length) throw new HttpError(503, "Le service est momentanément indisponible. Adressez-vous à l'accueil de la maison de repos.");
    await sendNow(ctx, mails);
    await audit("privacy.request", "client", ref);
    return answer;
  }),
});

// GET / PUT /api/orders/me — consultation et modification via le lien personnel
app.http("orderMe", {
  route: "orders/me",
  methods: ["GET", "PUT"],
  authLevel: "anonymous",
  handler: handle(async (req, ctx) => {
    const order = await findByToken(orderToken(req));
    const settings = await getSettings();
    const open = ordersOpen(settings);

    if (req.method === "GET") {
      return json({
        order: toClientView(order),
        settings: publicSettings(settings),
        canEdit: order.status === "confirmed" && open,
        canCancel: order.status === "confirmed",
      });
    }

    await rateLimit("order-update", clientIp(req), 30, 3600);
    assertEditable(order, open);
    const input = await readJson(req, updateOrderSchema);
    if (input.quantity > settings.maxQuantity) {
      throw new HttpError(400, `Maximum ${settings.maxQuantity} calendriers par commande.`);
    }
    const previousQuantity = order.quantity;
    applyUpdate(order, input);
    const saved = await saveOrder(order);
    await audit("order.updated", "client", saved.rowKey, `qty=${previousQuantity}->${saved.quantity}`);

    await sendNow(ctx, [
      { kind: "client.updated", to: saved.email, ref: saved.rowKey },
      ...(await adminNotifications("admin.updated", saved.rowKey, { previousQuantity })),
    ]);
    return json({ ok: true, order: toClientView(saved) });
  }),
});

// POST /api/orders/me/cancel — annulation (possible même après clôture, tant que non retirée)
app.http("orderCancel", {
  route: "orders/me/cancel",
  methods: ["POST"],
  authLevel: "anonymous",
  handler: handle(async (req, ctx) => {
    const order = await findByToken(orderToken(req));
    if (order.status !== "confirmed") throw new HttpError(409, "Cette précommande ne peut plus être annulée en ligne.");

    order.status = "cancelled";
    order.cancelledAt = new Date().toISOString();
    const saved = await saveOrder(order);
    await audit("order.cancelled", "client", saved.rowKey);

    await sendNow(ctx, [
      { kind: "client.cancelled", to: saved.email, ref: saved.rowKey },
      ...(await adminNotifications("admin.cancelled", saved.rowKey)),
    ]);
    return json({ ok: true, order: toClientView(saved) });
  }),
});

// POST /api/orders/me/erase — droit à l'effacement (RGPD)
app.http("orderErase", {
  route: "orders/me/erase",
  methods: ["POST"],
  authLevel: "anonymous",
  handler: handle(async (req, ctx) => {
    await readJson(req, z.object({ confirm: z.literal(true) }));
    const order = await findByToken(orderToken(req));
    const { email, firstName, rowKey: ref } = order;

    const result = await eraseOrder(order);
    await dropPendingForRef(ref);
    await audit("order.erased", "client", ref, result);

    // Dernier e-mail à cette adresse : elle n'est conservée que le temps de l'envoi.
    await sendNow(ctx, [
      { kind: "client.erased", to: email, ref, payload: { firstName } },
      ...(await adminNotifications("admin.erased", ref)),
    ]);
    return json({ ok: true });
  }),
});

// POST /api/queue/process — relance périodique de la file d'e-mails (GitHub Actions, clé secrète)
app.http("queueProcess", {
  route: "queue/process",
  methods: ["POST"],
  authLevel: "anonymous",
  handler: handle(async (req, ctx) => {
    const key = process.env.QUEUE_KEY;
    const given = req.headers.get("x-queue-key") ?? "";
    if (!key || !safeEqual(given, key)) throw new HttpError(404, "Introuvable.");
    const r = await processQueue(ctx, 25_000);
    return json({ ok: true, sent: r.sent.length, failed: r.failed, throttledUntil: r.throttledUntil });
  }),
});
