import { and, desc, eq, sql } from "drizzle-orm";
import nodemailer from "nodemailer";
import {
  credentialEmailNotificationsTable,
  credentialEmailSettingsTable,
  credentialsTable,
  db,
  peopleTable,
} from "@workspace/db";
import { logger } from "./logger";
import { getCredentialStatus, getExpiryDate } from "./credential-status";

const SETTINGS_ID = 1;
const DEFAULT_TEMPLATES = {
  expiringSubject: "Your {{credentialTitle}} credential is nearing expiration",
  expiringBody:
    "Hello {{personName}},\n\nOur records show that your {{credentialTitle}} credential is nearing expiration on {{expiresOn}} ({{daysRemaining}} days remaining).\n\nPlease contact your administrator if you have already renewed it.\n\nThank you,\nCredentialRoom",
  expiredSubject: "Your {{credentialTitle}} credential has expired",
  expiredBody:
    "Hello {{personName}},\n\nOur records show that your {{credentialTitle}} credential expired on {{expiresOn}}.\n\nPlease contact your administrator to provide an updated credential.\n\nThank you,\nCredentialRoom",
};

type EmailStage = "expiring" | "expired";
type TemplateFields = typeof DEFAULT_TEMPLATES;

export async function getEmailTemplates(): Promise<TemplateFields> {
  await db
    .insert(credentialEmailSettingsTable)
    .values({ id: SETTINGS_ID, ...DEFAULT_TEMPLATES })
    .onConflictDoNothing();

  const [settings] = await db
    .select({
      expiringSubject: credentialEmailSettingsTable.expiringSubject,
      expiringBody: credentialEmailSettingsTable.expiringBody,
      expiredSubject: credentialEmailSettingsTable.expiredSubject,
      expiredBody: credentialEmailSettingsTable.expiredBody,
    })
    .from(credentialEmailSettingsTable)
    .where(eq(credentialEmailSettingsTable.id, SETTINGS_ID));

  if (!settings) throw new Error("Email templates could not be loaded");
  return settings;
}

function smtpOptions() {
  const host = process.env.SMTP_HOST?.trim();
  const from = process.env.SMTP_FROM?.trim();
  const rawPort = process.env.SMTP_PORT?.trim() || "587";
  const port = Number(rawPort);
  const user = process.env.SMTP_USER?.trim();
  const password = process.env.SMTP_PASSWORD;
  const secure = process.env.SMTP_SECURE?.trim().toLowerCase() === "true";
  const authIsValid = Boolean(user) === Boolean(password);

  if (
    !host ||
    !from ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535 ||
    !authIsValid
  ) {
    return null;
  }

  return {
    host,
    port,
    secure,
    from,
    auth: user && password ? { user, pass: password } : undefined,
  };
}

export function isSmtpConfigured(): boolean {
  return smtpOptions() !== null;
}

export function isReminderSchedulerEnabled(): boolean {
  return process.env.EMAIL_REMINDER_SCHEDULER_ENABLED === "true";
}

function renderTemplate(
  template: string,
  values: Record<string, string>,
): string {
  return template.replace(
    /\{\{(personName|credentialTitle|expiresOn|daysRemaining)\}\}/g,
    (_placeholder, key: string) => values[key] ?? "",
  );
}

function daysRemaining(expiresOn: string): number {
  const [year, month, day] = expiresOn.split("-").map(Number);
  const [todayYear, todayMonth, todayDay] = new Date()
    .toISOString()
    .slice(0, 10)
    .split("-")
    .map(Number);
  const expiry = Date.UTC(year, month - 1, day);
  const today = Date.UTC(todayYear, todayMonth - 1, todayDay);
  return Math.ceil((expiry - today) / 86_400_000);
}

export type EmailReminderRunResult = {
  smtpConfigured: boolean;
  considered: number;
  sent: number;
  failed: number;
  skippedWithoutEmail: number;
  skippedAlreadyHandled: number;
};

