import { $, api, ApiError, notice, setBusy, showFieldErrors } from "./api";

const form = $("#resend-form") as HTMLFormElement;
form.addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const fd = new FormData(form);
  const btn = $("#send-btn") as HTMLButtonElement;
  setBusy(btn, true, "Envoi…");
  try {
    const r = await api<{ message: string }>("orders/resend-link", {
      method: "POST",
      body: JSON.stringify({ email: fd.get("email"), website: fd.get("website") }),
    });
    showFieldErrors(form, []);
    notice($("#notice"), "ok", `${r.message} Pensez à vérifier vos courriers indésirables.`);
    form.reset();
  } catch (e) {
    showFieldErrors(form, (e as ApiError).fields);
    notice($("#notice"), "err", (e as Error).message);
  } finally {
    setBusy(btn, false);
  }
});
