import { $, api, ApiError, notice, setBusy, showFieldErrors } from "./api";

const form = $("#privacy-form") as HTMLFormElement;
form.addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const fd = new FormData(form);
  const btn = $("#send-btn") as HTMLButtonElement;
  setBusy(btn, true, "Envoi…");
  try {
    const r = await api<{ message: string }>("privacy-request", {
      method: "POST",
      body: JSON.stringify({ name: fd.get("name"), email: fd.get("email"), message: fd.get("message"), website: fd.get("website") }),
    });
    showFieldErrors(form, []);
    notice($("#notice"), "ok", r.message);
    form.reset();
  } catch (e) {
    showFieldErrors(form, (e as ApiError).fields);
    notice($("#notice"), "err", (e as Error).message);
  } finally {
    setBusy(btn, false);
  }
});
