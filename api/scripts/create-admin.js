#!/usr/bin/env node
/**
 * Crée (ou réinitialise) un administrateur.
 *
 *   npm run create-admin -- admin@exemple.be "Nom affiché"
 *
 * Le mot de passe est demandé de façon interactive (non affiché, absent de l'historique shell).
 * En local, la chaîne de connexion est lue dans local.settings.json ;
 * pour la production, définir STORAGE_CONNECTION_STRING dans l'environnement.
 */
const fs = require("node:fs");
const path = require("node:path");
const readline = require("node:readline");

const settingsFile = path.join(__dirname, "..", "local.settings.json");
if (fs.existsSync(settingsFile)) {
  const values = JSON.parse(fs.readFileSync(settingsFile, "utf8")).Values ?? {};
  for (const [k, v] of Object.entries(values)) if (process.env[k] === undefined) process.env[k] = v;
}

const { hashPassword } = require("../dist/src/lib/crypto");
const { getAdmin, saveAdmin, ADMIN_PK } = require("../dist/src/lib/admins");
const { email: emailSchema, password: passwordSchema } = require("../dist/src/lib/validation");

function askHidden(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = (s) => {
      if (s.startsWith(question)) rl.output.write(s);
    };
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write("\n");
      resolve(answer);
    });
  });
}

(async () => {
  const [rawEmail, displayName] = process.argv.slice(2);
  if (!rawEmail) {
    console.error('Usage : npm run create-admin -- <email> ["Nom affiché"]');
    process.exit(1);
  }
  const email = emailSchema.parse(rawEmail);
  const password = process.env.ADMIN_PASSWORD || (await askHidden("Mot de passe (12 caractères min.) : "));
  const check = passwordSchema.safeParse(password);
  if (!check.success) {
    console.error(check.error.issues[0].message);
    process.exit(1);
  }
  if (!process.env.ADMIN_PASSWORD) {
    const again = await askHidden("Confirmer le mot de passe : ");
    if (again !== password) {
      console.error("Les mots de passe ne correspondent pas.");
      process.exit(1);
    }
  }

  const existing = await getAdmin(email);
  await saveAdmin({
    partitionKey: ADMIN_PK,
    rowKey: email,
    displayName: displayName || existing?.displayName || email,
    passwordHash: await hashPassword(password),
    notify: existing?.notify ?? true,
    active: true,
    failedLogins: 0,
    lockedUntil: "",
    createdAt: existing?.createdAt ?? new Date().toISOString(),
    sessionVersion: (existing?.sessionVersion ?? 0) + (existing ? 1 : 0),
  });
  console.log(existing ? `Administrateur ${email} mis à jour.` : `Administrateur ${email} créé.`);
})().catch((e) => {
  console.error("Erreur :", e.message);
  process.exit(1);
});
