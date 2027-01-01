/** Loads, decrypts and sorts a user's health data. Server-only. */
import { and, eq, gte } from "drizzle-orm";
import { openAll } from "@/lib/private-data";
import { db } from "@/src/db";
import { cycleLogs, symptomLogs, userCycleOnboarding } from "@/src/schema";

const DAY_MS = 24 * 60 * 60 * 1000;

/** Formats a date as YYYY-MM-DD. */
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

/** The symptoms logged for one day. */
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
