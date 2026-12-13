import { config } from "../config";
import { formatPrice, priceText, type Settings } from "../settings";
import type { Mail } from "./sender";

export interface MailOrder {
  ref: string;
  firstName: string;
  lastName: string;
  email: string;
  phone?: string;
  quantity: number;
  comment?: string;
}

const SITE_NAME = "Calendrier 2027 de la Closière Cornet";
/** Délégué à la protection des données d'emeis Belgium (mentions légales d'emeis.be). */
export const DPO_EMAIL = "dpo.be@emeis.com";

export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const nl2br = (s: string) => escapeHtml(s).replace(/\r?\n/g, "<br>");

export function manageLink(token: string) {
  return `${config.publicBaseUrl}/commande.html#${token}`;
}
export function eraseLink(token: string) {
  return `${config.publicBaseUrl}/commande.html?action=effacer#${token}`;
}
export function adminLink(ref?: string) {
  return `${config.publicBaseUrl}/admin/${ref ? `#${encodeURIComponent(ref)}` : ""}`;
}

// ---------------------------------------------------------------- mise en page

function layout(title: string, bodyHtml: string, footerHtml = ""): string {
  return `<!doctype html>
<html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)}</title></head>
<body style="margin:0;padding:0;background:#f4ede1;font-family:Georgia,'Times New Roman',serif;color:#2b1d14;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4ede1;padding:24px 12px;">
<tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#fffaf1;border:1px solid #e3d5bd;border-radius:8px;">
<tr><td style="background:#7a1f1f;color:#f7e7b4;padding:18px 24px;border-radius:8px 8px 0 0;font-size:13px;letter-spacing:2px;text-transform:uppercase;">
★ ${escapeHtml(SITE_NAME)} ★</td></tr>
<tr><td style="padding:24px;font-size:16px;line-height:1.55;">${bodyHtml}</td></tr>
<tr><td style="padding:16px 24px;border-top:1px solid #e3d5bd;font-size:12px;color:#6b5a4a;font-family:Arial,Helvetica,sans-serif;line-height:1.5;">
${footerHtml}
<p style="margin:8px 0 0;">Ce message est envoyé automatiquement, merci de ne pas y répondre.</p>
</td></tr></table></td></tr></table></body></html>`;
}

function button(href: string, label: string, color = "#7a1f1f") {
  return `<p style="margin:20px 0;"><a href="${escapeHtml(href)}" style="display:inline-block;background:${color};color:#ffffff;text-decoration:none;padding:12px 22px;border-radius:6px;font-family:Arial,Helvetica,sans-serif;font-weight:bold;">${escapeHtml(label)}</a></p>`;
}

function recapTable(o: MailOrder, s: Settings, showContact = false): string {
  const row = (k: string, v: string) =>
    `<tr><td style="padding:6px 12px 6px 0;color:#6b5a4a;white-space:nowrap;vertical-align:top;">${k}</td><td style="padding:6px 0;"><strong>${v}</strong></td></tr>`;
  const total = s.unitPrice != null ? row("Total à payer sur place", escapeHtml(formatPrice(s.unitPrice * o.quantity))) : "";
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="font-family:Arial,Helvetica,sans-serif;font-size:15px;margin:12px 0;">
${row("Référence", escapeHtml(o.ref))}
${row("Nom", escapeHtml(`${o.firstName} ${o.lastName}`))}
${showContact ? row("E-mail", escapeHtml(o.email)) : ""}
${showContact && o.phone ? row("Téléphone", escapeHtml(o.phone)) : ""}
${row("Calendriers", String(o.quantity))}
${row("Prix", escapeHtml(priceText(s)))}
${total}
${o.comment ? row("Commentaire", nl2br(o.comment)) : ""}
</table>`;
}

function recapText(o: MailOrder, s: Settings, showContact = false): string {
  return [
    `Référence : ${o.ref}`,
    `Nom : ${o.firstName} ${o.lastName}`,
    showContact ? `E-mail : ${o.email}` : null,
    showContact && o.phone ? `Téléphone : ${o.phone}` : null,
    `Calendriers : ${o.quantity}`,
    `Prix : ${priceText(s)}`,
    s.unitPrice != null ? `Total à payer sur place : ${formatPrice(s.unitPrice * o.quantity)}` : null,
    o.comment ? `Commentaire : ${o.comment}` : null,
  ]
    .filter(Boolean)
    .join("\n");
}

function clientFooter(token: string, s: Settings) {
  return `<p style="margin:0;">${escapeHtml(s.contactInfo)}</p>
<p style="margin:8px 0 0;">Vie privée : vos données servent uniquement à gérer cette précommande.
<a href="${escapeHtml(eraseLink(token))}" style="color:#7a1f1f;">Effacer toutes mes données</a> ·
<a href="${escapeHtml(config.publicBaseUrl)}/confidentialite.html" style="color:#7a1f1f;">Politique de confidentialité</a></p>`;
}

function clientFooterText(token: string, s: Settings) {
  return `${s.contactInfo}\n\nEffacer toutes mes données : ${eraseLink(token)}\nPolitique de confidentialité : ${config.publicBaseUrl}/confidentialite.html`;
}

function clientMail(o: MailOrder, s: Settings, token: string, subject: string, intro: string, introText: string): Mail {
  const html = layout(
    subject,
    `<p>Bonjour ${escapeHtml(o.firstName)},</p>
${intro}
${recapTable(o, s)}
<p style="background:#f7efdc;border-left:4px solid #c8962e;padding:10px 14px;font-family:Arial,Helvetica,sans-serif;font-size:14px;">${nl2br(s.pickupInfo)}</p>
<p>Vous pouvez consulter, modifier ou annuler votre précommande à tout moment grâce à votre lien personnel :</p>
${button(manageLink(token), "Voir ma précommande")}
<p style="font-size:13px;color:#6b5a4a;font-family:Arial,Helvetica,sans-serif;">Ce lien est personnel : ne le transférez pas.</p>
<p>Merci pour votre soutien aux résidents !<br>L'équipe de la Closière Cornet</p>`,
    clientFooter(token, s),
  );
  const text = `Bonjour ${o.firstName},

${introText}

${recapText(o, s)}

${s.pickupInfo}

Voir / modifier / annuler ma précommande (lien personnel) :
${manageLink(token)}

Merci pour votre soutien aux résidents !
L'équipe de la Closière Cornet

${clientFooterText(token, s)}`;
  return { to: o.email, subject, html, text };
}

