import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { desc, eq, inArray, isNull, or } from "drizzle-orm";
import { db } from "@/src/db";
import { doctorAnswers, doctorQuestions, users } from "@/src/schema";
import { authOptions } from "@/lib/auth";
import {
  getUserDisplayLabel,
  notifyDoctorQuestionAssigned,
} from "@/lib/notifications";
import { withCorsHeaders } from "@/lib/cors";
import { buildDisplayName, getDoctors } from "@/lib/doctors";
import { getUsers, openAll, sealRow, withoutSeal } from "@/lib/private-data";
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

export async function GET(request: NextRequest) {
  try {
    const origin = request.headers.get("origin");
    const session = await getServerSession(authOptions);

    if (!session?.user?.id) {
      return jsonResponse({ error: "Unauthorized" }, 401, origin);
    }

    const [currentUser] = await db
      .select({ role: users.role })
      .from(users)
      .where(eq(users.id, session.user.id))
      .limit(1);

    const visible =
      currentUser?.role === "admin"
        ? undefined
        : currentUser?.role === "doctor"
          ? or(
              isNull(doctorQuestions.doctorUserId),
              eq(doctorQuestions.doctorUserId, session.user.id)
            )
          : eq(doctorQuestions.userId, session.user.id);
    const questions = await openAll(
      "doctorQuestions",
      await db
        .select()
        .from(doctorQuestions)
        .where(visible)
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

    const [askers, doctors] = await Promise.all([
      getUsers(questions.map((question) => question.userId)),
      getDoctors([
        ...questions.map((question) => question.doctorUserId),
        ...answers.map((answer) => answer.doctorUserId),
      ]),
    ]);

    const answersByQuestion = new Map<number, Array<{
      id: number;
      answerText: string;
      createdAt: Date;
      doctorUserId: string;
      doctorDisplayName: string;
      doctorSpecialty: string | null;
    }>>();

    answers.forEach((answer) => {
      const list = answersByQuestion.get(answer.questionId) ?? [];
      list.push({
        id: answer.id,
        answerText: answer.answerText ?? "",
        createdAt: answer.createdAt,
        doctorUserId: answer.doctorUserId,
        doctorDisplayName: buildDisplayName(doctors.get(answer.doctorUserId)),
        doctorSpecialty: doctors.get(answer.doctorUserId)?.profile?.specialty ?? null,
      });
      answersByQuestion.set(answer.questionId, list);
    });

    const payload = questions.map((question) => {
      // Hide the author of an anonymous question from doctors.
      const hideAsker =
        question.isAnonymous &&
        currentUser?.role !== "admin" &&
        question.userId !== session.user.id;
      const asker = hideAsker ? undefined : askers.get(question.userId);
      const assignedDoctor = doctors.get(question.doctorUserId ?? "");
      return {
        ...withoutSeal(question),
        userId: hideAsker ? null : question.userId,
        userEmail: asker?.email ?? null,
        userAgeGroup: asker?.ageGroup ?? null,
        userGender: asker?.gender ?? null,
        isSpecified: Boolean(question.doctorUserId),
        specifiedDoctorName: assignedDoctor?.displayName ?? null,
        specifiedDoctorSpecialty: assignedDoctor?.profile?.specialty ?? null,
        answers: answersByQuestion.get(question.id) ?? [],
      };
    });

    return jsonResponse(payload, 200, origin);
  } catch (error) {
    console.error("Error fetching questions:", error);
    return jsonResponse({ error: "Failed to fetch questions" }, 500, null);
  }
}

export async function POST(request: NextRequest) {
  try {
    const origin = request.headers.get("origin");
    const session = await getServerSession(authOptions);

    if (!session?.user?.id) {
      return jsonResponse({ error: "Unauthorized" }, 401, origin);
    }

    const suspendedBlock = suspendedMutationBlockedResponse(session, origin);
    if (suspendedBlock) return suspendedBlock;

    const body = await request.json();
    const {
      questionTitle,
      questionText,
      isAnonymous = false,
      selectedDoctorUserId,
    }: {
      questionTitle?: string;
      questionText?: string;
      isAnonymous?: boolean;
      selectedDoctorUserId?: string;
    } = body;

    const [currentUserRow] = await db
      .select({ isAnonymous: users.isAnonymous })
      .from(users)
      .where(eq(users.id, session.user.id))
      .limit(1);
    const globallyAnonymous = Boolean(currentUserRow?.isAnonymous);
    const effectiveAnonymous = globallyAnonymous || Boolean(isAnonymous);

    const trimmedTitle = questionTitle?.trim() ?? "";
    const trimmedText = questionText?.trim() ?? "";

    if (!trimmedTitle) {
      return jsonResponse({ error: "Question title is required" }, 400, origin);
    }

    if (trimmedTitle.length > 70) {
      return jsonResponse(
        { error: "Question title must be 70 characters or fewer" },
        400,
        origin
      );
    }

    if (!trimmedText) {
      return jsonResponse({ error: "Question details are required" }, 400, origin);
    }

    const normalizedSelectedDoctorId =
      typeof selectedDoctorUserId === "string" ? selectedDoctorUserId.trim() : "";
    const selectedDoctor = (await getDoctors([normalizedSelectedDoctorId])).get(
      normalizedSelectedDoctorId
    );
    if (normalizedSelectedDoctorId && selectedDoctor?.role !== "doctor") {
      return jsonResponse({ error: "Selected doctor is invalid" }, 400, origin);
    }

    const storedQuestionText = `${trimmedTitle}\n\n${trimmedText}`;

    const [newQuestion] = await db
      .insert(doctorQuestions)
      .values(
        await sealRow("doctorQuestions", {
          userId: session.user.id,
          doctorUserId: selectedDoctor?.id ?? null,
          questionText: storedQuestionText,
          isAnonymous: effectiveAnonymous,
        })
      )
      .returning();

    if (selectedDoctor) {
      const actorLabel = await getUserDisplayLabel(session.user.id);
      await notifyDoctorQuestionAssigned({
        doctorUserId: selectedDoctor.id,
        actorUserId: session.user.id,
        questionId: newQuestion.id,
        questionTitle: trimmedTitle,
        actorLabel,
      });
    }

    return jsonResponse(
      {
        ...withoutSeal(newQuestion),
        questionText: storedQuestionText,
        isSpecified: Boolean(selectedDoctor),
        specifiedDoctorName: selectedDoctor?.displayName ?? null,
        specifiedDoctorSpecialty: selectedDoctor?.profile?.specialty ?? null,
      },
      201,
      origin
    );
  } catch (error) {
    console.error("Error creating question:", error);
    return jsonResponse({ error: "Failed to create question" }, 500, null);
  }
}
