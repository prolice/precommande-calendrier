import type { HttpRequest, HttpResponseInit, InvocationContext } from "@azure/functions";
import { ZodError, type ZodType } from "zod";

export class HttpError extends Error {
  constructor(public status: number, message: string, public code?: string) {
    super(message);
  }
}

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): HttpResponseInit {
  return {
    status,
    jsonBody: body,
    headers: { "Cache-Control": "no-store", ...headers },
  };
}

export async function readJson<T>(req: HttpRequest, schema: ZodType<T>): Promise<T> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    throw new HttpError(400, "Requête invalide.");
  }
  return schema.parse(raw);
}

export function clientIp(req: HttpRequest): string {
  // Azure Static Web Apps place l'IP du client en tête de x-forwarded-for.
  const xff = req.headers.get("x-forwarded-for") ?? req.headers.get("x-client-ip") ?? "";
  const first = xff.split(",")[0].trim();
  // Retire un éventuel port (IPv4:port).
  return first.replace(/:\d+$/, "") || "unknown";
}

export function parseCookies(req: HttpRequest): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (req.headers.get("cookie") ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

type Handler = (req: HttpRequest, ctx: InvocationContext) => Promise<HttpResponseInit>;

/** Enveloppe commune : traduit les erreurs en réponses JSON propres, sans fuite de détails. */
export function handle(fn: Handler): Handler {
  return async (req, ctx) => {
    try {
      return await fn(req, ctx);
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message, code: e.code }, e.status);
      if (e instanceof ZodError) {
        return json(
          {
            error: "Certaines informations sont invalides.",
            fields: e.issues.map((i) => ({ field: i.path.join("."), message: i.message })),
          },
          400,
        );
      }
      // Pas de données personnelles dans les logs : uniquement le message technique.
      ctx.error(`Erreur interne: ${(e as Error)?.message}`);
      return json({ error: "Une erreur inattendue est survenue. Veuillez réessayer." }, 500);
    }
  };
}
