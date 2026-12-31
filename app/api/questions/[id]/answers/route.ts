import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { eq, and, ne } from "drizzle-orm";
import { db } from "@/src/db";
import { doctorAnswers, doctorQuestions, users } from "@/src/schema";
import { authOptions } from "@/lib/auth";
import {
  getUserDisplayLabel,
  notifyDoctorResponse,
} from "@/lib/notifications";
import { withCorsHeaders } from "@/lib/cors";
import { getDoctors } from "@/lib/doctors";
import { openAll, sealRow, withoutSeal } from "@/lib/private-data";
import { suspendedMutationBlockedResponse } from "@/lib/suspended-mutation";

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
  try {
    const { id } = await params;
    const origin = request.headers.get("origin");
    const questionId = parseInt(id);

    if (isNaN(questionId)) {
      return jsonResponse({ error: "Invalid question ID" }, 400, origin);
    }

    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return jsonResponse({ error: "Unauthorized" }, 401, origin);
    }

    const [question] = await db
      .select({ userId: doctorQuestions.userId, doctorUserId: doctorQuestions.doctorUserId })
      .from(doctorQuestions)
      .where(eq(doctorQuestions.id, questionId))
      .limit(1);
    if (!question) {
      return jsonResponse({ error: "Question not found" }, 404, origin);
    }

    // The same people who see the question in /api/questions.
    const { id: viewerId, role } = session.user;
    const canSee =
      role === "admin" ||
      question.userId === viewerId ||
      (role === "doctor" && (!question.doctorUserId || question.doctorUserId === viewerId));
    if (!canSee) {
      return jsonResponse({ error: "Forbidden" }, 403, origin);
    }

    const answers = await openAll(
      "doctorAnswers",
      await db
        .select()
        .from(doctorAnswers)
        .where(eq(doctorAnswers.questionId, questionId))
        .orderBy(doctorAnswers.createdAt)
    );

    const doctors = await getDoctors(answers.map((answer) => answer.doctorUserId));

    return jsonResponse(
      answers.map((answer) => {
        const doctor = doctors.get(answer.doctorUserId);
        return {
          id: answer.id,
          answerText: answer.answerText,
          createdAt: answer.createdAt,
          doctorUserId: answer.doctorUserId,
          doctorEmail: doctor?.email ?? null,
          doctorSpecialty: doctor?.profile?.specialty ?? null,
        };
      }),
      200,
      origin
    );
  } catch (error) {
    console.error("Error fetching answers:", error);
    return jsonResponse({ error: "Failed to fetch answers" }, 500, null);
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const origin = request.headers.get("origin");
    const session = await getServerSession(authOptions);
    const questionId = parseInt(id);

    if (!session?.user?.id) {
      return jsonResponse({ error: "Unauthorized" }, 401, origin);
    }

    const suspendedBlock = suspendedMutationBlockedResponse(session, origin);
    if (suspendedBlock) return suspendedBlock;

    if (isNaN(questionId)) {
      return jsonResponse({ error: "Invalid question ID" }, 400, origin);
    }

    // Check if user is a doctor
    const user = await db
      .select({ role: users.role })
      .from(users)
      .where(eq(users.id, session.user.id))
      .limit(1);

    if (!user[0] || user[0].role !== "doctor") {
      return jsonResponse({ error: "Only doctors can answer questions" }, 403, origin);
    }

    const body = await request.json();
    const { answerText } = body;

    if (!answerText?.trim()) {
      return jsonResponse({ error: "Answer text is required" }, 400, origin);
    }

    const [existingQuestion] = await openAll(
      "doctorQuestions",
      await db
        .select()
        .from(doctorQuestions)
        .where(eq(doctorQuestions.id, questionId))
    );

    if (!existingQuestion) {
      return jsonResponse({ error: "Question not found" }, 404, origin);
    }

    if (existingQuestion.status === "closed") {
      return jsonResponse(
        { error: "This question has been closed and no longer accepts answers" },
        403,
        origin
      );
    }

    if (
      existingQuestion.doctorUserId &&
      existingQuestion.doctorUserId !== session.user.id
    ) {
      return jsonResponse(
        { error: "This question was assigned to another doctor" },
        403,
        origin
      );
    }

    const [newAnswer] = await db
      .insert(doctorAnswers)
      .values(
        await sealRow("doctorAnswers", {
          questionId,
          doctorUserId: session.user.id,
          answerText: answerText.trim(),
        })
      )
      .returning();

    await db
      .update(doctorQuestions)
      .set({ status: "answered" })
      .where(
        and(
          eq(doctorQuestions.id, questionId),
          ne(doctorQuestions.status, "closed")
        )
      );

    const actorLabel = await getUserDisplayLabel(session.user.id);
    const questionTitle =
      existingQuestion.questionText?.split("\n\n")[0]?.trim() || "your question";
    await notifyDoctorResponse({
      recipientUserId: existingQuestion.userId,
      actorUserId: session.user.id,
      questionId,
      questionTitle,
      actorLabel,
    });

    return jsonResponse(
      { ...withoutSeal(newAnswer), answerText: answerText.trim() },
      201,
      origin
    );
  } catch (error) {
    console.error("Error creating answer:", error);
    return jsonResponse({ error: "Failed to create answer" }, 500, null);
  }
}
