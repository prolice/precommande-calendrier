import { z } from "zod";

const name = z
  .string({ required_error: "Champ obligatoire." })
  .trim()
  .min(1, "Champ obligatoire.")
  .max(80, "80 caractères maximum.")
  .regex(/^[^<>{}\[\]\\\/@#$%^*=|~`"]+$/u, "Caractères non autorisés.");

export const email = z
  .string({ required_error: "Champ obligatoire." })
  .trim()
  .toLowerCase()
  .max(254, "Adresse trop longue.")
  .email("Adresse e-mail invalide.");

const phone = z
  .string()
  .trim()
  .max(30, "30 caractères maximum.")
  .regex(/^[0-9 +().\/-]*$/, "Numéro de téléphone invalide.")
  .optional()
  .transform((v) => v || undefined);

const comment = z
  .string()
  .trim()
  .max(500, "500 caractères maximum.")
  .optional()
  .transform((v) => v || undefined);

export const quantity = z.coerce
  .number({ invalid_type_error: "Nombre invalide." })
  .int("Nombre entier attendu.")
  .min(1, "Au moins 1 calendrier.");

export const createOrderSchema = z.object({
  firstName: name,
  lastName: name,
  email,
  phone,
  quantity,
  comment,
  consent: z.literal(true, { errorMap: () => ({ message: "Votre accord est nécessaire pour traiter la commande." }) }),
  /** Champ piège invisible : doit rester vide (sinon, robot probable). */
  website: z.string().max(500).optional(),
});
export type CreateOrderInput = z.infer<typeof createOrderSchema>;

export const updateOrderSchema = z.object({
  firstName: name,
  lastName: name,
  phone,
  quantity,
  comment,
});
export type UpdateOrderInput = z.infer<typeof updateOrderSchema>;

export const resendLinkSchema = z.object({ email, website: z.string().max(500).optional() });

export const privacyRequestSchema = z.object({
  name: z.string().trim().min(1, "Indiquez votre nom.").max(120),
  email,
  message: z.string().trim().min(10, "Décrivez votre demande (10 caractères minimum).").max(3000, "3000 caractères maximum."),
  website: z.string().max(500).optional(),
});

export const loginSchema = z.object({
  email,
  password: z.string().min(1).max(200),
});

export const password = z
  .string()
  .min(12, "Le mot de passe doit contenir au moins 12 caractères.")
  .max(200);

export const settingsSchema = z.object({
  isOpen: z.boolean(),
  closingDate: z
    .string()
    .regex(/^(\d{4}-\d{2}-\d{2})?$/, "Date invalide.")
    .transform((v) => v || null)
    .nullable(),
  maxQuantity: z.coerce.number().int().min(1).max(100),
  unitPrice: z.coerce.number().min(0).max(1000).nullable(),
  priceNote: z.string().trim().max(500),
  pickupInfo: z.string().trim().max(1000),
  contactInfo: z.string().trim().max(500),
  purgeAfter: z
    .string()
    .regex(/^(\d{4}-\d{2}-\d{2})?$/, "Date invalide.")
    .transform((v) => v || null)
    .nullable(),
});
export type SettingsInput = z.infer<typeof settingsSchema>;

export const adminOrderPatchSchema = z.object({
  status: z.enum(["confirmed", "collected", "cancelled"]).optional(),
  quantity: quantity.max(100).optional(),
  adminNote: z.string().trim().max(1000).optional(),
});

export const createAdminSchema = z.object({
  email,
  displayName: z.string().trim().min(1).max(80),
  password,
  notify: z.boolean().default(true),
});

export const patchAdminSchema = z.object({
  active: z.boolean().optional(),
  notify: z.boolean().optional(),
  displayName: z.string().trim().min(1).max(80).optional(),
  password: password.optional(),
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(200),
  newPassword: password,
});
