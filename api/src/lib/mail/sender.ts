import { promises as fs } from "node:fs";
import path from "node:path";
import { EmailClient } from "@azure/communication-email";
import { config } from "../config";

export interface Mail {
  to: string;
  subject: string;
  html: string;
  text: string;
  /** Adresse de réponse (p.ex. le demandeur d'une demande vie privée). */
  replyTo?: string;
}

export interface MailSender {
  send(mail: Mail): Promise<void>;
}

/** Erreur « trop d'envois » : l'e-mail doit être relancé plus tard, sans compter comme un échec. */
export class ThrottledError extends Error {
  constructor(public retryAfterSeconds: number) {
    super(`Limite d'envoi atteinte, nouvel essai dans ${retryAfterSeconds} s`);
  }
}

/** Mode local : chaque e-mail est écrit dans un dossier, consultable via /api/dev/mails. */
class FileMailSender implements MailSender {
  private recent: number[] = [];

  async send(mail: Mail) {
    // MAIL_SIMULATE_RATE_LIMIT=N simule la limite d'Azure (N e-mails par minute) pour tester les relances.
    const limit = Number(process.env.MAIL_SIMULATE_RATE_LIMIT) || 0;
    if (limit > 0) {
      const now = Date.now();
      this.recent = this.recent.filter((t) => now - t < 60_000);
      if (this.recent.length >= limit) throw new ThrottledError(Math.ceil((60_000 - (now - this.recent[0])) / 1000));
      this.recent.push(now);
    }
    const dir = path.resolve(config.mailOutboxDir);
    await fs.mkdir(dir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const safeTo = mail.to.replace(/[^a-z0-9@._-]/gi, "_");
    const file = path.join(dir, `${stamp}__${safeTo}.json`);
    await fs.writeFile(file, JSON.stringify({ ...mail, from: config.mailFrom, sentAt: new Date().toISOString() }, null, 2));
  }
}

/** Production : Azure Communication Services Email. */
class AcsMailSender implements MailSender {
  // Pas de relance automatique dans le SDK : la file d'envoi gère elle-même les nouveaux essais.
  private client = new EmailClient(config.acsConnectionString, { retryOptions: { maxRetries: 0 } });

  async send(mail: Mail) {
    try {
      // beginSend renvoie dès que l'e-mail est accepté (202) ; inutile d'attendre la remise finale.
      await this.client.beginSend({
        senderAddress: config.mailFrom,
        recipients: { to: [{ address: mail.to }] },
        content: { subject: mail.subject, html: mail.html, plainText: mail.text },
        ...(mail.replyTo ? { replyTo: [{ address: mail.replyTo }] } : {}),
      });
    } catch (e: any) {
      if (e?.statusCode === 429) {
        const header = Number(e?.response?.headers?.get?.("retry-after"));
        throw new ThrottledError(Number.isFinite(header) && header > 0 ? header : 60);
      }
      throw e;
    }
  }
}

let sender: MailSender | null = null;

export function mailer(): MailSender {
  if (!sender) sender = config.mailMode === "acs" ? new AcsMailSender() : new FileMailSender();
  return sender;
}

/** Pour les tests. */
export function setMailer(s: MailSender | null) {
  sender = s;
}
