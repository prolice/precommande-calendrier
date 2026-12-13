#!/usr/bin/env bash
# Provisionne (ou met à jour) l'infrastructure Azure et configure l'application.
# Idempotent : peut être relancé sans risque. APP_SECRET existant est toujours conservé.
#
#   az login                      # avec un compte ayant accès à la souscription
#   ./infra/deploy.sh
#
# Options (variables d'environnement) :
#   SUBSCRIPTION   (défaut : a49707a6-98fd-4a6b-bf2e-ee56d7bd97c2 — ClosiereCornet)
#   RESOURCE_GROUP (défaut : rg-precommande-calendrier)
#   LOCATION       (défaut : westeurope)
#   PUBLIC_BASE_URL  à définir si un domaine personnalisé est utilisé
#   GITHUB_REPO    (p.ex. owner/repo) : enregistre le jeton de déploiement comme secret GitHub
set -euo pipefail

SUBSCRIPTION="${SUBSCRIPTION:-a49707a6-98fd-4a6b-bf2e-ee56d7bd97c2}"
RESOURCE_GROUP="${RESOURCE_GROUP:-rg-precommande-calendrier}"
LOCATION="${LOCATION:-westeurope}"
HERE="$(cd "$(dirname "$0")" && pwd)"

# az.exe (Windows) appelé depuis WSL renvoie des fins de ligne \r\n.
azq() { az "$@" | tr -d '\r'; }

echo "› Souscription"
az account set --subscription "$SUBSCRIPTION"
azq account show --query "{souscription:name, compte:user.name}" -o tsv

echo "› Fournisseurs de ressources"
for ns in Microsoft.Web Microsoft.Storage Microsoft.Communication; do
  az provider register --namespace "$ns" --wait -o none
done

echo "› Groupe de ressources $RESOURCE_GROUP ($LOCATION)"
az group create -n "$RESOURCE_GROUP" -l "$LOCATION" --tags projet=precommande-calendrier-2027 -o none

echo "› Déploiement Bicep (quelques minutes)"
BICEP_FILE="$HERE/main.bicep"
command -v wslpath >/dev/null && [[ "$(command -v az)" == /mnt/* ]] && BICEP_FILE="$(wslpath -w "$BICEP_FILE")"
OUT=$(azq deployment group create -g "$RESOURCE_GROUP" -n "calendrier-$(date +%Y%m%d%H%M%S)" \
  --template-file "$BICEP_FILE" --parameters location="$LOCATION" \
  --query properties.outputs -o json)
out() { echo "$OUT" | python3 -c "import sys,json;print(json.load(sys.stdin)['$1']['value'])"; }

SWA=$(out staticWebAppName)
SITE_URL="${PUBLIC_BASE_URL:-$(out siteUrl)}"
STORAGE=$(out storageAccountName)
ACS=$(out communicationServiceName)
MAIL_FROM=$(out mailFrom)

echo "› Récupération des chaînes de connexion"
STORAGE_CS=$(azq storage account show-connection-string -g "$RESOURCE_GROUP" -n "$STORAGE" --query connectionString -o tsv)
ACS_ID=$(azq resource show -g "$RESOURCE_GROUP" -n "$ACS" --resource-type Microsoft.Communication/communicationServices --query id -o tsv)
ACS_CS=$(azq rest --method post --url "https://management.azure.com${ACS_ID}/listKeys?api-version=2023-04-01" | python3 -c "import sys,json;print(json.load(sys.stdin)['primaryConnectionString'])")

echo "› APP_SECRET (jamais écrasé : défini uniquement s'il est absent)"
# Azure masque désormais les valeurs relues : on ne teste que la présence de la clé.
SECRET_SETTING=()
if azq staticwebapp appsettings list -n "$SWA" -g "$RESOURCE_GROUP" --query "keys(properties)" -o tsv 2>/dev/null | grep -qx "APP_SECRET"; then
  echo "  secret existant conservé"
else
  SECRET_SETTING=("APP_SECRET=$(python3 -c "import secrets;print(secrets.token_urlsafe(48))")")
  echo "  nouveau secret généré"
fi

echo "› QUEUE_KEY (clé de la tâche planifiée d'envoi des e-mails)"
NEW_QUEUE_KEY=""
if azq staticwebapp appsettings list -n "$SWA" -g "$RESOURCE_GROUP" --query "keys(properties)" -o tsv 2>/dev/null | grep -qx "QUEUE_KEY"; then
  echo "  clé existante conservée"
else
  NEW_QUEUE_KEY=$(python3 -c "import secrets;print(secrets.token_urlsafe(32))")
  SECRET_SETTING+=("QUEUE_KEY=$NEW_QUEUE_KEY")
  echo "  nouvelle clé générée"
fi

echo "› Paramètres de l'application (fusionnés avec l'existant)"
az staticwebapp appsettings set -n "$SWA" -g "$RESOURCE_GROUP" -o none --setting-names \
  "STORAGE_CONNECTION_STRING=$STORAGE_CS" \
  "PUBLIC_BASE_URL=$SITE_URL" \
  "MAIL_MODE=acs" \
  "MAIL_FROM=$MAIL_FROM" \
  "ACS_CONNECTION_STRING=$ACS_CS" \
  "CAMPAIGN=2027" \
  "${SECRET_SETTING[@]}"

if [[ -n "${GITHUB_REPO:-}" ]]; then
  echo "› Variable GitHub SITE_URL et secret QUEUE_KEY"
  gh variable set SITE_URL --repo "$GITHUB_REPO" --body "$SITE_URL"
  if [[ -n "$NEW_QUEUE_KEY" ]]; then
    printf '%s' "$NEW_QUEUE_KEY" | gh secret set QUEUE_KEY --repo "$GITHUB_REPO"
  fi

  echo "› Jeton de déploiement → secret GitHub AZURE_STATIC_WEB_APPS_API_TOKEN ($GITHUB_REPO)"
  azq staticwebapp secrets list -n "$SWA" -g "$RESOURCE_GROUP" --query properties.apiKey -o tsv \
    | gh secret set AZURE_STATIC_WEB_APPS_API_TOKEN --repo "$GITHUB_REPO"
fi

cat <<EOF

✔ Infrastructure prête
  Site           : $SITE_URL
  Static Web App : $SWA
  Stockage       : $STORAGE
  Expéditeur     : $MAIL_FROM

Étapes suivantes :
  1. Déployer le code : push sur la branche main (GitHub Actions).
  2. Créer le premier administrateur en production :
       STORAGE_CONNECTION_STRING="\$(az storage account show-connection-string -g $RESOURCE_GROUP -n $STORAGE --query connectionString -o tsv)" \\
       npm run create-admin -- vous@exemple.be "Votre nom"
EOF
