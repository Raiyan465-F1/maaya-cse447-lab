import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { getServerSession } from "next-auth";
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

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const origin = request.headers.get("origin");
  const session = await getServerSession(authOptions);

  if (!session?.user?.id) {
    return jsonResponse({ error: "Unauthorized" }, 401, origin);
  }

  try {
    const { id } = await params;
    const questionId = Number.parseInt(id, 10);

    if (Number.isNaN(questionId)) {
      return jsonResponse({ error: "Invalid question ID" }, 400, origin);
    }

    const [question] = await openAll(
      "doctorQuestions",
      await db
        .select()
        .from(doctorQuestions)
        .where(
          and(
            eq(doctorQuestions.id, questionId),
            eq(doctorQuestions.userId, session.user.id)
          )
        )
    );

    if (!question) {
      return jsonResponse({ error: "Question not found" }, 404, origin);
    }

    const answers = await openAll(
      "doctorAnswers",
      await db
        .select()
        .from(doctorAnswers)
        .where(eq(doctorAnswers.questionId, questionId))
        .orderBy(doctorAnswers.createdAt)
    );

    const doctors = await getDoctors([
      question.doctorUserId,
      ...answers.map((answer) => answer.doctorUserId),
    ]);
    const assignedDoctor = doctors.get(question.doctorUserId ?? "");

    return jsonResponse(
      {
        ...withoutSeal(question),
        userEmail: session.user.email,
        isSpecified: Boolean(question.doctorUserId),
        specifiedDoctorName: assignedDoctor?.displayName ?? null,
        specifiedDoctorSpecialty: assignedDoctor?.profile?.specialty ?? null,
        answers: answers.map((answer) => ({
          id: answer.id,
          answerText: answer.answerText,
          createdAt: answer.createdAt,
          doctorUserId: answer.doctorUserId,
          doctorDisplayName: buildDisplayName(doctors.get(answer.doctorUserId)),
          doctorSpecialty: doctors.get(answer.doctorUserId)?.profile?.specialty ?? null,
        })),
      },
      200,
      origin
    );
  } catch (error) {
    console.error("Error fetching question details:", error);
    return jsonResponse({ error: "Failed to fetch question details" }, 500, origin);
  }
}
