import { config } from "./config";
import { isNotFound, table, TABLES } from "./storage";
import type { SettingsInput } from "./validation";

export interface Settings {
  isOpen: boolean;
  /** Dernier jour (inclus, heure de Bruxelles) pour commander/modifier, format AAAA-MM-JJ. */
  closingDate: string | null;
  maxQuantity: number;
  /** Prix définitif par calendrier ; null tant qu'il n'est pas fixé. */
  unitPrice: number | null;
  priceNote: string;
  pickupInfo: string;
  contactInfo: string;
  /** Date à partir de laquelle toutes les données personnelles peuvent être purgées. */
  purgeAfter: string | null;
}

export const DEFAULT_SETTINGS: Settings = {
  isOpen: true,
  closingDate: null,
  maxQuantity: 10,
  unitPrice: null,
  priceNote:
    "Environ 10 € par calendrier. Le prix définitif dépendra du nombre de commandes et vous sera communiqué par e-mail.",
  pickupInfo:
    "Le calendrier est à retirer et à payer sur place, à l'accueil de la Closière Cornet à Villers-la-Ville. Nous vous préviendrons par e-mail dès qu'il sera disponible.",
  contactInfo: "Pour toute question, adressez-vous à l'accueil de la Closière Cornet.",
  purgeAfter: "2027-03-13",
};

const PK = "settings";

export async function getSettings(): Promise<Settings> {
  const t = await table(TABLES.settings);
  try {
    const e = await t.getEntity<{ data: string }>(PK, config.campaign);
    return { ...DEFAULT_SETTINGS, ...JSON.parse(e.data) };
  } catch (e) {
    if (isNotFound(e)) return { ...DEFAULT_SETTINGS };
    throw e;
  }
}

export async function saveSettings(input: SettingsInput): Promise<Settings> {
  const t = await table(TABLES.settings);
  const s: Settings = { ...DEFAULT_SETTINGS, ...input };
  await t.upsertEntity({ partitionKey: PK, rowKey: config.campaign, data: JSON.stringify(s) }, "Replace");
  return s;
}

/** Date du jour à Bruxelles au format AAAA-MM-JJ. */
export function todayInBrussels(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Brussels",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

export function ordersOpen(s: Settings, now = new Date()): boolean {
  if (!s.isOpen) return false;
  if (s.closingDate && todayInBrussels(now) > s.closingDate) return false;
  return true;
}

export function formatPrice(n: number): string {
  return new Intl.NumberFormat("fr-BE", { style: "currency", currency: "EUR" }).format(n);
}

/** Texte de prix à afficher au public et dans les e-mails. */
export function priceText(s: Settings): string {
  return s.unitPrice != null ? `${formatPrice(s.unitPrice)} par calendrier` : s.priceNote;
}

export function publicSettings(s: Settings) {
  return {
    open: ordersOpen(s),
    closingDate: s.closingDate,
    maxQuantity: s.maxQuantity,
    unitPrice: s.unitPrice,
    priceText: priceText(s),
    pickupInfo: s.pickupInfo,
    contactInfo: s.contactInfo,
  };
}
