import { promises as fs } from "node:fs";
import path from "node:path";
import { EmailClient } from "@azure/communication-email";
import { config } from "../config";

export interface Mail {
  to: string;
  subject: string;
  html: string;
  text: string;
}

export interface MailSender {
  send(mail: Mail): Promise<void>;
}

/** Mode local : chaque e-mail est écrit dans un dossier, consultable via /api/dev/mails. */
class FileMailSender implements MailSender {
  async send(mail: Mail) {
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
  private client = new EmailClient(config.acsConnectionString);
  async send(mail: Mail) {
    const poller = await this.client.beginSend({
      senderAddress: config.mailFrom,
      recipients: { to: [{ address: mail.to }] },
      content: { subject: mail.subject, html: mail.html, plainText: mail.text },
    });
    const result = await poller.pollUntilDone();
    if (result.status !== "Succeeded") {
      throw new Error(`Envoi e-mail échoué (statut ${result.status})`);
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
