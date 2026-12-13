# Précommande du calendrier 2027 — Closière du Cornet

Site autonome de précommande du calendrier 2027 (Azure Static Web Apps + Azure Functions + Table Storage).
Voir [PLAN.md](PLAN.md) pour le cadrage complet.

## Démarrage local

Prérequis : Node.js 20. Tout le reste (émulateur de stockage Azurite, Azure Functions Core Tools,
CLI Static Web Apps) est installé via npm. Docker n'est pas nécessaire.

```bash
npm install                          # une seule fois
cp api/local.settings.example.json api/local.settings.json   # puis mettre un APP_SECRET aléatoire
npm run images                       # génère les aperçus WebP depuis assets/
npm run dev                          # démarre Azurite + API + front + proxy SWA
```

Dans un second terminal, créer le premier administrateur (le mot de passe est demandé) :

```bash
npm run create-admin -- vous@exemple.be "Votre nom"
```

| URL | Rôle |
|-----|------|
| http://localhost:4280 | Site public (via la CLI SWA, comme en production) |
| http://localhost:4280/admin/ | Administration |
| http://localhost:4280/api/dev/mails | **Boîte mail locale** : tous les e-mails envoyés (client et admin) |

En local, `MAIL_MODE=file` : aucun e-mail réel n'est envoyé, ils sont écrits dans `api/.mail-outbox/`
et visibles sur `/api/dev/mails`. Les données sont dans `.azurite/` (supprimer le dossier pour repartir de zéro).

Tests unitaires : `npm test`.

## Fonctionnement

**Client** : formulaire → e-mail de confirmation avec un lien personnel `commande.html#<jeton>`
(consulter / modifier / annuler) et un lien `commande.html?action=effacer#<jeton>` (effacement RGPD).
Le jeton est placé après `#` : il n'est jamais envoyé dans les journaux des serveurs ni dans l'en-tête Referer.
En base, il est stocké hashé (SHA-256, pour la recherche) et chiffré (AES-256-GCM, pour pouvoir renvoyer le même lien).

**Admin** (`/admin/`, API sous `/api/manage/*`) : liste et recherche, statut « retirée et payée », quantité,
note interne, export CSV (Excel), message groupé aux clients (p.ex. prix définitif), paramètres
(ouverture, date de clôture, prix, textes), gestion des administrateurs, journal, purge finale.

**Vie privée** : consentement obligatoire, effacement en un clic (commande non retirée : suppression ;
déjà retirée : anonymisation), purge globale en fin d'opération, journal sans données personnelles,
aucune donnée personnelle dans les logs.

**E-mails** : tous les envois passent par une file (table `MailQueue`). Chaque e-mail est tenté immédiatement ;
si Azure refuse pour limite de débit (HTTP 429), la file se met en pause jusqu'à l'heure indiquée par Azure puis reprend,
les autres erreurs sont relancées avec un délai croissant (8 essais, puis « en échec », relançable depuis l'admin).
La file avance à chaque action client, toutes les 45 s tant que l'admin est ouvert, et toutes les heures via
`.github/workflows/mail-queue.yml`. Elle ne stocke ni contenu ni lien : l'e-mail est reconstruit à l'envoi.

> Les Functions managées de Static Web Apps n'acceptent que des déclencheurs HTTP : la purge de fin d'opération
> se fait donc depuis l'admin (bandeau d'alerte une fois la date de purge dépassée), pas par une tâche planifiée.

## Variables d'environnement (API)

| Nom | Local | Production |
|-----|-------|-----------|
| `STORAGE_CONNECTION_STRING` | `UseDevelopmentStorage=true` | chaîne du compte de stockage |
| `APP_SECRET` | chaîne aléatoire ≥ 32 car. | chaîne aléatoire ≥ 32 car. (**ne jamais changer** : elle chiffre les liens clients) |
| `PUBLIC_BASE_URL` | `http://localhost:4280` | `https://<site>` |
| `MAIL_MODE` | `file` | `acs` |
| `MAIL_FROM` | — | p.ex. `DoNotReply@<domaine>` (domaine vérifié dans ACS) |
| `ACS_CONNECTION_STRING` | — | chaîne Azure Communication Services |
| `CAMPAIGN` | `2027` | `2027` |
| `RATE_LIMIT_MULTIPLIER` | `20` (assouplit les limites anti-abus) | non défini (= 1) |
| `QUEUE_KEY` | `local-queue-key` | généré par `deploy.sh` (aussi enregistré comme secret GitHub) |
| `MAIL_MIN_INTERVAL_MS` | `200` | non défini (= 1000 ms entre deux envois) |
| `MAIL_SIMULATE_RATE_LIMIT` | `0`, ou p.ex. `3` pour simuler la limite Azure (3 e-mails/min) | non défini |

## Structure

```
app/        front Vite (index, commande, lien-perdu, confidentialite, admin/)
api/        Azure Functions v4 (TypeScript) — src/functions/{public,manage,devMails}.ts, src/lib/*
assets/     visuels sources du calendrier
scripts/    prepare-images.mjs
```

## Déploiement Azure

Souscription **ClosiereCornet** (`a49707a6-98fd-4a6b-bf2e-ee56d7bd97c2`), région Europe de l'Ouest.

| Ressource | Rôle | Coût |
|-----------|------|------|
| Static Web App (plan Free) | site + API (Functions managées) | 0 € |
| Storage Account (Table Storage) | commandes, admins, paramètres, journal | < 1 €/mois |
| Communication Services + Email (domaine géré Azure) | envoi des e-mails | quelques centimes |

1. **Infrastructure + paramètres** (idempotent, conserve `APP_SECRET`) :
   ```bash
   az login                                   # compte ayant accès à la souscription
   GITHUB_REPO=<owner>/<repo> ./infra/deploy.sh
   ```
   Avec `GITHUB_REPO`, le jeton de déploiement est enregistré comme secret GitHub `AZURE_STATIC_WEB_APPS_API_TOKEN`.
2. **Code** : chaque push sur `main` lance `.github/workflows/deploy.yml` (tests, build, déploiement).
   Chaque pull request obtient une URL de prévisualisation temporaire.
3. **Premier administrateur** : commande affichée à la fin de `deploy.sh`.
4. **Test en production** : passer une commande avec une vraie adresse, vérifier la réception (et les indésirables),
   tester modification / annulation / effacement, puis effacer.

Le domaine d'envoi géré par Azure (`…azurecomm.net`) fonctionne immédiatement mais est limité en volume
(largement suffisant ici). Pour un expéditeur à votre nom (p.ex. `calendrier@closiere…`), ajouter un domaine
personnalisé dans l'Email Service (enregistrements DNS SPF/DKIM) puis mettre à jour `MAIL_FROM`.

Les photos sources (`assets/`) ne sont pas versionnées : seuls les aperçus WebP générés (`app/public/images/`) le sont.
