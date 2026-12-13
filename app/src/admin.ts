import { $, api, ApiError, el, formatDate, notice, setBusy, showFieldErrors } from "./api";

type Status = "confirmed" | "collected" | "cancelled";
interface AdminOrder {
  ref: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  quantity: number;
  comment: string;
  status: Status;
  createdAt: string;
  adminNote: string;
  collectedAt: string | null;
  anonymized: boolean;
}
interface OrdersResponse {
  orders: AdminOrder[];
  stats: { orders: number; calendars: number; collected: number; cancelled: number };
  open: boolean;
  purgeDue: boolean;
}
interface AdminUser {
  email: string;
  displayName: string;
  notify: boolean;
  active: boolean;
  lastLoginAt: string | null;
}
interface Settings {
  isOpen: boolean;
  closingDate: string | null;
  maxQuantity: number;
  unitPrice: number | null;
  priceNote: string;
  pickupInfo: string;
  contactInfo: string;
  purgeAfter: string | null;
}

const STATUS_LABEL: Record<Status, string> = { confirmed: "Confirmée", collected: "Retirée et payée", cancelled: "Annulée" };
const appNotice = $("#app-notice");
let me: AdminUser | null = null;
let orders: AdminOrder[] = [];

/** Toute réponse 401 renvoie à l'écran de connexion. */
async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  try {
    return await api<T>(path, init);
  } catch (e) {
    if ((e as ApiError).status === 401 && path !== "manage/login") showLogin((e as Error).message);
    throw e;
  }
}

function flash(kind: "ok" | "err", msg: string) {
  notice(appNotice, kind, msg);
  if (kind === "ok") setTimeout(() => appNotice.textContent === msg && (appNotice.className = "notice", (appNotice.textContent = "")), 5000);
}

// ---------------------------------------------------------------- connexion

function showLogin(msg?: string) {
  $("#app-view").classList.add("hidden");
  $("#login-view").classList.remove("hidden");
  if (msg) notice($("#login-notice"), "err", msg);
  ($("#login-email") as HTMLInputElement).focus();
}

function showApp() {
  $("#login-view").classList.add("hidden");
  $("#app-view").classList.remove("hidden");
  $("#who").textContent = me ? `${me.displayName} (${me.email})` : "";
  selectTab("orders");
}

$("#login-form").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const fd = new FormData(ev.target as HTMLFormElement);
  const btn = $("#login-btn") as HTMLButtonElement;
  setBusy(btn, true, "Connexion…");
  try {
    const r = await call<{ admin: AdminUser }>("manage/login", {
      method: "POST",
      body: JSON.stringify({ email: fd.get("email"), password: fd.get("password") }),
    });
    me = r.admin;
    ($("#login-password") as HTMLInputElement).value = "";
    $("#login-notice").className = "notice";
    $("#login-notice").textContent = "";
    showApp();
  } catch (e) {
    notice($("#login-notice"), "err", (e as Error).message);
  } finally {
    setBusy(btn, false);
  }
});

$("#logout-btn").addEventListener("click", async () => {
  await api("manage/logout", { method: "POST", body: "{}" }).catch(() => {});
  me = null;
  showLogin();
});

// ---------------------------------------------------------------- onglets

const loaders: Record<string, () => Promise<void> | void> = {
  orders: loadOrders,
  announce: loadQueue,
  settings: loadSettings,
  users: loadUsers,
  audit: loadAudit,
};

function selectTab(name: string) {
  document.querySelectorAll<HTMLButtonElement>(".tabs button").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.tab === name)));
  document.querySelectorAll<HTMLElement>("[data-panel]").forEach((p) => p.classList.toggle("hidden", p.dataset.panel !== name));
  appNotice.className = "notice";
  appNotice.textContent = "";
  loaders[name]?.();
}
document.querySelectorAll<HTMLButtonElement>(".tabs button").forEach((b) => b.addEventListener("click", () => selectTab(b.dataset.tab!)));

// ---------------------------------------------------------------- commandes

async function loadOrders() {
  try {
    const r = await call<OrdersResponse>("manage/orders");
    orders = r.orders;
    loadQueue();
    $("#s-calendars").textContent = String(r.stats.calendars);
    $("#s-orders").textContent = String(r.stats.orders);
    $("#s-collected").textContent = String(r.stats.collected);
    $("#s-open").textContent = r.open ? "Ouvertes" : "Clôturées";
    $("#purge-banner").classList.toggle("hidden", !r.purgeDue);
    renderOrders();
  } catch (e) {
    flash("err", (e as Error).message);
  }
}

