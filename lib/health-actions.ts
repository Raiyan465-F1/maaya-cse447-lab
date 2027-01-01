"use server";

import { getServerSession } from "next-auth/next";
import { authOptions } from "@/lib/auth";
import { db } from "@/src/db";
import { symptomLogs } from "@/src/schema";
import { getSymptomLogsOf } from "@/lib/health-data";
import { sealEdit, sealRow } from "@/lib/private-data";
import { eq } from "drizzle-orm";

/** Returns the mood logged for the user's local day. */
export async function getTodayMood(localDateStr: string) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) return null;

  const existingLogs = await getSymptomLogsOf(session.user.id, localDateStr);

  if (existingLogs.length > 0 && existingLogs[0].symptoms) {
    const symptomsObj = existingLogs[0].symptoms as { mood?: string };
    if (symptomsObj.mood) {
      return symptomsObj.mood;
    }
  }

  return null;
}

/** Saves the mood once per local day. */
export async function saveDailyMood(mood: string, localDateStr: string) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return { error: "You must be logged in to track your cycle insights." };
  }

  const existingLogs = await getSymptomLogsOf(session.user.id, localDateStr);

  if (existingLogs.length > 0) {
    const existingObj = (existingLogs[0].symptoms as Record<string, any>) || {};
    
    if (existingObj.mood) {
      return { error: "Mood already strictly locked for today. Wait until 12:00 AM." };
    }
    
    // Keep symptoms already logged today.
    await db
      .update(symptomLogs)
      .set({
        ...(await sealEdit("symptomLogs", existingLogs[0], { symptoms: { ...existingObj, mood } })),
        updatedAt: new Date(),
      })
      .where(eq(symptomLogs.id, existingLogs[0].id));
      
    return { success: true };
  }

  await db.insert(symptomLogs).values(
    await sealRow("symptomLogs", {
      userId: session.user.id,
      logDate: localDateStr,
      symptoms: { mood },
    }),
  );

  return { success: true };
}

