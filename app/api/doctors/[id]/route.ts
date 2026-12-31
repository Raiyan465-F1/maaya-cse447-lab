import { NextRequest, NextResponse } from "next/server";
import { desc, eq, inArray } from "drizzle-orm";
import { db } from "@/src/db";
import {
  doctorAnswers,
  doctorQuestions,
  doctorRatings,
} from "@/src/schema";
import { withCorsHeaders } from "@/lib/cors";
import { getDoctors } from "@/lib/doctors";
import { openAll } from "@/lib/private-data";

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

const extractTitle = (questionText: string) => {
  const normalized = questionText.replace(/\r\n/g, "\n");
  const [first] = normalized.split("\n\n");
  return (first ?? normalized).trim();
};

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const origin = request.headers.get("origin");
    const { id } = await params;

    const doctor = (await getDoctors([id])).get(id);
    const profile = doctor?.profile;

    if (!doctor || !profile) {
      return jsonResponse({ error: "Doctor not found" }, 404, origin);
    }

    const answers = await db
      .select({
        id: doctorAnswers.id,
        questionId: doctorAnswers.questionId,
        createdAt: doctorAnswers.createdAt,
      })
      .from(doctorAnswers)
      .where(eq(doctorAnswers.doctorUserId, doctor.id))
      .orderBy(desc(doctorAnswers.createdAt));

    const ratings = await db
      .select()
      .from(doctorRatings)
      .where(eq(doctorRatings.doctorUserId, doctor.id))
      .orderBy(desc(doctorRatings.createdAt));

    const replyCount = answers.length;
    const uniqueQuestionIds = new Set(answers.map((a) => a.questionId));
    const questionsAnsweredCount = uniqueQuestionIds.size;

    const ratingBreakdown: Record<1 | 2 | 3 | 4 | 5, number> = {
      1: 0,
      2: 0,
      3: 0,
      4: 0,
      5: 0,
    };
    ratings.forEach((entry) => {
      const key = Math.min(5, Math.max(1, entry.rating)) as 1 | 2 | 3 | 4 | 5;
      ratingBreakdown[key] += 1;
    });

    const avgRating = ratings.length
      ? Number(
          (
            ratings.reduce((total, entry) => total + entry.rating, 0) /
            ratings.length
          ).toFixed(1)
        )
      : 0;

    const questions = await openAll(
      "doctorQuestions",
      await db
        .select()
        .from(doctorQuestions)
        .where(inArray(doctorQuestions.id, [...uniqueQuestionIds]))
    );
    const questionsById = new Map(questions.map((question) => [question.id, question]));

    const seenQuestions = new Set<number>();
    const answeredQuestions = answers
      .filter((answer) => {
        if (seenQuestions.has(answer.questionId)) {
          return false;
        }
        seenQuestions.add(answer.questionId);
        return true;
      })
      .flatMap((answer) => {
        const question = questionsById.get(answer.questionId);
        if (!question) return [];
        return {
          questionId: answer.questionId,
          title: extractTitle(question.questionText ?? ""),
          status: question.status,
          isAnonymous: question.isAnonymous ?? false,
          answeredAt: answer.createdAt,
        };
      });

    const reviews = (await openAll("doctorRatings", ratings))
      .filter((entry) => entry.comment && entry.comment.trim().length > 0)
      .map((entry) => ({
        rating: entry.rating,
        comment: entry.comment,
        createdAt: entry.createdAt,
      }));

    return jsonResponse(
      {
        userId: doctor.id,
        displayName: doctor.displayName,
        email: doctor.email,
        specialty: profile.specialty,
        location: doctor.location,
        availabilityInfo: profile.availabilityInfo,
        bio: profile.bio,
        qualifications: profile.qualifications,
        institution: profile.institution,
        memberSince: doctor.createdAt,
        profileUpdatedAt: profile.updatedAt,
        replyCount,
        questionsAnsweredCount,
        avgRating,
        ratingCount: ratings.length,
        ratingBreakdown,
        answeredQuestions,
        reviews,
      },
      200,
      origin
    );
  } catch (error) {
    console.error("Error fetching doctor details:", error);
    return jsonResponse({ error: "Failed to fetch doctor details" }, 500, null);
  }
}