// ---------------------------------------------------------------- e-mails client

export const clientMails = {
  created: (o: MailOrder, s: Settings, token: string) =>
    clientMail(
      o,
      s,
      token,
      `Votre précommande ${o.ref} est enregistrée`,
      `<p>Nous avons bien reçu votre précommande du calendrier 2027 de la Closière Cornet. Merci !</p>`,
      "Nous avons bien reçu votre précommande du calendrier 2027 de la Closière Cornet. Merci !",
    ),

  updated: (o: MailOrder, s: Settings, token: string) =>
    clientMail(
      o,
      s,
      token,
      `Votre précommande ${o.ref} a été modifiée`,
      `<p>Votre précommande a bien été modifiée. Voici le nouveau récapitulatif :</p>`,
      "Votre précommande a bien été modifiée. Voici le nouveau récapitulatif :",
    ),

  linkResent: (o: MailOrder, s: Settings, token: string) =>
    clientMail(
      o,
      s,
      token,
      `Votre lien pour la précommande ${o.ref}`,
      `<p>Vous avez demandé à recevoir à nouveau le lien de votre précommande. Le voici :</p>`,
      "Vous avez demandé à recevoir à nouveau le lien de votre précommande. Le voici :",
    ),

  announcement: (o: MailOrder, s: Settings, token: string, subject: string, message: string) =>
    clientMail(o, s, token, subject, `<p>${nl2br(message)}</p>`, message),

  cancelled: (o: MailOrder, s: Settings, token: string): Mail => {
    const subject = `Votre précommande ${o.ref} est annulée`;
    const html = layout(
      subject,
      `<p>Bonjour ${escapeHtml(o.firstName)},</p>
<p>Votre précommande <strong>${escapeHtml(o.ref)}</strong> (${o.quantity} calendrier${o.quantity > 1 ? "s" : ""}) a bien été annulée.</p>
<p>Si vous changez d'avis, vous pouvez faire une nouvelle précommande sur <a href="${escapeHtml(config.publicBaseUrl)}" style="color:#7a1f1f;">${escapeHtml(config.publicBaseUrl)}</a> tant que les précommandes sont ouvertes.</p>
<p>Vos données restent conservées jusqu'à la fin de l'opération, puis sont supprimées. Vous pouvez aussi les effacer dès maintenant :</p>
${button(eraseLink(token), "Effacer toutes mes données", "#5a4a3a")}
<p>L'équipe de la Closière Cornet</p>`,
      clientFooter(token, s),
    );
    const text = `Bonjour ${o.firstName},

Votre précommande ${o.ref} (${o.quantity} calendrier(s)) a bien été annulée.

Si vous changez d'avis, vous pouvez faire une nouvelle précommande sur ${config.publicBaseUrl} tant que les précommandes sont ouvertes.

L'équipe de la Closière Cornet

${clientFooterText(token, s)}`;
    return { to: o.email, subject, html, text };
  },

  erased: (o: Pick<MailOrder, "email" | "firstName" | "ref">): Mail => {
    const subject = "Vos données ont été effacées";
    const html = layout(
      subject,
      `<p>Bonjour ${escapeHtml(o.firstName)},</p>
<p>Conformément à votre demande, toutes les données personnelles liées à la précommande <strong>${escapeHtml(o.ref)}</strong> ont été effacées de notre site. La précommande n'est plus active.</p>
<p>Ce message est le dernier que vous recevrez de notre part concernant cette précommande.</p>
<p>L'équipe de la Closière Cornet</p>`,
    );
    const text = `Bonjour ${o.firstName},

Conformément à votre demande, toutes les données personnelles liées à la précommande ${o.ref} ont été effacées de notre site. La précommande n'est plus active.

Ce message est le dernier que vous recevrez de notre part concernant cette précommande.

L'équipe de la Closière Cornet`;
    return { to: o.email, subject, html, text };
  },
};

