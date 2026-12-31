import { NextRequest, NextResponse } from "next/server";
import { compare } from "bcryptjs";
import { eq } from "drizzle-orm";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { EditConflictError } from "@/lib/private-data";
import { type CodeResult, confirmTwoStep, startTwoStep, turnOffTwoStep } from "@/lib/two-step";
import { openAccount } from "@/lib/users";
import { db } from "@/src/db";
import { users } from "@/src/schema";

type User = typeof users.$inferSelect;

const fail = (error: string, status: number) => NextResponse.json({ error }, { status });

const codeError = (result: Exclude<CodeResult, "ok">) =>
  result === "locked"
    ? fail("Too many wrong codes. Try again in 15 minutes", 429)
    : fail("That code is wrong or already used. Wait for the next one", 400);

/** Loads the logged-in user and the value sent, then runs the step. */
async function handle(
  request: NextRequest,
  field: "password" | "code",
  run: (user: User, value: string) => Promise<NextResponse>,
) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) return fail("Unauthorized", 401);

  try {
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const value = body?.[field];
    if (typeof value !== "string" || !value) return fail(`Enter your ${field}`, 400);

    const [row] = await db.select().from(users).where(eq(users.id, session.user.id)).limit(1);
    const user = row && (await openAccount(row));
    if (!user) return fail("Unauthorized", 401);
    return await run(user, value);
  } catch (err) {
    if (err instanceof EditConflictError) return fail(err.message, 409);
    console.error("Two-step login error:", err);
    return fail("Something went wrong. Please try again", 500);
  }
}

/**
 * POST /api/profile/two-step { password }: makes a new secret and returns it, only this once.
 * The password is needed so that someone with a stolen session cannot lock the owner out.
 */
export async function POST(request: NextRequest) {
  return handle(request, "password", async (user, password) => {
    if (user.totpEnabled) return fail("Two-step login is already on", 409);
    if (!(await compare(password, user.passwordHash))) return fail("That password is wrong", 400);
    return NextResponse.json(await startTwoStep(user));
  });
}

/** PUT /api/profile/two-step { code }: turns it on, and returns the backup codes. */
export async function PUT(request: NextRequest) {
  return handle(request, "code", async (user, code) => {
    if (user.totpEnabled) return fail("Two-step login is already on", 409);
    const result = await confirmTwoStep(user, code);
    if (typeof result === "string") return codeError(result);
    return NextResponse.json({ backupCodes: result });
  });
}

/** DELETE /api/profile/two-step { code }: turns it off. */
export async function DELETE(request: NextRequest) {
  return handle(request, "code", async (user, code) => {
    if (!user.totpEnabled) return fail("Two-step login is already off", 409);
    const result = await turnOffTwoStep(user, code);
    if (result !== "ok") return codeError(result);
    return NextResponse.json({ ok: true });
  });
}
