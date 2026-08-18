import { z } from "zod";
import type { Translator } from "./auth";

/** Therapist onboarding schemas. Factories for the reason described in ./auth. */

export function makeTreatmentDomainsSchema(t: Translator) {
  return z.object({
    domainIds: z.array(z.string().uuid()).min(1, t("selectAtLeastOneDomain")),
  });
}
export type TreatmentDomainsValues = z.infer<ReturnType<typeof makeTreatmentDomainsSchema>>;

export function makeSpecialtiesSchema(t: Translator) {
  return z.object({
    specialtyIds: z.array(z.string().uuid()).min(1, t("selectAtLeastOneSpecialty")),
  });
}
export type SpecialtiesValues = z.infer<ReturnType<typeof makeSpecialtiesSchema>>;

export function makePricingSchema(t: Translator) {
  return z.object({
    pricingModel: z.enum(["per_treatment", "per_heali_package"], {
      error: t("selectPricingModel"),
    }),
    price: z
      .string()
      .min(1, t("required"))
      .refine((val) => !isNaN(Number(val)) && Number(val) > 0, {
        message: t("enterValidPrice"),
      }),
  });
}
export type PricingValues = z.infer<ReturnType<typeof makePricingSchema>>;

export function makeLanguagesSchema(t: Translator) {
  return z.object({
    languages: z.array(z.string()).min(1, t("selectAtLeastOneLanguage")),
  });
}
export type LanguagesValues = z.infer<ReturnType<typeof makeLanguagesSchema>>;

// Israeli mobile/landline without the leading 0. The +972 prefix is appended
// at submit time in the step component, so this only validates the local part.
function israeliLocalPhone(t: Translator) {
  return z.string().min(1, t("required")).regex(/^[2-9]\d{8}$/, t("invalidPhone"));
}

export function makeClientInvoiceSlotSchema(t: Translator) {
  return z.object({
    fileUrl: z.string().url(t("uploadFile")),
    fileName: z.string().min(1),
    clientName: z.string().min(1, t("required")),
    clientPhone: israeliLocalPhone(t),
  });
}
export type ClientInvoiceSlot = z.infer<ReturnType<typeof makeClientInvoiceSlotSchema>>;

export function makeClientInvoicesSchema(t: Translator) {
  return z.object({
    invoices: z.array(makeClientInvoiceSlotSchema(t)).length(5, t("uploadFiveInvoices")),
  });
}

export function makeBioSchema(t: Translator) {
  return z.object({
    bio: z.string().min(50, t("bioMinChars")),
    certificationDescription: z.string().min(1, t("required")),
  });
}
export type BioValues = z.infer<ReturnType<typeof makeBioSchema>>;
