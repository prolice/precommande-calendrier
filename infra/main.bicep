// Infrastructure de la précommande du calendrier — Closière du Cornet
// Déploiement : voir infra/deploy.sh (les paramètres applicatifs y sont définis, pas ici,
// pour ne jamais écraser APP_SECRET qui chiffre les liens clients).

@description('Préfixe des noms de ressources (minuscules, sans tirets).')
@minLength(3)
@maxLength(12)
param prefix string = 'calcornet'

@description('Région des ressources (données hébergées dans l\'UE).')
param location string = 'westeurope'

var suffix = uniqueString(resourceGroup().id)
var tags = {
  projet: 'precommande-calendrier-2027'
  site: 'closiere-du-cornet'
}

// ---------------------------------------------------------------- stockage (Table Storage)

resource storage 'Microsoft.Storage/storageAccounts@2023-05-01' = {
  name: take('${prefix}${suffix}', 24)
  location: location
  tags: tags
  sku: { name: 'Standard_LRS' }
  kind: 'StorageV2'
  properties: {
    minimumTlsVersion: 'TLS1_2'
    supportsHttpsTrafficOnly: true
    allowBlobPublicAccess: false
    allowSharedKeyAccess: true
    accessTier: 'Hot'
  }
}

// ---------------------------------------------------------------- site + API (Static Web Apps)

resource swa 'Microsoft.Web/staticSites@2023-12-01' = {
  name: '${prefix}-swa-${suffix}'
  location: location
  tags: tags
  sku: { name: 'Free', tier: 'Free' }
  properties: {
    // Le code est déployé par GitHub Actions ou `swa deploy` avec le jeton de déploiement.
    allowConfigFileUpdates: true
    stagingEnvironmentPolicy: 'Enabled'
  }
}

// ---------------------------------------------------------------- e-mails (Azure Communication Services)

resource emailService 'Microsoft.Communication/emailServices@2023-04-01' = {
  name: '${prefix}-email-${suffix}'
  location: 'global'
  tags: tags
  properties: { dataLocation: 'Europe' }
}

// Domaine géré par Azure (xxxx.azurecomm.net) : opérationnel immédiatement, SPF/DKIM inclus.
// À remplacer plus tard par un domaine personnalisé si souhaité.
resource emailDomain 'Microsoft.Communication/emailServices/domains@2023-04-01' = {
  parent: emailService
  name: 'AzureManagedDomain'
  location: 'global'
  tags: tags
  properties: {
    domainManagement: 'AzureManaged'
    userEngagementTracking: 'Disabled'
  }
}

resource senderUsername 'Microsoft.Communication/emailServices/domains/senderUsernames@2023-04-01' = {
  parent: emailDomain
  name: 'DoNotReply'
  properties: {
    username: 'DoNotReply'
    displayName: 'Calendrier Closière du Cornet'
  }
}

resource communication 'Microsoft.Communication/communicationServices@2023-04-01' = {
  name: '${prefix}-acs-${suffix}'
  location: 'global'
  tags: tags
  properties: {
    dataLocation: 'Europe'
    linkedDomains: [ emailDomain.id ]
  }
}

output staticWebAppName string = swa.name
output siteUrl string = 'https://${swa.properties.defaultHostname}'
output storageAccountName string = storage.name
output communicationServiceName string = communication.name
output mailFrom string = 'DoNotReply@${emailDomain.properties.mailFromSenderDomain}'
