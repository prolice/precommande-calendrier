import { beforeAll, describe, expect, it } from "vitest";

beforeAll(() => {
  process.env.APP_SECRET = "test-secret-test-secret-test-secret-123456";
  process.env.PUBLIC_BASE_URL = "https://calendrier.example.be";
});

import {
  decryptToken,
  encryptToken,
  generateRef,
  generateToken,
  hashPassword,
  hashToken,
  verifyPassword,
} from "../src/lib/crypto";
import { signSession, verifySession } from "../src/lib/admins";
import { createOrderSchema, settingsSchema } from "../src/lib/validation";
import { DEFAULT_SETTINGS, ordersOpen, priceText, todayInBrussels } from "../src/lib/settings";
import { adminMails, clientMails, escapeHtml } from "../src/lib/mail/templates";

describe("jetons", () => {
  it("génère des jetons de 256 bits uniques", () => {
    const a = generateToken();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(generateToken()).not.toBe(a);
  });
  it("hash déterministe, chiffrement réversible et authentifié", () => {
    const t = generateToken();
    expect(hashToken(t)).toBe(hashToken(t));
    const enc = encryptToken(t, process.env.APP_SECRET!);
    expect(enc).not.toContain(t);
    expect(decryptToken(enc, process.env.APP_SECRET!)).toBe(t);
    expect(() => decryptToken(enc, "autre-secret-autre-secret-autre-secret")).toThrow();
  });
  it("références lisibles", () => {
    expect(generateRef()).toMatch(/^CAL-[2-9A-HJKMNP-Z]{6}$/);
  });
});

describe("mots de passe", () => {
  it("vérifie le bon mot de passe uniquement", async () => {
    const h = await hashPassword("un mot de passe solide");
    expect(await verifyPassword("un mot de passe solide", h)).toBe(true);
    expect(await verifyPassword("mauvais", h)).toBe(false);
    expect(await verifyPassword("x", "n'importe quoi")).toBe(false);
  });
});

describe("sessions admin", () => {
  it("refuse une session falsifiée ou expirée", () => {
    const now = Math.floor(Date.now() / 1000);
    const ok = signSession({ e: "a@b.be", v: 0, x: now + 60 });
    expect(verifySession(ok)?.e).toBe("a@b.be");
    const [body] = ok.split(".");
    const forged = Buffer.from(JSON.stringify({ e: "pirate@b.be", v: 0, x: now + 60 })).toString("base64url");
    expect(verifySession(`${forged}.${ok.split(".")[1]}`)).toBeNull();
    expect(verifySession(`${body}.abc`)).toBeNull();
    expect(verifySession(signSession({ e: "a@b.be", v: 0, x: now - 1 }))).toBeNull();
  });
});

describe("validation commande", () => {
  const base = { firstName: "Marie-Thérèse", lastName: "D'Hondt", email: " Marie@Exemple.BE ", quantity: "2", consent: true };
  it("accepte et normalise une commande valide", () => {
    const r = createOrderSchema.parse(base);
    expect(r.email).toBe("marie@exemple.be");
    expect(r.quantity).toBe(2);
  });
  it("exige le consentement, une quantité ≥ 1 et refuse le HTML", () => {
    expect(createOrderSchema.safeParse({ ...base, consent: false }).success).toBe(false);
    expect(createOrderSchema.safeParse({ ...base, quantity: 0 }).success).toBe(false);
    expect(createOrderSchema.safeParse({ ...base, firstName: "<script>" }).success).toBe(false);
    expect(createOrderSchema.safeParse({ ...base, email: "pas-un-mail" }).success).toBe(false);
  });
  it("paramètres : date vide → null", () => {
    const s = settingsSchema.parse({ ...DEFAULT_SETTINGS, closingDate: "", purgeAfter: "" });
    expect(s.closingDate).toBeNull();
  });
});

describe("clôture et prix", () => {
  it("ferme après la date de clôture (heure de Bruxelles, jour inclus)", () => {
    const s = { ...DEFAULT_SETTINGS, closingDate: "2027-01-15" };
    // 15/01 23h30 à Bruxelles = 22h30 UTC : encore ouvert
    expect(ordersOpen(s, new Date("2027-01-15T22:30:00Z"))).toBe(true);
    // 16/01 00h30 à Bruxelles = 23h30 UTC le 15 : fermé
    expect(ordersOpen(s, new Date("2027-01-15T23:30:00Z"))).toBe(false);
    expect(ordersOpen({ ...DEFAULT_SETTINGS, isOpen: false })).toBe(false);
    expect(todayInBrussels(new Date("2027-01-15T23:30:00Z"))).toBe("2027-01-16");
  });
  it("affiche la note tant que le prix n'est pas fixé", () => {
    expect(priceText(DEFAULT_SETTINGS)).toContain("10 €");
    expect(priceText({ ...DEFAULT_SETTINGS, unitPrice: 9.5 })).toMatch(/9,50\s€ par calendrier/);
  });
});

describe("e-mails", () => {
  const o = { ref: "CAL-ABC234", firstName: "<b>Jean</b>", lastName: "Dupont", email: "jean@exemple.be", quantity: 3 };
  it("échappe les données du client", () => {
    expect(escapeHtml(`<a href="x">'`)).toBe("&lt;a href=&quot;x&quot;&gt;&#39;");
    const m = clientMails.created(o, DEFAULT_SETTINGS, "TOKEN123");
    expect(m.html).not.toContain("<b>Jean</b>");
    expect(m.html).toContain("&lt;b&gt;Jean&lt;/b&gt;");
  });
  it("contient le lien personnel et le lien d'effacement côté client, jamais côté admin", () => {
    const m = clientMails.created(o, DEFAULT_SETTINGS, "TOKEN123");
    expect(m.to).toBe("jean@exemple.be");
    expect(m.text).toContain("https://calendrier.example.be/commande.html#TOKEN123");
    expect(m.text).toContain("https://calendrier.example.be/commande.html?action=effacer#TOKEN123");
    const a = adminMails.created("admin@exemple.be", o, DEFAULT_SETTINGS, 12);
    expect(a.to).toBe("admin@exemple.be");
    expect(a.html).not.toContain("TOKEN123");
    expect(a.text).toContain("12");
  });
  it("affiche le total quand le prix est fixé", () => {
    const m = clientMails.created(o, { ...DEFAULT_SETTINGS, unitPrice: 10 }, "T");
    expect(m.text).toMatch(/Total à payer sur place : 30,00\s€/);
  });
});
