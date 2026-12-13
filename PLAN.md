# Précommande du calendrier 2027 — Closière du Cornet (emeis Villers-la-Ville)

Plan de développement d'une application web autonome (lien dédié, non intégré au site emeis.be)
permettant de précommander le calendrier 2027 « affiches de cinéma » réalisé avec les résidents.

---

## 1. Périmètre fonctionnel

### 1.1 Partie publique
| # | Fonction | Détail |
|---|----------|--------|
| P1 | Page d'accueil | Présentation du calendrier (aperçu de quelques mois depuis `assets/`), prix, date limite, modalités de retrait/paiement, lien vers le site officiel de la maison de repos. |
| P2 | Formulaire de précommande | Nom, prénom, e-mail, nombre de calendriers (min 1, max configurable), case de consentement RGPD obligatoire, (optionnel : téléphone, commentaire). |
| P3 | Confirmation | Page de remerciement + e-mail de confirmation au client avec récapitulatif et **lien personnel unique**. |
| P4 | Ma commande (lien unique) | Consulter, modifier (quantité, nom), annuler la commande. Accessible uniquement via le lien unique. |
| P5 | Effacement des données | Depuis le lien unique (et lien direct dans l'e-mail) : « Supprimer toutes mes données » avec confirmation explicite. |
| P6 | Lien perdu | Saisie de l'e-mail → renvoi du lien unique si une commande existe (réponse toujours identique, pour ne pas révéler si l'adresse est connue). |
| P7 | Politique de confidentialité | Page dédiée (responsable du traitement, finalité, durée de conservation, droits, contact). |

### 1.2 Partie admin (protégée)
| # | Fonction | Détail |
|---|----------|--------|
| A1 | Connexion | Identifiant = adresse e-mail + mot de passe. Session par cookie `HttpOnly`/`Secure`/`SameSite=Strict`. |
| A2 | Liste des commandes | Tableau filtrable (statut, recherche nom/e-mail), total des calendriers commandés. |
| A3 | Statuts | `confirmée` → `payée` → `retirée` / `annulée`. Note interne. |
| A4 | Export | CSV / Excel pour l'impression et la distribution. |
| A5 | Paramètres | Prix, quantité max par commande, date de clôture, ouverture/fermeture des précommandes, adresses de notification. |
| A6 | Gestion des admins | Créer / désactiver un admin, réinitialisation de mot de passe par e-mail. |
| A7 | Journal | Traçabilité minimale (création, modification, annulation, effacement — sans données personnelles pour les effacements). |

### 1.3 E-mails (gabarits distincts par profil)
| Événement | Client | Admin |
|-----------|--------|-------|
| Nouvelle commande | Récapitulatif + lien unique + lien d'effacement | Notification avec détail + lien vers l'admin |
| Modification | Nouveau récapitulatif | Notification « commande modifiée » (ancienne → nouvelle quantité) |
| Annulation | Confirmation d'annulation | Notification |
| Effacement | Confirmation d'effacement (dernier mail envoyé) | Notification anonymisée (« commande #123 effacée ») |
| Lien perdu | Renvoi du lien | — |

---

## 2. Éléments supplémentaires **strictement nécessaires**

1. **Consentement + politique de confidentialité (RGPD)** — case à cocher obligatoire, texte indiquant
   la finalité (gestion de la précommande uniquement), la durée de conservation et le contact.
   Il faut identifier le **responsable du traitement** (emeis Belgium / la maison de repos) et idéalement
   faire valider par le DPO emeis.
2. **Durée de conservation + purge automatique** — p.ex. suppression automatique 3 mois après la
   distribution. Sans cela, le droit à l'effacement seul ne suffit pas.
3. **Prix, modalités de paiement et de retrait** — le client doit savoir ce qu'il précommande :
   prix unitaire, paiement (sur place / virement avec communication structurée ?), retrait à la
   maison de repos ou envoi ? Ces informations doivent figurer sur le site **et** dans l'e-mail.
4. **Date de clôture des précommandes** — au-delà, le formulaire et les modifications sont bloqués.
5. **Protection anti-abus** — honeypot + limitation de débit (et/ou Cloudflare Turnstile),
   quantité maximale par commande. Sinon un robot peut remplir la base et envoyer des e-mails en masse.
6. **Sécurité du lien unique** — jeton aléatoire de 256 bits, seul son **hash** est stocké en base ;
   jamais d'identifiant séquentiel dans l'URL.
7. **Droit à l'image des résidents** — les visuels du calendrier montrent des résidents identifiables.
   Les publier sur un site public nécessite le consentement (résident ou représentant). À vérifier
   avant mise en ligne des aperçus.
8. **Utilisation de la marque emeis** — logo/nom sur un site hors du domaine emeis : obtenir l'accord
   de la communication emeis (ou rester sobre : « Closière du Cornet » + lien vers le site officiel).
9. **Expéditeur e-mail fiable** — domaine d'envoi avec SPF/DKIM, sinon les confirmations finissent en spam.

