export type CredentialStatus = "valid" | "expiring" | "expired";

function parseDateOnly(value: string): Date {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day));
}

function formatDateOnly(value: Date): string {
  return value.toISOString().slice(0, 10);
}

export function getExpiryDate(issuedDate: string, validForYears: number): string {
  const issue = parseDateOnly(issuedDate);
  const monthsToAdd = Math.max(1, Math.round(validForYears * 12));
  const targetMonth = issue.getUTCMonth() + monthsToAdd;
  const targetYear = issue.getUTCFullYear() + Math.floor(targetMonth / 12);
  const month = targetMonth % 12;
  const lastDayOfTargetMonth = new Date(
    Date.UTC(targetYear, month + 1, 0),
  ).getUTCDate();
  const day = Math.min(issue.getUTCDate(), lastDayOfTargetMonth);
  return formatDateOnly(new Date(Date.UTC(targetYear, month, day)));
}

export function getCredentialStatus(
  issuedDate: string,
  validForYears: number,
  today = formatDateOnly(new Date()),
): CredentialStatus {
  const expiresOn = getExpiryDate(issuedDate, validForYears);
  if (today > expiresOn) return "expired";

  const issue = parseDateOnly(issuedDate).getTime();
  const expiry = parseDateOnly(expiresOn).getTime();
  const current = parseDateOnly(today).getTime();
  const elapsedRatio = (current - issue) / (expiry - issue);
  return elapsedRatio > 0.7 ? "expiring" : "valid";
}
