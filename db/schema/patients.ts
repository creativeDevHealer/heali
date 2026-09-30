import { pgTable, uuid, text, date, jsonb, timestamp } from "drizzle-orm/pg-core";
import { users } from "./users";
import { genderEnum } from "./enums";

export const patientProfiles = pgTable("patient_profiles", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().unique().references(() => users.id, { onDelete: "cascade" }),
  dateOfBirth: date("date_of_birth"),
  gender: genderEnum("gender"),
  city: text("city"),
  area: text("area"),
  phone: text("phone"),
  profilePhotoUrl: text("profile_photo_url"),
  questionnaireResponses: jsonb("questionnaire_responses"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * The Heali Assistant's latest result for a patient — PRD §9.1 "Matched" tab
 * and the home page's "recommended for you". One row per patient, replaced on
 * every run. `practitionerIds` is the ranked list as the results screen showed
 * it; profiles that are no longer approved and public are dropped when read.
 * Service-role only (RLS on, no grants to anon/authenticated).
 */
export const patientMatches = pgTable("patient_matches", {
  patientId: uuid("patient_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  practitionerIds: uuid("practitioner_ids").array().notNull().default([]),
  keywords: text("keywords").array().notNull().default([]),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