function renderOrders() {
  const q = ($("#search") as HTMLInputElement).value.trim().toLowerCase();
  const st = ($("#status-filter") as HTMLSelectElement).value;
  const highlight = decodeURIComponent(location.hash.slice(1));
  const rows = orders.filter(
    (o) =>
      (!st || o.status === st) &&
      (!q || [o.ref, o.firstName, o.lastName, o.email, o.phone, o.comment, o.adminNote].join(" ").toLowerCase().includes(q)),
  );
  $("#orders-empty").classList.toggle("hidden", rows.length > 0);
  $("#orders-body").replaceChildren(...rows.map((o) => orderRow(o, o.ref === highlight)));
  if (highlight) document.querySelector("tr.highlight")?.scrollIntoView({ block: "center" });
}

function orderRow(o: AdminOrder, highlight: boolean) {
  const tr = el("tr", { class: [highlight ? "highlight" : "", o.status === "cancelled" ? "cancelled" : ""].join(" ").trim() });
  const note = el("textarea", { class: "note", rows: "1", "aria-label": `Note interne ${o.ref}` }) as HTMLTextAreaElement;
  note.value = o.adminNote;
  note.disabled = o.anonymized;
  note.addEventListener("change", () => patchOrder(o.ref, { adminNote: note.value }, "Note enregistrée."));

  const actions = el("div", { class: "row-actions" });
  if (!o.anonymized) {
    if (o.status === "confirmed") {
      actions.append(
        button("Retirée et payée", "small", () => patchOrder(o.ref, { status: "collected" }, `${o.ref} : retirée et payée.`)),
        button("Qté", "small secondary", () => {
          const v = prompt(`Nouvelle quantité pour ${o.ref} :`, String(o.quantity));
          if (v && /^\d+$/.test(v) && +v > 0) patchOrder(o.ref, { quantity: +v }, "Quantité modifiée.");
        }),
        button("Annuler", "small secondary", () => {
          if (confirm(`Annuler la commande ${o.ref} ?`)) patchOrder(o.ref, { status: "cancelled" }, `${o.ref} annulée.`);
        }),
      );
    } else {
      actions.append(button("Remettre en « confirmée »", "small secondary", () => patchOrder(o.ref, { status: "confirmed" }, `${o.ref} remise en confirmée.`)));
    }
    actions.append(
      button("Effacer", "small danger", async () => {
        if (!confirm(`Effacer définitivement les données personnelles de ${o.ref} ?\n(À utiliser si le client en fait la demande par un autre canal.)`)) return;
        try {
          await call(`manage/orders/${encodeURIComponent(o.ref)}`, { method: "DELETE" });
          flash("ok", `${o.ref} : données effacées.`);
          loadOrders();
        } catch (e) {
          flash("err", (e as Error).message);
        }
      }),
    );
  }

  const badge = el("span", { class: `badge ${o.status}`, text: o.anonymized ? `${STATUS_LABEL[o.status]} (anonymisée)` : STATUS_LABEL[o.status] });
  tr.append(
    el("td", {}, el("strong", { text: o.ref })),
    el("td", {}, `${o.lastName} ${o.firstName}`, o.comment ? el("div", { class: "comment", text: o.comment }) : null),
    el("td", {}, o.email ? el("a", { href: `mailto:${o.email}`, text: o.email }) : "", o.phone ? el("div", { class: "sub", text: o.phone }) : null),
    el("td", { class: "num" }, el("strong", { text: String(o.quantity) })),
    el("td", {}, badge, o.collectedAt ? el("div", { class: "sub", text: formatDate(o.collectedAt, true) }) : null),
    el("td", { class: "sub", text: formatDate(o.createdAt, true) }),
    el("td", {}, note),
    el("td", {}, actions),
  );
  return tr;
}

function button(label: string, cls: string, onClick: () => void) {
  const b = el("button", { type: "button", class: `btn ${cls}`, text: label });
  b.addEventListener("click", onClick);
  return b;
}

async function patchOrder(ref: string, body: object, okMsg: string) {
  try {
    await call(`manage/orders/${encodeURIComponent(ref)}`, { method: "PATCH", body: JSON.stringify(body) });
    flash("ok", okMsg);
    await loadOrders();
  } catch (e) {
    flash("err", (e as Error).message);
  }
}