export async function sendDueCredentialEmails(): Promise<EmailReminderRunResult> {
  const options = smtpOptions();
  const result: EmailReminderRunResult = {
    smtpConfigured: Boolean(options),
    considered: 0,
    sent: 0,
    failed: 0,
    skippedWithoutEmail: 0,
    skippedAlreadyHandled: 0,
  };

  if (!options) {
    logger.warn(
      "Expiration reminder job skipped because SMTP is not configured",
    );
    return result;
  }

  const templates = await getEmailTemplates();
  const transporter = nodemailer.createTransport({
    host: options.host,
    port: options.port,
    secure: options.secure,
    auth: options.auth,
  });
  const records = await db
    .select({
      credential: credentialsTable,
      person: peopleTable,
    })
    .from(credentialsTable)
    .innerJoin(peopleTable, eq(credentialsTable.personId, peopleTable.id));

  for (const { credential, person } of records) {
    const status = getCredentialStatus(
      credential.issuedDate,
      credential.validForYears,
    );
    if (status !== "expiring" && status !== "expired") continue;
    result.considered += 1;

    const recipient = person.email?.trim();
    if (!recipient) {
      result.skippedWithoutEmail += 1;
      continue;
    }

    const stage: EmailStage = status;
    const expiresOn = getExpiryDate(
      credential.issuedDate,
      credential.validForYears,
    );
    const [newNotification] = await db
      .insert(credentialEmailNotificationsTable)
      .values({
        personId: person.id,
        credentialId: credential.id,
        stage,
        expiresOn,
        state: "sending",
        attempts: 1,
      })
      .onConflictDoNothing()
      .returning({ id: credentialEmailNotificationsTable.id });

    let notificationId = newNotification?.id;
    if (!notificationId) {
      const [existing] = await db
        .select({
          id: credentialEmailNotificationsTable.id,
          state: credentialEmailNotificationsTable.state,
        })
        .from(credentialEmailNotificationsTable)
        .where(
          and(
            eq(credentialEmailNotificationsTable.credentialId, credential.id),
            eq(credentialEmailNotificationsTable.stage, stage),
            eq(credentialEmailNotificationsTable.expiresOn, expiresOn),
          ),
        );

      if (existing?.state !== "failed") {
        result.skippedAlreadyHandled += 1;
        continue;
      }

      const [claimed] = await db
        .update(credentialEmailNotificationsTable)
        .set({
          state: "sending",
          attempts: sql`${credentialEmailNotificationsTable.attempts} + 1`,
          lastError: null,
        })
        .where(
          and(
            eq(credentialEmailNotificationsTable.id, existing.id),
            eq(credentialEmailNotificationsTable.state, "failed"),
          ),
        )
        .returning({ id: credentialEmailNotificationsTable.id });
      notificationId = claimed?.id;
      if (!notificationId) {
        result.skippedAlreadyHandled += 1;
        continue;
      }
    }

    const values = {
      personName: `${person.firstName} ${person.lastName}`,
      credentialTitle: credential.title,
      expiresOn,
      daysRemaining: String(daysRemaining(expiresOn)),
    };
    const subject = renderTemplate(
      stage === "expiring"
        ? templates.expiringSubject
        : templates.expiredSubject,
      values,
    );
    const text = renderTemplate(
      stage === "expiring" ? templates.expiringBody : templates.expiredBody,
      values,
    );

    try {
      await transporter.sendMail({
        from: options.from,
        to: recipient,
        subject,
        text,
      });
      await db
        .update(credentialEmailNotificationsTable)
        .set({ state: "sent", sentAt: new Date(), lastError: null })
        .where(eq(credentialEmailNotificationsTable.id, notificationId));
      result.sent += 1;
    } catch {
      await db
        .update(credentialEmailNotificationsTable)
        .set({ state: "failed", lastError: "SMTP delivery failed" })
        .where(eq(credentialEmailNotificationsTable.id, notificationId));
      logger.error(
        { credentialId: credential.id, stage },
        "Expiration email delivery failed",
      );
      result.failed += 1;
    }
  }

  await transporter.close();
  logger.info(
    {
      considered: result.considered,
      sent: result.sent,
      failed: result.failed,
      skippedWithoutEmail: result.skippedWithoutEmail,
      skippedAlreadyHandled: result.skippedAlreadyHandled,
    },
    "Expiration email reminder run completed",
  );
  return result;
}

export async function listEmailReminderDeliveries(limit = 50) {
  const records = await db
    .select({
      id: credentialEmailNotificationsTable.id,
      firstName: peopleTable.firstName,
      lastName: peopleTable.lastName,
      credentialTitle: credentialsTable.title,
      stage: credentialEmailNotificationsTable.stage,
      expiresOn: credentialEmailNotificationsTable.expiresOn,
      state: credentialEmailNotificationsTable.state,
      attempts: credentialEmailNotificationsTable.attempts,
      lastError: credentialEmailNotificationsTable.lastError,
      sentAt: credentialEmailNotificationsTable.sentAt,
      updatedAt: credentialEmailNotificationsTable.updatedAt,
    })
    .from(credentialEmailNotificationsTable)
    .innerJoin(
      peopleTable,
      eq(credentialEmailNotificationsTable.personId, peopleTable.id),
    )
    .innerJoin(
      credentialsTable,
      eq(credentialEmailNotificationsTable.credentialId, credentialsTable.id),
    )
    .orderBy(desc(credentialEmailNotificationsTable.updatedAt))
    .limit(limit);

  return records.map((record) => ({
    id: record.id,
    personName: `${record.firstName} ${record.lastName}`,
    credentialTitle: record.credentialTitle,
    stage: record.stage,
    expiresOn: record.expiresOn,
    state: record.state,
    attempts: record.attempts,
    lastError: record.lastError,
    sentAt: record.sentAt?.toISOString() ?? null,
    updatedAt: record.updatedAt.toISOString(),
  }));
}
