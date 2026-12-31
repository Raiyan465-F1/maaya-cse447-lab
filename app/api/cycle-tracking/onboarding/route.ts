import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { db } from "@/src/db";
import { userCycleOnboarding } from "@/src/schema";
import { authOptions } from "@/lib/auth";
import { sealRow } from "@/lib/private-data";

export async function POST(request: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const data = await request.json();

    const values = await sealRow("userCycleOnboarding", {
      userId: session.user.id,
      averageCycleLength: data.averageCycleLength,
      averagePeriodLength: data.averagePeriodLength,
      height: data.height,
      weight: data.weight,
      regularity: data.regularity,
      flowIntensity: data.flowIntensity,
      periodSymptoms: data.periodSymptoms,
      concerns: data.concerns,
      stressLevel: data.stressLevel,
      sleepHours: data.sleepHours,
      activityLevel: data.activityLevel,
      hydration: data.hydration,
      primaryGoal: data.primaryGoal,
      notificationsEnabled: data.notificationsEnabled,
      updatedAt: new Date(),
    });

    await db
      .insert(userCycleOnboarding)
      .values(values)
      .onConflictDoUpdate({ target: userCycleOnboarding.userId, set: values });

    return NextResponse.json({ success: true }, { status: 200 });
  } catch (error) {
    console.error("POST onboarding error:", JSON.stringify(error, null, 2));
    const message = error instanceof Error ? error.message : String(error);
    return NextResponse.json({ error: "Internal Server Error", detail: message }, { status: 500 });
  }
}