// ---------------------------------------------------------------- e-mails admin

function adminMail(to: string, subject: string, introHtml: string, introText: string, o: MailOrder | null, s: Settings): Mail {
  const html = layout(
    subject,
    `${introHtml}
${o ? recapTable(o, s, true) : ""}
${button(adminLink(o?.ref), "Ouvrir l'administration")}`,
    `<p style="margin:0;">Notification réservée aux administrateurs de la précommande.</p>`,
  );
  const text = `${introText}\n\n${o ? recapText(o, s, true) + "\n\n" : ""}Administration : ${adminLink(o?.ref)}`;
  return { to, subject, html, text };
}

export const adminMails = {
  created: (to: string, o: MailOrder, s: Settings, totalCalendars: number) =>
    adminMail(
      to,
      `Nouvelle précommande ${o.ref} — ${o.quantity} calendrier${o.quantity > 1 ? "s" : ""}`,
      `<p>Une nouvelle précommande vient d'être enregistrée.</p><p>Total des calendriers précommandés (commandes actives) : <strong>${totalCalendars}</strong></p>`,
      `Une nouvelle précommande vient d'être enregistrée.\nTotal des calendriers précommandés (commandes actives) : ${totalCalendars}`,
      o,
      s,
    ),

  updated: (to: string, o: MailOrder, s: Settings, previousQuantity: number) =>
    adminMail(
      to,
      `Précommande ${o.ref} modifiée (${previousQuantity} → ${o.quantity})`,
      `<p>Le client a modifié sa précommande. Quantité : ${previousQuantity} → <strong>${o.quantity}</strong>.</p>`,
      `Le client a modifié sa précommande. Quantité : ${previousQuantity} -> ${o.quantity}.`,
      o,
      s,
    ),

  cancelled: (to: string, o: MailOrder, s: Settings) =>
    adminMail(
      to,
      `Précommande ${o.ref} annulée par le client`,
      `<p>Le client a annulé sa précommande.</p>`,
      "Le client a annulé sa précommande.",
      o,
      s,
    ),

  erased: (to: string, ref: string, s: Settings) =>
    adminMail(
      to,
      `Précommande ${ref} : données effacées à la demande du client`,
      `<p>Le client a exercé son droit à l'effacement. Les données personnelles de la précommande <strong>${escapeHtml(ref)}</strong> ont été supprimées automatiquement ; aucune action n'est requise.</p>`,
      `Le client a exercé son droit à l'effacement. Les données personnelles de la précommande ${ref} ont été supprimées automatiquement ; aucune action n'est requise.`,
      null,
      s,
    ),

  privacy: (to: string, ref: string, r: { name: string; email: string; message: string }, s: Settings) => {
    const mail = adminMail(
      to,
      `Demande vie privée ${ref} — à transférer au DPO`,
      `<p>Une demande concernant la protection des données a été envoyée via la page Confidentialité du site.</p>
<p><strong>À faire :</strong> transférez cet e-mail au délégué à la protection des données d'emeis Belgium : <a href="mailto:${DPO_EMAIL}">${DPO_EMAIL}</a>.</p>
<table role="presentation" cellpadding="6" style="border-collapse:collapse;font-size:15px;">
<tr><td style="color:#6b5a4a;">Nom</td><td><strong>${escapeHtml(r.name)}</strong></td></tr>
<tr><td style="color:#6b5a4a;">E-mail</td><td><a href="mailto:${escapeHtml(r.email)}">${escapeHtml(r.email)}</a></td></tr>
</table>
<p style="margin-top:12px;"><strong>Message :</strong></p>
<blockquote style="margin:0;padding:10px 14px;border-left:3px solid #c9b79c;background:#faf5ec;">${nl2br(r.message)}</blockquote>`,
      `Une demande concernant la protection des données a été envoyée via la page Confidentialité du site.

À FAIRE : transférez cet e-mail au délégué à la protection des données d'emeis Belgium : ${DPO_EMAIL}

Nom : ${r.name}
E-mail : ${r.email}

Message :
${r.message}`,
      null,
      s,
    );
    return { ...mail, replyTo: r.email };
  },
};
