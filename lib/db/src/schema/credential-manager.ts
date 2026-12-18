import {
  date,
  integer,
  pgTable,
  pgEnum,
  real,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const peopleTable = pgTable("credential_people", {
  id: serial("id").primaryKey(),
  firstName: text("first_name").notNull(),
  lastName: text("last_name").notNull(),
  email: text("email"),
  position: text("position"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const credentialsTable = pgTable("credential_records", {
  id: serial("id").primaryKey(),
  personId: integer("person_id")
    .notNull()
    .references(() => peopleTable.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  issuedDate: date("issued_date", { mode: "string" }).notNull(),
  validForYears: real("valid_for_years").notNull(),
  sortOrder: integer("sort_order").notNull().default(0),
  fileName: text("file_name"),
  filePath: text("file_path"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const credentialFileChangeActionEnum = pgEnum("credential_file_change_action", [
  "added",
  "replaced",
  "removed",
]);

export const credentialFileHistoryTable = pgTable("credential_file_history", {
  id: serial("id").primaryKey(),
  personId: integer("person_id")
    .notNull()
    .references(() => peopleTable.id, { onDelete: "cascade" }),
  credentialId: integer("credential_id")
    .references(() => credentialsTable.id, { onDelete: "set null" }),
  credentialTitle: text("credential_title").notNull(),
  action: credentialFileChangeActionEnum("action").notNull(),
  fileName: text("file_name").notNull(),
  changedAt: timestamp("changed_at", { withTimezone: true }).notNull().defaultNow(),
});

export const credentialEmailSettingsTable = pgTable("credential_email_settings", {
  id: integer("id").primaryKey().default(1),
  expiringSubject: text("expiring_subject").notNull(),
  expiringBody: text("expiring_body").notNull(),
  expiredSubject: text("expired_subject").notNull(),
  expiredBody: text("expired_body").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

export const credentialEmailStageEnum = pgEnum("credential_email_stage", [
  "expiring",
  "expired",
]);

export const credentialEmailNotificationStateEnum = pgEnum(
  "credential_email_notification_state",
  ["sending", "sent", "failed"],
);

export const credentialEmailNotificationsTable = pgTable(
  "credential_email_notifications",
  {
    id: serial("id").primaryKey(),
    personId: integer("person_id")
      .notNull()
      .references(() => peopleTable.id, { onDelete: "cascade" }),
    credentialId: integer("credential_id")
      .notNull()
      .references(() => credentialsTable.id, { onDelete: "cascade" }),
    stage: credentialEmailStageEnum("stage").notNull(),
    expiresOn: date("expires_on", { mode: "string" }).notNull(),
    state: credentialEmailNotificationStateEnum("state").notNull(),
    attempts: integer("attempts").notNull().default(0),
    lastError: text("last_error"),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    uniqueIndex("credential_email_notifications_stage_expiry_unique").on(
      table.credentialId,
      table.stage,
      table.expiresOn,
    ),
  ],
);

export const insertPersonSchema = createInsertSchema(peopleTable).omit({
  id: true,
  createdAt: true,
});
export const insertCredentialSchema = createInsertSchema(credentialsTable).omit({
  id: true,
  sortOrder: true,
  createdAt: true,
});
export const insertCredentialEmailSettingsSchema = createInsertSchema(
  credentialEmailSettingsTable,
).omit({ id: true, updatedAt: true });
export const insertCredentialEmailNotificationSchema = createInsertSchema(
  credentialEmailNotificationsTable,
).omit({ id: true, createdAt: true, updatedAt: true });

export type InsertPerson = z.infer<typeof insertPersonSchema>;
export type InsertCredential = z.infer<typeof insertCredentialSchema>;
export type InsertCredentialEmailSettings = z.infer<
  typeof insertCredentialEmailSettingsSchema
>;
export type InsertCredentialEmailNotification = z.infer<
  typeof insertCredentialEmailNotificationSchema
>;
export type Person = typeof peopleTable.$inferSelect;
export type CredentialRecord = typeof credentialsTable.$inferSelect;
export type CredentialEmailSettings = typeof credentialEmailSettingsTable.$inferSelect;
export type CredentialEmailNotification =
  typeof credentialEmailNotificationsTable.$inferSelect;