$("#search").addEventListener("input", renderOrders);
$("#status-filter").addEventListener("change", renderOrders);
$("#refresh-btn").addEventListener("click", loadOrders);

// ---------------------------------------------------------------- message aux clients

async function announce(testOnly: boolean) {
  const form = $("#announce-form") as HTMLFormElement;
  const fd = new FormData(form);
  const btn = $(testOnly ? "#announce-test" : "#announce-send") as HTMLButtonElement;
  if (!testOnly && !confirm("Envoyer ce message à TOUS les clients dont la commande est confirmée ?")) return;
  setBusy(btn, true, "Envoi…");
  try {
    const r = await call<{ queued: number; sentNow: number; targets: number; throttledUntil?: string | null }>("manage/announce", {
      method: "POST",
      body: JSON.stringify({ subject: fd.get("subject"), message: fd.get("message"), testOnly }),
    });
    flash(
      "ok",
      testOnly
        ? `E-mail de test envoyé à ${me?.email}. (${r.targets} client(s) recevraient ce message.)`
        : r.queued === r.sentNow
          ? `Message envoyé aux ${r.sentNow} client(s).`
          : `${r.sentNow} e-mail(s) envoyé(s) immédiatement sur ${r.queued}. Les autres partiront automatiquement (suivi ci-dessous).`,
    );
    if (!testOnly) loadQueue();
  } catch (e) {
    flash("err", (e as Error).message);
  } finally {
    setBusy(btn, false);
  }
}
$("#announce-test").addEventListener("click", () => announce(true));
$("#announce-form").addEventListener("submit", (ev) => {
  ev.preventDefault();
  announce(false);
});

// ---------------------------------------------------------------- paramètres

const settingsForm = $("#settings-form") as HTMLFormElement;
function field(name: string) {
  return settingsForm.elements.namedItem(name) as HTMLInputElement;
}

async function loadSettings() {
  try {
    const { settings: s } = await call<{ settings: Settings }>("manage/settings");
    field("isOpen").checked = s.isOpen;
    field("closingDate").value = s.closingDate ?? "";
    field("maxQuantity").value = String(s.maxQuantity);
    field("unitPrice").value = s.unitPrice == null ? "" : String(s.unitPrice);
    field("purgeAfter").value = s.purgeAfter ?? "";
    field("priceNote").value = s.priceNote;
    field("pickupInfo").value = s.pickupInfo;
    field("contactInfo").value = s.contactInfo;
  } catch (e) {
    flash("err", (e as Error).message);
  }
}

settingsForm.addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const btn = $("#settings-save") as HTMLButtonElement;
  setBusy(btn, true, "Enregistrement…");
  try {
    await call("manage/settings", {
      method: "PUT",
      body: JSON.stringify({
        isOpen: field("isOpen").checked,
        closingDate: field("closingDate").value,
        maxQuantity: Number(field("maxQuantity").value),
        unitPrice: field("unitPrice").value === "" ? null : Number(field("unitPrice").value),
        purgeAfter: field("purgeAfter").value,
        priceNote: field("priceNote").value,
        pickupInfo: field("pickupInfo").value,
        contactInfo: field("contactInfo").value,
      }),
    });
    flash("ok", "Paramètres enregistrés.");
  } catch (e) {
    const err = e as ApiError;
    flash("err", err.fields?.length ? `${err.message} (${err.fields.map((f) => f.field).join(", ")})` : err.message);
  } finally {
    setBusy(btn, false);
  }
});

$("#purge-btn").addEventListener("click", async () => {
  const v = prompt("Cette action supprime DÉFINITIVEMENT toutes les commandes.\nTapez PURGER pour confirmer :");
  if (v !== "PURGER") return;
  try {
    const r = await call<{ count: number }>("manage/purge", { method: "POST", body: JSON.stringify({ confirm: "PURGER" }) });
    flash("ok", `${r.count} commande(s) supprimée(s).`);
  } catch (e) {
    flash("err", (e as Error).message);
  }
});

// ---------------------------------------------------------------- administrateurs

