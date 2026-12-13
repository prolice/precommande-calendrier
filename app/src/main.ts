import { $, api, ApiError, el, formatDate, notice, setBusy, showFieldErrors, wireStepper, type PublicSettings } from "./api";
import { GALLERY } from "./gallery";

const form = $("#order-form") as HTMLFormElement;
const formNotice = $("#form-notice");
const submitBtn = $("#submit-btn") as HTMLButtonElement;
const qty = $("#quantity") as HTMLInputElement;

// Galerie
$("#gallery").replaceChildren(
  ...GALLERY.map((g) =>
    el(
      "figure",
      {},
      el("div", { class: "thumb" }, el("img", { src: g.src, alt: g.alt, loading: "lazy", width: "240", height: "300", draggable: "false" })),
      el("figcaption", { text: g.caption }),
    ),
  ),
);

// Dissuasion simple (la vraie protection est le filigrane incrusté) : pas de clic droit ni de glisser sur les aperçus.
$("#gallery").addEventListener("contextmenu", (e) => e.preventDefault());
$("#gallery").addEventListener("dragstart", (e) => e.preventDefault());

wireStepper();

// ---------- incitation à précommander
const orderCard = $("#precommande");
const firstName = $("#firstName") as HTMLInputElement;
const sticky = $("#sticky-cta");

document.querySelectorAll<HTMLAnchorElement>(".js-to-form").forEach((a) =>
  a.addEventListener("click", (ev) => {
    ev.preventDefault();
    orderCard.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
    history.replaceState(null, "", "#precommande");
    // Place le curseur dans le premier champ une fois arrivé (si le formulaire est affiché).
    if (!form.classList.contains("hidden")) setTimeout(() => firstName.focus({ preventScroll: true }), 600);
  }),
);

// Bouton fixe (mobile) : visible tant que le formulaire n'est pas à l'écran.
let ordersOpenNow = true;
if ("IntersectionObserver" in window) {
  new IntersectionObserver(([entry]) => {
    sticky.hidden = !ordersOpenNow || entry.isIntersecting || entry.boundingClientRect.top < 0;
  }).observe(orderCard);
}

async function loadSettings() {
  try {
    const s = await api<PublicSettings>("public/settings");
    $("#price-text").textContent = ` ${s.priceText}`;
    $("#hero-price").textContent =
      s.unitPrice != null
        ? `${new Intl.NumberFormat("fr-BE", { style: "currency", currency: "EUR" }).format(s.unitPrice)} · retrait et paiement sur place`
        : "Environ 10 € · retrait et paiement sur place";
    $("#pickup-text").textContent = ` ${s.pickupInfo}`;
    qty.max = String(s.maxQuantity);
    if (s.closingDate) {
      $("#closing-text").textContent = ` Précommandes ouvertes jusqu'au ${formatDate(s.closingDate)} inclus.`;
      $("#closing-item").classList.remove("hidden");
    }
    if (!s.open) {
      ordersOpenNow = false;
      sticky.hidden = true;
      document.querySelectorAll("[data-when-open]").forEach((e) => e.classList.add("hidden"));
      document.querySelectorAll("[data-when-closed]").forEach((e) => e.classList.remove("hidden"));
      form.classList.add("hidden");
      $("#closed").classList.remove("hidden");
      $("#closed-contact").textContent = s.contactInfo;
    }
  } catch (e) {
    notice(formNotice, "err", (e as Error).message);
  }
}

form.addEventListener("submit", async (ev) => {
  ev.preventDefault();
  formNotice.className = "notice";
  formNotice.textContent = "";
  const fd = new FormData(form);
  const body = {
    firstName: String(fd.get("firstName") ?? ""),
    lastName: String(fd.get("lastName") ?? ""),
    email: String(fd.get("email") ?? ""),
    phone: String(fd.get("phone") ?? ""),
    quantity: Number(fd.get("quantity")),
    comment: String(fd.get("comment") ?? ""),
    consent: fd.get("consent") === "on",
    website: String(fd.get("website") ?? ""),
  };

  setBusy(submitBtn, true, "Envoi en cours…");
  try {
    const r = await api<{ ref: string; token?: string; mailSent: boolean }>("orders", {
      method: "POST",
      body: JSON.stringify(body),
    });
    form.classList.add("hidden");
    const success = $("#success");
    success.classList.remove("hidden");
    $("#success-ref").textContent = r.ref;
    $("#success-mail").textContent = r.mailSent
      ? `Un e-mail de confirmation vient d'être envoyé à ${body.email.trim().toLowerCase()}. Pensez à vérifier vos courriers indésirables.`
      : "L'e-mail de confirmation n'a pas pu être envoyé pour le moment. Notez bien votre référence et utilisez le bouton ci-dessous pour accéder à votre précommande.";
    ($("#success-link") as HTMLAnchorElement).href = r.token ? `/commande.html#${r.token}` : "/";
    success.focus();
    success.scrollIntoView({ behavior: "smooth", block: "center" });
  } catch (e) {
    const err = e as ApiError;
    showFieldErrors(form, err.fields ?? []);
    notice(formNotice, "err", err.message);
    if (err.code === "closed") loadSettings();
  } finally {
    setBusy(submitBtn, false);
  }
});

loadSettings();