### Recommandé (non bloquant)
- **Double opt-in** : commande « en attente » tant que le lien de l'e-mail n'a pas été cliqué
  (évite qu'une personne commande au nom d'une autre adresse). À décider : plus sûr, mais un clic de plus.
- Champ « lien avec un résident » (famille, personnel, ami) — utile pour la distribution.
- Mentions légales (éditeur du site).

---

## 3. Architecture

```
            Navigateur
                │
   ┌────────────▼─────────────┐
   │ Azure Static Web Apps     │  front statique (HTML/CSS/TS, Vite)
   │  └─ /api → Azure Functions│  API managée (Node 20, TypeScript)
   └────────────┬──────────────┘
                │
   ┌────────────▼────────────┐     ┌──────────────────────────────┐
   │ Azure Table Storage      │     │ Azure Communication Services │
   │ (commandes, admins,      │     │ Email (envoi des e-mails)    │
   │  paramètres, journal)    │     └──────────────────────────────┘
   └──────────────────────────┘
```

| Couche | Choix | Pourquoi |
|--------|-------|----------|
| Front | Vite + TypeScript (sans framework lourd) | Peu d'écrans, site léger et rapide. |
| API | Azure Functions (modèle v4, Node 20, TS) intégrées à SWA | Pas de serveur à gérer, inclus dans SWA. |
| Données | Azure Table Storage | Volume faible (quelques centaines de commandes), coût quasi nul. Cosmos DB inutile ici. |
| E-mail | Azure Communication Services Email | Natif Azure, très bon marché ; abstraction `MailSender` pour pouvoir changer. |
| Auth admin | **Implémentation maison** (e-mail + mot de passe hashé Argon2id, session signée en cookie) | L'auth intégrée de SWA ne propose pas de login/mot de passe libre (seulement Entra ID / GitHub). |
| Secrets | App settings SWA (+ Key Vault si exigé par l'IT) | Clé de signature de session, chaîne de connexion storage, ACS. |

Alternative à discuter : si tous les admins ont un compte Microsoft emeis, utiliser **Entra ID** via
l'auth SWA (plus sûr, zéro gestion de mot de passe). Cela ne correspond toutefois pas strictement à
la demande « username/password ».

### 3.1 Modèle de données (Table Storage)

**Orders** (PartitionKey `2027`, RowKey = id ULID)
`firstName, lastName, email, emailNormalized, quantity, status, tokenHash, consentAt, createdAt,
updatedAt, cancelledAt, paidAt, collectedAt, adminNote`

**Admins** (PartitionKey `admin`, RowKey = e-mail normalisé)
`passwordHash, displayName, notify (bool), active, failedLogins, lockedUntil, lastLoginAt`

**Settings** (une ligne) : `unitPrice, maxQuantity, closingDate, isOpen, paymentInfo, pickupInfo`

**AuditLog** : `orderId, action, actor (client/admin e-mail), at` — sans données personnelles du client.

### 3.2 API

| Méthode | Route | Accès |
|---------|-------|-------|
| GET | `/api/public/settings` | public |
| POST | `/api/orders` | public (rate-limit + honeypot) |
| POST | `/api/orders/resend-link` | public (rate-limit) |
| GET / PUT / DELETE | `/api/orders/me?token=…` | jeton unique (DELETE = annuler) |
| POST | `/api/orders/me/erase?token=…` | jeton unique — effacement définitif |
| POST | `/api/admin/login`, `/api/admin/logout` | public / session |
| GET | `/api/admin/orders`, `/api/admin/orders/export.csv` | admin |
| PATCH | `/api/admin/orders/{id}` | admin |
| GET / PUT | `/api/admin/settings` | admin |
| CRUD | `/api/admin/users` | admin |
| Timer | `purgeExpired` (quotidien) | interne |

### 3.3 Règles RGPD dans le code
- **Annuler ≠ effacer** : l'annulation garde la commande (statut `annulée`) ; l'effacement supprime
  la ligne et invalide le jeton. Si une commande est déjà payée, l'effacement retire les données
  personnelles mais conserve un enregistrement anonymisé (montant, date) si nécessaire en comptabilité.
- Aucune donnée personnelle dans les logs applicatifs (Application Insights) : masquer e-mail/nom.
- Le lien d'effacement dans l'e-mail ouvre une page de confirmation (pas d'effacement sur simple GET,
  car les antivirus/clients mail pré-chargent les liens).
- Purge automatique après la date de rétention.

### 3.4 Sécurité
- Argon2id pour les mots de passe, verrouillage après 5 échecs, cookie de session signé (HMAC) d'une durée de 8 h.
- Protection CSRF (cookie `SameSite=Strict` + en-tête custom sur les requêtes admin).
- En-têtes de sécurité via `staticwebapp.config.json` (CSP, HSTS, `X-Frame-Options`, `Referrer-Policy: no-referrer` pour ne pas laisser fuiter le jeton).
- Validation serveur stricte (zod) de toutes les entrées ; échappement des données dans les e-mails HTML.
- Comparaison des jetons en temps constant.

---

## 4. Structure du projet

```
Precommande-calendrier/
├─ assets/                     # visuels du calendrier (source)
├─ app/                        # front (Vite)
│  ├─ index.html               # accueil + formulaire
│  ├─ commande.html            # ma commande (lien unique)
│  ├─ confidentialite.html
│  ├─ admin/index.html         # login + tableau de bord
│  └─ src/…
├─ api/                        # Azure Functions (TS)
│  ├─ src/functions/…          # un fichier par endpoint
│  ├─ src/lib/storage.ts       # accès Table Storage
│  ├─ src/lib/mail/            # MailSender (ACS | SMTP local) + gabarits client/admin
│  ├─ src/lib/auth.ts          # hash, sessions, rate-limit
│  └─ tests/
├─ scripts/create-admin.ts     # création du premier admin (CLI)
├─ staticwebapp.config.json
├─ swa-cli.config.json
├─ infra/main.bicep            # ressources Azure (SWA, Storage, ACS)
└─ .github/workflows/deploy.yml
```

---

## 5. Phases

### Phase 0 — Cadrage (½ jour)
- Répondre aux questions ouvertes (§7).
- Choisir/optimiser les visuels d'aperçu (compression WebP, 3-4 mois maximum), vérifier le droit à l'image.
- Rédiger les textes : accueil, politique de confidentialité, gabarits e-mails.

### Phase 1 — Environnement local (½ jour)
- Outils : Node 20, `@azure/static-web-apps-cli`, Azure Functions Core Tools v4, **Azurite** (émulateur Storage),
  **Mailpit** (faux serveur SMTP avec interface web pour lire les e-mails envoyés).
- `docker compose up` (Azurite + Mailpit) puis `swa start` → tout tourne sur `http://localhost:4280`.
- `.env.local` / `local.settings.json` (non versionnés).

### Phase 2 — Parcours client (2 jours)
- Formulaire + validation + création de commande + e-mails client/admin.
- Page « Ma commande » : lecture, modification, annulation.
- Renvoi du lien perdu.

### Phase 3 — Admin (1,5 jour)
- Script de création du premier admin, login/logout, liste, statuts, export CSV, paramètres, gestion des admins.

### Phase 4 — Vie privée (1 jour)
- Effacement depuis le lien, page de confidentialité, purge automatique, audit sans PII.

### Phase 5 — Tests (1 jour)
- Unitaires (Vitest) sur la logique métier : jetons, validations, clôture, effacement.
- Bout en bout (Playwright) : commander → lire le mail dans Mailpit → modifier → annuler → effacer ; login admin.
- Recette manuelle sur mobile (beaucoup de familles commanderont depuis leur téléphone).

### Phase 6 — Déploiement Azure (1 jour)
- Ressources (Bicep ou portail) : Resource Group, Static Web App (plan Free suffit), Storage Account,
  Communication Services + Email Domain (domaine managé Azure pour commencer, ou domaine personnalisé avec SPF/DKIM).
- GitHub Actions : build + déploiement à chaque push sur `main` ; environnement de préproduction automatique sur les PR.
- Configuration des app settings, création du premier admin en production.
- Domaine personnalisé éventuel (p.ex. `calendrier.closiere-cornet.be`) + HTTPS automatique.
- Test de bout en bout en production avec une vraie adresse, puis effacement.

### Phase 7 — Exploitation
- Diffusion du lien (e-mail aux familles, affiche avec QR code à l'accueil).
- Clôture à la date prévue, export pour l'impression, suivi paiement/retrait.
- Purge des données après la période de rétention ; suppression des ressources Azure si plus utilisées.

**Estimation totale : ~8 jours de développement.**

---

## 6. Coûts Azure estimés
| Ressource | Coût |
|-----------|------|
| Static Web Apps (Free) + Functions managées | 0 € |
| Table Storage | < 1 €/mois |
| ACS Email (~0,00025 $/e-mail) | quelques centimes |
| Domaine personnalisé (optionnel) | ~10 €/an |

---

## 7. Questions ouvertes
1. Prix unitaire et modalités de paiement (sur place, virement, paiement en ligne ?) — le paiement en ligne ajouterait un prestataire (Mollie, Stripe) et un gros bloc de travail.
2. Retrait uniquement à la maison de repos, ou envoi postal (il faudrait alors l'adresse postale) ?
3. Date de clôture des précommandes et date de distribution prévue.
4. Quantité maximale par commande.
5. Qui sont les admins et quelle(s) adresse(s) reçoivent les notifications ?
6. Double opt-in (confirmation de l'adresse e-mail) : oui/non ?
7. Responsable du traitement / DPO à mentionner ; accord de la communication emeis pour le logo.
8. Consentement à l'image des résidents pour les aperçus publics.
9. Domaine : URL Azure par défaut (`xxx.azurestaticapps.net`) ou domaine personnalisé ?
10. Durée de conservation des données après distribution.
