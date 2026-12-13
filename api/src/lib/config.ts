function env(name: string, fallback?: string): string {
  const v = process.env[name];
  if (v !== undefined && v !== "") return v;
  if (fallback !== undefined) return fallback;
  throw new Error(`Variable d'environnement manquante : ${name}`);
}

export const config = {
  get storageConnectionString() {
    return env("STORAGE_CONNECTION_STRING", "UseDevelopmentStorage=true");
  },
  get appSecret() {
    const s = env("APP_SECRET");
    if (s.length < 32) throw new Error("APP_SECRET doit faire au moins 32 caractères");
    return s;
  },
  get publicBaseUrl() {
    return env("PUBLIC_BASE_URL", "http://localhost:4280").replace(/\/+$/, "");
  },
  get mailMode(): "file" | "acs" {
    return env("MAIL_MODE", "file") === "acs" ? "acs" : "file";
  },
  get mailOutboxDir() {
    return env("MAIL_OUTBOX_DIR", ".mail-outbox");
  },
  get mailFrom() {
    return env("MAIL_FROM", "DoNotReply@example.com");
  },
  get acsConnectionString() {
    return env("ACS_CONNECTION_STRING");
  },
  /** Partition des commandes : une campagne = une année de calendrier. */
  get campaign() {
    return env("CAMPAIGN", "2027");
  },
};