async function loadUsers() {
  try {
    const { users } = await call<{ users: AdminUser[] }>("manage/users");
    $("#users-body").replaceChildren(
      ...users.map((u) => {
        const notify = el("input", { type: "checkbox", "aria-label": `Notifications pour ${u.email}` }) as HTMLInputElement;
        notify.checked = u.notify;
        notify.addEventListener("change", () => patchUser(u.email, { notify: notify.checked }));
        const actions = el("div", { class: "row-actions" });
        if (u.email !== me?.email) {
          actions.append(
            button(u.active ? "Désactiver" : "Réactiver", "small secondary", () => patchUser(u.email, { active: !u.active })),
          );
        }
        actions.append(
          button("Nouveau mot de passe", "small secondary", () => {
            const pw = prompt(`Nouveau mot de passe pour ${u.email} (12 caractères min.) :`);
            if (pw) patchUser(u.email, { password: pw });
          }),
        );
        return el(
          "tr",
          {},
          el("td", { text: u.email }),
          el("td", { text: u.displayName }),
          el("td", {}, notify),
          el("td", { text: u.active ? "Oui" : "Non" }),
          el("td", { class: "sub", text: u.lastLoginAt ? formatDate(u.lastLoginAt, true) : "—" }),
          el("td", {}, actions),
        );
      }),
    );
  } catch (e) {
    flash("err", (e as Error).message);
  }
}

async function patchUser(email: string, body: object) {
  try {
    await call(`manage/users/${encodeURIComponent(email)}`, { method: "PATCH", body: JSON.stringify(body) });
    flash("ok", "Administrateur mis à jour.");
  } catch (e) {
    const err = e as ApiError;
    flash("err", err.fields?.[0]?.message ?? err.message);
  }
  loadUsers();
}

$("#user-form").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const form = ev.target as HTMLFormElement;
  const fd = new FormData(form);
  try {
    await call("manage/users", {
      method: "POST",
      body: JSON.stringify({
        email: fd.get("email"),
        displayName: fd.get("displayName"),
        password: fd.get("password"),
        notify: fd.get("notify") === "on",
      }),
    });
    form.reset();
    showFieldErrors(form, []);
    flash("ok", "Administrateur ajouté.");
    loadUsers();
  } catch (e) {
    showFieldErrors(form, (e as ApiError).fields);
    flash("err", (e as Error).message);
  }
});

// ---------------------------------------------------------------- journal

async function loadAudit() {
  try {
    const { items } = await call<{ items: { at: string; action: string; actor: string; ref: string; detail: string }[] }>("manage/audit");
    $("#audit-body").replaceChildren(
      ...items.map((i) =>
        el(
          "tr",
          {},
          el("td", { class: "sub", text: formatDate(i.at, true) }),
          el("td", { text: i.action }),
          el("td", { text: i.actor }),
          el("td", { text: i.ref }),
          el("td", { class: "sub", text: i.detail }),
        ),
      ),
    );
  } catch (e) {
    flash("err", (e as Error).message);
  }
}

// ---------------------------------------------------------------- mon compte

$("#password-form").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const form = ev.target as HTMLFormElement;
  const fd = new FormData(form);
  try {
    await call("manage/password", {
      method: "POST",
      body: JSON.stringify({ currentPassword: fd.get("currentPassword"), newPassword: fd.get("newPassword") }),
    });
    form.reset();
    showFieldErrors(form, []);
    flash("ok", "Mot de passe modifié. Vos autres sessions ont été déconnectées.");
  } catch (e) {
    showFieldErrors(form, (e as ApiError).fields);
    flash("err", (e as Error).message);
  }
});

// ---------------------------------------------------------------- file d'envoi des e-mails

interface QueueStatus {
  pending: number;
  sent: number;
  failed: number;
  nextAttemptAt: string | null;
  pausedUntil: string | null;
  failures: { id: string; kind: string; to: string; ref: string; attempts: number; lastError: string }[];
  batches: { batch: string; total: number; sent: number; pending: number; failed: number }[];
}

const KIND_LABEL: Record<string, string> = {
  "client.created": "Confirmation client",
  "client.updated": "Modification client",
  "client.linkResent": "Lien renvoyé",
  "client.cancelled": "Annulation client",
  "client.announcement": "Message groupé",
  "client.erased": "Effacement client",
  "admin.created": "Notif. admin : nouvelle",
  "admin.updated": "Notif. admin : modifiée",
  "admin.cancelled": "Notif. admin : annulée",
  "admin.erased": "Notif. admin : effacée",
};

