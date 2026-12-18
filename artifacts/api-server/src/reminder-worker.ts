import { logger } from "./lib/logger";
import { sendDueCredentialEmails } from "./lib/email-reminders";
import { pool } from "@workspace/db";

const runOnce = process.argv.includes("--once");
const configuredInterval = Number(
  process.env.EMAIL_REMINDER_INTERVAL_HOURS ?? "24",
);
const intervalHours =
  Number.isInteger(configuredInterval) &&
  configuredInterval >= 1 &&
  configuredInterval <= 168
    ? configuredInterval
    : 24;

async function runCheck(): Promise<void> {
  try {
    await sendDueCredentialEmails();
  } catch (error) {
    logger.error(
      { error: error instanceof Error ? error.message : "Unknown error" },
      "Expiration reminder job failed",
    );
  }
}

if (runOnce) {
  await runCheck();
  await pool.end();
} else if (process.env.EMAIL_REMINDER_SCHEDULER_ENABLED !== "true") {
  logger.warn("Expiration reminder worker is disabled");
} else {
  logger.info(
    { intervalHours },
    "Expiration reminder worker started",
  );
  while (true) {
    await runCheck();
    await new Promise((resolve) =>
      setTimeout(resolve, intervalHours * 60 * 60 * 1000),
    );
  }
}
