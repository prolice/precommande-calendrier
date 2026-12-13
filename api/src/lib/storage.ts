import { TableClient, TableServiceClient } from "@azure/data-tables";
import { config } from "./config";

export const TABLES = {
  orders: "Orders",
  admins: "Admins",
  settings: "Settings",
  audit: "Audit",
  rateLimits: "RateLimits",
  mailQueue: "MailQueue",
} as const;

type TableName = (typeof TABLES)[keyof typeof TABLES];

const clients = new Map<TableName, TableClient>();
let ready: Promise<void> | null = null;

function allowInsecure() {
  // Azurite en local tourne en http.
  return config.storageConnectionString.includes("UseDevelopmentStorage=true") ||
    config.storageConnectionString.includes("127.0.0.1");
}

async function ensureTables() {
  const service = TableServiceClient.fromConnectionString(config.storageConnectionString, {
    allowInsecureConnection: allowInsecure(),
  });
  for (const name of Object.values(TABLES)) {
    try {
      await service.createTable(name);
    } catch (e: any) {
      if (e?.statusCode !== 409) throw e;
    }
  }
}

export async function table(name: TableName): Promise<TableClient> {
  if (!ready) {
    ready = ensureTables().catch((e) => {
      ready = null;
      throw e;
    });
  }
  await ready;
  let c = clients.get(name);
  if (!c) {
    c = TableClient.fromConnectionString(config.storageConnectionString, name, {
      allowInsecureConnection: allowInsecure(),
    });
    clients.set(name, c);
  }
  return c;
}

export function isNotFound(e: unknown): boolean {
  return (e as any)?.statusCode === 404;
}

/** Échappe une valeur pour un filtre OData. */
export function odata(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}
