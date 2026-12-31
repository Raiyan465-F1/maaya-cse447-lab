import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { desc, eq, inArray } from "drizzle-orm";
import { authOptions } from "@/lib/auth";
import { openAll, withoutSeal } from "@/lib/private-data";
import { withCorsHeaders } from "@/lib/cors";
import { buildDisplayName, getDoctors } from "@/lib/doctors";
import { db } from "@/src/db";
import { doctorAnswers, doctorQuestions } from "@/src/schema";

function jsonResponse(
  data: object,
  status: number,
  origin: string | null
): NextResponse {
  const res = NextResponse.json(data, { status });
  Object.entries(withCorsHeaders(origin)).forEach(([key, value]) => {
    res.headers.set(key, value);
  });
  return res;
}

export async function GET(request: NextRequest) {
  const origin = request.headers.get("origin");
  const session = await getServerSession(authOptions);

  if (!session?.user?.id) {
    return jsonResponse({ error: "Unauthorized" }, 401, origin);
  }

  try {
    const questions = await openAll(
      "doctorQuestions",
      await db
        .select()
        .from(doctorQuestions)
        .where(eq(doctorQuestions.userId, session.user.id))
        .orderBy(desc(doctorQuestions.createdAt))
    );

    if (questions.length === 0) {
      return jsonResponse([], 200, origin);
    }

    const questionIds = questions.map((question) => question.id);
    const answers = await openAll(
      "doctorAnswers",
      await db
        .select()
        .from(doctorAnswers)
        .where(inArray(doctorAnswers.questionId, questionIds))
        .orderBy(doctorAnswers.createdAt)
    );

    const doctors = await getDoctors([
      ...questions.map((question) => question.doctorUserId),
      ...answers.map((answer) => answer.doctorUserId),
    ]);

    const answersByQuestion = new Map<number, Array<{
      id: number;
      answerText: string;
      createdAt: Date;
      doctorDisplayName: string;
      doctorSpecialty: string | null;
    }>>();

    answers.forEach((answer) => {
      const questionAnswers = answersByQuestion.get(answer.questionId) ?? [];
      questionAnswers.push({
        id: answer.id,
        answerText: answer.answerText ?? "",
        createdAt: answer.createdAt,
        doctorDisplayName: buildDisplayName(doctors.get(answer.doctorUserId)),
        doctorSpecialty: doctors.get(answer.doctorUserId)?.profile?.specialty ?? null,
      });
      answersByQuestion.set(answer.questionId, questionAnswers);
    });

    const payload = questions.map((question) => {
      const assignedDoctor = doctors.get(question.doctorUserId ?? "");
      return {
        ...withoutSeal(question),
        userEmail: session.user.email,
        isSpecified: Boolean(question.doctorUserId),
        specifiedDoctorName: assignedDoctor?.displayName ?? null,
        specifiedDoctorSpecialty: assignedDoctor?.profile?.specialty ?? null,
        answers: answersByQuestion.get(question.id) ?? [],
      };
    });

    return jsonResponse(payload, 200, origin);
  } catch (error) {
    console.error("Error fetching current user's questions:", error);
    return jsonResponse({ error: "Failed to fetch your questions" }, 500, origin);
  }
}
