import { promises as fs } from "node:fs";
import path from "node:path";
import { app } from "@azure/functions";
import { config } from "../lib/config";
import { escapeHtml } from "../lib/mail/templates";

/**
 * Boîte mail de développement : uniquement en local (MAIL_MODE=file, hors Azure).
 * http://localhost:4280/api/dev/mails
 */
const enabled = config.mailMode === "file" && !process.env.WEBSITE_INSTANCE_ID;

if (enabled) {
  const dir = () => path.resolve(config.mailOutboxDir);
  const html = (body: string) => ({
    status: 200,
    body,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
  });

  app.http("devMails", {
    route: "dev/mails",
    methods: ["GET"],
    authLevel: "anonymous",
    handler: async () => {
      let files: string[] = [];
      try {
        files = (await fs.readdir(dir())).filter((f) => f.endsWith(".json")).sort().reverse();
      } catch {
        /* dossier pas encore créé */
      }
      const rows = await Promise.all(
        files.map(async (f) => {
          const m = JSON.parse(await fs.readFile(path.join(dir(), f), "utf8"));
          return `<tr><td>${escapeHtml(m.sentAt.replace("T", " ").slice(0, 19))}</td><td>${escapeHtml(m.to)}</td>
<td><a href="/api/dev/mails/${encodeURIComponent(f)}">${escapeHtml(m.subject)}</a></td></tr>`;
        }),
      );
      return html(`<!doctype html><meta charset="utf-8"><title>Boîte mail locale</title>
<style>body{font-family:system-ui,sans-serif;margin:2rem;background:#fafafa}table{border-collapse:collapse;width:100%}
td,th{border-bottom:1px solid #ddd;padding:.5rem;text-align:left}a{color:#7a1f1f}</style>
<h1>Boîte mail locale (${files.length})</h1>
<p>E-mails « envoyés » par l'application en mode développement. Rechargez la page pour voir les nouveaux.</p>
<table><tr><th>Date (UTC)</th><th>Destinataire</th><th>Sujet</th></tr>${rows.join("")}</table>`);
    },
  });

  app.http("devMail", {
    route: "dev/mails/{name}",
    methods: ["GET"],
    authLevel: "anonymous",
    handler: async (req) => {
      const name = path.basename(req.params.name);
      try {
        const m = JSON.parse(await fs.readFile(path.join(dir(), name), "utf8"));
        const header = `<div style="font-family:system-ui,sans-serif;background:#222;color:#eee;padding:12px 16px;font-size:14px">
<a href="/api/dev/mails" style="color:#f7e7b4">← Boîte mail</a> · <b>À :</b> ${escapeHtml(m.to)} · <b>De :</b> ${escapeHtml(m.from)} · <b>Sujet :</b> ${escapeHtml(m.subject)}</div>`;
        return html(header + m.html);
      } catch {
        return { status: 404, body: "Introuvable" };
      }
    },
  });
}
