import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { rotateKey } from "@/lib/keys/rotation";
import { listActiveKeys } from "@/lib/keys/store";
import { getUsers } from "@/lib/private-data";

async function isAdmin() {
  const session = await getServerSession(authOptions);
  return session?.user?.role === "admin";
}

const forbidden = () =>
  NextResponse.json({ error: "Unauthorized. Admin access required." }, { status: 403 });

/** GET /api/admin/keys: the active keys, without any private key */
export async function GET() {
  if (!(await isAdmin())) return forbidden();

  try {
    const keys = await listActiveKeys();
    const users = await getUsers(keys.map((key) => (key.id === "content" ? null : key.id)));
    return NextResponse.json({
      keys: keys.map((key) => {
        const user = users.get(key.id);
        const label = key.id === "content" ? "Posts, comments and questions" : user?.name || user?.email;
        return { ...key, label: label ?? null };
      }),
    });
  } catch (err) {
    console.error("Key list error:", err);
    return NextResponse.json({ error: "Failed to load the keys" }, { status: 500 });
  }
}

/** POST /api/admin/keys { id }: rotates one key. The id is "content" or a user id. */
export async function POST(request: NextRequest) {
  if (!(await isAdmin())) return forbidden();

  try {
    const { id } = (await request.json()) as { id?: unknown };
    if (typeof id !== "string") {
      return NextResponse.json({ error: "Key id is required" }, { status: 400 });
    }
    const result = await rotateKey(id);
    if (!result) return NextResponse.json({ error: "Key not found" }, { status: 404 });
    return NextResponse.json(result);
  } catch (err) {
    console.error("Key rotation error:", err);
    return NextResponse.json(
      { error: "The rotation did not finish. Nothing is lost: old data still opens. Try again." },
      { status: 500 },
    );
  }
}
