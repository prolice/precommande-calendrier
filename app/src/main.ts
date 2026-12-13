import { $, api, ApiError, el, formatDate, notice, setBusy, showFieldErrors, wireStepper, type PublicSettings } from "./api";
import { GALLERY } from "./gallery";

const form = $("#order-form") as HTMLFormElement;
const formNotice = $("#form-notice");
const submitBtn = $("#submit-btn") as HTMLButtonElement;
const qty = $("#quantity") as HTMLInputElement;

// Galerie
$("#gallery").replaceChildren(
  ...GALLERY.map((g) =>
    el("figure", {}, el("img", { src: g.src, alt: g.alt, loading: "lazy", width: "1055", height: "1491" }), el("figcaption", { text: g.caption })),
  ),
);

wireStepper();

async function loadSettings() {
  try {
    const s = await api<PublicSettings>("public/settings");
    $("#price-text").textContent = ` ${s.priceText}`;
    $("#pickup-text").textContent = ` ${s.pickupInfo}`;
    qty.max = String(s.maxQuantity);
    if (s.closingDate) {
      $("#closing-text").textContent = ` Précommandes ouvertes jusqu'au ${formatDate(s.closingDate)} inclus.`;
      $("#closing-item").classList.remove("hidden");
    }
    if (!s.open) {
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
