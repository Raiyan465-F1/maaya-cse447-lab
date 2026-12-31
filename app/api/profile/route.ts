import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { eq } from "drizzle-orm";
import { db } from "@/src/db";
import { users, doctorProfiles } from "@/src/schema";
import { authOptions } from "@/lib/auth";
import { withCorsHeaders } from "@/lib/cors";
import { EditConflictError, openRow, sealEdit, sealRow, updateUser } from "@/lib/private-data";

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

async function loadDoctorProfile(userId: string) {
  const [row] = await db
    .select()
    .from(doctorProfiles)
    .where(eq(doctorProfiles.userId, userId))
    .limit(1);
  if (!row) return null;
  const profile = await openRow("doctorProfiles", row);
  if (!profile) throw new Error("This doctor profile was changed outside Maaya");
  return profile;
}

/** The decrypted profile fields exposed to the client (no passwordHash) */
async function loadProfile(userId: string) {
  const [row] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!row) return null;
  const user = await openRow("users", row);
  if (!user) throw new Error("This user was changed outside Maaya");

  const profile = {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    accountStatus: user.accountStatus,
    restrictionEndsAt: user.restrictionEndsAt,
    isAnonymous: user.isAnonymous,
    likedTags: user.likedTags,
    ageGroup: user.ageGroup,
    gender: user.gender,
    location: user.location,
    notifyDoctorHelp: user.notifyDoctorHelp,
    notifyForumActivity: user.notifyForumActivity,
    notifyModeration: user.notifyModeration,
    notifySystem: user.notifySystem,
    totpEnabled: user.totpEnabled,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
  if (user.role !== "doctor") return profile;

  const doctor = await loadDoctorProfile(userId);
  return {
    ...profile,
    doctorProfile: {
      specialty: doctor?.specialty ?? null,
      bio: doctor?.bio ?? null,
      qualifications: doctor?.qualifications ?? null,
      institution: doctor?.institution ?? null,
      availabilityInfo: doctor?.availabilityInfo ?? null,
    },
  };
}

export async function OPTIONS(_request: NextRequest) {
  const origin = _request.headers.get("origin");
  return new NextResponse(null, {
    status: 204,
    headers: withCorsHeaders(origin),
  });
}

/**
 * GET /api/profile
 * Returns the current authenticated user's profile (safe fields only).
 */
export async function GET(request: NextRequest) {
  const origin = request.headers.get("origin");
  const session = await getServerSession(authOptions);

  if (!session?.user?.id) {
    return jsonResponse({ error: "Unauthorized" }, 401, origin);
  }

  try {
    const profile = await loadProfile(session.user.id);
    if (!profile) {
      return jsonResponse({ error: "User not found" }, 404, origin);
    }
    return jsonResponse(profile, 200, origin);
  } catch (err) {
    console.error("Profile GET error:", err);
    return jsonResponse(
      { error: "Failed to load profile" },
      500,
      origin
    );
  }
}

/**
 * PATCH /api/profile
 * Updates the current user's profile.
 * Body: { isAnonymous?: boolean, likedTags?: string[], ageGroup?: string, gender?: string, location?: string, specialty?: string, availabilityInfo?: string }
 * specialty and availabilityInfo only apply when role is doctor.
 */
export async function PATCH(request: NextRequest) {
  const origin = request.headers.get("origin");
  const session = await getServerSession(authOptions);

  if (!session?.user?.id) {
    return jsonResponse({ error: "Unauthorized" }, 401, origin);
  }

  try {
    const body = await request.json();
    if (typeof body !== "object" || body === null) {
      return jsonResponse({ error: "Invalid body" }, 400, origin);
    }

    const updates: {
      name?: string | null;
      isAnonymous?: boolean;
      likedTags?: string[] | null;
      ageGroup?: string | null;
      gender?: string | null;
      location?: string | null;
      notifyDoctorHelp?: boolean;
      notifyForumActivity?: boolean;
      notifyModeration?: boolean;
      notifySystem?: boolean;
    } = {};

    if (typeof body.name === "string") {
      const v = body.name.trim().slice(0, 255);
      updates.name = v || null;
    }
    if (typeof body.isAnonymous === "boolean") {
      updates.isAnonymous = body.isAnonymous;
    }
    if (Array.isArray(body.likedTags)) {
      updates.likedTags = body.likedTags.filter(
        (t: unknown): t is string => typeof t === "string"
      );
    }
    if (typeof body.ageGroup === "string") {
      const v = body.ageGroup.trim().slice(0, 50);
      updates.ageGroup = v || null;
    }
    if (typeof body.gender === "string") {
      const v = body.gender.trim().slice(0, 30);
      updates.gender = v || null;
    }
    if (typeof body.location === "string") {
      const v = body.location.trim().slice(0, 100);
      updates.location = v || null;
    }
    if (typeof body.notifyDoctorHelp === "boolean") {
      updates.notifyDoctorHelp = body.notifyDoctorHelp;
    }
    if (typeof body.notifyForumActivity === "boolean") {
      updates.notifyForumActivity = body.notifyForumActivity;
    }
    if (typeof body.notifyModeration === "boolean") {
      updates.notifyModeration = body.notifyModeration;
    }
    if (typeof body.notifySystem === "boolean") {
      updates.notifySystem = body.notifySystem;
    }

    const hasUserUpdates = Object.keys(updates).length > 0;

    const doctorUpdates: {
      specialty?: string | null;
      bio?: string | null;
      qualifications?: string | null;
      institution?: string | null;
      availabilityInfo?: string | null;
    } = {};
    if (typeof body.specialty === "string") {
      doctorUpdates.specialty = body.specialty.trim().slice(0, 100) || null;
    }
    if (typeof body.bio === "string") {
      doctorUpdates.bio = body.bio.trim() || null;
    }
    if (typeof body.qualifications === "string") {
      doctorUpdates.qualifications = body.qualifications.trim() || null;
    }
    if (typeof body.institution === "string") {
      doctorUpdates.institution = body.institution.trim().slice(0, 200) || null;
    }
    if (typeof body.availabilityInfo === "string") {
      doctorUpdates.availabilityInfo = body.availabilityInfo.trim() || null;
    }
    const hasDoctorUpdates = Object.keys(doctorUpdates).length > 0;

    if (!hasUserUpdates && !hasDoctorUpdates) {
      return jsonResponse(
        { error: "No valid fields to update" },
        400,
        origin
      );
    }

    if (hasUserUpdates) {
      await updateUser(session.user.id, updates);
    }

    if (hasDoctorUpdates && session.user.role === "doctor") {
      const existing = await loadDoctorProfile(session.user.id);

      if (existing) {
        await db
          .update(doctorProfiles)
          .set({
            ...(await sealEdit("doctorProfiles", existing, doctorUpdates)),
            updatedAt: new Date(),
          })
          .where(eq(doctorProfiles.userId, session.user.id));
      } else {
        await db
          .insert(doctorProfiles)
          .values(await sealRow("doctorProfiles", { userId: session.user.id, ...doctorUpdates }));
      }
    }

    return jsonResponse((await loadProfile(session.user.id)) ?? {}, 200, origin);
  } catch (err) {
    if (err instanceof EditConflictError) {
      return jsonResponse({ error: err.message }, 409, origin);
    }
    console.error("Profile PATCH error:", err);
    return jsonResponse(
      { error: "Failed to update profile" },
      500,
      origin
    );
  }
}
