import { eq } from "drizzle-orm";
import { Router, type IRouter } from "express";
import {
  credentialEmailSettingsTable,
  db,
} from "@workspace/db";
import {
  GetEmailSettingsResponse,
  ListEmailReminderDeliveriesResponse,
  RunEmailReminderCheckResponse,
  UpdateEmailSettingsBody,
  UpdateEmailSettingsResponse,
} from "@workspace/api-zod";
import {
  getEmailTemplates,
  isReminderSchedulerEnabled,
  isSmtpConfigured,
  listEmailReminderDeliveries,
  sendDueCredentialEmails,
} from "../lib/email-reminders";
import { requireAdmin } from "../middlewares/admin-auth";

const router: IRouter = Router();
const SETTINGS_ID = 1;

router.use(requireAdmin);

router.get("/settings/email", async (_req, res): Promise<void> => {
  const templates = await getEmailTemplates();
  res.json(
    GetEmailSettingsResponse.parse({
      ...templates,
      smtpConfigured: isSmtpConfigured(),
      schedulerEnabled: isReminderSchedulerEnabled(),
    }),
  );
});

router.put("/settings/email", async (req, res): Promise<void> => {
  const parsed = UpdateEmailSettingsBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  if (
    parsed.data.expiringSubject.includes("\r") ||
    parsed.data.expiringSubject.includes("\n") ||
    parsed.data.expiredSubject.includes("\r") ||
    parsed.data.expiredSubject.includes("\n")
  ) {
    res.status(400).json({ error: "Email subjects must not contain new lines" });
    return;
  }

  await getEmailTemplates();
  await db
    .update(credentialEmailSettingsTable)
    .set(parsed.data)
    .where(eq(credentialEmailSettingsTable.id, SETTINGS_ID));

  const templates = await getEmailTemplates();
  res.json(
    UpdateEmailSettingsResponse.parse({
      ...templates,
      smtpConfigured: isSmtpConfigured(),
      schedulerEnabled: isReminderSchedulerEnabled(),
    }),
  );
});

router.get(
  "/settings/email/reminders",
  async (_req, res): Promise<void> => {
    const deliveries = await listEmailReminderDeliveries();
    res.json(ListEmailReminderDeliveriesResponse.parse(deliveries));
  },
);

router.post("/settings/email/run", async (_req, res): Promise<void> => {
  const result = await sendDueCredentialEmails();
  res.json(RunEmailReminderCheckResponse.parse(result));
});

export default router;
