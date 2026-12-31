/**
 * Loads a user's encrypted health data. The database cannot sort or search encrypted dates,
 * so that happens here. Do not import this module from Client Components.
 */
import { and, eq, gte } from "drizzle-orm";
import { openAll } from "@/lib/private-data";
import { db } from "@/src/db";
import { cycleLogs, symptomLogs, userCycleOnboarding } from "@/src/schema";

const DAY_MS = 24 * 60 * 60 * 1000;

/** YYYY-MM-DD, as the date columns used to store it. */
export const toDay = (date: Date) => date.toISOString().slice(0, 10);

/** The user's cycles, newest first. */
export async function getCycleLogs(userId: string) {
  const logs = await openAll(
    "cycleLogs",
    await db.select().from(cycleLogs).where(eq(cycleLogs.userId, userId)),
  );
  return logs.sort((a, b) => (b.startDate ?? "").localeCompare(a.startDate ?? "") || b.id - a.id);
}

export async function getOnboarding(userId: string) {
  const [onboarding] = await openAll(
    "userCycleOnboarding",
    await db.select().from(userCycleOnboarding).where(eq(userCycleOnboarding.userId, userId)),
  );
  return onboarding ?? null;
}

/** The symptoms logged for one day. Only rows saved since the day before are decrypted. */
export async function getSymptomLogsOf(userId: string, day: string) {
  const logs = await openAll(
    "symptomLogs",
    await db
      .select()
      .from(symptomLogs)
      .where(
        and(
          eq(symptomLogs.userId, userId),
          gte(symptomLogs.createdAt, new Date(Date.parse(day) - DAY_MS)),
        ),
      )
      .orderBy(symptomLogs.id),
  );
  return logs.filter((log) => log.logDate === day);
}
