import { z } from "zod";

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .pipe(z.email({ message: "invalid_email" }));

export const displayNameSchema = z
  .string()
  .trim()
  .min(2, { message: "name_too_short" })
  .max(60, { message: "name_too_long" })
  .refine((v) => !/[<>]/.test(v), { message: "name_invalid" });

export const verifyEmailSchema = z.object({ token: z.string().min(20).max(200) });
