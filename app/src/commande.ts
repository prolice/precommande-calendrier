import { $, api, ApiError, formatDate, notice, setBusy, showFieldErrors, wireStepper, type PublicSettings } from "./api";

interface ClientOrder {
  ref: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  quantity: number;
  comment: string;
  status: "confirmed" | "collected" | "cancelled";
  createdAt: string;
  updatedAt: string;
}
interface MeResponse {
  order: ClientOrder;
  settings: PublicSettings;
  canEdit: boolean;
  canCancel: boolean;
}

const STATUS: Record<ClientOrder["status"], string> = {
  confirmed: "Confirmée",
  collected: "Retirée",
  cancelled: "Annulée",
};

const token = decodeURIComponent(location.hash.slice(1));
const params = new URLSearchParams(location.search);
const pageNotice = $("#page-notice");
const editForm = $("#edit-form") as HTMLFormElement;
let current: MeResponse | null = null;

wireStepper();

function showGone() {
  $("#loading").classList.add("hidden");
  $("#content").classList.add("hidden");
  $("#gone").classList.remove("hidden");
}

function render(r: MeResponse) {
  current = r;
  const o = r.order;
  $("#r-ref").textContent = o.ref;
  const badge = document.createElement("span");
  badge.className = `badge ${o.status}`;
  badge.textContent = STATUS[o.status];
  $("#r-status").replaceChildren(badge);
  $("#r-name").textContent = `${o.firstName} ${o.lastName}`;
  $("#r-email").textContent = o.email;
  $("#r-phone").textContent = o.phone || "—";
  $("#r-qty").textContent = String(o.quantity);
  const s = r.settings;
  $("#r-price").textContent =
    s.unitPrice != null
      ? `${s.priceText} — total ${new Intl.NumberFormat("fr-BE", { style: "currency", currency: "EUR" }).format(s.unitPrice * o.quantity)} à payer sur place`
      : s.priceText;
  $("#r-comment").textContent = o.comment || "—";
  $("#r-date").textContent = formatDate(o.createdAt, true);
  $("#r-pickup").textContent = s.pickupInfo;

  $("#edit-btn").classList.toggle("hidden", !r.canEdit);
  $("#cancel-btn").classList.toggle("hidden", !r.canCancel);
  const locked = $("#locked-msg");
  let msg = "";
  if (o.status === "cancelled") msg = "Cette précommande est annulée. Vous pouvez faire une nouvelle précommande depuis la page d'accueil tant qu'elles sont ouvertes.";
  else if (o.status === "collected") msg = "Votre calendrier a été retiré. Merci pour votre soutien !";
  else if (!r.canEdit) msg = `Les précommandes sont clôturées : la modification en ligne n'est plus possible. ${s.contactInfo}`;
  locked.textContent = msg;
  locked.classList.toggle("hidden", !msg);

  const q = editForm.elements.namedItem("quantity") as HTMLInputElement;
  q.max = String(s.maxQuantity);

  $("#loading").classList.add("hidden");
  $("#content").classList.remove("hidden");
}

async function load() {
  if (!token) return showGone();
  try {
    render(await api<MeResponse>("orders/me", { token }));
    if (params.get("action") === "effacer") {
      const card = $("#erase-card");
      card.scrollIntoView({ behavior: "smooth", block: "start" });
      card.focus();
    }
  } catch (e) {
    if ((e as ApiError).status === 404) return showGone();
    $("#loading").classList.add("hidden");
    notice(pageNotice, "err", (e as Error).message);
  }
}

// ---------- modification
$("#edit-btn").addEventListener("click", () => {
  if (!current) return;
  const o = current.order;
  const set = (n: string, v: string | number) => ((editForm.elements.namedItem(n) as HTMLInputElement).value = String(v));
  set("firstName", o.firstName);
  set("lastName", o.lastName);
  set("quantity", o.quantity);
  set("phone", o.phone);
  set("comment", o.comment);
  showFieldErrors(editForm, []);
  $("#edit-card").classList.remove("hidden");
  $("#edit-card").scrollIntoView({ behavior: "smooth", block: "start" });
  (editForm.elements.namedItem("quantity") as HTMLInputElement).focus();
});
$("#edit-cancel").addEventListener("click", () => $("#edit-card").classList.add("hidden"));

editForm.addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const fd = new FormData(editForm);
  const btn = $("#save-btn") as HTMLButtonElement;
  setBusy(btn, true, "Enregistrement…");
  try {
    const r = await api<{ order: ClientOrder }>("orders/me", {
      method: "PUT",
      token,
      body: JSON.stringify({
        firstName: fd.get("firstName"),
        lastName: fd.get("lastName"),
        quantity: Number(fd.get("quantity")),
        phone: fd.get("phone"),
        comment: fd.get("comment"),
      }),
    });
    render({ ...current!, order: r.order });
    $("#edit-card").classList.add("hidden");
    notice(pageNotice, "ok", "Votre précommande a été modifiée. Un e-mail de confirmation vous a été envoyé.");
  } catch (e) {
    const err = e as ApiError;
    showFieldErrors(editForm, err.fields);
    notice(pageNotice, "err", err.message);
  } finally {
    setBusy(btn, false);
  }
});

// ---------- annulation
$("#cancel-btn").addEventListener("click", async () => {
  if (!confirm("Voulez-vous vraiment annuler votre précommande ?")) return;
  const btn = $("#cancel-btn") as HTMLButtonElement;
  setBusy(btn, true, "Annulation…");
  try {
    const r = await api<{ order: ClientOrder }>("orders/me/cancel", { method: "POST", token, body: "{}" });
    render({ ...current!, order: r.order, canEdit: false, canCancel: false });
    $("#edit-card").classList.add("hidden");
    notice(pageNotice, "ok", "Votre précommande est annulée. Un e-mail de confirmation vous a été envoyé.");
  } catch (e) {
    notice(pageNotice, "err", (e as Error).message);
  } finally {
    setBusy(btn, false);
  }
});

// ---------- effacement RGPD
const eraseConfirm = $("#erase-confirm") as HTMLInputElement;
const eraseBtn = $("#erase-btn") as HTMLButtonElement;
eraseConfirm.addEventListener("change", () => (eraseBtn.disabled = !eraseConfirm.checked));
eraseBtn.addEventListener("click", async () => {
  if (!eraseConfirm.checked) return;
  setBusy(eraseBtn, true, "Effacement…");
  try {
    await api("orders/me/erase", { method: "POST", token, body: JSON.stringify({ confirm: true }) });
    history.replaceState(null, "", "/commande.html");
    $("#content").classList.add("hidden");
    notice(
      pageNotice,
      "ok",
      "Vos données ont été effacées. Votre précommande n'existe plus et ce lien est désormais inactif. Un dernier e-mail de confirmation vous a été envoyé.",
    );
  } catch (e) {
    setBusy(eraseBtn, false);
    notice(pageNotice, "err", (e as Error).message);
  }
});

load();