const time = (iso: string) =>
  new Intl.DateTimeFormat("fr-BE", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Brussels" }).format(new Date(iso));

function renderQueue(q: QueueStatus) {
  $("#q-pending").textContent = String(q.pending);
  $("#q-sent").textContent = String(q.sent);
  $("#q-failed").textContent = String(q.failed);
  let info = "";
  if (q.pausedUntil) info = `Limite d'envoi d'Azure atteinte : reprise automatique vers ${time(q.pausedUntil)}.`;
  else if (q.pending && q.nextAttemptAt && q.nextAttemptAt > new Date().toISOString()) info = `Prochain essai vers ${time(q.nextAttemptAt)}.`;
  else if (q.pending) info = "Envoi en cours…";
  else info = "Aucun e-mail en attente.";
  $("#q-info").textContent = info;

  $("#q-batches").replaceChildren(
    ...q.batches.slice(0, 5).map((b) =>
      el(
        "p",
        { class: "sub" },
        `Message groupé du ${formatDate(b.batch, true)} : ${b.sent}/${b.total} envoyés`,
        b.pending ? ` · ${b.pending} en attente` : "",
        b.failed ? ` · ${b.failed} en échec` : "",
      ),
    ),
  );

  $("#q-failures").classList.toggle("hidden", !q.failures.length);
  $("#q-retry-all").classList.toggle("hidden", !q.failures.length);
  $("#q-failures-body").replaceChildren(
    ...q.failures.map((f) =>
      el(
        "tr",
        {},
        el("td", { text: f.ref }),
        el("td", { text: KIND_LABEL[f.kind] ?? f.kind }),
        el("td", { text: f.to }),
        el("td", { class: "sub", text: f.lastError }),
        el("td", {}, button("Relancer", "small secondary", () => retryMail(f.id))),
      ),
    ),
  );

  const ind = $("#queue-indicator");
  const parts: string[] = [];
  if (q.pending) parts.push(`📨 ${q.pending} e-mail(s) en attente d'envoi${q.pausedUntil ? ` (reprise vers ${time(q.pausedUntil)})` : ""}.`);
  if (q.failed) parts.push(`⚠️ ${q.failed} e-mail(s) en échec : voir l'onglet « Message aux clients ».`);
  ind.textContent = parts.join(" ");
  ind.className = `notice ${q.failed ? "err" : ""}`;
  ind.classList.toggle("hidden", !parts.length);
}

async function loadQueue() {
  try {
    renderQueue(await call<QueueStatus>("manage/mail-queue"));
  } catch (e) {
    flash("err", (e as Error).message);
  }
}

async function processQueueNow(silent = false) {
  try {
    const r = await call<{ sent: number; status: QueueStatus }>("manage/mail-queue/process", { method: "POST", body: "{}" });
    renderQueue(r.status);
    if (!silent) flash("ok", r.sent ? `${r.sent} e-mail(s) envoyé(s).` : "Aucun e-mail envoyé pour l'instant (rien à envoyer ou limite atteinte).");
  } catch (e) {
    if (!silent) flash("err", (e as Error).message);
  }
}

async function retryMail(id?: string) {
  try {
    const r = await call<{ retried: number }>("manage/mail-queue/retry", { method: "POST", body: JSON.stringify(id ? { id } : {}) });
    flash("ok", `${r.retried} e-mail(s) remis en file.`);
    await processQueueNow(true);
  } catch (e) {
    flash("err", (e as Error).message);
  }
}

$("#q-process").addEventListener("click", () => processQueueNow());
$("#q-retry-all").addEventListener("click", () => retryMail());

// Tant que l'admin est ouvert, la file avance toute seule (toutes les 45 s s'il reste des e-mails dus).
let pumping = false;
setInterval(async () => {
  if (!me || pumping || document.hidden) return;
  pumping = true;
  try {
    const q = await api<QueueStatus>("manage/mail-queue");
    renderQueue(q);
    const due = q.pending > 0 && !q.pausedUntil && (!q.nextAttemptAt || q.nextAttemptAt <= new Date().toISOString());
    if (due) await processQueueNow(true);
  } catch {
    /* silencieux : la session a pu expirer */
  } finally {
    pumping = false;
  }
}, 45_000);

// ---------------------------------------------------------------- démarrage

(async () => {
  try {
    const r = await api<{ admin: AdminUser }>("manage/me");
    me = r.admin;
    showApp();
  } catch {
    showLogin();
  }
})();
