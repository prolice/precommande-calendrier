export interface PublicSettings {
  open: boolean;
  closingDate: string | null;
  maxQuantity: number;
  unitPrice: number | null;
  priceText: string;
  pickupInfo: string;
  contactInfo: string;
}

export interface FieldError {
  field: string;
  message: string;
}

export class ApiError extends Error {
  constructor(public status: number, message: string, public fields: FieldError[] = [], public code?: string) {
    super(message);
  }
}

export async function api<T>(path: string, init: RequestInit & { token?: string } = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  if (init.token) headers.set("X-Order-Token", init.token);
  headers.set("X-Requested-With", "fetch");
  let res: Response;
  try {
    res = await fetch(`/api/${path}`, { ...init, headers, credentials: "same-origin" });
  } catch {
    throw new ApiError(0, "Impossible de contacter le serveur. Vérifiez votre connexion et réessayez.");
  }
  const data = res.headers.get("content-type")?.includes("application/json") ? await res.json() : null;
  if (!res.ok) {
    throw new ApiError(res.status, data?.error ?? "Une erreur est survenue.", data?.fields ?? [], data?.code);
  }
  return data as T;
}

export function formatDate(iso: string | null | undefined, withTime = false): string {
  if (!iso) return "";
  const d = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? new Date(`${iso}T12:00:00`) : new Date(iso);
  return new Intl.DateTimeFormat("fr-BE", {
    day: "numeric",
    month: "long",
    year: "numeric",
    ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {}),
    timeZone: "Europe/Brussels",
  }).format(d);
}

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<Record<string, string>> = {},
  ...children: (Node | string | null | undefined | false)[]
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined) continue;
    if (k === "class") e.className = v;
    else if (k === "text") e.textContent = v;
    else e.setAttribute(k, v);
  }
  for (const c of children) if (c !== null && c !== undefined && c !== false) e.append(c);
  return e;
}

export function $(sel: string, root: ParentNode = document) {
  const e = root.querySelector(sel);
  if (!e) throw new Error(`Élément introuvable : ${sel}`);
  return e as HTMLElement;
}

/** Affiche les erreurs de champ renvoyées par l'API dans un formulaire. */
export function showFieldErrors(form: HTMLFormElement, fields: FieldError[]) {
  form.querySelectorAll(".field").forEach((f) => {
    f.classList.remove("invalid");
    const e = f.querySelector(".error");
    if (e) e.textContent = "";
  });
  let first: HTMLElement | null = null;
  for (const { field, message } of fields) {
    const input = form.querySelector<HTMLElement>(`[name="${CSS.escape(field)}"]`);
    const wrap = input?.closest(".field");
    if (!wrap) continue;
    wrap.classList.add("invalid");
    const e = wrap.querySelector(".error");
    if (e) e.textContent = message;
    first ??= input!;
  }
  first?.focus();
}

export function setBusy(btn: HTMLButtonElement, busy: boolean, label?: string) {
  if (busy) {
    btn.dataset.label = btn.textContent ?? "";
    btn.disabled = true;
    btn.replaceChildren(el("span", { class: "spinner", "aria-hidden": "true" }), label ?? "Patientez…");
  } else {
    btn.disabled = false;
    btn.textContent = btn.dataset.label ?? btn.textContent;
  }
}

export function notice(target: HTMLElement, kind: "ok" | "err" | "info", message: string | Node) {
  target.className = `notice ${kind === "info" ? "" : kind}`;
  target.replaceChildren(message);
  target.setAttribute("role", kind === "err" ? "alert" : "status");
  if (message) target.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

/** Petit composant +/- autour d'un input number. */
export function wireStepper(root: ParentNode = document) {
  root.querySelectorAll<HTMLElement>(".stepper").forEach((s) => {
    const input = s.querySelector("input") as HTMLInputElement;
    const [minus, plus] = Array.from(s.querySelectorAll("button"));
    const step = (d: number) => {
      const min = Number(input.min || 1);
      const max = Number(input.max || 99);
      input.value = String(Math.min(max, Math.max(min, (Number(input.value) || min) + d)));
      input.dispatchEvent(new Event("input", { bubbles: true }));
    };
    minus.addEventListener("click", () => step(-1));
    plus.addEventListener("click", () => step(1));
  });
}
