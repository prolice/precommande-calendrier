import { app, type HttpRequest } from "@azure/functions";
import { audit } from "../lib/audit";
import { clientIp, handle, HttpError, json, readJson } from "../lib/http";
import { adminMails, clientMails } from "../lib/mail/templates";
import {
  applyUpdate,
  assertEditable,
  createOrder,
  eraseOrder,
  findActiveByEmail,
  findByToken,
  listOrders,
  notifyAdmins,
  saveOrder,
  toClientView,
  tokenOf,
  toMailOrder,
  totalActiveCalendars,
  trySend,
} from "../lib/orders";
import { rateLimit } from "../lib/rateLimit";
import { getSettings, ordersOpen, publicSettings } from "../lib/settings";
import { createOrderSchema, resendLinkSchema, updateOrderSchema } from "../lib/validation";
import { z } from "zod";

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
    await audit("order.created", "client", order.rowKey, `qty=${order.quantity}`);

    const mo = toMailOrder(order);
    const mailSent = await trySend(ctx, clientMails.created(mo, settings, token));
    const total = totalActiveCalendars(await listOrders());
    await notifyAdmins(ctx, (to, s) => adminMails.created(to, mo, s, total), settings);

    return json({ ok: true, ref: order.rowKey, token, mailSent }, 201);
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

    const settings = await getSettings();
    for (const order of await findActiveByEmail(input.email)) {
      await trySend(ctx, clientMails.linkResent(toMailOrder(order), settings, tokenOf(order)));
      await audit("order.link_resent", "client", order.rowKey);
    }
    // Réponse identique que l'adresse soit connue ou non.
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

    const mo = toMailOrder(saved);
    await trySend(ctx, clientMails.updated(mo, settings, orderToken(req)!));
    await notifyAdmins(ctx, (to, s) => adminMails.updated(to, mo, s, previousQuantity), settings);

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
    const settings = await getSettings();

    order.status = "cancelled";
    order.cancelledAt = new Date().toISOString();
    const saved = await saveOrder(order);
    await audit("order.cancelled", "client", saved.rowKey);

    const mo = toMailOrder(saved);
    await trySend(ctx, clientMails.cancelled(mo, settings, orderToken(req)!));
    await notifyAdmins(ctx, (to, s) => adminMails.cancelled(to, mo, s), settings);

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
    const settings = await getSettings();
    const { email, firstName, rowKey: ref } = order;

    const result = await eraseOrder(order);
    await audit("order.erased", "client", ref, result);

    // Dernier e-mail envoyé à cette adresse, qui n'est plus conservée nulle part ensuite.
    await trySend(ctx, clientMails.erased({ email, firstName, ref }));
    await notifyAdmins(ctx, (to, s) => adminMails.erased(to, ref, s), settings);

    return json({ ok: true });
  }),
});
